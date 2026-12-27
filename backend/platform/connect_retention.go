package platform

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T051.02: one retention job for every kind of Connect content.
//
// A content type takes part by adding one retentionSource to
// retentionSources: which rows still hold content, how old a row is, and how
// to purge one row. The job, the per-room cutoffs, holds, retries, the ledger
// and the "what would be deleted" count all come from here.
//
// How one run works (RunRetention):
//   - It walks the rooms in key order from a stored position, a page at a
//     time, and resolves each room's own retention (room, company, default).
//   - A room with expired rows loses at most a batch per content type, then
//     the walk moves on: a large backlog in one room, company or content
//     type never keeps another one waiting. The walk starts over while the
//     run still has budget and some room has more to delete.
//   - Each row is purged in its own short transaction that locks the room,
//     reads the policy and the holds again and re-checks the row, so a longer
//     retention or a new hold always wins over a purge that has not committed.
//   - A failing row backs off alone. Deletion is an obligation, so it is
//     reported as dead-lettered but never given up.
//   - The position is stored, so another replica or a restarted process
//     continues where the last run stopped. A lease keeps it to one runner.

// retentionItem names one row of one room. Cutoff is the age limit this
// purge was decided with: a purge that removes more than the one row (every
// row of a meeting, say) must still spare what is newer.
type retentionItem struct {
	ID, CompanyID, ConversationID string
	Cutoff                        time.Time
}

// retentionSource is one content type.
type retentionSource struct {
	// Kind is the stable name (holds, ledger, job failures): [a-z_], at most
	// 29 characters. Label is what an administrator reads.
	Kind, Label string
	// HeldWith names another kind whose holds keep this one too (guest names
	// belong to the meeting chat).
	HeldWith string
	Class    retentionClass
	// Table holds the rows (id, company_id, conversation_id) and Live selects
	// the ones that still hold content, joined as Age needs.
	Table string
	Live  func(db *gorm.DB) *gorm.DB
	// Ready, when set, is one more condition of the purge itself. The impact
	// count does not use it: it tells what a change would delete in the end.
	Ready func(db *gorm.DB, now time.Time) *gorm.DB
	// IDExpr replaces Table.id for a table without an id column (at most 80
	// characters, unique per item).
	IDExpr string
	// Age is the SQL expression the cutoff is compared with. TextAge: it is
	// the first 19 characters of an RFC 3339 text, otherwise a timestamp.
	Age     string
	TextAge bool
	// Days, when set, replaces the class's retention (a fixed housekeeping
	// period, or the shorter of two).
	Days func(effectiveRetention) int
	// Applies, when set, limits the source to rooms where it returns true.
	Applies func(effectiveRetention) bool
	// Unexpired, when set, replaces "still within its current retention" in
	// the impact count (files carry their own expiry stamp).
	Unexpired func(now time.Time) (string, []any)
	// Quiet sources are housekeeping: no ledger row and no impact line.
	Quiet bool
	// Purge removes the content of one row. The room is locked and the row
	// was re-checked in this transaction. It must not do storage IO.
	Purge func(tx *gorm.DB, item retentionItem, c Conversation) error
	// After runs once the purge committed (stored bytes).
	After func(ctx context.Context, item retentionItem) error
}

func (src retentionSource) cutoff(now time.Time, days int) any {
	at := now.UTC().AddDate(0, 0, -days)
	if src.TextAge {
		// created_at is RFC3339Nano text, whose fraction has variable width, so
		// a plain text comparison mis-orders values within one second ('Z'
		// sorts after '.'). Compare the fixed-width seconds prefix instead.
		return at.Format("2006-01-02T15:04:05")
	}
	return at
}

func (src retentionSource) id() string {
	if src.IDExpr != "" {
		return src.IDExpr
	}
	return src.Table + ".id"
}

func (src retentionSource) days(r effectiveRetention) int {
	if src.Days != nil {
		return src.Days(r)
	}
	return r.days(src.Class)
}

func (src retentionSource) job() string { return "retention_" + src.Kind }

// notHeld matches rows no active hold covers (except leaves one hold out).
func (src retentionSource) notHeld(except string) (string, []any) {
	held, args := src.held(except)
	return "NOT " + held, args
}

