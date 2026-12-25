package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"gorm.io/gorm"
	"io"
	"io/fs"
	"log/slog"
	"sync"
	"time"
)

func (s *Server) RunMediaCleanup(ctx context.Context) (int, error) {
	if s.opts.MediaStore == nil {
		return 0, nil
	}
	now := time.Now().UTC()
	// Rows that are backing off or dead-lettered are excluded before the limit.
	failed, failedArgs := jobFailureFilter(jobMediaCleanup, "communication_media", now)
	// T051: so are files under a retention hold, which keeps the bytes of a
	// shared file past its expiry (it does not reopen access to them).
	// A board export (T048) has no message: it is held as a board export or
	// as a file, by its export row. Other rows without a message (unused
	// uploads) are not content anyone shared and expire as before.
	held, heldArgs := activeHoldSQL("communication_media.company_id", "communication_media.conversation_id", "communication_media.id", "", "files")
	exportHeld, exportArgs := activeHoldSQL("bx.company_id", "bx.conversation_id", "bx.id", "", "board_exports", "files")
	rows := []CommunicationMedia{}
	if e := s.db.WithContext(ctx).Where("state <> ? AND expires_at < ? AND "+failed, append([]any{"purged", now.Format(time.RFC3339Nano)}, failedArgs...)...).
		Where("((message_id<>'' AND NOT "+held+") OR (message_id='' AND NOT EXISTS (SELECT 1 FROM connect_board_exports bx WHERE bx.company_id=communication_media.company_id AND bx.media_id=communication_media.id AND "+exportHeld+")))", append(heldArgs, exportArgs...)...).Order("company_id,conversation_id,id").Limit(100).Find(&rows).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		purged := false
		// One row per transaction with its own deadline; a failing row is
		// recorded and skipped, never aborting the batch (T014.01).
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		e := s.db.WithContext(item).Transaction(func(tx *gorm.DB) error {
			if e := lockCompanyReference(tx, row.CompanyID); e != nil {
				return e
			}
			var c Conversation
			if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
				return e
			}
			var current CommunicationMedia
			if e := tx.First(&current, "id=?", row.ID).Error; e != nil {
				return e
			}
			if current.State == "purged" || current.ExpiresAt >= nowString() {
				return nil
			}
			// T051: a hold, or a longer file retention chosen since.
			if keep, e := s.keepManagedFile(tx, current, now); e != nil || keep {
				return e
			}
			// Commit the purge first so access is denied before bytes go; the
			// store delete runs after commit (T013.04). A failed delete leaves
			// purged bytes that the reconcile pass removes.
			if e := tx.Model(&current).Update("state", "purged").Error; e != nil {
				return e
			}
			purged = true
			return nil
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			if r := s.recordJobFailure(ctx, jobMediaCleanup, row.ID, row.CompanyID, e, now); r != nil {
				failures = append(failures, r)
			}
			continue
		}
		if !purged {
			continue
		}
		count++
		// A failed byte delete leaves purged bytes that RunMediaReconcile removes.
		item, cancel = context.WithTimeout(ctx, communicationJobItemDeadline)
		if e := s.deletePurgedMedia(item, row); e != nil {
			failures = append(failures, e)
		}
		cancel()
	}
	return count, errors.Join(failures...)
}

// Reconciliation bounds: objects/rows examined per pass, unavailable rows
// re-hashed per pass, and the minimum age before row-less bytes are moved.
const (
	mediaReconcileBatch = 100
	mediaRestoreBatch   = 10
	mediaOrphanSafeAge  = 24 * time.Hour
)

// MediaReconcileResult counts one pass. It never carries file names or bytes.
type MediaReconcileResult struct {
	OrphansMovedAside  int `json:"orphansMovedAside"`
	PurgedBytesRemoved int `json:"purgedBytesRemoved"`
	QuarantineRemoved  int `json:"quarantineRemoved"`
	MarkedUnavailable  int `json:"markedUnavailable"`
	Restored           int `json:"restored"`
	StatErrors         int `json:"statErrors"`
	// T047.04: upload sessions without a live reservation, and backend
	// multipart uploads no open session owns.
	UploadsAborted    int `json:"uploadsAborted"`
	MultipartsAborted int `json:"multipartsAborted"`
	ItemErrors        int `json:"itemErrors"`
}

// mediaReconcileCursor lets successive bounded passes walk the whole store.
type mediaReconcileCursor struct {
	sync.Mutex
	key, clean, unavailable, uploads string
}

