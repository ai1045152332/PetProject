package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"

	"petserver/internal/model"
)

// SiteVisitFile 官网访问量级落盘结构
type SiteVisitFile struct {
	SinceAt            time.Time                     `json:"sinceAt"`
	LastAt             string                        `json:"lastAt"`
	TotalPV            int64                         `json:"totalPv"`
	TotalBotPV         int64                         `json:"totalBotPv"`
	Days               map[string]model.SiteVisitDay `json:"days"`
	TodayDate          string                        `json:"todayDate,omitempty"`
	TodayVisitorHashes []string                      `json:"todayVisitorHashes,omitempty"`
}

// SiteVisitStore 官网访问量级持久化（重启不丢累计和当日去重状态）
type SiteVisitStore struct {
	mu   sync.Mutex
	path string
}

// NewSiteVisitStore 创建官网访问存储
func NewSiteVisitStore(path string) (*SiteVisitStore, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	return &SiteVisitStore{path: path}, nil
}

// Load 读取历史统计；文件不存在时返回 nil 表示首次启动
func (s *SiteVisitStore) Load() (*SiteVisitFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := os.ReadFile(s.path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var file SiteVisitFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, err
	}
	if file.Days == nil {
		file.Days = map[string]model.SiteVisitDay{}
	}
	return &file, nil
}

// Save 原子写盘（临时文件 + rename）
func (s *SiteVisitStore) Save(file SiteVisitFile) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}
