package platform

import (
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

func (s *Server) notificationHistoryRoutes() {
	s.route("GET /api/companies/{cid}/notifications", s.notificationHistory)
}

func notificationReadQuery(db *gorm.DB, a *access) *gorm.DB {
	tasks := taskReadQuery(db, a).Select("id")
	expenses := expenseReadQuery(db, a).Select("id")
	return db.Model(&Notification{}).Where("company_id = ? AND user_id = ?", a.Company.ID, a.User.ID).
		Where("((expense_id <> '' AND expense_id IN (?)) OR (COALESCE(expense_id, '') = '' AND (task_id = '' OR task_id IN (?))))", expenses, tasks)
}

type notificationCounts struct {
	Total  int64
	Unread int64
}

func countNotifications(q *gorm.DB) (notificationCounts, error) {
	var counts notificationCounts
	err := q.Where(notificationClock+" <= ?", strings.TrimSuffix(nowString(), "Z")).
		Select("COUNT(*) AS total, COALESCE(SUM(CASE WHEN read = false THEN 1 ELSE 0 END), 0) AS unread").Scan(&counts).Error
	return counts, err
}

// UTC RFC3339Nano timestamps omit zero fractional seconds. Removing the
// suffix preserves chronological order for those timestamps as well.
const notificationClock = "RTRIM(created_at, 'Z')"

func notificationSnapshotBasis(a *access) string {
	return payloadHash([]string{accessBasis(a), "notification-history"})
}

func notificationSnapshot(a *access, raw string) (string, error) {
	c, err := decodeReadCursor(raw, notificationSnapshotBasis(a))
	if err != nil {
		return "", err
	}
	when, err := time.Parse(time.RFC3339Nano, c.Created)
	if err != nil || c.ID != "snapshot" || when.After(time.Now()) {
		return "", invalid("Invalid notification snapshot.")
	}
	return strings.TrimSuffix(when.UTC().Format(time.RFC3339Nano), "Z"), nil
}

func (s *Server) notificationHistory(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	limit, err := pageLimit(r)
	if err != nil {
		return err
	}
	query := r.URL.Query()
	filter := query.Get("filter")
	if !in(filter, "", "all", "unread") {
		return invalid("Choose all updates or unread updates.")
	}
	snapshot := query.Get("snapshot")
	if snapshot == "" {
		snapshot = encodeReadCursor(readCursor{Basis: notificationSnapshotBasis(a), Created: nowString(), ID: "snapshot"})
	}
	cutoff, err := notificationSnapshot(a, snapshot)
	if err != nil {
		return err
	}
	basis := payloadHash([]string{snapshot, filter})
	rows := []Notification{}
	err = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		q := notificationReadQuery(tx, a).Where(notificationClock+" <= ?", cutoff)
		if filter == "unread" {
			q = q.Where("read = ?", false)
		}
		if raw := query.Get("cursor"); raw != "" {
			c, err := decodeReadCursor(raw, basis)
			if err != nil {
				return err
			}
			q = q.Where("("+notificationClock+" < ? OR ("+notificationClock+" = ? AND id < ?))", c.Created, c.Created, c.ID)
		}
		return q.Order(notificationClock + " DESC, id DESC").Limit(limit + 1).Find(&rows).Error
	})
	if err != nil {
		return err
	}
	next := ""
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		next = encodeReadCursor(readCursor{Basis: basis, Created: strings.TrimSuffix(last.CreatedAt, "Z"), ID: last.ID})
	}
	return respond(w, 200, map[string]any{"items": rows, "nextCursor": next, "snapshot": snapshot})
}
