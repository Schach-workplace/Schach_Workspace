package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Connect 2.0 T048.03: a board exported as a protected artifact.
//
// An export is rendered from one board revision and stored as a
// communication_media row through the T047 object store (the configured
// MediaStore: filesystem or private S3), verified (size and SHA-256 of the
// stored object) and scanned by the same scanner adapter before it becomes
// clean. It counts toward the exporter's media quota and expires with the
// media retention, after which the media cleanup purges it.
//
// It is never an attachment and never reachable through the media
// endpoints (eligibleCommunicationMedia refuses it, even to its creator):
// it is listed and downloaded only through its board, which re-authorizes
// the room on every request and while bytes stream. Everyone who can
// currently read the board can read its exports; nobody else can, holding
// a link or not.

const boardExportMaxPerBoard = 20

type ConnectBoardExport struct {
	ID             string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string `json:"-" gorm:"size:80;index:connect_board_exports_board,priority:1"`
	ConversationID string `json:"conversationId" gorm:"size:80"`
	BoardID        string `json:"boardId" gorm:"size:80;index:connect_board_exports_board,priority:2"`
	MediaID        string `json:"-" gorm:"size:80;uniqueIndex:connect_board_exports_media"`
	Format         string `json:"format" gorm:"size:20"`
	Revision       int64  `json:"revision"`
	CreatedBy      string `json:"createdBy" gorm:"size:80"`
	CreatedAt      string `json:"createdAt"`
}

type boardExportView struct {
	ConnectBoardExport
	FileName  string `json:"fileName"`
	Size      int64  `json:"size"`
	SHA256    string `json:"sha256"`
	MimeType  string `json:"mimeType"`
	State     string `json:"state"`
	ExpiresAt string `json:"expiresAt"`
}

var boardExportTypes = map[string]struct{ ext, mime string }{
	"json":     {".json", "application/json"},
	"markdown": {".md", "text/markdown; charset=utf-8"},
}

type boardExportElement struct {
	ID      string          `json:"id"`
	Kind    string          `json:"kind"`
	Version int64           `json:"version"`
	Data    json.RawMessage `json:"data"`
}

// renderBoardExport renders the live elements of a board revision.
func renderBoardExport(board ConnectBoard, rows []ConnectBoardElement, format, at string) []byte {
	sortBoardElements(rows)
	if format == "json" {
		elements := []boardExportElement{}
		for _, row := range rows {
			elements = append(elements, boardExportElement{ID: row.ElementID, Kind: row.Kind, Version: row.Version, Data: json.RawMessage(row.Data)})
		}
		out, _ := json.MarshalIndent(map[string]any{
			"format":     "connect.board.v1",
			"board":      map[string]any{"id": board.ID, "kind": board.Kind, "title": board.Title, "revision": board.Revision},
			"exportedAt": at,
			"elements":   elements,
		}, "", "  ")
		return append(out, '\n')
	}
	var b strings.Builder
	b.WriteString("# " + board.Title + "\n\n")
	for _, row := range rows {
		var data struct {
			Text    string `json:"text"`
			Style   string `json:"style"`
			Checked bool   `json:"checked"`
		}
		_ = json.Unmarshal([]byte(row.Data), &data)
		text := strings.TrimSpace(data.Text)
		if row.Kind != "block" {
			if text != "" {
				b.WriteString("- " + row.Kind + ": " + strings.ReplaceAll(text, "\n", " ") + "\n")
			}
			continue
		}
		switch data.Style {
		case "h1":
			b.WriteString("## " + text + "\n\n")
		case "h2":
			b.WriteString("### " + text + "\n\n")
		case "h3":
			b.WriteString("#### " + text + "\n\n")
		case "bullet":
			b.WriteString("- " + text + "\n")
		case "number":
			b.WriteString("1. " + text + "\n")
		case "todo":
			mark := " "
			if data.Checked {
				mark = "x"
			}
			b.WriteString("- [" + mark + "] " + text + "\n")
		case "quote":
			b.WriteString("> " + strings.ReplaceAll(text, "\n", "\n> ") + "\n\n")
		case "code":
			b.WriteString("```\n" + data.Text + "\n```\n\n")
		default:
			b.WriteString(text + "\n\n")
		}
	}
	return []byte(b.String())
}

