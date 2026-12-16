package platform

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T040: meeting chat, hand raise, reactions and polls for ONE meeting
// occurrence (F218–F220).
//
// Who takes part. A participant is a member (a user) or a T037 guest. Every
// request re-checks it:
//   - a member through the meeting's room (conversationAccess, T020 rules):
//     "admitted to the occurrence" is meetingMemberAdmitted (the T038 seam);
//   - a guest through its own credential (withMeetingGuestRead/Write: link,
//     lobby state, occurrence, organizer authority, end + 15 minute grace),
//     and only once admitted.
//
// While the occurrence is live (from meetingJoinLead before its start until
// meetingGuestOverrun after its end; meetingLiveState) admitted participants
// chat, raise and lower hands, react and vote. Afterwards nothing is written;
// guests have no access at all, and room members keep READ access to the
// chat as the room's history policy allows (a line is visible when it was
// posted inside the reader's room history window, see visibleChatFloor) and
// to the polls whose fixed audience they were in.
//
// Retention: meeting chat and polls follow the room's message retention, the
// one rule in meetingChatRetention. Reactions are never stored: they reach
// member sockets as realtime "meeting_live" frames and live for
// meetingReactionKeep in a per-replica memory buffer that polling clients
// (guests, members without a socket) read with a cursor.
//
// Host actions (lower anyone's hand or all hands, create and close polls)
// belong to meetingIsHost (the T039 seam: the organizer for now). Hand
// changes and poll changes are audited (connect: prefix).

const (
	meetingPartMember = "member"
	meetingPartGuest  = "guest"

	meetingChatMaxRunes = 2000
	meetingChatPage     = 200
	// A per person and occurrence limit: at most meetingReactionLimit
	// reactions in any meetingReactionWindow (429 beyond it).
	meetingReactionLimit  = 10
	meetingReactionWindow = 10 * time.Second
	meetingReactionKeep   = 10 * time.Second
	meetingReactionBuffer = 200
	maxMeetingPolls       = 20
	maxMeetingPollAudience = 1000
	meetingLivePollMs     = 2000
)

// meetingReactionEmoji is the fixed reaction allowlist; it mirrors
// MEETING_REACTIONS in shared/communication/meetingLive.ts
// (TestMeetingReactionsMatchSharedRegistry).
var meetingReactionEmoji = []string{"👍", "👏", "❤️", "😂", "😮", "🎉"}

// --- Models ------------------------------------------------------------------------

type ConnectMeetingChatMessage struct {
	ID              string    `gorm:"primaryKey;size:80"`
	CompanyID       string    `gorm:"size:80;not null;uniqueIndex:connect_meeting_chat_messages_order,priority:1;uniqueIndex:connect_meeting_chat_messages_retry,priority:1;index:connect_meeting_chat_messages_retention,priority:1,where:NOT content_purged"`
	MeetingID       string    `gorm:"size:80;not null"`
	OccurrenceID    string    `gorm:"size:80;not null;uniqueIndex:connect_meeting_chat_messages_order,priority:2;uniqueIndex:connect_meeting_chat_messages_retry,priority:2"`
	ConversationID  string    `gorm:"size:80;not null;index:connect_meeting_chat_messages_retention,priority:2"`
	Seq             int64     `gorm:"not null;uniqueIndex:connect_meeting_chat_messages_order,priority:3"`
	AuthorKind      string    `gorm:"size:8;not null;uniqueIndex:connect_meeting_chat_messages_retry,priority:3;check:connect_meeting_chat_messages_author_kind_check,author_kind IN ('member','guest')"`
	AuthorID        string    `gorm:"size:80;not null;uniqueIndex:connect_meeting_chat_messages_retry,priority:4"`
	AuthorName      string    `gorm:"size:60;not null;default:''"`
	ClientMessageID string    `gorm:"size:100;not null;uniqueIndex:connect_meeting_chat_messages_retry,priority:5"`
	RequestHash     string    `gorm:"size:64;not null"`
	Body            string    `gorm:"not null;default:''"`
	RoomSequence    int64     `gorm:"not null"`
	ContentPurged   bool      `gorm:"not null;default:false"`
	CreatedAt       time.Time `gorm:"not null;index:connect_meeting_chat_messages_retention,priority:3"`
}

func (ConnectMeetingChatMessage) TableName() string { return "connect_meeting_chat_messages" }

type ConnectMeetingHand struct {
	OccurrenceID    string     `gorm:"primaryKey;size:80"`
	ParticipantKey  string     `gorm:"primaryKey;size:90"`
	CompanyID       string     `gorm:"size:80;not null;index:connect_meeting_hands_queue,priority:1,where:raised"`
	MeetingID       string     `gorm:"size:80;not null"`
	ConversationID  string     `gorm:"size:80;not null"`
	ParticipantKind string     `gorm:"size:8;not null;check:connect_meeting_hands_participant_kind_check,participant_kind IN ('member','guest')"`
	ParticipantID   string     `gorm:"size:80;not null"`
	Raised          bool       `gorm:"not null"`
	RaisedAt        *time.Time `gorm:"index:connect_meeting_hands_queue,priority:3"`
	LoweredAt       *time.Time `gorm:""`
	LoweredBy       string     `gorm:"size:90;not null;default:''"`
	Version         int64      `gorm:"not null"`
}

func (ConnectMeetingHand) TableName() string { return "connect_meeting_hands" }

type ConnectMeetingPoll struct {
	ID             string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null;uniqueIndex:connect_meeting_polls_retry,priority:1;index:connect_meeting_polls_occurrence,priority:1"`
	MeetingID      string     `gorm:"size:80;not null"`
	OccurrenceID   string     `gorm:"size:80;not null;index:connect_meeting_polls_occurrence,priority:2"`
	ConversationID string     `gorm:"size:80;not null"`
	CreatedBy      string     `gorm:"size:80;not null;uniqueIndex:connect_meeting_polls_retry,priority:2"`
	RetryKey       string     `gorm:"size:100;not null;uniqueIndex:connect_meeting_polls_retry,priority:3"`
	RequestHash    string     `gorm:"size:64;not null"`
	Question       string     `gorm:"size:240;not null"`
	Options        []string   `gorm:"serializer:json;type:jsonb;not null;default:'[]'"`
	State          string     `gorm:"size:16;not null;check:connect_meeting_polls_state_check,state IN ('open','closed')"`
	ContentPurged  bool       `gorm:"not null;default:false"`
	Version        int64      `gorm:"not null"`
	CreatedAt      time.Time  `gorm:"not null"`
	ClosedAt       *time.Time `gorm:""`
}

func (ConnectMeetingPoll) TableName() string { return "connect_meeting_polls" }

