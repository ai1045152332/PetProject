package model

// SiteVisitDay 官网单日访问统计
type SiteVisitDay struct {
	Date  string `json:"date"`  // 日期（YYYY-MM-DD）
	PV    int64  `json:"pv"`    // 有效访问次数（排除常见爬虫/脚本探针）
	UV    int64  `json:"uv"`    // 当日独立访客数（按单向哈希去重，不留存明文 IP）
	BotPV int64  `json:"botPv"` // 爬虫/探针/脚本访问次数
}

// SiteVisitOverview 官网访问量级总览（后台展示用）
type SiteVisitOverview struct {
	GeneratedAt string         `json:"generatedAt"` // 快照生成时间
	SinceAt     string         `json:"sinceAt"`     // 统计起点
	LastAt      string         `json:"lastAt"`      // 最近一次访问时间
	TotalPV     int64          `json:"totalPv"`     // 累计有效访问次数
	TotalBotPV  int64          `json:"totalBotPv"`  // 累计爬虫/探针访问次数
	TodayPV     int64          `json:"todayPv"`     // 今日有效访问次数
	TodayUV     int64          `json:"todayUv"`     // 今日独立访客数
	TodayBotPV  int64          `json:"todayBotPv"`  // 今日爬虫/探针访问次数
	Last7DaysPV int64          `json:"last7DaysPv"` // 近 7 天有效访问次数
	Last7DaysUV int64          `json:"last7DaysUv"` // 近 7 天每日 UV 合计
	Days        []SiteVisitDay `json:"days"`        // 最近 30 天每日明细（日期倒序）
}
