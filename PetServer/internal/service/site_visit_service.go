package service

import (
	"crypto/sha256"
	"encoding/hex"
	"log"
	"sort"
	"strings"
	"sync"
	"time"

	"petserver/internal/model"
	"petserver/internal/storage"
)

const (
	siteVisitKeepDays     = 90
	siteVisitShowDays     = 30
	siteVisitMaxDailyHash = 100000
	siteVisitDateLayout   = "2006-01-02"
	siteVisitTimeLayout   = "2006-01-02 15:04:05"
)

var siteVisitBotMarkers = []string{
	"bot",
	"spider",
	"crawler",
	"slurp",
	"curl/",
	"wget/",
	"python-",
	"go-http-client",
	"httpclient",
	"scrapy",
	"headless",
	"zgrab",
	"censys",
	"masscan",
	"scanner",
	"postman",
	"insomnia",
	"okhttp",
	"libwww-perl",
	"bingpreview",
	"uptimerobot",
	"monitor",
}

// SiteVisitService 官网访问量级统计服务（内存累加 + 定期落盘）
//
// 隐私边界：不存储明文 IP；当日 UV 去重仅使用「日期 + IP」的单向 SHA-256 截断哈希，
// 跨天后自动丢弃当日哈希集合，仅保留按日聚合计数。
type SiteVisitService struct {
	mu          sync.Mutex
	store       *storage.SiteVisitStore
	nowFunc     func() time.Time
	since       time.Time
	lastAt      string
	totalPV     int64
	totalBotPV  int64
	days        map[string]model.SiteVisitDay
	todayDate   string
	todayHashes map[string]struct{}
	dirty       bool
}

// NewSiteVisitService 创建官网访问量级服务；store 为 nil 时退化为纯内存统计
func NewSiteVisitService(store *storage.SiteVisitStore) *SiteVisitService {
	now := time.Now()
	svc := &SiteVisitService{
		store:       store,
		nowFunc:     time.Now,
		since:       now,
		days:        map[string]model.SiteVisitDay{},
		todayDate:   now.Format(siteVisitDateLayout),
		todayHashes: map[string]struct{}{},
	}
	if store == nil {
		return svc
	}
	loaded, err := store.Load()
	if err != nil {
		log.Printf("[site-visits] 历史访问统计加载失败（本次从 0 开始）: %v", err)
		return svc
	}
	if loaded == nil {
		return svc
	}
	if !loaded.SinceAt.IsZero() {
		svc.since = loaded.SinceAt
	}
	svc.lastAt = loaded.LastAt
	svc.totalPV = loaded.TotalPV
	svc.totalBotPV = loaded.TotalBotPV
	for dateKey, day := range loaded.Days {
		day.Date = dateKey
		svc.days[dateKey] = day
	}
	if loaded.TodayDate != "" {
		svc.todayDate = loaded.TodayDate
		for _, hash := range loaded.TodayVisitorHashes {
			if hash != "" {
				svc.todayHashes[hash] = struct{}{}
			}
		}
	}
	svc.pruneOldDaysLocked(now)
	if svc.totalPV > 0 || svc.totalBotPV > 0 {
		log.Printf("[site-visits] 已恢复官网访问统计：累计 PV=%d，爬虫=%d（起点 %s）",
			svc.totalPV, svc.totalBotPV, svc.since.Format(siteVisitTimeLayout))
	}
	return svc
}

// IsBotUserAgent 判断 UA 是否属于常见爬虫、脚本或扫描探针
func IsBotUserAgent(userAgent string) bool {
	trimmed := strings.TrimSpace(userAgent)
	if trimmed == "" {
		return true
	}
	lower := strings.ToLower(trimmed)
	for _, marker := range siteVisitBotMarkers {
		if strings.Contains(lower, marker) {
			return true
		}
	}
	return false
}

func visitorDailyHash(dateKey, clientIP string) string {
	sum := sha256.Sum256([]byte(dateKey + "|" + strings.TrimSpace(clientIP)))
	return hex.EncodeToString(sum[:8])
}