// RunMediaReconcile repairs drift between communication_media rows and stored
// bytes, which no cross-store transaction protects (R03):
//   - abandoned quarantine files older than the safe age are removed;
//   - committed bytes without any row, older than the safe age, are moved
//     aside (never deleted) so an out-of-order restore cannot lose them;
//   - bytes of purged rows are deleted;
//   - clean rows whose bytes are missing or the wrong size become
//     "unavailable" so clients show a clear state;
//   - unavailable rows whose bytes reappear and verify against the recorded
//     SHA-256 return to "clean".
//
// Every step is idempotent, bounded per pass and keyed by globally unique IDs;
// row updates also match company_id.
func (s *Server) RunMediaReconcile(ctx context.Context, now time.Time) (MediaReconcileResult, error) {
	var result MediaReconcileResult
	inventory, ok := s.opts.MediaStore.(MediaInventory)
	if !ok {
		return result, nil
	}
	s.mediaCursor.Lock()
	defer s.mediaCursor.Unlock()
	cutoff := now.Add(-mediaOrphanSafeAge)
	removed, e := inventory.RemoveStaleQuarantine(ctx, cutoff, mediaReconcileBatch)
	result.QuarantineRemoved = removed
	if e == nil {
		e = s.reconcileMediaObjects(ctx, inventory, cutoff, &result)
	}
	if e == nil {
		e = s.markMissingMedia(ctx, inventory, &result)
	}
	if e == nil {
		e = s.restoreUnavailableMedia(ctx, inventory, &result)
	}
	if e == nil {
		e = s.reconcileMediaUploads(ctx, now, &result)
	}
	if result != (MediaReconcileResult{}) {
		slog.Info("communication media reconciled", "orphansMovedAside", result.OrphansMovedAside, "purgedBytesRemoved", result.PurgedBytesRemoved, "quarantineRemoved", result.QuarantineRemoved, "markedUnavailable", result.MarkedUnavailable, "restored", result.Restored, "statErrors", result.StatErrors, "uploadsAborted", result.UploadsAborted, "multipartsAborted", result.MultipartsAborted, "itemErrors", result.ItemErrors)
	}
	return result, e
}

func nextMediaCursor(ids []string, limit int) string {
	if len(ids) < limit {
		return ""
	}
	return ids[len(ids)-1]
}

func (s *Server) reconcileMediaObjects(ctx context.Context, inventory MediaInventory, cutoff time.Time, result *MediaReconcileResult) error {
	if store, ok := s.opts.MediaStore.(*FileMediaStore); ok && store.sameRoot(s.opts.FinanceIntakeStore) {
		slog.Warn("communication media orphan scan skipped: MEDIA_ROOT is shared with FINANCE_INTAKE_ROOT")
		return nil
	}
	keys, e := inventory.Keys(ctx, s.mediaCursor.key, mediaReconcileBatch)
	if e != nil {
		return e
	}
	s.mediaCursor.key = nextMediaCursor(keys, mediaReconcileBatch)
	if len(keys) == 0 {
		return nil
	}
	var rows []CommunicationMedia
	if e := s.db.WithContext(ctx).Select("id", "state").Where("id IN ?", keys).Find(&rows).Error; e != nil {
		return e
	}
	states := make(map[string]string, len(rows))
	for _, row := range rows {
		states[row.ID] = row.State
	}
	// T044: stored call recordings share the media store under their own
	// artifact keys. A recording that is stored or being stored keeps its
	// bytes; the bytes of a failed, expired or deleted one are removed like
	// purged media.
	var recordings []ConnectCallRecording
	if e := s.db.WithContext(ctx).Select("artifact_key", "state").Where("artifact_key IN ?", keys).Find(&recordings).Error; e != nil {
		return e
	}
	for _, rec := range recordings {
		if in(rec.State, recordingProcessing, recordingReady) {
			states[rec.ArtifactKey] = "recording"
		} else if _, known := states[rec.ArtifactKey]; !known {
			states[rec.ArtifactKey] = "purged"
		}
	}
	for _, key := range keys {
		state, known := states[key]
		switch {
		case !known:
			// Rows are always written before bytes, so row-less bytes come from
			// a crash or a restore skew. Keep them aside for operator review.
			info, e := inventory.Stat(ctx, key)
			if errors.Is(e, fs.ErrNotExist) {
				continue
			}
			if e != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				result.StatErrors++
				continue
			}
			if !info.ModTime.Before(cutoff) {
				continue
			}
			if e := inventory.MoveAside(ctx, key); e != nil && !errors.Is(e, fs.ErrNotExist) {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				// One failing object is skipped; the pass continues (T014).
				result.ItemErrors++
				slog.Warn("communication media reconcile item failed", "media", key, "step", "move_aside")
				continue
			}
			result.OrphansMovedAside++
		case state == "purged":
			if e := s.opts.MediaStore.Delete(ctx, key); e != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				result.ItemErrors++
				slog.Warn("communication media reconcile item failed", "media", key, "step", "delete_purged")
				continue
			}
			result.PurgedBytesRemoved++
		}
	}
	return nil
}

