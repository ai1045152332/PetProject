package storage

import (
	"context"
	"database/sql"
	"path/filepath"
	"strconv"
	"testing"

	"petserver/internal/model"
)

func TestCityGridAdminPlayers(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "city-grid.db")
	legacy, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = legacy.ExecContext(ctx, `CREATE TABLE cgr_players (id INTEGER PRIMARY KEY, openid TEXT NOT NULL UNIQUE);
		INSERT INTO cgr_players(id, openid) VALUES (1, 'legacy-openid');`)
	if closeErr := legacy.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil {
		t.Fatal(err)
	}

	store, err := NewCityGridStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	initial, err := store.AdminPlayers(ctx, "", 10, 0)
	if err != nil || len(initial.Players) != 1 || initial.Players[0].FirstLoginMS != nil || initial.Players[0].LastLoginMS != nil {
		t.Fatalf("legacy players = %+v, err = %v", initial, err)
	}
	legacyID, err := store.CreateSession(ctx, "legacy-openid", []byte("legacy-session"), 10, 1000)
	if err != nil || legacyID != 1 {
		t.Fatalf("legacy player ID = %d, err = %v", legacyID, err)
	}
	newID, err := store.CreateSession(ctx, "new-openid", []byte("new-session"), 20, 1000)
	if err != nil {
		t.Fatal(err)
	}
	sameID, err := store.CreateSession(ctx, "new-openid", []byte("repeat-session"), 30, 1000)
	if err != nil || sameID != newID {
		t.Fatalf("repeat login player ID = %d, want %d, err = %v", sameID, newID, err)
	}
	if _, err := store.CreateSession(ctx, "new-openid", []byte("repeat-session"), 40, 1000); err == nil {
		t.Fatal("expected a duplicate session hash to fail")
	}
	if _, err := store.SaveProfile(ctx, newID, "小明_A", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.ExecContext(ctx, `INSERT INTO cgr_cells(city, row, col, player_id) VALUES (?, 1, 2, ?), ('other', 1, 2, ?)`, model.CityGridBeijing, newID, newID); err != nil {
		t.Fatal(err)
	}

	first, err := store.AdminPlayers(ctx, "", 1, 0)
	if err != nil || first.Total != 2 || first.Matched != 2 || len(first.Players) != 1 {
		t.Fatalf("first page = %+v, err = %v", first, err)
	}
	player := first.Players[0]
	if player.PlayerID != newID || player.Nickname != "小明_A" || player.Cells != 1 ||
		player.FirstLoginMS == nil || *player.FirstLoginMS != 20 || player.LastLoginMS == nil || *player.LastLoginMS != 30 {
		t.Fatalf("new player = %+v", player)
	}
	second, err := store.AdminPlayers(ctx, "", 1, 1)
	if err != nil || len(second.Players) != 1 {
		t.Fatalf("second page = %+v, err = %v", second, err)
	}
	player = second.Players[0]
	if player.PlayerID != legacyID || player.Nickname != "玩家 1" || player.Cells != 0 ||
		player.FirstLoginMS != nil || player.LastLoginMS == nil || *player.LastLoginMS != 10 {
		t.Fatalf("legacy player after login = %+v", player)
	}

	for search, wantID := range map[string]int64{"明_a": newID, strconv.FormatInt(legacyID, 10): legacyID, "玩家 1": legacyID} {
		list, err := store.AdminPlayers(ctx, search, 10, 0)
		if err != nil || list.Total != 2 || list.Matched != 1 || len(list.Players) != 1 || list.Players[0].PlayerID != wantID {
			t.Fatalf("search %q = %+v, err = %v", search, list, err)
		}
	}
	empty, err := store.AdminPlayers(ctx, "%", 10, 0)
	if err != nil || empty.Total != 2 || empty.Matched != 0 || empty.Players == nil || len(empty.Players) != 0 {
		t.Fatalf("unmatched search = %+v, err = %v", empty, err)
	}
	pastLast, err := store.AdminPlayers(ctx, "", 1, 2)
	if err != nil || pastLast.Total != 2 || pastLast.Matched != 2 || len(pastLast.Players) != 0 {
		t.Fatalf("past last page = %+v, err = %v", pastLast, err)
	}

	reopened, err := NewCityGridStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	persisted, err := reopened.AdminPlayers(ctx, "", 10, 0)
	if err != nil || persisted.Total != 2 {
		t.Fatalf("after reopening = %+v, err = %v", persisted, err)
	}
}