type ConnectMeetingPollVoter struct {
	PollID          string     `gorm:"primaryKey;size:80"`
	ParticipantKey  string     `gorm:"primaryKey;size:90;index:connect_meeting_poll_voters_participant,priority:2"`
	CompanyID       string     `gorm:"size:80;not null;index:connect_meeting_poll_voters_participant,priority:1"`
	ParticipantKind string     `gorm:"size:8;not null;check:connect_meeting_poll_voters_participant_kind_check,participant_kind IN ('member','guest')"`
	ParticipantID   string     `gorm:"size:80;not null"`
	Choice          int        `gorm:"not null;default:-1;check:connect_meeting_poll_voters_choice_check,choice >= -1 AND choice < 10"`
	VotedAt         *time.Time `gorm:""`
}

func (ConnectMeetingPollVoter) TableName() string { return "connect_meeting_poll_voters" }

// migrateMeetingLive creates the T040 tables from the models (migration 93
// declares the same CHECKs, uniques and indexes, plus the foreign keys).
func migrateMeetingLive(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectMeetingChatMessage{}, &ConnectMeetingHand{}, &ConnectMeetingPoll{}, &ConnectMeetingPollVoter{})
}

// --- Errors ------------------------------------------------------------------------

func meetingNotLiveError(state string) error {
	switch state {
	case "upcoming":
		return &apiError{409, "meeting_not_live", "This meeting opens 15 minutes before it starts.", nil}
	case "cancelled":
		return meetingCancelledError()
	}
	return &apiError{409, "meeting_not_live", "This meeting is over. Its chat can still be read; nothing new can be added.", nil}
}
func meetingNotAdmittedError() error {
	return &apiError{403, "meeting_not_admitted", "Only people admitted to this meeting can do that.", nil}
}
func meetingReactionLimited() error {
	return &apiError{429, "reaction_rate_limited", "Too many reactions. Wait a few seconds.", nil}
}
func meetingHostOnlyError() error {
	return &apiError{403, "meeting_host_only", "Only the meeting host can do that.", nil}
}

// --- Seams and rules -----------------------------------------------------------------

// meetingParticipant is who acts: a member (ID is the user) or a guest (ID is
// its connect_meeting_guests row). Host is meetingIsHost for members.
type meetingParticipant struct {
	Kind, ID, Name string
	Host           bool
}

func (p meetingParticipant) key() string {
	if p.Kind == meetingPartGuest {
		return "g:" + p.ID
	}
	return "m:" + p.ID
}

// meetingMemberAdmitted: T038 SEAM. Whether a member is admitted to the
// occurrence. Until the lobby and admission of T038 merge: a room member with
// full (not preview) access who may join the room's calls, exactly who may
// start or join the occurrence's call. Rewire this one function at merge.
func meetingMemberAdmitted(a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) bool {
	return !a.previewOnly() && a.can(roomCall) && m.ConversationID == a.Conversation.ID && o.MeetingID == m.ID
}

// meetingIsHost: T039 SEAM. The host or a co-host of the meeting. Until host
// roles (T039) merge: the organizer, with the T037 organizer authority.
func meetingIsHost(a *conversationScope, m ConnectMeeting) bool {
	return requireMeetingOrganizer(a, m) == nil
}

// meetingLiveState is "upcoming", "live", "ended" or "cancelled". Live is the
// join window plus the guests' 15 minute grace after the scheduled end.
func meetingLiveState(m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) string {
	switch occurrenceScheduleDenial(m, o, now) {
	case "meeting_cancelled":
		return "cancelled"
	case "meeting_ended":
		return "ended"
	}
	if now.Before(o.StartAt.Add(-meetingJoinLead)) {
		return "upcoming"
	}
	return "live"
}

// meetingChatRetention is THE retention of meeting chat and polls in room c.
// Product decision (T040): it follows the room's message retention (today the
// company-wide COMMUNICATION_MESSAGE_RETENTION_DAYS); there is no separate
// meeting retention. Change it here only.
func (s *Server) meetingChatRetention(c Conversation) time.Duration {
	return time.Duration(s.opts.MessageRetentionDays) * 24 * time.Hour
}

// visibleChatFloor: the first room sequence whose meeting chat a reader who
// is not (or no longer) admitted may read, or 0 for all. A line carries the
// room's last message sequence when it was posted (RoomSequence); it is
// inside the reader's history window when that sequence is (fail closed: a
// from_join member who joined after the room's last message does not read
// lines posted before their next message).
func visibleChatFloor(a *conversationScope) int64 {
	if a.HistoryFromSequence <= 1 {
		return 0
	}
	return a.HistoryFromSequence
}

func validMeetingChatBody(body string) error {
	if !utf8.ValidString(body) || strings.TrimSpace(body) == "" || utf8.RuneCountInString(body) > meetingChatMaxRunes {
		return invalid("Meeting chat messages need 1 to 2,000 characters.")
	}
	return nil
}

// --- Reactions (never stored) --------------------------------------------------------

type meetingReaction struct {
	Seq        int64
	Occurrence string
	Emoji      string
	Kind, ID   string
	Name       string
	At         time.Time
}

// meetingReactionHub is the per-replica reaction state: the rate limiter and
// a short buffer for polling clients. Nothing in it is persisted.
type meetingReactionHub struct {
	mu     sync.Mutex
	seq    int64
	recent map[string][]meetingReaction
	sent   map[string][]time.Time
}

func newMeetingReactionHub() *meetingReactionHub {
	return &meetingReactionHub{recent: map[string][]meetingReaction{}, sent: map[string][]time.Time{}}
}

// allow reserves one reaction for participant in occurrence (sliding window).
func (h *meetingReactionHub) allow(occurrence, participant string, now time.Time) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	key := occurrence + "\x00" + participant
	kept := h.sent[key][:0]
	for _, at := range h.sent[key] {
		if now.Sub(at) < meetingReactionWindow {
			kept = append(kept, at)
		}
	}
	if len(kept) >= meetingReactionLimit {
		h.sent[key] = kept
		return false
	}
	h.sent[key] = append(kept, now)
	if len(h.sent) > 10000 {
		for k, list := range h.sent {
			if len(list) == 0 || now.Sub(list[len(list)-1]) >= meetingReactionWindow {
				delete(h.sent, k)
			}
		}
	}
	return true
}

func (h *meetingReactionHub) add(r meetingReaction, now time.Time) meetingReaction {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.seq++
	r.Seq, r.At = h.seq, now
	list := append(h.recent[r.Occurrence], r)
	start := 0
	for start < len(list) && (now.Sub(list[start].At) >= meetingReactionKeep || len(list)-start > meetingReactionBuffer) {
		start++
	}
	h.recent[r.Occurrence] = append([]meetingReaction(nil), list[start:]...)
	if len(h.recent) > 1000 {
		for k, l := range h.recent {
			if len(l) == 0 || now.Sub(l[len(l)-1].At) >= meetingReactionKeep {
				delete(h.recent, k)
			}
		}
	}
	return r
}

// since returns the occurrence's buffered reactions after the cursor and the
// new cursor. A cursor from before a restart (ahead of this replica) restarts.
func (h *meetingReactionHub) since(occurrence string, after int64, now time.Time) ([]meetingReaction, int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if after > h.seq {
		after = 0
	}
	out := []meetingReaction{}
	for _, r := range h.recent[occurrence] {
		if r.Seq > after && now.Sub(r.At) < meetingReactionKeep {
			out = append(out, r)
		}
	}
	return out, h.seq
}

