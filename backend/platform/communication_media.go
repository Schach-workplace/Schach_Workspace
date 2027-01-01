package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"gorm.io/gorm"
	"hash"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// communicationMediaSQLCeiling mirrors the PostgreSQL CHECK on
// communication_media.size (migration 8). Configured limits may be lower, never higher.
const communicationMediaSQLCeiling int64 = 25 << 20

// clampMediaLimit keeps the effective limit at or below the SQL ceiling. Older
// releases accepted up to 100 MiB, so an existing larger setting is lowered
// with a warning instead of failing startup after an upgrade.
func clampMediaLimit(configured int64) int64 {
	if configured <= communicationMediaSQLCeiling {
		return configured
	}
	slog.Warn("communication media limit lowered to the database ceiling", "setting", "COMMUNICATION_MEDIA_LIMIT_BYTES", "configured", configured, "effective", communicationMediaSQLCeiling)
	return communicationMediaSQLCeiling
}

// mediaLimitLabel renders a byte limit the way clients describe it.
func mediaLimitLabel(limit int64) string {
	if limit%(1<<20) == 0 {
		return strconv.FormatInt(limit>>20, 10) + " MiB"
	}
	return strconv.FormatInt(limit, 10) + " bytes"
}

var communicationImageTypes = []string{"image/jpeg", "image/png", "image/webp"}

type MessageImage struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
}

type MessageRecording struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
	Kind     string `json:"kind"`
	Size     int64  `json:"size"`
	// DurationMs is the length the sender's device measured; absent when it
	// is not known.
	DurationMs int64 `json:"durationMs,omitempty"`
}

type CommunicationMedia struct {
	ClientUploadID  string `json:"-"`
	RequestHash     string `json:"-"`
	ID              string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID       string `json:"-" gorm:"index"`
	ConversationID  string `json:"conversationId" gorm:"index"`
	UserID          string `json:"userId"`
	MessageID       string `json:"messageId"`
	HistorySequence int64  `json:"-"`
	FileName        string `json:"fileName"`
	Size            int64  `json:"size"`
	SHA256          string `json:"sha256"`
	MimeType        string `json:"mimeType"`
	State           string `json:"state"`
	CreatedAt       string `json:"createdAt"`
	ExpiresAt       string `json:"expiresAt"`
	DurationMs      int64  `json:"-" gorm:"not null;default:0"`
	// DeletedBy is the person who deleted the file to free storage. The chat
	// then says so; a file that went for another reason leaves it empty.
	DeletedBy string `json:"-" gorm:"size:80;not null;default:''"`
}

func mediaType(name string, bytes []byte) (string, error) {
	if kind, e := uploadType(name, bytes); e == nil {
		return kind, nil
	}
	ext := strings.ToLower(filepath.Ext(name))
	kind := http.DetectContentType(bytes)
	switch {
	case ext == ".webm" && kind == "video/webm":
		return kind, nil
	case ext == ".mp4" && kind == "video/mp4":
		return kind, nil
	case ext == ".m4a" && kind == "video/mp4":
		return "audio/mp4", nil
	case ext == ".wav" && kind == "audio/wave":
		return "audio/wav", nil
	case ext == ".ogg" && kind == "application/ogg":
		return "audio/ogg", nil
	case ext == ".mp3" && (kind == "audio/mpeg" || kind == "audio/mp3"):
		return "audio/mpeg", nil
	}
	return "", invalid("Media type must match a supported image, document, WebM/MP4 video or WAV/OGG/MP3 recording.")
}

// Recognize recordings stored with the older content-sniffed MIME types.
func (m CommunicationMedia) recordingType() (kind string, contentType string) {
	switch m.MimeType {
	case "audio/mp4", "audio/wav", "audio/ogg", "audio/webm", "audio/mpeg":
		return "audio", m.MimeType
	case "audio/wave":
		return "audio", "audio/wav"
	case "audio/mp3":
		return "audio", "audio/mpeg"
	case "application/ogg":
		return "audio", "audio/ogg"
	case "video/mp4":
		if strings.EqualFold(filepath.Ext(m.FileName), ".m4a") || strings.EqualFold(m.FileName, "Voice note.mp4") {
			return "audio", "audio/mp4"
		}
		return "video", m.MimeType
	case "video/webm":
		if strings.EqualFold(m.FileName, "Voice note.webm") {
			return "audio", "audio/webm"
		}
		return "video", m.MimeType
	}
	return "", ""
}
func (s *Server) media(tx *gorm.DB, a *conversationScope, id string) (CommunicationMedia, error) {
	return eligibleCommunicationMedia(tx, a, id)
}

