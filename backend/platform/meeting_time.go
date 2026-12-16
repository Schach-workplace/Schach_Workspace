package platform

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

// T036.01: meeting time. A meeting stores the organizer's IANA zone and the
// wall time they chose; every occurrence stores that wall time and the UTC
// instant it resolves to. Recurrence expands in wall time (civil dates, no
// zone arithmetic), and each wall time is then resolved once, here.
//
// The resolution rule is shared with both clients
// (shared/communication/meetings.ts, resolveWallTime) and pinned by
// shared/communication/meetingTime.vectors.json:
//
//   - a wall time that exists once resolves to that instant ("exact");
//   - a wall time inside a DST gap does not exist; it is read with the UTC
//     offset in effect before the gap, i.e. moved forward by the gap
//     ("gap_shifted": 02:30 on a New York spring-forward day is 03:30 EDT);
//   - a wall time inside a DST fold exists twice; the first (earlier) instant
//     is used ("fold_first": 01:30 on a New York fall-back day is 01:30 EDT).
//
// This is RFC 5545 section 3.3.5, so calendar clients that import the ICS
// export expand the same instants.

// wallTime is a civil date and time of day without a zone (minute precision).
type wallTime struct {
	Year         int
	Month        time.Month
	Day          int
	Hour, Minute int
}

const wallTimeLayout = "2006-01-02T15:04"

var wallTimePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$`)

// parseWallTime accepts exactly YYYY-MM-DDTHH:MM for years 2000-2200 (older
// years only for the shared historical vectors, read through the same path).
func parseWallTime(v string) (wallTime, bool) {
	if !wallTimePattern.MatchString(v) {
		return wallTime{}, false
	}
	t, e := time.Parse(wallTimeLayout, v)
	if e != nil || t.Format(wallTimeLayout) != v || t.Year() < 1900 || t.Year() > 2200 {
		return wallTime{}, false
	}
	return wallFrom(t), true
}

func wallFrom(t time.Time) wallTime {
	return wallTime{t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute()}
}

// naive is the wall time read as if it were UTC (used only for civil-date
// arithmetic and as the starting point of resolution).
func (w wallTime) naive() time.Time {
	return time.Date(w.Year, w.Month, w.Day, w.Hour, w.Minute, 0, 0, time.UTC)
}

func (w wallTime) String() string { return w.naive().Format(wallTimeLayout) }

// date is the civil date part, YYYY-MM-DD.
func (w wallTime) date() string { return w.naive().Format("2006-01-02") }

// Resolution outcomes, shared with the clients.
const (
	wallExact      = "exact"
	wallGapShifted = "gap_shifted"
	wallFoldFirst  = "fold_first"
)

func zoneOffset(t time.Time, zone *time.Location) int {
	_, offset := t.In(zone).Zone()
	return offset
}

// resolveWallTime maps a wall time in zone to one UTC instant. The candidate
// offsets are those in effect a day before and a day after the naive instant
// (no zone has an offset beyond ±14h, so any transition near the wall time
// lies between them); a candidate is valid when the instant it yields really
// has that offset. Two transitions within 48 hours are not modelled (no
// current zone has them).
func resolveWallTime(w wallTime, zone *time.Location) (time.Time, string) {
	naive := w.naive()
	before := zoneOffset(naive.Add(-24*time.Hour), zone)
	after := zoneOffset(naive.Add(24*time.Hour), zone)
	offsets := []int{before}
	if after != before {
		offsets = append(offsets, after)
	}
	valid := []time.Time{}
	for _, offset := range offsets {
		at := naive.Add(-time.Duration(offset) * time.Second)
		if zoneOffset(at, zone) == offset {
			valid = append(valid, at)
		}
	}
	switch len(valid) {
	case 0:
		return naive.Add(-time.Duration(before) * time.Second), wallGapShifted
	case 1:
		return valid[0], wallExact
	}
	if valid[1].Before(valid[0]) {
		return valid[1], wallFoldFirst
	}
	return valid[0], wallFoldFirst
}

var meetingZonePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_+\-]*(/[A-Za-z0-9_+\-]+)*$`)

// loadMeetingZone accepts an IANA zone name known to the server's tzdata.
// "Local" and empty names are refused: a meeting never depends on the
// server's own zone.
func loadMeetingZone(name string) (*time.Location, error) {
	if name == "" || len(name) > 64 || name == "Local" || !meetingZonePattern.MatchString(name) {
		return nil, invalid("Choose a valid IANA time zone.")
	}
	zone, e := time.LoadLocation(name)
	if e != nil {
		return nil, invalid("Choose a valid IANA time zone.")
	}
	return zone, nil
}

// Recurrence limits. A series is materialized in full, so it is bounded.
const (
	maxMeetingOccurrences = 200
	maxMeetingSpanDays    = 731 // two years
)

var meetingWeekdays = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"}

func weekdayCode(d time.Weekday) string { return meetingWeekdays[(int(d)+6)%7] }

// meetingRecurrence is the supported RRULE subset: FREQ DAILY, WEEKLY (with
// BYDAY, WKST=MO) or MONTHLY (on the first date's day of the month), an
// INTERVAL, and exactly one end: COUNT or UNTIL (a local date, inclusive).
type meetingRecurrence struct {
	Frequency string   `json:"frequency"`
	Interval  int      `json:"interval"`
	ByDay     []string `json:"byDay,omitempty"`
	Count     int      `json:"count,omitempty"`
	Until     string   `json:"until,omitempty"`
}

