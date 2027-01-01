package migrations

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
)

// ErrOnlineIndexBusy reports that another runner holds the online index
// lock (it is building, or checking, the same indexes). Nothing was built
// and the indexes are not confirmed; ApplyOnlineWait waits for it.
var ErrOnlineIndexBusy = errors.New("another runner is building the online indexes")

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
	// T022 threads (migration 78): the replies of a thread, for the thread
	// backfill walk (platform/communication_threads_backfill.go), summaries
	// of threads it has not reached yet, and per-thread unread counts.
	{78, "communication_message_thread_replies", "ON messages (company_id, conversation_id, reply_to_id, sequence) WHERE reply_to_id <> ''", "conversations", "layout"},
	// T034 huddles and voice rooms (migration 85): the active session of a
	// room, looked up under the room row lock by every join (call_sessions.go).
	{85, "communication_calls_active_session", "ON communication_calls (company_id, conversation_id) WHERE state = 'active' AND mode <> ''", "communication_calls", "mode"},
	// T051 retention (migration 99): the oldest content of each room, for the
	// retention job's per-room cutoffs (platform/connect_retention.go).
	{99, "connect_message_retention_rooms", "ON messages (conversation_id, substr(created_at,1,19), id) WHERE NOT content_purged", "connect_company_policies", "company_id"},
	// T051 integration (migration 99): finished workflow runs (T050) of a
	// room by age, for the retention job (platform/connect_retention_line.go).
	{99, "connect_workflow_runs_retention", "ON connect_workflow_runs (conversation_id, finished_at) WHERE finished_at IS NOT NULL", "connect_company_policies", "company_id"},
}

// OnlineConstraint is a constraint a versioned migration adds NOT VALID, so
// adding it takes only a brief lock and checks no existing row. ApplyOnline
// validates it afterwards with ALTER TABLE ... VALIDATE CONSTRAINT, which
// takes SHARE UPDATE EXCLUSIVE on the table (reads and writes continue) and
// only a ROW SHARE lock on a referenced table. New rows are checked from
// the moment the constraint is added, validated or not.
type OnlineConstraint struct {
	// Version is the migration that adds the constraint.
	Version int
	// Table holds the constraint Name.
	Table, Name string
}

