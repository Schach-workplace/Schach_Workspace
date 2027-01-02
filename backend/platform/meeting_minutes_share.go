package platform

import (
	"context"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// The finished minutes of a meeting (M3): how they are stored as a recap that
// nobody approved, who is told, and what deletes them.

const (
	// minutesReadyKind is the kind of the update in the Inbox.
	minutesReadyKind  = "minutes_ready"
	minutesReadyTitle = "Minutes are ready"
	minutesTextTitle  = "The text of the meeting is ready" // there is no summary
	minutesTextKind   = "minutes_text"                     // only for the words of the alert
	minutesReadyLine  = "The minutes of this meeting are ready."
	// minutesReadyPrefix starts the client id of the line in the room.
	minutesReadyPrefix = minutesReadyKind + ":"
)

// --- store -----------------------------------------------------------------

// storeMinutesRecap stores what the model wrote as an approved recap of the
// host with origin auto, and returns its id ("": there is nothing to store).
// The sentences are read again here: a correction that came while the model
// worked is taken over, and an entry whose sentence is gone is left out.
func (s *Server) storeMinutesRecap(tx *gorm.DB, session ConnectCaptionSession, text summaryText) (string, error) {
	if len(text.claims)+len(text.items) == 0 {
		return "", nil
	}
	snapshot, reason, e := s.currentTranscript(tx, session.CompanyID, session.CallID, session.ID)
	if e != nil {
		return "", e
	}
	if reason != "" {
		return "", errSummaryLost
	}
	cited := newMinutesSources(snapshot, text.record)
	lines := []recapLine{}
	said := map[string]bool{}
	for _, claim := range text.claims {
		line := strings.TrimSpace(claim.Text)
		if ids, ok := cited.take(claim.SourceKeys); ok && !said[line] {
			said[line] = true
			lines = append(lines, recapLine{Text: line, SegmentIDs: ids})
		}
	}
	steps := []ConnectMeetingRecapItem{}
	for _, item := range text.items {
		if ids, ok := cited.take(item.SourceKeys); ok {
			steps = append(steps, ConnectMeetingRecapItem{Title: strings.TrimSpace(item.Title), Description: strings.TrimSpace(item.Description), SegmentIDs: ids})
		}
	}
	if len(lines)+len(steps) == 0 {
		return "", nil
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	recap := ConnectMeetingRecap{ID: newID("rcp"), CompanyID: session.CompanyID, ConversationID: session.ConversationID, CallID: session.CallID, OccurrenceID: session.OccurrenceID, TranscriptID: session.ID,
		CreatedBy: session.RequestedBy, RetryKey: "minutes:" + session.ID, RequestHash: payloadHash([]any{"meeting-minutes-v1", session.ID}), HistorySequence: session.HistorySequence,
		State: recapStateApproved, Summary: lines, CreatedAt: now, UpdatedAt: now, CheckedAt: now, ApprovedAt: &now, Origin: recapOriginAuto}
	return recap.ID, createMinutesRecap(tx, &recap, steps, cited.segments())
}

// createMinutesRecap writes the recap with its sentences, next steps and
// readers. A next step has no owner: the host stands in the column, and
// recapView says that nobody was chosen.
func createMinutesRecap(tx *gorm.DB, recap *ConnectMeetingRecap, steps []ConnectMeetingRecapItem, segments []recapSegment) error {
	var e error
	if recap.SegmentSetHash, e = recapSegmentSetHash(recap.CompanyID, recap.CallID, recap.OccurrenceID, recap.TranscriptID, segments); e != nil {
		return e
	}
	if steps, e = minutesSteps(*recap, steps, segments); e != nil {
		return e
	}
	if recap.ReviewHash, e = intelligenceHash([]any{"meeting-minutes-v1", recap.SegmentSetHash, recap.Summary, steps}); e != nil {
		return e
	}
	if e := tx.Create(recap).Error; e != nil {
		return e
	}
	for i, seg := range segments {
		if e := tx.Create(&ConnectMeetingRecapSource{RecapID: recap.ID, Position: int64(i + 1), CompanyID: recap.CompanyID, SegmentID: seg.SegmentID, SegmentRevision: seg.Revision, TextHash: seg.TextHash, SpeakerID: seg.SpeakerID, StartMS: seg.StartMS, EndMS: seg.EndMS}).Error; e != nil {
			return e
		}
	}
	for i := range steps {
		if e := tx.Create(&steps[i]).Error; e != nil {
			return e
		}
	}
	readers, _, e := transcriptStore{}.Participants(tx, recap.CompanyID, recap.TranscriptID)
	if e != nil {
		return e
	}
	company, e := companyPeople(tx, recap.CompanyID)
	if e != nil {
		return e
	}
	addressed := 0
	for _, id := range readers {
		if !company.activeUser(id) {
			continue
		}
		addressed++
		if e := tx.Create(&ConnectMeetingRecapRecipient{RecapID: recap.ID, UserID: id, CompanyID: recap.CompanyID}).Error; e != nil {
			return e
		}
	}
	return connectAudit(tx, recap.CompanyID, "system", "meeting_recap:"+recap.ID, "meeting_recap_approved", nil, map[string]any{"callId": recap.CallID, "origin": recap.Origin, "segmentSetHash": recap.SegmentSetHash, "reviewHash": recap.ReviewHash, "items": len(steps), "recipients": addressed})
}

// minutesSteps completes the next steps. The same step is kept once.
func minutesSteps(recap ConnectMeetingRecap, steps []ConnectMeetingRecapItem, segments []recapSegment) ([]ConnectMeetingRecapItem, error) {
	out, seen := []ConnectMeetingRecapItem{}, map[string]bool{}
	for _, step := range steps {
		cited, _ := pickSegments(segments, step.SegmentIDs)
		hash, e := recapItemSourceHash(recap, cited, step.Title, step.Description)
		if e != nil {
			return nil, e
		}
		if seen[hash] {
			continue
		}
		seen[hash] = true
		step.ID, step.CompanyID, step.RecapID, step.Position = newID("rci"), recap.CompanyID, recap.ID, int64(len(out)+1)
		step.OwnerID, step.Priority, step.SourceHash = recap.CreatedBy, "medium", hash
		out = append(out, step)
	}
	return out, nil
}

// minutesSources finds the sentences behind the keys of the model in the
// record as it is now, and collects those that are used.
type minutesSources struct {
	now    map[string]TranscriptSegment
	record []recapSegment
	used   map[int]bool
}

func newMinutesSources(snapshot TranscriptSnapshot, record []recapSegment) *minutesSources {
	out := &minutesSources{now: map[string]TranscriptSegment{}, record: record, used: map[int]bool{}}
	for _, seg := range snapshot.Segments {
		if transcriptSegmentProblem(seg) == "" {
			out.now[seg.SegmentID] = seg
		}
	}
	return out
}

// take gives the ids of the sentences behind keys, in the order of the
// meeting. ok is false when one of them can not be used any more.
func (m *minutesSources) take(keys []string) (ids []string, ok bool) {
	at := []int{}
	for _, key := range keys {
		n := recapKeyPosition(key) - 1
		if n < 0 || n >= len(m.record) || m.now[m.record[n].SegmentID].SegmentID == "" {
			return nil, false
		}
		at = append(at, n)
	}
	sort.Ints(at)
	for _, n := range at {
		m.used[n] = true
		ids = append(ids, m.record[n].SegmentID)
	}
	return ids, len(ids) > 0
}

func (m *minutesSources) segments() []recapSegment {
	out := []recapSegment{}
	for n, seg := range m.record {
		if m.used[n] {
			out = append(out, recapSegment{m.now[seg.SegmentID], seg.SpeakerName})
		}
	}
	return out
}

// repinMinutes binds written minutes to the corrected sentences. false: a
// sentence can not be used any more, so the minutes end like any recap.
func repinMinutes(tx *gorm.DB, source TranscriptSource, recap *ConnectMeetingRecap) (bool, error) {
	snapshot, reason, e := currentTranscript(tx, source, recap.CompanyID, recap.CallID, recap.TranscriptID)
	if e != nil || reason != "" {
		return false, e
	}
	now := newMinutesSources(snapshot, nil).now
	var refs []ConnectMeetingRecapSource
	if e := tx.Where("company_id=? AND recap_id=?", recap.CompanyID, recap.ID).Order("position").Find(&refs).Error; e != nil {
		return false, e
	}
	segments := []recapSegment{}
	for _, ref := range refs {
		seg, ok := now[ref.SegmentID]
		if !ok {
			return false, nil
		}
		segments = append(segments, recapSegment{TranscriptSegment: seg})
	}
	for i, ref := range refs {
		if e := tx.Model(&ConnectMeetingRecapSource{}).Where("recap_id=? AND position=?", recap.ID, ref.Position).Updates(map[string]any{"segment_revision": segments[i].Revision, "text_hash": segments[i].TextHash}).Error; e != nil {
			return false, e
		}
	}
	if recap.SegmentSetHash, e = recapSegmentSetHash(recap.CompanyID, recap.CallID, recap.OccurrenceID, recap.TranscriptID, segments); e != nil {
		return false, e
	}
	if e := tx.Model(&ConnectMeetingRecap{}).Where("id=?", recap.ID).Updates(map[string]any{"segment_set_hash": recap.SegmentSetHash, "updated_at": time.Now().UTC()}).Error; e != nil {
		return false, e
	}
	return true, rehashSteps(tx, *recap, segments)
}

// rehashSteps renews the hash of the steps that are not a task yet.
func rehashSteps(tx *gorm.DB, recap ConnectMeetingRecap, segments []recapSegment) error {
	var steps []ConnectMeetingRecapItem
	if e := tx.Where("company_id=? AND recap_id=? AND task_id IS NULL", recap.CompanyID, recap.ID).Order("position").Find(&steps).Error; e != nil {
		return e
	}
	for _, step := range steps {
		cited, _ := pickSegments(segments, step.SegmentIDs)
		hash, e := recapItemSourceHash(recap, cited, step.Title, step.Description)
		if e != nil {
			return e
		}
		if e := tx.Model(&ConnectMeetingRecapItem{}).Where("id=?", step.ID).Update("source_hash", hash).Error; e != nil {
			return e
		}
	}
	return nil
}

// --- tell ------------------------------------------------------------------

// companyPeople is the directory of a company for work of the server itself.
func companyPeople(tx *gorm.DB, companyID string) (*access, error) {
	a := &access{Members: map[string]Membership{}, Users: map[string]User{}}
	if e := tx.First(&a.Company, "id=?", companyID).Error; e != nil {
		return nil, e
	}
	var members []Membership
	if e := tx.Where("company_id=?", companyID).Find(&members).Error; e != nil {
		return nil, e
	}
	ids := []string{}
	for _, m := range members {
		a.Members[m.UserID] = m
		ids = append(ids, m.UserID)
	}
	for _, chunk := range chunkStrings(ids, 500) {
		var users []User
		if e := tx.Where("id IN ?", chunk).Find(&users).Error; e != nil {
			return nil, e
		}
		for _, u := range users {
			a.Users[u.ID] = u
		}
	}
	return a, nil
}

// tellMinutesReady writes one update for everybody who took part and can open
// the minutes now, and one line in the room when they have a summary or never
// will (minutesReadyTitle). It runs in the transaction that
// finishes the minutes, so it happens once. It says the name of the meeting
// and nothing of what was said.
func (s *Server) tellMinutesReady(tx *gorm.DB, scope *conversationScope, session ConnectCaptionSession, title string) error {
	company, e := companyPeople(tx, session.CompanyID)
	if e != nil {
		return e
	}
	people, e := s.recapPeople(tx, company, &recapScope{call: CommunicationCall{ID: session.CallID, CompanyID: session.CompanyID}, room: scope}, session.ID, 0)
	if e != nil {
		return e
	}
	name, meetingID, e := minutesMeetingName(tx, session)
	if e != nil {
		return e
	}
	for _, user := range sortedPeople(people) {
		if e := tx.Create(&Notification{ID: newID("not"), CompanyID: session.CompanyID, UserID: user, Title: title, Body: name, Kind: minutesReadyKind, CreatedAt: nowString(),
			ConversationID: session.ConversationID, MeetingID: meetingID, OccurrenceID: session.OccurrenceID}).Error; e != nil {
			return e
		}
	}
	if title != minutesReadyTitle {
		return nil
	}
	return s.postMinutesReady(tx, session)
}

func minutesMeetingName(tx *gorm.DB, session ConnectCaptionSession) (name, meetingID string, e error) {
	var meeting struct{ ID, Title string }
	if session.OccurrenceID != "" {
		e = tx.Table("connect_meeting_occurrences o").Select("m.id, m.title").
			Joins("JOIN connect_meetings m ON m.company_id=o.company_id AND m.id=o.meeting_id").
			Where("o.company_id=? AND o.id=?", session.CompanyID, session.OccurrenceID).Limit(1).Scan(&meeting).Error
	}
	if meeting.Title == "" {
		meeting.Title = "Meeting"
	}
	return meeting.Title, meeting.ID, e
}

// postMinutesReady posts the line in the room for the host. A room where the
// host may not write gets none. The mark hides the line from guests; its kind
// is the one of captions, because the database knows no other for text.
func (s *Server) postMinutesReady(tx *gorm.DB, session ConnectCaptionSession) error {
	scope, e := conversationAccess(tx, session.RequestedBy, session.CompanyID, session.ConversationID)
	if e == nil {
		notice := SendMessageInput{ClientMessageID: minutesReadyPrefix + session.ID, Body: minutesReadyLine}
		var m Message
		if m, _, e = s.postMessage(tx, scope, outgoingMessage{Input: notice, Hash: payloadHash(notice)}); e == nil {
			e = markNotice(tx, session.CompanyID, m.ID, noticeCaptions)
		}
	}
	if isAPIError(e) {
		return nil
	}
	return e
}

// isMinutesLine: m is a line that the server wrote about minutes, at their
// start (postMinutesNotice) or when they are ready (postMinutesReady). It sends
// no alert: who is in the meeting sees the sign there, and everybody who took
// part gets the update. The mark counts and not the client id alone, which a
// person could choose.
func isMinutesLine(tx *gorm.DB, m Message) (bool, error) {
	if !strings.HasPrefix(m.ClientMessageID, minutesReadyPrefix) && !strings.HasPrefix(m.ClientMessageID, minutesNoticeIDPrefix) {
		return false, nil
	}
	marked, e := noticeIDs(tx, []string{m.ID})
	return marked[m.ID], e
}

// --- read, work and delete -------------------------------------------------

// minutesOutcome is what the read model of the minutes needs from the summary:
// recapId and summary ("" means only the written record), and checked, which is
// true as soon as the host corrected the text after it was written.
func minutesOutcome(tx *gorm.DB, session ConnectCaptionSession) (recapID string, checked bool, e error) {
	if session.MinutesState != summaryDone {
		return "", false, nil
	}
	var recap ConnectMeetingRecap
	if e := tx.Where("company_id=? AND transcript_id=? AND origin=? AND state=?", session.CompanyID, session.ID, recapOriginAuto, recapStateApproved).Limit(1).Find(&recap).Error; e != nil {
		return "", false, e
	}
	corrections := tx.Model(&ConnectCaptionRevision{}).Where("company_id=? AND source=? AND editor_id=?", session.CompanyID, "correction", session.RequestedBy).
		Where("segment_id IN (?)", tx.Model(&ConnectCaptionSegment{}).Select("id").Where("company_id=? AND session_id=?", session.CompanyID, session.ID))
	if recap.ApprovedAt != nil {
		corrections = corrections.Where("created_at>=?", *recap.ApprovedAt)
	}
	var n int64
	e = corrections.Count(&n).Error
	return recap.ID, n > 0, e
}

// minutesTaskHash binds the press of the host on a next step to what was
// shown: the fields, who can see the task, and the rights at that time. A
// recap of a person binds the same through its job.
func minutesTaskHash(a *access, recap ConnectMeetingRecap, plan recapTaskPlan) (string, error) {
	return intelligenceHash([]any{"meeting-minutes-task-v1", a.Company.ID, a.User.ID, a.Company.PermissionEpoch, recap.ReviewHash, plan.payload, plan.audience})
}

// deleteMinutes deletes the minutes of a meeting for everybody: the text of
// the model and the record it was made from. The caller holds the room and
// call locks and runs the returned function after the commit.
func (s *Server) deleteMinutes(tx *gorm.DB, room *conversationScope, recap *ConnectMeetingRecap, actor string) (func(context.Context), error) {
	var session ConnectCaptionSession
	if e := lockCommunicationRow(tx, "UPDATE").First(&session, "company_id=? AND id=?", recap.CompanyID, recap.TranscriptID).Error; e != nil {
		return nil, e
	}
	if session.State != captionEnded {
		return nil, missing()
	}
	if e := refuseHeldDelete(tx, session.CompanyID, session.ConversationID, session.ID, "minutes", "transcripts", "recordings"); e != nil {
		return nil, e
	}
	// The record first: its hook also takes the words out of untouched tasks.
	if e := closeTranscript(tx, &session, captionDeleted, "host_deleted", actor, time.Now().UTC()); e != nil {
		return nil, e
	}
	if e := tx.Model(&ConnectMeetingRecap{}).Where("id=?", recap.ID).Updates(map[string]any{"state": recapStateDiscarded, "stale_reason": ""}).Error; e != nil {
		return nil, e
	}
	recap.State, recap.StaleReason, recap.Summary = recapStateDiscarded, "", []recapLine{}
	if e := appendCommunicationEventWithCall(tx, room, eventCallCaptionsChanged, "", 0, session.CallID); e != nil {
		return nil, e
	}
	return func(context.Context) {
		s.captions.finish(session.ID, false)
		s.captions.line.forget(session.ID)
	}, nil
}
