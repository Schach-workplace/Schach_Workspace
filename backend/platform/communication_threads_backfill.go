package platform

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"schach.local/workspace/backend/migrations"
)

// Connect 2.0 T022: thread backfill.
//
// Migration 78 only creates the thread tables (a short lock). Threads written
// before it get their summary and follow rows here, online, in bounded,
// resumable batches, by the same function every live write uses
// (threadFacts: summary and followRows, as rebuildThread), so the backfill and the live path cannot
// disagree (removed replies do not count, in both).
//
// One batch walks the distinct thread roots of the replies in (company_id,
// conversation_id, reply_to_id) order after an in-memory keyset cursor (so a
// batch covers few rooms), on the concurrently
// built partial index communication_message_thread_replies (on PostgreSQL the
// job waits until that index is valid: without it each batch would scan
// messages). Roots that already have a row are skipped. The others are built
// per room, in short transactions (threadBackfillRoomChunk roots) that take the room row lock
// FOR UPDATE SKIP LOCKED: sends, edits and retention take the same lock, so a
// thread is never built while a reply to it is being written, and a busy
// room is skipped (and retried by the next pass) instead of waited for. The
// next pass waits for the rooms the previous pass skipped, but only up to
// threadBackfillLockWait (lock_timeout): a room that is never idle still
// gets its turn between two writers, so a pass can complete and write the
// marker, and no lock is ever waited for long.
//
// A pass ends when a batch comes back short. A pass in which no room was
// skipped has given every thread that existed before migration 78 its rows
// (newer threads get them when they are written), so the job writes the
// marker row communication_thread_backfill(1) and stops. The cursor lives in
// memory: a restart only starts a new pass.
//
// Until the marker exists, readers stay correct: loadThreadStates derives a
// thread without a row from its messages (summary, implicit follow, unread),
// and the thread list, which can only list rows, answers complete=false.

const (
	threadBackfillBatch = 200
	// threadBackfillRoomChunk bounds the roots built under one room lock, so
	// a send to that room waits at most for one short transaction.
	threadBackfillRoomChunk = 50
	// threadBackfillLockWait is how long a retry pass waits for a room that
	// the previous pass found busy.
	threadBackfillLockWait = 2 * time.Second
	// threadBackfillTick bounds one worker run: consecutive batches, each
	// with short per-room transactions, until the roots run out or the tick
	// is spent.
	threadBackfillTick = 1500 * time.Millisecond
	// threadBackfillIndexWait is how often a waiting job checks the index.
	threadBackfillIndexWait = time.Minute
	threadRepliesIndex      = "communication_message_thread_replies"
)

// threadBackfillPass is the state of the current pass ("" cursor and
// !active between passes).
type threadBackfillPass struct {
	active              bool
	company, room, root string
	skipped             int
	// skippedRooms are this pass's busy rooms; retry the previous pass's,
	// which this pass waits for (briefly) instead of skipping.
	skippedRooms, retry map[string]bool
}

// threadsBackfilled reports whether every thread from before migration 78
// has its rows (the marker row exists). Once true it stays true.
func (s *Server) threadsBackfilled(ctx context.Context) bool {
	if s.threadsDone.Load() {
		return true
	}
	var n int64
	if e := s.db.WithContext(ctx).Model(&CommunicationThreadBackfill{}).Where("id = ?", 1).Count(&n).Error; e == nil && n > 0 {
		s.threadsDone.Store(true)
	}
	return s.threadsDone.Load()
}

// RunThreadBackfillFor runs backfill batches until the threads run out, the
// job has to wait, or budget has elapsed, and returns how many threads it
// built.
func (s *Server) RunThreadBackfillFor(ctx context.Context, budget time.Duration) (int, error) {
	started, total := time.Now(), 0
	for {
		n, more, e := s.RunThreadBackfill(ctx, threadBackfillBatch)
		total += n
		if e != nil || !more || time.Since(started) >= budget || ctx.Err() != nil {
			return total, e
		}
	}
}