// holdKinds are the hold kinds that keep this content type.
func (src retentionSource) holdKinds() []string {
	if src.HeldWith != "" {
		return []string{src.Kind, src.HeldWith}
	}
	return []string{src.Kind}
}

func (src retentionSource) held(except string) (string, []any) {
	return activeHoldSQL(src.Table+".company_id", src.Table+".conversation_id", src.id(), except, src.holdKinds()...)
}

// retentionBounds limits one run.
type retentionBounds struct {
	rooms int // rooms per page
	batch int // rows per room and content type per visit
	items int // rows per run (checked after each room)
	pages int // pages per run
}

var defaultRetentionBounds = retentionBounds{rooms: 200, batch: 100, items: 500, pages: 50}

const retentionLease = 2 * time.Minute

// retentionSources lists every content type under retention. The content
// types of the Connect 2.0 line (meeting chat, polls, hands, guest names,
// webinars, recordings, board exports, workflow runs) come from
// lineRetentionSources (connect_retention_line.go); a later one (T045
// transcripts) adds its source there. See T051_ADMIN_POLICY_RETENTION.md.
func (s *Server) retentionSources() []retentionSource {
	out := []retentionSource{
		messageRetentionSource(),
		s.fileRetentionSource(),
		scheduledRetentionSource(),
		exportPurposeRetentionSource(),
	}
	out = append(out, s.lineRetentionSources()...)
	return append(out, s.extraRetention...)
}

// retentionKinds lists the content types a hold can name.
func (s *Server) retentionKinds() []retentionSource {
	out := []retentionSource{}
	for _, src := range s.retentionSources() {
		if !src.Quiet {
			out = append(out, src)
		}
	}
	return out
}

// RunRetention is the retention job (one run).
func (s *Server) RunRetention(ctx context.Context, now time.Time) (int, error) {
	return s.sweepRetention(ctx, now, "retention", s.retentionSources())
}

// RunMessageRetention purges expired messages (and export purposes) only.
func (s *Server) RunMessageRetention(ctx context.Context) (int, error) {
	return s.sweepRetention(ctx, time.Now().UTC(), "messages", []retentionSource{messageRetentionSource(), exportPurposeRetentionSource()})
}

// claimRetention takes the lease of a sweep and returns its position.
func (s *Server) claimRetention(ctx context.Context, id, token string) (string, bool, error) {
	now := time.Now().UTC()
	if e := s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectRetentionCursor{ID: id, UpdatedAt: now}).Error; e != nil {
		return "", false, e
	}
	res := s.db.WithContext(ctx).Model(&ConnectRetentionCursor{}).Where("id=? AND (lease_until IS NULL OR lease_until<?)", id, now).
		Updates(map[string]any{"lease_token": token, "lease_until": now.Add(retentionLease), "updated_at": now})
	if res.Error != nil || res.RowsAffected != 1 {
		return "", false, res.Error
	}
	var row ConnectRetentionCursor
	e := s.db.WithContext(ctx).First(&row, "id=?", id).Error
	return row.Position, e == nil, e
}

// releaseRetention stores the position, also during shutdown.
func (s *Server) releaseRetention(ctx context.Context, id, token, position string, sweptAt *time.Time) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	set := map[string]any{"position": position, "lease_token": "", "lease_until": nil, "updated_at": time.Now().UTC()}
	if sweptAt != nil {
		set["swept_at"] = *sweptAt
	}
	return s.db.WithContext(finish).Model(&ConnectRetentionCursor{}).Where("id=? AND lease_token=?", id, token).Updates(set).Error
}

