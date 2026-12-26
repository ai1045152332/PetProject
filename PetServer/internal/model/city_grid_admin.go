package model

type CityGridAdminPlayer struct {
	PlayerID     int64  `json:"playerId"`
	Nickname     string `json:"nickname"`
	Cells        int    `json:"cells"`
	FirstLoginMS *int64 `json:"firstLoginMs"`
	LastLoginMS  *int64 `json:"lastLoginMs"`
}

type CityGridAdminPlayerList struct {
	Players []CityGridAdminPlayer `json:"players"`
	Total   int                   `json:"total"`
	Matched int                   `json:"matched"`
}
