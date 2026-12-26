package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"petserver/internal/model"
)

const cityGridSeasonDurationMS = int64(7 * 24 * time.Hour / time.Millisecond)

var cityGridSeasonLocation = time.FixedZone("Beijing", 8*60*60)

func cityGridWeekStartMS(ms int64) int64 {
	local := time.UnixMilli(ms).In(cityGridSeasonLocation)
	daysSinceMonday := (int(local.Weekday()) + 6) % 7
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, cityGridSeasonLocation)
	return midnight.AddDate(0, 0, -daysSinceMonday).UnixMilli()
}

const cityGridSeasonSchema = `
CREATE TABLE IF NOT EXISTS cgr_season_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    number INTEGER NOT NULL CHECK (number > 0),
    starts_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cgr_season_cells (
    city TEXT NOT NULL,
    row INTEGER NOT NULL,
    col INTEGER NOT NULL,
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    PRIMARY KEY (city, row, col, player_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cgr_season_cells_owner ON cgr_season_cells(city, player_id);
CREATE TABLE IF NOT EXISTS cgr_season_results (
    season_number INTEGER NOT NULL,
    ends_ms INTEGER NOT NULL,
    city TEXT NOT NULL,
    rank INTEGER NOT NULL,
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    cells INTEGER NOT NULL,
    nickname TEXT NOT NULL,
    avatar_version INTEGER NOT NULL,
    color_index INTEGER,
    PRIMARY KEY (season_number, city, rank)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cgr_season_results_rewards ON cgr_season_results(player_id, season_number DESC) WHERE rank <= 3;
`

// AdvanceSeason also runs before reads and settlements, so a request at the
// boundary does not have to wait for the background worker.
func (s *CityGridStore) AdvanceSeason(ctx context.Context, now time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := advanceCityGridSeason(ctx, tx, now.UnixMilli()); err != nil {
		return err
	}
	return tx.Commit()
}

func advanceCityGridSeason(ctx context.Context, tx *sql.Tx, nowMS int64) (model.CityGridSeason, error) {
	season := model.CityGridSeason{}
	err := tx.QueryRowContext(ctx, `SELECT number, starts_ms FROM cgr_season_state WHERE id = 1`).
		Scan(&season.Number, &season.StartsAtMS)
	if errors.Is(err, sql.ErrNoRows) {
		starts := cityGridWeekStartMS(nowMS)
		_, err = tx.ExecContext(ctx, `INSERT INTO cgr_season_state(id, number, starts_ms) VALUES (1, 1, ?)`, starts)
		return model.CityGridSeason{Number: 1, StartsAtMS: starts, EndsAtMS: starts + cityGridSeasonDurationMS}, err
	}
	if err != nil {
		return season, err
	}
	weekStart := cityGridWeekStartMS(season.StartsAtMS)
	season.EndsAtMS = weekStart + cityGridSeasonDurationMS
	if nowMS < season.EndsAtMS {
		return season, nil
	}

	// A top-three result is the durable badge award. Save results and clear
	// the active scores in the same transaction, even after a restart.
	if _, err := tx.ExecContext(ctx, `INSERT INTO cgr_season_results
		(season_number, ends_ms, city, rank, player_id, cells, nickname, avatar_version, color_index)
		SELECT ?, ?, score.city, ROW_NUMBER() OVER (PARTITION BY score.city ORDER BY score.cells DESC, score.player_id),
			score.player_id, score.cells, COALESCE(profiles.nickname, ''), COALESCE(profiles.avatar_version, 0), prefs.color_index
		FROM (SELECT city, player_id, count(*) AS cells FROM cgr_season_cells GROUP BY city, player_id) AS score
		LEFT JOIN cgr_profiles AS profiles ON profiles.player_id = score.player_id
		LEFT JOIN cgr_preferences AS prefs ON prefs.player_id = score.player_id`, season.Number, season.EndsAtMS); err != nil {
		return season, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM cgr_season_cells`); err != nil {
		return season, err
	}
	weeks := (nowMS - weekStart) / cityGridSeasonDurationMS
	season.Number += weeks
	season.StartsAtMS = weekStart + weeks*cityGridSeasonDurationMS
	season.EndsAtMS = season.StartsAtMS + cityGridSeasonDurationMS
	_, err = tx.ExecContext(ctx, `UPDATE cgr_season_state SET number = ?, starts_ms = ? WHERE id = 1`, season.Number, season.StartsAtMS)
	return season, err
}

func recordCityGridSeasonClaim(ctx context.Context, tx *sql.Tx, season model.CityGridSeason, playerID int64, city string, claim model.CityGridClaim) error {
	if claim.QualifiedAtMS < season.StartsAtMS || claim.QualifiedAtMS >= season.EndsAtMS {
		return nil
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO cgr_season_cells(city, row, col, player_id)
		VALUES (?, ?, ?, ?) ON CONFLICT(city, row, col, player_id) DO NOTHING`, city, claim.Row, claim.Col, playerID)
	return err
}

