package service

import (
	"context"
	"crypto/sha256"
	"errors"
	"math"
	"path/filepath"
	"testing"
	"time"

	"petserver/internal/model"
	"petserver/internal/storage"
)

func TestCityGridHexCellsContainTheirCoordinates(t *testing.T) {
	radius := math.Sqrt(2 * float64(model.CityGridCellArea) / (3 * math.Sqrt(3)))
	width := math.Sqrt(3) * radius
	offsets := [][2]float64{
		{0, radius * 0.9},
		{width / 2 * 0.9, radius / 2 * 0.9},
		{width / 2 * 0.9, -radius / 2 * 0.9},
		{0, -radius * 0.9},
		{-width / 2 * 0.9, -radius / 2 * 0.9},
		{-width / 2 * 0.9, radius / 2 * 0.9},
	}
	_, _, referenceLatitude := cityGridGridParams(model.CityGridBeijing)
	metersPerDegreeLng := cityGridMetersDeg * math.Cos(referenceLatitude*math.Pi/180)
	for row := -3; row <= 3; row++ {
		for col := -3; col <= 3; col++ {
			latitude, longitude := cityGridTestHexCenter(model.CityGridBeijing, row, col)
			if got := cityGridCellOfCity(model.CityGridBeijing, latitude, longitude); got.Row != row || got.Col != col {
				t.Fatalf("center (%d,%d) mapped to %+v", row, col, got)
			}
			for _, offset := range offsets {
				pointLat := latitude + offset[1]/cityGridMetersDeg
				pointLng := longitude + offset[0]/metersPerDegreeLng
				if got := cityGridCellOfCity(model.CityGridBeijing, pointLat, pointLng); got.Row != row || got.Col != col {
					t.Fatalf("inside point for (%d,%d) mapped to %+v", row, col, got)
				}
			}
		}
	}
}

func TestCityGridNearbyAcceptsCellCentersAtCityBoundary(t *testing.T) {
	if !cityGridNearbyInCity(model.CityGridBeijing, 39.399551, 116.5) {
		t.Fatal("boundary cell center should be accepted for nearby loading")
	}
	if cityGridNearbyInCity(model.CityGridBeijing, 39.38, 116.5) {
		t.Fatal("distant position outside the city should be rejected")
	}
}

func cityGridTestHexCenter(city string, row, col int) (latitude, longitude float64) {
	originLatitude, originLongitude, referenceLatitude := cityGridGridParams(city)
	radius := math.Sqrt(2 * float64(model.CityGridCellArea) / (3 * math.Sqrt(3)))
	width := math.Sqrt(3) * radius
	metersPerDegreeLng := cityGridMetersDeg * math.Cos(referenceLatitude*math.Pi/180)
	eastMeters := (float64(col) + float64(absInt(row)%2)*0.5) * width
	southMeters := float64(row)*1.5*radius + radius
	return originLatitude - southMeters/cityGridMetersDeg, originLongitude + eastMeters/metersPerDegreeLng
}

