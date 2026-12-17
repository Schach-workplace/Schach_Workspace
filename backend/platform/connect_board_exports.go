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
	"strconv"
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
// the room on every request and while bytes stream. Unlike the live board
// (room state), an export is a frozen copy and part of the room's history
// from its sequence: it follows the reader's history floor like an
// attachment would (boardExportVisible), so a member re-added after it was
// made does not read it. Nobody else reads it, holding a link or not.
//
// Bounds: a person keeps up to boardExportMaxPerUser live exports per
// board (counting those they can see) and a board up to
// boardExportMaxPerBoard; the exporter or a room
// manager deletes one (the media is purged and its bytes removed); an
// archived room takes no new exports.
var (
	boardExportMaxPerUser  = 5
	boardExportMaxPerBoard = 50
)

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

// boardExportSnapshot is the board content an export freezes, with its
// place in the room's history at the moment it was read. A member re-added
// between the read and the reservation must not read the older content, so
// the reservation stores these values and never its own, later ones.
type boardExportSnapshot struct {
	board    ConnectBoard
	format   string
	content  []byte
	sequence int64
	readAt   time.Time
}

// readBoardExport renders the board in one read snapshot. readAt is taken
// before the snapshot begins: a join after it is then always later.
func (s *Server) readBoardExport(r *http.Request, format string) (boardExportSnapshot, error) {
	snap := boardExportSnapshot{format: format, readAt: time.Now().UTC()}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if snap.board, e = scopedBoard(tx, a, r.PathValue("bid"), ""); e != nil {
			return e
		}
		if a.Conversation.Archived {
			return boardExportArchived()
		}
		rows := []ConnectBoardElement{}
		if e := tx.Where("board_id=? AND company_id=? AND deleted=?", snap.board.ID, a.CompanyID, false).Limit(boardMaxElements + 1).Find(&rows).Error; e != nil {
			return e
		}
		snap.sequence = a.Conversation.NextSequence + 1
		snap.content = renderBoardExport(snap.board, rows, format, snap.readAt.Format(time.RFC3339Nano))
		return nil
	})
	return snap, e
}

// boardExportHeld counts the live exports of a board that fill the caller's
// personal cap: their own ones they can still see (and so delete), and those
// still being made. Exports hidden by a newer history floor count only
// toward the board's ceiling.
func boardExportHeld(tx *gorm.DB, a *conversationScope, boardID string) (int, error) {
	exports := []ConnectBoardExport{}
	if e := tx.Where("company_id=? AND board_id=? AND created_by=?", a.CompanyID, boardID, a.UserID).Find(&exports).Error; e != nil || len(exports) == 0 {
		return 0, e
	}
	ids := make([]string, 0, len(exports))
	for _, x := range exports {
		ids = append(ids, x.MediaID)
	}
	media := []CommunicationMedia{}
	if e := tx.Where("company_id=? AND id IN ? AND state IN ?", a.CompanyID, ids, []string{"reserved", "clean", "unavailable"}).Find(&media).Error; e != nil {
		return 0, e
	}
	byID := map[string]CommunicationMedia{}
	for _, m := range media {
		byID[m.ID] = m
	}
	held, now := 0, time.Now()
	for _, x := range exports {
		m, ok := byID[x.MediaID]
		if !ok || !unexpired(m.ExpiresAt, now) {
			continue
		}
		visible, e := boardExportVisible(tx, a, m, x)
		if e != nil {
			return 0, e
		}
		if visible {
			held++
		}
	}
	return held, nil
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
	snap, e := s.readBoardExport(r, input.Format)
	if e != nil {
		return e
	}
	view, e := s.saveBoardExport(r, snap)
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"export": view})
}

