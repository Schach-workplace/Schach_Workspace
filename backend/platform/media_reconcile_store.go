package platform

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"time"

	"gorm.io/gorm"
)

// T047.04: object and database restore/reconcile.
//
// Rows and bytes live in two stores with no shared transaction (R03), and a
// restore may bring them back from different moments. Two entry points share
// the same per-item rules:
//   - RunMediaReconcile (media_jobs.go), the bounded background pass, now
//     also aborts upload sessions and backend multipart uploads that no live
//     reservation owns (reconcileMediaUploads);
//   - ReconcileMediaStore, the operator tool behind cmd/media-reconcile: a
//     full walk that by default only plans (dry run) and applies the plan
//     only when asked, after safety guards.
//
// Safety rules: row-less bytes are moved aside, never deleted, and only after
// mediaOrphanSafeAge; purged rows lose their bytes; a clean row whose bytes
// are missing or differ becomes "unavailable" (never served corrupt), and
// returns to "clean" only when bytes of the recorded size and SHA-256 are
// back; nothing is marked unavailable while the store looks empty (an
// unmounted or not yet restored volume); every row update matches company_id
// and the expected prior state.

const mediaUploadReconcileBatch = 100

// staleUploadSessions lists open sessions whose reservation is gone, no
// longer reserved or expired.
func (s *Server) staleUploadSessions(ctx context.Context, now time.Time, after string, limit int) ([]CommunicationMediaUpload, error) {
	var rows []CommunicationMediaUpload
	e := s.db.WithContext(ctx).Table("communication_media_uploads AS u").Select("u.*").
		Joins("LEFT JOIN communication_media AS m ON m.company_id = u.company_id AND m.id = u.media_id").
		Where("u.state = ? AND u.media_id > ? AND (m.id IS NULL OR m.state <> ? OR m.expires_at < ?)", "open", after, "reserved", now.UTC().Format(time.RFC3339Nano)).
		Order("u.media_id").Limit(limit).Find(&rows).Error
	return rows, e
}

// abortUploadSession aborts the backend upload and the session rows, and
// audits the abort (actor "system").
func (s *Server) abortUploadSession(ctx context.Context, session CommunicationMediaUpload) error {
	if store, ok := s.opts.MediaStore.(ObjectStore); ok && session.Backend == store.Backend() {
		if e := store.AbortMultipart(withMediaCompany(ctx, session.CompanyID), session.MediaID, session.BackendUploadID); e != nil {
			return e
		}
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, session.CompanyID); e != nil {
			return e
		}
		if e := discardUploadRows(tx, CommunicationMedia{ID: session.MediaID, CompanyID: session.CompanyID}); e != nil {
			return e
		}
		return connectAudit(tx, session.CompanyID, "system", "media:"+session.MediaID, "connect_media_reconciled", map[string]any{"upload": session.State}, map[string]any{"upload": "aborted", "reason": "stale_session"})
	})
}

// abortStaleMultipart aborts a backend multipart upload no open session
// owns and audits it under the owning company when a row names one.
func (s *Server) abortStaleMultipart(ctx context.Context, store ObjectStore, upload StaleMultipart) error {
	var row CommunicationMedia
	found := s.db.WithContext(ctx).Select("id", "company_id").Where("id = ?", upload.Key).Limit(1).Find(&row).Error == nil && row.CompanyID != ""
	if found {
		ctx = withMediaCompany(ctx, row.CompanyID)
	}
	if e := store.AbortMultipart(ctx, upload.Key, upload.Handle); e != nil {
		return e
	}
	if !found {
		slog.Info("communication media reconcile aborted a multipart upload without a media row", "media", upload.Key)
		return nil
	}
	return connectAudit(s.db.WithContext(ctx), row.CompanyID, "system", "media:"+upload.Key, "connect_media_reconciled", map[string]any{"multipart": "open"}, map[string]any{"multipart": "aborted", "reason": "unowned"})
}

// ownedMultipart reports whether a live, open session owns a backend upload.
func (s *Server) ownedMultipart(ctx context.Context, upload StaleMultipart, now time.Time) (bool, error) {
	var count int64
	e := s.db.WithContext(ctx).Table("communication_media_uploads AS u").
		Joins("JOIN communication_media AS m ON m.company_id = u.company_id AND m.id = u.media_id").
		Where("u.media_id = ? AND u.backend_upload_id = ? AND u.state = ? AND m.state = ? AND m.expires_at >= ?", upload.Key, upload.Handle, "open", "reserved", now.UTC().Format(time.RFC3339Nano)).
		Count(&count).Error
	return count > 0, e
}

