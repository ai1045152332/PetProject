package controller

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"petserver/internal/service"
)

// FileController 服务器文件管理接口（查看/预览/下载/删除），需登录会话或管理密码
type FileController struct {
	authSvc *service.AuthService
	fileSvc *service.FileService
}

// NewFileController 创建文件管理控制器
func NewFileController(authSvc *service.AuthService, fileSvc *service.FileService) *FileController {
	return &FileController{authSvc: authSvc, fileSvc: fileSvc}
}

// authorized 校验管理身份：网页会话令牌（X-Session-Token）或管理密码（X-Admin-Token）
func (c *FileController) authorized(w http.ResponseWriter, r *http.Request) bool {
	if !c.authSvc.Enabled() {
		writeJSON(w, http.StatusForbidden, Response{Code: 403, Msg: "admin api disabled (PETSERVER_ADMIN_TOKEN not set)"})
		return false
	}
	if c.authSvc.Valid(r.Header.Get("X-Session-Token")) {
		return true
	}
	if c.authSvc.CheckPassword(r.Header.Get("X-Admin-Token")) {
		return true
	}
	writeJSON(w, http.StatusUnauthorized, Response{Code: 401, Msg: "unauthorized"})
	return false
}

// List 处理 GET /api/admin/files/list?path=相对目录（空表示根目录）
func (c *FileController) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, Response{Code: 405, Msg: "method not allowed"})
		return
	}
	if !c.authorized(w, r) {
		return
	}

	rel := r.URL.Query().Get("path")
	entries, err := c.fileSvc.List(rel)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, Response{Code: 0, Msg: "ok", Data: map[string]any{
		"path":  rel,
		"root":  c.fileSvc.Root(),
		"files": entries,
	}})
}

// Preview 处理 GET /api/admin/files/preview?path=相对文件路径
func (c *FileController) Preview(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, Response{Code: 405, Msg: "method not allowed"})
		return
	}
	if !c.authorized(w, r) {
		return
	}

	rel := r.URL.Query().Get("path")
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "missing field: path"})
		return
	}

	preview, err := c.fileSvc.Preview(rel)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, Response{Code: 0, Msg: "ok", Data: preview})
}

// Download 处理 GET /api/admin/files/download?path=相对文件路径
// 安装包、词库等文件体积可能很大，不截断直接流式返回；交给 http.ServeFile 以支持分段/断点续传。
// 会话令牌仍走请求头，因此后台页用 fetch 拿到二进制后再触发保存。
func (c *FileController) Download(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, Response{Code: 405, Msg: "method not allowed"})
		return
	}
	if !c.authorized(w, r) {
		return
	}

	rel := r.URL.Query().Get("path")
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "missing field: path"})
		return
	}

	target, err := c.fileSvc.PrepareDownload(rel)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: err.Error()})
		return
	}

	// 文件名可能含中文，按 RFC 5987 用 filename* 传递，同时给出 ASCII 兜底
	w.Header().Set("Content-Disposition", attachmentDisposition(target.Name))
	log.Printf("[files] 下载文件: %s（%d 字节）", rel, target.Size)
	http.ServeFile(w, r, target.FullPath)
}

const (
	thumbDefaultMaxEdge = 960
	thumbMinMaxEdge     = 120
	thumbMaxMaxEdge     = 1600
	thumbMaxSourceBytes = 32 << 20
	thumbSkipBytes      = 64 << 10
	thumbJPEGQuality    = 78
)

// Thumb 处理 GET /api/admin/files/thumb?path=相对文件路径&max=960
// 对 JPG/PNG/GIF 按最长边等比缩放并压缩为 JPEG 返回，大幅加快后台图片预加载与预览速度；
// 不支持或无需压缩的格式（如 SVG/WebP/极小图）自动回退原文件。
func (c *FileController) Thumb(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, Response{Code: 405, Msg: "method not allowed"})
		return
	}
	if !c.authorized(w, r) {
		return
	}

	rel := r.URL.Query().Get("path")
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "missing field: path"})
		return
	}

	target, err := c.fileSvc.PrepareDownload(rel)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: err.Error()})
		return
	}

	maxEdge := parseThumbMaxEdge(r.URL.Query().Get("max"))
	w.Header().Set("X-Thumb-Original-Size", strconv.FormatInt(target.Size, 10))
	w.Header().Set("Cache-Control", "private, max-age=300")

	if !isThumbCompressibleExt(filepath.Ext(target.Name)) || target.Size > thumbMaxSourceBytes {
		http.ServeFile(w, r, target.FullPath)
		return
	}

	compressed, ok := buildJPEGThumb(target.FullPath, target.Size, maxEdge)
	if !ok {
		http.ServeFile(w, r, target.FullPath)
		return
	}

	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Content-Length", strconv.Itoa(len(compressed)))
	w.Header().Set("X-Thumb-Compressed", "1")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(compressed)
}

func parseThumbMaxEdge(raw string) int {
	if raw == "" {
		return thumbDefaultMaxEdge
	}
	parsed, err := strconv.Atoi(raw)
	if err != nil {
		return thumbDefaultMaxEdge
	}
	if parsed < thumbMinMaxEdge {
		return thumbMinMaxEdge
	}
	if parsed > thumbMaxMaxEdge {
		return thumbMaxMaxEdge
	}
	return parsed
}

func isThumbCompressibleExt(ext string) bool {
	switch strings.ToLower(ext) {
	case ".jpg", ".jpeg", ".png", ".gif":
		return true
	default:
		return false
	}
}

