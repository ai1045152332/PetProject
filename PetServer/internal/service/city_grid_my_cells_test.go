package service

import (
	"context"
	"crypto/sha256"
	"path/filepath"
	"testing"
	"time"

	"petserver/internal/model"
	"petserver/internal/storage"
)

func TestCityGridMyCellsGroupsOwnedCellsByCity(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	createPlayer := func(openID string) int64 {
		hash := sha256.Sum256([]byte(openID))
		playerID, err := store.CreateSession(ctx, openID, hash[:], 1, 100)
		if err != nil {
			t.Fatal(err)
		}
		return playerID
	}
	ownerID := createPlayer("owner")
	otherID := createPlayer("other")
	nowMS := time.Now().UnixMilli()
	if _, err := store.ReportCells(ctx, ownerID, "owner-beijing", model.CityGridBeijing,
		[]model.CityGridCoordinate{{Row: 1, Col: 2}, {Row: 0, Col: 5}, {Row: 0, Col: 1}}, nowMS); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReportCells(ctx, ownerID, "owner-tianjin", "120000",
		[]model.CityGridCoordinate{{Row: 4, Col: 4}, {Row: 3, Col: 9}}, nowMS); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReportCells(ctx, otherID, "other-beijing", model.CityGridBeijing,
		[]model.CityGridCoordinate{{Row: 7, Col: 7}}, nowMS); err != nil {
		t.Fatal(err)
	}

	svc := NewCityGridService(store, "app", "secret")
	result, err := svc.MyCells(ctx, ownerID)
	if err != nil {
		t.Fatal(err)
	}
	if result.TotalCells != 5 || result.Area != 5*model.CityGridCellArea {
		t.Fatalf("unexpected totals: %+v", result)
	}
	if len(result.Cities) != 2 {
		t.Fatalf("cities = %+v, want 2 entries", result.Cities)
	}
	beijing := result.Cities[0]
	if beijing.City != model.CityGridBeijing || beijing.Name != CityGridCityName(model.CityGridBeijing) {
		t.Fatalf("first city = %+v", beijing)
	}
	if beijing.Cells != 3 || beijing.Area != 3*model.CityGridCellArea {
		t.Fatalf("beijing counts = %+v", beijing)
	}
	want := []model.CityGridCoordinate{{Row: 0, Col: 1}, {Row: 0, Col: 5}, {Row: 1, Col: 2}}
	if len(beijing.Coordinates) != len(want) {
		t.Fatalf("beijing coordinates = %+v", beijing.Coordinates)
	}
	for i, coordinate := range beijing.Coordinates {
		if coordinate != want[i] {
			t.Fatalf("beijing coordinates[%d] = %+v, want %+v", i, coordinate, want[i])
		}
	}
	tianjin := result.Cities[1]
	if tianjin.City != "120000" || tianjin.Name != "天津市" {
		t.Fatalf("second city = %+v", tianjin)
	}
	if tianjin.Cells != 2 || tianjin.Area != 2*model.CityGridCellArea {
		t.Fatalf("tianjin counts = %+v", tianjin)
	}
	if len(tianjin.Coordinates) != 2 || tianjin.Coordinates[0] != (model.CityGridCoordinate{Row: 3, Col: 9}) ||
		tianjin.Coordinates[1] != (model.CityGridCoordinate{Row: 4, Col: 4}) {
		t.Fatalf("tianjin coordinates = %+v", tianjin.Coordinates)
	}
	for _, city := range result.Cities {
		for _, coordinate := range city.Coordinates {
			if coordinate == (model.CityGridCoordinate{Row: 7, Col: 7}) {
				t.Fatal("another player's cell leaked into the result")
			}
		}
	}
}

func TestCityGridMyCellsReturnsEmptyListsForNewPlayer(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	hash := sha256.Sum256([]byte("new-player"))
	playerID, err := store.CreateSession(ctx, "new-player", hash[:], 1, 100)
	if err != nil {
		t.Fatal(err)
	}
	result, err := NewCityGridService(store, "app", "secret").MyCells(ctx, playerID)
	if err != nil {
		t.Fatal(err)
	}
	if result.TotalCells != 0 || result.Area != 0 {
		t.Fatalf("unexpected totals: %+v", result)
	}
	if result.Cities == nil || len(result.Cities) != 0 {
		t.Fatalf("cities = %+v, want an empty list", result.Cities)
	}
}
