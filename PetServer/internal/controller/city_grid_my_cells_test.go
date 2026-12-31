package controller

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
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

func TestCityGridMyCellsRouteReturnsOnlyOwnCells(t *testing.T) {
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
	ownerToken := strings.Repeat("ab", 32)
	otherToken := strings.Repeat("cd", 32)
	emptyToken := strings.Repeat("ef", 32)
	ownerID := createPlayer("owner-openid", ownerToken)
	otherID := createPlayer("other-openid", otherToken)
	createPlayer("empty-openid", emptyToken)
	nowMS := time.Now().UnixMilli()
	if _, err := store.ReportCells(ctx, ownerID, "owner-run", model.CityGridBeijing,
		[]model.CityGridCoordinate{{Row: 2, Col: 2}, {Row: 1, Col: 3}}, nowMS); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReportCells(ctx, otherID, "other-run", model.CityGridBeijing,
		[]model.CityGridCoordinate{{Row: 9, Col: 9}}, nowMS); err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	NewCityGridController(service.NewCityGridService(store, "app", "secret")).RegisterRoutes(mux)
	call := func(token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/city-grid/my-cells", nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		return res
	}

	if res := call(""); res.Code != http.StatusUnauthorized {
		t.Fatalf("my-cells without token status = %d, body = %s", res.Code, res.Body.String())
	}
	res := call(ownerToken)
	if res.Code != http.StatusOK {
		t.Fatalf("my-cells status = %d, body = %s", res.Code, res.Body.String())
	}
	var response struct {
		Code int `json:"code"`
		Data model.CityGridMyCells
	}
	if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if response.Code != 0 {
		t.Fatalf("my-cells response = %s", res.Body.String())
	}
	data := response.Data
	if data.TotalCells != 2 || data.Area != 2*model.CityGridCellArea {
		t.Fatalf("my-cells totals = %+v", data)
	}
	if len(data.Cities) != 1 {
		t.Fatalf("my-cells cities = %+v", data.Cities)
	}
	city := data.Cities[0]
	if city.City != model.CityGridBeijing || city.Name != service.CityGridCityName(model.CityGridBeijing) {
		t.Fatalf("my-cells city = %+v", city)
	}
	if city.Cells != 2 || city.Area != 2*model.CityGridCellArea {
		t.Fatalf("my-cells city counts = %+v", city)
	}
	if len(city.Coordinates) != 2 || city.Coordinates[0] != (model.CityGridCoordinate{Row: 1, Col: 3}) ||
		city.Coordinates[1] != (model.CityGridCoordinate{Row: 2, Col: 2}) {
		t.Fatalf("my-cells coordinates = %+v", city.Coordinates)
	}
	for _, coordinate := range city.Coordinates {
		if coordinate == (model.CityGridCoordinate{Row: 9, Col: 9}) {
			t.Fatal("another player's cell leaked into the response")
		}
	}

	emptyRes := call(emptyToken)
	if emptyRes.Code != http.StatusOK {
		t.Fatalf("my-cells for a cell-less player status = %d, body = %s", emptyRes.Code, emptyRes.Body.String())
	}
	if !strings.Contains(emptyRes.Body.String(), `"cities":[]`) {
		t.Fatalf("my-cells cities should be an empty array: %s", emptyRes.Body.String())
	}
}
