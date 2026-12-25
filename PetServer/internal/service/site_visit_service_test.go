package service

import (
	"path/filepath"
	"testing"
	"time"

	"petserver/internal/storage"
)

func TestSiteVisitServiceRecordAndPersist(t *testing.T) {
	storePath := filepath.Join(t.TempDir(), "site_visits.json")
	store, err := storage.NewSiteVisitStore(storePath)
	if err != nil {
		t.Fatal(err)
	}

	current := time.Date(2026, 12, 23, 10, 0, 0, 0, time.Local)
	svc := NewSiteVisitService(store)
	svc.nowFunc = func() time.Time { return current }
	svc.todayDate = current.Format(siteVisitDateLayout)

	browserUA := "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
	svc.Record("1.2.3.4", browserUA)
	svc.Record("1.2.3.4", browserUA)
	svc.Record("5.6.7.8", browserUA)
	svc.Record("9.9.9.9", "curl/8.7.1")
	svc.Record("9.9.9.9", "")

	snap := svc.Snapshot()
	if snap.TotalPV != 3 || snap.TodayPV != 3 || snap.TodayUV != 2 {
		t.Fatalf("unexpected pv/uv: %+v", snap)
	}
	if snap.TotalBotPV != 2 || snap.TodayBotPV != 2 {
		t.Fatalf("unexpected bot counts: %+v", snap)
	}

	if err := svc.Flush(); err != nil {
		t.Fatal(err)
	}

	reloaded := NewSiteVisitService(store)
	reloaded.nowFunc = func() time.Time { return current }
	reloaded.todayDate = current.Format(siteVisitDateLayout)
	reloaded.Record("1.2.3.4", browserUA)

	snap2 := reloaded.Snapshot()
	if snap2.TotalPV != 4 || snap2.TodayPV != 4 {
		t.Fatalf("reloaded pv mismatch: %+v", snap2)
	}
	if snap2.TodayUV != 2 {
		t.Fatalf("same IP after restart must not double-count UV, got %d", snap2.TodayUV)
	}

	nextDay := current.AddDate(0, 0, 1)
	reloaded.nowFunc = func() time.Time { return nextDay }
	reloaded.Record("1.2.3.4", browserUA)
	snap3 := reloaded.Snapshot()
	if snap3.TodayPV != 1 || snap3.TodayUV != 1 || snap3.Last7DaysPV != 5 || snap3.Last7DaysUV != 3 {
		t.Fatalf("next day aggregation mismatch: %+v", snap3)
	}
	if len(snap3.Days) != 2 || snap3.Days[0].Date != "2026-12-24" || snap3.Days[1].Date != "2026-12-23" {
		t.Fatalf("days order mismatch: %+v", snap3.Days)
	}
}
