package controller

import (
	"net/http"
	"strings"
	"unicode/utf8"

	"petserver/internal/service"
	"petserver/internal/storage"
)

func (c *AdminController) SetCityGridStore(store *storage.CityGridStore) {
	c.cityGridStore = store
}

func (c *AdminController) CityGridPlayers(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeJSON(w, http.StatusMethodNotAllowed, Response{Code: 405, Msg: "method not allowed"})
		return
	}
	if !c.authorized(w, r) {
		return
	}
	if c.cityGridStore == nil {
		writeJSON(w, http.StatusServiceUnavailable, Response{Code: 503, Msg: "格子地盘名单暂不可用"})
		return
	}

	query := r.URL.Query()
	search := strings.TrimSpace(query.Get("q"))
	limit, limitErr := cityGridQueryInt(query.Get("limit"), 25)
	offset, offsetErr := cityGridQueryInt(query.Get("offset"), 0)
	if utf8.RuneCountInString(search) > 64 || limitErr != nil || limit < 1 || limit > 100 || offsetErr != nil || offset < 0 {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "搜索或分页参数无效"})
		return
	}
	list, err := c.cityGridStore.AdminPlayers(r.Context(), search, limit, offset)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, Response{Code: 500, Msg: "读取格子地盘名单失败"})
		return
	}
	for i := range list.Players {
		player := &list.Players[i]
		player.AvatarURL = cityGridAvatarURL(player.PlayerID, player.AvatarVersion)
		for j := range player.Cities {
			player.Cities[j].Name = service.CityGridCityName(player.Cities[j].City)
		}
	}
	writeJSON(w, http.StatusOK, Response{Code: 0, Msg: "ok", Data: list})
}