func (s *CityGridStore) SeasonStatus(ctx context.Context, city string, playerID int64, limit int, selected ...int64) (model.CityGridSeasonStatus, error) {
	status := model.CityGridSeasonStatus{Rewards: []model.CityGridSeasonReward{}}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return status, err
	}
	defer tx.Rollback()
	status.Current, err = advanceCityGridSeason(ctx, tx, s.now().UnixMilli())
	if err != nil {
		return status, err
	}
	if len(selected) > 0 {
		number := selected[0]
		if number > 0 && number < status.Current.Number {
			status.Selected, err = readCityGridPastSeason(ctx, tx, status.Current, number, city, limit)
		}
	} else if status.Current.Number > 1 {
		status.Previous, err = readCityGridPastSeason(ctx, tx, status.Current, status.Current.Number-1, city, limit)
	}
	if err != nil {
		return status, err
	}
	status.Rewards, err = readCityGridSeasonRewards(ctx, tx, playerID)
	if err != nil {
		return status, err
	}
	return status, tx.Commit()
}

func readCityGridPastSeason(ctx context.Context, tx *sql.Tx, current model.CityGridSeason, number int64, city string, limit int) (*model.CityGridPastSeason, error) {
	starts := current.StartsAtMS - (current.Number-number)*cityGridSeasonDurationMS
	past := &model.CityGridPastSeason{CityGridSeason: model.CityGridSeason{
		Number: number, StartsAtMS: starts, EndsAtMS: starts + cityGridSeasonDurationMS,
	}}
	rows, err := tx.QueryContext(ctx, `SELECT player_id, cells, nickname, avatar_version, color_index
		FROM cgr_season_results WHERE season_number = ? AND city = ? ORDER BY rank LIMIT ?`, number, city, limit)
	if err != nil {
		return nil, err
	}
	past.Ranks, err = readCityGridRanks(rows)
	return past, err
}

func readCityGridSeasonRewards(ctx context.Context, tx *sql.Tx, playerID int64) ([]model.CityGridSeasonReward, error) {
	rows, err := tx.QueryContext(ctx, `SELECT season_number, city, rank, ends_ms FROM cgr_season_results
		WHERE player_id = ? AND rank <= 3 ORDER BY season_number DESC, city`, playerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	medals := [...]string{"gold", "silver", "bronze"}
	rewards := make([]model.CityGridSeasonReward, 0)
	for rows.Next() {
		var reward model.CityGridSeasonReward
		if err := rows.Scan(&reward.SeasonNumber, &reward.City, &reward.Rank, &reward.AwardedAtMS); err != nil {
			return nil, err
		}
		reward.Medal = medals[reward.Rank-1]
		rewards = append(rewards, reward)
	}
	return rewards, rows.Err()
}