// --- Views ---------------------------------------------------------------------------

// The guest's view never carries member user IDs (T037 opaque identities).

type meetingChatView struct {
	ID              string    `json:"id"`
	Seq             int64     `json:"seq"`
	AuthorKind      string    `json:"authorKind"`
	AuthorID        string    `json:"authorId,omitempty"`
	AuthorName      string    `json:"authorName"`
	Guest           bool      `json:"guest"`
	Mine            bool      `json:"mine"`
	ClientMessageID string    `json:"clientMessageId,omitempty"`
	Body            string    `json:"body"`
	CreatedAt       time.Time `json:"createdAt"`
}

type meetingHandView struct {
	Position       int       `json:"position"`
	ParticipantKey string    `json:"participantKey,omitempty"`
	Kind           string    `json:"kind"`
	UserID         string    `json:"userId,omitempty"`
	Name           string    `json:"name"`
	Guest          bool      `json:"guest"`
	Mine           bool      `json:"mine"`
	RaisedAt       time.Time `json:"raisedAt"`
}

type meetingPollView struct {
	ID        string     `json:"id"`
	Question  string     `json:"question"`
	Options   []string   `json:"options"`
	State     string     `json:"state"`
	Counts    []int      `json:"counts"`
	Votes     int        `json:"votes"`
	Audience  int        `json:"audience"`
	MyChoice  int        `json:"myChoice"`
	Version   int64      `json:"version"`
	CreatedAt time.Time  `json:"createdAt"`
	ClosedAt  *time.Time `json:"closedAt,omitempty"`
}

type meetingReactionView struct {
	Seq    int64     `json:"seq"`
	Emoji  string    `json:"emoji"`
	Kind   string    `json:"kind"`
	UserID string    `json:"userId,omitempty"`
	Name   string    `json:"name"`
	Guest  bool      `json:"guest"`
	Mine   bool      `json:"mine"`
	At     time.Time `json:"at"`
}

type meetingLiveView struct {
	OccurrenceID string `json:"occurrenceId"`
	// State: upcoming, live, ended or cancelled.
	State    string `json:"state"`
	Live     bool   `json:"live"`
	Admitted bool   `json:"admitted"`
	CanHost  bool   `json:"canHost"`
	Me       struct {
		Kind string `json:"kind"`
		Key  string `json:"key"`
	} `json:"me"`
	Chat           []meetingChatView     `json:"chat"`
	ChatCursor     int64                 `json:"chatCursor"`
	ChatMore       bool                  `json:"chatMore"`
	Hands          []meetingHandView     `json:"hands"`
	Polls          []meetingPollView     `json:"polls"`
	Reactions      []meetingReactionView `json:"reactions"`
	ReactionCursor int64                 `json:"reactionCursor"`
	ReactionEmoji  []string              `json:"reactionEmoji"`
	RetentionDays  int                   `json:"retentionDays"`
	PollAfterMs    int                   `json:"pollAfterMs"`
}

// liveViewer is who a view is built for.
type liveViewer struct {
	p     meetingParticipant
	guest bool
	// floor: 0 reads all of the occurrence's chat (admitted, live); otherwise
	// only lines posted inside the room history window (visibleChatFloor).
	floor int64
}

func memberNames(tx *gorm.DB, ids map[string]bool) (map[string]string, error) {
	out := map[string]string{}
	if len(ids) == 0 {
		return out, nil
	}
	for _, chunk := range chunkStrings(setKeys(ids), 500) {
		var users []User
		if e := tx.Select("id", "name").Where("id IN ?", chunk).Find(&users).Error; e != nil {
			return nil, e
		}
		for _, u := range users {
			out[u.ID] = u.Name
		}
	}
	return out, nil
}

func chatView(row ConnectMeetingChatMessage, v liveViewer, names map[string]string) meetingChatView {
	out := meetingChatView{ID: row.ID, Seq: row.Seq, AuthorKind: row.AuthorKind, Body: row.Body, CreatedAt: row.CreatedAt}
	out.Mine = row.AuthorKind == v.p.Kind && row.AuthorID == v.p.ID
	if out.Mine {
		out.ClientMessageID = row.ClientMessageID
	}
	if row.AuthorKind == meetingPartGuest {
		out.Guest, out.AuthorName = true, row.AuthorName
		if !v.guest || out.Mine {
			out.AuthorID = row.AuthorID
		}
	} else {
		out.AuthorName = names[row.AuthorID]
		if !v.guest {
			out.AuthorID = row.AuthorID
		}
	}
	return out
}

func loadMeetingHands(tx *gorm.DB, o ConnectMeetingOccurrence) ([]ConnectMeetingHand, error) {
	var hands []ConnectMeetingHand
	e := tx.Where("company_id=? AND occurrence_id=? AND raised=?", o.CompanyID, o.ID, true).Order("raised_at, participant_key").Limit(500).Find(&hands).Error
	return hands, e
}

// handViews builds the queue for viewer v (one names read for the page).
func handViews(tx *gorm.DB, o ConnectMeetingOccurrence, v liveViewer) ([]meetingHandView, error) {
	hands, e := loadMeetingHands(tx, o)
	if e != nil {
		return nil, e
	}
	ids, guests := map[string]bool{}, []string{}
	for _, h := range hands {
		if h.ParticipantKind == meetingPartMember {
			ids[h.ParticipantID] = true
		} else {
			guests = append(guests, h.ParticipantID)
		}
	}
	names, e := memberNames(tx, ids)
	if e != nil {
		return nil, e
	}
	guestNames := map[string]string{}
	if len(guests) > 0 {
		var rows []ConnectMeetingGuest
		if e := tx.Select("id", "display_name").Where("company_id=? AND occurrence_id=? AND id IN ?", o.CompanyID, o.ID, guests).Find(&rows).Error; e != nil {
			return nil, e
		}
		for _, g := range rows {
			guestNames[g.ID] = g.DisplayName
		}
	}
	out := []meetingHandView{}
	for i, h := range hands {
		hv := meetingHandView{Position: i + 1, Kind: h.ParticipantKind, Mine: h.ParticipantKey == v.p.key()}
		if h.RaisedAt != nil {
			hv.RaisedAt = *h.RaisedAt
		}
		if h.ParticipantKind == meetingPartGuest {
			hv.Guest, hv.Name = true, guestNames[h.ParticipantID]
		} else {
			hv.Name = names[h.ParticipantID]
			if !v.guest {
				hv.UserID = h.ParticipantID
			}
		}
		// Members (a host lowers by key) see every key; a guest only its own.
		if !v.guest || hv.Mine {
			hv.ParticipantKey = h.ParticipantKey
		}
		out = append(out, hv)
	}
	return out, nil
}