// Record 记录一次官网首页访问
func (s *SiteVisitService) Record(clientIP, userAgent string) {
	now := s.nowFunc()
	dateKey := now.Format(siteVisitDateLayout)
	isBot := IsBotUserAgent(userAgent)

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.todayDate != dateKey {
		s.todayDate = dateKey
		s.todayHashes = map[string]struct{}{}
		s.pruneOldDaysLocked(now)
	}

	day := s.days[dateKey]
	day.Date = dateKey
	if isBot {
		s.totalBotPV++
		day.BotPV++
	} else {
		s.totalPV++
		day.PV++
		if clientIP != "" && len(s.todayHashes) < siteVisitMaxDailyHash {
			hash := visitorDailyHash(dateKey, clientIP)
			if _, exists := s.todayHashes[hash]; !exists {
				s.todayHashes[hash] = struct{}{}
				day.UV++
			}
		}
		s.lastAt = now.Format(siteVisitTimeLayout)
	}
	s.days[dateKey] = day
	s.dirty = true
}

func (s *SiteVisitService) pruneOldDaysLocked(now time.Time) {
	cutoff := now.AddDate(0, 0, -siteVisitKeepDays).Format(siteVisitDateLayout)
	for dateKey := range s.days {
		if dateKey < cutoff {
			delete(s.days, dateKey)
		}
	}
}

// Snapshot 返回官网访问量级总览
func (s *SiteVisitService) Snapshot() model.SiteVisitOverview {
	now := s.nowFunc()
	todayKey := now.Format(siteVisitDateLayout)
	sevenDaysAgo := now.AddDate(0, 0, -6).Format(siteVisitDateLayout)
	thirtyDaysAgo := now.AddDate(0, 0, -(siteVisitShowDays - 1)).Format(siteVisitDateLayout)

	s.mu.Lock()
	defer s.mu.Unlock()

	today := s.days[todayKey]
	overview := model.SiteVisitOverview{
		GeneratedAt: now.Format(siteVisitTimeLayout),
		SinceAt:     s.since.Format(siteVisitTimeLayout),
		LastAt:      s.lastAt,
		TotalPV:     s.totalPV,
		TotalBotPV:  s.totalBotPV,
		TodayPV:     today.PV,
		TodayUV:     today.UV,
		TodayBotPV:  today.BotPV,
		Days:        make([]model.SiteVisitDay, 0, len(s.days)),
	}

	for dateKey, day := range s.days {
		if dateKey >= sevenDaysAgo && dateKey <= todayKey {
			overview.Last7DaysPV += day.PV
			overview.Last7DaysUV += day.UV
		}
		if dateKey >= thirtyDaysAgo && dateKey <= todayKey {
			day.Date = dateKey
			overview.Days = append(overview.Days, day)
		}
	}
	sort.Slice(overview.Days, func(i, j int) bool {
		return overview.Days[i].Date > overview.Days[j].Date
	})
	return overview
}

// Reset 清零官网访问统计并立即落盘
func (s *SiteVisitService) Reset() {
	now := s.nowFunc()
	s.mu.Lock()
	s.since = now
	s.lastAt = ""
	s.totalPV = 0
	s.totalBotPV = 0
	s.days = map[string]model.SiteVisitDay{}
	s.todayDate = now.Format(siteVisitDateLayout)
	s.todayHashes = map[string]struct{}{}
	s.dirty = true
	s.mu.Unlock()
	_ = s.Flush()
	log.Printf("[site-visits] 官网访问统计已清零")
}

// Flush 有增量时落盘
func (s *SiteVisitService) Flush() error {
	if s.store == nil {
		return nil
	}
	s.mu.Lock()
	if !s.dirty {
		s.mu.Unlock()
		return nil
	}
	daysCopy := make(map[string]model.SiteVisitDay, len(s.days))
	for dateKey, day := range s.days {
		daysCopy[dateKey] = day
	}
	hashesCopy := make([]string, 0, len(s.todayHashes))
	for hash := range s.todayHashes {
		hashesCopy = append(hashesCopy, hash)
	}
	file := storage.SiteVisitFile{
		SinceAt:            s.since,
		LastAt:             s.lastAt,
		TotalPV:            s.totalPV,
		TotalBotPV:         s.totalBotPV,
		Days:               daysCopy,
		TodayDate:          s.todayDate,
		TodayVisitorHashes: hashesCopy,
	}
	s.dirty = false
	s.mu.Unlock()

	if err := s.store.Save(file); err != nil {
		log.Printf("[site-visits] 访问统计落盘失败: %v", err)
		return err
	}
	return nil
}

// StartAutoFlush 定期落盘
func (s *SiteVisitService) StartAutoFlush(interval time.Duration) {
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for range ticker.C {
			_ = s.Flush()
		}
	}()
}