// OnlineConstraints lists the constraints to validate, in version order.
var OnlineConstraints = []OnlineConstraint{
	// T021 formats (72) and T026 Web Push (77) predate this registry; their
	// files leave VALIDATE to an operator. Registered by T055 so cmd/migrate
	// validates them (every existing row satisfies them by construction).
	{72, "messages", "messages_format_check"},
	{72, "message_revisions", "message_revisions_format_check"},
	{77, "communication_devices", "communication_devices_push_provider_check"},
	{78, "conversations", "conversation_layout"},
	{78, "communication_threads", "communication_threads_room"},
	{78, "communication_thread_tags", "communication_thread_tags_thread"},
	{78, "communication_thread_follows", "communication_thread_follows_thread"},
	// T028 call lifecycle (migration 81): the phase and lifecycle version
	// checks on the existing calls table, and the job check of
	// communication_job_failures replaced to allow participant_expiry
	// (missed_calls, call_occupancy, media_cleanup, participant_expiry).
	{81, "communication_calls", "communication_calls_phase_check"},
	{81, "communication_calls", "communication_calls_lifecycle_version_check"},
	{81, "communication_job_failures", "communication_job_failures_job_check"},
	// T030 native call delivery (migration 84): the call_delivery capability
	// check on the existing devices table.
	{84, "communication_devices", "communication_devices_call_delivery_check"},
	// T034 huddles and voice rooms (migration 85): the session mode check on
	// the existing calls table ('', huddle, voice_room).
	{85, "communication_calls", "communication_calls_mode_check"},
	// T043 stage and webinar (migration 95): the stage checks on the existing
	// voice rooms and calls tables.
	{95, "communication_voice_rooms", "communication_voice_rooms_stage_check"},
	{95, "communication_calls", "communication_calls_stage_check"},
	// T045 captions (migration 98): new, empty tables; the checks and the
	// links to existing tables are added NOT VALID, so the migration holds
	// only brief locks on them.
	{98, "connect_caption_sessions", "connect_caption_sessions_state_check"},
	{98, "connect_caption_sessions", "connect_caption_sessions_room_fkey"},
	{98, "connect_caption_sessions", "connect_caption_sessions_call_fkey"},
	{98, "connect_caption_sessions", "connect_caption_sessions_host_fkey"},
	{98, "connect_caption_consents", "connect_caption_consents_member_fkey"},
	{98, "connect_caption_segments", "connect_caption_segments_speaker_fkey"},
	{98, "connect_caption_settings", "connect_caption_settings_company_fkey"},
	// T051 admin policy (migration 99). It also replaces the job check of
	// communication_job_failures again (same name as the 81 entry) by a format
	// check, NOT VALID; ApplyOnline validates whichever is in place.
	{99, "communication_job_failures", "communication_job_failures_job_check"},
	{99, "connect_company_policies", "connect_company_policies_company"},
	{99, "connect_room_policies", "connect_room_policies_room"},
	{99, "connect_retention_holds", "connect_retention_holds_company"},
	{99, "connect_audit_exports", "connect_audit_exports_company"},
	// T046 (migration 100): the intelligence operation list with meeting_recap.
	{100, "intelligence_jobs", "intelligence_jobs_operation_check"},
	// Meeting minutes (migration 133): the consent sources with policy.
	{133, "connect_caption_consents", "connect_caption_consents_source_check"},
	// T052 external channels (migration 101): the tenant flag names, widened
	// with external_channels on T050's existing table.
	{101, "connect_tenant_features", "connect_tenant_features_feature_check"},
	// T056 release cohort (migration 102): new, empty tables; the link from
	// the tenant allow/deny list to the existing companies table is added NOT
	// VALID, so the migration holds only a brief lock on companies.
	{102, "connect_release_tenants", "connect_release_tenants_company_fkey"},
	// Migration 104 widens the format checks first installed by migration 72.
	{104, "messages", "messages_format_check"},
	{104, "message_revisions", "message_revisions_format_check"},
	// Migration 127 lets a repeating task have a time of day: the deadline rule
	// of migration 5 without its last condition.
	{127, "tasks", "task_deadline_tuple"},
	{129, "connect_meeting_lobbies", "connect_meeting_lobbies_capacity_check"},
	{129, "connect_meeting_guest_links", "connect_meeting_guest_links_max_uses_check"},
	{129, "connect_company_policies", "connect_company_policies_guest_link_max_uses_check"},
}

