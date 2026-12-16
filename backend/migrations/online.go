package migrations

import (
	"context"
	"fmt"

	"gorm.io/gorm"
)

// OnlineIndex is an index that a versioned migration needs but that must not
// be built inside the migration transaction: on a large table a plain
// CREATE INDEX would hold a SHARE lock (all writes wait) for the whole build.
// ApplyOnline builds it with CREATE INDEX CONCURRENTLY, outside any
// transaction, after the versioned SQL is applied.
//
// Convention: the numbered SQL files stay transactional and short-locking (so
// any migration owner, including Encore's, can apply them as they are); an
// index that needs a concurrent build is listed here with the version that
// introduced its table or columns. The application stays correct without it,
// only slower, until it exists.
type OnlineIndex struct {
	// Version is the migration that must be applied first.
	Version int
	// Name is the index name; Definition is everything after
	// "CREATE INDEX CONCURRENTLY IF NOT EXISTS <name> ".
	Name, Definition string
	// Column, on Table, shows that Version's migration is applied.
	Table, Column string
}

// OnlineIndexes lists the concurrent builds in version order.
var OnlineIndexes = []OnlineIndex{
	// T023 search (migration 76): see 76_message_search.up.sql and
	// backend/platform/communication_search.go for the queries they serve.
	{76, "communication_message_search_vector", "ON messages USING gin (search_vector) WHERE NOT removed", "messages", "search_vector"},
	{76, "communication_message_search_recent", "ON messages (company_id, created_at DESC, id DESC) WHERE NOT removed", "messages", "search_vector"},
	{76, "communication_message_search_sender", "ON messages (company_id, sender_id, created_at DESC, id DESC) WHERE NOT removed", "messages", "search_vector"},
	// Rows the search backfill still has to fill; empty once it is done.
	{76, "communication_message_search_pending", "ON messages (id) WHERE search_text IS NULL", "messages", "search_text"},
}

// OnlineIndexState reports, per OnlineIndexes name, whether a valid index
// exists. Absent and invalid (an interrupted concurrent build) read false.
func OnlineIndexState(ctx context.Context, db *gorm.DB) (map[string]bool, error) {
	names := make([]string, len(OnlineIndexes))
	for i, index := range OnlineIndexes {
		names[i] = index.Name
	}
	var rows []struct {
		Name  string
		Valid bool
	}
	e := db.WithContext(ctx).Raw(`SELECT c.relname AS name, i.indisvalid AND i.indisready AS valid
FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
WHERE c.relnamespace = current_schema()::regnamespace AND c.relname IN ?`, names).Scan(&rows).Error
	state := map[string]bool{}
	for _, row := range rows {
		state[row.Name] = row.Valid
	}
	return state, e
}

// ApplyOnline builds every missing online index with CREATE INDEX
// CONCURRENTLY. It must run outside a transaction (db, not a transaction
// handle) with the schema owner's credential. It is idempotent and safe to
// re-run after an interruption: an index left invalid by an interrupted
// build is dropped concurrently and built again. A session advisory lock
// keeps two runners from building at once (the second returns without
// building). Indexes whose migration is not applied yet are skipped.
// Returns the names it built.
func ApplyOnline(ctx context.Context, db *gorm.DB) ([]string, error) {
	if db.Dialector.Name() != "postgres" {
		return nil, nil
	}
	state, e := OnlineIndexState(ctx, db)
	if e != nil {
		return nil, e
	}
	pending := false
	for _, index := range OnlineIndexes {
		if !state[index.Name] {
			pending = true
		}
	}
	if !pending {
		return nil, nil
	}
	built := []string{}
	// One pinned connection: the session lock and the builds share it.
	e = db.WithContext(ctx).Connection(func(conn *gorm.DB) error {
		var locked bool
		if e := conn.Raw("SELECT pg_try_advisory_lock(hashtext(current_schema()), 19487212)").Scan(&locked).Error; e != nil || !locked {
			return e
		}
		defer conn.Exec("SELECT pg_advisory_unlock(hashtext(current_schema()), 19487212)")
		state, e := OnlineIndexState(ctx, conn)
		if e != nil {
			return e
		}
		for _, index := range OnlineIndexes {
			if state[index.Name] {
				continue
			}
			var applied int64
			if e := conn.Raw("SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?", index.Table, index.Column).Scan(&applied).Error; e != nil {
				return e
			}
			if applied == 0 {
				continue
			}
			if _, exists := state[index.Name]; exists {
				// Present but invalid: an earlier concurrent build was interrupted.
				if e := conn.Exec("DROP INDEX CONCURRENTLY IF EXISTS " + index.Name).Error; e != nil {
					return fmt.Errorf("drop invalid index %s: %w", index.Name, e)
				}
			}
			if e := conn.Exec("CREATE INDEX CONCURRENTLY IF NOT EXISTS " + index.Name + " " + index.Definition).Error; e != nil {
				return fmt.Errorf("build index %s: %w", index.Name, e)
			}
			built = append(built, index.Name)
		}
		return nil
	})
	return built, e
}
