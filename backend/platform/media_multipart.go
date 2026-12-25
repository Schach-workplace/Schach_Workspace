package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T047.01–.03: private, resumable multipart uploads on top of the existing
// reserve -> upload -> finalize contract (T012). The reservation keeps the
// file's size and SHA-256; a resumable client then sends numbered parts, each
// with its own SHA-256, asks which parts the server holds after an
// interruption, and completes. Completion assembles the parts in the object
// store, re-hashes the whole object against the reservation, enforces the
// quotas and runs the same fail-closed scan as finalize: only a clean verdict
// makes the file attachable, and binding to a message (messages.go) accepts
// clean files only. The single-request upload/finalize routes stay unchanged
// for older clients.

// mediaMinPartBytes is the smallest non-final part an S3-compatible store
// accepts, and the default part size.
const mediaMinPartBytes int64 = 5 << 20

// CommunicationMediaUpload is one resumable upload session (migration 80).
// BackendUploadID is the store's multipart handle (an S3 UploadId); it never
// leaves the server.
type CommunicationMediaUpload struct {
	MediaID         string `gorm:"primaryKey;size:80"`
	CompanyID       string `gorm:"size:80;index:communication_media_uploads_company"`
	ConversationID  string `gorm:"size:80"`
	UserID          string `gorm:"size:80"`
	Backend         string `gorm:"size:20"`
	BackendUploadID string `gorm:"size:1024"`
	PartSize        int64
	PartCount       int
	State           string `gorm:"size:20;index:communication_media_uploads_state"`
	CreatedAt       string
	UpdatedAt       string
}

// CommunicationMediaPart is one stored part whose bytes matched its SHA-256.
type CommunicationMediaPart struct {
	MediaID    string `gorm:"primaryKey;size:80"`
	PartNumber int    `gorm:"primaryKey;autoIncrement:false"`
	CompanyID  string `gorm:"size:80"`
	Size       int64
	SHA256     string `gorm:"column:sha256;size:64"`
	ETag       string `gorm:"column:etag;size:200"`
	CreatedAt  string
}

func mediaPartCount(size, partSize int64) int {
	return int((size + partSize - 1) / partSize)
}

func mediaPartLength(size, partSize int64, number int) int64 {
	start := int64(number-1) * partSize
	if size-start < partSize {
		return size - start
	}
	return partSize
}

func validSHA256Hex(v string) bool {
	b, e := hex.DecodeString(v)
	return e == nil && len(b) == 32 && strings.ToLower(v) == v
}

func (s *Server) objectStore() (ObjectStore, error) {
	store, ok := s.opts.MediaStore.(ObjectStore)
	if !ok {
		return nil, &apiError{Status: 503, Code: "media_resumable_unavailable", Message: "Resumable uploads are not available on this server. Send the file in one request."}
	}
	return store, nil
}

// multipartOffer is what a reservation tells a resumable client.
func (s *Server) multipartOffer(size int64) map[string]any {
	if _, ok := s.opts.MediaStore.(ObjectStore); !ok {
		return nil
	}
	return map[string]any{"partSize": s.opts.MediaPartBytes, "partCount": mediaPartCount(size, s.opts.MediaPartBytes)}
}

// ownMedia loads a media row of the caller in the current conversation.
func (s *Server) ownMedia(tx *gorm.DB, a *conversationScope, id string) (CommunicationMedia, error) {
	m, e := s.media(tx, a, id)
	if e != nil {
		return m, e
	}
	if m.UserID != a.UserID {
		return m, denied()
	}
	return m, nil
}

func mediaUploadAudit(tx *gorm.DB, m CommunicationMedia, actor, action string, before, after any) error {
	return connectAudit(tx, m.CompanyID, actor, "media:"+m.ID, action, before, after)
}