// pollViews: the occurrence's polls whose fixed audience includes the
// viewer, with their tallies.
func pollViews(tx *gorm.DB, o ConnectMeetingOccurrence, v liveViewer) ([]meetingPollView, error) {
	var mine []ConnectMeetingPollVoter
	if e := tx.Joins("JOIN connect_meeting_polls p ON p.id=connect_meeting_poll_voters.poll_id AND p.company_id=connect_meeting_poll_voters.company_id").
		Where("connect_meeting_poll_voters.company_id=? AND connect_meeting_poll_voters.participant_key=? AND p.occurrence_id=? AND p.content_purged=?", o.CompanyID, v.p.key(), o.ID, false).
		Find(&mine).Error; e != nil {
		return nil, e
	}
	out := []meetingPollView{}
	if len(mine) == 0 {
		return out, nil
	}
	ids, choice := []string{}, map[string]int{}
	for _, m := range mine {
		ids, choice[m.PollID] = append(ids, m.PollID), m.Choice
	}
	var polls []ConnectMeetingPoll
	if e := tx.Where("company_id=? AND occurrence_id=? AND id IN ?", o.CompanyID, o.ID, ids).Order("created_at, id").Find(&polls).Error; e != nil {
		return nil, e
	}
	var tallies []struct {
		PollID string
		Choice int
		N      int
	}
	if e := tx.Model(&ConnectMeetingPollVoter{}).Select("poll_id, choice, COUNT(*) AS n").Where("company_id=? AND poll_id IN ?", o.CompanyID, ids).Group("poll_id, choice").Scan(&tallies).Error; e != nil {
		return nil, e
	}
	byPoll := map[string][]struct {
		Choice, N int
	}{}
	for _, t := range tallies {
		byPoll[t.PollID] = append(byPoll[t.PollID], struct{ Choice, N int }{t.Choice, t.N})
	}
	for _, p := range polls {
		view := meetingPollView{ID: p.ID, Question: p.Question, Options: p.Options, State: p.State, Counts: make([]int, len(p.Options)), MyChoice: choice[p.ID], Version: p.Version, CreatedAt: p.CreatedAt, ClosedAt: p.ClosedAt}
		for _, t := range byPoll[p.ID] {
			view.Audience += t.N
			if t.Choice >= 0 && t.Choice < len(view.Counts) {
				view.Counts[t.Choice] += t.N
				view.Votes += t.N
			}
		}
		out = append(out, view)
	}
	return out, nil
}

type liveQuery struct{ chatAfter, reactionAfter int64 }

func parseLiveQuery(r *http.Request) liveQuery {
	q := r.URL.Query()
	chat, _ := strconv.ParseInt(q.Get("chatAfter"), 10, 64)
	reaction, _ := strconv.ParseInt(q.Get("reactionAfter"), 10, 64)
	return liveQuery{max(chat, 0), max(reaction, 0)}
}

// loadMeetingLiveView builds the occurrence's live (or after-meeting) view.
func (s *Server) loadMeetingLiveView(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, c Conversation, v liveViewer, admitted bool, q liveQuery, now time.Time) (meetingLiveView, error) {
	out := meetingLiveView{OccurrenceID: o.ID, State: meetingLiveState(m, o, now), Admitted: admitted, Chat: []meetingChatView{}, Hands: []meetingHandView{}, Polls: []meetingPollView{}, Reactions: []meetingReactionView{},
		ReactionEmoji: meetingReactionEmoji, RetentionDays: int(s.meetingChatRetention(c) / (24 * time.Hour)), PollAfterMs: meetingLivePollMs, ChatCursor: q.chatAfter}
	out.Live = out.State == "live"
	out.Me.Kind, out.Me.Key = v.p.Kind, v.p.key()
	query := tx.Where("company_id=? AND occurrence_id=? AND content_purged=? AND seq>?", o.CompanyID, o.ID, false, q.chatAfter)
	if v.floor > 0 {
		query = query.Where("room_sequence>=?", v.floor)
	}
	var rows []ConnectMeetingChatMessage
	if e := query.Order("seq").Limit(meetingChatPage + 1).Find(&rows).Error; e != nil {
		return out, e
	}
	if len(rows) > meetingChatPage {
		rows, out.ChatMore = rows[:meetingChatPage], true
	}
	ids := map[string]bool{}
	for _, row := range rows {
		if row.AuthorKind == meetingPartMember {
			ids[row.AuthorID] = true
		}
	}
	names, e := memberNames(tx, ids)
	if e != nil {
		return out, e
	}
	for _, row := range rows {
		out.Chat = append(out.Chat, chatView(row, v, names))
		out.ChatCursor = row.Seq
	}
	if out.Live && admitted {
		if out.Hands, e = handViews(tx, o, v); e != nil {
			return out, e
		}
		reactions, cursor := s.meetingReactions.since(o.ID, q.reactionAfter, now)
		out.ReactionCursor = cursor
		for _, r := range reactions {
			rv := meetingReactionView{Seq: r.Seq, Emoji: r.Emoji, Kind: r.Kind, Name: r.Name, Guest: r.Kind == meetingPartGuest, Mine: r.Kind == v.p.Kind && r.ID == v.p.ID, At: r.At}
			if r.Kind == meetingPartMember && !v.guest {
				rv.UserID = r.ID
			}
			out.Reactions = append(out.Reactions, rv)
		}
	}
	if out.Polls, e = pollViews(tx, o, v); e != nil {
		return out, e
	}
	return out, nil
}

// --- Writes shared by members and guests ---------------------------------------------------

type meetingChatInput struct {
	ClientMessageID string `json:"clientMessageId"`
	Body            string `json:"body"`
}

func (in meetingChatInput) validate() error {
	if !clean(in.ClientMessageID, 100) {
		return invalid("A client message ID up to 100 characters is required.")
	}
	return validMeetingChatBody(in.Body)
}

// postMeetingChatLocked appends one line (idempotent per author and client
// message ID) under the room row lock, which orders seq.
func postMeetingChatLocked(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, roomSequence int64, in meetingChatInput, now time.Time) (ConnectMeetingChatMessage, bool, error) {
	var old ConnectMeetingChatMessage
	if e := tx.Where("company_id=? AND occurrence_id=? AND author_kind=? AND author_id=? AND client_message_id=?", o.CompanyID, o.ID, p.Kind, p.ID, in.ClientMessageID).Limit(1).Find(&old).Error; e != nil {
		return old, false, e
	}
	if old.ID != "" {
		if old.RequestHash != payloadHash(in) {
			return old, false, conflict()
		}
		return old, false, nil
	}
	var last struct{ Seq int64 }
	if e := tx.Model(&ConnectMeetingChatMessage{}).Select("COALESCE(MAX(seq),0) AS seq").Where("company_id=? AND occurrence_id=?", o.CompanyID, o.ID).Scan(&last).Error; e != nil {
		return old, false, e
	}
	row := ConnectMeetingChatMessage{ID: newID("mchat"), CompanyID: o.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: o.ConversationID, Seq: last.Seq + 1, AuthorKind: p.Kind, AuthorID: p.ID,
		ClientMessageID: in.ClientMessageID, RequestHash: payloadHash(in), Body: in.Body, RoomSequence: roomSequence, CreatedAt: now}
	if p.Kind == meetingPartGuest {
		row.AuthorName = p.Name
	}
	return row, true, tx.Create(&row).Error
}