// reconcileMediaUploads is the background pass for upload sessions.
func (s *Server) reconcileMediaUploads(ctx context.Context, now time.Time, result *MediaReconcileResult) error {
	sessions, e := s.staleUploadSessions(ctx, now, s.mediaCursor.uploads, mediaUploadReconcileBatch)
	if e != nil {
		return e
	}
	ids := make([]string, len(sessions))
	for i, session := range sessions {
		ids[i] = session.MediaID
		if e := s.abortUploadSession(ctx, session); e != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			result.ItemErrors++
			slog.Warn("communication media reconcile item failed", "media", session.MediaID, "step", "abort_upload")
			continue
		}
		result.UploadsAborted++
	}
	s.mediaCursor.uploads = nextMediaCursor(ids, mediaUploadReconcileBatch)
	store, ok := s.opts.MediaStore.(ObjectStore)
	if !ok {
		return nil
	}
	stale, e := store.StaleMultiparts(ctx, now.Add(-mediaOrphanSafeAge), mediaUploadReconcileBatch)
	if e != nil {
		return e
	}
	for _, upload := range stale {
		owned, e := s.ownedMultipart(ctx, upload, now)
		if e != nil {
			return e
		}
		if owned {
			continue
		}
		if e := s.abortStaleMultipart(ctx, store, upload); e != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			result.ItemErrors++
			continue
		}
		result.MultipartsAborted++
	}
	return nil
}

// MediaReconcilePlan is one ReconcileMediaStore run. Issues list IDs only:
// no file names, conversation names or bytes.
type MediaReconcilePlan struct {
	DryRun         bool   `json:"dryRun"`
	Applied        bool   `json:"applied"`
	Refused        string `json:"refused,omitempty"`
	RowsChecked    int    `json:"rowsChecked"`
	ObjectsChecked int    `json:"objectsChecked"`
	// MoveAside: committed bytes without any row, older than the safe age.
	MoveAside MediaInventoryIssue `json:"moveAside"`
	// RecentOrphans: row-less bytes younger than the safe age (left alone:
	// an upload may be committing, or rows may still be restoring).
	RecentOrphans MediaInventoryIssue `json:"recentOrphans"`
	// DeletePurgedBytes: bytes of purged rows.
	DeletePurgedBytes MediaInventoryIssue `json:"deletePurgedBytes"`
	// MarkUnavailable: clean rows whose bytes are missing or do not match the
	// recorded size and SHA-256.
	MarkUnavailable MediaInventoryIssue `json:"markUnavailable"`
	// Restore: unavailable rows whose bytes verify again.
	Restore MediaInventoryIssue `json:"restore"`
	// AbortUploads: open upload sessions without a live reservation.
	AbortUploads MediaInventoryIssue `json:"abortUploads"`
	// AbortMultiparts: backend multipart uploads, older than the safe age,
	// that no open session owns (media IDs).
	AbortMultiparts MediaInventoryIssue `json:"abortMultiparts"`
	// Unverified: rows whose bytes could not be read right now (a transient
	// store error); nothing is changed for them in this run.
	Unverified MediaInventoryIssue `json:"unverified"`
	Failures   int                 `json:"failures"`
	companies  map[string]string
	handles    map[string]string
	sessions   map[string]CommunicationMediaUpload
}

// Changes counts the planned changes.
func (p MediaReconcilePlan) Changes() int {
	return p.MoveAside.Count + p.DeletePurgedBytes.Count + p.MarkUnavailable.Count + p.Restore.Count + p.AbortUploads.Count + p.AbortMultiparts.Count
}

