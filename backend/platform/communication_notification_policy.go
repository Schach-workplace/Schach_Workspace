package platform

import (
	"net/http"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T026.01: the notification policy. One table decides, for every reason a
// room event concerns a recipient and every room level, whether it may
// interrupt them (push), counts toward their badge, and appears in the
// notification center. Push, badge, center and the deep link all evaluate the
// same table after the T013 room authority has admitted the recipient; the
// policy only ever narrows what that authority allows.
//
// The table is reproduced in docs/connect-2.0/evidence/T026_NOTIFICATIONS.md.

// Room notification levels. all, mentions and mute can be stored
// (communication_notification_rules.level); implicit is only ever a default.
const (
	notifyAll      = "all"
	notifyMentions = "mentions"
	notifyMute     = "mute"
	// notifyImplicit is the default of a company member reading a public
	// channel they never joined or left (an implicit reader). It keeps the
	// pushes such readers got before T026 (every message alerts) but counts
	// only what concerns them toward the badge, so the badge and the center
	// hold the same events. Leaving or a ban ends delivery altogether (T020).
	notifyImplicit = "implicit"
)

// notifyLevelRank orders levels from loudest to quietest.
var notifyLevelRank = map[string]int{notifyAll: 0, notifyImplicit: 1, notifyMentions: 2, notifyMute: 3}

// storableNotifyLevel reports whether a person may choose level for a room.
func storableNotifyLevel(level string) bool {
	return level == notifyAll || level == notifyMentions || level == notifyMute
}

// Notification reasons: why one event concerns one recipient. A message
// takes the first reason that applies, in this order.
const (
	reasonMention    = "mention"      // the message names the recipient
	reasonMentionAll = "mention_all"  // the message mentions everyone in the room
	reasonThread     = "thread_reply" // a reply in a thread the recipient follows
	reasonDirect     = "direct"       // any other message in a direct conversation
	reasonMessage    = "message"      // any other message
	reasonCall       = "call"         // an incoming call invitation
	reasonCallMissed = "call_missed"  // a call that nobody answered
	reasonActivity   = "activity"     // any other room event (reaction, pin, record...): never an alert
	// T036: a reminder of a meeting occurrence the recipient is invited to
	// and did not decline. It is addressed personally (like a mention), so a
	// room level never silences it; DND still holds back the push. It never
	// counts toward the badge.
	reasonMeetingReminder = "meeting_reminder"
	// A personal invitation. It alerts at every level and stays visible in
	// muted rooms.
	reasonMeetingInvitation = "meeting_invitation"
	// T038: someone waits in the lobby of a meeting the recipient hosts.
	// Addressed personally like a reminder; never counts toward the badge.
	reasonMeetingLobby = "meeting_lobby"
)

type notifyDecision struct{ Push, Badge, Center bool }

var (
	notifyEverything = notifyDecision{Push: true, Badge: true, Center: true}
	notifyNothing    = notifyDecision{}
)

// notificationPolicy[reason][rank(level)]. A muted room still reaches a
// recipient who is named personally; everything else in it stays silent.
var notificationPolicy = map[string][4]notifyDecision{
	//                all                         implicit                    mentions                    mute
	reasonMention:           {notifyEverything, notifyEverything, notifyEverything, notifyEverything},
	reasonMentionAll:        {notifyEverything, notifyEverything, notifyEverything, notifyNothing},
	reasonThread:            {notifyEverything, notifyEverything, notifyEverything, notifyNothing},
	reasonDirect:            {notifyEverything, notifyEverything, notifyNothing, notifyNothing},
	reasonMessage:           {{Push: true, Badge: true}, {Push: true}, notifyNothing, notifyNothing},
	reasonCall:              {{Push: true, Center: true}, {Push: true, Center: true}, {Push: true, Center: true}, notifyNothing},
	reasonCallMissed:        {{Push: true, Center: true}, {Push: true, Center: true}, {Push: true, Center: true}, notifyNothing},
	reasonActivity:          {notifyNothing, notifyNothing, notifyNothing, notifyNothing},
	reasonMeetingReminder:   {{Push: true, Center: true}, {Push: true, Center: true}, {Push: true, Center: true}, {Push: true, Center: true}},
	reasonMeetingInvitation: {notifyEverything, notifyEverything, notifyEverything, notifyEverything},
	reasonMeetingLobby:      {{Push: true, Center: true}, {Push: true, Center: true}, {Push: true, Center: true}, {Push: true, Center: true}},
}

// decideNotification fails closed: an unknown level or reason notifies nothing.
func decideNotification(level, reason string) notifyDecision {
	rank, known := notifyLevelRank[level]
	row, listed := notificationPolicy[reason]
	if !known || !listed {
		return notifyNothing
	}
	return row[rank]
}

// stricterNotifyLevel combines a room level with a device level.
func stricterNotifyLevel(a, b string) string {
	ra, okA := notifyLevelRank[a]
	rb, okB := notifyLevelRank[b]
	if !okA || !okB {
		return notifyMute
	}
	if rb > ra {
		return b
	}
	return a
}

// defaultNotifyLevel: a room member hears everything; an implicit public
// reader keeps the pushes they had before T026 (see notifyImplicit).
func defaultNotifyLevel(member bool) string {
	if member {
		return notifyAll
	}
	return notifyImplicit
}

// receivesNotifications is the T020 delivery rule for an authorized scope: a
// member, or an implicit reader of a full-history public channel who never
// left it. A from_join non-member, a person who left (or was removed) and a
// banned person (no scope at all) receive nothing.
func (a *conversationScope) receivesNotifications() bool {
	return a.Joined || a.Conversation.fullPublic() && !a.LeftRoom
}

// classifyMessage names why message m concerns userID. followed reports
// whether userID follows the thread m replies in (followedThreads).
func classifyMessage(m Message, userID string, direct, followed bool) string {
	switch {
	case m.Format == meetingInvitationMessage:
		return "" // The scheduler already delivered a personal invitation.
	case in(userID, m.MentionIDs...):
		return reasonMention
	case m.MentionAll:
		return reasonMentionAll
	case m.ReplyToID != "" && followed:
		return reasonThread
	case direct:
		return reasonDirect
	}
	return reasonMessage
}

// CommunicationNotificationRule is one user's level for one room. No row means
// defaultNotifyLevel. It never grants access.
type CommunicationNotificationRule struct {
	CompanyID      string `gorm:"primaryKey;size:80"`
	UserID         string `gorm:"primaryKey;size:80"`
	ConversationID string `gorm:"primaryKey;size:80"`
	Level          string `gorm:"size:20;not null"`
	UpdatedAt      string `gorm:"not null"`
}

func (CommunicationNotificationRule) TableName() string { return "communication_notification_rules" }

// CommunicationNotificationSetting holds a user's do-not-disturb choice in a
// company. It is the single DND state: clients project it into the T025
// presence "dnd" flag (so peers see the dnd status) and the push worker reads
// it here, so DND holds even when no device of the user is connected.
type CommunicationNotificationSetting struct {
	CompanyID string `gorm:"primaryKey;size:80"`
	UserID    string `gorm:"primaryKey;size:80"`
	DND       bool   `gorm:"column:dnd;not null;default:false"`
	DNDUntil  string `gorm:"column:dnd_until;not null;default:''"`
	UpdatedAt string `gorm:"not null"`
}

func (CommunicationNotificationSetting) TableName() string {
	return "communication_notification_settings"
}

// dndActive is true while DND is on and its end (if any) is in the future. An
// unreadable end keeps DND on: the safe failure is silence, not interruption.
func (s CommunicationNotificationSetting) dndActive(now time.Time) bool {
	if !s.DND {
		return false
	}
	if s.DNDUntil == "" {
		return true
	}
	until, e := time.Parse(time.RFC3339Nano, s.DNDUntil)
	return e != nil || now.Before(until)
}

func loadNotificationSetting(tx *gorm.DB, companyID, userID string) (CommunicationNotificationSetting, error) {
	var setting CommunicationNotificationSetting
	e := tx.Where("company_id=? AND user_id=?", companyID, userID).Limit(1).Find(&setting).Error
	return setting, e
}

// notificationLevels returns the level of each room for userID. rooms maps a
// conversation ID to whether userID is an active member of it.
func notificationLevels(tx *gorm.DB, companyID, userID string, rooms map[string]bool) (map[string]string, error) {
	out := map[string]string{}
	if len(rooms) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(rooms))
	for id, member := range rooms {
		ids = append(ids, id)
		out[id] = defaultNotifyLevel(member)
	}
	var rules []CommunicationNotificationRule
	for start := 0; start < len(ids); start += 500 {
		chunk := ids[start:min(start+500, len(ids))]
		var part []CommunicationNotificationRule
		if e := tx.Where("company_id=? AND user_id=? AND conversation_id IN ?", companyID, userID, chunk).Find(&part).Error; e != nil {
			return nil, e
		}
		rules = append(rules, part...)
	}
	for _, rule := range rules {
		if storableNotifyLevel(rule.Level) {
			out[rule.ConversationID] = rule.Level
		} else {
			out[rule.ConversationID] = notifyMute
		}
	}
	return out, nil
}

