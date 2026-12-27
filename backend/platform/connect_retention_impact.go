package platform

import (
	"time"

	"gorm.io/gorm"
)

// T051.02: what a policy change or a released hold would delete. The counts
// name no room, person or content.

// retentionImpact is one line of "this would be deleted".
type retentionImpact struct {
	Kind   string `json:"kind"`
	Label  string `json:"label"`
	Count  int64  `json:"count"`
	Oldest string `json:"oldest,omitempty"`
}

// retentionChange is a set of rooms that move from one retention to another.
// rooms nil: every room of the company without a policy row of its own.
type retentionChange struct {
	rooms    []string
	from, to effectiveRetention
}

func (c retentionChange) shortens() bool {
	for _, class := range []retentionClass{retainMessages, retainFiles, retainRecordings, retainTranscripts} {
		if c.to.days(class) < c.from.days(class) {
			return true
		}
	}
	return false
}

// impactDays is how long a content type really survives: a file never
// outlives the message it was shared in.
func (src retentionSource) impactDays(r effectiveRetention) int {
	if src.Class == retainFiles {
		return min(src.days(r), r.Messages.Days)
	}
	return src.days(r)
}

// scope limits q to the rooms of a change.
func (c retentionChange) scope(q *gorm.DB, src retentionSource, companyID string) *gorm.DB {
	q = q.Where(src.Table+".company_id=?", companyID)
	if c.rooms == nil {
		return q.Where("NOT EXISTS (SELECT 1 FROM connect_room_policies rp WHERE rp.conversation_id=" + src.Table + ".conversation_id)")
	}
	return q.Where(src.Table+".conversation_id IN ?", c.rooms)
}

// retentionImpactOf counts what the changes would delete that the current
// policy would still keep. Held content is not counted: it stays.
func (s *Server) retentionImpactOf(tx *gorm.DB, companyID string, changes []retentionChange, now time.Time) ([]retentionImpact, error) {
	out := []retentionImpact{}
	for _, src := range s.retentionKinds() {
		line := retentionImpact{Kind: src.Kind, Label: src.Label}
		for _, c := range changes {
			from, to := src.impactDays(c.from), src.impactDays(c.to)
			managed := src.Applies == nil || src.Applies(c.to)
			if src.Unexpired == nil && to >= from || !managed && to >= from {
				continue
			}
			free, args := src.notHeld("")
			q := c.scope(src.Live(tx), src, companyID).Where(src.Age+"<?", src.cutoff(now, to)).Where(free, args...)
			if src.Unexpired != nil {
				sql, args := src.Unexpired(now)
				q = q.Where(sql, args...)
			} else {
				q = q.Where(src.Age+">=?", src.cutoff(now, from))
			}
			if e := line.add(q, src); e != nil {
				return nil, e
			}
		}
		out = append(out, line)
	}
	return out, nil
}

// add counts q into the line and keeps the oldest day.
func (l *retentionImpact) add(q *gorm.DB, src retentionSource) error {
	base := q.Session(&gorm.Session{})
	var n int64
	if e := base.Count(&n).Error; e != nil || n == 0 {
		return e
	}
	l.Count += n
	day := ""
	if src.TextAge {
		var oldest []string
		if e := base.Order(src.Age).Limit(1).Pluck(src.Age, &oldest).Error; e != nil {
			return e
		}
		if len(oldest) == 1 && len(oldest[0]) >= 10 {
			day = oldest[0][:10]
		}
	} else {
		var oldest []time.Time
		if e := base.Order(src.Age).Limit(1).Pluck(src.Age, &oldest).Error; e != nil {
			return e
		}
		if len(oldest) == 1 {
			day = oldest[0].UTC().Format("2006-01-02")
		}
	}
	if day != "" && (l.Oldest == "" || day < l.Oldest) {
		l.Oldest = day
	}
	return nil
}

func impactTotal(lines []retentionImpact) int64 {
	var n int64
	for _, l := range lines {
		n += l.Count
	}
	return n
}

// companyRetentionChanges maps a new company policy onto its rooms: one
// change for every room without a policy row, and one per distinct
// retention for rooms that override part of it.
func (s *Server) companyRetentionChanges(tx *gorm.DB, from, to ConnectCompanyPolicy) ([]retentionChange, error) {
	var rows []ConnectRoomPolicy
	if e := tx.Where("company_id=?", from.CompanyID).Order("conversation_id").Find(&rows).Error; e != nil {
		return nil, e
	}
	out := []retentionChange{{from: s.resolveRetention(from, ConnectRoomPolicy{}), to: s.resolveRetention(to, ConnectRoomPolicy{})}}
	type pair struct{ from, to effectiveRetention }
	groups := map[pair][]string{}
	for _, row := range rows {
		p := pair{s.resolveRetention(from, row), s.resolveRetention(to, row)}
		groups[p] = append(groups[p], row.ConversationID)
	}
	const chunk = 500
	for p, rooms := range groups {
		for len(rooms) > 0 {
			n := min(chunk, len(rooms))
			out = append(out, retentionChange{rooms: rooms[:n], from: p.from, to: p.to})
			rooms = rooms[n:]
		}
	}
	return out, nil
}

// holdImpact counts expired rows under a hold: those no other active hold
// keeps, which releasing it lets the jobs delete, or (protected) those
// another hold still keeps.
func (s *Server) holdImpact(tx *gorm.DB, hold ConnectRetentionHold, now time.Time, protected bool) ([]retentionImpact, error) {
	out := []retentionImpact{}
	var changes []retentionChange
	if hold.ConversationID != "" {
		r, e := s.roomRetention(tx, hold.CompanyID, hold.ConversationID)
		if e != nil {
			return nil, e
		}
		changes = []retentionChange{{rooms: []string{hold.ConversationID}, to: r}}
	} else {
		company, e := companyPolicy(tx, hold.CompanyID)
		if e != nil {
			return nil, e
		}
		if changes, e = s.companyRetentionChanges(tx, company, company); e != nil {
			return nil, e
		}
	}
	for _, src := range s.retentionKinds() {
		if hold.Kind != "" && !in(hold.Kind, src.holdKinds()...) {
			continue
		}
		line := retentionImpact{Kind: src.Kind, Label: src.Label}
		for _, c := range changes {
			others, args := src.notHeld(hold.ID)
			if protected {
				others, args = src.held(hold.ID)
			}
			q := c.scope(src.Live(tx), src, hold.CompanyID).Where(others, args...)
			cutoff := src.cutoff(now, src.impactDays(c.to))
			if src.Unexpired != nil {
				// Files also end when their stamp passed.
				sql, args := src.Unexpired(now)
				if src.Applies == nil || src.Applies(c.to) {
					q = q.Where("("+src.Age+"<? OR NOT ("+sql+"))", append([]any{cutoff}, args...)...)
				} else {
					q = q.Where("NOT ("+sql+")", args...)
				}
			} else {
				q = q.Where(src.Age+"<?", cutoff)
			}
			if hold.ItemID != "" {
				q = q.Where(src.id()+"=?", hold.ItemID)
			}
			if e := line.add(q, src); e != nil {
				return nil, e
			}
		}
		out = append(out, line)
	}
	return out, nil
}
