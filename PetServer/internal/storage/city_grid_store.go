package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"path/filepath"
	"time"

	"petserver/internal/model"
)

var (
	ErrCityGridRunConflict   = errors.New("runId 已用于另一条轨迹")
	ErrCityGridInviteInvalid = errors.New("邀请链接已失效")
)

type CityGridStore struct {
	db  *sql.DB
	now func() time.Time
}

const cityGridSchema = `
CREATE TABLE IF NOT EXISTS cgr_players (
    id INTEGER PRIMARY KEY,
    openid TEXT NOT NULL UNIQUE,
    first_login_ms INTEGER,
    last_login_ms INTEGER
);
CREATE TABLE IF NOT EXISTS cgr_profiles (
    player_id INTEGER PRIMARY KEY REFERENCES cgr_players(id),
    nickname TEXT NOT NULL,
    avatar BLOB,
    avatar_version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cgr_sessions (
    token_hash BLOB PRIMARY KEY,
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    expires_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cgr_sessions_expiry ON cgr_sessions(expires_ms);
CREATE TABLE IF NOT EXISTS cgr_preferences (
    player_id INTEGER PRIMARY KEY REFERENCES cgr_players(id),
    color_index INTEGER NOT NULL,
    show_avatar_on_grid INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cgr_cells (
    city TEXT NOT NULL,
    row INTEGER NOT NULL,
    col INTEGER NOT NULL,
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    PRIMARY KEY (city, row, col)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cgr_cells_owner ON cgr_cells(city, player_id);
CREATE INDEX IF NOT EXISTS cgr_cells_player ON cgr_cells(player_id, city);
CREATE TABLE IF NOT EXISTS cgr_invites (
    token_hash BLOB PRIMARY KEY,
    inviter_id INTEGER NOT NULL REFERENCES cgr_players(id),
    expires_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cgr_invites_expiry ON cgr_invites(expires_ms);
CREATE TABLE IF NOT EXISTS cgr_friends (
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    friend_id INTEGER NOT NULL REFERENCES cgr_players(id),
    created_ms INTEGER NOT NULL,
    PRIMARY KEY (player_id, friend_id),
    CHECK (player_id != friend_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cgr_runs (
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    run_id TEXT NOT NULL,
    request_hash BLOB NOT NULL,
    summary TEXT NOT NULL,
    PRIMARY KEY (player_id, run_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cgr_run_cells (
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    run_id TEXT NOT NULL,
    city TEXT NOT NULL,
    row INTEGER NOT NULL,
    col INTEGER NOT NULL,
    claimed INTEGER NOT NULL DEFAULT 0,
    reported_ms INTEGER NOT NULL,
    PRIMARY KEY (player_id, run_id, row, col)
) WITHOUT ROWID;
`

func NewCityGridStore(path string) (*CityGridStore, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	dsn := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: "_txlock=immediate&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)"}
	db, err := sql.Open("sqlite3", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := initCityGridSchema(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &CityGridStore{db: db, now: time.Now}, nil
}

func (s *CityGridStore) Close() error { return s.db.Close() }

func (s *CityGridStore) CreateSession(ctx context.Context, openID string, tokenHash []byte, nowMS, expiresMS int64) (int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var playerID int64
	err = tx.QueryRowContext(ctx, `INSERT INTO cgr_players(openid, first_login_ms, last_login_ms) VALUES (?, ?, ?)
		ON CONFLICT(openid) DO UPDATE SET last_login_ms = MAX(COALESCE(cgr_players.last_login_ms, 0), excluded.last_login_ms)
		RETURNING id`, openID, nowMS, nowMS).Scan(&playerID)
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO cgr_profiles(player_id, nickname, avatar_version)
		VALUES (?, ?, 0)`, playerID, defaultCityGridNickname(playerID)); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO cgr_preferences(player_id, color_index, show_avatar_on_grid)
		VALUES (?, ?, 0)`, playerID, defaultCityGridColorIndex(playerID)); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM cgr_sessions WHERE expires_ms <= ?`, nowMS); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO cgr_sessions(token_hash, player_id, expires_ms) VALUES (?, ?, ?)`, tokenHash, playerID, expiresMS); err != nil {
		return 0, err
	}
	return playerID, tx.Commit()
}