// missedCallsOf tells which of the calls the person missed: calls of somebody
// else that they did not decline. When nobody answers, the event of the missed
// call has no actor and reaches the caller too, who missed nothing.
func missedCallsOf(tx *gorm.DB, companyID, userID string, callIDs []string) (map[string]bool, error) {
	out := map[string]bool{}
	if len(callIDs) == 0 {
		return out, nil
	}
	var ids []string
	e := tx.Model(&CommunicationCall{}).Where("company_id=? AND id IN ? AND created_by<>?", companyID, callIDs, userID).
		Where("NOT EXISTS (SELECT 1 FROM communication_call_declines d WHERE d.call_id=communication_calls.id AND d.user_id=?)", userID).
		Pluck("id", &ids).Error
	for _, id := range ids {
		out[id] = true
	}
	return out, e
}

// unreadInRoom is the number of messages of other people that the person has not
// read in one chat, from the same rows as the badge.
func unreadInRoom(tx *gorm.DB, companyID, userID, conversationID string) (int, error) {
	var n int64
	e := notificationInboxScope(tx, companyID, userID).
		Joins("JOIN messages m ON m.company_id=e.company_id AND m.id=e.message_id").
		Where("i.conversation_id=? AND e.kind=? AND e.actor_id<>? AND i.read=? AND m.removed=? AND m.sender_id<>? AND m.format<>? AND e.message_sequence>COALESCE(cm.read_sequence,0)", conversationID, "message_created", userID, false, false, userID, meetingInvitationMessage).
		Count(&n).Error
	return int(n), e
}