// raiseMeetingHandLocked raises p's hand (idempotent: a raised hand keeps its
// place). The server clock orders the queue.
func raiseMeetingHandLocked(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
	var h ConnectMeetingHand
	if e := lockCommunicationRow(tx, "UPDATE").Where("occurrence_id=? AND participant_key=?", o.ID, p.key()).Limit(1).Find(&h).Error; e != nil {
		return false, e
	}
	if h.OccurrenceID != "" && h.Raised {
		return false, nil
	}
	if h.OccurrenceID == "" {
		h = ConnectMeetingHand{OccurrenceID: o.ID, ParticipantKey: p.key(), CompanyID: o.CompanyID, MeetingID: m.ID, ConversationID: o.ConversationID, ParticipantKind: p.Kind, ParticipantID: p.ID, Raised: true, RaisedAt: &now, Version: 1}
		if e := tx.Create(&h).Error; e != nil {
			return false, e
		}
	} else if e := tx.Model(&ConnectMeetingHand{}).Where("occurrence_id=? AND participant_key=? AND version=?", o.ID, p.key(), h.Version).
		Updates(map[string]any{"raised": true, "raised_at": now, "lowered_at": nil, "lowered_by": "", "version": h.Version + 1}).Error; e != nil {
		return false, e
	}
	return true, connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_hand_raised", map[string]any{"occurrenceId": o.ID, "participant": p.key(), "raised": false}, map[string]any{"occurrenceId": o.ID, "participant": p.key(), "raised": true, "raisedAt": now})
}

// lowerMeetingHandsLocked lowers the raised hands named by keys (all raised
// hands when all is set) on behalf of actor. Lowering a hand that is not
// raised changes nothing (idempotent).
func lowerMeetingHandsLocked(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, actor meetingParticipant, keys []string, all bool, now time.Time) (int, error) {
	q := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND occurrence_id=? AND raised=?", o.CompanyID, o.ID, true)
	if !all {
		q = q.Where("participant_key IN ?", keys)
	}
	var hands []ConnectMeetingHand
	if e := q.Order("raised_at, participant_key").Find(&hands).Error; e != nil {
		return 0, e
	}
	lowered := []string{}
	for _, h := range hands {
		if e := tx.Model(&ConnectMeetingHand{}).Where("occurrence_id=? AND participant_key=? AND version=?", h.OccurrenceID, h.ParticipantKey, h.Version).
			Updates(map[string]any{"raised": false, "lowered_at": now, "lowered_by": actor.key(), "version": h.Version + 1}).Error; e != nil {
			return 0, e
		}
		lowered = append(lowered, h.ParticipantKey)
		if !all {
			if e := connectAudit(tx, o.CompanyID, actor.ID, "meeting:"+m.ID, "connect_meeting_hand_lowered", map[string]any{"occurrenceId": o.ID, "participant": h.ParticipantKey, "raised": true},
				map[string]any{"occurrenceId": o.ID, "participant": h.ParticipantKey, "raised": false, "by": actor.key()}); e != nil {
				return 0, e
			}
		}
	}
	if all && len(lowered) > 0 {
		if e := connectAudit(tx, o.CompanyID, actor.ID, "meeting:"+m.ID, "connect_meeting_hands_lowered_all", map[string]any{"occurrenceId": o.ID, "raised": lowered}, map[string]any{"occurrenceId": o.ID, "raised": []string{}, "by": actor.key()}); e != nil {
			return 0, e
		}
	}
	return len(lowered), nil
}

type meetingLowerInput struct {
	ParticipantKey string `json:"participantKey"`
	All            bool   `json:"all"`
}

// lowerTargets applies the lowering rules: anyone lowers their own hand; only
// a host lowers someone else's hand or all hands.
func (in meetingLowerInput) targets(p meetingParticipant) ([]string, bool, error) {
	if in.All {
		if !p.Host {
			return nil, false, meetingHostOnlyError()
		}
		return nil, true, nil
	}
	key := in.ParticipantKey
	if key == "" {
		key = p.key()
	}
	if key != p.key() && !p.Host {
		return nil, false, meetingHostOnlyError()
	}
	if len(key) > 90 {
		return nil, false, invalid("Choose a participant.")
	}
	return []string{key}, false, nil
}

type meetingPollInput struct {
	RetryKey string   `json:"retryKey"`
	Question string   `json:"question"`
	Options  []string `json:"options"`
}

// meetingPollAudience is the fixed audience of a poll created now: the
// occurrence's admitted attendees (the meetingMemberAdmitted rule as a set:
// active room members who are not viewers, plus admitted guests).
// T038 SEAM: when attendance is recorded, use it here.
func meetingPollAudience(tx *gorm.DB, o ConnectMeetingOccurrence) ([]ConnectMeetingPollVoter, error) {
	var members []ConversationMember
	if e := tx.Select("user_id").Where("company_id=? AND conversation_id=? AND active=? AND role<>?", o.CompanyID, o.ConversationID, true, "viewer").Find(&members).Error; e != nil {
		return nil, e
	}
	var guests []ConnectMeetingGuest
	if e := tx.Select("id").Where("company_id=? AND occurrence_id=? AND state=?", o.CompanyID, o.ID, guestAdmitted).Find(&guests).Error; e != nil {
		return nil, e
	}
	out := []ConnectMeetingPollVoter{}
	for _, m := range members {
		out = append(out, ConnectMeetingPollVoter{ParticipantKey: "m:" + m.UserID, CompanyID: o.CompanyID, ParticipantKind: meetingPartMember, ParticipantID: m.UserID, Choice: -1})
	}
	for _, g := range guests {
		out = append(out, ConnectMeetingPollVoter{ParticipantKey: "g:" + g.ID, CompanyID: o.CompanyID, ParticipantKind: meetingPartGuest, ParticipantID: g.ID, Choice: -1})
	}
	return out, nil
}

func createMeetingPollLocked(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, in meetingPollInput, now time.Time) (ConnectMeetingPoll, bool, error) {
	var old ConnectMeetingPoll
	if e := tx.Where("company_id=? AND created_by=? AND retry_key=?", o.CompanyID, p.ID, in.RetryKey).Limit(1).Find(&old).Error; e != nil {
		return old, false, e
	}
	if old.ID != "" {
		if old.RequestHash != payloadHash(in) || old.OccurrenceID != o.ID {
			return old, false, conflict()
		}
		return old, false, nil
	}
	var n int64
	if e := tx.Model(&ConnectMeetingPoll{}).Where("company_id=? AND occurrence_id=?", o.CompanyID, o.ID).Count(&n).Error; e != nil {
		return old, false, e
	}
	if n >= maxMeetingPolls {
		return old, false, &apiError{409, "too_many_polls", "This meeting already has 20 polls.", nil}
	}
	audience, e := meetingPollAudience(tx, o)
	if e != nil {
		return old, false, e
	}
	if len(audience) > maxMeetingPollAudience {
		return old, false, &apiError{422, "poll_audience_too_large", "Polls work in meetings of up to 1,000 attendees.", nil}
	}
	poll := ConnectMeetingPoll{ID: newID("mpoll"), CompanyID: o.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: o.ConversationID, CreatedBy: p.ID, RetryKey: in.RetryKey, RequestHash: payloadHash(in),
		Question: strings.TrimSpace(in.Question), Options: in.Options, State: "open", Version: 1, CreatedAt: now}
	if e := tx.Create(&poll).Error; e != nil {
		return poll, false, e
	}
	for i := range audience {
		audience[i].PollID = poll.ID
	}
	if len(audience) > 0 {
		if e := tx.CreateInBatches(&audience, 200).Error; e != nil {
			return poll, false, e
		}
	}
	return poll, true, connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_poll_created", nil, map[string]any{"occurrenceId": o.ID, "pollId": poll.ID, "options": len(poll.Options), "audience": len(audience)})
}