// openMediaUpload begins the backend multipart upload for a reservation once.
// Concurrent first parts race on the session primary key; the loser aborts
// its own backend upload and uses the winner's.
func (s *Server) openMediaUpload(ctx context.Context, store ObjectStore, m CommunicationMedia) (CommunicationMediaUpload, error) {
	ctx = withMediaCompany(ctx, m.CompanyID)
	handle, e := store.BeginMultipart(ctx, m.ID)
	if e != nil {
		return CommunicationMediaUpload{}, e
	}
	now := nowString()
	row := CommunicationMediaUpload{MediaID: m.ID, CompanyID: m.CompanyID, ConversationID: m.ConversationID, UserID: m.UserID, Backend: store.Backend(), BackendUploadID: handle, PartSize: s.opts.MediaPartBytes, PartCount: mediaPartCount(m.Size, s.opts.MediaPartBytes), State: "open", CreatedAt: now, UpdatedAt: now}
	created := false
	e = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, m.CompanyID); e != nil {
			return e
		}
		result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
		if result.Error != nil {
			return result.Error
		}
		if created = result.RowsAffected == 1; !created {
			return nil
		}
		return mediaUploadAudit(tx, m, m.UserID, "connect_media_upload_started", nil, map[string]any{"size": m.Size, "sha256": m.SHA256, "partSize": row.PartSize, "partCount": row.PartCount, "backend": row.Backend})
	})
	var winner CommunicationMediaUpload
	if e == nil {
		e = s.db.WithContext(ctx).First(&winner, "media_id=? AND company_id=?", m.ID, m.CompanyID).Error
	}
	if e != nil || winner.BackendUploadID != handle {
		if row.Backend != "file" {
			_ = store.AbortMultipart(ctx, m.ID, handle)
		}
	}
	return winner, e
}

func mediaPartRejected() error {
	return &apiError{Status: 422, Code: "media_part_checksum", Message: "This part does not match its size or SHA-256. Send the part again."}
}

// mediaPartInterrupted is retryable: the client sent less than the part
// (a dropped connection or a cancelled request), so nothing was judged.
func mediaPartInterrupted() error {
	return &apiError{Status: 408, Code: "media_upload_incomplete", Message: "The part was interrupted. Resume the upload."}
}

// partBody counts what the client actually sent and keeps the first read
// error, so an interrupted body is told apart from a checksum mismatch.
type partBody struct {
	source io.Reader
	read   int64
	failed error
}

func (b *partBody) Read(p []byte) (int, error) {
	n, e := b.source.Read(p)
	b.read += int64(n)
	if e != nil && e != io.EOF && b.failed == nil {
		b.failed = e
	}
	return n, e
}