func boardExportFileName(board ConnectBoard, format string) string {
	name := safeFileName(board.Title)
	if name == "" || name == "." {
		name = "board"
	}
	if len(name) > 120 {
		name = name[:120]
	}
	return name + boardExportTypes[format].ext
}

// discardBoardExport purges an export that never became clean (store
// failure, scanner outage, revocation before commit) and removes its bytes.
func (s *Server) discardBoardExport(ctx context.Context, m CommunicationMedia) {
	ctx = context.WithoutCancel(ctx)
	e := s.db.WithContext(ctx).Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state IN ?", m.CompanyID, m.ID, []string{"reserved", "uploaded", "rejected"}).Update("state", "purged").Error
	if e != nil {
		slog.Warn("board export not purged; media cleanup expires it", "company", m.CompanyID, "media", m.ID)
		return
	}
	if e := s.opts.MediaStore.Delete(withMediaCompany(ctx, m.CompanyID), m.ID); e != nil && !errors.Is(e, fs.ErrNotExist) {
		slog.Warn("board export bytes not deleted; reconcile removes them", "company", m.CompanyID, "media", m.ID)
	}
}

// verifyBoardExportObject re-reads the stored object and compares its size
// and SHA-256 with the row.
func verifyBoardExportObject(ctx context.Context, store MediaStore, m CommunicationMedia) error {
	reader, e := store.Open(withMediaCompany(ctx, m.CompanyID), m.ID)
	if e != nil {
		return e
	}
	defer reader.Close()
	h := sha256.New()
	n, e := io.Copy(h, io.LimitReader(reader, m.Size+1))
	if e != nil {
		return e
	}
	if n != m.Size || hex.EncodeToString(h.Sum(nil)) != m.SHA256 {
		return mediaChanged()
	}
	return nil
}