func absInt(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

func TestCityGridPreferencesMergeAndValidate(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	hash := sha256.Sum256([]byte("token"))
	playerID, err := store.CreateSession(ctx, "owner", hash[:], 1, 100)
	if err != nil {
		t.Fatal(err)
	}
	svc := NewCityGridService(store, "app", "secret")
	color, show := 18, true
	prefs, err := svc.SavePreferences(ctx, playerID, &color, &show)
	if err != nil || prefs.ColorIndex != 18 || !prefs.ShowAvatarOnGrid {
		t.Fatalf("save preferences = %+v, %v", prefs, err)
	}
	nextColor := 19
	prefs, err = svc.SavePreferences(ctx, playerID, &nextColor, nil)
	if err != nil || prefs.ColorIndex != 19 || !prefs.ShowAvatarOnGrid {
		t.Fatalf("partial update lost avatar setting: %+v, %v", prefs, err)
	}
	invalid := model.CityGridColorCount
	if _, err := svc.SavePreferences(ctx, playerID, &invalid, nil); !errors.Is(err, ErrCityGridInvalid) {
		t.Fatalf("invalid color error = %v", err)
	}
	if _, err := svc.SavePreferences(ctx, playerID, nil, nil); !errors.Is(err, ErrCityGridInvalid) {
		t.Fatalf("empty update error = %v", err)
	}
}

func TestCityGridInviteAddsFriendToLeaderboard(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	createPlayer := func(name string) int64 {
		hash := sha256.Sum256([]byte(name))
		playerID, err := store.CreateSession(ctx, name, hash[:], 1, 100)
		if err != nil {
			t.Fatal(err)
		}
		return playerID
	}
	inviterID := createPlayer("inviter")
	inviteeID := createPlayer("invitee")
	outsiderID := createPlayer("outsider")
	start := time.Now().Add(-time.Minute)
	if err := store.AdvanceSeason(ctx, start); err != nil {
		t.Fatal(err)
	}
	for _, playerID := range []int64{inviterID, outsiderID} {
		claim := model.CityGridClaim{QualifiedAtMS: start.Add(time.Second).UnixMilli()}
		if _, err := store.SettleRun(ctx, playerID, []byte("qualifying-run"), []model.CityGridClaim{claim},
			model.CityGridCoordinate{}, model.CityGridSummary{
				RunID: "qualifying-run", City: model.CityGridBeijing, SettledAtMS: time.Now().UnixMilli(),
			}); err != nil {
			t.Fatal(err)
		}
	}

	svc := NewCityGridService(store, "app", "secret")
	invite, err := svc.CreateInvite(ctx, inviterID)
	if err != nil || len(invite.Token) != 32 {
		t.Fatalf("create invite = %+v, %v", invite, err)
	}
	redeemedInviterID, err := svc.AcceptInvite(ctx, inviteeID, invite.Token)
	if err != nil || redeemedInviterID != inviterID {
		t.Fatalf("accept invite = %d, %v", redeemedInviterID, err)
	}
	ranks, err := svc.FriendLeaderboard(ctx, inviteeID, model.CityGridBeijing, 10)
	if err != nil {
		t.Fatal(err)
	}
	found := map[int64]bool{}
	for _, rank := range ranks {
		found[rank.PlayerID] = true
	}
	if len(ranks) != 1 || !found[inviterID] || found[inviteeID] || found[outsiderID] {
		t.Fatalf("friend leaderboard = %+v", ranks)
	}
	if _, err := svc.AcceptInvite(ctx, inviteeID, invite.Token); err != nil {
		t.Fatalf("reusing invite should be idempotent: %v", err)
	}
	if _, err := svc.AcceptInvite(ctx, inviterID, invite.Token); !errors.Is(err, ErrCityGridInvalid) {
		t.Fatalf("self invite error = %v", err)
	}
}

func TestCityGridPeriodicReportsDoNotRepeatClaims(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	now := time.Now()
	createPlayer := func(name string) int64 {
		hash := sha256.Sum256([]byte(name))
		playerID, err := store.CreateSession(ctx, name, hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
		if err != nil {
			t.Fatal(err)
		}
		return playerID
	}
	playerID := createPlayer("walking-player")
	rivalID := createPlayer("rival-player")
	accurate := 8.0
	point := func(row, col int, timestamp int64) model.CityGridPoint {
		latitude, longitude := cityGridTestHexCenter(model.CityGridBeijing, row, col)
		return model.CityGridPoint{
			Latitude:    latitude,
			Longitude:   longitude,
			TimestampMS: timestamp,
			Accuracy:    &accurate,
		}
	}
	firstAt := now.Add(-2 * time.Minute).UnixMilli()
	run := model.CityGridRun{
		RunID: "periodic-run-1",
		City:  model.CityGridBeijing,
		Points: []model.CityGridPoint{
			point(0, 0, firstAt),
			point(0, 0, firstAt+10000),
			point(0, 0, firstAt+20000),
			point(0, 1, firstAt+40000),
			point(0, 1, firstAt+50000),
			point(0, 1, firstAt+60000),
		},
	}
	svc := NewCityGridService(store, "app", "secret")
	tooShort := model.CityGridCellReport{
		RunID: run.RunID,
		City:  run.City,
		Points: []model.CityGridPoint{
			point(0, 0, firstAt),
			point(0, 0, firstAt+10000),
		},
	}
	if rejected, err := svc.ReportCells(ctx, playerID, tooShort); err != nil || rejected.NewCells != 0 || len(rejected.ReportedCells) != 0 {
		t.Fatalf("short dwell report = %+v, %v", rejected, err)
	}
	report := model.CityGridCellReport{
		RunID: run.RunID,
		City:  run.City,
		Points: []model.CityGridPoint{
			point(0, 0, firstAt),
			point(0, 0, firstAt+10000),
			point(0, 0, firstAt+20000),
		},
	}
	reported, err := svc.ReportCells(ctx, playerID, report)
	if err != nil || reported.NewCells != 1 || reported.TotalCells != 1 || len(reported.ReportedCells) != 1 {
		t.Fatalf("first report = %+v, %v", reported, err)
	}
	reported, err = svc.ReportCells(ctx, playerID, report)
	if err != nil || reported.NewCells != 0 || reported.TotalCells != 1 {
		t.Fatalf("duplicate report = %+v, %v", reported, err)
	}
	if _, err := svc.ReportCells(ctx, rivalID, model.CityGridCellReport{
		RunID: "rival-run-1",
		City:  model.CityGridBeijing,
		Points: []model.CityGridPoint{
			point(0, 0, firstAt+25000),
			point(0, 0, firstAt+35000),
			point(0, 0, firstAt+45000),
		},
	}); err != nil {
		t.Fatal(err)
	}

	summary, err := svc.SettleRun(ctx, playerID, run)
	if err != nil {
		t.Fatal(err)
	}
	if summary.NewCells != 2 || summary.TotalCells != 1 {
		t.Fatalf("settled summary = %+v", summary)
	}
	again, err := svc.SettleRun(ctx, playerID, run)
	if err != nil || again != summary {
		t.Fatalf("duplicate settle = %+v, %v", again, err)
	}
	lateReport, err := svc.ReportCells(ctx, playerID, report)
	if err != nil || lateReport.NewCells != 0 {
		t.Fatalf("report after settle = %+v, %v", lateReport, err)
	}
}

func TestCityGridPaceUsesMovingDuration(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	now := time.Now()
	hash := sha256.Sum256([]byte("pace-player"))
	playerID, err := store.CreateSession(ctx, "pace-player", hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	accuracy := 5.0
	point := func(row, col int, timestamp int64) model.CityGridPoint {
		latitude, longitude := cityGridTestHexCenter(model.CityGridBeijing, row, col)
		return model.CityGridPoint{
			Latitude:    latitude,
			Longitude:   longitude,
			TimestampMS: timestamp,
			Accuracy:    &accuracy,
		}
	}
	base := point(0, 0, 0)
	firstAt := now.Add(-3 * time.Minute).UnixMilli()
	east := func(meters float64, offset int64) model.CityGridPoint {
		return model.CityGridPoint{
			Latitude:    base.Latitude,
			Longitude:   base.Longitude + meters/(cityGridMetersDeg*math.Cos(cityGridOriginLat*math.Pi/180)),
			TimestampMS: firstAt + offset,
			Accuracy:    &accuracy,
		}
	}
	summary, err := NewCityGridService(store, "app", "secret").SettleRun(ctx, playerID, model.CityGridRun{
		RunID: "pace-run-1",
		City:  model.CityGridBeijing,
		Points: []model.CityGridPoint{
			east(0, 0),
			east(1.5, 8000),
			east(0.2, 16000),
			east(0, 24000),
			east(3, 27000),
			east(6, 30000),
			east(20, 32000),
			east(40, 40000),
			east(60, 48000),
			east(80, 56000),
			east(100, 64000),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if summary.Distance != 100 || summary.DurationMS != 64000 || summary.MovingDurationMS != 40000 {
		t.Fatalf("pace summary = %+v", summary)
	}
}

func TestCityGridTrackingKeepsBeijingGridAfterAccuracyReset(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	now := time.Now()
	hash := sha256.Sum256([]byte("beijing-reset-player"))
	playerID, err := store.CreateSession(ctx, "beijing-reset-player", hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	accurate, inaccurate := 8.0, 80.0
	firstAt := now.Add(-time.Minute).UnixMilli()
	lat, lng := 39.9038, 116.4076
	svc := NewCityGridService(store, "app", "secret")
	summary, err := svc.SettleRun(ctx, playerID, model.CityGridRun{
		RunID: "beijing-reset-1",
		City:  model.CityGridBeijing,
		Points: []model.CityGridPoint{
			{Latitude: lat, Longitude: lng, TimestampMS: firstAt, Accuracy: &inaccurate},
			{Latitude: lat, Longitude: lng, TimestampMS: firstAt + 5000, Accuracy: &accurate},
			{Latitude: lat, Longitude: lng, TimestampMS: firstAt + 15000, Accuracy: &accurate},
			{Latitude: lat, Longitude: lng, TimestampMS: firstAt + 25000, Accuracy: &accurate},
		},
	})
	if err != nil || summary.NewCells != 1 {
		t.Fatalf("settlement = %+v, %v", summary, err)
	}
	want := cityGridCellOfCity(model.CityGridBeijing, lat, lng)
	cells, err := svc.NearbyCells(ctx, model.CityGridBeijing, lat, lng, 3)
	if err != nil || len(cells) != 1 || cells[0].Row != want.Row || cells[0].Col != want.Col {
		t.Fatalf("cells after accuracy reset = %+v, want %+v, err = %v", cells, want, err)
	}
}

func TestCityGridSupportsOtherCities(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	now := time.Now()
	hash := sha256.Sum256([]byte("shanghai-player"))
	playerID, err := store.CreateSession(ctx, "shanghai-player", hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	const city = "310000"
	const latitude = 31.2304
	const longitude = 121.4737
	accuracy := 5.0
	firstAt := now.Add(-time.Minute).UnixMilli()
	if err := store.AdvanceSeason(ctx, time.UnixMilli(firstAt)); err != nil {
		t.Fatal(err)
	}
	point := func(offset int64) model.CityGridPoint {
		return model.CityGridPoint{
			Latitude: latitude, Longitude: longitude, TimestampMS: firstAt + offset, Accuracy: &accuracy,
		}
	}
	svc := NewCityGridService(store, "app", "secret")
	summary, err := svc.SettleRun(ctx, playerID, model.CityGridRun{
		RunID: "shanghai-run-1",
		City:  city,
		Points: []model.CityGridPoint{
			point(0),
			point(10000),
			point(20000),
		},
	})
	if err != nil || summary.City != city || summary.NewCells != 1 || summary.TotalCells != 1 {
		t.Fatalf("shanghai summary = %+v, %v", summary, err)
	}
	ranks, err := svc.Leaderboard(ctx, city, 10)
	if err != nil || len(ranks) != 1 || ranks[0].PlayerID != playerID {
		t.Fatalf("shanghai leaderboard = %+v, %v", ranks, err)
	}
	cells, err := svc.NearbyCells(ctx, city, latitude, longitude, 10)
	if err != nil || len(cells) != 1 {
		t.Fatalf("shanghai nearby = %+v, %v", cells, err)
	}
	if _, err := svc.Leaderboard(ctx, "unknown", 10); !errors.Is(err, ErrCityGridInvalid) {
		t.Fatalf("unsupported city error = %v", err)
	}
	if _, err := svc.NearbyCells(ctx, city, 39.9042, 116.4074, 10); !errors.Is(err, ErrCityGridInvalid) {
		t.Fatalf("out-of-city location error = %v", err)
	}
}