// followedThreads is the notification policy's "followed thread" check:
// push, badge and the notification center all ask it, so they stay
// consistent. It is T022's thread follow rule (followedThreadPositions, the
// batched form of isThreadFollower): an explicit follow, or no explicit
// choice and the user wrote the root, replied or was mentioned in the root
// or a reply; removed messages do not count, and an explicit unfollow wins
// until the user replies again. It applies the user's current window to the
// ROOT (a root before the user's history floor, e.g. after a removal and
// re-add or a from_join rejoin, is never a followed thread); the callers'
// inbox scope and scopedMessage check the reply. A reply counts as a
// followed-thread reply only after the user's thread read position
// (followedReply), so the badge matches the thread's unread count.
func followedThreads(tx *gorm.DB, companyID, conversationID, userID string, roots []string) (map[string]int64, error) {
	return followedThreadPositions(tx, companyID, conversationID, userID, roots)
}

// notifySummary is the recipient's badge in one company: unread inbox events
// the policy counts. Total is the number an app icon shows: the badges of all
// their companies and their unread Inbox (notificationBadgeTotal).
type notifySummary struct {
	Badge    int  `json:"badge"`
	Mentions int  `json:"mentions"`
	Total    int  `json:"total"`
	Capped   bool `json:"capped,omitempty"`
}

// notificationBadgeScan bounds the unread events one badge read examines.
const notificationBadgeScan = 2000