// normalize validates r against the first wall time and puts BYDAY in
// canonical Monday-first order (a weekly rule without days repeats on the
// first date's weekday).
func (r *meetingRecurrence) normalize(start wallTime) error {
	if !in(r.Frequency, "daily", "weekly", "monthly") {
		return invalid("Choose a daily, weekly or monthly frequency.")
	}
	if r.Interval < 1 || r.Interval > 30 {
		return invalid("Choose a repeat interval from 1 to 30.")
	}
	if (r.Count > 0) == (r.Until != "") {
		return invalid("Choose exactly one end for the series: a number of meetings or a last date.")
	}
	if r.Count < 0 || r.Count > maxMeetingOccurrences {
		return invalid(fmt.Sprintf("A series can have at most %d meetings.", maxMeetingOccurrences))
	}
	if r.Until != "" {
		until, e := time.Parse("2006-01-02", r.Until)
		if e != nil || until.Format("2006-01-02") != r.Until {
			return invalid("Choose a valid last date (until).")
		}
		first, _ := time.Parse("2006-01-02", start.date())
		if until.Before(first) {
			return invalid("The last date (until) must not be before the first meeting.")
		}
		if until.Sub(first) > maxMeetingSpanDays*24*time.Hour {
			return invalid("A series can span at most 2 years.")
		}
	}
	if r.Frequency != "weekly" {
		if len(r.ByDay) > 0 {
			return invalid("Weekdays can only be chosen for a weekly series.")
		}
		return nil
	}
	if len(r.ByDay) == 0 {
		r.ByDay = []string{weekdayCode(start.naive().Weekday())}
	}
	seen := map[string]bool{}
	for _, d := range r.ByDay {
		if !in(d, meetingWeekdays...) {
			return invalid("Choose weekdays from MO to SU.")
		}
		seen[d] = true
	}
	r.ByDay = r.ByDay[:0]
	for _, d := range meetingWeekdays {
		if seen[d] {
			r.ByDay = append(r.ByDay, d)
		}
	}
	if !seen[weekdayCode(start.naive().Weekday())] {
		return invalid("The first date must fall on one of the chosen weekdays.")
	}
	return nil
}

// expandRecurrence lists the wall times of a series (nil r: just start). It
// runs on civil dates only, so it is identical in every zone.
func expandRecurrence(start wallTime, r *meetingRecurrence) ([]wallTime, error) {
	if r == nil {
		return []wallTime{start}, nil
	}
	first := start.naive()
	limit := first.AddDate(0, 0, maxMeetingSpanDays)
	until := time.Time{}
	if r.Until != "" {
		u, _ := time.Parse("2006-01-02", r.Until)
		until = time.Date(u.Year(), u.Month(), u.Day(), 23, 59, 59, 0, time.UTC)
	}
	out := []wallTime{}
	add := func(t time.Time) (bool, error) {
		if t.Before(first) {
			return true, nil
		}
		if (!until.IsZero() && t.After(until)) || t.After(limit) || (r.Count > 0 && len(out) == r.Count) {
			return false, nil
		}
		if len(out) == maxMeetingOccurrences {
			return false, invalid(fmt.Sprintf("A series can have at most %d meetings.", maxMeetingOccurrences))
		}
		out = append(out, wallFrom(t))
		return true, nil
	}
	switch r.Frequency {
	case "daily":
		for k := 0; ; k++ {
			more, e := add(first.AddDate(0, 0, k*r.Interval))
			if e != nil {
				return nil, e
			}
			if !more {
				return out, nil
			}
		}
	case "weekly":
		monday := first.AddDate(0, 0, -((int(first.Weekday()) + 6) % 7))
		days := []int{}
		for _, d := range r.ByDay {
			for i, code := range meetingWeekdays {
				if code == d {
					days = append(days, i)
				}
			}
		}
		sort.Ints(days)
		for week := 0; ; week += r.Interval {
			for _, d := range days {
				more, e := add(monday.AddDate(0, 0, week*7+d))
				if e != nil {
					return nil, e
				}
				if !more {
					return out, nil
				}
			}
		}
	case "monthly":
		for k := 0; ; k++ {
			y, m := first.Year(), int(first.Month())-1+k*r.Interval
			candidate := time.Date(y+m/12, time.Month(m%12+1), first.Day(), first.Hour(), first.Minute(), 0, 0, time.UTC)
			if candidate.Day() != first.Day() {
				// RFC 5545: an invalid date (Feb 30) is skipped and not counted.
				if candidate.After(limit) {
					return out, nil
				}
				continue
			}
			more, e := add(candidate)
			if e != nil {
				return nil, e
			}
			if !more {
				return out, nil
			}
		}
	}
	return nil, invalid("Choose a daily, weekly or monthly frequency.")
}

// rrule is the canonical RFC 5545 RRULE value. An UNTIL series ends at the
// UTC instant of its last occurrence (RFC 5545 requires UTC with a TZID
// start), so a client expands exactly the stored occurrences.
func (r meetingRecurrence) rrule(lastStart time.Time) string {
	parts := []string{"FREQ=" + strings.ToUpper(r.Frequency), fmt.Sprintf("INTERVAL=%d", r.Interval)}
	if r.Frequency == "weekly" {
		parts = append(parts, "BYDAY="+strings.Join(r.ByDay, ","), "WKST=MO")
	}
	if r.Count > 0 {
		parts = append(parts, fmt.Sprintf("COUNT=%d", r.Count))
	} else {
		parts = append(parts, "UNTIL="+lastStart.UTC().Format("20060102T150405Z"))
	}
	return strings.Join(parts, ";")
}
