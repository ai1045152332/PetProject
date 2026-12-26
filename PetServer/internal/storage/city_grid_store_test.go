package storage

import (
	"context"
	"crypto/sha256"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"petserver/internal/model"
)

func TestCityGridNewPlayersReceiveDefaultProfileAndColor(t *testing.T) {
	store, err := NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	for _, tc := range []struct {
		openID    string
		token     string
		wantColor int
	}{
		{openID: "first-player", token: "first-token", wantColor: 1},
		{openID: "second-player", token: "second-token", wantColor: 2},
	} {
		playerID, err := store.CreateSession(ctx, tc.openID, []byte(tc.token), 1, 100)
		if err != nil {
			t.Fatal(err)
		}
		nickname, avatarVersion, err := store.Profile(ctx, playerID)
		if err != nil {
			t.Fatal(err)
		}
		if nickname != defaultCityGridNickname(playerID) || avatarVersion != 0 {
			t.Fatalf("player %d defaults = nickname %q, avatar version %d", playerID, nickname, avatarVersion)
		}
		prefs, err := store.Preferences(ctx, playerID)
		if err != nil {
			t.Fatal(err)
		}
		if prefs.ColorIndex != tc.wantColor || prefs.ShowAvatarOnGrid {
			t.Fatalf("player %d preferences = %+v, want default color %d", playerID, prefs, tc.wantColor)
		}
	}
}

func TestCityGridPreferencesVisibleToOtherPlayers(t *testing.T) {
	store, err := NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	if err := store.AdvanceSeason(ctx, store.now().Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	ownerHash := sha256.Sum256([]byte("owner"))
	viewerHash := sha256.Sum256([]byte("viewer"))
	ownerID, err := store.CreateSession(ctx, "owner", ownerHash[:], 1, 100)
	if err != nil {
		t.Fatal(err)
	}
	viewerID, err := store.CreateSession(ctx, "viewer", viewerHash[:], 1, 100)
	if err != nil {
		t.Fatal(err)
	}
	prefs := model.CityGridPreferences{ColorIndex: 18, ShowAvatarOnGrid: true}
	if err := store.SavePreferences(ctx, ownerID, prefs); err != nil {
		t.Fatal(err)
	}
	version, err := store.SaveProfile(ctx, ownerID, "Alice", []byte("avatar"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.ExecContext(ctx, `INSERT INTO cgr_cells(city, row, col, player_id) VALUES (?, 1, 2, ?), (?, 2, 3, ?)`,
		model.CityGridBeijing, ownerID, model.CityGridBeijing, viewerID); err != nil {
		t.Fatal(err)
	}

	saved, err := store.Preferences(ctx, ownerID)
	if err != nil {
		t.Fatal(err)
	}
	if saved != prefs {
		t.Fatalf("saved preferences = %+v, want %+v", saved, prefs)
	}
	cell, err := store.findCell(ctx, 1, 2)
	if err != nil {
		t.Fatal(err)
	}
	if cell.ColorIndex == nil || *cell.ColorIndex != 18 || !cell.ShowAvatarOnGrid || cell.AvatarVersion != version {
		t.Fatalf("nearby cell did not expose owner's public preferences: %+v", cell)
	}
	nowMS := store.now().UnixMilli()
	for i, player := range []int64{ownerID, viewerID} {
		runID := fmt.Sprintf("rank-%d", i)
		if _, err := store.SettleRun(ctx, player, []byte(runID), []model.CityGridClaim{{
			CityGridCoordinate: model.CityGridCoordinate{Row: i + 1, Col: i + 2}, QualifiedAtMS: nowMS,
		}}, model.CityGridCoordinate{}, model.CityGridSummary{
			RunID: runID, City: model.CityGridBeijing, SettledAtMS: nowMS,
		}); err != nil {
			t.Fatal(err)
		}
	}
	ranks, err := store.Leaderboard(ctx, model.CityGridBeijing, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(ranks) != 2 || ranks[0].ColorIndex == nil || *ranks[0].ColorIndex != 18 {
		t.Fatalf("leaderboard did not expose chosen color: %+v", ranks)
	}
}

func TestCityGridNearbyRateUsesOneKilometreCircle(t *testing.T) {
	store, err := NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	hash := sha256.Sum256([]byte("nearby-player"))
	playerID, err := store.CreateSession(ctx, "nearby-player", hash[:], 1, 100)
	if err != nil {
		t.Fatal(err)
	}
	summary, err := store.SettleRun(ctx, playerID, []byte("nearby-request"),
		[]model.CityGridClaim{
			{CityGridCoordinate: model.CityGridCoordinate{Row: 0, Col: 0}, QualifiedAtMS: 1},
			{CityGridCoordinate: model.CityGridCoordinate{Row: 10, Col: 0}, QualifiedAtMS: 1},
			{CityGridCoordinate: model.CityGridCoordinate{Row: 10, Col: 1}, QualifiedAtMS: 1},
		},
		model.CityGridCoordinate{Row: 0, Col: 0},
		model.CityGridSummary{RunID: "nearby-run-1", City: model.CityGridBeijing, SettledAtMS: 1})
	if err != nil {
		t.Fatal(err)
	}
	if summary.NearbyRate != 0.6 {
		t.Fatalf("nearby rate = %v, want 0.6", summary.NearbyRate)
	}
}

func (s *CityGridStore) findCell(ctx context.Context, row, col int) (model.CityGridCell, error) {
	cells, err := s.NearbyCells(ctx, model.CityGridBeijing, model.CityGridCoordinate{Row: 0, Col: 0}, 10)
	if err != nil {
		return model.CityGridCell{}, err
	}
	for _, cell := range cells {
		if cell.Row == row && cell.Col == col {
			return cell, nil
		}
	}
	return model.CityGridCell{}, nil
}