func eligibleCommunicationMedia(tx *gorm.DB, a *conversationScope, id string) (CommunicationMedia, error) {
	var m CommunicationMedia
	e := tx.First(&m, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, id).Error
	if e == gorm.ErrRecordNotFound {
		return m, missing()
	}
	if e != nil {
		return m, e
	}
	expiry, e := time.Parse(time.RFC3339Nano, m.ExpiresAt)
	if e != nil || !time.Now().Before(expiry) {
		return m, missing()
	}
	if m.MessageID != "" {
		parent, e := scopedMessage(tx, a, m.MessageID)
		if e != nil || parent.Removed {
			return m, missing()
		}
	} else if m.UserID != a.UserID || boardExportMedia(tx, m) {
		// T048.03: a board export is never an upload of its creator; it is
		// read only through its board's authorization.
		return m, missing()
	}
	return m, nil
}

// evidenceRead is the outcome of reading one evidence file before the
// conversion transaction: its bytes, or the classified failure.
type evidenceRead struct {
	data []byte
	err  error
}

func mediaStoreUnavailable() error {
	return &apiError{503, "media_store_unavailable", "Selected evidence could not be read right now. Retry the conversion.", nil}
}

func mediaChanged() error {
	return &apiError{409, "media_changed", "A selected evidence file no longer matches its upload. Ask the sender to share it again.", nil}
}

// prefetchEvidenceMedia reads selected evidence bytes before a conversion
// transaction opens, so storage IO never runs inside it (T013.04). Bytes are
// read only for files the actor can currently see in a read snapshot; the
// conversion transaction re-authorizes and binds a copy only if it still
// matches the row's recorded size and SHA-256 (evidenceBytes). A missing
// object is reported as gone (410); any other store failure is logged with
// ids only and stays retryable (503).
func (s *Server) prefetchEvidenceMedia(r *http.Request, ids []string) map[string]evidenceRead {
	out := map[string]evidenceRead{}
	if len(ids) == 0 || len(ids) > 10 || s.opts.MediaStore == nil {
		return out
	}
	visible := []CommunicationMedia{}
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		for _, id := range ids {
			// Refusals are reported precisely by the conversion transaction.
			if m, e := eligibleCommunicationMedia(tx, a, id); e == nil && m.State == "clean" && m.Size <= maxUpload {
				visible = append(visible, m)
			}
		}
		return nil
	}); e != nil {
		return out
	}
	for _, m := range visible {
		reader, e := s.opts.MediaStore.Open(withMediaCompany(r.Context(), m.CompanyID), m.ID)
		if e == nil {
			var data []byte
			data, e = io.ReadAll(io.LimitReader(reader, maxUpload+1))
			_ = reader.Close()
			if e == nil {
				out[m.ID] = evidenceRead{data: data}
				continue
			}
		}
		if errors.Is(e, fs.ErrNotExist) {
			out[m.ID] = evidenceRead{err: mediaUnavailable()}
			continue
		}
		slog.Error("conversion evidence read failed", "company", m.CompanyID, "conversation", m.ConversationID, "media", m.ID)
		out[m.ID] = evidenceRead{err: mediaStoreUnavailable()}
	}
	return out
}

