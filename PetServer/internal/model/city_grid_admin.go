package model

type CityGridAdminPlayerCity struct {
	City  string `json:"city"`
	Name  string `json:"name"`
	Cells int    `json:"cells"`
}

type CityGridAdminPlayer struct {
	PlayerID              int64                     `json:"playerId"`
	Nickname              string                    `json:"nickname"`
	AvatarURL             string                    `json:"avatarUrl,omitempty"`
	Cells                 int                       `json:"cells"`
	Area                  int                       `json:"area"`
	CityCount             int                       `json:"cityCount"`
	Cities                []CityGridAdminPlayerCity `json:"cities"`
	ColorIndex            *int                      `json:"colorIndex,omitempty"`
	ShowAvatarOnGrid      *bool                     `json:"showAvatarOnGrid,omitempty"`
	FriendCount           int                       `json:"friendCount"`
	RunCount              int                       `json:"runCount"`
	TotalDistanceM        int                       `json:"totalDistanceM"`
	TotalMovingDurationMS int64                     `json:"totalMovingDurationMs"`
	LastSettledAtMS       *int64                    `json:"lastSettledAtMs"`
	FirstLoginMS          *int64                    `json:"firstLoginMs"`
	LastLoginMS           *int64                    `json:"lastLoginMs"`
	AvatarVersion         int64                     `json:"-"`
}

type CityGridAdminPlayerList struct {
	Players []CityGridAdminPlayer `json:"players"`
	Total   int                   `json:"total"`
	Matched int                   `json:"matched"`
}
