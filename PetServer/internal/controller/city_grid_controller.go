package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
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

const (
	cityGridAPIPrefix       = "/api/city-grid"
	cityGridCityRankLimit   = 10
	cityGridFriendRankLimit = 50
)

type CityGridController struct {
	svc *service.CityGridService
}

func NewCityGridController(svc *service.CityGridService) *CityGridController {
	return &CityGridController{svc: svc}
}

func (c *CityGridController) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/login", c.handle(c.login))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/runs", c.handle(c.runs))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/runs/cells", c.handle(c.reportCells))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/cells", c.handle(c.cells))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/leaderboard", c.handle(c.leaderboard))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/season", c.handle(c.season))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/territory", c.handle(c.territory))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/my-cells", c.handle(c.myCells))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/profile", c.handle(c.profile))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/wallet", c.handle(c.wallet))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/wallet", c.handle(c.wallet))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/preferences", c.handle(c.preferences))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/preferences", c.handle(c.savePreferences))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/friends/invite", c.handle(c.createInvite))
	mux.HandleFunc("POST "+cityGridAPIPrefix+"/friends/accept", c.handle(c.acceptInvite))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/friends/leaderboard", c.handle(c.friendLeaderboard))
	mux.HandleFunc("GET "+cityGridAPIPrefix+"/avatars/{id}", c.handle(c.avatar))
}

func (c *CityGridController) handle(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if c.svc == nil || !c.svc.Enabled() {
			writeJSON(w, http.StatusServiceUnavailable, Response{Code: 503, Msg: "占地服务尚未配置"})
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
	if err == nil {
		session.AvatarURL = cityGridAvatarURL(session.PlayerID, session.AvatarVersion)
	}
	if errors.Is(err, service.ErrCityGridUnauthorized) {
		writeJSON(w, http.StatusUnauthorized, Response{Code: 401, Msg: "微信登录凭证已失效，请更新到最新版小程序后重试"})
		return
	}
	writeCityGridResult(w, session, err)
}

func (c *CityGridController) runs(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	var run model.CityGridRun
	if !decodeCityGridRequest(w, r, 1<<20, &run) {
		return
	}
	summary, err := c.svc.SettleRun(r.Context(), playerID, run)
	writeCityGridResult(w, summary, err)
}

func (c *CityGridController) reportCells(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	var report model.CityGridCellReport
	if !decodeCityGridRequest(w, r, 1<<20, &report) {
		return
	}
	result, err := c.svc.ReportCells(r.Context(), playerID, report)
	writeCityGridResult(w, result, err)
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
	for i := range cells {
		cells[i].AvatarURL = cityGridAvatarURL(cells[i].PlayerID, cells[i].AvatarVersion)
	}
	writeCityGridResult(w, cells, err)
}

func (c *CityGridController) preferences(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	prefs, err := c.svc.Preferences(r.Context(), playerID)
	writeCityGridResult(w, prefs, err)
}

func (c *CityGridController) savePreferences(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	var req struct {
		ColorIndex       *int  `json:"colorIndex"`
		ShowAvatarOnGrid *bool `json:"showAvatarOnGrid"`
	}
	if !decodeCityGridRequest(w, r, 1024, &req) {
		return
	}
	prefs, err := c.svc.SavePreferences(r.Context(), playerID, req.ColorIndex, req.ShowAvatarOnGrid)
	writeCityGridResult(w, prefs, err)
}

func (c *CityGridController) leaderboard(w http.ResponseWriter, r *http.Request) {
	if _, ok := c.player(w, r); !ok {
		return
	}
	q := r.URL.Query()
	limit, err := cityGridQueryInt(q.Get("limit"), cityGridCityRankLimit)
	if err != nil {
		writeCityGridResult(w, nil, service.ErrCityGridInvalid)
		return
	}
	scope := q.Get("scope")
	leaderboard := c.svc.Leaderboard
	switch scope {
	case "", "season":
	case "territory":
		leaderboard = c.svc.TerritoryLeaderboard
	default:
		writeCityGridResult(w, nil, service.ErrCityGridInvalid)
		return
	}
	ranks, err := leaderboard(r.Context(), q.Get("city"), min(limit, cityGridCityRankLimit))
	if err == nil && scope == "territory" {
		w.Header().Set("X-City-Grid-Rank-Scope", scope)
	}
	for i := range ranks {
		ranks[i].AvatarURL = cityGridAvatarURL(ranks[i].PlayerID, ranks[i].AvatarVersion)
	}
	writeCityGridResult(w, ranks, err)
}

func (c *CityGridController) season(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	var selected []int64
	if value := q.Get("number"); value != "" {
		number, err := strconv.ParseInt(value, 10, 64)
		if err != nil || number <= 0 {
			writeCityGridResult(w, nil, service.ErrCityGridInvalid)
			return
		}
		selected = append(selected, number)
	}
	status, err := c.svc.SeasonStatus(r.Context(), q.Get("city"), playerID, cityGridCityRankLimit, selected...)
	for _, past := range []*model.CityGridPastSeason{status.Previous, status.Selected} {
		if past == nil {
			continue
		}
		for i := range past.Ranks {
			rank := &past.Ranks[i]
			rank.AvatarURL = cityGridAvatarURL(rank.PlayerID, rank.AvatarVersion)
		}
	}
	writeCityGridResult(w, status, err)
}

func (c *CityGridController) createInvite(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	invite, err := c.svc.CreateInvite(r.Context(), playerID)
	writeCityGridResult(w, invite, err)
}

func (c *CityGridController) acceptInvite(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	var req struct {
		InviteToken string `json:"inviteToken"`
	}
	if !decodeCityGridRequest(w, r, 1024, &req) {
		return
	}
	inviterID, err := c.svc.AcceptInvite(r.Context(), playerID, req.InviteToken)
	writeCityGridResult(w, map[string]int64{"inviterId": inviterID}, err)
}

func (c *CityGridController) friendLeaderboard(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	limit, err := cityGridQueryInt(q.Get("limit"), cityGridFriendRankLimit)
	if err != nil {
		writeCityGridResult(w, nil, service.ErrCityGridInvalid)
		return
	}
	if limit > cityGridFriendRankLimit {
		limit = cityGridFriendRankLimit
	}
	ranks, err := c.svc.FriendLeaderboard(r.Context(), playerID, q.Get("city"), limit)
	for i := range ranks {
		ranks[i].AvatarURL = cityGridAvatarURL(ranks[i].PlayerID, ranks[i].AvatarVersion)
	}
	writeCityGridResult(w, ranks, err)
}

func (c *CityGridController) territory(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	city := r.URL.Query().Get("city")
	cells, err := c.svc.CountTerritory(r.Context(), city, playerID)
	writeCityGridResult(w, map[string]int{"totalCells": cells, "area": cells * model.CityGridCellArea}, err)
}

func (c *CityGridController) myCells(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	cells, err := c.svc.MyCells(r.Context(), playerID)
	writeCityGridResult(w, cells, err)
}

func (c *CityGridController) profile(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	if strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		var req struct {
			Nickname     string `json:"nickname"`
			AvatarBase64 string `json:"avatarBase64"`
		}
		if !decodeCityGridRequest(w, r, 3<<20, &req) {
			return
		}
		var avatar []byte
		if req.AvatarBase64 != "" {
			raw, err := base64.StdEncoding.DecodeString(req.AvatarBase64)
			if err != nil {
				writeCityGridResult(w, nil, errors.Join(service.ErrCityGridInvalid, errors.New("头像数据无效")))
				return
			}
			avatar, err = encodeCityGridAvatar(bytes.NewReader(raw))
			if err != nil {
				writeCityGridResult(w, nil, err)
				return
			}
		}
		c.saveProfile(w, r, playerID, req.Nickname, avatar)
		return
	}
	const maxBody = 2 << 20
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	if err := r.ParseMultipartForm(maxBody); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, Response{Code: 413, Msg: "头像须小于 2 MB"})
		} else {
			writeCityGridResult(w, nil, service.ErrCityGridInvalid)
		}
		return
	}
	defer r.MultipartForm.RemoveAll()
	var avatar []byte
	file, _, err := r.FormFile("avatar")
	if err == nil {
		defer file.Close()
		avatar, err = encodeCityGridAvatar(file)
	}
	if err != nil && !errors.Is(err, http.ErrMissingFile) {
		writeCityGridResult(w, nil, err)
		return
	}
	c.saveProfile(w, r, playerID, r.PostForm.Get("nickname"), avatar)
}

