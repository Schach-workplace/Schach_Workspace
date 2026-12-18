package platform

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

// T036.01: the shared wall-time vectors. The web and mobile clients run the
// same file through shared/communication/meetings.cases.ts, so the server and
// both clients resolve every DST gap and fold to the same UTC instant.
type meetingTimeVectors struct {
	Resolve []struct {
		Zone, Local, UTC, Resolution string
	} `json:"resolve"`
	Weekly struct {
		Zone        string            `json:"zone"`
		Start       string            `json:"start"`
		Recurrence  meetingRecurrence `json:"recurrence"`
		Viewer      string            `json:"viewer"`
		Occurrences []struct {
			Local       string `json:"local"`
			UTC         string `json:"utc"`
			ViewerLocal string `json:"viewerLocal"`
		} `json:"occurrences"`
	} `json:"weekly"`
}

func loadMeetingTimeVectors(t *testing.T) meetingTimeVectors {
	t.Helper()
	raw, e := os.ReadFile("../../shared/communication/meetingTime.vectors.json")
	if e != nil {
		t.Fatal(e)
	}
	var v meetingTimeVectors
	if e := json.Unmarshal(raw, &v); e != nil {
		t.Fatal(e)
	}
	if len(v.Resolve) < 10 {
		t.Fatal("too few shared vectors")
	}
	return v
}

func TestMeetingWallTimeResolvesSharedVectors(t *testing.T) {
	v := loadMeetingTimeVectors(t)
	for _, row := range v.Resolve {
		zone, e := loadMeetingZone(row.Zone)
		if e != nil {
			t.Fatalf("%s: %v", row.Zone, e)
		}
		wall, ok := parseWallTime(row.Local)
		if !ok {
			t.Fatalf("parse %s", row.Local)
		}
		got, resolution := resolveWallTime(wall, zone)
		if got.Format(time.RFC3339) != row.UTC || resolution != row.Resolution {
			t.Errorf("%s %s: got %s %s, want %s %s", row.Zone, row.Local, got.Format(time.RFC3339), resolution, row.UTC, row.Resolution)
		}
		// Deterministic: the same input always resolves the same way.
		again, _ := resolveWallTime(wall, zone)
		if !again.Equal(got) {
			t.Errorf("%s %s: not deterministic", row.Zone, row.Local)
		}
	}
}

func TestMeetingWeeklyAcrossDSTSharedVector(t *testing.T) {
	v := loadMeetingTimeVectors(t).Weekly
	zone, _ := loadMeetingZone(v.Zone)
	viewer, _ := loadMeetingZone(v.Viewer)
	start, _ := parseWallTime(v.Start)
	r := v.Recurrence
	if e := r.normalize(start); e != nil {
		t.Fatal(e)
	}
	walls, e := expandRecurrence(start, &r)
	if e != nil {
		t.Fatal(e)
	}
	if len(walls) != len(v.Occurrences) {
		t.Fatalf("got %d occurrences, want %d", len(walls), len(v.Occurrences))
	}
	for i, want := range v.Occurrences {
		at, _ := resolveWallTime(walls[i], zone)
		if walls[i].String() != want.Local || at.Format(time.RFC3339) != want.UTC || at.In(viewer).Format("2006-01-02T15:04") != want.ViewerLocal {
			t.Errorf("occurrence %d: %s %s %s, want %+v", i, walls[i], at.Format(time.RFC3339), at.In(viewer).Format("2006-01-02T15:04"), want)
		}
	}
}

func TestMeetingZoneAndWallTimeValidation(t *testing.T) {
	for _, bad := range []string{"", "Local", "Mars/Olympus", "../../etc/passwd", strings.Repeat("A", 70), "asia/kolkata "} {
		if _, e := loadMeetingZone(bad); e == nil {
			t.Errorf("zone %q accepted", bad)
		}
	}
	for _, bad := range []string{"", "2027-02-30T10:00", "2027-01-01T24:00", "2027-01-01 10:00", "1899-01-01T10:00", "2027-01-01T10:00:00", "2027-1-1T10:00"} {
		if _, ok := parseWallTime(bad); ok {
			t.Errorf("wall time %q accepted", bad)
		}
	}
}

