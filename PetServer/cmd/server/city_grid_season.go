package main

import (
	"context"
	"log"
	"time"

	"petserver/internal/storage"
)

func startCityGridSeasonWorker(store *storage.CityGridStore) func() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := store.AdvanceSeason(ctx, time.Now()); err != nil && ctx.Err() == nil {
					log.Printf("[city-grid] 赛季结算失败: %v", err)
				}
			}
		}
	}()
	return func() {
		cancel()
		<-done
	}
}