func (s *Server) markMissingMedia(ctx context.Context, inventory MediaInventory, result *MediaReconcileResult) error {
	var rows []CommunicationMedia
	if e := s.db.WithContext(ctx).Select("id", "company_id", "size").Where("state=? AND id>?", "clean", s.mediaCursor.clean).Order("id").Limit(mediaReconcileBatch).Find(&rows).Error; e != nil {
		return e
	}
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row.ID
	}
	s.mediaCursor.clean = nextMediaCursor(ids, mediaReconcileBatch)
	if len(rows) == 0 {
		return nil
	}
	// An empty store while clean rows exist means an unmounted or not yet
	// restored volume, not lost files: never mass-mark in that case.
	if any, e := inventory.Keys(ctx, "", 1); e != nil {
		return e
	} else if len(any) == 0 {
		slog.Error("communication media store is empty while clean media exists; check MEDIA_ROOT before reconciling")
		return nil
	}
	for _, row := range rows {
		info, e := inventory.Stat(withMediaCompany(ctx, row.CompanyID), row.ID)
		if e == nil && info.Size == row.Size {
			continue
		}
		if e != nil && !errors.Is(e, fs.ErrNotExist) {
			// One unreadable object (e.g. not a regular file) must not stop
			// the pass; it is counted and left for operator review.
			if ctx.Err() != nil {
				return ctx.Err()
			}
			result.StatErrors++
			continue
		}
		update := s.db.WithContext(ctx).Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=?", row.CompanyID, row.ID, "clean").Update("state", "unavailable")
		if update.Error != nil {
			return update.Error
		}
		result.MarkedUnavailable += int(update.RowsAffected)
	}
	return nil
}

func (s *Server) restoreUnavailableMedia(ctx context.Context, inventory MediaInventory, result *MediaReconcileResult) error {
	var rows []CommunicationMedia
	if e := s.db.WithContext(ctx).Select("id", "company_id", "size", "sha256").Where("state=? AND id>?", "unavailable", s.mediaCursor.unavailable).Order("id").Limit(mediaRestoreBatch).Find(&rows).Error; e != nil {
		return e
	}
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row.ID
	}
	s.mediaCursor.unavailable = nextMediaCursor(ids, mediaRestoreBatch)
	for _, row := range rows {
		owned := withMediaCompany(ctx, row.CompanyID)
		if info, e := inventory.Stat(owned, row.ID); e != nil || info.Size != row.Size {
			continue
		}
		if digest, e := storedMediaDigest(owned, s.opts.MediaStore, row.ID, row.Size); e != nil || digest != row.SHA256 {
			continue
		}
		update := s.db.WithContext(ctx).Model(&CommunicationMedia{}).Where("company_id=? AND id=? AND state=?", row.CompanyID, row.ID, "unavailable").Update("state", "clean")
		if update.Error != nil {
			return update.Error
		}
		result.Restored += int(update.RowsAffected)
	}
	return nil
}

// errStoredMediaSize: the stored object was read fully and its length differs.
var errStoredMediaSize = errors.New("stored media size differs")

// storedMediaDigest streams at most size+1 bytes through SHA-256. A stored
// object longer or shorter than size yields a digest that cannot match.
func storedMediaDigest(ctx context.Context, store MediaStore, key string, size int64) (string, error) {
	reader, e := store.Open(ctx, key)
	if e != nil {
		return "", e
	}
	defer reader.Close()
	hash := sha256.New()
	n, e := io.Copy(hash, io.LimitReader(reader, size+1))
	if e != nil {
		return "", e
	}
	if n != size {
		return "", errStoredMediaSize
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}
