package model

const CityGridBeijing = "beijing"
const CityGridCellArea = 10000
const CityGridColorCount = 22
const CityGridSkinColorCount = 26

type CityGridPoint struct {
	Latitude     float64  `json:"latitude"`
	Longitude    float64  `json:"longitude"`
	TimestampMS  int64    `json:"timestampMs"`
	SegmentStart bool     `json:"segmentStart,omitempty"` // 暂停恢复后的首个点
	Accuracy     *float64 `json:"accuracy,omitempty"`     // 米，缺省表示旧版客户端轨迹
}

type CityGridRun struct {
	RunID  string          `json:"runId"`
	City   string          `json:"city"`
	Points []CityGridPoint `json:"points"`
}

type CityGridCoordinate struct {
	Row int `json:"row"`
	Col int `json:"col"`
}

// CityGridClaim records when a cell qualified during server track validation.
type CityGridClaim struct {
	CityGridCoordinate
	QualifiedAtMS int64
}

type CityGridCellReport struct {
	RunID  string          `json:"runId"`
	City   string          `json:"city"`
	Points []CityGridPoint `json:"points"`
}

type CityGridCellReportResult struct {
	RunID         string               `json:"runId"`
	NewCells      int                  `json:"newCells"`
	TotalCells    int                  `json:"totalCells"`
	Area          int                  `json:"area"`
	ReportedCells []CityGridCoordinate `json:"reportedCells,omitempty"`
}

type CityGridCell struct {
	CityGridCoordinate
	PlayerID         int64  `json:"playerId"`
	ColorIndex       *int   `json:"colorIndex,omitempty"`
	ShowAvatarOnGrid bool   `json:"showAvatarOnGrid,omitempty"`
	AvatarURL        string `json:"avatarUrl,omitempty"`
	AvatarVersion    int64  `json:"-"`
}

type CityGridPreferences struct {
	ColorIndex       int  `json:"colorIndex"`
	ShowAvatarOnGrid bool `json:"showAvatarOnGrid"`
}

type CityGridInvite struct {
	Token       string `json:"token"`
	ExpiresAtMS int64  `json:"expiresAtMs"`
}

type CityGridSummary struct {
	RunID            string  `json:"runId"`
	City             string  `json:"city"`
	Distance         int     `json:"distance"` // 米
	DurationMS       int64   `json:"durationMs"`
	MovingDurationMS int64   `json:"movingDurationMs,omitempty"`
	NewCells         int     `json:"newCells"`
	TotalCells       int     `json:"totalCells"`
	Area             int     `json:"area"`
	NearbyRate       float64 `json:"nearbyRate"`
	SettledAtMS      int64   `json:"settledAtMs"`
}

type CityGridRank struct {
	Rank          int    `json:"rank"`
	PlayerID      int64  `json:"playerId"`
	Name          string `json:"name"`
	Cells         int    `json:"cells"`
	Area          int    `json:"area"`
	ColorIndex    *int   `json:"colorIndex,omitempty"`
	AvatarURL     string `json:"avatarUrl,omitempty"`
	AvatarVersion int64  `json:"-"`
}

type CityGridSession struct {
	PlayerID      int64  `json:"playerId"`
	Token         string `json:"token"`
	ExpiresAtMS   int64  `json:"expiresAtMs"`
	Nickname      string `json:"nickname,omitempty"`
	AvatarURL     string `json:"avatarUrl,omitempty"`
	AvatarVersion int64  `json:"-"`
}

// CityGridOwnedCell is one cell still owned by the player.
type CityGridOwnedCell struct {
	City string `json:"city"`
	CityGridCoordinate
}

// CityGridMyCellsCity groups the owned cells of a single city.
type CityGridMyCellsCity struct {
	City        string               `json:"city"`
	Name        string               `json:"name"`
	Cells       int                  `json:"cells"`
	Area        int                  `json:"area"`
	Coordinates []CityGridCoordinate `json:"coordinates"`
}

// CityGridMyCells lists every cell the current player still owns.
type CityGridMyCells struct {
	TotalCells int                   `json:"totalCells"`
	Area       int                   `json:"area"`
	Cities     []CityGridMyCellsCity `json:"cities"`
}