// BackfillThreads runs the thread backfill to completion on db: for an
// operator (cmd/migrate -thread-backfill, after the online indexes are
// built) and for AutoMigrate databases. It is safe while the application
// and its workers run. progress, if set, is called after every batch with
// the threads built so far.
func BackfillThreads(ctx context.Context, db *gorm.DB, progress func(written int)) (int, error) {
	if db == nil {
		return 0, errors.New("database is required")
	}
	s := &Server{db: db}
	if db.Dialector.Name() == "postgres" {
		state, e := migrations.OnlineIndexState(ctx, db)
		if e != nil {
			return 0, e
		}
		if !state[threadRepliesIndex] {
			return 0, errors.New("the index " + threadRepliesIndex + " is missing: build the online indexes first (cmd/migrate)")
		}
	}
	total := 0
	for !s.threadsBackfilled(ctx) {
		n, more, e := s.RunThreadBackfill(ctx, threadBackfillBatch)
		total += n
		if e != nil {
			return total, e
		}
		if progress != nil {
			progress(total)
		}
		if !more && !s.threadsBackfilled(ctx) {
			// Rooms were busy during the pass: let them commit, then pass again.
			select {
			case <-ctx.Done():
				return total, ctx.Err()
			case <-time.After(time.Second):
			}
		}
	}
	return total, nil
}

// RunThreadBackfill builds the rows of up to limit thread roots and returns
// how many it built and whether the pass continues.
func (s *Server) RunThreadBackfill(ctx context.Context, limit int) (int, bool, error) {
	if limit < 1 {
		limit = threadBackfillBatch
	}
	if s.threadsBackfilled(ctx) {
		return 0, false, nil
	}
	postgres := s.db.Dialector.Name() == "postgres"
	if postgres && !s.threadIndexReady.Load() {
		if time.Since(time.Unix(0, s.threadBackfillCheck.Load())) < threadBackfillIndexWait {
			return 0, false, nil
		}
		s.threadBackfillCheck.Store(time.Now().UnixNano())
		state, e := migrations.OnlineIndexState(ctx, s.db)
		if e != nil || !state[threadRepliesIndex] {
			return 0, false, e
		}
		s.threadIndexReady.Store(true)
	}
	s.threadBackfillMu.Lock()
	defer s.threadBackfillMu.Unlock()
	p := &s.threadBackfillPass
	if !p.active {
		*p = threadBackfillPass{active: true, skippedRooms: map[string]bool{}, retry: p.retry}
	}
	var keys []struct {
		CompanyID      string
		ConversationID string
		ReplyToID      string
	}
	if e := s.db.WithContext(ctx).Raw(`SELECT DISTINCT company_id, conversation_id, reply_to_id FROM messages
WHERE reply_to_id <> '' AND (company_id, conversation_id, reply_to_id) > (?, ?, ?)
ORDER BY company_id, conversation_id, reply_to_id LIMIT ?`, p.company, p.room, p.root, limit).Scan(&keys).Error; e != nil {
		return 0, false, e
	}
	type roomKey struct{ company, room string }
	byRoom := map[roomKey][]string{}
	order := []roomKey{}
	for _, k := range keys {
		key := roomKey{k.CompanyID, k.ConversationID}
		if byRoom[key] == nil {
			order = append(order, key)
		}
		byRoom[key] = append(byRoom[key], k.ReplyToID)
	}
	written := 0
	for _, key := range order {
		var have []string
		if e := s.db.WithContext(ctx).Model(&CommunicationThread{}).Where("company_id = ? AND root_id IN ?", key.company, byRoom[key]).Pluck("root_id", &have).Error; e != nil {
			return written, false, e
		}
		filled := map[string]bool{}
		for _, id := range have {
			filled[id] = true
		}
		missing := []string{}
		for _, id := range byRoom[key] {
			if !filled[id] {
				missing = append(missing, id)
			}
		}
		if len(missing) == 0 {
			continue
		}
		// Live top-level roots in this room only: a removed root, a reply or
		// a message elsewhere has no thread here.
		var roots []Message
		if e := s.db.WithContext(ctx).Where("company_id = ? AND conversation_id = ? AND id IN ? AND removed = ? AND reply_to_id = ''", key.company, key.room, missing, false).Order("id").Find(&roots).Error; e != nil {
			return written, false, e
		}
		if len(roots) == 0 {
			continue
		}
		for start := 0; start < len(roots); start += threadBackfillRoomChunk {
			wait := p.retry[key.company+"/"+key.room]
			n, busy, e := s.backfillRoomThreads(ctx, key.company, key.room, roots[start:min(start+threadBackfillRoomChunk, len(roots))], postgres, wait)
			written += n
			if e != nil {
				return written, false, e
			}
			if busy {
				p.skipped++
				p.skippedRooms[key.company+"/"+key.room] = true
			}
		}
	}
	if len(keys) == limit {
		last := keys[len(keys)-1]
		p.company, p.room, p.root = last.CompanyID, last.ConversationID, last.ReplyToID
		return written, true, nil
	}
	// The pass is over. Without a skipped room every thread has its rows.
	clean := p.skipped == 0
	*p = threadBackfillPass{retry: p.skippedRooms}
	if clean {
		if e := s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&CommunicationThreadBackfill{ID: 1, CompletedAt: nowString()}).Error; e != nil {
			return written, false, e
		}
		s.threadsDone.Store(true)
	}
	return written, false, nil
}