func lockMeetingPoll(tx *gorm.DB, o ConnectMeetingOccurrence, id string) (ConnectMeetingPoll, error) {
	var poll ConnectMeetingPoll
	e := lockCommunicationRow(tx, "UPDATE").First(&poll, "company_id=? AND occurrence_id=? AND id=? AND content_purged=?", o.CompanyID, o.ID, id, false).Error
	if e == gorm.ErrRecordNotFound {
		return poll, missing()
	}
	return poll, e
}

// voteMeetingPollLocked records p's choice. Outside the fixed audience the
// poll does not exist (404, like a poll of another meeting).
func voteMeetingPollLocked(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, pollID string, choice int, now time.Time) error {
	poll, e := lockMeetingPoll(tx, o, pollID)
	if e != nil {
		return e
	}
	var voter ConnectMeetingPollVoter
	if e := tx.Where("poll_id=? AND participant_key=?", poll.ID, p.key()).Limit(1).Find(&voter).Error; e != nil {
		return e
	}
	if voter.PollID == "" || voter.ParticipantID != p.ID || voter.ParticipantKind != p.Kind {
		return missing()
	}
	if poll.State != "open" {
		return &apiError{409, "poll_closed", "This poll is closed.", nil}
	}
	if choice < 0 || choice >= len(poll.Options) {
		return invalid("Choose one of the poll's options.")
	}
	if voter.Choice == choice {
		return nil
	}
	if e := tx.Model(&ConnectMeetingPollVoter{}).Where("poll_id=? AND participant_key=?", poll.ID, p.key()).Updates(map[string]any{"choice": choice, "voted_at": now}).Error; e != nil {
		return e
	}
	// The audit says that the person voted, never what they chose.
	return connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_poll_voted", map[string]any{"pollId": poll.ID, "voted": voter.Choice >= 0}, map[string]any{"pollId": poll.ID, "voted": true})
}

// --- Member handlers --------------------------------------------------------------------

// loadMeetingOccurrence reads the meeting and one of its occurrences in the
// room of scope a (a removed occurrence does not exist).
func loadMeetingOccurrence(tx *gorm.DB, a *conversationScope, meetingID, occurrenceID string) (ConnectMeeting, ConnectMeetingOccurrence, error) {
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	if e := tx.First(&m, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, meetingID, a.Conversation.ID).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return m, o, missing()
		}
		return m, o, e
	}
	if e := tx.First(&o, "company_id=? AND meeting_id=? AND id=? AND state<>?", a.CompanyID, m.ID, occurrenceID, meetingRemoved).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return m, o, missing()
		}
		return m, o, e
	}
	return m, o, nil
}

// memberLiveParticipant: the caller as an admitted participant of a live
// occurrence, or why not.
func memberLiveParticipant(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (meetingParticipant, error) {
	if a.previewOnly() {
		return meetingParticipant{}, missing()
	}
	if state := meetingLiveState(m, o, now); state != "live" {
		return meetingParticipant{}, meetingNotLiveError(state)
	}
	if !meetingMemberAdmitted(a, m, o) {
		return meetingParticipant{}, meetingNotAdmittedError()
	}
	p := meetingParticipant{Kind: meetingPartMember, ID: a.UserID, Host: meetingIsHost(a, m)}
	names, e := memberNames(tx, map[string]bool{a.UserID: true})
	if e != nil {
		return p, e
	}
	p.Name = names[a.UserID]
	return p, nil
}

// memberLiveWrite runs fn for an admitted member of a live occurrence inside
// the room transaction, then wakes the room's member sockets.
func (s *Server) memberLiveWrite(r *http.Request, event string, fn func(*gorm.DB, *conversationScope, ConnectMeeting, ConnectMeetingOccurrence, meetingParticipant, time.Time) error) error {
	meeting, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	changed := false
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if m, o, e = loadMeetingOccurrence(tx, a, meeting.ID, r.PathValue("oid")); e != nil {
			return e
		}
		now := time.Now().UTC()
		p, e := memberLiveParticipant(tx, a, m, o, now)
		if e != nil {
			return e
		}
		changed = true
		return fn(tx, a, m, o, p, now)
	})
	if e == nil && changed && event != "" {
		s.meetingLiveChanged(o, event, nil)
	}
	return e
}

func (s *Server) getMeetingLive(w http.ResponseWriter, r *http.Request) error {
	meeting, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	q := parseLiveQuery(r)
	var out meetingLiveView
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if a.previewOnly() {
			return missing()
		}
		m, o, e := loadMeetingOccurrence(tx, a, meeting.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		p := meetingParticipant{Kind: meetingPartMember, ID: a.UserID}
		admitted := meetingLiveState(m, o, now) == "live" && meetingMemberAdmitted(a, m, o)
		v := liveViewer{p: p}
		if !admitted {
			v.floor = visibleChatFloor(a)
		}
		if out, e = s.loadMeetingLiveView(tx, m, o, a.Conversation, v, admitted, q, now); e != nil {
			return e
		}
		out.CanHost = out.Live && meetingIsHost(a, m)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) postMeetingChat(w http.ResponseWriter, r *http.Request) error {
	var input meetingChatInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if e := input.validate(); e != nil {
		return e
	}
	var out meetingChatView
	e := s.memberLiveWrite(r, "chat", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) error {
		row, _, e := postMeetingChatLocked(tx, m, o, p, a.Conversation.NextSequence, input, now)
		if e != nil {
			return e
		}
		out = chatView(row, liveViewer{p: p}, map[string]string{p.ID: p.Name})
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"message": out})
}

func (s *Server) raiseMeetingHand(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var hands []meetingHandView
	e := s.memberLiveWrite(r, "hands", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) error {
		if _, e := raiseMeetingHandLocked(tx, m, o, p, now); e != nil {
			return e
		}
		var e error
		hands, e = handViews(tx, o, liveViewer{p: p})
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"hands": hands})
}