// ReconcileMediaStore plans (apply=false) or plans and applies (apply=true)
// a full reconciliation. Applying is refused when the plan exceeds
// maxChanges (0 = no limit), when clean rows would be marked unavailable
// while the store holds no objects at all, or when the media root is shared
// with the finance intake root.
func (s *Server) ReconcileMediaStore(ctx context.Context, now time.Time, apply bool, maxChanges int) (MediaReconcilePlan, error) {
	plan := MediaReconcilePlan{DryRun: !apply, companies: map[string]string{}, handles: map[string]string{}, sessions: map[string]CommunicationMediaUpload{}}
	inventory, ok := s.opts.MediaStore.(MediaInventory)
	if !ok {
		return plan, errors.New("media storage is not configured or cannot be inventoried")
	}
	cutoff := now.Add(-mediaOrphanSafeAge)
	// Rows that must have bytes.
	for _, state := range []string{"clean", "unavailable"} {
		for after := ""; ; {
			var rows []CommunicationMedia
			if e := s.db.WithContext(ctx).Select("id", "company_id", "size", "sha256", "state").Where("state = ? AND id > ?", state, after).Order("id").Limit(mediaInventoryPage).Find(&rows).Error; e != nil {
				return plan, e
			}
			for _, row := range rows {
				plan.RowsChecked++
				plan.companies[row.ID] = row.CompanyID
				check, e := s.checkStoredMedia(ctx, inventory, row)
				if e != nil {
					return plan, e
				}
				switch {
				case check == mediaUnverified:
					plan.Unverified.add(row.ID)
				case state == "clean" && check == mediaDiffers:
					plan.MarkUnavailable.add(row.ID)
				case state == "unavailable" && check == mediaMatches:
					plan.Restore.add(row.ID)
				}
			}
			if len(rows) < mediaInventoryPage {
				break
			}
			after = rows[len(rows)-1].ID
		}
	}
	// Stored objects.
	for after := ""; ; {
		keys, e := inventory.Keys(ctx, after, mediaInventoryPage)
		if e != nil {
			return plan, e
		}
		var rows []CommunicationMedia
		if len(keys) > 0 {
			if e := s.db.WithContext(ctx).Select("id", "company_id", "state").Where("id IN ?", keys).Find(&rows).Error; e != nil {
				return plan, e
			}
		}
		states := make(map[string]string, len(rows))
		for _, row := range rows {
			states[row.ID] = row.State
			plan.companies[row.ID] = row.CompanyID
		}
		for _, key := range keys {
			plan.ObjectsChecked++
			state, known := states[key]
			switch {
			case known && state == "purged":
				plan.DeletePurgedBytes.add(key)
			case known:
			default:
				info, e := inventory.Stat(ctx, key)
				if errors.Is(e, fs.ErrNotExist) {
					continue
				}
				if e != nil {
					return plan, e
				}
				if info.ModTime.Before(cutoff) {
					plan.MoveAside.add(key)
				} else {
					plan.RecentOrphans.add(key)
				}
			}
		}
		if len(keys) < mediaInventoryPage {
			break
		}
		after = keys[len(keys)-1]
	}
	// Upload sessions and backend multipart uploads.
	for after := ""; ; {
		sessions, e := s.staleUploadSessions(ctx, now, after, mediaInventoryPage)
		if e != nil {
			return plan, e
		}
		for _, session := range sessions {
			plan.AbortUploads.add(session.MediaID)
			plan.sessions[session.MediaID] = session
		}
		if len(sessions) < mediaInventoryPage {
			break
		}
		after = sessions[len(sessions)-1].MediaID
	}
	if store, ok := s.opts.MediaStore.(ObjectStore); ok {
		stale, e := store.StaleMultiparts(ctx, cutoff, 10000)
		if e != nil {
			return plan, e
		}
		for _, upload := range stale {
			owned, e := s.ownedMultipart(ctx, upload, now)
			if e != nil {
				return plan, e
			}
			if !owned {
				plan.AbortMultiparts.add(upload.Key)
				plan.handles[upload.Key] = upload.Handle
			}
		}
	}
	switch {
	case plan.MarkUnavailable.Count > 0 && plan.ObjectsChecked == 0:
		plan.Refused = "the media store holds no objects while clean media exists; check the mount or finish the object restore first"
	case maxChanges > 0 && plan.Changes() > maxChanges:
		plan.Refused = "the plan exceeds the change limit; review the dry run and raise --max-changes deliberately"
	}
	if fileStore, ok := s.opts.MediaStore.(*FileMediaStore); ok && fileStore.sameRoot(s.opts.FinanceIntakeStore) && plan.MoveAside.Count > 0 {
		plan.Refused = "MEDIA_ROOT is shared with FINANCE_INTAKE_ROOT; orphan detection is unsafe"
	}
	if !apply || plan.Refused != "" {
		return plan, nil
	}
	plan.Applied = true
	plan.applyAll(ctx, s, inventory, now)
	slog.Info("communication media reconcile applied", "moveAside", plan.MoveAside.Count, "deletePurgedBytes", plan.DeletePurgedBytes.Count, "markUnavailable", plan.MarkUnavailable.Count, "restore", plan.Restore.Count, "abortUploads", plan.AbortUploads.Count, "abortMultiparts", plan.AbortMultiparts.Count, "failures", plan.Failures)
	return plan, nil
}

// mediaCheck is the outcome of comparing stored bytes with a row.
type mediaCheck int

const (
	// mediaUnverified: the store could not be read right now; decide nothing.
	mediaUnverified mediaCheck = iota
	mediaMatches
	mediaDiffers
)