func defaultCityGridNickname(playerID int64) string {
	return fmt.Sprintf("玩家 %d", playerID)
}

func defaultCityGridColorIndex(playerID int64) int {
	return int(playerID % int64(model.CityGridColorCount))
}

func (s *CityGridStore) SessionPlayer(ctx context.Context, tokenHash []byte, nowMS int64) (int64, error) {
	var playerID int64
	err := s.db.QueryRowContext(ctx, `SELECT player_id FROM cgr_sessions WHERE token_hash = ? AND expires_ms > ?`, tokenHash, nowMS).Scan(&playerID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return playerID, err
}

// SettleRun 保存格子归属和结算回执。重复提交返回原回执，且不会重新抢占格子。
func (s *CityGridStore) SettleRun(ctx context.Context, playerID int64, requestHash []byte, claims []model.CityGridClaim,
	center model.CityGridCoordinate, summary model.CityGridSummary) (model.CityGridSummary, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return model.CityGridSummary{}, err
	}
	defer tx.Rollback()
	var savedHash, savedSummary []byte
	err = tx.QueryRowContext(ctx, `SELECT request_hash, summary FROM cgr_runs WHERE player_id = ? AND run_id = ?`, playerID, summary.RunID).Scan(&savedHash, &savedSummary)
	if err == nil {
		if !bytes.Equal(savedHash, requestHash) {
			return model.CityGridSummary{}, ErrCityGridRunConflict
		}
		err = json.Unmarshal(savedSummary, &summary)
		return summary, err
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return model.CityGridSummary{}, err
	}
	season, err := advanceCityGridSeason(ctx, tx, s.now().UnixMilli())
	if err != nil {
		return model.CityGridSummary{}, err
	}
	for _, claim := range claims {
		if _, err := recordRunCell(ctx, tx, playerID, summary.RunID, summary.City, claim.CityGridCoordinate, summary.SettledAtMS); err != nil {
			return model.CityGridSummary{}, err
		}
		if err := recordCityGridSeasonClaim(ctx, tx, season, playerID, summary.City, claim); err != nil {
			return model.CityGridSummary{}, err
		}
	}
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(SUM(claimed), 0) FROM cgr_run_cells
		WHERE player_id = ? AND run_id = ?`, playerID, summary.RunID).Scan(&summary.NewCells); err != nil {
		return model.CityGridSummary{}, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM cgr_cells WHERE city = ? AND player_id = ?`, summary.City, playerID).Scan(&summary.TotalCells); err != nil {
		return model.CityGridSummary{}, err
	}
	const nearbyRadius = 10
	var nearby int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM cgr_cells WHERE city = ? AND player_id = ?
		AND (row - ?) * (row - ?) + (col - ?) * (col - ?) <= ?`, summary.City, playerID,
		center.Row, center.Row, center.Col, center.Col, nearbyRadius*nearbyRadius).Scan(&nearby); err != nil {
		return model.CityGridSummary{}, err
	}
	summary.Area = summary.TotalCells * model.CityGridCellArea
	summary.NearbyRate = math.Round(float64(nearby)*1000/float64(cityGridCircleCellCount(nearbyRadius))) / 10
	encoded, err := json.Marshal(summary)
	if err != nil {
		return model.CityGridSummary{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO cgr_runs(player_id, run_id, request_hash, summary) VALUES (?, ?, ?, ?)`, playerID, summary.RunID, requestHash, string(encoded)); err != nil {
		return model.CityGridSummary{}, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM cgr_run_cells WHERE player_id = ? AND run_id = ?`, playerID, summary.RunID); err != nil {
		return model.CityGridSummary{}, err
	}
	return summary, tx.Commit()
}

func cityGridCircleCellCount(radius int) int {
	total := 0
	for row := -radius; row <= radius; row++ {
		for col := -radius; col <= radius; col++ {
			if row*row+col*col <= radius*radius {
				total++
			}
		}
	}
	return total
}

func recordRunCell(ctx context.Context, tx *sql.Tx, playerID int64, runID, city string, cell model.CityGridCoordinate, nowMS int64) (bool, error) {
	result, err := tx.ExecContext(ctx, `INSERT INTO cgr_run_cells(player_id, run_id, city, row, col, claimed, reported_ms)
		VALUES (?, ?, ?, ?, ?, 0, ?) ON CONFLICT(player_id, run_id, row, col) DO NOTHING`,
		playerID, runID, city, cell.Row, cell.Col, nowMS)
	if err != nil {
		return false, err
	}
	inserted, err := result.RowsAffected()
	if err != nil || inserted == 0 {
		return false, err
	}
	result, err = tx.ExecContext(ctx, `INSERT INTO cgr_cells(city, row, col, player_id) VALUES (?, ?, ?, ?)
		ON CONFLICT(city, row, col) DO UPDATE SET player_id = excluded.player_id WHERE cgr_cells.player_id <> excluded.player_id`,
		city, cell.Row, cell.Col, playerID)
	if err != nil {
		return false, err
	}
	changed, err := result.RowsAffected()
	if err != nil || changed == 0 {
		return false, err
	}
	_, err = tx.ExecContext(ctx, `UPDATE cgr_run_cells SET claimed = 1
		WHERE player_id = ? AND run_id = ? AND row = ? AND col = ?`, playerID, runID, cell.Row, cell.Col)
	return err == nil, err
}

func (s *CityGridStore) ReportCells(ctx context.Context, playerID int64, runID, city string, cells []model.CityGridCoordinate, nowMS int64) (model.CityGridCellReportResult, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return model.CityGridCellReportResult{}, err
	}
	defer tx.Rollback()
	result := model.CityGridCellReportResult{RunID: runID, ReportedCells: cells}
	var settled int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM cgr_runs WHERE player_id = ? AND run_id = ?`, playerID, runID).Scan(&settled)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return model.CityGridCellReportResult{}, err
	}
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := tx.ExecContext(ctx, `DELETE FROM cgr_run_cells WHERE reported_ms < ?`, nowMS-(24*time.Hour).Milliseconds()); err != nil {
			return model.CityGridCellReportResult{}, err
		}
		for _, cell := range cells {
			changed, err := recordRunCell(ctx, tx, playerID, runID, city, cell, nowMS)
			if err != nil {
				return model.CityGridCellReportResult{}, err
			}
			if changed {
				result.NewCells++
			}
		}
	}
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM cgr_cells WHERE city = ? AND player_id = ?`,
		city, playerID).Scan(&result.TotalCells); err != nil {
		return model.CityGridCellReportResult{}, err
	}
	result.Area = result.TotalCells * model.CityGridCellArea
	return result, tx.Commit()
}

func (s *CityGridStore) NearbyCells(ctx context.Context, city string, center model.CityGridCoordinate, radius int) ([]model.CityGridCell, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT cells.row, cells.col, cells.player_id,
		prefs.color_index, prefs.show_avatar_on_grid, COALESCE(profiles.avatar_version, 0)
		FROM cgr_cells AS cells
		LEFT JOIN cgr_preferences AS prefs ON prefs.player_id = cells.player_id
		LEFT JOIN cgr_profiles AS profiles ON profiles.player_id = cells.player_id
		WHERE cells.city = ? AND cells.row BETWEEN ? AND ? AND cells.col BETWEEN ? AND ?
		ORDER BY cells.row, cells.col`, city,
		center.Row-radius, center.Row+radius, center.Col-radius, center.Col+radius)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cells := make([]model.CityGridCell, 0)
	for rows.Next() {
		var cell model.CityGridCell
		var colorIndex, showAvatar sql.NullInt64
		if err := rows.Scan(&cell.Row, &cell.Col, &cell.PlayerID, &colorIndex, &showAvatar, &cell.AvatarVersion); err != nil {
			return nil, err
		}
		if colorIndex.Valid {
			value := int(colorIndex.Int64)
			cell.ColorIndex = &value
		}
		cell.ShowAvatarOnGrid = showAvatar.Valid && showAvatar.Int64 != 0
		cells = append(cells, cell)
	}
	return cells, rows.Err()
}