func (s *Server) sweepRetention(ctx context.Context, now time.Time, id string, sources []retentionSource) (count int, e error) {
	bounds := defaultRetentionBounds
	if s.retentionBounds != nil {
		bounds = *s.retentionBounds
	}
	token := newID("lease")
	position, claimed, e := s.claimRetention(ctx, id, token)
	if e != nil || !claimed {
		return 0, e
	}
	var swept *time.Time
	failures := []error{}
	defer func() {
		if r := s.releaseRetention(ctx, id, token, position, swept); r != nil {
			e = errors.Join(e, r)
		}
	}()
	// left: a room still has expired rows after its batch. progress: rows
	// purged since the walk last started over.
	left, progress := false, 0
	for page := 0; page < bounds.pages && ctx.Err() == nil; page++ {
		var rooms []Conversation
		if e := s.db.WithContext(ctx).Select("id", "company_id").Where("id>?", position).Order("id").Limit(bounds.rooms).Find(&rooms).Error; e != nil {
			return count, errors.Join(append(failures, e)...)
		}
		if len(rooms) == 0 {
			at := now.UTC()
			position, swept = "", &at
			if !left || progress == 0 {
				break
			}
			left, progress = false, 0
			continue
		}
		due, e := s.retentionDue(ctx, sources, rooms, now)
		if e != nil {
			return count, errors.Join(append(failures, e)...)
		}
		for _, room := range rooms {
			if ctx.Err() != nil {
				break
			}
			for _, src := range sources {
				if !due[src.Kind][room.ID] {
					continue
				}
				n, more, errs := s.purgeRetentionRoom(ctx, src, room, now, bounds.batch)
				count, progress = count+n, progress+n
				left = left || more
				failures = append(failures, errs...)
			}
			position = room.ID
			if count >= bounds.items {
				return count, errors.Join(failures...)
			}
		}
	}
	return count, errors.Join(failures...)
}

// loadRoomRetention resolves the effective retention of many rooms.
func (s *Server) loadRoomRetention(db *gorm.DB, rooms []Conversation) (map[string]effectiveRetention, error) {
	ids, companies := make([]string, 0, len(rooms)), map[string]bool{}
	for _, r := range rooms {
		ids = append(ids, r.ID)
		companies[r.CompanyID] = true
	}
	cids := make([]string, 0, len(companies))
	for cid := range companies {
		cids = append(cids, cid)
	}
	var companyRows []ConnectCompanyPolicy
	if e := db.Where("company_id IN ?", cids).Find(&companyRows).Error; e != nil {
		return nil, e
	}
	var roomRows []ConnectRoomPolicy
	if e := db.Where("conversation_id IN ?", ids).Find(&roomRows).Error; e != nil {
		return nil, e
	}
	byCompany, byRoom := map[string]ConnectCompanyPolicy{}, map[string]ConnectRoomPolicy{}
	for _, p := range companyRows {
		byCompany[p.CompanyID] = p
	}
	for _, p := range roomRows {
		byRoom[p.ConversationID] = p
	}
	out := make(map[string]effectiveRetention, len(rooms))
	for _, r := range rooms {
		out[r.ID] = s.resolveRetention(byCompany[r.CompanyID], byRoom[r.ID])
	}
	return out, nil
}

// expired narrows Live to rows older than the cutoff that no hold keeps and
// that are not waiting for a retry.
func (src retentionSource) expired(db *gorm.DB, now time.Time, days int) *gorm.DB {
	free, args := src.notHeld("")
	q := src.Live(db)
	if src.Ready != nil {
		q = src.Ready(q, now)
	}
	return q.Where(src.Age+"<?", src.cutoff(now, days)).Where(free, args...).
		Where("NOT EXISTS (SELECT 1 FROM communication_job_failures jf WHERE jf.job=? AND jf.item_id="+src.id()+" AND jf.retry_at>?)", src.job(), now.UTC())
}

// retentionDue finds, with one query per content type and distinct
// retention, the rooms of a page that hold expired rows.
func (s *Server) retentionDue(ctx context.Context, sources []retentionSource, rooms []Conversation, now time.Time) (map[string]map[string]bool, error) {
	db := s.db.WithContext(ctx)
	policies, e := s.loadRoomRetention(db, rooms)
	if e != nil {
		return nil, e
	}
	out := map[string]map[string]bool{}
	for _, src := range sources {
		groups := map[int][]string{}
		for _, r := range rooms {
			p := policies[r.ID]
			if src.Applies == nil || src.Applies(p) {
				groups[src.days(p)] = append(groups[src.days(p)], r.ID)
			}
		}
		found := map[string]bool{}
		for days, ids := range groups {
			var due []string
			if e := src.expired(db, now, days).Where(src.Table+".conversation_id IN ?", ids).Distinct().Pluck(src.Table+".conversation_id", &due).Error; e != nil {
				return nil, e
			}
			for _, id := range due {
				found[id] = true
			}
		}
		out[src.Kind] = found
	}
	return out, nil
}

