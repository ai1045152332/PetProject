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
		{"single_first_point", []model.CityGridPoint{
			point(0, 20, &accurate),
		}, 1},
		{"first_point_bad_accuracy", []model.CityGridPoint{
			point(0, 20, &inaccurate), point(1, 20, &accurate),
		}, 1},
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
		}, 1},
		{"speed_reset", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 20, &accurate), point(10, 65, &accurate),
			point(15, 70, &accurate), point(20, 75, &accurate), point(25, 80, &accurate),
		}, 1},
		{"tunnel_gap", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 20, &accurate), point(16, 30, &accurate),
			point(21, 35, &accurate), point(26, 40, &accurate),
		}, 1},
		{"poor_accuracy", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 20, &accurate), point(10, 25, &inaccurate),
			point(15, 30, &accurate), point(20, 35, &accurate), point(25, 40, &accurate),
		}, 1},
		{"paused", []model.CityGridPoint{
			point(0, 10, &accurate), point(5, 18, &accurate), point(10, 25, &accurate),
			paused, point(18, 32, &accurate), point(23, 39, &accurate), point(28, 46, &accurate),
		}, 1},
		{"left_and_returned", []model.CityGridPoint{
			point(0, 45, &accurate), point(5, 55, &accurate), point(10, 65, &accurate),
			point(15, 55, &accurate), point(20, 45, &accurate), point(25, 35, &accurate),
		}, 1},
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

func TestCityGridTrackingRebasesInitialLocationJump(t *testing.T) {
	accuracy := 5.0
	firstLat, firstLng := cityGridTestHexCenter(model.CityGridBeijing, 0, 0)
	secondLat, secondLng := cityGridTestHexCenter(model.CityGridBeijing, 0, 3)
	point := func(latitude, longitude float64, timestampMS int64) model.CityGridPoint {
		return model.CityGridPoint{
			Latitude: latitude, Longitude: longitude, TimestampMS: timestampMS, Accuracy: &accuracy,
		}
	}
	tracking := cityGridTracking{city: model.CityGridBeijing, allowInitialClaim: true}
	_, _, _, firstClaim := tracking.add(point(firstLat, firstLng, 0))
	expectedFirst := cityGridCellOfCity(model.CityGridBeijing, firstLat, firstLng)
	if firstClaim == nil || *firstClaim != expectedFirst {
		t.Fatalf("first sample claim = %+v, want %+v", firstClaim, expectedFirst)
	}
	if _, _, _, qualified := tracking.add(point(secondLat, secondLng, 1000)); qualified != nil {
		t.Fatalf("startup jump unexpectedly qualified: %+v", qualified)
	}
	if tracking.cellSince != 1000 {
		t.Fatalf("startup jump was not rebased: cellSince = %d", tracking.cellSince)
	}
	for _, timestampMS := range []int64{5000, 10000, 15000} {
		if _, _, _, qualified := tracking.add(point(secondLat, secondLng, timestampMS)); qualified != nil {
			t.Fatalf("sample at %d unexpectedly qualified: %+v", timestampMS, qualified)
		}
	}
	_, _, _, qualified := tracking.add(point(secondLat, secondLng, 21000))
	if qualified == nil {
		t.Fatal("stable position did not qualify after the 20 second dwell")
	}
	expected := cityGridCellOfCity(model.CityGridBeijing, secondLat, secondLng)
	if *qualified != expected {
		t.Fatalf("qualified cell = %+v, want %+v", *qualified, expected)
	}
}