func (s *CityGridStore) Leaderboard(ctx context.Context, city string, limit int) ([]model.CityGridRank, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := advanceCityGridSeason(ctx, tx, s.now().UnixMilli()); err != nil {
		return nil, err
	}
	ranks, err := queryCityGridLeaderboard(ctx, tx, "cgr_season_cells", city, limit)
	if err != nil {
		return nil, err
	}
	return ranks, tx.Commit()
}

func (s *CityGridStore) TerritoryLeaderboard(ctx context.Context, city string, limit int) ([]model.CityGridRank, error) {
	return queryCityGridLeaderboard(ctx, s.db, "cgr_cells", city, limit)
}

type cityGridRankQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// table names are the fixed storage tables selected by the two leaderboard methods.
func queryCityGridLeaderboard(ctx context.Context, db cityGridRankQuerier, table, city string, limit int) ([]model.CityGridRank, error) {
	rows, err := db.QueryContext(ctx, `SELECT ranks.player_id, ranks.cells, COALESCE(profiles.nickname, ''),
		COALESCE(profiles.avatar_version, 0), prefs.color_index
		FROM (SELECT player_id, count(*) AS cells FROM `+table+` WHERE city = ?
			GROUP BY player_id ORDER BY cells DESC, player_id LIMIT ?) AS ranks
		LEFT JOIN cgr_profiles AS profiles ON profiles.player_id = ranks.player_id
		LEFT JOIN cgr_preferences AS prefs ON prefs.player_id = ranks.player_id
		ORDER BY ranks.cells DESC, ranks.player_id`, city, limit)
	if err != nil {
		return nil, err
	}
	return readCityGridRanks(rows)
}