// purgeRetentionRoom purges at most batch expired rows of one content type in
// one room, oldest first, and reports whether the batch was full.
func (s *Server) purgeRetentionRoom(ctx context.Context, src retentionSource, room Conversation, now time.Time, batch int) (int, bool, []error) {
	policy, e := s.roomRetention(s.db.WithContext(ctx), room.CompanyID, room.ID)
	if e != nil {
		return 0, false, []error{e}
	}
	var ids []string
	if e := src.expired(s.db.WithContext(ctx), now, src.days(policy)).Where(src.Table+".company_id=? AND "+src.Table+".conversation_id=?", room.CompanyID, room.ID).
		Order(src.Age+","+src.id()).Limit(batch).Pluck(src.id(), &ids).Error; e != nil {
		return 0, false, []error{e}
	}
	count := 0
	failures := []error{}
	for _, id := range ids {
		if ctx.Err() != nil {
			break
		}
		item := retentionItem{ID: id, CompanyID: room.CompanyID, ConversationID: room.ID}
		bounded, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		purged, e := s.purgeRetentionItem(bounded, src, item, now)
		if e == nil && purged && src.After != nil {
			// A failed byte delete leaves purged bytes that the reconcile pass
			// of the store removes; access already ended with the commit.
			if after := src.After(bounded, item); after != nil {
				failures = append(failures, after)
			}
		}
		cancel()
		if e != nil {
			failures = append(failures, e)
			if r := s.recordJobFailure(ctx, src.job(), id, room.CompanyID, e, now.UTC()); r != nil {
				failures = append(failures, r)
			}
			continue
		}
		if purged {
			count++
		}
	}
	if count > 0 && !src.Quiet {
		if e := s.recordRetentionLedger(ctx, src.Kind, room, now, count); e != nil {
			failures = append(failures, e)
		}
	}
	return count, len(ids) == batch, failures
}

// purgeRetentionItem re-decides under the room lock and purges one row. Lock
// order: company reference (a first policy row names the company), room, then
// company policy (shared; a change of the company policy or a company-wide
// hold takes it for update).
func (s *Server) purgeRetentionItem(ctx context.Context, src retentionSource, item retentionItem, now time.Time) (bool, error) {
	purged := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := lockCompanyReference(tx, item.CompanyID); e != nil {
			return e
		}
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", item.CompanyID, item.ConversationID).Error; e != nil {
			return e
		}
		if e := shareCompanyPolicy(tx, item.CompanyID); e != nil {
			return e
		}
		r, e := s.roomRetention(tx, item.CompanyID, item.ConversationID)
		if e != nil {
			return e
		}
		if src.Applies != nil && !src.Applies(r) {
			return nil
		}
		var still int64
		if e := src.expired(tx, now, src.days(r)).Where(src.Table+".company_id=? AND "+src.id()+"=?", item.CompanyID, item.ID).Count(&still).Error; e != nil || still == 0 {
			return e
		}
		item.Cutoff = now.UTC().AddDate(0, 0, -src.days(r))
		if e := src.Purge(tx, item, c); e != nil {
			return e
		}
		purged = true
		return tx.Where("job=? AND item_id=?", src.job(), item.ID).Delete(&CommunicationJobFailure{}).Error
	})
	return purged && e == nil, e
}

func (s *Server) recordRetentionLedger(ctx context.Context, kind string, room Conversation, now time.Time, n int) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	row := ConnectRetentionLedger{CompanyID: room.CompanyID, ConversationID: room.ID, Kind: kind, Day: now.UTC().Format("2006-01-02"), Purged: int64(n), UpdatedAt: time.Now().UTC()}
	return s.db.WithContext(finish).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "company_id"}, {Name: "conversation_id"}, {Name: "kind"}, {Name: "day"}},
		DoUpdates: clause.Assignments(map[string]any{"purged": gorm.Expr("connect_retention_ledger.purged + ?", n), "updated_at": row.UpdatedAt}),
	}).Create(&row).Error
}
