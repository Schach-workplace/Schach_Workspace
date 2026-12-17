package platform

import (
	"fmt"
	"testing"
	"time"

	"gorm.io/gorm"
)

// A correction races an approval and a task creation. The transcript text is
// in a table here, as it is in T045's store, so PostgreSQL's locks and
// snapshots decide; SQLite runs the same tests one writer at a time.

type recapRaceSegment struct {
	ID       string `gorm:"primaryKey"`
	Revision int64
	Text     string
}

// storedRaceTranscripts reads the text through the caller's transaction.
type storedRaceTranscripts struct {
	*fakeTranscripts
	// reading, when set, is told once that a recap has read the source, and
	// the read then waits, so a writer can arrive in between.
	reading chan struct{}
}

func (s *storedRaceTranscripts) Current(tx *gorm.DB, companyID, transcriptID string) (TranscriptSnapshot, string, error) {
	snapshot, reason, e := s.fakeTranscripts.Current(tx, companyID, transcriptID)
	if e != nil || reason != "" {
		return snapshot, reason, e
	}
	var rows []recapRaceSegment
	if e := tx.Find(&rows).Error; e != nil {
		return snapshot, "", e
	}
	for i := range snapshot.Segments {
		for _, row := range rows {
			if row.ID == snapshot.Segments[i].SegmentID {
				snapshot.Segments[i].Revision, snapshot.Segments[i].Text, snapshot.Segments[i].TextHash = row.Revision, row.Text, transcriptTextHash(row.Text)
			}
		}
	}
	if s.reading != nil {
		select {
		case s.reading <- struct{}{}:
			time.Sleep(150 * time.Millisecond)
		default:
		}
	}
	return snapshot, "", nil
}

type recapRace struct {
	*recapFixture
	src *storedRaceTranscripts
}

func newRecapRace(t *testing.T) *recapRace {
	f := newRecapFixture(t)
	if e := f.s.db.AutoMigrate(&recapRaceSegment{}); e != nil {
		t.Fatal(e)
	}
	for _, seg := range f.src.current.Segments {
		if e := f.s.db.Create(&recapRaceSegment{ID: seg.SegmentID, Revision: 1, Text: seg.Text}).Error; e != nil {
			t.Fatal(e)
		}
	}
	src := &storedRaceTranscripts{fakeTranscripts: f.src}
	f.s.opts.Transcripts = src
	return &recapRace{f, src}
}

// correct does what T045's correction does: the room row first, then the
// text, then the hook, in one transaction. held runs before the commit.
func (f *recapRace) correct(revision int64, held func()) error {
	return f.s.db.Transaction(func(tx *gorm.DB) error {
		var room Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&room, "company_id=? AND id=?", f.cid, f.room).Error; e != nil {
			return e
		}
		if e := tx.Model(&recapRaceSegment{}).Where("id=?", "seg_1").Updates(map[string]any{"revision": revision, "text": fmt.Sprintf("Corrected %d", revision)}).Error; e != nil {
			return e
		}
		if held != nil {
			held()
		}
		return recapTranscriptHook(f.src)(tx, f.cid, "cap_1", []string{"seg_1"}, recapSourceCorrected)
	})
}

func (f *recapRace) reset() {
	f.t.Helper()
	if e := f.s.db.Model(&recapRaceSegment{}).Where("id=?", "seg_1").Updates(map[string]any{"revision": 1, "text": "We agreed the launch plan."}).Error; e != nil {
		f.t.Fatal(e)
	}
}

// ended asserts the one acceptable end: the recap is stale and holds no text.
func (f *recapRace) ended(id string) {
	f.t.Helper()
	var row ConnectMeetingRecap
	f.s.db.First(&row, "id=?", id)
	if row.State != recapStateStale || row.StaleReason != recapSourceCorrected || len(row.Summary) != 0 || f.count(&ConnectMeetingRecapItem{}, "recap_id=? AND (title<>'' OR description<>'')", id) != 0 {
		f.t.Fatalf("a corrected transcript left a live recap: %s %s", row.State, row.StaleReason)
	}
}

