package storage

import (
	"context"
	"database/sql"
	"fmt"

	"petserver/internal/model"
)

func initCityGridSchema(db *sql.DB) error {
	ctx := context.Background()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, cityGridSchema+cityGridSeasonSchema+cityGridPointsSchema); err != nil {
		return err
	}
	// Old player rows carry no first-login time. Leave missing timestamps NULL.
	for _, column := range []string{"first_login_ms", "last_login_ms"} {
		var exists bool
		err := tx.QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM pragma_table_info('cgr_players') WHERE name = ?
		)`, column).Scan(&exists)
		if err != nil {
			return err
		}
		if !exists {
			if _, err := tx.ExecContext(ctx, `ALTER TABLE cgr_players ADD COLUMN `+column+` INTEGER`); err != nil {
				return fmt.Errorf("添加玩家登录时间列 %s: %w", column, err)
			}
		}
	}
	// Every player has usable defaults, including accounts created before
	// defaults were initialized with the player row.
	if _, err := tx.ExecContext(ctx, `UPDATE cgr_profiles
		SET nickname = printf('玩家 %d', player_id)
		WHERE trim(nickname) = ''`); err != nil {
		return fmt.Errorf("补齐玩家默认昵称: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO cgr_profiles(player_id, nickname, avatar_version)
		SELECT id, printf('玩家 %d', id), 0 FROM cgr_players`); err != nil {
		return fmt.Errorf("初始化玩家默认昵称: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO cgr_preferences(player_id, color_index, show_avatar_on_grid)
		SELECT id, id % ?, 0 FROM cgr_players`, model.CityGridColorCount); err != nil {
		return fmt.Errorf("初始化玩家默认颜色: %w", err)
	}
	return tx.Commit()
}

// AdminPlayers returns a stable page and both counts from one snapshot.
func (s *CityGridStore) AdminPlayers(ctx context.Context, query string, limit, offset int) (model.CityGridAdminPlayerList, error) {
	list := model.CityGridAdminPlayerList{Players: []model.CityGridAdminPlayer{}}
	rows, err := s.db.QueryContext(ctx, `WITH players AS (
		SELECT p.id, COALESCE(NULLIF(profile.nickname, ''), printf('玩家 %d', p.id)) AS nickname,
			COALESCE(profile.avatar_version, 0) AS avatar_version,
			p.first_login_ms, p.last_login_ms
		FROM cgr_players AS p
		LEFT JOIN cgr_profiles AS profile ON profile.player_id = p.id
	), matching AS (
		SELECT id, nickname, avatar_version, first_login_ms, last_login_ms FROM players
		WHERE ?1 = '' OR CAST(id AS TEXT) = ?1 OR instr(lower(nickname), lower(?1)) > 0
	), page AS MATERIALIZED (
		SELECT id, nickname, avatar_version, first_login_ms, last_login_ms
		FROM matching ORDER BY id DESC LIMIT ?2 OFFSET ?3
	), run_stats AS MATERIALIZED (
		SELECT player_id, COUNT(*) AS run_count,
			COALESCE(SUM(CASE WHEN json_valid(summary)
				THEN COALESCE(CAST(json_extract(summary, '$.distance') AS INTEGER), 0)
				ELSE 0 END), 0) AS total_distance_m,
			COALESCE(SUM(CASE WHEN json_valid(summary)
				THEN COALESCE(CAST(json_extract(summary, '$.movingDurationMs') AS INTEGER),
					CAST(json_extract(summary, '$.durationMs') AS INTEGER), 0)
				ELSE 0 END), 0) AS total_duration_ms,
			MAX(CASE WHEN json_valid(summary)
				THEN CAST(json_extract(summary, '$.settledAtMs') AS INTEGER)
				ELSE NULL END) AS last_settled_at_ms
		FROM cgr_runs
		WHERE player_id IN (SELECT id FROM page)
		GROUP BY player_id
	), city_stats AS MATERIALIZED (
		SELECT player_id, city, COUNT(*) AS cells
		FROM cgr_cells
		WHERE player_id IN (SELECT id FROM page)
		GROUP BY player_id, city
	)
	SELECT (SELECT COUNT(*) FROM cgr_players), (SELECT COUNT(*) FROM matching), page.id,
		COALESCE(page.nickname, ''), COALESCE(page.avatar_version, 0), page.first_login_ms, page.last_login_ms,
		prefs.color_index, prefs.show_avatar_on_grid,
		(SELECT COUNT(*) FROM cgr_friends WHERE player_id = page.id),
		COALESCE(run_stats.run_count, 0), COALESCE(run_stats.total_distance_m, 0),
		COALESCE(run_stats.total_duration_ms, 0), run_stats.last_settled_at_ms,
		city_stats.city, city_stats.cells
	FROM (SELECT 1) AS counts LEFT JOIN page ON true
		LEFT JOIN cgr_preferences AS prefs ON prefs.player_id = page.id
		LEFT JOIN run_stats ON run_stats.player_id = page.id
		LEFT JOIN city_stats ON city_stats.player_id = page.id
		ORDER BY page.id DESC, city_stats.cells DESC, city_stats.city`,
		query, limit, offset)
	if err != nil {
		return list, err
	}
	defer rows.Close()
	for rows.Next() {
		var id sql.NullInt64
		var nickname string
		var avatarVersion int64
		var firstLoginMS, lastLoginMS, colorIndex, showAvatar, lastSettledAtMS sql.NullInt64
		var friendCount, runCount, totalDistanceM, totalDurationMS int64
		var city sql.NullString
		var cityCells sql.NullInt64
		err := rows.Scan(&list.Total, &list.Matched, &id, &nickname, &avatarVersion,
			&firstLoginMS, &lastLoginMS, &colorIndex, &showAvatar,
			&friendCount, &runCount, &totalDistanceM, &totalDurationMS, &lastSettledAtMS,
			&city, &cityCells)
		if err != nil {
			return list, err
		}
		if !id.Valid {
			continue
		}
		if len(list.Players) == 0 || list.Players[len(list.Players)-1].PlayerID != id.Int64 {
			player := model.CityGridAdminPlayer{
				PlayerID:              id.Int64,
				Nickname:              nickname,
				AvatarVersion:         avatarVersion,
				FriendCount:           int(friendCount),
				RunCount:              int(runCount),
				TotalDistanceM:        int(totalDistanceM),
				TotalMovingDurationMS: totalDurationMS,
				Cities:                []model.CityGridAdminPlayerCity{},
				FirstLoginMS:          nullableInt64(firstLoginMS),
				LastLoginMS:           nullableInt64(lastLoginMS),
				LastSettledAtMS:       nullableInt64(lastSettledAtMS),
			}
			if colorIndex.Valid {
				value := int(colorIndex.Int64)
				player.ColorIndex = &value
			}
			if showAvatar.Valid {
				value := showAvatar.Int64 != 0
				player.ShowAvatarOnGrid = &value
			}
			list.Players = append(list.Players, player)
		}
		if city.Valid && cityCells.Valid {
			player := &list.Players[len(list.Players)-1]
			player.Cities = append(player.Cities, model.CityGridAdminPlayerCity{
				City:  city.String,
				Cells: int(cityCells.Int64),
			})
			player.Cells += int(cityCells.Int64)
			player.Area = player.Cells * model.CityGridCellArea
			player.CityCount = len(player.Cities)
		}
	}
	return list, rows.Err()
}

func nullableInt64(value sql.NullInt64) *int64 {
	if !value.Valid {
		return nil
	}
	result := value.Int64
	return &result
}