// saveBoardExport reserves, stores, scans and commits a read snapshot.
func (s *Server) saveBoardExport(r *http.Request, snap boardExportSnapshot) (boardExportView, error) {
	var view boardExportView
	board, content := snap.board, snap.content
	if int64(len(content)) > s.opts.MediaLimitBytes {
		return view, &apiError{413, "media_size", "The export exceeds the " + mediaLimitLabel(s.opts.MediaLimitBytes) + " file limit.", nil}
	}
	sum := sha256.Sum256(content)
	media := CommunicationMedia{ID: newID("med"), FileName: boardExportFileName(board, snap.format), Size: int64(len(content)), SHA256: hex.EncodeToString(sum[:]), MimeType: boardExportTypes[snap.format].mime, State: "reserved", HistorySequence: snap.sequence, CreatedAt: snap.readAt.Format(time.RFC3339Nano), ExpiresAt: time.Now().UTC().Add(time.Duration(s.opts.UnusedUploadHours) * time.Hour).Format(time.RFC3339Nano)}
	export := ConnectBoardExport{ID: newID("bex"), BoardID: board.ID, MediaID: media.ID, Format: snap.format, Revision: board.Revision}
	// 2. Reserve: quota and the export bound, under the room write lock.
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if _, e := scopedBoard(tx, a, board.ID, ""); e != nil {
			return e
		}
		if a.Conversation.Archived {
			return boardExportArchived()
		}
		if mine, e := boardExportHeld(tx, a, board.ID); e != nil {
			return e
		} else if mine >= boardExportMaxPerUser {
			return boardLimit("You keep up to " + strconv.Itoa(boardExportMaxPerUser) + " exports of a board. Delete an older one first.")
		}
		var all int64
		if e := tx.Table("connect_board_exports AS x").Joins("JOIN communication_media m ON m.company_id=x.company_id AND m.id=x.media_id").Where("x.company_id=? AND x.board_id=? AND m.state IN ?", a.CompanyID, board.ID, []string{"reserved", "clean", "unavailable"}).Count(&all).Error; e != nil {
			return e
		}
		if all >= int64(boardExportMaxPerBoard) {
			return boardLimit("A board keeps up to " + strconv.Itoa(boardExportMaxPerBoard) + " exports. Older ones must be deleted or expire first.")
		}
		if tx.Dialector.Name() == "postgres" {
			if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", a.CompanyID+":media-quota").Error; e != nil {
				return e
			}
		}
		if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, media.Size); e != nil {
			return e
		}
		media.CompanyID, media.ConversationID, media.UserID = a.CompanyID, a.Conversation.ID, a.UserID
		export.CompanyID, export.ConversationID, export.CreatedBy, export.CreatedAt = a.CompanyID, a.Conversation.ID, a.UserID, media.CreatedAt
		if e := tx.Create(&media).Error; e != nil {
			return e
		}
		return tx.Create(&export).Error
	})
	if e != nil {
		return view, e
	}
	// 3. Store, verify and scan outside any transaction.
	ctx := withMediaCompany(r.Context(), media.CompanyID)
	if e := s.opts.MediaStore.Put(ctx, media.ID, bytes.NewReader(content)); e != nil {
		s.discardBoardExport(r.Context(), media)
		slog.Error("board export store failed", "company", media.CompanyID, "media", media.ID)
		return view, mediaStoreUnavailable()
	}
	if e := verifyBoardExportObject(r.Context(), s.opts.MediaStore, media); e != nil {
		s.discardBoardExport(r.Context(), media)
		return view, mediaStoreUnavailable()
	}
	reader, e := s.opts.MediaStore.Open(ctx, media.ID)
	if e != nil {
		s.discardBoardExport(r.Context(), media)
		return view, mediaStoreUnavailable()
	}
	scanErr := s.opts.MediaScanner.Scan(r.Context(), reader)
	_ = reader.Close()
	if scanErr != nil && !errors.Is(scanErr, ErrMediaScanRejected) {
		s.discardBoardExport(r.Context(), media)
		return view, &apiError{503, "media_scanner_unavailable", "The file scanner is temporarily unavailable. Try the export again in a moment.", nil}
	}
	// 4. Commit the verdict after the room and board are authorized again.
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
			// T051: the room's file retention (room, company, deployment).
			expires, e := s.fileExpiry(tx, a.CompanyID, a.Conversation.ID, time.Now())
			if e != nil {
				return e
			}
			media.ExpiresAt = expires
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
		return view, e
	}
	if scanErr != nil {
		s.discardBoardExport(r.Context(), media)
		return view, invalid("Media scanning rejected the export. Nothing was saved.")
	}
	return view, nil
}

func boardExportArchived() error {
	return &apiError{Status: 403, Code: "forbidden", Message: "This conversation is archived; its boards can't be exported."}
}