func (s *Server) putMediaPart(w http.ResponseWriter, r *http.Request) error {
	store, e := s.objectStore()
	if e != nil {
		return e
	}
	number, e := strconv.Atoi(r.PathValue("part"))
	if e != nil || number < 1 || number > 10000 {
		return invalid("Choose a part number from 1.")
	}
	declared := r.Header.Get("X-Part-SHA256")
	if !validSHA256Hex(declared) {
		return invalid("Send the part's lowercase hexadecimal SHA-256 in X-Part-SHA256.")
	}
	var m CommunicationMedia
	var session CommunicationMediaUpload
	opened := false
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		var e error
		if m, e = s.ownMedia(tx, a, r.PathValue("mid")); e != nil {
			return e
		}
		if m.State != "reserved" {
			return conflict()
		}
		e = tx.First(&session, "media_id=? AND company_id=?", m.ID, m.CompanyID).Error
		if e == gorm.ErrRecordNotFound {
			return nil
		}
		if e != nil {
			return e
		}
		if session.State != "open" || session.Backend != store.Backend() {
			return conflict()
		}
		opened = true
		return nil
	})
	if e != nil {
		return e
	}
	if !opened {
		if session, e = s.openMediaUpload(r.Context(), store, m); e != nil {
			return e
		}
		if session.State != "open" || session.Backend != store.Backend() {
			return conflict()
		}
	}
	if number > session.PartCount {
		return invalid("This file has " + strconv.Itoa(session.PartCount) + " parts.")
	}
	size := mediaPartLength(m.Size, session.PartSize, number)
	if r.ContentLength >= 0 && r.ContentLength != size {
		s.auditPartRejected(r.Context(), m, number, "size")
		return mediaPartRejected()
	}
	body := &partBody{source: http.MaxBytesReader(w, r.Body, size)}
	etag, e := store.PutPart(withMediaCompany(r.Context(), m.CompanyID), m.ID, session.BackendUploadID, number, size, declared, body)
	if e != nil {
		var tooLarge *http.MaxBytesError
		switch {
		case errors.As(e, &tooLarge) || errors.As(body.failed, &tooLarge):
			s.auditPartRejected(r.Context(), m, number, "size")
			return mediaPartRejected()
		case r.Context().Err() != nil || body.failed != nil || body.read < size || errors.Is(e, io.ErrUnexpectedEOF):
			// Checked before the checksum: a short body also fails the
			// hash, but it is an interruption to resume, not a refusal.
			s.auditPartAborted(r.Context(), m, number, body.read)
			return mediaPartInterrupted()
		case errors.Is(e, ErrPartChecksum):
			s.auditPartRejected(r.Context(), m, number, "checksum")
			return mediaPartRejected()
		}
		return e
	}
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		current, e := s.ownMedia(tx, a, m.ID)
		if e != nil {
			return e
		}
		var live CommunicationMediaUpload
		if e := tx.First(&live, "media_id=? AND company_id=?", m.ID, m.CompanyID).Error; e != nil {
			return conflict()
		}
		if current.State != "reserved" || live.State != "open" || live.BackendUploadID != session.BackendUploadID {
			return conflict()
		}
		part := CommunicationMediaPart{MediaID: m.ID, PartNumber: number, CompanyID: m.CompanyID, Size: size, SHA256: declared, ETag: etag, CreatedAt: nowString()}
		if e := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "media_id"}, {Name: "part_number"}}, DoUpdates: clause.AssignmentColumns([]string{"size", "sha256", "etag", "created_at"})}).Create(&part).Error; e != nil {
			return e
		}
		return tx.Model(&CommunicationMediaUpload{}).Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Update("updated_at", nowString()).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "id": m.ID, "part": number, "size": size, "sha256": declared})
}

// auditPartRejected records a refused part (integrity evidence) outside the
// request transaction; the part's bytes were never kept.
func (s *Server) auditPartRejected(ctx context.Context, m CommunicationMedia, number int, reason string) {
	if e := mediaUploadAudit(s.db.WithContext(context.WithoutCancel(ctx)), m, m.UserID, "connect_media_part_rejected", nil, map[string]any{"part": number, "reason": reason}); e != nil {
		slog.Warn("media part rejection audit failed", "media", m.ID)
	}
}

// auditPartAborted records an interrupted part (nothing was kept).
func (s *Server) auditPartAborted(ctx context.Context, m CommunicationMedia, number int, received int64) {
	if e := mediaUploadAudit(s.db.WithContext(context.WithoutCancel(ctx)), m, m.UserID, "connect_media_part_aborted", nil, map[string]any{"part": number, "received": received}); e != nil {
		slog.Warn("media part interruption audit failed", "media", m.ID)
	}
}