func (s *Server) lowerMeetingHand(w http.ResponseWriter, r *http.Request) error {
	var input meetingLowerInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var hands []meetingHandView
	e := s.memberLiveWrite(r, "hands", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) error {
		keys, all, e := input.targets(p)
		if e != nil {
			return e
		}
		if _, e := lowerMeetingHandsLocked(tx, m, o, p, keys, all, now); e != nil {
			return e
		}
		hands, e = handViews(tx, o, liveViewer{p: p})
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"hands": hands})
}

func (s *Server) createMeetingPoll(w http.ResponseWriter, r *http.Request) error {
	var input meetingPollInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.RetryKey, 100) || !clean(input.Question, 240) {
		return invalid("Ask a question of up to 240 characters.")
	}
	if e := validatePollOptions(input.Options); e != nil {
		return e
	}
	var out meetingPollView
	e := s.memberLiveWrite(r, "polls", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) error {
		if !p.Host {
			return meetingHostOnlyError()
		}
		poll, _, e := createMeetingPollLocked(tx, m, o, p, input, now)
		if e != nil {
			return e
		}
		return findPollView(tx, o, p, poll.ID, &out)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"poll": out})
}

// findPollView sets out to poll id as p sees it (404 outside its audience).
func findPollView(tx *gorm.DB, o ConnectMeetingOccurrence, p meetingParticipant, id string, out *meetingPollView) error {
	views, e := pollViews(tx, o, liveViewer{p: p, guest: p.Kind == meetingPartGuest})
	if e != nil {
		return e
	}
	for _, v := range views {
		if v.ID == id {
			*out = v
			return nil
		}
	}
	return missing()
}

type meetingVoteInput struct {
	Choice *int `json:"choice"`
}

func (s *Server) voteMeetingPoll(w http.ResponseWriter, r *http.Request) error {
	var input meetingVoteInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Choice == nil {
		return invalid("Choose one of the poll's options.")
	}
	var out meetingPollView
	e := s.memberLiveWrite(r, "polls", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) error {
		if e := voteMeetingPollLocked(tx, m, o, p, r.PathValue("pid"), *input.Choice, now); e != nil {
			return e
		}
		return findPollView(tx, o, p, r.PathValue("pid"), &out)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"poll": out})
}

func (s *Server) closeMeetingPoll(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var out meetingPollView
	e := s.memberLiveWrite(r, "polls", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) error {
		if !p.Host {
			return meetingHostOnlyError()
		}
		poll, e := lockMeetingPoll(tx, o, r.PathValue("pid"))
		if e != nil {
			return e
		}
		if poll.State == "open" {
			if e := tx.Model(&ConnectMeetingPoll{}).Where("id=? AND version=?", poll.ID, poll.Version).Updates(map[string]any{"state": "closed", "closed_at": now, "version": poll.Version + 1}).Error; e != nil {
				return e
			}
			if e := connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_poll_closed", map[string]any{"pollId": poll.ID, "state": "open"}, map[string]any{"pollId": poll.ID, "state": "closed"}); e != nil {
				return e
			}
		}
		return findPollView(tx, o, p, poll.ID, &out)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"poll": out})
}

type meetingReactionInput struct {
	Emoji string `json:"emoji"`
}

func (s *Server) sendMeetingReaction(w http.ResponseWriter, r *http.Request) error {
	var input meetingReactionInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Emoji, meetingReactionEmoji...) {
		return invalid("Choose one of the meeting reactions.")
	}
	meeting, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var p meetingParticipant
	var o ConnectMeetingOccurrence
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		m, occurrence, e := loadMeetingOccurrence(tx, a, meeting.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		o = occurrence
		p, e = memberLiveParticipant(tx, a, m, o, time.Now().UTC())
		return e
	})
	if e != nil {
		return e
	}
	return s.acceptMeetingReaction(w, o, p, input.Emoji)
}

// acceptMeetingReaction rate-limits, buffers and broadcasts one reaction. It
// writes nothing to the database.
func (s *Server) acceptMeetingReaction(w http.ResponseWriter, o ConnectMeetingOccurrence, p meetingParticipant, emoji string) error {
	now := time.Now().UTC()
	if !s.meetingReactions.allow(o.ID, p.key(), now) {
		return meetingReactionLimited()
	}
	reaction := s.meetingReactions.add(meetingReaction{Occurrence: o.ID, Emoji: emoji, Kind: p.Kind, ID: p.ID, Name: p.Name}, now)
	s.meetingLiveChanged(o, "reaction", &reaction)
	return respond(w, 202, map[string]any{"accepted": true, "seq": reaction.Seq})
}

// meetingLiveChanged wakes the room's member sockets after a commit (or for a
// reaction). Guests and socketless members poll the live view.
func (s *Server) meetingLiveChanged(o ConnectMeetingOccurrence, event string, reaction *meetingReaction) {
	if s.realtime == nil {
		return
	}
	s.realtime.meetingLive(meetingLiveJob{company: o.CompanyID, room: o.ConversationID, occurrence: o.ID, event: event, reaction: reaction}, true)
}

// --- Guest handlers ----------------------------------------------------------------------

func guestLiveParticipant(gc *guestContext, now time.Time) (meetingParticipant, error) {
	if gc.Guest.State != guestAdmitted {
		return meetingParticipant{}, guestNotAdmitted()
	}
	if state := meetingLiveState(gc.Meeting, gc.Occurrence, now); state != "live" {
		return meetingParticipant{}, meetingNotLiveError(state)
	}
	return meetingParticipant{Kind: meetingPartGuest, ID: gc.Guest.ID, Name: gc.Guest.DisplayName}, nil
}

// guestLiveWrite runs fn for an admitted guest of a live occurrence inside
// the guest write boundary (organizer membership, room row, guest row).
func (s *Server) guestLiveWrite(r *http.Request, event string, fn func(*gorm.DB, *guestContext, meetingParticipant, time.Time) error) error {
	var o ConnectMeetingOccurrence
	e := s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		now := time.Now().UTC()
		p, e := guestLiveParticipant(gc, now)
		if e != nil {
			return e
		}
		o = gc.Occurrence
		return fn(tx, gc, p, now)
	})
	if e == nil && event != "" {
		s.meetingLiveChanged(o, event, nil)
	}
	return e
}

