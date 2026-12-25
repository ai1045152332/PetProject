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
	if len(ranks) != 2 || !found[inviterID] || !found[inviteeID] || found[outsiderID] {
		t.Fatalf("friend leaderboard = %+v", ranks)
	}
	if _, err := svc.AcceptInvite(ctx, inviteeID, invite.Token); err != nil {
		t.Fatalf("reusing invite should be idempotent: %v", err)
	}
	if _, err := svc.AcceptInvite(ctx, inviterID, invite.Token); !errors.Is(err, ErrCityGridInvalid) {
		t.Fatalf("self invite error = %v", err)
	}
}