type unreadForBadge struct {
	ID             string
	ConversationID string
	SenderID       string
	ReplyToID      string
	Sequence       int64
	MentionIDs     []string `gorm:"serializer:json"`
	MentionAll     bool
	Format         string
	Kind           string
	Member         bool
}

// notificationBadge counts unread meeting invitations and the unread message
// events of the shared inbox authority (notificationInboxScope: current
// epochs, readable room, T020 delivery, history window) that are not their
// own, not removed, after the room's read position, and that the policy
// counts toward the badge. The center lists from the same rows with the same
// classification, so a mention in the center is a mention in the badge.
func notificationBadge(tx *gorm.DB, companyID, userID string) (notifySummary, error) {
	var out notifySummary
	var rows []unreadForBadge
	if e := notificationInboxScope(tx, companyID, userID).
		Joins("JOIN messages m ON m.company_id=e.company_id AND m.id=e.message_id").
		Select("m.id, m.conversation_id, m.sender_id, m.reply_to_id, m.sequence, m.mention_ids, m.mention_all, m.format, c.kind, COALESCE(cm.active,false) AS member").
		Where("e.kind=? AND e.actor_id<>? AND i.read=? AND m.removed=? AND m.sender_id<>? AND e.message_sequence>COALESCE(cm.read_sequence,0)", "message_created", userID, false, false, userID).
		Order("e.created_at DESC, e.id").Limit(notificationBadgeScan + 1).Scan(&rows).Error; e != nil {
		return out, e
	}
	if len(rows) > notificationBadgeScan {
		rows, out.Capped = rows[:notificationBadgeScan], true
	}
	rooms := map[string]bool{}
	roots := map[string][]string{}
	for _, row := range rows {
		rooms[row.ConversationID] = rooms[row.ConversationID] || row.Member
		if row.ReplyToID != "" && !row.MentionAll && !in(userID, row.MentionIDs...) {
			roots[row.ConversationID] = append(roots[row.ConversationID], row.ReplyToID)
		}
	}
	levels, e := notificationLevels(tx, companyID, userID, rooms)
	if e != nil {
		return out, e
	}
	followed := map[string]map[string]int64{}
	for room, ids := range roots {
		if followed[room], e = followedThreads(tx, companyID, room, userID, ids); e != nil {
			return out, e
		}
	}
	for _, row := range rows {
		m := Message{ID: row.ID, SenderID: row.SenderID, ReplyToID: row.ReplyToID, MentionIDs: row.MentionIDs, MentionAll: row.MentionAll, Format: row.Format}
		reason := classifyMessage(m, userID, row.Kind == "dm", followedReply(followed[row.ConversationID], row.ReplyToID, row.Sequence))
		if decideNotification(levels[row.ConversationID], reason).Badge {
			out.Badge++
			if reason == reasonMention || reason == reasonMentionAll {
				out.Mentions++
			}
		}
	}
	var invites int64
	current := currentMeetingInvitations(tx, time.Now().UTC()).Select("1").
		Where("mi.company_id=i.company_id AND mi.user_id=i.user_id AND mi.invitation_event_id=i.event_id")
	if e := notificationInboxScope(tx, companyID, userID).
		Where("i.read=? AND e.kind=? AND EXISTS (?)", false, eventMeetingInvitation, current).Count(&invites).Error; e != nil {
		return out, e
	}
	out.Badge += int(invites)
	return out, nil
}

// inboxReader is the access of userID for counting. Unlike the access of a
// request or a send job it takes no lock, so a read-only transaction can use it.
func inboxReader(tx *gorm.DB, companyID, userID string) (*access, error) {
	a := &access{Members: map[string]Membership{}, Users: map[string]User{}}
	if e := tx.First(&a.Company, "id=?", companyID).Error; e != nil {
		return nil, e
	}
	if e := tx.First(&a.User, "id=?", userID).Error; e != nil {
		return nil, e
	}
	var members []Membership
	if e := tx.Where("company_id=?", companyID).Find(&members).Error; e != nil {
		return nil, e
	}
	for _, m := range members {
		a.Members[m.UserID] = m
	}
	a.Member = a.Members[userID]
	return a, nil
}

