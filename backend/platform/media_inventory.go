package platform

import (
	"context"
	"errors"
	"io/fs"
)

const mediaInventoryPage = 500
const mediaInventorySample = 100

// mediaInventoryHeld bounds the IDs an issue keeps for an applying
// reconcile; the rest are counted in Omitted and handled by a later run.
const mediaInventoryHeld = 10000

// MediaInventoryIssue counts one kind of drift and lists up to 100 media IDs.
// IDs identify rows/objects only; no file names or content are reported.
type MediaInventoryIssue struct {
	Count  int      `json:"count"`
	Sample []string `json:"sample"`
	// Omitted counts IDs beyond mediaInventoryHeld: an applying reconcile
	// skips them this run (run it again after review).
	Omitted int `json:"omitted,omitempty"`
	// all keeps up to mediaInventoryHeld IDs for an applying reconcile; it
	// is never reported.
	all []string
}

func (i *MediaInventoryIssue) add(id string) {
	i.Count++
	if len(i.all) < mediaInventoryHeld {
		i.all = append(i.all, id)
	} else {
		i.Omitted++
	}
	if len(i.Sample) < mediaInventorySample {
		i.Sample = append(i.Sample, id)
	}
}

// MediaInventoryReport pairs communication_media rows with stored objects.
type MediaInventoryReport struct {
	RowsChecked      int                 `json:"rowsChecked"`
	ObjectsChecked   int                 `json:"objectsChecked"`
	Verified         int                 `json:"verified"`
	Unavailable      int                 `json:"unavailable"`
	Missing          MediaInventoryIssue `json:"missing"`
	SizeMismatch     MediaInventoryIssue `json:"sizeMismatch"`
	ChecksumMismatch MediaInventoryIssue `json:"checksumMismatch"`
	Orphaned         MediaInventoryIssue `json:"orphaned"`
	PurgedWithBytes  MediaInventoryIssue `json:"purgedWithBytes"`
	IsConsistent     bool                `json:"consistent"`
}

// Consistent reports whether every row that should have bytes has matching
// bytes and every stored object belongs to a live row.
func (r MediaInventoryReport) Consistent() bool {
	return r.Missing.Count+r.SizeMismatch.Count+r.ChecksumMismatch.Count+r.Orphaned.Count+r.PurgedWithBytes.Count == 0
}

// VerifyMediaInventory is a read-only paired check for backup/restore
// rehearsals (T012.04): every uploaded, clean or rejected row must have a
// stored object of the recorded size and SHA-256; every stored object must
// belong to a non-purged row. Rows already marked unavailable are counted.
func (s *Server) VerifyMediaInventory(ctx context.Context) (MediaInventoryReport, error) {
	var report MediaInventoryReport
	inventory, ok := s.opts.MediaStore.(MediaInventory)
	if !ok {
		return report, errors.New("media storage is not configured or cannot be inventoried")
	}
	for after := ""; ; {
		var rows []CommunicationMedia
		if e := s.db.WithContext(ctx).Select("id", "company_id", "size", "sha256", "state").Where("state IN ? AND id>?", []string{"uploaded", "clean", "rejected", "unavailable"}, after).Order("id").Limit(mediaInventoryPage).Find(&rows).Error; e != nil {
			return report, e
		}
		for _, row := range rows {
			report.RowsChecked++
			if row.State == "unavailable" {
				report.Unavailable++
				continue
			}
			owned := withMediaCompany(ctx, row.CompanyID)
			info, e := inventory.Stat(owned, row.ID)
			switch {
			case errors.Is(e, fs.ErrNotExist):
				report.Missing.add(row.ID)
				continue
			case e != nil:
				return report, e
			case info.Size != row.Size:
				report.SizeMismatch.add(row.ID)
				continue
			}
			digest, e := storedMediaDigest(owned, s.opts.MediaStore, row.ID, row.Size)
			if e != nil && ctx.Err() != nil {
				return report, ctx.Err()
			}
			if e != nil || digest != row.SHA256 {
				report.ChecksumMismatch.add(row.ID)
				continue
			}
			report.Verified++
		}
		if len(rows) < mediaInventoryPage {
			break
		}
		after = rows[len(rows)-1].ID
	}
	for after := ""; ; {
		keys, e := inventory.Keys(ctx, after, mediaInventoryPage)
		if e != nil {
			return report, e
		}
		var rows []CommunicationMedia
		if len(keys) > 0 {
			if e := s.db.WithContext(ctx).Select("id", "state").Where("id IN ?", keys).Find(&rows).Error; e != nil {
				return report, e
			}
		}
		states := make(map[string]string, len(rows))
		for _, row := range rows {
			states[row.ID] = row.State
		}
		for _, key := range keys {
			report.ObjectsChecked++
			if state, known := states[key]; !known {
				report.Orphaned.add(key)
			} else if state == "purged" {
				report.PurgedWithBytes.add(key)
			}
		}
		if len(keys) < mediaInventoryPage {
			break
		}
		after = keys[len(keys)-1]
	}
	report.IsConsistent = report.Consistent()
	return report, nil
}
