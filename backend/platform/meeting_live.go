package platform

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sort"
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
//     "admitted to the occurrence" is meetingMemberAdmitted (the T038 lobby);
//   - a guest through its own credential (withMeetingGuestRead/Write: link,
//     lobby state, occurrence, organizer authority, end + 15 minute grace),
//     and only once admitted.
//
// While the occurrence is live (from meetingJoinLead before its start until
// meetingGuestOverrun after its end; meetingLiveState) admitted participants
// chat, raise and lower hands, react and vote; a room member who is not
// admitted reads nothing of the live meeting. Afterwards nothing is written;
// guests have no access at all, and room members keep READ access to the
// chat as the room's history policy allows (memberChatWindow: a line is
// visible when it was posted inside the reader's current history window, by
// room sequence AND by time, failing closed) and to the polls whose fixed
// audience they were in.
//
// Retention: meeting chat, polls and hand rows follow the room's message
// retention, the one rule in meetingChatRetention. Reactions are never
// stored: they reach the sockets of admitted members as realtime
// "meeting_live" frames and live for meetingReactionKeep in a per-replica
// memory buffer that polling clients (guests, members without a socket) read
// with a cursor. Reaction sequence numbers are per replica too: a polling
// client that lands on another replica restarts its cursor (since).
//
// Host actions (lower anyone's hand or all hands, create and close polls,
// remove a chat line) belong to meetingIsHost (T039: the occurrence's host
// or a co-host). Hand, poll and moderation changes are audited (connect: prefix).
// A raised hand of someone who is no longer admitted is lowered by the
// system (sweepMeetingHandsLocked, audited). Chat lines cannot be edited or
// deleted by their author.

const (
	meetingPartMember = "member"
	meetingPartGuest  = "guest"

	meetingChatMaxRunes = 2000
	meetingChatPage     = 200
	// A per person and occurrence limit: at most meetingReactionLimit
	// reactions in any meetingReactionWindow (429 beyond it).
	meetingReactionLimit   = 10
	meetingReactionWindow  = 10 * time.Second
	meetingReactionKeep    = 10 * time.Second
	meetingReactionBuffer  = 200
	maxMeetingPolls        = 20
	maxMeetingPollAudience = 1000
	// pollAfterMs in the live view: how often a client without a socket
	// re-reads it. Live and admitted: every 2 s; before the meeting, or live
	// but not admitted: every 15 s; after it: 0 (read once, do not poll).
	meetingLivePollMs = 2000
	meetingSlowPollMs = 15000
)

// meetingRetentionPage is how many rooms one retention query pages through.
var meetingRetentionPage = 200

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
	OccurrenceID    string     `gorm:"primaryKey;size:80;index:connect_meeting_hands_queue,priority:2,where:raised"`
	ParticipantKey  string     `gorm:"primaryKey;size:90"`
	CompanyID       string     `gorm:"size:80;not null;index:connect_meeting_hands_queue,priority:1,where:raised;index:connect_meeting_hands_retention,priority:1"`
	MeetingID       string     `gorm:"size:80;not null"`
	ConversationID  string     `gorm:"size:80;not null;index:connect_meeting_hands_retention,priority:2"`
	ParticipantKind string     `gorm:"size:8;not null;check:connect_meeting_hands_participant_kind_check,participant_kind IN ('member','guest')"`
	ParticipantID   string     `gorm:"size:80;not null"`
	Raised          bool       `gorm:"not null"`
	RaisedAt        *time.Time `gorm:"index:connect_meeting_hands_queue,priority:3;index:connect_meeting_hands_retention,priority:3"`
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

// migrateMeetingLive creates the T040 tables from the models (migration 92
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

// meetingMemberAdmitted: whether a member takes part in the live occurrence:
// a room member with full (not preview) access who may join the room's calls
// and whom the lobby (T038) lets in without a new decision of the host
// (meetingLobbyEntrants). Someone waiting in the lobby, turned away, or kept
// out by "everyone waits" or the lock reads and writes nothing live.
func meetingMemberAdmitted(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) (bool, error) {
	if a.previewOnly() || !a.can(roomCall) || m.ConversationID != a.Conversation.ID || o.MeetingID != m.ID {
		return false, nil
	}
	entrants, e := meetingLobbyEntrants(tx, m, o, []string{a.UserID})
	return entrants[a.UserID], e
}

// meetingIsHost: a moderator of the occurrence, as admission defines it
// (isMeetingHost: T039's host or a co-host of this occurrence).
func meetingIsHost(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) (bool, error) {
	return isMeetingHost(tx, a, m, o)
}

