package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"petserver/internal/model"
	"petserver/internal/storage"
)

const (
	cityGridLoginURL   = "https://api.weixin.qq.com/sns/jscode2session"
	cityGridSessionTTL = 7 * 24 * time.Hour
	cityGridOriginLat  = 39.9042
	cityGridOriginLng  = 116.4074
	cityGridMetersDeg  = 111320.0
	cityGridMaxPoints  = 5000
	cityGridInviteTTL  = 30 * 24 * time.Hour
)

var (
	ErrCityGridInvalid      = errors.New("占地请求参数无效")
	ErrCityGridUnauthorized = errors.New("登录凭证无效或已过期")
	ErrCityGridWeChat       = errors.New("微信登录服务暂不可用")
	cityGridRunID           = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
)

type CityGridService struct {
	store         *storage.CityGridStore
	appID         string
	appSecret     string
	loginEndpoint string
	httpClient    *http.Client
}

func NewCityGridService(store *storage.CityGridStore, appID, appSecret string) *CityGridService {
	return &CityGridService{
		store: store, appID: strings.TrimSpace(appID), appSecret: strings.TrimSpace(appSecret),
		loginEndpoint: cityGridLoginURL,
		httpClient: &http.Client{
			Timeout:       5 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

func (s *CityGridService) Enabled() bool { return s.appID != "" && s.appSecret != "" }

func CityGridCityName(code string) string {
	if city, ok := cityGridCityCatalog[code]; ok {
		return city.Name
	}
	return code
}

func (s *CityGridService) Login(ctx context.Context, code string) (model.CityGridSession, error) {
	if strings.TrimSpace(code) != code || len(code) == 0 || len(code) > 256 {
		return model.CityGridSession{}, ErrCityGridInvalid
	}
	query := url.Values{"appid": {s.appID}, "secret": {s.appSecret}, "js_code": {code}, "grant_type": {"authorization_code"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.loginEndpoint+"?"+query.Encode(), nil)
	if err != nil {
		return model.CityGridSession{}, ErrCityGridWeChat
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		// 上游请求 URL 带 AppSecret，不能把底层错误传出去。
		return model.CityGridSession{}, ErrCityGridWeChat
	}
	defer resp.Body.Close()
	var result struct {
		OpenID  string `json:"openid"`
		ErrCode int    `json:"errcode"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&result) != nil {
		return model.CityGridSession{}, ErrCityGridWeChat
	}
	switch result.ErrCode {
	case 40029, 40163:
		return model.CityGridSession{}, ErrCityGridUnauthorized
	case 0:
		if result.OpenID == "" || len(result.OpenID) > 128 {
			return model.CityGridSession{}, ErrCityGridWeChat
		}
	default:
		return model.CityGridSession{}, ErrCityGridWeChat
	}
	var token [32]byte
	if _, err := rand.Read(token[:]); err != nil {
		return model.CityGridSession{}, err
	}
	now := time.Now()
	expires := now.Add(cityGridSessionTTL).UnixMilli()
	hash := sha256.Sum256(token[:])
	playerID, err := s.store.CreateSession(ctx, s.appID+":"+result.OpenID, hash[:], now.UnixMilli(), expires)
	if err != nil {
		return model.CityGridSession{}, err
	}
	nickname, avatarVersion, err := s.store.Profile(ctx, playerID)
	if err != nil {
		return model.CityGridSession{}, err
	}
	return model.CityGridSession{
		PlayerID:      playerID,
		Token:         hex.EncodeToString(token[:]),
		ExpiresAtMS:   expires,
		Nickname:      nickname,
		AvatarVersion: avatarVersion,
	}, nil
}

func (s *CityGridService) Authenticate(ctx context.Context, token string) (int64, error) {
	if len(token) != 64 {
		return 0, ErrCityGridUnauthorized
	}
	decoded, err := hex.DecodeString(token)
	if err != nil {
		return 0, ErrCityGridUnauthorized
	}
	hash := sha256.Sum256(decoded)
	playerID, err := s.store.SessionPlayer(ctx, hash[:], time.Now().UnixMilli())
	if err == nil && playerID == 0 {
		return 0, ErrCityGridUnauthorized
	}
	return playerID, err
}

func (s *CityGridService) SettleRun(ctx context.Context, playerID int64, run model.CityGridRun) (model.CityGridSummary, error) {
	if !cityGridValidCity(run.City) || !cityGridRunID.MatchString(run.RunID) || len(run.Points) < 1 || len(run.Points) > cityGridMaxPoints {
		return model.CityGridSummary{}, ErrCityGridInvalid
	}
	claims := make([]model.CityGridClaim, 0, len(run.Points))
	claimIndex := make(map[model.CityGridCoordinate]int)
	var tracking cityGridTracking
	tracking.city = run.City
	tracking.allowInitialClaim = true
	var distance float64
	var duration int64
	var movingDuration int64
	for i, point := range run.Points {
		if !cityGridInCity(run.City, point.Latitude, point.Longitude) || point.TimestampMS <= 0 {
			return model.CityGridSummary{}, fmt.Errorf("%w：轨迹点须在所选城市服务范围内并包含时间戳", ErrCityGridInvalid)
		}
		if i > 0 {
			previous := run.Points[i-1]
			delta := point.TimestampMS - previous.TimestampMS
			if delta <= 0 {
				return model.CityGridSummary{}, fmt.Errorf("%w：轨迹时间须递增", ErrCityGridInvalid)
			}
			// 旧版待上传战绩仍可结算原有里程。缺少精度的点无法证明有效停留。
			if point.Accuracy == nil && previous.Accuracy == nil && !point.SegmentStart {
				meters := cityGridDistance(previous, point)
				if delta > (2*time.Minute).Milliseconds() || meters > cityGridMaxStepSpeedMPS*float64(delta)/1000 {
					return model.CityGridSummary{}, fmt.Errorf("%w：轨迹采样间隔或速度超出范围", ErrCityGridInvalid)
				}
				duration += delta
				if meters > 0.5 {
					distance += meters
					movingDuration += delta
				}
			}
		}
		meters, elapsed, movingElapsed, cell := tracking.add(point)
		distance += meters
		duration += elapsed
		movingDuration += movingElapsed
		if cell != nil {
			claim := model.CityGridClaim{CityGridCoordinate: *cell, QualifiedAtMS: tracking.qualifiedAt}
			if index, ok := claimIndex[*cell]; ok {
				claims[index] = claim
			} else {
				claimIndex[*cell] = len(claims)
				claims = append(claims, claim)
			}
		}
	}
	if (distance < 1 && len(claims) == 0) || duration > (4*time.Hour).Milliseconds() {
		return model.CityGridSummary{}, fmt.Errorf("%w：轨迹里程或用时超出范围", ErrCityGridInvalid)
	}
	last := run.Points[len(run.Points)-1]
	now := time.Now()
	if last.TimestampMS > now.Add(time.Minute).UnixMilli() {
		return model.CityGridSummary{}, fmt.Errorf("%w：轨迹时间超前", ErrCityGridInvalid)
	}
	encoded, err := json.Marshal(run)
	if err != nil {
		return model.CityGridSummary{}, err
	}
	hash := sha256.Sum256(encoded)
	return s.store.SettleRun(ctx, playerID, hash[:], claims, cityGridCellOfCity(run.City, last.Latitude, last.Longitude), model.CityGridSummary{
		RunID: run.RunID, City: run.City, Distance: int(math.Round(distance)), DurationMS: duration,
		MovingDurationMS: movingDuration, SettledAtMS: now.UnixMilli(),
	})
}

func (s *CityGridService) ReportCells(ctx context.Context, playerID int64, report model.CityGridCellReport) (model.CityGridCellReportResult, error) {
	if !cityGridValidCity(report.City) || !cityGridRunID.MatchString(report.RunID) ||
		len(report.Points) < 2 || len(report.Points) > cityGridMaxPoints {
		return model.CityGridCellReportResult{}, ErrCityGridInvalid
	}
	now := time.Now()
	for i, point := range report.Points {
		if !cityGridInCity(report.City, point.Latitude, point.Longitude) || point.TimestampMS <= 0 {
			return model.CityGridCellReportResult{}, fmt.Errorf("%w：轨迹点须在所选城市服务范围内并包含时间戳", ErrCityGridInvalid)
		}
		if i > 0 && point.TimestampMS <= report.Points[i-1].TimestampMS {
			return model.CityGridCellReportResult{}, fmt.Errorf("%w：轨迹时间须递增", ErrCityGridInvalid)
		}
	}
	cells := make([]model.CityGridCoordinate, 0, len(report.Points))
	seen := make(map[model.CityGridCoordinate]bool)
	tracking := cityGridTracking{city: report.City}
	for _, point := range report.Points {
		_, _, _, cell := tracking.add(point)
		if cell != nil && !seen[*cell] {
			seen[*cell] = true
			cells = append(cells, *cell)
		}
	}
	last := report.Points[len(report.Points)-1]
	if last.TimestampMS > now.Add(time.Minute).UnixMilli() {
		return model.CityGridCellReportResult{}, fmt.Errorf("%w：轨迹时间超前", ErrCityGridInvalid)
	}
	return s.store.ReportCells(ctx, playerID, report.RunID, report.City, cells, now.UnixMilli())
}

func (s *CityGridService) NearbyCells(ctx context.Context, city string, lat, lng float64, radius int) ([]model.CityGridCell, error) {
	if !cityGridValidCity(city) || !cityGridNearbyInCity(city, lat, lng) || radius < 1 || radius > 24 {
		return nil, ErrCityGridInvalid
	}
	return s.store.NearbyCells(ctx, city, cityGridCellOfCity(city, lat, lng), radius)
}

func (s *CityGridService) Leaderboard(ctx context.Context, city string, limit int) ([]model.CityGridRank, error) {
	if !cityGridValidCity(city) || limit < 1 || limit > 100 {
		return nil, ErrCityGridInvalid
	}
	return s.store.Leaderboard(ctx, city, limit)
}

func (s *CityGridService) TerritoryLeaderboard(ctx context.Context, city string, limit int) ([]model.CityGridRank, error) {
	if !cityGridValidCity(city) || limit < 1 || limit > 100 {
		return nil, ErrCityGridInvalid
	}
	return s.store.TerritoryLeaderboard(ctx, city, limit)
}

func (s *CityGridService) SeasonStatus(ctx context.Context, city string, playerID int64, limit int, selected ...int64) (model.CityGridSeasonStatus, error) {
	if !cityGridValidCity(city) {
		return model.CityGridSeasonStatus{}, ErrCityGridInvalid
	}
	return s.store.SeasonStatus(ctx, city, playerID, limit, selected...)
}

func (s *CityGridService) CountTerritory(ctx context.Context, city string, playerID int64) (int, error) {
	if !cityGridValidCity(city) {
		return 0, ErrCityGridInvalid
	}
	return s.store.CountTerritory(ctx, city, playerID)
}

// MyCells lists the cells the player still owns, grouped by city.
func (s *CityGridService) MyCells(ctx context.Context, playerID int64) (model.CityGridMyCells, error) {
	result := model.CityGridMyCells{Cities: []model.CityGridMyCellsCity{}}
	owned, err := s.store.OwnedCells(ctx, playerID)
	if err != nil {
		return result, err
	}
	index := make(map[string]int)
	for _, cell := range owned {
		position, ok := index[cell.City]
		if !ok {
			result.Cities = append(result.Cities, model.CityGridMyCellsCity{
				City: cell.City, Name: CityGridCityName(cell.City),
				Coordinates: []model.CityGridCoordinate{},
			})
			position = len(result.Cities) - 1
			index[cell.City] = position
		}
		city := &result.Cities[position]
		city.Coordinates = append(city.Coordinates, cell.CityGridCoordinate)
		city.Cells++
		city.Area = city.Cells * model.CityGridCellArea
		result.TotalCells++
	}
	result.Area = result.TotalCells * model.CityGridCellArea
	sort.SliceStable(result.Cities, func(i, j int) bool {
		if result.Cities[i].Cells != result.Cities[j].Cells {
			return result.Cities[i].Cells > result.Cities[j].Cells
		}
		return result.Cities[i].City < result.Cities[j].City
	})
	return result, nil
}

func (s *CityGridService) SaveProfile(ctx context.Context, playerID int64, nickname string, avatar []byte) (int64, error) {
	length := utf8.RuneCountInString(nickname)
	if length == 0 || length > 32 || strings.ContainsFunc(nickname, unicode.IsControl) {
		return 0, fmt.Errorf("%w：昵称须为 1 到 32 个字符", ErrCityGridInvalid)
	}
	return s.store.SaveProfile(ctx, playerID, nickname, avatar)
}

func (s *CityGridService) Avatar(ctx context.Context, playerID int64) ([]byte, error) {
	return s.store.Avatar(ctx, playerID)
}

func (s *CityGridService) Preferences(ctx context.Context, playerID int64) (model.CityGridPreferences, error) {
	return s.store.Preferences(ctx, playerID)
}

func (s *CityGridService) SavePreferences(ctx context.Context, playerID int64, colorIndex *int, showAvatar *bool) (model.CityGridPreferences, error) {
	if colorIndex == nil && showAvatar == nil {
		return model.CityGridPreferences{}, fmt.Errorf("%w：至少需要修改一项设置", ErrCityGridInvalid)
	}
	if colorIndex != nil && (*colorIndex < 0 || *colorIndex >= model.CityGridSkinColorCount) {
		return model.CityGridPreferences{}, fmt.Errorf("%w：颜色编号无效", ErrCityGridInvalid)
	}
	prefs, err := s.store.Preferences(ctx, playerID)
	if err != nil {
		return model.CityGridPreferences{}, err
	}
	if colorIndex != nil {
		owned, err := s.store.OwnsSkin(ctx, playerID, *colorIndex)
		if err != nil {
			return prefs, err
		}
		if !owned {
			return prefs, fmt.Errorf("%w：请先兑换该皮肤", ErrCityGridInvalid)
		}
		prefs.ColorIndex = *colorIndex
	}
	if showAvatar != nil {
		prefs.ShowAvatarOnGrid = *showAvatar
	}
	return prefs, s.store.SavePreferences(ctx, playerID, prefs)
}

func (s *CityGridService) CreateInvite(ctx context.Context, playerID int64) (model.CityGridInvite, error) {
	rawToken := make([]byte, 16)
	if _, err := rand.Read(rawToken); err != nil {
		return model.CityGridInvite{}, err
	}
	nowMS := time.Now().UnixMilli()
	expiresAtMS := nowMS + cityGridInviteTTL.Milliseconds()
	tokenHash := sha256.Sum256(rawToken)
	if err := s.store.CreateInvite(ctx, playerID, tokenHash[:], nowMS, expiresAtMS); err != nil {
		return model.CityGridInvite{}, err
	}
	return model.CityGridInvite{Token: hex.EncodeToString(rawToken), ExpiresAtMS: expiresAtMS}, nil
}

func (s *CityGridService) AcceptInvite(ctx context.Context, playerID int64, token string) (int64, error) {
	rawToken, err := hex.DecodeString(token)
	if err != nil || len(rawToken) != 16 {
		return 0, fmt.Errorf("%w：邀请链接已失效", ErrCityGridInvalid)
	}
	tokenHash := sha256.Sum256(rawToken)
	inviterID, err := s.store.RedeemInvite(ctx, playerID, tokenHash[:], time.Now().UnixMilli())
	if errors.Is(err, storage.ErrCityGridInviteInvalid) {
		return 0, fmt.Errorf("%w：邀请链接已失效", ErrCityGridInvalid)
	}
	return inviterID, err
}

func (s *CityGridService) FriendLeaderboard(ctx context.Context, playerID int64, city string, limit int) ([]model.CityGridRank, error) {
	if !cityGridValidCity(city) || limit < 1 || limit > 100 {
		return nil, ErrCityGridInvalid
	}
	return s.store.FriendLeaderboard(ctx, playerID, city, limit)
}

func cityGridInBeijing(lat, lng float64) bool {
	return lat >= 39.4 && lat <= 41.1 && lng >= 115.4 && lng <= 117.6
}

func cityGridNearbyInCity(city string, lat, lng float64) bool {
	config, ok := cityGridCityCatalog[city]
	if !ok {
		return false
	}
	if city == model.CityGridBeijing {
		const margin = 0.003 // 约 330 米，覆盖边界格中心落在地图服务区外的情况
		return lat >= 39.4-margin && lat <= 41.1+margin && lng >= 115.4-margin && lng <= 117.6+margin
	}
	return cityGridCityDistance(config.Lat, config.Lng, lat, lng) <= (config.RadiusKm+0.25)*1000
}

func cityGridValidCity(city string) bool {
	_, ok := cityGridCityCatalog[city]
	return ok
}

func cityGridGridParams(city string) (originLat, originLng, referenceLat float64) {
	if city == model.CityGridBeijing {
		return cityGridOriginLat, cityGridOriginLng, cityGridOriginLat
	}
	return 35, 105, 35
}

func cityGridInCity(city string, lat, lng float64) bool {
	config, ok := cityGridCityCatalog[city]
	if !ok {
		return false
	}
	if city == model.CityGridBeijing {
		return cityGridInBeijing(lat, lng)
	}
	return cityGridCityDistance(config.Lat, config.Lng, lat, lng) <= config.RadiusKm*1000
}

func cityGridCityDistance(lat1, lng1, lat2, lng2 float64) float64 {
	rad := math.Pi / 180
	x := (lng2 - lng1) * rad * math.Cos((lat1+lat2)*rad/2)
	y := (lat2 - lat1) * rad
	return 6371000 * math.Hypot(x, y)
}

func cityGridCellOf(lat, lng float64) model.CityGridCoordinate {
	return cityGridCellOfCity(model.CityGridBeijing, lat, lng)
}

func cityGridCellOfCity(city string, lat, lng float64) model.CityGridCoordinate {
	originLat, originLng, referenceLat := cityGridGridParams(city)
	hexRadius := math.Sqrt(2 * float64(model.CityGridCellArea) / (3 * math.Sqrt(3)))
	hexWidth := math.Sqrt(3) * hexRadius
	rowStep := 1.5 * hexRadius
	metersPerDegreeLng := cityGridMetersDeg * math.Cos(referenceLat*math.Pi/180)
	eastM := (lng - originLng) * metersPerDegreeLng
	southM := (originLat-lat)*cityGridMetersDeg - hexRadius
	axialRow := southM / rowStep
	axialCol := eastM/hexWidth - axialRow/2
	roundedCol, roundedRow := roundCityGridHexAxial(axialCol, axialRow)
	return model.CityGridCoordinate{
		Row: int(roundedRow),
		Col: int(roundedCol + math.Floor(roundedRow/2)),
	}
}

// roundCityGridHexAxial uses cube rounding so frontend and backend agree on cell boundaries.
func roundCityGridHexAxial(col, row float64) (roundedCol, roundedRow float64) {
	cubeX := col
	cubeZ := row
	cubeY := -cubeX - cubeZ
	roundedX := math.Floor(cubeX + 0.5)
	roundedY := math.Floor(cubeY + 0.5)
	roundedZ := math.Floor(cubeZ + 0.5)
	dx := math.Abs(roundedX - cubeX)
	dy := math.Abs(roundedY - cubeY)
	dz := math.Abs(roundedZ - cubeZ)
	if dx > dy && dx > dz {
		roundedX = -roundedY - roundedZ
	} else if dy > dz {
		roundedY = -roundedX - roundedZ
	} else {
		roundedZ = -roundedX - roundedY
	}
	return roundedX, roundedZ
}

func cityGridDistance(a, b model.CityGridPoint) float64 {
	meanLat := (a.Latitude + b.Latitude) / 2 * math.Pi / 180
	return math.Hypot((a.Latitude-b.Latitude)*cityGridMetersDeg, (a.Longitude-b.Longitude)*cityGridMetersDeg*math.Cos(meanLat))
}

func (s *CityGridService) Wallet(ctx context.Context, playerID int64, action string, skin int) (storage.CityGridWallet, error) {
	if action != "" && action != "checkin" && (action != "redeem" || skin < model.CityGridColorCount || skin >= model.CityGridSkinColorCount) {
		return storage.CityGridWallet{}, ErrCityGridInvalid
	}
	wallet, err := s.store.Wallet(ctx, playerID, action, skin)
	if errors.Is(err, storage.ErrCityGridPointsInsufficient) {
		return wallet, fmt.Errorf("%w：%s", ErrCityGridInvalid, err)
	}
	return wallet, err
}