func (s *Server) createBoardExport(w http.ResponseWriter, r *http.Request) error {
	if s.opts.MediaStore == nil {
		return &apiError{503, "media_unconfigured", "Media storage is not configured.", nil}
	}
	if s.opts.MediaScanner == nil {
		return &apiError{503, "scanner_unconfigured", "Exports stay unavailable until scanning is configured.", nil}
	}
	var input struct {
		Format string `json:"format"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if _, ok := boardExportTypes[input.Format]; !ok {
		return invalid("An export format is \"json\" or \"markdown\".")
	}
	// 1. Render the board in a read snapshot; no IO holds a transaction.
	var board ConnectBoard
	var content []byte
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if board, e = scopedBoard(tx, a, r.PathValue("bid"), ""); e != nil {
			return e
		}
		rows := []ConnectBoardElement{}
		if e := tx.Where("board_id=? AND company_id=? AND deleted=?", board.ID, a.CompanyID, false).Limit(boardMaxElements + 1).Find(&rows).Error; e != nil {
			return e
		}
		content = renderBoardExport(board, rows, input.Format, nowString())
		return nil
	})
	if e != nil {
		return e
	}
	if int64(len(content)) > s.opts.MediaLimitBytes {
		return &apiError{413, "media_size", "The export exceeds the " + mediaLimitLabel(s.opts.MediaLimitBytes) + " file limit.", nil}
	}
	sum := sha256.Sum256(content)
	media := CommunicationMedia{ID: newID("med"), FileName: boardExportFileName(board, input.Format), Size: int64(len(content)), SHA256: hex.EncodeToString(sum[:]), MimeType: boardExportTypes[input.Format].mime, State: "reserved", CreatedAt: nowString(), ExpiresAt: time.Now().UTC().Add(time.Duration(s.opts.UnusedUploadHours) * time.Hour).Format(time.RFC3339Nano)}
	export := ConnectBoardExport{ID: newID("bex"), BoardID: board.ID, MediaID: media.ID, Format: input.Format, Revision: board.Revision}
	// 2. Reserve: quota and the export bound, under the room write lock.
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if _, e := scopedBoard(tx, a, board.ID, ""); e != nil {
			return e
		}
		var count int64
		if e := tx.Table("connect_board_exports AS x").Joins("JOIN communication_media m ON m.company_id=x.company_id AND m.id=x.media_id").Where("x.company_id=? AND x.board_id=? AND m.state IN ?", a.CompanyID, board.ID, []string{"reserved", "clean", "unavailable"}).Count(&count).Error; e != nil {
			return e
		}
		if count >= boardExportMaxPerBoard {
			return boardLimit("A board keeps up to 20 exports; older ones expire with the media retention.")
		}
		if tx.Dialector.Name() == "postgres" {
			if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", a.CompanyID+":media-quota").Error; e != nil {
				return e
			}
		}
		if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, media.Size); e != nil {
			return e
		}
		media.CompanyID, media.ConversationID, media.UserID, media.HistorySequence = a.CompanyID, a.Conversation.ID, a.UserID, a.Conversation.NextSequence+1
		export.CompanyID, export.ConversationID, export.CreatedBy, export.CreatedAt = a.CompanyID, a.Conversation.ID, a.UserID, media.CreatedAt
		if e := tx.Create(&media).Error; e != nil {
			return e
		}
		return tx.Create(&export).Error
	})
	if e != nil {
		return e
	}
	// 3. Store, verify and scan outside any transaction.
	ctx := withMediaCompany(r.Context(), media.CompanyID)
	if e := s.opts.MediaStore.Put(ctx, media.ID, bytes.NewReader(content)); e != nil {
		s.discardBoardExport(r.Context(), media)
		slog.Error("board export store failed", "company", media.CompanyID, "media", media.ID)
		return mediaStoreUnavailable()
	}
	if e := verifyBoardExportObject(r.Context(), s.opts.MediaStore, media); e != nil {
		s.discardBoardExport(r.Context(), media)
		return mediaStoreUnavailable()
	}
	reader, e := s.opts.MediaStore.Open(ctx, media.ID)
	if e != nil {
		s.discardBoardExport(r.Context(), media)
		return mediaStoreUnavailable()
	}
	scanErr := s.opts.MediaScanner.Scan(r.Context(), reader)
	_ = reader.Close()
	if scanErr != nil && !errors.Is(scanErr, ErrMediaScanRejected) {
		s.discardBoardExport(r.Context(), media)
		return &apiError{503, "media_scanner_unavailable", "The file scanner is temporarily unavailable. Try the export again in a moment.", nil}
	}
	// 4. Commit the verdict after the room and board are authorized again.
	var view boardExportView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if _, e := scopedBoard(tx, a, board.ID, ""); e != nil {
			return e
		}
		if a.UserID != media.UserID {
			return denied()
		}
		verdict := "clean"
		if scanErr != nil {
			verdict = "rejected"
		} else if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, 0); e != nil {
			return e
		}
		media.State = verdict
		if verdict == "clean" {
			media.ExpiresAt = time.Now().UTC().AddDate(0, 0, s.opts.MediaRetentionDays).Format(time.RFC3339Nano)
		}
		update := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=?", media.CompanyID, media.ID, "reserved").Updates(map[string]any{"state": media.State, "expires_at": media.ExpiresAt})
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return conflict()
		}
		action := "connect_board_exported"
		if verdict == "rejected" {
			action = "connect_board_export_rejected"
		}
		view = boardExportView{ConnectBoardExport: export, FileName: media.FileName, Size: media.Size, SHA256: media.SHA256, MimeType: media.MimeType, State: media.State, ExpiresAt: media.ExpiresAt}
		return connectAudit(tx, a.CompanyID, a.UserID, "board:"+board.ID, action, nil, map[string]any{"export": export.ID, "media": media.ID, "format": export.Format, "revision": export.Revision, "state": verdict, "sha256": media.SHA256, "size": media.Size})
	})
	if e != nil {
		s.discardBoardExport(r.Context(), media)
		return e
	}
	if scanErr != nil {
		s.discardBoardExport(r.Context(), media)
		return invalid("Media scanning rejected the export. Nothing was saved.")
	}
	return respond(w, 200, map[string]any{"export": view})
}

// boardExportAccess authorizes one export of a board in the room scope.
func boardExportAccess(tx *gorm.DB, a *conversationScope, boardID, exportID string) (ConnectBoardExport, CommunicationMedia, error) {
	var x ConnectBoardExport
	var m CommunicationMedia
	board, e := scopedBoard(tx, a, boardID, "")
	if e != nil {
		return x, m, e
	}
	if !boardIDPattern.MatchString(exportID) {
		return x, m, missing()
	}
	if e := tx.First(&x, "company_id=? AND board_id=? AND id=?", a.CompanyID, board.ID, exportID).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return x, m, missing()
		}
		return x, m, e
	}
	if e := tx.First(&m, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, x.MediaID).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return x, m, missing()
		}
		return x, m, e
	}
	if !unexpired(m.ExpiresAt, time.Now()) {
		return x, m, missing()
	}
	if m.State == "unavailable" {
		return x, m, mediaUnavailable()
	}
	if m.State != "clean" {
		return x, m, missing()
	}
	return x, m, nil
}

func (s *Server) listBoardExports(w http.ResponseWriter, r *http.Request) error {
	out := []boardExportView{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		board, e := scopedBoard(tx, a, r.PathValue("bid"), "")
		if e != nil {
			return e
		}
		exports := []ConnectBoardExport{}
		if e := tx.Where("company_id=? AND board_id=?", a.CompanyID, board.ID).Order("created_at DESC, id DESC").Limit(boardExportMaxPerBoard * 5).Find(&exports).Error; e != nil {
			return e
		}
		if len(exports) == 0 {
			return nil
		}
		ids := make([]string, 0, len(exports))
		for _, x := range exports {
			ids = append(ids, x.MediaID)
		}
		media := []CommunicationMedia{}
		if e := tx.Where("company_id=? AND conversation_id=? AND id IN ? AND state IN ?", a.CompanyID, a.Conversation.ID, ids, []string{"clean", "unavailable"}).Find(&media).Error; e != nil {
			return e
		}
		byID := map[string]CommunicationMedia{}
		for _, m := range media {
			byID[m.ID] = m
		}
		now := time.Now()
		for _, x := range exports {
			m, ok := byID[x.MediaID]
			if !ok || !unexpired(m.ExpiresAt, now) {
				continue
			}
			out = append(out, boardExportView{ConnectBoardExport: x, FileName: m.FileName, Size: m.Size, SHA256: m.SHA256, MimeType: m.MimeType, State: m.State, ExpiresAt: m.ExpiresAt})
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"exports": out})
}

func (s *Server) downloadBoardExport(w http.ResponseWriter, r *http.Request) error {
	if s.opts.MediaStore == nil {
		return missing()
	}
	boardID, exportID := r.PathValue("bid"), r.PathValue("eid")
	var m CommunicationMedia
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		_, m, e = boardExportAccess(tx, a, boardID, exportID)
		return e
	})
	if e != nil {
		return e
	}
	// The stream is re-authorized like every media stream (T018.03).
	fence := s.fenceMediaStreamWith(w, r, m.ID, func(tx *gorm.DB, a *conversationScope) error {
		_, _, e := boardExportAccess(tx, a, boardID, exportID)
		return e
	})
	defer fence.stop()
	return s.streamCommunicationMedia(fence, r, m, m.MimeType, false)
}

func (s *Server) boardExportRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/boards/{bid}/exports", s.listBoardExports)
	s.route("POST /api/companies/{cid}/conversations/{id}/boards/{bid}/exports", s.createBoardExport)
	s.route("GET /api/companies/{cid}/conversations/{id}/boards/{bid}/exports/{eid}/download", s.downloadBoardExport)
}