// unreadInbox counts the Inbox of a person: the open items that are not set to
// later, and the unread updates. The server writes an item and an update for
// one event; the item counts and its update does not, also while the item is
// set to later.
func unreadInbox(tx *gorm.DB, a *access, now time.Time) (int, error) {
	var open []struct {
		SourceKind, Kind, SourceID string
		SnoozedUntil               *time.Time
	}
	if e := attentionCandidates(tx, a).Where("state=?", "open").Select("source_kind, kind, source_id, snoozed_until").Scan(&open).Error; e != nil {
		return 0, e
	}
	// A deadline that is near and later over can have two items for one task.
	items := map[string]bool{}
	reviews, assigned, deadlines, expenses := []string{}, []string{}, []string{}, []string{}
	for _, item := range open {
		if item.SnoozedUntil == nil || !item.SnoozedUntil.After(now) {
			items[item.SourceKind+":"+item.Kind+":"+item.SourceID] = true
		}
		switch item.SourceKind + ":" + item.Kind {
		case "task:task_review":
			reviews = append(reviews, item.SourceID)
		case "task:update":
			assigned = append(assigned, item.SourceID)
		case "task:deadline":
			deadlines = append(deadlines, item.SourceID)
		case "expense:expense_review":
			expenses = append(expenses, item.SourceID)
		}
	}
	// Two queries: as one, the nested scopes are too deep for SQLite.
	unread := notificationReadQuery(tx, a).Where("read=?", false)
	for _, twin := range []struct {
		where string
		ids   []string
	}{
		{"title='Review requested' AND COALESCE(task_id,'') IN ?", reviews},
		{"title='Task assigned' AND COALESCE(task_id,'') IN ?", assigned},
		{"kind='deadline' AND COALESCE(task_id,'') IN ?", deadlines},
		{"title='Expense awaiting approval' AND COALESCE(expense_id,'') IN ?", expenses},
	} {
		if len(twin.ids) > 0 {
			unread = unread.Where("NOT ("+twin.where+")", twin.ids)
		}
	}
	var updates int64
	e := unread.Count(&updates).Error
	return len(items) + int(updates), e
}

// notificationBadgeTotal is the app icon badge of userID: their unread chats
// and their unread Inbox in every company where they are an active member. A
// device belongs to one user and receives that user's pushes from all of their
// companies, so every push, and every client, sets the icon to this same
// number; one company's push never overwrites another's count.
func notificationBadgeTotal(tx *gorm.DB, userID string) (int, error) {
	var companies []string
	if e := tx.Model(&Membership{}).Where("user_id=? AND active=?", userID, true).Order("company_id").Pluck("company_id", &companies).Error; e != nil {
		return 0, e
	}
	total := 0
	for _, company := range companies {
		summary, e := notificationBadge(tx, company, userID)
		if e != nil {
			return 0, e
		}
		a, e := inboxReader(tx, company, userID)
		if e != nil {
			return 0, e
		}
		unread, e := unreadInbox(tx, a, time.Now().UTC())
		if e != nil {
			return 0, e
		}
		total += summary.Badge + unread
	}
	return total, nil
}

type dndView struct {
	Enabled bool   `json:"enabled"`
	Until   string `json:"until,omitempty"`
	Active  bool   `json:"active"`
}

func viewDND(s CommunicationNotificationSetting, now time.Time) dndView {
	return dndView{Enabled: s.DND, Until: s.DNDUntil, Active: s.dndActive(now)}
}