// backfillRoomThreads builds the rows of roots (one room) in one transaction
// under the room row lock; busy is true when another transaction held it
// (SKIP LOCKED), or, when wait is set, still held it after
// threadBackfillLockWait.
func (s *Server) backfillRoomThreads(ctx context.Context, cid, room string, roots []Message, postgres, wait bool) (written int, busy bool, err error) {
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("company_id = ? AND id = ?", cid, room)
		if postgres && wait {
			if e := tx.Exec(fmt.Sprintf("SET LOCAL lock_timeout = '%dms'", threadBackfillLockWait.Milliseconds())).Error; e != nil {
				return e
			}
			q = q.Clauses(clause.Locking{Strength: "UPDATE"})
		} else if postgres {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		var c Conversation
		if e := q.First(&c).Error; e != nil {
			if lockTimedOut(e) {
				return errThreadRoomBusy
			}
			if e != gorm.ErrRecordNotFound {
				return e
			}
			var exists int64
			if e := tx.Model(&Conversation{}).Where("company_id = ? AND id = ?", cid, room).Count(&exists).Error; e != nil {
				return e
			}
			busy = exists > 0
			return nil
		}
		// Roots written live since the batch was read already have a row.
		ids := make([]string, 0, len(roots))
		for _, root := range roots {
			ids = append(ids, root.ID)
		}
		var have []string
		if e := tx.Model(&CommunicationThread{}).Where("company_id = ? AND root_id IN ?", cid, ids).Pluck("root_id", &have).Error; e != nil {
			return e
		}
		filled := map[string]bool{}
		for _, id := range have {
			filled[id] = true
		}
		todo := []Message{}
		for _, root := range roots {
			if !filled[root.ID] {
				todo = append(todo, root)
			}
		}
		facts, e := loadThreadFacts(tx, cid, room, todo)
		if e != nil {
			return e
		}
		// Under the room lock no reply can arrive, so the rows are exactly
		// what storeThreadFacts would create for a new thread, written in a
		// few statements to keep the lock short.
		now := nowString()
		threads := []CommunicationThread{}
		follows := []CommunicationThreadFollow{}
		for _, root := range todo {
			f := facts[root.ID]
			if f.replyCount == 0 {
				continue // only removed replies: not a thread (as loadThreadStates)
			}
			t := f.summary(cid)
			t.UpdatedAt = now
			threads = append(threads, t)
			follows = append(follows, f.followRows(cid, now)...)
		}
		if len(threads) == 0 {
			return nil
		}
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&threads, 200).Error; e != nil {
			return e
		}
		if len(follows) > 0 {
			if e := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&follows, 500).Error; e != nil {
				return e
			}
		}
		written = len(threads)
		return nil
	})
	if errors.Is(err, errThreadRoomBusy) {
		return 0, true, nil
	}
	if err != nil {
		written = 0
	}
	return written, busy, err
}

// errThreadRoomBusy rolls back a room transaction whose lock wait timed out.
var errThreadRoomBusy = errors.New("thread backfill: room busy")

// lockTimedOut reports PostgreSQL's lock_not_available (lock_timeout).
func lockTimedOut(e error) bool {
	return e != nil && strings.Contains(e.Error(), "SQLSTATE 55P03")
}