// meetingLiveState is "upcoming", "live", "ended" or "cancelled". Live is the
// join window plus the guests' 15 minute grace after the scheduled end; an
// occurrence a host ended for everyone (T039) is "ended" at once.
func meetingLiveState(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (string, error) {
	switch occurrenceScheduleDenial(m, o, now) {
	case "meeting_cancelled":
		return "cancelled", nil
	case "meeting_ended":
		return "ended", nil
	}
	if e := meetingOccurrenceEndedForAll(tx, m.CompanyID, o.ID); e != nil {
		var ended *apiError
		if errors.As(e, &ended) {
			return "ended", nil
		}
		return "", e
	}
	if now.Before(o.StartAt.Add(-meetingJoinLead)) {
		return "upcoming", nil
	}
	return "live", nil
}

// meetingMemberGate is one member's standing for the live meeting, computed
// in bulk (meetingAdmittedMembers) for sockets, the hand sweep and the poll
// audience.
type meetingMemberGate struct {
	Epoch, AccessEpoch int64
	Admitted           bool
}

// meetingAdmittedMembers applies the meetingMemberAdmitted rule to many
// members of room c at once: an active room member and active, not
// suspended, company member who is not a viewer (by room or company role), in
// a room that is not archived, not a blocked DM, and in an announcement
// channel only an owner or moderator (announcementAllows(roomCall)). For a
// joined member this is exactly !previewOnly() && can(roomCall)
// (TestMeetingAdmissionBatchMatchesScope), and the lobby of occurrence o must
// let the person in (meetingLobbyEntrants). Users absent from the result are
// not members at all.
func meetingAdmittedMembers(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence, users []string) (map[string]meetingMemberGate, error) {
	out := map[string]meetingMemberGate{}
	if len(users) == 0 {
		return out, nil
	}
	entrants, e := meetingLobbyEntrants(tx, m, o, users)
	if e != nil {
		return nil, e
	}
	blocked := false
	if c.Kind == "dm" {
		var n int64
		if e := tx.Model(&CommunicationBlock{}).Where("company_id=? AND user_id IN (SELECT user_id FROM conversation_members WHERE company_id=? AND conversation_id=?) AND blocked_user_id IN (SELECT user_id FROM conversation_members WHERE company_id=? AND conversation_id=?)", c.CompanyID, c.CompanyID, c.ID, c.CompanyID, c.ID).Count(&n).Error; e != nil {
			return nil, e
		}
		blocked = n > 0
	}
	ids := map[string]bool{}
	for _, u := range users {
		ids[u] = true
	}
	for _, chunk := range chunkStrings(setKeys(ids), 500) {
		var rows []ConversationMember
		if e := tx.Where("company_id=? AND conversation_id=? AND user_id IN ? AND active=?", c.CompanyID, c.ID, chunk, true).Find(&rows).Error; e != nil {
			return nil, e
		}
		var memberships []Membership
		if e := tx.Where("company_id=? AND user_id IN ? AND active=?", c.CompanyID, chunk, true).Find(&memberships).Error; e != nil {
			return nil, e
		}
		var suspended []User
		if e := tx.Select("id").Where("id IN ? AND suspended=?", chunk, true).Find(&suspended).Error; e != nil {
			return nil, e
		}
		company := map[string]Membership{}
		for _, m := range memberships {
			company[m.UserID] = m
		}
		off := map[string]bool{}
		for _, u := range suspended {
			off[u.ID] = true
		}
		for _, row := range rows {
			m, ok := company[row.UserID]
			if !ok {
				continue
			}
			role := row.Role
			if m.Role == "viewer" {
				role = "viewer"
			}
			admitted := entrants[row.UserID] && role != "viewer" && !c.Archived && !blocked && !off[row.UserID] &&
				(c.PostingPolicy != postingAnnouncement || announcementAllows(roomCall, in(role, "owner", "moderator")))
			out[row.UserID] = meetingMemberGate{Epoch: row.Epoch, AccessEpoch: m.AccessEpoch, Admitted: admitted}
		}
	}
	return out, nil
}

// meetingChatRetention is THE retention of meeting chat, polls and hand rows
// in room c. Product decision (T040): it follows the room's message
// retention; there is no separate meeting retention. Today no room has its
// own retention, so this is the company-wide
// COMMUNICATION_MESSAGE_RETENTION_DAYS. T051 (admin policy, audit and
// retention) adds per-channel retention: this function must then return the
// channel's retention, and meetingRetentionCandidates its shortest possible
// value. Change it here only.
func (s *Server) meetingChatRetention(c Conversation) time.Duration {
	return time.Duration(s.opts.MessageRetentionDays) * 24 * time.Hour
}

// meetingRetentionShortest bounds the candidate search of the retention job:
// no room keeps meeting content for less. Today every room has the global
// retention; with per-channel retention (T051) it must be the shortest one.
func (s *Server) meetingRetentionShortest() time.Duration {
	return time.Duration(s.opts.MessageRetentionDays) * 24 * time.Hour
}

// chatWindow: which of an occurrence's chat lines a reader who is not (or no
// longer) admitted may read. all: every line; none: no line; otherwise a line
// with room_sequence >= fromSequence AND created_at >= since.
type chatWindow struct {
	all, none    bool
	fromSequence int64
	since        time.Time
}

// memberChatWindow applies the room's history policy to meeting chat for a
// member after the meeting. A line records the room's last message sequence
// when it was posted (RoomSequence) and its time. The reader sees:
//   - everything in a public channel with full history (every reader sees
//     all of its history), and on a first membership whose window starts at
//     the room's first message (a private room's new member, T002.01);
//   - everything for a member of a from_join channel whose floor is 1
//     because the channel switched from full history while they were a
//     member (T002.01: the switch never revokes visible history; the same
//     floor the member's messages use, historyGrantedFull);
//   - otherwise only lines posted inside the CURRENT membership interval:
//     RoomSequence >= its first readable sequence - 1 (the room's last
//     message when the window opened) AND created_at >= its join time. Both
//     must hold, so an empty room (where every sequence is 0) and a rejoin
//     fail closed on time.
//
// Anything it cannot establish (no open interval, an unreadable join time)
// reads nothing.
func memberChatWindow(tx *gorm.DB, a *conversationScope) (chatWindow, error) {
	c := a.Conversation
	if c.fullPublic() {
		return chatWindow{all: true}, nil
	}
	if !a.Joined {
		return chatWindow{none: true}, nil
	}
	var intervals []ConversationInterval
	if e := tx.Where("company_id=? AND conversation_id=? AND user_id=?", a.CompanyID, c.ID, a.UserID).Order("joined_at, id").Limit(1000).Find(&intervals).Error; e != nil {
		return chatWindow{}, e
	}
	var current *ConversationInterval
	for i := range intervals {
		if intervals[i].ThroughSequence == nil {
			current = &intervals[i]
		}
	}
	if current == nil {
		return chatWindow{none: true}, nil
	}
	fromJoin := c.Public && c.HistoryVisibility == historyFromJoin
	if len(intervals) == 1 && !fromJoin && a.HistoryFromSequence <= 1 && current.FromSequence <= 1 {
		return chatWindow{all: true}, nil
	}
	since, e := time.Parse(time.RFC3339Nano, current.JoinedAt)
	if e != nil {
		return chatWindow{none: true}, nil
	}
	if fromJoin && a.HistoryFromSequence <= 1 {
		// T002.01: full -> from_join never revokes history a member could
		// already see; the switch resets every current member's floor to 1.
		// A floor of 1 in a from_join channel is such a full grant when the
		// channel's visibility changed during the member's current interval
		// (so it was full while they were a member); otherwise it is a join
		// into an empty from_join channel and the time rule below applies.
		full, e := historyGrantedFull(tx, c, since)
		if e != nil {
			return chatWindow{}, e
		}
		if full {
			return chatWindow{all: true}, nil
		}
	}
	return chatWindow{fromSequence: max(a.HistoryFromSequence-1, 0), since: since}, nil
}

// historyGrantedFull: whether public channel c's history visibility changed
// at or after since (its audited connect_room_history_visibility rows, written
// in the same commit as each change). An unreadable time counts as no change
// (fail closed).
func historyGrantedFull(tx *gorm.DB, c Conversation, since time.Time) (bool, error) {
	var rows []Activity
	if e := tx.Select("created_at").Where("company_id=? AND task_id=? AND action=?", c.CompanyID, "connect:room:"+c.ID, "connect_room_history_visibility").Order("created_at DESC").Limit(1000).Find(&rows).Error; e != nil {
		return false, e
	}
	for _, row := range rows {
		if at, e := time.Parse(time.RFC3339Nano, row.CreatedAt); e == nil && !at.Before(since) {
			return true, nil
		}
	}
	return false, nil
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
	// Removed: the seqs of lines at or before the chat cursor that a host
	// removed or retention purged since they were read (clients drop them).
	Removed []int64 `json:"removed"`
}

// liveViewer is who a view is built for.
type liveViewer struct {
	p     meetingParticipant
	guest bool
	// window: nil reads all of the occurrence's chat (admitted, live);
	// otherwise only the lines memberChatWindow allows.
	window *chatWindow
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

// staleMeetingHands: the raised hands (by participant key) whose person is no
// longer admitted: a member who left, was removed or lost call rights
// (meetingAdmittedMembers); a guest who left, was removed or is not
// admitted, or who is still "admitted" but denied by T037 right now
// (guestRecordDenial: its link revoked; occurrenceDenial: e.g.
// host_unavailable while the organizer lost authority).
func staleMeetingHands(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence, hands []ConnectMeetingHand, now time.Time) (map[string]bool, error) {
	members, guests := []string{}, []string{}
	for _, h := range hands {
		if h.ParticipantKind == meetingPartMember {
			members = append(members, h.ParticipantID)
		} else {
			guests = append(guests, h.ParticipantID)
		}
	}
	gates, e := meetingAdmittedMembers(tx, c, m, o, members)
	if e != nil {
		return nil, e
	}
	admittedGuests := map[string]bool{}
	if len(guests) > 0 {
		denied, e := occurrenceDenial(tx, m, o, now)
		if e != nil {
			return nil, e
		}
		var rows []ConnectMeetingGuest
		if denied == "" {
			if e := tx.Where("company_id=? AND occurrence_id=? AND state=? AND id IN ?", o.CompanyID, o.ID, guestAdmitted, guests).Find(&rows).Error; e != nil {
				return nil, e
			}
		}
		links := map[string]ConnectMeetingGuestLink{}
		for _, g := range rows {
			if _, ok := links[g.LinkID]; ok {
				continue
			}
			var link ConnectMeetingGuestLink
			if e := tx.Where("company_id=? AND id=?", g.CompanyID, g.LinkID).Limit(1).Find(&link).Error; e != nil {
				return nil, e
			}
			links[g.LinkID] = link
		}
		for _, g := range rows {
			if guestRecordDenial(&guestContext{Guest: g, Link: links[g.LinkID]}) == "" {
				admittedGuests[g.ID] = true
			}
		}
	}
	stale := map[string]bool{}
	for _, h := range hands {
		if h.ParticipantKind == meetingPartMember && !gates[h.ParticipantID].Admitted || h.ParticipantKind == meetingPartGuest && !admittedGuests[h.ParticipantID] {
			stale[h.ParticipantKey] = true
		}
	}
	return stale, nil
}

// handViews builds the queue for viewer v (one names read for the page). A
// hand whose person is no longer admitted is not shown, even before the
// sweep lowers it.
func handViews(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence, v liveViewer) ([]meetingHandView, error) {
	all, e := loadMeetingHands(tx, o)
	if e != nil {
		return nil, e
	}
	stale, e := staleMeetingHands(tx, c, m, o, all, time.Now().UTC())
	if e != nil {
		return nil, e
	}
	hands := []ConnectMeetingHand{}
	for _, h := range all {
		if !stale[h.ParticipantKey] {
			hands = append(hands, h)
		}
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
	state, e := meetingLiveState(tx, m, o, now)
	if e != nil {
		return meetingLiveView{}, e
	}
	out := meetingLiveView{OccurrenceID: o.ID, State: state, Admitted: admitted, Chat: []meetingChatView{}, Hands: []meetingHandView{}, Polls: []meetingPollView{}, Reactions: []meetingReactionView{},
		ReactionEmoji: meetingReactionEmoji, RetentionDays: int(s.meetingChatRetention(c) / (24 * time.Hour)), ChatCursor: q.chatAfter, Removed: []int64{}}
	out.Live = out.State == "live"
	switch {
	case out.State == "live" && admitted:
		out.PollAfterMs = meetingLivePollMs
	case out.State == "live" || out.State == "upcoming":
		// Before the meeting, and for a member who is not admitted to it
		// (nothing of the live meeting changes for them): slowly.
		out.PollAfterMs = meetingSlowPollMs
	}
	out.Me.Kind, out.Me.Key = v.p.Kind, v.p.key()
	if v.window != nil && v.window.none {
		return out, nil
	}
	query := tx.Where("company_id=? AND occurrence_id=? AND content_purged=? AND seq>?", o.CompanyID, o.ID, false, q.chatAfter)
	if v.window != nil && !v.window.all {
		query = query.Where("room_sequence>=? AND created_at>=?", v.window.fromSequence, v.window.since)
	}
	var rows []ConnectMeetingChatMessage
	if e := query.Order("seq").Limit(meetingChatPage + 1).Find(&rows).Error; e != nil {
		return out, e
	}
	if q.chatAfter > 0 {
		var removed []ConnectMeetingChatMessage
		if e := tx.Select("seq").Where("company_id=? AND occurrence_id=? AND content_purged=? AND seq<=?", o.CompanyID, o.ID, true, q.chatAfter).Order("seq DESC").Limit(meetingChatPage).Find(&removed).Error; e != nil {
			return out, e
		}
		for _, r := range removed {
			out.Removed = append(out.Removed, r.Seq)
		}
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
		if out.Hands, e = handViews(tx, c, m, o, v); e != nil {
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

// systemLowerHandsLocked lowers the given raised hands on the system's
// behalf, auditing each with the reason ("not_admitted", "meeting_over" or
// the guest's end state). Callers hold the room row lock.
func systemLowerHandsLocked(tx *gorm.DB, o ConnectMeetingOccurrence, hands []ConnectMeetingHand, reason string, now time.Time) (int, error) {
	n := 0
	for _, h := range hands {
		res := tx.Model(&ConnectMeetingHand{}).Where("occurrence_id=? AND participant_key=? AND version=? AND raised=?", h.OccurrenceID, h.ParticipantKey, h.Version, true).
			Updates(map[string]any{"raised": false, "lowered_at": now, "lowered_by": "system", "version": h.Version + 1})
		if res.Error != nil {
			return n, res.Error
		}
		if res.RowsAffected == 0 {
			continue
		}
		n++
		if e := connectAudit(tx, o.CompanyID, "system:"+reason, "meeting:"+h.MeetingID, "connect_meeting_hand_lowered", map[string]any{"occurrenceId": o.ID, "participant": h.ParticipantKey, "raised": true},
			map[string]any{"occurrenceId": o.ID, "participant": h.ParticipantKey, "raised": false, "by": "system", "reason": reason}); e != nil {
			return n, e
		}
	}
	return n, nil
}

// sweepMeetingHandsLocked lowers the raised hands of everyone no longer
// admitted (staleMeetingHands) and, once the occurrence is not live any
// more, every raised hand. Audited; callers hold the room row lock. It runs
// before every live write and in the hand sweep job.
func sweepMeetingHandsLocked(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (int, error) {
	hands, e := loadMeetingHands(tx, o)
	if e != nil || len(hands) == 0 {
		return 0, e
	}
	if state, e := meetingLiveState(tx, m, o, now); e != nil {
		return 0, e
	} else if state != "live" {
		return systemLowerHandsLocked(tx, o, hands, "meeting_over", now)
	}
	stale, e := staleMeetingHands(tx, c, m, o, hands, now)
	if e != nil {
		return 0, e
	}
	lower := []ConnectMeetingHand{}
	for _, h := range hands {
		if stale[h.ParticipantKey] {
			lower = append(lower, h)
		}
	}
	return systemLowerHandsLocked(tx, o, lower, "not_admitted", now)
}

// lowerEndedGuestHandsLocked lowers the raised hands of guests who just left
// or were removed (endGuestsLocked, in the same commit), audited.
func lowerEndedGuestHandsLocked(tx *gorm.DB, guests []ConnectMeetingGuest, state string, now time.Time) error {
	for _, g := range guests {
		var hands []ConnectMeetingHand
		if e := tx.Where("company_id=? AND occurrence_id=? AND participant_key=? AND raised=?", g.CompanyID, g.OccurrenceID, "g:"+g.ID, true).Find(&hands).Error; e != nil {
			return e
		}
		if len(hands) == 0 {
			continue
		}
		if _, e := systemLowerHandsLocked(tx, ConnectMeetingOccurrence{ID: g.OccurrenceID, CompanyID: g.CompanyID}, hands, "guest_"+state, now); e != nil {
			return e
		}
		noteMeetingHandFrame(tx, ConnectMeetingOccurrence{ID: g.OccurrenceID, CompanyID: g.CompanyID, ConversationID: g.ConversationID})
	}
	return nil
}

// lowerMemberHandLocked lowers the raised hand of a member whom the host took
// out of the meeting or its lobby, or who left (T038), in the same commit.
func lowerMemberHandLocked(tx *gorm.DB, o ConnectMeetingOccurrence, userID, reason string, now time.Time) error {
	var hands []ConnectMeetingHand
	if e := tx.Where("company_id=? AND occurrence_id=? AND participant_key=? AND raised=?", o.CompanyID, o.ID, "m:"+userID, true).Find(&hands).Error; e != nil || len(hands) == 0 {
		return e
	}
	if _, e := systemLowerHandsLocked(tx, o, hands, reason, now); e != nil {
		return e
	}
	noteMeetingHandFrame(tx, o)
	return nil
}

// meetingHandFrames collects, for one request or one job run, the
// occurrences whose hand queue changed inside a transaction that cannot send
// the frame itself (endGuestsLocked has no server and runs before the
// commit). The owner installs it on the context the transactions use
// (withMeetingHandFrames) and sends the frames once its commits are done
// (sendMeetingHandFrames), so socket members never keep a stale queue until
// their next slow poll. A rolled back transaction can leave an entry behind;
// that frame only makes clients read again.
type meetingHandFrames struct {
	mu   sync.Mutex
	list []ConnectMeetingOccurrence
}

type meetingHandFramesKey struct{}

func withMeetingHandFrames(ctx context.Context) (context.Context, *meetingHandFrames) {
	f := &meetingHandFrames{}
	return context.WithValue(ctx, meetingHandFramesKey{}, f), f
}

// noteMeetingHandFrame records o on the collector of tx's context, if any.
func noteMeetingHandFrame(tx *gorm.DB, o ConnectMeetingOccurrence) {
	if tx == nil || tx.Statement == nil || tx.Statement.Context == nil {
		return
	}
	f, ok := tx.Statement.Context.Value(meetingHandFramesKey{}).(*meetingHandFrames)
	if !ok {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, seen := range f.list {
		if seen.ID == o.ID && seen.CompanyID == o.CompanyID {
			return
		}
	}
	f.list = append(f.list, o)
}

// sendMeetingHandFrames sends one hands frame per collected occurrence.
func (s *Server) sendMeetingHandFrames(f *meetingHandFrames) {
	if f == nil {
		return
	}
	f.mu.Lock()
	list := f.list
	f.list = nil
	f.mu.Unlock()
	for _, o := range list {
		s.meetingLiveChanged(o, "hands", nil)
	}
}

// guestHasRaisedHand: whether guest g has a raised hand (the guest leave and
// remove handlers send a hands frame after the commit only then).
func guestHasRaisedHand(tx *gorm.DB, g ConnectMeetingGuest) (bool, error) {
	var n int64
	e := tx.Model(&ConnectMeetingHand{}).Where("company_id=? AND occurrence_id=? AND participant_key=? AND raised=?", g.CompanyID, g.OccurrenceID, "g:"+g.ID, true).Count(&n).Error
	return n > 0, e
}

// meetingHandSweepStep sweeps one occurrence (a variable so a test can make
// one occurrence fail).
var meetingHandSweepStep = sweepMeetingHandsLocked

// RunMeetingHandSweep lowers, every minute, the raised hands of people who
// lost admission without making a live write since (a member removed from
// the room, a suspension, a role change) and of occurrences that are over,
// and wakes the admitted members' sockets for each changed queue. An
// occurrence that fails is logged and skipped.
func (s *Server) RunMeetingHandSweep(ctx context.Context) (int, error) {
	type key struct{ CompanyID, OccurrenceID, ConversationID, MeetingID string }
	total := 0
	after := ""
	for {
		var keys []key
		if e := s.db.WithContext(ctx).Model(&ConnectMeetingHand{}).Distinct("company_id", "occurrence_id", "conversation_id", "meeting_id").
			Where("raised=? AND occurrence_id>?", true, after).Order("occurrence_id").Limit(meetingRetentionPage).Scan(&keys).Error; e != nil {
			return total, e
		}
		for _, k := range keys {
			if ctx.Err() != nil {
				return total, ctx.Err()
			}
			after = k.OccurrenceID
			var o ConnectMeetingOccurrence
			n := 0
			e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				var c Conversation
				if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", k.CompanyID, k.ConversationID).Error; e != nil {
					return e
				}
				var m ConnectMeeting
				if e := tx.First(&m, "company_id=? AND id=?", k.CompanyID, k.MeetingID).Error; e != nil {
					return e
				}
				if e := tx.First(&o, "company_id=? AND id=?", k.CompanyID, k.OccurrenceID).Error; e != nil {
					return e
				}
				var e error
				n, e = meetingHandSweepStep(tx, c, m, o, time.Now().UTC())
				return e
			})
			if e != nil {
				// One broken occurrence must not stop the sweep of the others.
				if ctx.Err() != nil {
					return total, ctx.Err()
				}
				slog.Warn("meeting hand sweep skipped an occurrence", "occurrence", k.OccurrenceID, "error_class", "database")
				continue
			}
			if n > 0 {
				total += n
				s.meetingLiveChanged(o, "hands", nil)
			}
		}
		if len(keys) < meetingRetentionPage {
			return total, nil
		}
	}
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

// meetingPollAudience is the fixed audience of a poll created now: everyone
// who may take part in the occurrence right now, the meetingMemberAdmitted
// rule as a set (meetingAdmittedMembers over the room's active members: no
// viewers, no announcement readers, nobody the lobby holds back) plus the
// admitted guests. It is NOT the set of people actually in the call. A public channel reader who never joined is not a member, so
// is never in an audience (a vote is 404).
func meetingPollAudience(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence) ([]ConnectMeetingPollVoter, error) {
	var rows []ConversationMember
	if e := tx.Select("user_id").Where("company_id=? AND conversation_id=? AND active=?", o.CompanyID, o.ConversationID, true).Order("user_id").Find(&rows).Error; e != nil {
		return nil, e
	}
	ids := []string{}
	for _, row := range rows {
		ids = append(ids, row.UserID)
	}
	gates, e := meetingAdmittedMembers(tx, c, m, o, ids)
	if e != nil {
		return nil, e
	}
	var guests []ConnectMeetingGuest
	if e := tx.Select("id").Where("company_id=? AND occurrence_id=? AND state=?", o.CompanyID, o.ID, guestAdmitted).Find(&guests).Error; e != nil {
		return nil, e
	}
	out := []ConnectMeetingPollVoter{}
	for _, id := range ids {
		if gates[id].Admitted {
			out = append(out, ConnectMeetingPollVoter{ParticipantKey: "m:" + id, CompanyID: o.CompanyID, ParticipantKind: meetingPartMember, ParticipantID: id, Choice: -1})
		}
	}
	for _, g := range guests {
		out = append(out, ConnectMeetingPollVoter{ParticipantKey: "g:" + g.ID, CompanyID: o.CompanyID, ParticipantKind: meetingPartGuest, ParticipantID: g.ID, Choice: -1})
	}
	return out, nil
}

func createMeetingPollLocked(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, in meetingPollInput, now time.Time) (ConnectMeetingPoll, bool, error) {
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
	audience, e := meetingPollAudience(tx, c, m, o)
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
// It reports whether the vote changed (the same choice again is a no-op).
func voteMeetingPollLocked(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, pollID string, choice int, now time.Time) (bool, error) {
	poll, e := lockMeetingPoll(tx, o, pollID)
	if e != nil {
		return false, e
	}
	var voter ConnectMeetingPollVoter
	if e := tx.Where("poll_id=? AND participant_key=?", poll.ID, p.key()).Limit(1).Find(&voter).Error; e != nil {
		return false, e
	}
	if voter.PollID == "" || voter.ParticipantID != p.ID || voter.ParticipantKind != p.Kind {
		return false, missing()
	}
	if poll.State != "open" {
		return false, &apiError{409, "poll_closed", "This poll is closed.", nil}
	}
	if choice < 0 || choice >= len(poll.Options) {
		return false, invalid("Choose one of the poll's options.")
	}
	if voter.Choice == choice {
		return false, nil
	}
	if e := tx.Model(&ConnectMeetingPollVoter{}).Where("poll_id=? AND participant_key=?", poll.ID, p.key()).Updates(map[string]any{"choice": choice, "voted_at": now}).Error; e != nil {
		return false, e
	}
	// The audit says that the person voted, never what they chose.
	return true, connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_poll_voted", map[string]any{"pollId": poll.ID, "voted": voter.Choice >= 0}, map[string]any{"pollId": poll.ID, "voted": true})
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
	if state, e := meetingLiveState(tx, m, o, now); e != nil {
		return meetingParticipant{}, e
	} else if state != "live" {
		return meetingParticipant{}, meetingNotLiveError(state)
	}
	if ok, e := meetingMemberAdmitted(tx, a, m, o); e != nil {
		return meetingParticipant{}, e
	} else if !ok {
		return meetingParticipant{}, meetingNotAdmittedError()
	}
	host, e := meetingIsHost(tx, a, m, o)
	if e != nil {
		return meetingParticipant{}, e
	}
	p := meetingParticipant{Kind: meetingPartMember, ID: a.UserID, Host: host}
	names, e := memberNames(tx, map[string]bool{a.UserID: true})
	if e != nil {
		return p, e
	}
	p.Name = names[a.UserID]
	return p, nil
}

// memberLiveWrite runs fn for an admitted member of a live occurrence inside
// the room transaction, after sweeping the hands of people no longer
// admitted. fn reports whether it changed anything: only then (or when the
// sweep lowered a hand) are the admitted members' sockets woken, so a retry
// or a no-op sends no frame.
func (s *Server) memberLiveWrite(r *http.Request, event string, fn func(*gorm.DB, *conversationScope, ConnectMeeting, ConnectMeetingOccurrence, meetingParticipant, time.Time) (bool, error)) error {
	meeting, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	changed, swept := false, false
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
		n, e := sweepMeetingHandsLocked(tx, a.Conversation, m, o, now)
		if e != nil {
			return e
		}
		swept = n > 0
		changed, e = fn(tx, a, m, o, p, now)
		return e
	})
	if e == nil {
		s.meetingLiveNotify(o, event, changed, swept)
	}
	return e
}

// meetingLiveNotify sends the frames for a committed live write.
func (s *Server) meetingLiveNotify(o ConnectMeetingOccurrence, event string, changed, swept bool) {
	if changed && event != "" {
		s.meetingLiveChanged(o, event, nil)
	}
	if swept && (!changed || event != "hands") {
		s.meetingLiveChanged(o, "hands", nil)
	}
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
		state, e := meetingLiveState(tx, m, o, now)
		if e != nil {
			return e
		}
		admitted := false
		if state == "live" {
			if admitted, e = meetingMemberAdmitted(tx, a, m, o); e != nil {
				return e
			}
		}
		v := liveViewer{p: p}
		switch {
		case admitted:
		case state == "live" || state == "upcoming":
			// Not admitted: nothing of the live meeting (chat, polls).
			v.window = &chatWindow{none: true}
		default:
			window, e := memberChatWindow(tx, a)
			if e != nil {
				return e
			}
			v.window = &window
		}
		if out, e = s.loadMeetingLiveView(tx, m, o, a.Conversation, v, admitted, q, now); e != nil {
			return e
		}
		host, e := meetingIsHost(tx, a, m, o)
		if e != nil {
			return e
		}
		out.CanHost = out.Live && host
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
	e := s.memberLiveWrite(r, "chat", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		row, created, e := postMeetingChatLocked(tx, m, o, p, a.Conversation.NextSequence, input, now)
		if e != nil {
			return false, e
		}
		out = chatView(row, liveViewer{p: p}, map[string]string{p.ID: p.Name})
		return created, nil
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
	e := s.memberLiveWrite(r, "hands", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		raised, e := raiseMeetingHandLocked(tx, m, o, p, now)
		if e != nil {
			return false, e
		}
		hands, e = handViews(tx, a.Conversation, m, o, liveViewer{p: p})
		return raised, e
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
	e := s.memberLiveWrite(r, "hands", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		keys, all, e := input.targets(p)
		if e != nil {
			return false, e
		}
		n, e := lowerMeetingHandsLocked(tx, m, o, p, keys, all, now)
		if e != nil {
			return false, e
		}
		hands, e = handViews(tx, a.Conversation, m, o, liveViewer{p: p})
		return n > 0, e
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
	e := s.memberLiveWrite(r, "polls", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		if !p.Host {
			return false, meetingHostOnlyError()
		}
		poll, created, e := createMeetingPollLocked(tx, a.Conversation, m, o, p, input, now)
		if e != nil {
			return false, e
		}
		return created, findPollView(tx, o, p, poll.ID, &out)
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
	e := s.memberLiveWrite(r, "polls", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		voted, e := voteMeetingPollLocked(tx, m, o, p, r.PathValue("pid"), *input.Choice, now)
		if e != nil {
			return false, e
		}
		return voted, findPollView(tx, o, p, r.PathValue("pid"), &out)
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
	e := s.memberLiveWrite(r, "polls", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		if !p.Host {
			return false, meetingHostOnlyError()
		}
		poll, e := lockMeetingPoll(tx, o, r.PathValue("pid"))
		if e != nil {
			return false, e
		}
		closed := false
		if poll.State == "open" {
			if e := tx.Model(&ConnectMeetingPoll{}).Where("id=? AND version=?", poll.ID, poll.Version).Updates(map[string]any{"state": "closed", "closed_at": now, "version": poll.Version + 1}).Error; e != nil {
				return false, e
			}
			if e := connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_poll_closed", map[string]any{"pollId": poll.ID, "state": "open"}, map[string]any{"pollId": poll.ID, "state": "closed"}); e != nil {
				return false, e
			}
			closed = true
		}
		return closed, findPollView(tx, o, p, poll.ID, &out)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"poll": out})
}

// removeMeetingChatLine: POST .../chat/{lid}/remove. A host removes one chat
// line during the meeting (moderation): its body and guest author name are
// cleared at once, it disappears from every view (clients drop it through
// the view's "removed" list) and the removal is audited without the text.
// Removing a removed line is a no-op. Authors cannot edit or delete lines.
func (s *Server) removeMeetingChatLine(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	e := s.memberLiveWrite(r, "chat", func(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, p meetingParticipant, now time.Time) (bool, error) {
		if !p.Host {
			return false, meetingHostOnlyError()
		}
		var line ConnectMeetingChatMessage
		if e := lockCommunicationRow(tx, "UPDATE").First(&line, "company_id=? AND occurrence_id=? AND id=?", o.CompanyID, o.ID, r.PathValue("lid")).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return false, missing()
			}
			return false, e
		}
		if line.ContentPurged {
			return false, nil
		}
		if e := tx.Model(&ConnectMeetingChatMessage{}).Where("id=?", line.ID).Updates(map[string]any{"body": "", "author_name": "", "request_hash": "", "content_purged": true}).Error; e != nil {
			return false, e
		}
		return true, connectAudit(tx, o.CompanyID, p.ID, "meeting:"+m.ID, "connect_meeting_chat_removed", map[string]any{"occurrenceId": o.ID, "lineId": line.ID, "seq": line.Seq, "authorKind": line.AuthorKind, "removed": false},
			map[string]any{"occurrenceId": o.ID, "lineId": line.ID, "seq": line.Seq, "removed": true})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"removed": true})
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

func guestLiveParticipant(tx *gorm.DB, gc *guestContext, now time.Time) (meetingParticipant, error) {
	if gc.Guest.State != guestAdmitted {
		return meetingParticipant{}, guestNotAdmitted()
	}
	if state, e := meetingLiveState(tx, gc.Meeting, gc.Occurrence, now); e != nil {
		return meetingParticipant{}, e
	} else if state != "live" {
		return meetingParticipant{}, meetingNotLiveError(state)
	}
	return meetingParticipant{Kind: meetingPartGuest, ID: gc.Guest.ID, Name: gc.Guest.DisplayName}, nil
}

// guestLiveWrite runs fn for an admitted guest of a live occurrence inside
// the guest write boundary (organizer membership, room row locked, guest
// row), after the hand sweep; frames only when something changed.
func (s *Server) guestLiveWrite(r *http.Request, event string, fn func(*gorm.DB, *guestContext, Conversation, meetingParticipant, time.Time) (bool, error)) error {
	var o ConnectMeetingOccurrence
	changed, swept := false, false
	e := s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		now := time.Now().UTC()
		p, e := guestLiveParticipant(tx, gc, now)
		if e != nil {
			return e
		}
		o = gc.Occurrence
		var c Conversation
		if e := tx.First(&c, "company_id=? AND id=?", o.CompanyID, o.ConversationID).Error; e != nil {
			return e
		}
		n, e := sweepMeetingHandsLocked(tx, c, gc.Meeting, o, now)
		if e != nil {
			return e
		}
		swept = n > 0
		changed, e = fn(tx, gc, c, p, now)
		return e
	})
	if e == nil {
		s.meetingLiveNotify(o, event, changed, swept)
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
	e := s.guestLiveWrite(r, "chat", func(tx *gorm.DB, gc *guestContext, c Conversation, p meetingParticipant, now time.Time) (bool, error) {
		row, created, e := postMeetingChatLocked(tx, gc.Meeting, gc.Occurrence, p, c.NextSequence, input, now)
		if e != nil {
			return false, e
		}
		out = chatView(row, liveViewer{p: p, guest: true}, nil)
		return created, nil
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
	e := s.guestLiveWrite(r, "hands", func(tx *gorm.DB, gc *guestContext, c Conversation, p meetingParticipant, now time.Time) (bool, error) {
		raised, e := raiseMeetingHandLocked(tx, gc.Meeting, gc.Occurrence, p, now)
		if e != nil {
			return false, e
		}
		hands, e = handViews(tx, c, gc.Meeting, gc.Occurrence, liveViewer{p: p, guest: true})
		return raised, e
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
	e := s.guestLiveWrite(r, "hands", func(tx *gorm.DB, gc *guestContext, c Conversation, p meetingParticipant, now time.Time) (bool, error) {
		keys, all, e := input.targets(p) // a guest is never a host: own hand only
		if e != nil {
			return false, e
		}
		n, e := lowerMeetingHandsLocked(tx, gc.Meeting, gc.Occurrence, p, keys, all, now)
		if e != nil {
			return false, e
		}
		hands, e = handViews(tx, c, gc.Meeting, gc.Occurrence, liveViewer{p: p, guest: true})
		return n > 0, e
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
	e := s.guestLiveWrite(r, "polls", func(tx *gorm.DB, gc *guestContext, c Conversation, p meetingParticipant, now time.Time) (bool, error) {
		voted, e := voteMeetingPollLocked(tx, gc.Meeting, gc.Occurrence, p, r.PathValue("pid"), *input.Choice, now)
		if e != nil {
			return false, e
		}
		return voted, findPollView(tx, gc.Occurrence, p, r.PathValue("pid"), &out)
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
		p, e = guestLiveParticipant(tx, gc, time.Now().UTC())
		o = gc.Occurrence
		return e
	})
	if e != nil {
		return e
	}
	return s.acceptMeetingReaction(w, o, p, input.Emoji)
}

// --- Retention -------------------------------------------------------------------------------

// meetingRoom is one room holding meeting content.
type meetingRoom struct{ CompanyID, ConversationID string }

// meetingRetentionCandidates pages through the rooms that hold content
// older than the shortest retention (meetingRetentionShortest), in key
// order, so every such room is reached however many rooms hold only newer
// content. It returns the next page after the cursor.
func (s *Server) meetingRetentionCandidates(ctx context.Context, before time.Time, after meetingRoom) ([]meetingRoom, error) {
	seen := map[meetingRoom]bool{}
	keyset := "(company_id>? OR (company_id=? AND conversation_id>?))"
	queries := []*gorm.DB{
		s.db.WithContext(ctx).Model(&ConnectMeetingChatMessage{}).Where("content_purged=? AND created_at<?", false, before),
		s.db.WithContext(ctx).Model(&ConnectMeetingPoll{}).Where("content_purged=? AND created_at<?", false, before),
		s.db.WithContext(ctx).Model(&ConnectMeetingHand{}).Where("raised_at<?", before),
	}
	for _, q := range queries {
		var rows []meetingRoom
		if e := q.Distinct("company_id", "conversation_id").Where(keyset, after.CompanyID, after.CompanyID, after.ConversationID).
			Order("company_id, conversation_id").Limit(meetingRetentionPage).Scan(&rows).Error; e != nil {
			return nil, e
		}
		for _, r := range rows {
			seen[r] = true
		}
	}
	out := make([]meetingRoom, 0, len(seen))
	for r := range seen {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CompanyID != out[j].CompanyID {
			return out[i].CompanyID < out[j].CompanyID
		}
		return out[i].ConversationID < out[j].ConversationID
	})
	if len(out) > meetingRetentionPage {
		out = out[:meetingRetentionPage]
	}
	return out, nil
}

// RunMeetingChatRetention purges meeting content older than its room's
// retention (meetingChatRetention): a purged line keeps no body, guest name
// or request hash and is no longer shown; a purged poll keeps no question,
// options or votes; a hand row (who raised a hand, when) is deleted. Only
// rooms with expired content are visited, paged in key order.
func (s *Server) RunMeetingChatRetention(ctx context.Context) (int, error) {
	now := time.Now().UTC()
	before := now.Add(-s.meetingRetentionShortest())
	purged := 0
	after := meetingRoom{}
	for {
		rooms, e := s.meetingRetentionCandidates(ctx, before, after)
		if e != nil {
			return purged, e
		}
		for _, r := range rooms {
			if ctx.Err() != nil {
				return purged, ctx.Err()
			}
			after = r
			n, e := s.purgeMeetingRoom(ctx, r, now)
			purged += n
			if e != nil {
				return purged, e
			}
		}
		if len(rooms) < meetingRetentionPage {
			return purged, nil
		}
	}
}

// purgeMeetingRoom purges one room's expired meeting content.
func (s *Server) purgeMeetingRoom(ctx context.Context, r meetingRoom, now time.Time) (int, error) {
	var c Conversation
	cutoff := now
	if e := s.db.WithContext(ctx).Where("company_id=? AND id=?", r.CompanyID, r.ConversationID).Limit(1).Find(&c).Error; e != nil {
		return 0, e
	}
	if c.ID != "" {
		cutoff = now.Add(-s.meetingChatRetention(c))
	}
	purged := 0
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&ConnectMeetingChatMessage{}).Where("company_id=? AND conversation_id=? AND content_purged=? AND created_at<?", r.CompanyID, r.ConversationID, false, cutoff).
			Updates(map[string]any{"body": "", "author_name": "", "request_hash": "", "content_purged": true})
		if res.Error != nil {
			return res.Error
		}
		purged += int(res.RowsAffected)
		var polls []ConnectMeetingPoll
		if e := tx.Select("id").Where("company_id=? AND conversation_id=? AND content_purged=? AND created_at<?", r.CompanyID, r.ConversationID, false, cutoff).Find(&polls).Error; e != nil {
			return e
		}
		for _, p := range polls {
			if e := tx.Model(&ConnectMeetingPollVoter{}).Where("poll_id=?", p.ID).Updates(map[string]any{"choice": -1, "voted_at": nil}).Error; e != nil {
				return e
			}
			if e := tx.Model(&ConnectMeetingPoll{}).Where("id=?", p.ID).Updates(map[string]any{"question": "Expired poll", "options": "[]", "state": "closed", "request_hash": "", "content_purged": true}).Error; e != nil {
				return e
			}
			purged++
		}
		res = tx.Where("company_id=? AND conversation_id=? AND raised_at<?", r.CompanyID, r.ConversationID, cutoff).Delete(&ConnectMeetingHand{})
		if res.Error != nil {
			return res.Error
		}
		purged += int(res.RowsAffected)
		return nil
	})
	if e != nil {
		return 0, e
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
	s.route("POST "+base+"/chat/{lid}/remove", s.removeMeetingChatLine)
	s.guestRoute("GET /api/meeting-guest/live", s.guestMeetingLive)
	s.guestRoute("POST /api/meeting-guest/chat", s.guestPostMeetingChat)
	s.guestRoute("POST /api/meeting-guest/hands/raise", s.guestRaiseMeetingHand)
	s.guestRoute("POST /api/meeting-guest/hands/lower", s.guestLowerMeetingHand)
	s.guestRoute("POST /api/meeting-guest/reactions", s.guestSendMeetingReaction)
	s.guestRoute("POST /api/meeting-guest/polls/{pid}/vote", s.guestVoteMeetingPoll)
}