// evidenceBytes returns the prefetched copy of an authorized media row.
func evidenceBytes(prefetched map[string]evidenceRead, media CommunicationMedia) ([]byte, error) {
	read, ok := prefetched[media.ID]
	if !ok {
		// Visible to the transaction but not to the earlier snapshot (a
		// concurrent change): nothing was read, so the request is retryable.
		return nil, mediaStoreUnavailable()
	}
	if read.err != nil {
		return nil, read.err
	}
	sum := sha256.Sum256(read.data)
	if int64(len(read.data)) != media.Size || hex.EncodeToString(sum[:]) != media.SHA256 {
		return nil, mediaChanged()
	}
	return read.data, nil
}
func (s *Server) reserveMedia(w http.ResponseWriter, r *http.Request) error {
	if s.opts.MediaStore == nil {
		return &apiError{503, "media_unconfigured", "Media storage is not configured.", nil}
	}
	var input struct {
		ClientUploadID string `json:"clientUploadId"`
		FileName       string `json:"fileName"`
		Size           int64  `json:"size"`
		SHA256         string `json:"sha256"`
		// Optional: the length of a voice note or video. omitempty keeps the
		// retry hash of an older client as it was.
		DurationMs int64 `json:"durationMs,omitempty"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.DurationMs < 0 || input.DurationMs > maxMediaDurationMs {
		return invalid("A recording lasts at most 24 hours.")
	}
	hash, e := hex.DecodeString(input.SHA256)
	if input.Size < 1 || input.Size > s.opts.MediaLimitBytes {
		return invalid("Choose a file from 1 byte up to " + mediaLimitLabel(s.opts.MediaLimitBytes) + ".")
	}
	if e != nil || len(hash) != 32 || safeFileName(input.FileName) == "" {
		return invalid("Choose a safe filename and SHA-256 hash.")
	}
	id := newID("med")
	e = s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		if len(input.ClientUploadID) > 100 {
			return invalid("Upload retry key allows up to 100 characters.")
		}
		if input.ClientUploadID != "" {
			var old CommunicationMedia
			e := tx.First(&old, "company_id=? AND user_id=? AND client_upload_id=?", a.CompanyID, a.UserID, input.ClientUploadID).Error
			if e == nil {
				if old.RequestHash != payloadHash(input) || old.ConversationID != a.Conversation.ID {
					return conflict()
				}
				if old.State == "purged" {
					return missing()
				}
				id = old.ID
				return nil
			}
			if e != gorm.ErrRecordNotFound {
				return e
			}
		}
		if tx.Dialector.Name() == "postgres" {
			if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", a.CompanyID+":media-quota").Error; e != nil {
				return e
			}
		}
		if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, input.Size); e != nil {
			return e
		}
		return tx.Create(&CommunicationMedia{ID: id, ClientUploadID: input.ClientUploadID, RequestHash: payloadHash(input), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, UserID: a.UserID, HistorySequence: a.Conversation.NextSequence + 1, FileName: safeFileName(input.FileName), Size: input.Size, SHA256: strings.ToLower(input.SHA256), DurationMs: input.DurationMs, State: "reserved", CreatedAt: nowString(), ExpiresAt: time.Now().UTC().Add(time.Duration(s.opts.UnusedUploadHours) * time.Hour).Format(time.RFC3339Nano)}).Error
	})
	if e != nil {
		return e
	}
	// T047: a resumable client learns the part layout from the reservation;
	// older clients ignore the extra field and upload in one request.
	out := map[string]any{"ok": true, "id": id}
	if offer := s.multipartOffer(input.Size); offer != nil {
		out["multipart"] = offer
	}
	return respond(w, 200, out)
}

// mediaUploadVerifier passes the request body through to storage while
// counting, hashing and keeping the leading bytes needed for type sniffing.
// At end of input it reports a mismatch instead of io.EOF, so the store
// discards its quarantine file and never commits unverified bytes.
type mediaUploadVerifier struct {
	source    io.Reader
	hash      hash.Hash
	sniff     []byte
	office    []byte // the whole file, only for Excel and Word (officeType)
	read      int64
	expected  CommunicationMedia
	kind      string
	sourceErr error
}

func mediaMismatch() error { return invalid("File size/hash differs from its reservation.") }

func (v *mediaUploadVerifier) Read(p []byte) (int, error) {
	n, err := v.source.Read(p)
	if n > 0 {
		v.read += int64(n)
		if v.read > v.expected.Size {
			return 0, mediaMismatch()
		}
		v.hash.Write(p[:n])
		if room := 512 - len(v.sniff); room > 0 {
			v.sniff = append(v.sniff, p[:min(n, room)]...)
		}
		if isOfficeFile(v.expected.FileName) {
			v.office = append(v.office, p[:n]...)
		}
	}
	if err == nil {
		return n, nil
	}
	if err != io.EOF {
		v.sourceErr = err
		return n, err
	}
	if v.read != v.expected.Size || hex.EncodeToString(v.hash.Sum(nil)) != v.expected.SHA256 {
		return n, mediaMismatch()
	}
	var kind string
	var e error
	if isOfficeFile(v.expected.FileName) {
		kind, e = officeType(v.expected.FileName, v.office)
		v.office = nil
	} else {
		kind, e = mediaType(v.expected.FileName, v.sniff)
	}
	if e != nil {
		return n, e
	}
	v.kind = kind
	return n, io.EOF
}

func mediaUnavailable() error {
	return &apiError{410, "media_unavailable", "This file is no longer available on the server. Ask the sender to share it again.", nil}
}

func (s *Server) uploadMedia(w http.ResponseWriter, r *http.Request) error {
	if s.opts.MediaStore == nil {
		return &apiError{503, "media_unconfigured", "Media storage is not configured.", nil}
	}
	// Check access and the reservation first, without holding the transaction
	// while the body arrives. Bytes then stream straight into a quarantine file
	// that the store only commits after size, SHA-256 and type verify.
	var reserved CommunicationMedia
	e := s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		m, e := s.media(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.UserID != a.UserID {
			return denied()
		}
		if m.State != "reserved" && m.State != "uploaded" {
			return conflict()
		}
		if m.ExpiresAt < nowString() {
			return missing()
		}
		reserved = m
		return nil
	})
	if e != nil {
		return e
	}
	verifier := &mediaUploadVerifier{source: http.MaxBytesReader(w, r.Body, s.opts.MediaLimitBytes), hash: sha256.New(), expected: reserved}
	if e = s.opts.MediaStore.Put(withMediaCompany(r.Context(), reserved.CompanyID), reserved.ID, verifier); e != nil {
		var tooLarge *http.MaxBytesError
		var rejected *apiError
		switch {
		case errors.As(e, &tooLarge):
			return &apiError{413, "media_size", "Media exceeds the " + mediaLimitLabel(s.opts.MediaLimitBytes) + " upload limit.", nil}
		case errors.As(e, &rejected):
			return rejected
		case verifier.sourceErr != nil:
			return &apiError{400, "media_upload_incomplete", "The upload was interrupted. Send the file again.", nil}
		}
		return e
	}
	e = s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		m, e := s.media(tx, a, reserved.ID)
		if e != nil {
			return e
		}
		if m.UserID != a.UserID {
			return denied()
		}
		// The stored bytes match the immutable reservation hash, so a concurrent
		// retry or finalize cannot have observed different content.
		if m.SHA256 != reserved.SHA256 || m.Size != reserved.Size {
			return conflict()
		}
		if m.State == "clean" {
			return nil
		}
		if m.State != "reserved" && m.State != "uploaded" {
			return conflict()
		}
		m.State = "uploaded"
		m.MimeType = verifier.kind
		return tx.Save(&m).Error
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("mid"))
}
func (s *Server) finalizeMedia(w http.ResponseWriter, r *http.Request) error {
	if s.opts.MediaStore == nil || s.opts.MediaScanner == nil {
		return &apiError{503, "scanner_unconfigured", "Media remains quarantined until scanning is configured.", nil}
	}
	// Scanning occurs without holding authorization locks. Its result is committed
	// only after session, company and conversation access are checked again.
	var candidate CommunicationMedia
	e := s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		m, e := s.media(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.UserID != a.UserID || !a.canPost() {
			return denied()
		}
		if m.State == "clean" {
			candidate = m
			return nil
		}
		if m.State != "uploaded" {
			return conflict()
		}
		candidate = m
		return nil
	})
	if e != nil {
		return e
	}
	return s.scanAndCommitMedia(w, r, candidate)
}

// scanAndCommitMedia scans an uploaded file outside any transaction and
// commits the verdict only after access, ownership, the recorded hash and
// the quotas are checked again (T012, T047.02). Only a clean verdict makes
// the file attachable; a denial at commit purges the upload (QA-047-02).
func (s *Server) scanAndCommitMedia(w http.ResponseWriter, r *http.Request, candidate CommunicationMedia) error {
	if candidate.State == "clean" {
		return ok(w, candidate.ID)
	}
	reader, e := s.opts.MediaStore.Open(withMediaCompany(r.Context(), candidate.CompanyID), candidate.ID)
	if errors.Is(e, fs.ErrNotExist) {
		return &apiError{409, "media_upload_missing", "The uploaded file is no longer on the server. Send the file again.", nil}
	}
	if e != nil {
		return e
	}
	scanErr := s.opts.MediaScanner.Scan(r.Context(), reader)
	_ = reader.Close()
	// Only a positive verdict is permanent. A scanner outage fails closed (the
	// media never becomes clean) but leaves the state at "uploaded" so the same
	// finalize request can be retried without re-uploading.
	if scanErr != nil && !errors.Is(scanErr, ErrMediaScanRejected) {
		slog.Warn("media scanner unavailable; finalize left retryable", "company", candidate.CompanyID, "conversation", candidate.ConversationID, "media", candidate.ID)
		return &apiError{503, "media_scanner_unavailable", "The file scanner is temporarily unavailable. The file stays quarantined; try again in a moment.", nil}
	}
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		m, e := s.media(tx, a, candidate.ID)
		if e != nil {
			return e
		}
		if m.UserID != a.UserID {
			return denied()
		}
		if m.State == "clean" {
			return nil
		}
		if m.State != "uploaded" || m.SHA256 != candidate.SHA256 {
			return conflict()
		}
		verdict := "clean"
		if scanErr != nil {
			verdict = "rejected"
		} else if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, 0); e != nil {
			// T047.02: a quota lowered since the reservation stops the
			// file from becoming attachable; it stays quarantined.
			return e
		}
		m.State = verdict
		if e := tx.Save(&m).Error; e != nil {
			return e
		}
		return mediaUploadAudit(tx, m, a.UserID, "connect_media_scanned", map[string]any{"state": "uploaded"}, map[string]any{"state": verdict, "sha256": m.SHA256, "size": m.Size})
	})
	if e != nil {
		s.purgeRevokedUpload(r.Context(), candidate, e)
		return e
	}
	if scanErr != nil {
		return invalid("Media scanning rejected the file. The file remains inaccessible.")
	}
	return ok(w, candidate.ID)
}
func (s *Server) downloadMedia(w http.ResponseWriter, r *http.Request) error {
	return s.serveCommunicationMedia(w, r, false)
}

func (s *Server) previewCommunicationMedia(w http.ResponseWriter, r *http.Request) error {
	return s.serveCommunicationMedia(w, r, true)
}

func (s *Server) serveCommunicationMedia(w http.ResponseWriter, r *http.Request, preview bool) error {
	if s.opts.MediaStore == nil {
		return missing()
	}
	// Authorize in a read snapshot, then move bytes after it ends: storage IO
	// and the client socket never hold a database transaction (T013.04).
	var m CommunicationMedia
	contentType := ""
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		m, e = s.media(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.State == "unavailable" {
			return mediaUnavailable()
		}
		if m.State != "clean" {
			return missing()
		}
		contentType = m.MimeType
		if preview {
			_, playbackType := m.recordingType()
			if m.MessageID == "" || (playbackType == "" && !in(m.MimeType, communicationImageTypes...)) {
				return missing()
			}
			if playbackType != "" {
				contentType = playbackType
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	// T018.03: bytes keep moving only while the reader may still see the file.
	fence := s.fenceMediaStream(w, r, m.ID)
	defer fence.stop()
	return s.streamCommunicationMedia(fence, r, m, contentType, preview)
}

// streamCommunicationMedia writes an authorized media object through its
// fence (T048.03 board exports share it with attachments).
func (s *Server) streamCommunicationMedia(fence *mediaStreamFence, r *http.Request, m CommunicationMedia, contentType string, preview bool) error {
	var w http.ResponseWriter = fence
	disposition := "attachment"
	if preview {
		disposition = "inline"
	}
	reader, e := s.opts.MediaStore.Open(withMediaCompany(r.Context(), m.CompanyID), m.ID)
	if errors.Is(e, fs.ErrNotExist) {
		return mediaUnavailable()
	}
	if e != nil {
		return missing()
	}
	defer reader.Close()
	// Refuse to start a response that cannot deliver the recorded size.
	if stat, ok := reader.(interface{ Stat() (fs.FileInfo, error) }); ok {
		if info, e := stat.Stat(); e != nil || info.Size() != m.Size {
			return mediaUnavailable()
		}
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": m.FileName}))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if preview {
		seeker, ok := reader.(io.ReaderAt)
		if !ok {
			content, err := io.ReadAll(io.LimitReader(reader, m.Size))
			if err != nil || int64(len(content)) != m.Size {
				return missing()
			}
			seeker = bytes.NewReader(content)
		}
		http.ServeContent(w, r, m.FileName, time.Time{}, io.NewSectionReader(seeker, 0, m.Size))
		fence.report()
		return nil
	}
	w.Header().Set("Content-Length", strconv.FormatInt(m.Size, 10))
	_, e = io.Copy(w, io.LimitReader(reader, m.Size))
	if fence.revoked.Load() {
		// The response ends short of its Content-Length, so the client sees
		// an incomplete transfer, never a complete file.
		fence.report()
		return nil
	}
	return e
}

// mediaStreamFence re-authorizes an in-flight media response (T018.03).
// Every recheck interval it runs the same read checks as the request
// (session, company membership, room membership and history window, media
// state). After a denial no further chunk is written, and a write blocked
// on a slow client is cut off by an immediate write deadline. Bytes the
// client already received cannot be recalled (02_ARCHITECTURE).
type mediaStreamFence struct {
	http.ResponseWriter
	revoked atomic.Bool
	cancel  context.CancelFunc
	media   string
}

const mediaStreamChunk = 32 << 10

// mediaStreamFailureLimit is how many consecutive rechecks may fail with a
// database error before the stream is cut.
const mediaStreamFailureLimit = 3

func (s *Server) fenceMediaStream(w http.ResponseWriter, r *http.Request, media string) *mediaStreamFence {
	return s.fenceMediaStreamWith(w, r, media, func(tx *gorm.DB, a *conversationScope) error {
		m, e := s.media(tx, a, media)
		if e == nil && m.State != "clean" {
			e = missing()
		}
		return e
	})
}

// fenceMediaStreamWith re-runs check (the request's own read authorization)
// on every recheck interval while the stream lasts.
func (s *Server) fenceMediaStreamWith(w http.ResponseWriter, r *http.Request, media string, check func(*gorm.DB, *conversationScope) error) *mediaStreamFence {
	return s.fenceStreamChecked(w, r, media, func(recheck *http.Request) error { return s.withCommunicationRead(recheck, check) })
}

// fenceStreamChecked is the stream fence with a complete access check of its
// own (T044: a recording's company admins are not checked through the room);
// check returns an access error once the reader may no longer see it.
func (s *Server) fenceStreamChecked(w http.ResponseWriter, r *http.Request, media string, check func(*http.Request) error) *mediaStreamFence {
	every := s.opts.MediaStreamRecheck
	if every <= 0 {
		every = time.Second
	}
	ctx, cancel := context.WithCancel(r.Context())
	f := &mediaStreamFence{ResponseWriter: w, cancel: cancel, media: media}
	recheck := r.WithContext(ctx)
	go func() {
		ticker := time.NewTicker(every)
		defer ticker.Stop()
		failures := 0
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			e := check(recheck)
			if ctx.Err() != nil {
				return
			}
			var api *apiError
			if e == nil {
				failures = 0
				continue
			}
			// Temporary database errors, including the 503 returned by
			// session verification, get the same bounded retry allowance.
			// Confirmed authorization denials end the stream immediately.
			if !errors.As(e, &api) || api.Status == http.StatusServiceUnavailable && api.Code == "session_unavailable" {
				if failures++; failures < mediaStreamFailureLimit {
					continue
				}
			}
			f.revoked.Store(true)
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now())
			return
		}
	}()
	return f
}

func (f *mediaStreamFence) Write(p []byte) (int, error) {
	written := 0
	for len(p) > 0 {
		if f.revoked.Load() {
			return written, errMediaStreamRevoked
		}
		chunk := p
		if len(chunk) > mediaStreamChunk {
			chunk = chunk[:mediaStreamChunk]
		}
		n, e := f.ResponseWriter.Write(chunk)
		written += n
		if e != nil {
			return written, e
		}
		p = p[n:]
	}
	return written, nil
}

func (f *mediaStreamFence) Unwrap() http.ResponseWriter { return f.ResponseWriter }

func (f *mediaStreamFence) stop() { f.cancel() }

func (f *mediaStreamFence) report() {
	if f.revoked.Load() {
		slog.Info("media stream stopped after access was revoked", "media", f.media)
	}
}

var errMediaStreamRevoked = errors.New("media access revoked during transfer")

func (s *Server) mediaRoutes() {
	s.route("POST /api/companies/{cid}/conversations/{id}/media", s.reserveMedia)
	s.route("POST /api/companies/{cid}/conversations/{id}/media/{mid}/upload", s.uploadMedia)
	s.route("POST /api/companies/{cid}/conversations/{id}/media/{mid}/finalize", s.finalizeMedia)
	s.route("GET /api/companies/{cid}/conversations/{id}/media/{mid}/download", s.downloadMedia)
	s.route("GET /api/companies/{cid}/conversations/{id}/media/{mid}/preview", s.previewCommunicationMedia)
	// T047: resumable multipart upload (status, parts, complete, cancel).
	s.route("GET /api/companies/{cid}/conversations/{id}/media/{mid}/parts", s.mediaUploadStatus)
	s.route("PUT /api/companies/{cid}/conversations/{id}/media/{mid}/parts/{part}", s.putMediaPart)
	s.route("POST /api/companies/{cid}/conversations/{id}/media/{mid}/complete", s.completeMediaUpload)
	s.route("POST /api/companies/{cid}/conversations/{id}/media/{mid}/abort", s.abortMediaUpload)
}