func (c *CityGridController) saveProfile(w http.ResponseWriter, r *http.Request, playerID int64, nickname string, avatar []byte) {
	nickname = strings.TrimSpace(nickname)
	version, err := c.svc.SaveProfile(r.Context(), playerID, nickname, avatar)
	writeCityGridResult(w, map[string]string{"nickname": nickname, "avatarUrl": cityGridAvatarURL(playerID, version)}, err)
}

func encodeCityGridAvatar(file io.ReadSeeker) ([]byte, error) {
	invalid := errors.New("请选择有效的 PNG 或 JPEG 头像")
	config, format, err := image.DecodeConfig(file)
	if err != nil || (format != "png" && format != "jpeg") || config.Width <= 0 || config.Height <= 0 || config.Width > 2048 || config.Height > 2048 {
		return nil, errors.Join(service.ErrCityGridInvalid, invalid)
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	src, _, err := image.Decode(file)
	if err != nil {
		return nil, errors.Join(service.ErrCityGridInvalid, invalid)
	}
	width, height := fitThumbDimensions(config.Width, config.Height, 160)
	dst := resizeImageBilinearOnWhite(src, width, height)
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, dst, &jpeg.Options{Quality: 85}); err != nil {
		return nil, err
	}
	return encoded.Bytes(), nil
}

func (c *CityGridController) avatar(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		http.NotFound(w, r)
		return
	}
	data, err := c.svc.Avatar(r.Context(), id)
	if err != nil {
		writeCityGridResult(w, nil, err)
		return
	}
	if len(data) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_, _ = w.Write(data)
}

func cityGridAvatarURL(playerID, version int64) string {
	if version == 0 {
		return ""
	}
	return cityGridAPIPrefix + "/avatars/" + strconv.FormatInt(playerID, 10) + "?v=" + strconv.FormatInt(version, 10)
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
	status, msg := http.StatusInternalServerError, "占地服务暂不可用"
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

func (c *CityGridController) wallet(w http.ResponseWriter, r *http.Request) {
	playerID, ok := c.player(w, r)
	if !ok {
		return
	}
	var req struct {
		Action string `json:"action"`
		Skin   int    `json:"skin"`
	}
	if r.Method == http.MethodPost && !decodeCityGridRequest(w, r, 1024, &req) {
		return
	}
	wallet, err := c.svc.Wallet(r.Context(), playerID, req.Action, req.Skin)
	writeCityGridResult(w, wallet, err)
}