type mediaPartView struct {
	Number int    `json:"number"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// mediaUploadStatus tells a resuming client which parts the server holds.
func (s *Server) mediaUploadStatus(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		m, e := s.ownMedia(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.State == "purged" {
			return missing()
		}
		partSize, partCount := s.opts.MediaPartBytes, mediaPartCount(m.Size, s.opts.MediaPartBytes)
		parts := []mediaPartView{}
		var session CommunicationMediaUpload
		if e := tx.First(&session, "media_id=? AND company_id=?", m.ID, m.CompanyID).Error; e == nil {
			partSize, partCount = session.PartSize, session.PartCount
			var rows []CommunicationMediaPart
			if e := tx.Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Order("part_number").Find(&rows).Error; e != nil {
				return e
			}
			for _, p := range rows {
				parts = append(parts, mediaPartView{p.PartNumber, p.Size, p.SHA256})
			}
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		out = map[string]any{"id": m.ID, "state": m.State, "size": m.Size, "sha256": m.SHA256, "partSize": partSize, "partCount": partCount, "parts": parts}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// verifyStoredMedia re-reads a committed object and checks it against the
// reservation: exact size, exact SHA-256 and an allowed content type.
func verifyStoredMedia(ctx context.Context, store MediaStore, m CommunicationMedia) (string, error) {
	reader, e := store.Open(withMediaCompany(ctx, m.CompanyID), m.ID)
	if e != nil {
		return "", e
	}
	defer reader.Close()
	verifier := &mediaUploadVerifier{source: reader, hash: sha256.New(), expected: m}
	if _, e := io.Copy(io.Discard, verifier); e != nil {
		return "", e
	}
	return verifier.kind, nil
}

func (s *Server) completeMediaUpload(w http.ResponseWriter, r *http.Request) error {
	store, e := s.objectStore()
	if e != nil {
		return e
	}
	if s.opts.MediaScanner == nil {
		return &apiError{Status: 503, Code: "scanner_unconfigured", Message: "Media remains quarantined until scanning is configured."}
	}
	var m CommunicationMedia
	var session CommunicationMediaUpload
	var parts []CompletedPart
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		var e error
		if m, e = s.ownMedia(tx, a, r.PathValue("mid")); e != nil {
			return e
		}
		switch m.State {
		case "clean", "uploaded":
			return nil
		case "reserved":
		default:
			return conflict()
		}
		if e := tx.First(&session, "media_id=? AND company_id=? AND state=?", m.ID, m.CompanyID, "open").Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return mediaPartsMissing()
			}
			return e
		}
		if session.Backend != store.Backend() {
			return conflict()
		}
		var rows []CommunicationMediaPart
		if e := tx.Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Order("part_number").Find(&rows).Error; e != nil {
			return e
		}
		if len(rows) != session.PartCount {
			return mediaPartsMissing()
		}
		for i, p := range rows {
			if p.PartNumber != i+1 || p.Size != mediaPartLength(m.Size, session.PartSize, p.PartNumber) {
				return mediaPartsMissing()
			}
			parts = append(parts, CompletedPart{Number: p.PartNumber, Size: p.Size, SHA256: p.SHA256, ETag: p.ETag})
		}
		// T047.02: quotas hold before any finalize work.
		return mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, 0)
	})
	if e != nil {
		return e
	}
	if m.State == "reserved" {
		owned := withMediaCompany(r.Context(), m.CompanyID)
		if e := store.CompleteMultipart(owned, m.ID, session.BackendUploadID, parts); e != nil {
			// A retry after a crash between assembly and commit finds the
			// object already assembled; anything else is a storage failure.
			if _, statErr := store.Stat(owned, m.ID); statErr != nil {
				slog.Error("media multipart completion failed", "company", m.CompanyID, "media", m.ID)
				return &apiError{Status: 503, Code: "media_store_unavailable", Message: "The file could not be assembled right now. Retry completing the upload."}
			}
		}
		kind, e := verifyStoredMedia(r.Context(), store, m)
		if e != nil {
			var rejected *apiError
			if !errors.As(e, &rejected) {
				return &apiError{Status: 503, Code: "media_store_unavailable", Message: "The assembled file could not be verified right now. Retry completing the upload."}
			}
			// Exact hash or type mismatch: nothing is kept, the session
			// restarts, and the refusal is audited.
			s.resetMediaUpload(context.WithoutCancel(r.Context()), store, m, session, rejected.Code)
			return rejected
		}
		e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
			if !a.canPost() {
				return denied()
			}
			current, e := s.ownMedia(tx, a, m.ID)
			if e != nil {
				return e
			}
			if current.State == "clean" || current.State == "uploaded" {
				return nil
			}
			if current.State != "reserved" || current.SHA256 != m.SHA256 || current.Size != m.Size {
				return conflict()
			}
			current.State, current.MimeType = "uploaded", kind
			if e := tx.Save(&current).Error; e != nil {
				return e
			}
			if e := tx.Model(&CommunicationMediaUpload{}).Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Updates(map[string]any{"state": "completed", "updated_at": nowString()}).Error; e != nil {
				return e
			}
			return mediaUploadAudit(tx, m, a.UserID, "connect_media_upload_completed", map[string]any{"state": "reserved"}, map[string]any{"state": "uploaded", "size": m.Size, "sha256": m.SHA256, "parts": len(parts), "hashVerified": true})
		})
		if e != nil {
			s.purgeRevokedUpload(r.Context(), m, e)
			s.discardIfCancelled(r.Context(), m, session)
			return e
		}
		m.State, m.MimeType = "uploaded", kind
	}
	return s.scanAndCommitMedia(w, r, m)
}

func mediaPartsMissing() error {
	return &apiError{Status: 409, Code: "media_parts_missing", Message: "Some parts of this file have not arrived yet. Resume the upload."}
}

// mediaQuotaHolds checks the user and company quotas with extra additional
// bytes (0 re-checks reserved usage, which already includes this file).
func mediaQuotaHolds(tx *gorm.DB, s *Server, companyID, userID string, extra int64) error {
	var used int64
	if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND user_id=? AND state<>?", companyID, userID, "purged").Select("COALESCE(sum(size),0)").Scan(&used).Error; e != nil {
		return e
	}
	if used+extra > s.opts.MediaUserQuotaBytes {
		return invalid("Your media quota is full.")
	}
	// T044: stored call recordings count against the company quota too.
	companyUsed, e := companyMediaBytes(tx, companyID)
	if e != nil {
		return e
	}
	if companyUsed+extra > s.opts.MediaCompanyQuotaBytes {
		return invalid("Company media quota is full.")
	}
	return nil
}

// resetMediaUpload discards an assembled object that failed verification
// and the upload session, so the next part starts a new session.
func (s *Server) resetMediaUpload(ctx context.Context, store ObjectStore, m CommunicationMedia, session CommunicationMediaUpload, reason string) {
	ctx = withMediaCompany(ctx, m.CompanyID)
	if e := store.Delete(ctx, m.ID); e != nil {
		slog.Warn("rejected media object not deleted; reconcile removes it", "media", m.ID)
	}
	_ = store.AbortMultipart(ctx, m.ID, session.BackendUploadID)
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, m.CompanyID); e != nil {
			return e
		}
		if e := tx.Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Delete(&CommunicationMediaPart{}).Error; e != nil {
			return e
		}
		if e := tx.Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Delete(&CommunicationMediaUpload{}).Error; e != nil {
			return e
		}
		return mediaUploadAudit(tx, m, m.UserID, "connect_media_upload_rejected", map[string]any{"state": "reserved"}, map[string]any{"state": "reserved", "reason": reason, "objectDeleted": true})
	})
	if e != nil {
		slog.Warn("media upload reset failed", "media", m.ID)
	}
}

// purgeRevokedUpload ends an upload whose owner lost access between the
// authorized start of a finalize and its commit (QA-047-02): the file can
// never become clean, so it is purged at once, with its bytes and parts,
// instead of waiting for expiry. Only an access denial (403/404) purges; any
// other failure leaves the upload retryable.
func (s *Server) purgeRevokedUpload(ctx context.Context, m CommunicationMedia, cause error) {
	var api *apiError
	if !errors.As(cause, &api) || (api.Status != 403 && api.Status != 404) {
		return
	}
	ctx = context.WithoutCancel(ctx)
	purged := false
	var session CommunicationMediaUpload
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, m.CompanyID); e != nil {
			return e
		}
		update := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND user_id=? AND message_id=? AND state IN ?", m.CompanyID, m.ID, m.UserID, "", []string{"reserved", "uploaded", "rejected"}).Update("state", "purged")
		if update.Error != nil || update.RowsAffected == 0 {
			return update.Error
		}
		purged = true
		if e := tx.First(&session, "media_id=? AND company_id=?", m.ID, m.CompanyID).Error; e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		if e := discardUploadRows(tx, m); e != nil {
			return e
		}
		return mediaUploadAudit(tx, m, m.UserID, "connect_media_upload_revoked", map[string]any{"state": m.State}, map[string]any{"state": "purged", "reason": api.Code})
	})
	if e != nil || !purged {
		return
	}
	s.discardMediaBytes(ctx, m, session)
}

// discardIfCancelled removes bytes this completion assembled after a cancel
// purged the row and discarded its (then still unassembled) bytes, so a
// cancel racing a completion never leaves a purged row's object behind.
func (s *Server) discardIfCancelled(ctx context.Context, m CommunicationMedia, session CommunicationMediaUpload) {
	var current CommunicationMedia
	if e := s.db.WithContext(context.WithoutCancel(ctx)).Select("id", "company_id", "state").First(&current, "company_id=? AND id=?", m.CompanyID, m.ID).Error; e == nil && current.State == "purged" {
		s.discardMediaBytes(context.WithoutCancel(ctx), m, session)
	}
}

// discardUploadRows aborts an upload session and drops its part records.
func discardUploadRows(tx *gorm.DB, m CommunicationMedia) error {
	if e := tx.Where("media_id=? AND company_id=?", m.ID, m.CompanyID).Delete(&CommunicationMediaPart{}).Error; e != nil {
		return e
	}
	return tx.Model(&CommunicationMediaUpload{}).Where("media_id=? AND company_id=? AND state=?", m.ID, m.CompanyID, "open").Updates(map[string]any{"state": "aborted", "updated_at": nowString()}).Error
}

// discardMediaBytes removes the object and any multipart parts after the
// purge committed. A failure leaves bytes the reconciler removes later.
func (s *Server) discardMediaBytes(ctx context.Context, m CommunicationMedia, session CommunicationMediaUpload) {
	if s.opts.MediaStore == nil {
		return
	}
	id := m.ID
	item, cancel := context.WithTimeout(withMediaCompany(ctx, m.CompanyID), communicationJobItemDeadline)
	defer cancel()
	if store, ok := s.opts.MediaStore.(ObjectStore); ok && session.MediaID != "" && session.Backend == store.Backend() {
		if e := store.AbortMultipart(item, id, session.BackendUploadID); e != nil {
			slog.Warn("media multipart not aborted; reconcile aborts it", "media", id)
		}
	}
	if e := s.opts.MediaStore.Delete(item, id); e != nil && !errors.Is(e, fs.ErrNotExist) {
		slog.Warn("purged media bytes not deleted; reconcile removes them", "media", id)
	}
}

// abortMediaUpload cancels the caller's own unbound upload (T047.03): the row
// is purged (its quota is released), the session aborted and the bytes and
// parts removed. Cancelling twice succeeds.
func (s *Server) abortMediaUpload(w http.ResponseWriter, r *http.Request) error {
	var m CommunicationMedia
	var session CommunicationMediaUpload
	purged := false
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if m, e = s.ownMedia(tx, a, r.PathValue("mid")); e != nil {
			return e
		}
		if m.MessageID != "" {
			return &apiError{Status: 409, Code: "media_bound", Message: "This file is already part of a message. Delete the message instead."}
		}
		if m.State == "purged" {
			return nil
		}
		if e := tx.First(&session, "media_id=? AND company_id=?", m.ID, m.CompanyID).Error; e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		update := tx.Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=?", m.CompanyID, m.ID, m.State).Update("state", "purged")
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return conflict()
		}
		purged = true
		if e := discardUploadRows(tx, m); e != nil {
			return e
		}
		return mediaUploadAudit(tx, m, a.UserID, "connect_media_upload_cancelled", map[string]any{"state": m.State}, map[string]any{"state": "purged"})
	})
	if e != nil {
		return e
	}
	if purged {
		s.discardMediaBytes(r.Context(), m, session)
	}
	return ok(w, m.ID)
}

// abortPurgedUpload is the expiry cleanup's companion: once a row is purged,
// its open session is aborted and its parts dropped.
func (s *Server) abortPurgedUpload(ctx context.Context, row CommunicationMedia) error {
	ctx = withMediaCompany(ctx, row.CompanyID)
	var session CommunicationMediaUpload
	e := s.db.WithContext(ctx).First(&session, "media_id=? AND company_id=?", row.ID, row.CompanyID).Error
	if e == gorm.ErrRecordNotFound {
		return nil
	}
	if e != nil {
		return e
	}
	if e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error { return discardUploadRows(tx, row) }); e != nil {
		return e
	}
	if store, ok := s.opts.MediaStore.(ObjectStore); ok && session.Backend == store.Backend() && session.State == "open" {
		return store.AbortMultipart(ctx, row.ID, session.BackendUploadID)
	}
	return nil
}