func (s *Server) guestMeetingLive(w http.ResponseWriter, r *http.Request) error {
	q := parseLiveQuery(r)
	var out meetingLiveView
	e := s.withMeetingGuestRead(r, func(tx *gorm.DB, gc *guestContext) error {
		if gc.Guest.State != guestAdmitted {
			return guestNotAdmitted()
		}
		var c Conversation
		if e := tx.First(&c, "company_id=? AND id=?", gc.Occurrence.CompanyID, gc.Occurrence.ConversationID).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		p := meetingParticipant{Kind: meetingPartGuest, ID: gc.Guest.ID, Name: gc.Guest.DisplayName}
		var e error
		out, e = s.loadMeetingLiveView(tx, gc.Meeting, gc.Occurrence, c, liveViewer{p: p, guest: true}, true, q, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) guestPostMeetingChat(w http.ResponseWriter, r *http.Request) error {
	var input meetingChatInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if e := input.validate(); e != nil {
		return e
	}
	var out meetingChatView
	e := s.guestLiveWrite(r, "chat", func(tx *gorm.DB, gc *guestContext, p meetingParticipant, now time.Time) error {
		var c Conversation
		if e := tx.First(&c, "company_id=? AND id=?", gc.Occurrence.CompanyID, gc.Occurrence.ConversationID).Error; e != nil {
			return e
		}
		row, _, e := postMeetingChatLocked(tx, gc.Meeting, gc.Occurrence, p, c.NextSequence, input, now)
		if e != nil {
			return e
		}
		out = chatView(row, liveViewer{p: p, guest: true}, nil)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"message": out})
}

func (s *Server) guestRaiseMeetingHand(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var hands []meetingHandView
	e := s.guestLiveWrite(r, "hands", func(tx *gorm.DB, gc *guestContext, p meetingParticipant, now time.Time) error {
		if _, e := raiseMeetingHandLocked(tx, gc.Meeting, gc.Occurrence, p, now); e != nil {
			return e
		}
		var e error
		hands, e = handViews(tx, gc.Occurrence, liveViewer{p: p, guest: true})
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"hands": hands})
}

func (s *Server) guestLowerMeetingHand(w http.ResponseWriter, r *http.Request) error {
	var input meetingLowerInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var hands []meetingHandView
	e := s.guestLiveWrite(r, "hands", func(tx *gorm.DB, gc *guestContext, p meetingParticipant, now time.Time) error {
		keys, all, e := input.targets(p) // a guest is never a host: own hand only
		if e != nil {
			return e
		}
		if _, e := lowerMeetingHandsLocked(tx, gc.Meeting, gc.Occurrence, p, keys, all, now); e != nil {
			return e
		}
		hands, e = handViews(tx, gc.Occurrence, liveViewer{p: p, guest: true})
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"hands": hands})
}

func (s *Server) guestVoteMeetingPoll(w http.ResponseWriter, r *http.Request) error {
	var input meetingVoteInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Choice == nil {
		return invalid("Choose one of the poll's options.")
	}
	var out meetingPollView
	e := s.guestLiveWrite(r, "polls", func(tx *gorm.DB, gc *guestContext, p meetingParticipant, now time.Time) error {
		if e := voteMeetingPollLocked(tx, gc.Meeting, gc.Occurrence, p, r.PathValue("pid"), *input.Choice, now); e != nil {
			return e
		}
		return findPollView(tx, gc.Occurrence, p, r.PathValue("pid"), &out)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"poll": out})
}

func (s *Server) guestSendMeetingReaction(w http.ResponseWriter, r *http.Request) error {
	var input meetingReactionInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Emoji, meetingReactionEmoji...) {
		return invalid("Choose one of the meeting reactions.")
	}
	var p meetingParticipant
	var o ConnectMeetingOccurrence
	e := s.withMeetingGuestRead(r, func(tx *gorm.DB, gc *guestContext) error {
		var e error
		p, e = guestLiveParticipant(gc, time.Now().UTC())
		o = gc.Occurrence
		return e
	})
	if e != nil {
		return e
	}
	return s.acceptMeetingReaction(w, o, p, input.Emoji)
}

// --- Retention -------------------------------------------------------------------------------

// RunMeetingChatRetention purges meeting chat lines and polls older than
// their room's retention (meetingChatRetention): a purged line keeps no body
// and is no longer shown; a purged poll keeps no question, options or votes.
func (s *Server) RunMeetingChatRetention(ctx context.Context) (int, error) {
	type room struct{ CompanyID, ConversationID string }
	rooms := map[room]bool{}
	for _, model := range []any{&ConnectMeetingChatMessage{}, &ConnectMeetingPoll{}} {
		var rows []room
		if e := s.db.WithContext(ctx).Model(model).Distinct("company_id", "conversation_id").Where("content_purged=?", false).Limit(500).Scan(&rows).Error; e != nil {
			return 0, e
		}
		for _, r := range rows {
			rooms[r] = true
		}
	}
	now := time.Now().UTC()
	purged := 0
	for r := range rooms {
		if ctx.Err() != nil {
			return purged, ctx.Err()
		}
		var c Conversation
		cutoff := now
		if e := s.db.WithContext(ctx).Where("company_id=? AND id=?", r.CompanyID, r.ConversationID).Limit(1).Find(&c).Error; e != nil {
			return purged, e
		}
		if c.ID != "" {
			cutoff = now.Add(-s.meetingChatRetention(c))
		}
		e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			res := tx.Model(&ConnectMeetingChatMessage{}).Where("company_id=? AND conversation_id=? AND content_purged=? AND created_at<?", r.CompanyID, r.ConversationID, false, cutoff).
				Updates(map[string]any{"body": "", "content_purged": true})
			if res.Error != nil {
				return res.Error
			}
			purged += int(res.RowsAffected)
			var polls []ConnectMeetingPoll
			if e := tx.Select("id").Where("company_id=? AND conversation_id=? AND content_purged=? AND created_at<?", r.CompanyID, r.ConversationID, false, cutoff).Limit(500).Find(&polls).Error; e != nil {
				return e
			}
			for _, p := range polls {
				if e := tx.Model(&ConnectMeetingPollVoter{}).Where("poll_id=?", p.ID).Updates(map[string]any{"choice": -1, "voted_at": nil}).Error; e != nil {
					return e
				}
				if e := tx.Model(&ConnectMeetingPoll{}).Where("id=?", p.ID).Updates(map[string]any{"question": "Expired poll", "options": "[]", "state": "closed", "content_purged": true}).Error; e != nil {
					return e
				}
				purged++
			}
			return nil
		})
		if e != nil {
			return purged, e
		}
	}
	return purged, nil
}

func (s *Server) meetingLiveRoutes() {
	base := "/api/companies/{cid}/meetings/{mid}/occurrences/{oid}"
	s.route("GET "+base+"/live", s.getMeetingLive)
	s.route("POST "+base+"/chat", s.postMeetingChat)
	s.route("POST "+base+"/hands/raise", s.raiseMeetingHand)
	s.route("POST "+base+"/hands/lower", s.lowerMeetingHand)
	s.route("POST "+base+"/reactions", s.sendMeetingReaction)
	s.route("POST "+base+"/polls", s.createMeetingPoll)
	s.route("POST "+base+"/polls/{pid}/vote", s.voteMeetingPoll)
	s.route("POST "+base+"/polls/{pid}/close", s.closeMeetingPoll)
	s.guestRoute("GET /api/meeting-guest/live", s.guestMeetingLive)
	s.guestRoute("POST /api/meeting-guest/chat", s.guestPostMeetingChat)
	s.guestRoute("POST /api/meeting-guest/hands/raise", s.guestRaiseMeetingHand)
	s.guestRoute("POST /api/meeting-guest/hands/lower", s.guestLowerMeetingHand)
	s.guestRoute("POST /api/meeting-guest/reactions", s.guestSendMeetingReaction)
	s.guestRoute("POST /api/meeting-guest/polls/{pid}/vote", s.guestVoteMeetingPoll)
}
