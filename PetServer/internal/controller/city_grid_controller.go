package controller

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"petserver/internal/model"
	"petserver/internal/service"
	"petserver/internal/storage"
)

const cityGridAPIPrefix = "/api/city-grid"

type CityGridController struct {
	svc *service.CityGridService
}

func NewCityGridController(svc *service.CityGridService) *CityGridController {
	return &CityGridController{svc: svc}
}

func (c *CityGridController) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/login", c.handle(c.login))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/runs", c.handle(c.runs))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/cells", c.handle(c.cells))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/leaderboard", c.handle(c.leaderboard))
}

func (c *CityGridController) handle(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if c.svc == nil || !c.svc.Enabled() {
			writeJSON(w, http.StatusServiceUnavailable, Response{Code: 503, Msg: "城格跑服务尚未配置"})
			return
		}
		if r.Method == http.MethodPost {
			rc := http.NewResponseController(w)
			if rc.SetReadDeadline(time.Now().Add(10*time.Second)) == nil {
				defer rc.SetReadDeadline(time.Time{})
			}
		}
		next(w, r)
	}
}

func (c *CityGridController) login(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if !decodeCityGridRequest(w, r, 1024, &req) {
		return
	}
	session, err := c.svc.Login(r.Context(), req.Code)
	writeCityGridResult(w, session, err)
}

func (c *CityGridController) runs(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	var run model.CityGridRun
	if !decodeCityGridRequest(w, r, 640<<10, &run) {
		return
	}
	summary, err := c.svc.SettleRun(r.Context(), playerID, run)
	writeCityGridResult(w, summary, err)
}

func (c *CityGridController) cells(w http.ResponseWriter, r *http.Request) {
	if _, ok := c.player(w, r); !ok {
		return
	}
	q := r.URL.Query()
	lat, latErr := strconv.ParseFloat(q.Get("latitude"), 64)
	lng, lngErr := strconv.ParseFloat(q.Get("longitude"), 64)
	radius, radiusErr := cityGridQueryInt(q.Get("radius"), 5)
	if latErr != nil || lngErr != nil || radiusErr != nil {
		writeCityGridResult(w, nil, service.ErrCityGridInvalid)
		return
	}
	cells, err := c.svc.NearbyCells(r.Context(), q.Get("city"), lat, lng, radius)
	writeCityGridResult(w, cells, err)
}

func (c *CityGridController) leaderboard(w http.ResponseWriter, r *http.Request) {
	if _, ok := c.player(w, r); !ok {
		return
	}
	q := r.URL.Query()
	limit, err := cityGridQueryInt(q.Get("limit"), 20)
	if err != nil {
		writeCityGridResult(w, nil, service.ErrCityGridInvalid)
		return
	}
	ranks, err := c.svc.Leaderboard(r.Context(), q.Get("city"), limit)
	writeCityGridResult(w, ranks, err)
}

func (c *CityGridController) player(w http.ResponseWriter, r *http.Request) (int64, bool) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "Bearer") {
		writeCityGridResult(w, nil, service.ErrCityGridUnauthorized)
		return 0, false
	}
	id, err := c.svc.Authenticate(r.Context(), token)
	if err != nil {
		writeCityGridResult(w, nil, err)
		return 0, false
	}
	return id, true
}

func decodeCityGridRequest(w http.ResponseWriter, r *http.Request, limit int64, dst any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(dst)
	if err == nil {
		err = decoder.Decode(new(json.RawMessage))
		if errors.Is(err, io.EOF) {
			return true
		}
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeJSON(w, http.StatusRequestEntityTooLarge, Response{Code: 413, Msg: "请求体过大"})
	} else {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "JSON 请求体无效"})
	}
	return false
}

func cityGridQueryInt(value string, fallback int) (int, error) {
	if value == "" {
		return fallback, nil
	}
	return strconv.Atoi(value)
}

func writeCityGridResult(w http.ResponseWriter, data any, err error) {
	if err == nil {
		writeJSON(w, http.StatusOK, Response{Msg: "ok", Data: data})
		return
	}
	status, msg := http.StatusInternalServerError, "城格跑服务暂不可用"
	switch {
	case errors.Is(err, service.ErrCityGridInvalid):
		status, msg = http.StatusBadRequest, err.Error()
	case errors.Is(err, service.ErrCityGridUnauthorized):
		w.Header().Set("WWW-Authenticate", "Bearer")
		status, msg = http.StatusUnauthorized, err.Error()
	case errors.Is(err, storage.ErrCityGridRunConflict):
		status, msg = http.StatusConflict, err.Error()
	case errors.Is(err, service.ErrCityGridWeChat):
		status, msg = http.StatusBadGateway, err.Error()
	default:
		log.Printf("[city-grid] %v", err)
	}
	writeJSON(w, status, Response{Code: status, Msg: msg})
}
