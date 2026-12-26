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
	if _, err := tx.ExecContext(ctx, cityGridSchema); err != nil {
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
	return tx.Commit()
}

// AdminPlayers returns a stable page and both counts from one snapshot.
func (s *CityGridStore) AdminPlayers(ctx context.Context, query string, limit, offset int) (model.CityGridAdminPlayerList, error) {
	list := model.CityGridAdminPlayerList{Players: []model.CityGridAdminPlayer{}}
	rows, err := s.db.QueryContext(ctx, `WITH players AS (
		SELECT p.id, COALESCE(NULLIF(profile.nickname, ''), printf('玩家 %d', p.id)) AS nickname,
			p.first_login_ms, p.last_login_ms
		FROM cgr_players AS p
		LEFT JOIN cgr_profiles AS profile ON profile.player_id = p.id
	), matching AS (
		SELECT id, nickname, first_login_ms, last_login_ms FROM players
		WHERE ?1 = '' OR CAST(id AS TEXT) = ?1 OR instr(lower(nickname), lower(?1)) > 0
	), page AS (
		SELECT id, nickname, first_login_ms, last_login_ms FROM matching ORDER BY id DESC LIMIT ?2 OFFSET ?3
	)
	SELECT (SELECT COUNT(*) FROM cgr_players), (SELECT COUNT(*) FROM matching), page.id,
		COALESCE(page.nickname, ''), page.first_login_ms, page.last_login_ms,
		(SELECT COUNT(*) FROM cgr_cells WHERE city = ?4 AND player_id = page.id)
	FROM (SELECT 1) AS counts LEFT JOIN page ON true
	ORDER BY page.id DESC`, query, limit, offset, model.CityGridBeijing)
	if err != nil {
		return list, err
	}
	defer rows.Close()
	for rows.Next() {
		var id sql.NullInt64
		var player model.CityGridAdminPlayer
		err := rows.Scan(&list.Total, &list.Matched, &id, &player.Nickname, &player.FirstLoginMS, &player.LastLoginMS, &player.Cells)
		if err != nil {
			return list, err
		}
		if id.Valid {
			player.PlayerID = id.Int64
			list.Players = append(list.Players, player)
		}
	}
	return list, rows.Err()
}