// OnlineConstraintState reports, per OnlineConstraints name, whether the
// constraint exists ("present") and is validated.
func OnlineConstraintState(ctx context.Context, db *gorm.DB) (present, validated map[string]bool, e error) {
	names := make([]string, len(OnlineConstraints))
	for i, c := range OnlineConstraints {
		names[i] = c.Name
	}
	var rows []struct {
		Name      string
		Validated bool
	}
	e = db.WithContext(ctx).Raw(`SELECT c.conname AS name, c.convalidated AS validated
FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
WHERE t.relnamespace = current_schema()::regnamespace AND c.conname IN ?`, names).Scan(&rows).Error
	present, validated = map[string]bool{}, map[string]bool{}
	for _, row := range rows {
		present[row.Name] = true
		validated[row.Name] = row.Validated
	}
	return present, validated, e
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
// keeps two runners from building at once (the second returns
// ErrOnlineIndexBusy without building). Indexes whose migration is not
// applied yet are skipped. Returns the names it built. It then validates
// every OnlineConstraints entry its migration added NOT VALID. A failing
// index or constraint does not stop the independent ones after it; every
// failure is returned (errors.Join), and a constraint whose rows break it is
// a *ConstraintViolation, which a re-run cannot resume.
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
	present, validated, e := OnlineConstraintState(ctx, db)
	if e != nil {
		return nil, e
	}
	for _, c := range OnlineConstraints {
		if present[c.Name] && !validated[c.Name] {
			pending = true
		}
	}
	if !pending {
		return nil, nil
	}
	built, failures := []string{}, []error{}
	// One pinned connection: the session lock and the builds share it.
	e = db.WithContext(ctx).Connection(func(conn *gorm.DB) error {
		// Each statement gets a fresh instance on the pinned connection:
		// gorm keeps the first error on a shared instance and skips every
		// later statement, which would stop the independent steps below.
		fresh := func() *gorm.DB {
			s := conn.Session(&gorm.Session{NewDB: true})
			s.Error = nil
			return s
		}
		var locked bool
		if e := fresh().Raw("SELECT pg_try_advisory_lock(hashtext(current_schema()), 19487212)").Scan(&locked).Error; e != nil {
			return e
		}
		if !locked {
			return ErrOnlineIndexBusy
		}
		// Unlock on a fresh context: a cancelled ctx must not leave the
		// session lock held on a connection that goes back to the pool.
		defer func() {
			unlock, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			fresh().WithContext(unlock).Exec("SELECT pg_advisory_unlock(hashtext(current_schema()), 19487212)")
		}()
		state, e := OnlineIndexState(ctx, fresh())
		if e != nil {
			return e
		}
		for _, index := range OnlineIndexes {
			if state[index.Name] {
				continue
			}
			var applied int64
			if e := fresh().Raw("SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?", index.Table, index.Column).Scan(&applied).Error; e != nil {
				return e
			}
			if applied == 0 {
				continue
			}
			if _, exists := state[index.Name]; exists {
				// Present but invalid: an earlier concurrent build was interrupted.
				if e := fresh().Exec("DROP INDEX CONCURRENTLY IF EXISTS " + index.Name).Error; e != nil {
					failures = append(failures, fmt.Errorf("drop invalid index %s (re-run to resume): %w", index.Name, e))
					continue
				}
			}
			if e := fresh().Exec("CREATE INDEX CONCURRENTLY IF NOT EXISTS " + index.Name + " " + index.Definition).Error; e != nil {
				failures = append(failures, fmt.Errorf("build index %s (re-run to resume): %w", index.Name, e))
				if ctx.Err() != nil {
					return errors.Join(failures...)
				}
				continue
			}
			built = append(built, index.Name)
		}
		// Constraints added NOT VALID: check the existing rows now.
		present, validated, e := OnlineConstraintState(ctx, fresh())
		if e != nil {
			return e
		}
		for _, c := range OnlineConstraints {
			if !present[c.Name] || validated[c.Name] {
				continue
			}
			// Each constraint is independent: one that fails does not stop
			// the others from being validated.
			if e := fresh().Exec("ALTER TABLE " + c.Table + " VALIDATE CONSTRAINT " + c.Name).Error; e != nil {
				failures = append(failures, validationFailure(c, e))
				if ctx.Err() != nil {
					break
				}
			}
		}
		return errors.Join(failures...)
	})
	return built, e
}

// ConstraintViolation reports that VALIDATE CONSTRAINT found existing rows
// that break the constraint. Unlike an interrupted index build or a lock
// timeout, re-running cannot fix it: the rows must be corrected first.
type ConstraintViolation struct {
	Table, Name string
	Err         error
}

func (v *ConstraintViolation) Error() string {
	return fmt.Sprintf("constraint %s on %s has violating rows — fix the rows; this is not resumable by re-running (%v)", v.Name, v.Table, v.Err)
}

func (v *ConstraintViolation) Unwrap() error { return v.Err }

// validationFailure classifies a VALIDATE CONSTRAINT error: a check or
// foreign key violation (SQLSTATE 23514, 23503) needs the rows fixed; any
// other error (a lock timeout, a cancelled context) is resumable.
func validationFailure(c OnlineConstraint, e error) error {
	var state interface{ SQLState() string }
	if errors.As(e, &state) && (state.SQLState() == "23514" || state.SQLState() == "23503") {
		return &ConstraintViolation{Table: c.Table, Name: c.Name, Err: e}
	}
	return fmt.Errorf("validate constraint %s on %s (re-run to resume): %w", c.Name, c.Table, e)
}

// ApplyOnlineWait is ApplyOnline for an operator: while another runner holds
// the lock it retries every poll until wait has elapsed (then it returns
// ErrOnlineIndexBusy). Once it holds the lock it finds the indexes the other
// runner completed and builds what is still missing.
func ApplyOnlineWait(ctx context.Context, db *gorm.DB, wait, poll time.Duration) ([]string, error) {
	deadline := time.Now().Add(wait)
	for {
		built, e := ApplyOnline(ctx, db)
		if !errors.Is(e, ErrOnlineIndexBusy) || !time.Now().Add(poll).Before(deadline) {
			return built, e
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(poll):
		}
	}
}
