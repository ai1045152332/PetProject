package storage

import (
	"context"
	"crypto/sha256"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"petserver/internal/model"
)

func TestCityGridSeasonRolloverAndRewards(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "season.db")
	store, err := NewCityGridStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()
	start := time.Date(2026, time.December, 20, 16, 0, 0, 0, time.UTC)
	now := start
	store.now = func() time.Time { return now }
	const beijing = model.CityGridBeijing
	const shanghai = "310000"

	player := func(name string) int64 {
		t.Helper()
		hash := sha256.Sum256([]byte(name))
		id, err := store.CreateSession(ctx, name, hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	first, second, third, fourth, noScore := player("first"), player("second"), player("third"), player("fourth"), player("reported-only")
	coordinate := func(col int) model.CityGridCoordinate { return model.CityGridCoordinate{Row: 1, Col: col} }
	settle := func(id int64, city, runID string, qualified time.Time, columns ...int) model.CityGridSummary {
		t.Helper()
		claims := make([]model.CityGridClaim, 0, len(columns))
		for _, column := range columns {
			claims = append(claims, model.CityGridClaim{CityGridCoordinate: coordinate(column), QualifiedAtMS: qualified.UnixMilli()})
		}
		settled, err := store.SettleRun(ctx, id, []byte(runID), claims, coordinate(columns[0]), model.CityGridSummary{
			RunID: runID, City: city, SettledAtMS: now.UnixMilli(),
		})
		if err != nil {
			t.Fatal(err)
		}
		return settled
	}
	statusFor := func(city string, id int64) model.CityGridSeasonStatus {
		t.Helper()
		status, err := store.SeasonStatus(ctx, city, id, 10)
		if err != nil {
			t.Fatal(err)
		}
		return status
	}

	// Existing territory and unverified reports alone do not enter the new board.
	if _, err := store.ReportCells(ctx, noScore, "report-only", beijing,
		[]model.CityGridCoordinate{coordinate(9)}, now.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	status := statusFor(beijing, first)
	if status.Current.Number != 1 || status.Current.StartsAtMS != start.UnixMilli() ||
		status.Current.EndsAtMS != start.Add(7*24*time.Hour).UnixMilli() || status.Previous != nil || len(status.Rewards) != 0 {
		t.Fatalf("first season = %+v", status)
	}
	now = start.Add(time.Hour)
	settle(first, beijing, "first-a", now, 1, 2, 3)
	settle(first, beijing, "first-b", now, 1, 3)
	settle(second, beijing, "second-a", now, 1, 4)
	settle(third, beijing, "third-a", now, 6)
	lastSeasonReceipt := settle(fourth, beijing, "fourth-a", now, 7)
	settle(first, shanghai, "first-shanghai", now, 1)
	wantIDs := []int64{first, second, third, fourth}
	wantScores := []int{3, 2, 1, 1}
	checkRanks := func(ranks []model.CityGridRank) {
		t.Helper()
		if len(ranks) != len(wantIDs) {
			t.Fatalf("rank count = %d; ranks: %+v", len(ranks), ranks)
		}
		for i, rank := range ranks {
			if rank.Rank != i+1 || rank.PlayerID != wantIDs[i] || rank.Cells != wantScores[i] {
				t.Fatalf("rank %d = %+v, want player %d and %d cells", i+1, rank, wantIDs[i], wantScores[i])
			}
		}
	}
	ranks, err := store.Leaderboard(ctx, beijing, 10)
	if err != nil {
		t.Fatal(err)
	}
	checkRanks(ranks)
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = NewCityGridStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.now = func() time.Time { return now }

	now = start.Add(7 * 24 * time.Hour)
	ranks, err = store.Leaderboard(ctx, beijing, 10)
	if err != nil || len(ranks) != 0 {
		t.Fatalf("new city board = %+v, %v", ranks, err)
	}
	friends, err := store.FriendLeaderboard(ctx, first, beijing, 10)
	if err != nil || len(friends) != 0 {
		t.Fatalf("new friend board = %+v, %v", friends, err)
	}
	status = statusFor(beijing, first)
	if status.Current.Number != 2 || status.Current.StartsAtMS != now.UnixMilli() ||
		status.Previous == nil || status.Previous.Number != 1 || len(status.Rewards) != 2 {
		t.Fatalf("after rollover = %+v", status)
	}
	checkRanks(status.Previous.Ranks)
	for index, medal := range []string{"gold", "silver", "bronze"} {
		rewards := statusFor(beijing, wantIDs[index]).Rewards
		want := model.CityGridSeasonReward{
			SeasonNumber: 1, City: beijing, Rank: index + 1, Medal: medal, AwardedAtMS: now.UnixMilli(),
		}
		if !slices.Contains(rewards, want) {
			t.Fatalf("unexpected awards for %s: %+v", medal, rewards)
		}
	}
	if rewards := statusFor(beijing, fourth).Rewards; len(rewards) != 0 {
		t.Fatalf("fourth place received awards: %+v", rewards)
	}
	territory, err := store.TerritoryLeaderboard(ctx, beijing, 10)
	territoryIDs := []int64{first, second, third, fourth, noScore}
	territoryScores := []int{2, 2, 1, 1, 1}
	if err != nil || len(territory) != len(territoryIDs) {
		t.Fatalf("territory leaderboard after rollover = %+v, %v", territory, err)
	}
	for i, rank := range territory {
		if rank.Rank != i+1 || rank.PlayerID != territoryIDs[i] || rank.Cells != territoryScores[i] || rank.Area != rank.Cells*model.CityGridCellArea {
			t.Fatalf("territory rank %d = %+v, want player %d and %d cells", i+1, rank, territoryIDs[i], territoryScores[i])
		}
	}

	if repeat := settle(fourth, beijing, "fourth-a", start.Add(time.Hour), 7); repeat != lastSeasonReceipt {
		t.Fatalf("settlement retry changed receipt: %+v", repeat)
	}
	settle(fourth, beijing, "late-first-season", now.Add(-time.Second), 8)
	ranks, err = store.Leaderboard(ctx, beijing, 10)
	if err != nil || len(ranks) != 0 {
		t.Fatalf("late old activity changed the new board: %+v, %v", ranks, err)
	}
	settle(first, beijing, "second-season", now, 3)
	now = start.Add(28 * 24 * time.Hour)
	if err := store.AdvanceSeason(ctx, now); err != nil {
		t.Fatal(err)
	}
	status = statusFor(beijing, first)
	if status.Current.Number != 5 || status.Previous == nil || status.Previous.Number != 4 ||
		len(status.Previous.Ranks) != 0 || len(status.Rewards) != 3 || status.Rewards[0].SeasonNumber != 2 {
		t.Fatalf("catch-up did not preserve earned awards: %+v", status)
	}
}
