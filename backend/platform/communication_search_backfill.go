package platform

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"

	"schach.local/workspace/backend/migrations"
)

// Connect 2.0 T023: search backfill.
//
// Migration 76 adds messages.search_text without rewriting the table, so rows
// written before it hold NULL. RunSearchBackfill fills them in bounded
// batches: it reads up to limit rows whose search_text is NULL (through the
// partial index communication_message_search_pending once it exists),
// computes their words in Go (the same messageSearchText as every send and
// edit) and writes them in one statement that only touches rows still NULL,
// so a concurrent edit is never overwritten. There is no cursor to lose: an
// interrupted or repeated run simply finds the rows still NULL, and rows a
// binary from before this release writes during a rolling deploy are picked
// up by a later run (migration 76's trigger has already given them a vector
// from their body, so they are searchable meanwhile).
//
// When a run finds fewer rows than its limit, every row has been filled and
// s.searchIndexed is set: search then stops matching unfilled rows on their
// body. After that the job checks once a minute.

const (
	searchBackfillBatch    = 1000
	searchBackfillIdleWait = time.Minute
	// searchBackfillTick bounds one worker run (500 ms apart): consecutive
	// batches, each its own short transaction, until the rows run out or the
	// tick is spent. Until the backfill ends, search matches unfilled rows on
	// their body, which is slower, so the window is kept short.
	searchBackfillTick = 1500 * time.Millisecond
)

// RunSearchBackfillFor runs backfill batches until every row is filled or
// budget has elapsed, and returns how many rows it wrote.
func (s *Server) RunSearchBackfillFor(ctx context.Context, budget time.Duration) (int, error) {
	started, total := time.Now(), 0
	for {
		n, e := s.RunSearchBackfill(ctx, searchBackfillBatch)
		total += n
		if e != nil || s.searchIndexed.Load() || time.Since(started) >= budget || ctx.Err() != nil {
			return total, e
		}
	}
}

// RunSearchBackfill fills search_text for at most limit rows and returns how
// many it wrote.
func (s *Server) RunSearchBackfill(ctx context.Context, limit int) (int, error) {
	if limit < 1 {
		limit = searchBackfillBatch
	}
	if s.searchIndexed.Load() {
		last := time.Unix(0, s.searchBackfillChecked.Load())
		if time.Since(last) < searchBackfillIdleWait {
			return 0, nil
		}
	}
	s.searchBackfillChecked.Store(time.Now().UnixNano())
	var rows []struct {
		ID      string
		Format  string
		Body    string
		Removed bool
	}
	written := 0
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := tx.Table("messages").Select("id, format, body, removed").Where("search_text IS NULL").Order("id").Limit(limit).Scan(&rows).Error; e != nil {
			return e
		}
		if len(rows) == 0 {
			return nil
		}
		cases := make([]string, 0, len(rows))
		args := make([]any, 0, 2*len(rows)+1)
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			cases = append(cases, "WHEN ? THEN ?")
			args = append(args, row.ID, messageSearchText(row.Format, row.Body, row.Removed))
			ids = append(ids, row.ID)
		}
		args = append(args, ids)
		result := tx.Exec("UPDATE messages SET search_text = CASE id "+strings.Join(cases, " ")+" END WHERE id IN ? AND search_text IS NULL", args...)
		written = int(result.RowsAffected)
		return result.Error
	})
	if e != nil {
		return written, e
	}
	if len(rows) < limit {
		s.searchIndexed.Store(true)
	}
	return written, nil
}

// buildSearchIndexes builds the search indexes concurrently when the
// migration owner has not (an Encore-managed schema, where the application
// owns the migrations). It runs once per worker start, outside any job
// budget, because an interrupted concurrent build leaves an invalid index
// that only a complete build replaces. Without the privilege it logs and
// search stays correct, only slower.
func (s *Server) buildSearchIndexes(ctx context.Context) {
	if s.db.Dialector.Name() != "postgres" {
		return
	}
	built, e := migrations.ApplyOnline(ctx, s.db)
	if e != nil {
		slog.Warn("search indexes are missing; run cmd/migrate with the schema owner", "error", e)
		return
	}
	for _, name := range built {
		slog.Info("search index built concurrently", "index", name)
	}
}