func buildJPEGThumb(path string, origSize int64, maxEdge int) ([]byte, bool) {
	file, err := os.Open(path)
	if err != nil {
		return nil, false
	}
	defer file.Close()

	src, _, err := image.Decode(file)
	if err != nil {
		return nil, false
	}
	bounds := src.Bounds()
	srcW := bounds.Dx()
	srcH := bounds.Dy()
	if srcW <= 0 || srcH <= 0 {
		return nil, false
	}

	dstW, dstH := fitThumbDimensions(srcW, srcH, maxEdge)
	resized := dstW != srcW || dstH != srcH
	if !resized && origSize <= thumbSkipBytes {
		return nil, false
	}

	dst := resizeImageBilinearOnWhite(src, dstW, dstH)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: thumbJPEGQuality}); err != nil {
		return nil, false
	}
	if !resized && int64(out.Len()) >= origSize {
		return nil, false
	}
	return out.Bytes(), true
}

func fitThumbDimensions(width, height, maxEdge int) (int, int) {
	if width <= maxEdge && height <= maxEdge {
		return width, height
	}
	if width >= height {
		newH := height * maxEdge / width
		if newH < 1 {
			newH = 1
		}
		return maxEdge, newH
	}
	newW := width * maxEdge / height
	if newW < 1 {
		newW = 1
	}
	return newW, maxEdge
}

func resizeImageBilinearOnWhite(src image.Image, dstW, dstH int) *image.RGBA {
	bounds := src.Bounds()
	srcW := bounds.Dx()
	srcH := bounds.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))

	scaleX := float64(srcW) / float64(dstW)
	scaleY := float64(srcH) / float64(dstH)

	for dstY := 0; dstY < dstH; dstY++ {
		srcFY := (float64(dstY)+0.5)*scaleY - 0.5
		y0 := int(srcFY)
		if srcFY < 0 {
			y0 = 0
			srcFY = 0
		}
		y1 := y0 + 1
		if y1 >= srcH {
			y1 = srcH - 1
		}
		if y0 >= srcH {
			y0 = srcH - 1
		}
		wy := srcFY - float64(y0)

		for dstX := 0; dstX < dstW; dstX++ {
			srcFX := (float64(dstX)+0.5)*scaleX - 0.5
			x0 := int(srcFX)
			if srcFX < 0 {
				x0 = 0
				srcFX = 0
			}
			x1 := x0 + 1
			if x1 >= srcW {
				x1 = srcW - 1
			}
			if x0 >= srcW {
				x0 = srcW - 1
			}
			wx := srcFX - float64(x0)

			r00, g00, b00 := rgbOnWhite(src.At(bounds.Min.X+x0, bounds.Min.Y+y0))
			r10, g10, b10 := rgbOnWhite(src.At(bounds.Min.X+x1, bounds.Min.Y+y0))
			r01, g01, b01 := rgbOnWhite(src.At(bounds.Min.X+x0, bounds.Min.Y+y1))
			r11, g11, b11 := rgbOnWhite(src.At(bounds.Min.X+x1, bounds.Min.Y+y1))

			w00 := (1 - wx) * (1 - wy)
			w10 := wx * (1 - wy)
			w01 := (1 - wx) * wy
			w11 := wx * wy

			red := uint8(r00*w00 + r10*w10 + r01*w01 + r11*w11 + 0.5)
			green := uint8(g00*w00 + g10*w10 + g01*w01 + g11*w11 + 0.5)
			blue := uint8(b00*w00 + b10*w10 + b01*w01 + b11*w11 + 0.5)
			dst.SetRGBA(dstX, dstY, color.RGBA{R: red, G: green, B: blue, A: 255})
		}
	}
	return dst
}

func rgbOnWhite(pixel color.Color) (float64, float64, float64) {
	red16, green16, blue16, alpha16 := pixel.RGBA()
	invAlpha := 65535 - alpha16
	red := float64(red16+invAlpha) / 257.0
	green := float64(green16+invAlpha) / 257.0
	blue := float64(blue16+invAlpha) / 257.0
	return red, green, blue
}

// attachmentDisposition 拼出强制下载响应头，兼容不支持 filename* 的老浏览器
// 真实文件名走 RFC 5987 的 filename*；老浏览器用的 filename 只保留 ASCII，
// 非 ASCII 直接写进报头会变成乱码，所以先洗掉，洗空了就用带扩展名的兜底名。
func attachmentDisposition(name string) string {
	fallback := strings.Map(func(r rune) rune {
		if r < 0x20 || r > 0x7e || r == '"' || r == '\\' {
			return '_'
		}
		return r
	}, name)
	if strings.Trim(strings.ReplaceAll(fallback, "_", ""), " .-") == "" {
		fallback = "download" + filepath.Ext(name)
	}
	// QueryEscape 把空格编成 +，RFC 5987 需要 %20
	encoded := strings.ReplaceAll(url.QueryEscape(name), "+", "%20")
	return `attachment; filename="` + fallback + `"; filename*=UTF-8''` + encoded
}

// FileDeleteRequest 删除请求
type FileDeleteRequest struct {
	Path string `json:"path"` // 相对根目录的文件/目录路径
}

// Delete 处理 POST /api/admin/files/delete
func (c *FileController) Delete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, Response{Code: 405, Msg: "method not allowed"})
		return
	}
	if !c.authorized(w, r) {
		return
	}

	var req FileDeleteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "invalid json: " + err.Error()})
		return
	}
	if req.Path == "" {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: "missing field: path"})
		return
	}

	if err := c.fileSvc.Delete(req.Path); err != nil {
		writeJSON(w, http.StatusBadRequest, Response{Code: 400, Msg: err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, Response{Code: 0, Msg: "ok"})
}
