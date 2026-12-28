package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"petserver/internal/model"
)

const cityGridPointsSchema = `
CREATE TABLE IF NOT EXISTS cgr_points (
    player_id INTEGER PRIMARY KEY REFERENCES cgr_players(id),
    balance INTEGER NOT NULL CHECK (balance >= 0),
    checkin_day INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cgr_invite_rewards (
    invitee_id INTEGER PRIMARY KEY REFERENCES cgr_players(id)
);
CREATE TABLE IF NOT EXISTS cgr_skins (
    player_id INTEGER NOT NULL REFERENCES cgr_players(id),
    color_index INTEGER NOT NULL,
    PRIMARY KEY (player_id, color_index)
) WITHOUT ROWID;
`

var ErrCityGridPointsInsufficient = errors.New("积分不足")

const (
	cityGridInvitePoints  = 30
	cityGridCheckinPoints = 10
	cityGridSkinPrice     = 50
)

type CityGridWallet struct {
	Balance       int   `json:"balance"`
	CheckedIn     bool  `json:"checkedIn"`
	Owned         []int `json:"owned"`
	SkinPrice     int   `json:"skinPrice"`
	InvitePoints  int   `json:"invitePoints"`
	CheckinPoints int   `json:"checkinPoints"`
}

func cityGridCheckinDay(now time.Time) int {
	year, month, day := now.In(cityGridSeasonLocation).Date()
	return year*10000 + int(month)*100 + day
}

func (s *CityGridStore) Wallet(ctx context.Context, playerID int64, action string, skin int) (CityGridWallet, error) {
	day := cityGridCheckinDay(s.now())
	wallet := CityGridWallet{Owned: []int{}, SkinPrice: cityGridSkinPrice, InvitePoints: cityGridInvitePoints, CheckinPoints: cityGridCheckinPoints}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return wallet, err
	}
	defer tx.Rollback()
	switch action {
	case "checkin":
		_, err = tx.ExecContext(ctx, `INSERT INTO cgr_points(player_id,balance,checkin_day) VALUES (?,?,?)
			ON CONFLICT(player_id) DO UPDATE SET balance=balance+excluded.balance, checkin_day=excluded.checkin_day
			WHERE cgr_points.checkin_day < excluded.checkin_day`, playerID, cityGridCheckinPoints, day)
	case "redeem":
		err = redeemCityGridSkin(ctx, tx, playerID, skin)
	}
	if err != nil {
		return wallet, err
	}
	var checkedDay int
	err = tx.QueryRowContext(ctx, `SELECT balance,checkin_day FROM cgr_points WHERE player_id=?`, playerID).Scan(&wallet.Balance, &checkedDay)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return wallet, err
	}
	wallet.CheckedIn = checkedDay >= day
	rows, err := tx.QueryContext(ctx, `SELECT color_index FROM cgr_skins WHERE player_id=? ORDER BY color_index`, playerID)
	if err != nil {
		return wallet, err
	}
	defer rows.Close()
	for rows.Next() {
		var index int
		if err := rows.Scan(&index); err != nil {
			return wallet, err
		}
		wallet.Owned = append(wallet.Owned, index)
	}
	if err := rows.Err(); err != nil {
		return wallet, err
	}
	return wallet, tx.Commit()
}

func redeemCityGridSkin(ctx context.Context, tx *sql.Tx, playerID int64, skin int) error {
	result, err := tx.ExecContext(ctx, `INSERT INTO cgr_skins(player_id,color_index) VALUES (?,?) ON CONFLICT DO NOTHING`, playerID, skin)
	if err != nil {
		return err
	}
	inserted, err := result.RowsAffected()
	if err != nil || inserted == 0 {
		return err
	}
	result, err = tx.ExecContext(ctx, `UPDATE cgr_points SET balance=balance-? WHERE player_id=? AND balance>=?`, cityGridSkinPrice, playerID, cityGridSkinPrice)
	if err != nil {
		return err
	}
	updated, err := result.RowsAffected()
	if err == nil && updated == 0 {
		return ErrCityGridPointsInsufficient
	}
	return err
}

func (s *CityGridStore) OwnsSkin(ctx context.Context, playerID int64, skin int) (bool, error) {
	if skin < model.CityGridColorCount {
		return true, nil
	}
	var owned bool
	err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM cgr_skins WHERE player_id=? AND color_index=?)`, playerID, skin).Scan(&owned)
	return owned, err
}

func rewardCityGridInvite(ctx context.Context, tx *sql.Tx, inviter, invitee int64) error {
	result, err := tx.ExecContext(ctx, `INSERT INTO cgr_invite_rewards(invitee_id)
		SELECT ? WHERE NOT EXISTS(SELECT 1 FROM cgr_friends WHERE player_id=?)
		ON CONFLICT DO NOTHING`, invitee, invitee)
	if err != nil {
		return err
	}
	inserted, err := result.RowsAffected()
	if err != nil || inserted == 0 {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO cgr_points(player_id,balance) VALUES (?,?)
		ON CONFLICT(player_id) DO UPDATE SET balance=balance+excluded.balance`, inviter, cityGridInvitePoints)
	return err
}