func TestMeetingRecurrenceExpansion(t *testing.T) {
	start := func(v string) wallTime {
		w, ok := parseWallTime(v)
		if !ok {
			t.Fatal(v)
		}
		return w
	}
	cases := []struct {
		name  string
		start string
		r     meetingRecurrence
		want  []string
		rrule string
		err   string
	}{
		{"daily interval", "2027-01-30T09:00", meetingRecurrence{Frequency: "daily", Interval: 2, Count: 3}, []string{"2027-01-30T09:00", "2027-02-01T09:00", "2027-02-03T09:00"}, "FREQ=DAILY;INTERVAL=2;COUNT=3", ""},
		{"weekly two days", "2027-03-01T08:00", meetingRecurrence{Frequency: "weekly", Interval: 1, ByDay: []string{"WE", "MO"}, Count: 4}, []string{"2027-03-01T08:00", "2027-03-03T08:00", "2027-03-08T08:00", "2027-03-10T08:00"}, "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE;WKST=MO;COUNT=4", ""},
		{"biweekly default day", "2027-03-03T08:00", meetingRecurrence{Frequency: "weekly", Interval: 2, Count: 3}, []string{"2027-03-03T08:00", "2027-03-17T08:00", "2027-03-31T08:00"}, "FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;WKST=MO;COUNT=3", ""},
		// RFC 5545: an invalid date (Feb 31) is skipped and not counted.
		{"monthly skips short months", "2027-01-31T10:00", meetingRecurrence{Frequency: "monthly", Interval: 1, Count: 3}, []string{"2027-01-31T10:00", "2027-03-31T10:00", "2027-05-31T10:00"}, "FREQ=MONTHLY;INTERVAL=1;COUNT=3", ""},
		{"until inclusive", "2027-03-01T08:00", meetingRecurrence{Frequency: "daily", Interval: 1, Until: "2027-03-03"}, []string{"2027-03-01T08:00", "2027-03-02T08:00", "2027-03-03T08:00"}, "FREQ=DAILY;INTERVAL=1;UNTIL=20270303T080000Z", ""},
		{"first date must match byDay", "2027-03-02T08:00", meetingRecurrence{Frequency: "weekly", Interval: 1, ByDay: []string{"WE"}, Count: 2}, nil, "", "first date"},
		{"needs an end", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 1}, nil, "", "end"},
		{"count and until both", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 1, Count: 2, Until: "2027-03-05"}, nil, "", "end"},
		{"count cap", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 1, Count: 201}, nil, "", "200"},
		{"until too far", "2027-03-02T08:00", meetingRecurrence{Frequency: "monthly", Interval: 1, Until: "2029-03-03"}, nil, "", "2 years"},
		{"until expands past cap", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 1, Until: "2028-03-01"}, nil, "", "200"},
		{"bad frequency", "2027-03-02T08:00", meetingRecurrence{Frequency: "yearly", Interval: 1, Count: 2}, nil, "", "frequency"},
		{"bad interval", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 0, Count: 2}, nil, "", "interval"},
		{"byDay on daily", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 1, ByDay: []string{"TU"}, Count: 2}, nil, "", "weekly"},
		{"bad day", "2027-03-02T08:00", meetingRecurrence{Frequency: "weekly", Interval: 1, ByDay: []string{"XX"}, Count: 2}, nil, "", "weekday"},
		{"until before start", "2027-03-02T08:00", meetingRecurrence{Frequency: "daily", Interval: 1, Until: "2027-03-01"}, nil, "", "until"},
		// Fix round 1: a COUNT that does not fit in the 2-year limit is refused,
		// never silently truncated (server rows and ICS COUNT must agree).
		{"monthly count 30 does not fit", "2027-03-02T08:00", meetingRecurrence{Frequency: "monthly", Interval: 1, Count: 30}, nil, "", "do not fit in 2 years"},
		{"weekly interval 30 count 10 does not fit", "2027-03-02T08:00", meetingRecurrence{Frequency: "weekly", Interval: 30, Count: 10}, nil, "", "do not fit in 2 years"},
		{"monthly 31st count 24 does not fit", "2027-01-31T08:00", meetingRecurrence{Frequency: "monthly", Interval: 1, Count: 24}, nil, "", "do not fit in 2 years"},
		{"monthly count 24 fits", "2027-03-02T08:00", meetingRecurrence{Frequency: "monthly", Interval: 1, Count: 24}, nil, "", ""},
	}
	utc, _ := loadMeetingZone("UTC")
	for _, c := range cases {
		r := c.r
		e := r.normalize(start(c.start))
		var walls []wallTime
		if e == nil {
			walls, e = expandRecurrence(start(c.start), &r)
		}
		if c.err != "" {
			if e == nil || !strings.Contains(e.Error(), c.err) {
				t.Errorf("%s: error %v, want %q", c.name, e, c.err)
			}
			continue
		}
		if e != nil {
			t.Fatalf("%s: %v", c.name, e)
		}
		if c.want == nil {
			if len(walls) != r.Count {
				t.Errorf("%s: %d meetings, want %d", c.name, len(walls), r.Count)
			}
			continue
		}
		got := []string{}
		for _, w := range walls {
			got = append(got, w.String())
		}
		if strings.Join(got, ",") != strings.Join(c.want, ",") {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
		last, _ := resolveWallTime(walls[len(walls)-1], utc)
		if rule := r.rrule(last); rule != c.rrule {
			t.Errorf("%s: rrule %q, want %q", c.name, rule, c.rrule)
		}
	}
}
