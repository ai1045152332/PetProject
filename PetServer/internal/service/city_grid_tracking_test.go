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

func TestCityGridSettleRunDwell(t *testing.T) {
	ctx := context.Background()
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	svc := NewCityGridService(store, "app", "secret")
	start := time.Now().Add(-time.Minute).UnixMilli()
	accurate, inaccurate := 8.0, 60.0
	point := func(seconds int64, metersEast float64, accuracy *float64) model.CityGridPoint {
		return model.CityGridPoint{
			Latitude: 39.9038, Longitude: 116.4074 + metersEast/85000,
			TimestampMS: start + seconds*1000, Accuracy: accuracy,
		}
	}
	paused := point(14, 25, &accurate)
	paused.SegmentStart = true
	for _, test := range []struct {
		name      string
		points    []model.CityGridPoint
		wantCells int
	}{
		{"stationary", []model.CityGridPoint{
			point(0, 20, &accurate), point(5, 20, &accurate), point(10, 20, &accurate),
			point(15, 20, &accurate), point(20, 20, &accurate),
		}, 1},
		{"running", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 30, &accurate), point(10, 50, &accurate),
			point(15, 70, &accurate), point(21, 90, &accurate),
		}, 1},
		{"corner_cut_distance", []model.CityGridPoint{
			point(0, 10, &accurate), point(3, 21, &accurate),
			point(6, 32, &accurate), point(9, 43, &accurate),
		}, 1},
		{"less_than_20_seconds_and_30m", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 15, &accurate), point(10, 20, &accurate),
			point(15, 25, &accurate), point(19, 30, &accurate),
		}, 0},
		{"speed_reset", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 20, &accurate), point(10, 65, &accurate),
			point(15, 70, &accurate), point(20, 75, &accurate), point(25, 80, &accurate),
		}, 0},
		{"tunnel_gap", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 20, &accurate), point(16, 30, &accurate),
			point(21, 35, &accurate), point(26, 40, &accurate),
		}, 0},
		{"poor_accuracy", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 20, &accurate), point(10, 25, &inaccurate),
			point(15, 30, &accurate), point(20, 35, &accurate), point(25, 40, &accurate),
		}, 0},
		{"paused", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 18, &accurate), point(10, 25, &accurate),
			paused, point(18, 32, &accurate), point(23, 39, &accurate), point(28, 46, &accurate),
		}, 0},
		{"left_and_returned", []model.CityGridPoint{
			point(0, 85, &accurate), point(5, 95, &accurate), point(10, 105, &accurate),
			point(15, 95, &accurate), point(20, 85, &accurate), point(25, 75, &accurate),
		}, 0},
		{"legacy_does_not_claim", []model.CityGridPoint{
			point(0, 10, nil), point(5, 20, nil), point(10, 30, nil),
			point(15, 40, nil), point(20, 50, nil),
		}, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			tokenHash := sha256.Sum256([]byte(test.name))
			playerID, err := store.CreateSession(ctx, test.name, tokenHash[:], start, start+120000)
			if err != nil {
				t.Fatal(err)
			}
			run := model.CityGridRun{RunID: test.name, City: model.CityGridBeijing, Points: test.points}
			got, err := svc.SettleRun(ctx, playerID, run)
			if err != nil || got.NewCells != test.wantCells {
				t.Fatalf("settlement = %+v, %v; want %d new cells", got, err, test.wantCells)
			}
			if test.name == "stationary" && (got.Distance != 0 || got.DurationMS != cityGridDwellMS) {
				t.Fatalf("stationary settlement = %+v", got)
			}
			retry, err := svc.SettleRun(ctx, playerID, run)
			if err != nil || retry != got {
				t.Fatalf("retry settlement = %+v, %v; want %+v", retry, err, got)
			}
		})
	}
}