// checkStoredMedia compares the object with the recorded size and SHA-256.
// Only a missing object or bytes that were fully read and differ count as
// differing; a transient read or stat error leaves the row unverified, so
// --apply never marks a healthy file unavailable.
func (s *Server) checkStoredMedia(ctx context.Context, inventory MediaInventory, row CommunicationMedia) (mediaCheck, error) {
	owned := withMediaCompany(ctx, row.CompanyID)
	info, e := inventory.Stat(owned, row.ID)
	switch {
	case errors.Is(e, fs.ErrNotExist):
		return mediaDiffers, nil
	case e != nil:
		return mediaUnverified, ctx.Err()
	case info.Size != row.Size:
		return mediaDiffers, nil
	}
	digest, e := storedMediaDigest(owned, s.opts.MediaStore, row.ID, row.Size)
	switch {
	case errors.Is(e, errStoredMediaSize) || errors.Is(e, fs.ErrNotExist):
		return mediaDiffers, nil
	case e != nil:
		return mediaUnverified, ctx.Err()
	case digest != row.SHA256:
		return mediaDiffers, nil
	}
	return mediaMatches, nil
}

// applyAll executes the plan item by item. Every step re-checks its
// precondition, so a plan that went stale while it ran never overrides a
// newer state; a failing item is counted and skipped.
func (p *MediaReconcilePlan) applyAll(ctx context.Context, s *Server, inventory MediaInventory, now time.Time) {
	fail := func(id, step string) {
		p.Failures++
		slog.Warn("communication media reconcile item failed", "media", id, "step", step)
	}
	for _, id := range p.MoveAside.all {
		var count int64
		if e := s.db.WithContext(ctx).Model(&CommunicationMedia{}).Where("id = ?", id).Count(&count).Error; e != nil || count > 0 {
			continue
		}
		if e := inventory.MoveAside(ctx, id); e != nil && !errors.Is(e, fs.ErrNotExist) {
			fail(id, "move_aside")
		}
	}
	for _, id := range p.DeletePurgedBytes.all {
		var count int64
		if e := s.db.WithContext(ctx).Model(&CommunicationMedia{}).Where("company_id = ? AND id = ? AND state = ?", p.companies[id], id, "purged").Count(&count).Error; e != nil || count == 0 {
			continue
		}
		if e := s.opts.MediaStore.Delete(withMediaCompany(ctx, p.companies[id]), id); e != nil {
			fail(id, "delete_purged")
		}
	}
	transition := func(ids []string, from, to string) {
		for _, id := range ids {
			cid := p.companies[id]
			e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				if e := lockCompanyReference(tx, cid); e != nil {
					return e
				}
				update := tx.Model(&CommunicationMedia{}).Where("company_id = ? AND id = ? AND state = ?", cid, id, from).Update("state", to)
				if update.Error != nil || update.RowsAffected == 0 {
					return update.Error
				}
				return connectAudit(tx, cid, "system", "media:"+id, "connect_media_reconciled", map[string]any{"state": from}, map[string]any{"state": to})
			})
			if e != nil {
				fail(id, "set_"+to)
			}
		}
	}
	// Both directions are re-verified at apply time: only bytes that still
	// definitely differ (or match) change a row.
	verified := func(ids []string, state string, want mediaCheck) []string {
		out := []string{}
		for _, id := range ids {
			var row CommunicationMedia
			if e := s.db.WithContext(ctx).Select("id", "company_id", "size", "sha256").First(&row, "company_id = ? AND id = ? AND state = ?", p.companies[id], id, state).Error; e != nil {
				continue
			}
			if check, e := s.checkStoredMedia(ctx, inventory, row); e == nil && check == want {
				out = append(out, id)
			}
		}
		return out
	}
	transition(verified(p.MarkUnavailable.all, "clean", mediaDiffers), "clean", "unavailable")
	transition(verified(p.Restore.all, "unavailable", mediaMatches), "unavailable", "clean")
	for _, id := range p.AbortUploads.all {
		if e := s.abortUploadSession(ctx, p.sessions[id]); e != nil {
			fail(id, "abort_upload")
		}
	}
	if store, ok := s.opts.MediaStore.(ObjectStore); ok {
		for _, id := range p.AbortMultiparts.all {
			upload := StaleMultipart{Key: id, Handle: p.handles[id]}
			if owned, e := s.ownedMultipart(ctx, upload, now); e != nil || owned {
				continue
			}
			if e := s.abortStaleMultipart(ctx, store, upload); e != nil {
				fail(id, "abort_multipart")
			}
		}
	}
}