// boardExportVisible applies the reader's history floor to an export. Its
// media row carries the sequence the next message had when it was made, so
// an export below the floor is hidden like an attachment below it. A floor
// set at a join (a rejoin after leaving or removal, or the first join of a
// from_join channel) is the next sequence at that moment, which an export
// made while the reader was out shares when no message came in between
// (in a room without messages that is sequence 1); that tie is decided by
// the time of the reader's current join, so an export made before it stays
// hidden. A first member of a private room reads the full history,
// exports included. Lookup errors hide the export (fail closed).
func boardExportVisible(tx *gorm.DB, a *conversationScope, m CommunicationMedia, x ConnectBoardExport) (bool, error) {
	if m.HistorySequence < a.HistoryFromSequence {
		return false, nil
	}
	if m.HistorySequence > a.HistoryFromSequence || !a.Joined {
		return true, nil
	}
	// The reader's membership intervals (one per join); timestamps are
	// compared parsed, never as strings (RFC 3339 with trimmed fractions does
	// not sort as text).
	intervals := []ConversationInterval{}
	if e := tx.Select("joined_at").Where("company_id=? AND conversation_id=? AND user_id=?", a.CompanyID, a.Conversation.ID, a.UserID).Limit(1000).Find(&intervals).Error; e != nil {
		return false, e
	}
	if len(intervals) == 0 {
		return false, nil
	}
	if len(intervals) == 1 && !(a.Conversation.Public && a.Conversation.HistoryVisibility == historyFromJoin) {
		return true, nil
	}
	var joined time.Time
	for _, interval := range intervals {
		at, e := time.Parse(time.RFC3339Nano, interval.JoinedAt)
		if e != nil {
			return false, nil
		}
		if at.After(joined) {
			joined = at
		}
	}
	made, e := time.Parse(time.RFC3339Nano, x.CreatedAt)
	if e != nil {
		return false, nil
	}
	return !made.Before(joined), nil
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
	if visible, e := boardExportVisible(tx, a, m, x); e != nil || !visible {
		if e != nil {
			return x, m, e
		}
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
			if visible, e := boardExportVisible(tx, a, m, x); e != nil {
				return e
			} else if !visible {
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

// deleteBoardExport removes an export: its creator or a room manager who
// can read it. The media row is purged in the same commit (the quota is
// released and every reader is refused at once) and the bytes are deleted
// after it, like a cancelled upload; a failed byte delete is left to the
// media reconcile pass.
func (s *Server) deleteBoardExport(w http.ResponseWriter, r *http.Request) error {
	var m CommunicationMedia
	var x ConnectBoardExport
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		board, e := scopedBoard(tx, a, r.PathValue("bid"), "UPDATE")
		if e != nil {
			return e
		}
		if x, m, e = boardExportAccess(tx, a, board.ID, r.PathValue("eid")); e != nil {
			var api *apiError
			if !errors.As(e, &api) || api.Code != "media_unavailable" {
				return e
			}
		}
		if x.CreatedBy != a.UserID && !(a.canManage() && a.canParticipate()) {
			return denied()
		}
		// A legal hold keeps the export from its people too, not only from
		// retention (review of T051). The policy lock serializes with a hold
		// being placed.
		if x.ID != "" {
			if e := shareCompanyPolicy(tx, a.CompanyID); e != nil {
				return e
			}
			for _, kind := range []string{"board_exports", "files"} {
				if held, e := retentionHeld(tx, a.CompanyID, x.ConversationID, kind, x.ID); e != nil {
					return e
				} else if held {
					return &apiError{409, "on_hold", "This export is on hold and cannot be deleted.", nil}
				}
			}
		}
		if e := purgeBoardExportRows(tx, []ConnectBoardExport{x}, []CommunicationMedia{m}); e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "board:"+board.ID, "connect_board_export_deleted", map[string]any{"export": x.ID, "media": m.ID, "state": m.State, "createdBy": x.CreatedBy}, map[string]any{"state": "purged"})
	})
	if e != nil {
		return e
	}
	s.discardMediaBytes(r.Context(), m, CommunicationMediaUpload{})
	return ok(w, x.ID)
}

// purgeBoardExportRows purges the media of exports and deletes their rows.
// Without its export row a media row no longer reads as an export
// (boardExportMedia), so it also expires here: every generic media route then
// answers 404, also to the exporter.
func purgeBoardExportRows(tx *gorm.DB, exports []ConnectBoardExport, media []CommunicationMedia) error {
	for _, m := range media {
		if m.ID == "" || m.State == "purged" {
			continue
		}
		update := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=?", m.CompanyID, m.ID, m.State).Update("state", "purged")
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return conflict()
		}
	}
	for _, x := range exports {
		if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=?", x.CompanyID, x.MediaID, "purged").Update("expires_at", nowString()).Error; e != nil {
			return e
		}
		if e := tx.Where("company_id=? AND id=?", x.CompanyID, x.ID).Delete(&ConnectBoardExport{}).Error; e != nil {
			return e
		}
	}
	return nil
}

func (s *Server) boardExportRoutes() {
	s.route("DELETE /api/companies/{cid}/conversations/{id}/boards/{bid}/exports/{eid}", s.deleteBoardExport)
	s.route("GET /api/companies/{cid}/conversations/{id}/boards/{bid}/exports", s.listBoardExports)
	s.route("POST /api/companies/{cid}/conversations/{id}/boards/{bid}/exports", s.createBoardExport)
	s.route("GET /api/companies/{cid}/conversations/{id}/boards/{bid}/exports/{eid}/download", s.downloadBoardExport)
}
