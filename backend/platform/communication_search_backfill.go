package platform

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"schach.local/workspace/backend/migrations"
)

// Connect 2.0 T023: search backfill.
//
// Migration 76 adds messages.search_text without rewriting the table, so rows
// written before it hold NULL. RunSearchBackfill fills them in bounded
// batches. Each batch is one transaction that:
//
//   - selects up to limit rows whose search_text is NULL, in id order after
//     a keyset cursor, FOR UPDATE SKIP LOCKED on PostgreSQL. The row locks
//     make an edit that arrives between the read and the write wait for the
//     commit, so its trigger then sees the words just written, resets them
//     (migration 76) and the row is matched on its new body until a later
//     batch recomputes it: words of a previous body are never written. SKIP
//     LOCKED lets several processes run the job without waiting on each
//     other or doing the same rows twice;
//   - computes the words in Go (the same messageSearchText as every send and
//     edit) and writes them in one statement that only touches rows still
//     NULL, so an edit by this release (which writes search_text itself) is
//     never overwritten.
//
// The cursor bounds each batch even without the partial index
// communication_message_search_pending: a pass walks the table once. A pass
// ends when a batch comes back short; the next batch starts a new pass from
// the beginning, which picks up rows skipped while locked or reset by a
// binary from before this release during a rolling deploy (the trigger has
// already given those a vector from their body, so they are searchable
// meanwhile). The cursor lives in memory: a restart only starts a new pass.
//
// The body fallback in search is needed only for rows without a vector
// (untouched since before migration 76). When a pass that started at the
// beginning ends in its first batch and no such row is left, s.searchIndexed
// is set and search stops matching unfilled rows on their body. After that
// the job starts a new pass once a minute (and runs it to its end).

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

// BackfillSearchText runs the search backfill to completion on db, for an
// operator before v2 search takes traffic (cmd/migrate -search-backfill). It
// is safe while the application and its workers run. progress, if set, is
// called after every batch with the rows written so far.
func BackfillSearchText(ctx context.Context, db *gorm.DB, progress func(written int)) (int, error) {
	if db == nil {
		return 0, errors.New("database is required")
	}
	s := &Server{db: db}
	total := 0
	for !s.searchIndexed.Load() {
		n, e := s.RunSearchBackfill(ctx, searchBackfillBatch)
		total += n
		if e != nil {
			return total, e
		}
		if progress != nil {
			progress(total)
		}
		if n == 0 && !s.searchIndexed.Load() {
			// Rows locked by another runner: let it commit.
			select {
			case <-ctx.Done():
				return total, ctx.Err()
			case <-time.After(time.Second):
			}
		}
	}
	return total, nil
}

// RunSearchBackfill fills search_text for at most limit rows and returns how
// many it wrote.
func (s *Server) RunSearchBackfill(ctx context.Context, limit int) (int, error) {
	if limit < 1 {
		limit = searchBackfillBatch
	}
	s.searchBackfillMu.Lock()
	defer s.searchBackfillMu.Unlock()
	if s.searchIndexed.Load() && s.searchBackfillCursor == "" {
		// Between passes once indexed: start a new pass once a minute.
		last := time.Unix(0, s.searchBackfillChecked.Load())
		if time.Since(last) < searchBackfillIdleWait {
			return 0, nil
		}
	}
	s.searchBackfillChecked.Store(time.Now().UnixNano())
	postgres := s.db.Dialector.Name() == "postgres"
	after := s.searchBackfillCursor
	var rows []struct {
		ID      string
		Format  string
		Body    string
		Removed bool
	}
	written := 0
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Table("messages").Select("id, format, body, removed").Where("search_text IS NULL")
		if after != "" {
			q = q.Where("id > ?", after)
		}
		q = q.Order("id").Limit(limit)
		if postgres {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Scan(&rows).Error; e != nil {
			return e
		}
		if len(rows) == 0 {
			return nil
		}
		if s.searchBackfillAfterRead != nil {
			s.searchBackfillAfterRead()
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
	if len(rows) == limit {
		s.searchBackfillCursor = rows[len(rows)-1].ID
		return written, nil
	}
	// The pass is over; the next batch starts a new one.
	s.searchBackfillCursor = ""
	if after != "" {
		return written, nil
	}
	if postgres {
		// Rows skipped while another runner held them may still lack a vector.
		var left bool
		if e := s.db.WithContext(ctx).Raw("SELECT EXISTS (SELECT 1 FROM messages WHERE search_text IS NULL AND search_vector IS NULL)").Scan(&left).Error; e != nil || left {
			return written, e
		}
	}
	s.searchIndexed.Store(true)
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
	if errors.Is(e, migrations.ErrOnlineIndexBusy) {
		slog.Info("another runner is building the search indexes; this worker leaves them to it")
		return
	}
	for _, name := range built {
		slog.Info("search index built concurrently", "index", name)
	}
	if e != nil {
		slog.Warn(onlineFailureMessage(e), "error", e)
	}
}

// onlineFailureMessage names what an ApplyOnline failure at worker start
// means. A constraint with violating rows is not fixed by cmd/migrate or a
// restart; an index or validation that did not finish is.
func onlineFailureMessage(e error) string {
	var violation *migrations.ConstraintViolation
	if errors.As(e, &violation) {
		return "online constraint validation found violating rows; fix the rows, then run cmd/migrate (re-running alone cannot resume it)"
	}
	return "online indexes or constraint validation not finished; run cmd/migrate with the schema owner (it resumes)"
}