func readCityGridRanks(rows *sql.Rows) ([]model.CityGridRank, error) {
	defer rows.Close()
	ranks := make([]model.CityGridRank, 0)
	for rows.Next() {
		var rank model.CityGridRank
		var colorIndex sql.NullInt64
		if err := rows.Scan(&rank.PlayerID, &rank.Cells, &rank.Name, &rank.AvatarVersion, &colorIndex); err != nil {
			return nil, err
		}
		if colorIndex.Valid {
			value := int(colorIndex.Int64)
			rank.ColorIndex = &value
		}
		rank.Rank = len(ranks) + 1
		if rank.Name == "" {
			rank.Name = defaultCityGridNickname(rank.PlayerID)
		}
		rank.Area = rank.Cells * model.CityGridCellArea
		ranks = append(ranks, rank)
	}
	return ranks, rows.Err()
}

func (s *CityGridStore) CountTerritory(ctx context.Context, city string, playerID int64) (int, error) {
	var cells int
	err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM cgr_cells WHERE city = ? AND player_id = ?`, city, playerID).Scan(&cells)
	return cells, err
}

// OwnedCells returns every cell the player still owns, ordered by city, row and col.
// The query relies on the cgr_cells_player index for the player_id lookup.
func (s *CityGridStore) OwnedCells(ctx context.Context, playerID int64) ([]model.CityGridOwnedCell, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT city, row, col FROM cgr_cells
		WHERE player_id = ? ORDER BY city, row, col`, playerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cells := make([]model.CityGridOwnedCell, 0)
	for rows.Next() {
		var cell model.CityGridOwnedCell
		if err := rows.Scan(&cell.City, &cell.Row, &cell.Col); err != nil {
			return nil, err
		}
		cells = append(cells, cell)
	}
	return cells, rows.Err()
}

