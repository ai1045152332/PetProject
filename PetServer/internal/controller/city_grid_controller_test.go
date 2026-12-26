package controller

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"petserver/internal/model"
	"petserver/internal/service"
	"petserver/internal/storage"
)

func TestCityGridProfileAcceptsBase64Avatar(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	ctx := context.Background()
	token := strings.Repeat("ab", 32)
	tokenBytes, err := hex.DecodeString(token)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(tokenBytes)
	now := time.Now()
	playerID, err := store.CreateSession(ctx, "wechat-openid", hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
	if err != nil {
		t.Fatal(err)
	}

	source := image.NewRGBA(image.Rect(0, 0, 8, 8))
	for y := 0; y < 8; y++ {
		for x := 0; x < 8; x++ {
			source.Set(x, y, color.RGBA{R: 90, G: 140, B: 220, A: 255})
		}
	}
	var pngData bytes.Buffer
	if err := png.Encode(&pngData, source); err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(map[string]string{
		"nickname":     "微信用户",
		"avatarBase64": base64.StdEncoding.EncodeToString(pngData.Bytes()),
	})
	if err != nil {
		t.Fatal(err)
	}

	svc := service.NewCityGridService(store, "app", "secret")
	mux := http.NewServeMux()
	NewCityGridController(svc).RegisterRoutes(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/city-grid/profile", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("profile status = %d, body = %s", res.Code, res.Body.String())
	}
	var response struct {
		Code int `json:"code"`
		Data struct {
			Nickname  string `json:"nickname"`
			AvatarURL string `json:"avatarUrl"`
		} `json:"data"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if response.Code != 0 || response.Data.Nickname != "微信用户" || response.Data.AvatarURL == "" {
		t.Fatalf("unexpected profile response: %s", res.Body.String())
	}
	avatar, err := svc.Avatar(ctx, playerID)
	if err != nil || len(avatar) == 0 {
		t.Fatalf("stored avatar length = %d, err = %v", len(avatar), err)
	}
}

func TestCityGridInviteAndFriendLeaderboardRoutes(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	createPlayer := func(openID, token string) int64 {
		tokenBytes, err := hex.DecodeString(token)
		if err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256(tokenBytes)
		now := time.Now()
		playerID, err := store.CreateSession(ctx, openID, hash[:], now.UnixMilli(), now.Add(time.Hour).UnixMilli())
		if err != nil {
			t.Fatal(err)
		}
		return playerID
	}
	inviterToken := strings.Repeat("ab", 32)
	inviteeToken := strings.Repeat("cd", 32)
	inviterID := createPlayer("inviter-openid", inviterToken)
	inviteeID := createPlayer("invitee-openid", inviteeToken)
	now := time.Now()
	if err := store.AdvanceSeason(ctx, now.Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SettleRun(ctx, inviterID, []byte("qualifying-run"), []model.CityGridClaim{{
		QualifiedAtMS: now.UnixMilli(),
	}}, model.CityGridCoordinate{}, model.CityGridSummary{
		RunID: "qualifying-run", City: model.CityGridBeijing, SettledAtMS: now.UnixMilli(),
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReportCells(ctx, inviteeID, "existing-territory", model.CityGridBeijing,
		[]model.CityGridCoordinate{{Col: 1}, {Col: 2}}, now.Add(-time.Hour).UnixMilli()); err != nil {
		t.Fatal(err)
	}
	avatarVersion, err := store.SaveProfile(ctx, inviteeID, "地盘玩家", []byte("avatar"))
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	NewCityGridController(service.NewCityGridService(store, "app", "secret")).RegisterRoutes(mux)
	call := func(method, path, token string, payload any) *httptest.ResponseRecorder {
		var body bytes.Buffer
		if payload != nil {
			if err := json.NewEncoder(&body).Encode(payload); err != nil {
				t.Fatal(err)
			}
		}
		req := httptest.NewRequest(method, path, &body)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		return res
	}

	inviteRes := call(http.MethodPost, "/api/city-grid/friends/invite", inviterToken, map[string]string{})
	if inviteRes.Code != http.StatusOK {
		t.Fatalf("invite status = %d, body = %s", inviteRes.Code, inviteRes.Body.String())
	}
	var inviteResponse struct {
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(inviteRes.Body.Bytes(), &inviteResponse); err != nil {
		t.Fatal(err)
	}
	acceptRes := call(http.MethodPost, "/api/city-grid/friends/accept", inviteeToken, map[string]string{
		"inviteToken": inviteResponse.Data.Token,
	})
	if acceptRes.Code != http.StatusOK {
		t.Fatalf("accept status = %d, body = %s", acceptRes.Code, acceptRes.Body.String())
	}
	listRes := call(http.MethodGet, "/api/city-grid/friends/leaderboard?city=beijing&limit=10", inviteeToken, nil)
	if listRes.Code != http.StatusOK {
		t.Fatalf("friend leaderboard status = %d, body = %s", listRes.Code, listRes.Body.String())
	}
	var listResponse struct {
		Data []struct {
			PlayerID int64 `json:"playerId"`
		} `json:"data"`
	}
	if err := json.Unmarshal(listRes.Body.Bytes(), &listResponse); err != nil {
		t.Fatal(err)
	}
	found := map[int64]bool{}
	for _, entry := range listResponse.Data {
		found[entry.PlayerID] = true
	}
	if len(listResponse.Data) != 1 || !found[inviterID] || found[inviteeID] {
		t.Fatalf("friend leaderboard = %s", listRes.Body.String())
	}
	for _, tc := range []struct {
		path   string
		token  string
		status int
	}{
		{"/api/city-grid/season?city=beijing", "", http.StatusUnauthorized},
		{"/api/city-grid/season?city=unknown", inviteeToken, http.StatusBadRequest},
		{"/api/city-grid/season?city=beijing", inviteeToken, http.StatusOK},
		{"/api/city-grid/leaderboard?city=beijing&scope=territory", "", http.StatusUnauthorized},
		{"/api/city-grid/leaderboard?city=unknown&scope=territory", inviteeToken, http.StatusBadRequest},
		{"/api/city-grid/leaderboard?city=beijing&scope=unknown", inviteeToken, http.StatusBadRequest},
		{"/api/city-grid/leaderboard?city=beijing&scope=territory&limit=0", inviteeToken, http.StatusBadRequest},
	} {
		if res := call(http.MethodGet, tc.path, tc.token, nil); res.Code != tc.status {
			t.Fatalf("%s status = %d; want %d", tc.path, res.Code, tc.status)
		}
	}
	const cityBoardPath = "/api/city-grid/leaderboard?city=beijing"
	for _, tc := range []struct {
		query     string
		scope     string
		playerID  int64
		cells     int
		avatarURL string
	}{
		{"", "", inviterID, 1, ""},
		{"&scope=season", "", inviterID, 1, ""},
		{"&scope=territory&limit=1", "territory", inviteeID, 2, cityGridAvatarURL(inviteeID, avatarVersion)},
	} {
		res := call(http.MethodGet, cityBoardPath+tc.query, inviteeToken, nil)
		if res.Code != http.StatusOK || res.Header().Get("X-City-Grid-Rank-Scope") != tc.scope {
			t.Fatalf("city board query %q returned status %d and headers %v", tc.query, res.Code, res.Header())
		}
		var response struct {
			Data []model.CityGridRank
		}
		if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		if len(response.Data) != 1 {
			t.Fatalf("city board query %q returned %s, want one ranked player", tc.query, res.Body)
		}
		rank := response.Data[0]
		if rank.PlayerID != tc.playerID || rank.Rank != 1 || rank.Cells != tc.cells || rank.Area != rank.Cells*model.CityGridCellArea || rank.AvatarURL != tc.avatarURL {
			t.Fatalf("city board query %q returned unexpected rank: %+v", tc.query, rank)
		}
	}
}