// notificationSettings: GET the caller's DND state and room levels in a
// company. Rules for rooms the caller can no longer read are not listed.
func (s *Server) notificationSettings(w http.ResponseWriter, r *http.Request) error {
	type room struct {
		ConversationID string `json:"conversationId"`
		Level          string `json:"level"`
	}
	rooms := []room{}
	var setting CommunicationNotificationSetting
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if setting, e = loadNotificationSetting(tx, a.CompanyID, a.UserID); e != nil {
			return e
		}
		return tx.Table("communication_notification_rules nr").Select("nr.conversation_id, nr.level").
			Joins("JOIN conversations c ON c.company_id=nr.company_id AND c.id=nr.conversation_id").
			Joins("LEFT JOIN conversation_members cm ON cm.company_id=nr.company_id AND cm.conversation_id=nr.conversation_id AND cm.user_id=nr.user_id").
			Where("nr.company_id=? AND nr.user_id=? AND (cm.active=? OR c.public=?)", a.CompanyID, a.UserID, true, true).
			Order("nr.conversation_id").Limit(1000).Scan(&rooms).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"dnd": viewDND(setting, time.Now().UTC()), "rooms": rooms})
}

// maxDNDDuration bounds a timed DND.
const maxDNDDuration = 366 * 24 * time.Hour

// setNotificationDND: PUT {enabled, until?}. until is an RFC 3339 time in the
// future (at most a year ahead); without it DND stays on until turned off.
func (s *Server) setNotificationDND(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Enabled bool   `json:"enabled"`
		Until   string `json:"until"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	until := ""
	if input.Enabled && input.Until != "" {
		t, e := time.Parse(time.RFC3339, input.Until)
		if e != nil || !t.After(now) || t.Sub(now) > maxDNDDuration {
			return invalid("Choose a do-not-disturb end time within the next year.")
		}
		until = t.UTC().Format(time.RFC3339)
	} else if input.Until != "" {
		return invalid("A do-not-disturb end time needs do-not-disturb turned on.")
	}
	setting := CommunicationNotificationSetting{DND: input.Enabled, DNDUntil: until, UpdatedAt: nowString()}
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		setting.CompanyID, setting.UserID = a.CompanyID, a.UserID
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "company_id"}, {Name: "user_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"dnd", "dnd_until", "updated_at"}),
		}).Create(&setting).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"dnd": viewDND(setting, now)})
}

// roomNotificationLevel: GET the caller's level for one room (uniform 404
// when the caller cannot read the room).
func (s *Server) roomNotificationLevel(w http.ResponseWriter, r *http.Request) error {
	var level, fallback string
	explicit := false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		fallback = defaultNotifyLevel(a.Epoch != 0)
		levels, e := notificationLevels(tx, a.CompanyID, a.UserID, map[string]bool{a.Conversation.ID: a.Epoch != 0})
		if e != nil {
			return e
		}
		level = levels[a.Conversation.ID]
		var n int64
		if e := tx.Model(&CommunicationNotificationRule{}).Where("company_id=? AND user_id=? AND conversation_id=?", a.CompanyID, a.UserID, a.Conversation.ID).Count(&n).Error; e != nil {
			return e
		}
		explicit = n > 0
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"level": level, "default": fallback, "explicit": explicit})
}

// setRoomNotificationLevel: PUT {level: all|mentions|mute|default}. "default"
// removes the rule. The room is share-locked like a receipt (T017): it never
// changes the room and must not queue behind its writers for long.
func (s *Server) setRoomNotificationLevel(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Level string `json:"level"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !storableNotifyLevel(input.Level) && input.Level != "default" {
		return invalid("Choose all messages, mentions only, mute or the default.")
	}
	var level, fallback string
	e := s.communicationTransactionLocked(r, nil, false, "SHARE", func(tx *gorm.DB, a *conversationScope) error {
		fallback = defaultNotifyLevel(a.Epoch != 0)
		where := tx.Where("company_id=? AND user_id=? AND conversation_id=?", a.CompanyID, a.UserID, a.Conversation.ID)
		if input.Level == "default" {
			level = fallback
			return where.Delete(&CommunicationNotificationRule{}).Error
		}
		level = input.Level
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "company_id"}, {Name: "user_id"}, {Name: "conversation_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"level", "updated_at"}),
		}).Create(&CommunicationNotificationRule{CompanyID: a.CompanyID, UserID: a.UserID, ConversationID: a.Conversation.ID, Level: level, UpdatedAt: nowString()}).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"level": level, "default": fallback, "explicit": input.Level != "default"})
}