func (s *CityGridStore) CreateInvite(ctx context.Context, inviterID int64, tokenHash []byte, nowMS, expiresMS int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM cgr_invites WHERE expires_ms <= ?`, nowMS); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO cgr_invites(token_hash, inviter_id, expires_ms) VALUES (?, ?, ?)`,
		tokenHash, inviterID, expiresMS); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *CityGridStore) RedeemInvite(ctx context.Context, inviteeID int64, tokenHash []byte, nowMS int64) (int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var inviterID int64
	err = tx.QueryRowContext(ctx, `SELECT inviter_id FROM cgr_invites WHERE token_hash = ? AND expires_ms > ?`,
		tokenHash, nowMS).Scan(&inviterID)
	if errors.Is(err, sql.ErrNoRows) || inviterID == inviteeID {
		return 0, ErrCityGridInviteInvalid
	}
	if err != nil {
		return 0, err
	}
	if err := rewardCityGridInvite(ctx, tx, inviterID, inviteeID); err != nil {
		return 0, err
	}
	for _, pair := range [][2]int64{{inviterID, inviteeID}, {inviteeID, inviterID}} {
		if _, err := tx.ExecContext(ctx, `INSERT INTO cgr_friends(player_id, friend_id, created_ms)
			VALUES (?, ?, ?) ON CONFLICT(player_id, friend_id) DO NOTHING`, pair[0], pair[1], nowMS); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return inviterID, nil
}

func (s *CityGridStore) FriendLeaderboard(ctx context.Context, viewerID int64, city string, limit int) ([]model.CityGridRank, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := advanceCityGridSeason(ctx, tx, s.now().UnixMilli()); err != nil {
		return nil, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT members.player_id, COUNT(cells.row) AS cell_count,
		COALESCE(profiles.nickname, ''), COALESCE(profiles.avatar_version, 0), prefs.color_index
		FROM (
			SELECT ? AS player_id
			UNION
			SELECT friend_id FROM cgr_friends WHERE player_id = ?
		) AS members
		JOIN cgr_season_cells AS cells ON cells.city = ? AND cells.player_id = members.player_id
		LEFT JOIN cgr_profiles AS profiles ON profiles.player_id = members.player_id
		LEFT JOIN cgr_preferences AS prefs ON prefs.player_id = members.player_id
		GROUP BY members.player_id
		ORDER BY cell_count DESC, members.player_id
		LIMIT ?`, viewerID, viewerID, city, limit)
	if err != nil {
		return nil, err
	}
	ranks, err := readCityGridRanks(rows)
	if err != nil {
		return nil, err
	}
	return ranks, tx.Commit()
}

func (s *CityGridStore) SaveProfile(ctx context.Context, playerID int64, nickname string, avatar []byte) (int64, error) {
	var avatarData any
	if len(avatar) > 0 {
		avatarData = avatar
	}
	var version int64
	err := s.db.QueryRowContext(ctx, `INSERT INTO cgr_profiles(player_id, nickname, avatar, avatar_version)
		VALUES (?, ?, ?, CASE WHEN ? IS NULL THEN 0 ELSE 1 END)
		ON CONFLICT(player_id) DO UPDATE SET nickname = excluded.nickname,
		avatar = COALESCE(excluded.avatar, cgr_profiles.avatar),
		avatar_version = cgr_profiles.avatar_version + excluded.avatar_version
		RETURNING avatar_version`, playerID, nickname, avatarData, avatarData).Scan(&version)
	return version, err
}

func (s *CityGridStore) Profile(ctx context.Context, playerID int64) (string, int64, error) {
	var nickname string
	var version int64
	err := s.db.QueryRowContext(ctx, `SELECT nickname, avatar_version FROM cgr_profiles WHERE player_id = ?`, playerID).
		Scan(&nickname, &version)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, nil
	}
	return nickname, version, err
}

func (s *CityGridStore) Avatar(ctx context.Context, playerID int64) ([]byte, error) {
	var avatar []byte
	err := s.db.QueryRowContext(ctx, `SELECT avatar FROM cgr_profiles WHERE player_id = ?`, playerID).Scan(&avatar)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return avatar, err
}

func (s *CityGridStore) Preferences(ctx context.Context, playerID int64) (model.CityGridPreferences, error) {
	var prefs model.CityGridPreferences
	var showAvatar int
	err := s.db.QueryRowContext(ctx, `SELECT color_index, show_avatar_on_grid FROM cgr_preferences WHERE player_id = ?`, playerID).
		Scan(&prefs.ColorIndex, &showAvatar)
	if errors.Is(err, sql.ErrNoRows) {
		return model.CityGridPreferences{}, nil
	}
	prefs.ShowAvatarOnGrid = showAvatar != 0
	return prefs, err
}

func (s *CityGridStore) SavePreferences(ctx context.Context, playerID int64, prefs model.CityGridPreferences) error {
	showAvatar := 0
	if prefs.ShowAvatarOnGrid {
		showAvatar = 1
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO cgr_preferences(player_id, color_index, show_avatar_on_grid)
		VALUES (?, ?, ?)
		ON CONFLICT(player_id) DO UPDATE SET color_index = excluded.color_index,
		show_avatar_on_grid = excluded.show_avatar_on_grid`, playerID, prefs.ColorIndex, showAvatar)
	return err
}