func TestMeetingRecapCorrectionRacesApprovalAndTask(t *testing.T) {
	type action struct {
		prepare func(f *recapRace, key string) (id, path string, body any)
		// tasks made when the action won
		tasks int64
	}
	actions := map[string]action{
		"approval": {func(f *recapRace, key string) (string, string, any) {
			id, body := f.approveBody(f.draft(key), f.member)
			return id, f.root + "/recaps/" + id + "/approve", body
		}, 0},
		"task": {func(f *recapRace, key string) (string, string, any) {
			recap := f.approve(f.draft(key))
			p := financeOK(f.t, f.s, "POST", f.itemPath(recap, 0)+"/task-preview", nil, f.ownerC)
			return recap["id"].(string), f.itemPath(recap, 0) + "/task", map[string]any{"reviewHash": p["reviewHash"], "confirmAudience": true}
		}, 1},
	}
	for name, act := range actions {
		post := func(f *recapRace, path string, body any) (int, string) {
			st, b, _ := req(f.t, f.s, "POST", path, body, f.ownerC)
			return st, recapErrorCode(b)
		}
		t.Run(name+"/correction first", func(t *testing.T) {
			f := newRecapRace(t)
			if f.s.db.Dialector.Name() != "postgres" {
				t.Skip("needs two concurrent writers")
			}
			id, path, body := act.prepare(f, "a")
			holding, done := make(chan struct{}), make(chan error, 1)
			go func() {
				done <- f.correct(2, func() { close(holding); time.Sleep(300 * time.Millisecond) })
			}()
			<-holding // the correction is made but not committed
			st, code := post(f, path, body)
			if e := <-done; e != nil {
				t.Fatal(e)
			}
			if st != 409 || code != "recap_stale" {
				t.Fatal("used the text from before a correction it had to wait for", st, code)
			}
			f.ended(id)
			if f.count(&Task{}, "company_id=?", f.cid) != 0 {
				t.Fatal("task from corrected text")
			}
		})
		t.Run(name+"/correction arrives during it", func(t *testing.T) {
			f := newRecapRace(t)
			if f.s.db.Dialector.Name() != "postgres" {
				t.Skip("needs two concurrent writers")
			}
			id, path, body := act.prepare(f, "b")
			f.src.reading = make(chan struct{})
			done := make(chan error, 1)
			go func() {
				<-f.src.reading // the recap has read the source and holds its locks
				done <- f.correct(2, nil)
			}()
			st, code := post(f, path, body)
			if e := <-done; e != nil {
				t.Fatal(e)
			}
			if st != 200 {
				t.Fatal("the first writer lost", st, code)
			}
			f.ended(id)
			if f.count(&Task{}, "company_id=?", f.cid) != act.tasks {
				t.Fatal("tasks")
			}
		})
		t.Run(name+"/unordered", func(t *testing.T) {
			f := newRecapRace(t)
			made := int64(0)
			for round := range 6 {
				f.reset()
				id, path, body := act.prepare(f, fmt.Sprint("round", round))
				before := f.count(&CommunicationActionItemTask{}, "company_id=?", f.cid)
				start, done := make(chan struct{}), make(chan error, 1)
				go func() { <-start; done <- f.correct(2, nil) }()
				close(start)
				st, code := post(f, path, body)
				if e := <-done; e != nil {
					t.Fatal(e)
				}
				if st != 200 && (st != 409 || code != "recap_stale") {
					t.Fatal("round", round, st, code)
				}
				f.ended(id)
				if after := f.count(&CommunicationActionItemTask{}, "company_id=?", f.cid); st != 200 && after != before {
					t.Fatal("a refused request made a task")
				} else if after > before {
					made++
				}
			}
			// Every round approves the same action, so at most one task.
			if made > act.tasks || f.count(&Task{}, "company_id=?", f.cid) != made {
				t.Fatal("tasks", made)
			}
		})
	}
}
