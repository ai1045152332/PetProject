package service

import (
	"context"
	"crypto/sha256"
	"errors"
	"path/filepath"
	"testing"

	"petserver/internal/model"
	"petserver/internal/storage"
)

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
