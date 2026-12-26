package model

type CityGridSeason struct {
	Number     int64 `json:"number"`
	StartsAtMS int64 `json:"startsAtMs"`
	EndsAtMS   int64 `json:"endsAtMs"`
}

type CityGridPastSeason struct {
	CityGridSeason
	Ranks []CityGridRank `json:"ranks"`
}

type CityGridSeasonReward struct {
	SeasonNumber int64  `json:"seasonNumber"`
	City         string `json:"city"`
	Rank         int    `json:"rank"`
	Medal        string `json:"medal"`
	AwardedAtMS  int64  `json:"awardedAtMs"`
}

type CityGridSeasonStatus struct {
	Current  CityGridSeason         `json:"current"`
	Selected *CityGridPastSeason    `json:"selected,omitempty"`
	Previous *CityGridPastSeason    `json:"previous,omitempty"`
	Rewards  []CityGridSeasonReward `json:"rewards"`
}
