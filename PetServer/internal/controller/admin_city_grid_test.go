package controller

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"petserver/internal/model"
	"petserver/internal/service"
	"petserver/internal/storage"
)

func TestAdminCityGridPlayersAuthorization(t *testing.T) {
	store, err := storage.NewCityGridStore(filepath.Join(t.TempDir(), "city-grid.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	id, err := store.CreateSession(context.Background(), "private-test-openid", []byte("private-session-hash"), 10, 1000)
	if err != nil {
		t.Fatal(err)
	}
	auth := service.NewAuthService("admin", "test-admin-password", "")
	controller := &AdminController{authSvc: auth, cityGridStore: store}
	session, _, ok := auth.Login("admin", "test-admin-password")
	if !ok {
		t.Fatal("expected to log in the administrator")
	}

	for _, tc := range []struct {
		name       string
		method     string
		query      string
		authHeader string
		authValue  string
		status     int
	}{
		{"no auth", http.MethodGet, "", "", "", http.StatusUnauthorized},
		{"read only", http.MethodPost, "", "X-Session-Token", session, http.StatusMethodNotAllowed},
		{"bad pagination", http.MethodGet, "?limit=101", "X-Session-Token", session, http.StatusBadRequest},
		{"admin session", http.MethodGet, "?limit=1", "X-Session-Token", session, http.StatusOK},
		{"admin token", http.MethodGet, "", "X-Admin-Token", "test-admin-password", http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest(tc.method, "/api/admin/city-grid/players"+tc.query, nil)
			if tc.authHeader != "" {
				request.Header.Set(tc.authHeader, tc.authValue)
			}
			response := httptest.NewRecorder()
			controller.CityGridPlayers(response, request)
			if response.Code != tc.status {
				t.Fatalf("HTTP %d, want %d: %s", response.Code, tc.status, response.Body.String())
			}
			if response.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("expected no-store")
			}
			body := response.Body.String()
			if strings.Contains(body, "openid") || strings.Contains(body, "private-session-hash") || strings.Contains(body, "token") {
				t.Fatalf("response includes private fields: %s", body)
			}
			if tc.status == http.StatusOK {
				var result struct {
					Code int                           `json:"code"`
					Data model.CityGridAdminPlayerList `json:"data"`
				}
				if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
					t.Fatal(err)
				}
				if result.Code != 0 || result.Data.Total != 1 || len(result.Data.Players) != 1 || result.Data.Players[0].PlayerID != id {
					t.Fatalf("unexpected response: %s", body)
				}
			}
		})
	}
}
