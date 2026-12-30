package platform

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"sort"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T037: meeting links and guest isolation.
//
// A guest is a person outside the company who joins ONE scheduled meeting
// occurrence through an opaque invite link and a host-approved lobby (T002.02).
//
// Deny by default. A guest is not a user: it has no users row, no
// membership, no session record and no device. It authenticates with its own
// credential, the guest cookie (schach_guest, path /api/meeting-guest), whose
// hash is stored on its connect_meeting_guests row. Only the handlers
// registered with s.guestRoute read that credential, and they all live under
// /api/meeting-guest/. Every other route (s.route) refuses any request that
// presents a guest credential (route() in server.go), and in any case its
// authentication (authenticate, communicationTransaction) only ever looks up
// session records, where a guest token can never be. So a guest fails every
// company, project, task, HR, finance, report, directory, conversation,
// search, media, notification, presence, receipt and realtime check without
// any of those handlers knowing guests exist. TestGuestCredentialIsRejected-
// ByEveryNonGuestRoute sweeps the route table to keep it that way.
//
// What a guest can reach (all re-checked on every request):
//   - POST /api/meeting-guest/preview: with a usable link, the meeting's title,
//     times, organizer display name and company name, before entering
//     (meeting_guest_preview.go);
//   - POST /api/meeting-guest/remind and /ask-again: its own request to enter
//     (meeting_guest_requests.go);
//   - GET  /api/meeting-guest/session: its own state and the meeting's title,
//     times, organizer display name and company name (no ids of members, no
//     e-mail, no description, no room);
//   - POST /api/meeting-guest/call/token: once admitted, a separate guest call
//     grant for the occurrence's running call, through meetingCallForGuest;
//   - GET  /api/meeting-guest/calls/{call}/transport/...: that grant's media
//     signalling, re-authorized every second;
//   - POST /api/meeting-guest/leave.
//
// Lobby policy (T037.03; T038 generalizes it, see meeting_lobby.go): a
// redeemed guest is "waiting" and gets no call grant. Only the host admits
// ("admitted", taking a seat) or removes ("removed"), through the one
// admission state machine shared with members; a locked meeting takes no new
// guest. The guest's access ends, for
// API and media alike, when it leaves, is removed, its link is revoked, the
// meeting or occurrence is cancelled, the occurrence is over (end +
// meetingGuestOverrun), or the organizer can no longer host calls in the
// meeting's room (left, banned, removed, suspended, viewer).

const (
	guestInvitePrefix  = "cmg_"
	guestSessionPrefix = "cgs_"
	guestCookieName    = "schach_guest"
	guestCookiePath    = "/api/meeting-guest"
	guestRoutePrefix   = "/api/meeting-guest/"

	guestWaiting  = "waiting"
	guestAdmitted = "admitted"
	guestRemoved  = "removed"
	guestLeft     = "left"

	maxGuestLinkUses           = callCapacityMax
	maxGuestLinksPerOccurrence = 20
	maxGuestsPerOccurrence     = callCapacityMax - 1
	maxGuestDisplayName        = 60
	maxGuestLinkLabel          = 80
	maxGuestLinkMinutes        = 30 * 24 * 60
	// A guest session outlives the scheduled end by this much, so a meeting
	// that runs a little over does not drop its guests mid-sentence.
	meetingGuestOverrun = 15 * time.Minute
	// Redemption attempts per client address and attemptWindow.
	guestRedeemAddressLimit = 30
	guestGrantTTL           = 2 * time.Minute
	guestLobbyPollMs        = 3000
	// guestIdentityPrefix starts every guest provider identity, so every
	// participant can tell a guest (and the server never confuses a guest
	// with a member, whose identities are opaque "m_" values).
	guestIdentityPrefix = "guest."
	// guestCallMetadata is all a guest participant's metadata says. The
	// transport finds the grant by its identity, so no id is published.
	guestCallMetadata = `{"schachGuest":true}`
)

type ConnectMeetingGuestLink struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"size:80;not null;index:connect_meeting_guest_links_occurrence,priority:1"`
	MeetingID      string `gorm:"size:80;not null"`
	OccurrenceID   string `gorm:"size:80;not null;index:connect_meeting_guest_links_occurrence,priority:2"`
	ConversationID string `gorm:"size:80;not null"`
	TokenHash      string `gorm:"size:64;not null;uniqueIndex:connect_meeting_guest_links_token_hash_key"`
	CreatedBy      string `gorm:"size:80;not null"`
	Label          string `gorm:"size:80;not null;default:''"`
	MaxUses        int    `gorm:"type:integer;not null;check:connect_meeting_guest_links_max_uses_check,max_uses BETWEEN 1 AND 500"`
	UseCount       int    `gorm:"type:integer;not null;default:0;check:connect_meeting_guest_links_use_count_check,use_count >= 0 AND use_count <= max_uses"`
	// ExpiresAt is the organizer's explicit expiry, or nil for "until the
	// occurrence ends". Either way the link expires no later than the
	// occurrence's CURRENT end (linkExpiry): a reschedule moves it.
	ExpiresAt *time.Time `gorm:""`
	RevokedAt *time.Time `gorm:""`
	RevokedBy string     `gorm:"size:80;not null;default:''"`
	CreatedAt time.Time  `gorm:"not null"`
}

func (ConnectMeetingGuestLink) TableName() string { return "connect_meeting_guest_links" }

type ConnectMeetingGuest struct {
	ID             string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null;index:connect_meeting_guests_occurrence,priority:1"`
	MeetingID      string     `gorm:"size:80;not null"`
	OccurrenceID   string     `gorm:"size:80;not null;index:connect_meeting_guests_occurrence,priority:2"`
	ConversationID string     `gorm:"size:80;not null"`
	LinkID         string     `gorm:"size:80;not null;index:connect_meeting_guests_link"`
	DisplayName    string     `gorm:"size:60;not null"`
	SessionHash    string     `gorm:"size:64;not null;uniqueIndex:connect_meeting_guests_session_hash_key"`
	State          string     `gorm:"size:16;not null;index:connect_meeting_guests_live,priority:1;check:connect_meeting_guests_state_check,state IN ('waiting','admitted','removed','left')"`
	Version        int64      `gorm:"not null"`
	EndReason      string     `gorm:"size:32;not null;default:''"`
	AdmittedBy     string     `gorm:"size:80;not null;default:''"`
	EndedBy        string     `gorm:"size:80;not null;default:''"`
	CreatedAt      time.Time  `gorm:"not null"`
	AdmittedAt     *time.Time `gorm:""`
	EndedAt        *time.Time `gorm:""`
	// CheckedAt orders the revocation job's sweep of live guests.
	CheckedAt time.Time `gorm:"not null;index:connect_meeting_guests_live,priority:2"`
}

func (ConnectMeetingGuest) TableName() string { return "connect_meeting_guests" }

// ConnectMeetingGuestGrant is a guest's call grant. It is a separate table
// from communication_call_grants on purpose: no member grant path (token,
// transport, revocation sweep, presence) can read or accept it.
type ConnectMeetingGuestGrant struct {
	ID             string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null"`
	GuestID        string     `gorm:"size:80;not null;index:connect_meeting_guest_grants_guest"`
	OccurrenceID   string     `gorm:"size:80;not null"`
	ConversationID string     `gorm:"size:80;not null"`
	CallID         string     `gorm:"size:80;not null;index:connect_meeting_guest_grants_call,priority:1"`
	Identity       string     `gorm:"size:200;not null;index:connect_meeting_guest_grants_call,priority:2"`
	Active         bool       `gorm:"not null"`
	ExpiresAt      time.Time  `gorm:"not null"`
	JoinedAt       *time.Time `gorm:""`
	CheckedAt      time.Time  `gorm:"not null;index:connect_meeting_guest_grants_active,where:active"`
	// Guest-alone eviction: the last provider room check for a member, and
	// since when this joined guest has had no member in the room.
	PresenceCheckedAt *time.Time `gorm:""`
	AloneSince        *time.Time `gorm:""`
	// PresenceFailures counts consecutive unanswered provider checks; at
	// guestPresenceMaxFailures the guest's media ends (fail closed).
	PresenceFailures int       `gorm:"type:integer;not null;default:0"`
	CreatedAt        time.Time `gorm:"not null"`
	// Breakouts: see CommunicationCallGrant (T042).
	Breakouts bool `gorm:"not null;default:false"`
}

func (ConnectMeetingGuestGrant) TableName() string { return "connect_meeting_guest_grants" }

// migrateMeetingGuests creates the T037 tables from the models, which carry
// the same CHECK constraints, unique and index names as migration 91 (so the
// SQLite tests exercise the use cap and state CHECKs). The foreign keys are
// declared in migration 91 only: the project's SQLite schema does not model
// them (see the T037 evidence).
func migrateMeetingGuests(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectMeetingGuestLink{}, &ConnectMeetingGuest{}, &ConnectMeetingGuestGrant{}, &ConnectMeetingGuestRequest{})
}

// --- Errors ------------------------------------------------------------------

// guestLinkUnavailable is the one answer for every link that cannot be
// redeemed: malformed, unknown, revoked, expired, used up, for a cancelled or
// finished meeting, or whose organizer can no longer host. No oracle.
func guestLinkUnavailable() error {
	return &apiError{404, "invite_unavailable", "This meeting link is not valid. Ask the organizer for a new one.", nil}
}
func guestUnauthenticated() error {
	return &apiError{401, "guest_unauthenticated", "Open your meeting link to join.", nil}
}
func guestSessionEnded() error {
	return &apiError{401, "guest_session_ended", "Your access to this meeting has ended.", nil}
}
func guestNotAllowed() error {
	return &apiError{401, "guest_not_allowed", "Meeting guests can only use their meeting.", nil}
}
func guestNotAdmitted() error {
	return &apiError{403, "guest_not_admitted", "Wait until the organizer lets you in.", nil}
}
func meetingNotStartedError() error {
	return &apiError{409, "meeting_not_started", "The organizer has not started this meeting yet.", nil}
}
func meetingEndedError() error {
	return &apiError{409, "meeting_ended", "This meeting is over.", nil}
}
func meetingHostAbsentError() error {
	return &apiError{409, "meeting_host_absent", "Nobody from the meeting is in the call right now. Wait in the lobby and try again.", nil}
}

// callProviderUnavailableError: the call provider could not say whether a
// member is in the call, so no guest grant is made (fail closed).
func callProviderUnavailableError() error {
	return &apiError{503, "call_provider_unavailable", "The call service is not answering. Try again in a moment.", nil}
}

// --- Credentials ---------------------------------------------------------------

// meetingGuestHash is domain separated from session and invitation hashes,
// so a guest token's hash can never equal any other stored token hash.
func meetingGuestHash(prefix, raw string) string {
	sum := sha256.Sum256([]byte("schach-meeting-guest:" + prefix + raw))
	return hex.EncodeToString(sum[:])
}

// The retry secret is a separate, private browser credential. The invite alone
// cannot derive it. Only the ordinary session hash is persisted.
const guestRedemptionRecoveryWindow = 30 * time.Minute

func recoverableGuestToken(invite, retrySecret string) (token, hash string, ok bool) {
	if len(retrySecret) != 64 {
		return "", "", false
	}
	key, err := hex.DecodeString(retrySecret)
	if err != nil {
		return "", "", false
	}
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte("schach-meeting-guest-redemption:v1:" + strings.TrimSpace(invite)))
	raw := hex.EncodeToString(mac.Sum(nil))
	return guestSessionPrefix + raw, meetingGuestHash(guestSessionPrefix, raw), true
}

func newMeetingGuestToken(prefix string) (token, hash string, err error) {
	raw, _, err := newInvitationToken()
	if err != nil {
		return "", "", err
	}
	return prefix + raw, meetingGuestHash(prefix, raw), nil
}

// parseMeetingGuestToken maps a presented token of the given kind to its
// stored hash; anything else (other prefix, length or alphabet) never matches.
func parseMeetingGuestToken(prefix, token string) (string, bool) {
	raw, found := strings.CutPrefix(strings.TrimSpace(token), prefix)
	if !found || len(raw) != 64 {
		return "", false
	}
	for _, c := range raw {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return "", false
		}
	}
	return meetingGuestHash(prefix, raw), true
}

// presentsGuestCredential: the request carries a guest credential (cookie or
// a "Guest" authorization). Non-guest routes refuse such a request outright.
func presentsGuestCredential(r *http.Request) bool {
	if _, e := r.Cookie(guestCookieName); e == nil {
		return true
	}
	auth := r.Header.Get("Authorization")
	return len(auth) >= 6 && strings.EqualFold(auth[:6], "guest ")
}

func guestSessionHash(r *http.Request) (string, error) {
	cookie, e := r.Cookie(guestCookieName)
	if e != nil || cookie.Value == "" {
		return "", guestUnauthenticated()
	}
	hash, ok := parseMeetingGuestToken(guestSessionPrefix, cookie.Value)
	if !ok {
		return "", guestSessionEnded()
	}
	return hash, nil
}

func (s *Server) setGuestCookie(w http.ResponseWriter, token string, until time.Time) {
	maxAge := int(time.Until(until).Seconds())
	if maxAge < 1 {
		maxAge = 1
	}
	http.SetCookie(w, &http.Cookie{Name: guestCookieName, Value: token, Path: guestCookiePath, HttpOnly: true, Secure: s.opts.SecureCookies, SameSite: http.SameSiteStrictMode, Expires: until, MaxAge: maxAge})
}

func (s *Server) clearGuestCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: guestCookieName, Value: "", Path: guestCookiePath, HttpOnly: true, Secure: s.opts.SecureCookies, SameSite: http.SameSiteStrictMode, MaxAge: -1})
}

// cleanGuestName trims a display name and refuses empty, over-long or
// control/format characters (bidi overrides included).
func cleanGuestName(v string) (string, bool) {
	return cleanGuestText(v, maxGuestDisplayName)
}

// cleanGuestCompany is cleanGuestName for the company a guest may type. It may
// be empty.
func cleanGuestCompany(v string) (string, bool) {
	if v = strings.TrimSpace(v); v == "" {
		return "", true
	}
	return cleanGuestText(v, maxGuestCompany)
}

func cleanGuestText(v string, limit int) (string, bool) {
	v = strings.TrimSpace(v)
	if v == "" || !utf8.ValidString(v) || utf8.RuneCountInString(v) > limit {
		return "", false
	}
	for _, c := range v {
		if unicode.In(c, unicode.Cc, unicode.Cf) {
			return "", false
		}
	}
	return strings.Join(strings.Fields(v), " "), true
}

// --- Authority -------------------------------------------------------------------

// meetingHostAuthorized: the organizer is still an unsuspended user with an
// active membership who can host calls in the meeting's room. A guest's
// access derives from it.
func meetingHostAuthorized(tx *gorm.DB, m ConnectMeeting) (bool, error) {
	var u User
	if e := tx.Where("id=?", m.OrganizerID).Limit(1).Find(&u).Error; e != nil {
		return false, e
	}
	if u.ID == "" || u.Suspended {
		return false, nil
	}
	scope, e := conversationAccess(tx, m.OrganizerID, m.CompanyID, m.ConversationID)
	if e != nil {
		var refused *apiError
		if errors.As(e, &refused) {
			return false, nil
		}
		return false, e
	}
	return !scope.previewOnly() && scope.can(roomCall), nil
}

type guestContext struct {
	Guest      ConnectMeetingGuest
	Link       ConnectMeetingGuestLink
	Meeting    ConnectMeeting
	Occurrence ConnectMeetingOccurrence
}

func loadGuestContext(tx *gorm.DB, g ConnectMeetingGuest) (*guestContext, error) {
	gc := &guestContext{Guest: g}
	if e := tx.First(&gc.Link, "company_id=? AND id=?", g.CompanyID, g.LinkID).Error; e != nil {
		return nil, e
	}
	if e := tx.First(&gc.Meeting, "company_id=? AND id=?", g.CompanyID, g.MeetingID).Error; e != nil {
		return nil, e
	}
	if e := tx.First(&gc.Occurrence, "company_id=? AND meeting_id=? AND id=?", g.CompanyID, g.MeetingID, g.OccurrenceID).Error; e != nil {
		return nil, e
	}
	return gc, nil
}

// occurrenceDenial: why a meeting occurrence admits no guest at now ("" when
// it does). Shared by redemption and every guest request.
func occurrenceDenial(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (string, error) {
	if denial := occurrenceScheduleDenial(m, o, now); denial != "" {
		return denial, nil
	}
	// T039: "end for everyone" ends the occurrence for guests too: no new
	// redemption or lobby request, and live guest sessions end.
	control, e := readMeetingControl(tx, m, o)
	if e != nil {
		return "", e
	}
	if control.EndedAt != nil {
		return "meeting_ended", nil
	}
	// Check the current host from the same database snapshot.
	ok, e := meetingHostAvailableForControl(tx, m, o.ID, control)
	if e != nil {
		return "", e
	}
	if !ok {
		return "host_unavailable", nil
	}
	return "", nil
}

// occurrenceScheduleDenial: the part of occurrenceDenial that needs no
// database read. Guest access ends meetingGuestOverrun (15 minutes, a
// product owner decision of 2026-12-16) after the scheduled occurrence end.
func occurrenceScheduleDenial(m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) string {
	if m.State != meetingScheduled || o.State != meetingScheduled || o.MeetingID != m.ID || o.ConversationID != m.ConversationID {
		return "meeting_cancelled"
	}
	if !now.Before(o.EndAt.Add(meetingGuestOverrun)) {
		return "meeting_ended"
	}
	return ""
}

// guestRecordDenial: the part of guestDenial read from the guest and its
// link alone. Link expiry and the use cap only stop new redemptions (product
// owner decision, 2026-12-16): a redeemed guest keeps access until the
// occurrence is over unless the host removes it or revokes the link.
func guestRecordDenial(gc *guestContext) string {
	if gc.Guest.State != guestWaiting && gc.Guest.State != guestAdmitted {
		return gc.Guest.State
	}
	if gc.Link.ID == "" || gc.Link.RevokedAt != nil || gc.Link.OccurrenceID != gc.Guest.OccurrenceID {
		return "link_revoked"
	}
	return ""
}

// guestDenial: why this guest has no access right now ("" when it has).
func guestDenial(tx *gorm.DB, gc *guestContext, now time.Time) (string, error) {
	if denial := guestRecordDenial(gc); denial != "" {
		return denial, nil
	}
	// T051: switching guests off ends guests already admitted too. A shorter
	// link lifetime only stops new redemptions (decision of 2026-12-16).
	p, e := companyPolicy(tx, gc.Link.CompanyID)
	if e != nil {
		return "", e
	}
	if !p.GuestsAllowed {
		return "guests_off", nil
	}
	return occurrenceDenial(tx, gc.Meeting, gc.Occurrence, now)
}

// --- Views ---------------------------------------------------------------------

type guestLinkView struct {
	ID           string     `json:"id"`
	OccurrenceID string     `json:"occurrenceId"`
	Label        string     `json:"label"`
	State        string     `json:"state"`
	MaxUses      int        `json:"maxUses"`
	UseCount     int        `json:"useCount"`
	ExpiresAt    time.Time  `json:"expiresAt"`
	RevokedAt    *time.Time `json:"revokedAt,omitempty"`
	CreatedAt    time.Time  `json:"createdAt"`
}

// linkExpiry: when the link stops admitting new redemptions. The
// organizer's explicit expiry, never later than the occurrence's CURRENT end
// (read at check time, so a reschedule moves it both ways), nor than the
// company's guest policy allows (T051, also read at check time: a stricter
// policy ends links issued before it; guests off is the zero time).
func linkExpiry(p ConnectCompanyPolicy, l ConnectMeetingGuestLink, o ConnectMeetingOccurrence) time.Time {
	at := o.EndAt
	if l.ExpiresAt != nil && l.ExpiresAt.Before(at) {
		at = *l.ExpiresAt
	}
	if limit := p.guestLinkDeadline(l.CreatedAt, o.EndAt); limit.Before(at) {
		return limit
	}
	return at
}

// linkState: the link's state for o, its occurrence (as it is now), under
// the company's policy p.
func linkState(p ConnectCompanyPolicy, l ConnectMeetingGuestLink, o ConnectMeetingOccurrence, now time.Time) string {
	switch {
	case l.RevokedAt != nil:
		return "revoked"
	case !now.Before(linkExpiry(p, l, o)):
		return "expired"
	case l.UseCount >= l.MaxUses:
		return "used_up"
	}
	return "active"
}

func viewGuestLink(p ConnectCompanyPolicy, l ConnectMeetingGuestLink, o ConnectMeetingOccurrence, now time.Time) guestLinkView {
	return guestLinkView{ID: l.ID, OccurrenceID: l.OccurrenceID, Label: l.Label, State: linkState(p, l, o, now), MaxUses: l.MaxUses, UseCount: l.UseCount, ExpiresAt: linkExpiry(p, l, o), RevokedAt: l.RevokedAt, CreatedAt: l.CreatedAt}
}

// meetingGuestView is what members see of a guest: a display name, always
// labelled as a guest, and its lobby state. Never the guest's link or token.
type meetingGuestView struct {
	ID           string     `json:"id"`
	OccurrenceID string     `json:"occurrenceId"`
	DisplayName  string     `json:"displayName"`
	Guest        bool       `json:"guest"`
	State        string     `json:"state"`
	EndReason    string     `json:"endReason,omitempty"`
	Version      int64      `json:"version"`
	CreatedAt    time.Time  `json:"createdAt"`
	AdmittedAt   *time.Time `json:"admittedAt,omitempty"`
	EndedAt      *time.Time `json:"endedAt,omitempty"`
	// What the guest typed as its company, how often it asked to enter and
	// when it asked last (withRequest).
	Company     string     `json:"company,omitempty"`
	Requests    int        `json:"requests,omitempty"`
	RequestedAt *time.Time `json:"requestedAt,omitempty"`
}

func viewMeetingGuest(g ConnectMeetingGuest, denial string) meetingGuestView {
	v := meetingGuestView{ID: g.ID, OccurrenceID: g.OccurrenceID, DisplayName: guestDisplayName(g.DisplayName), Guest: true, State: g.State, EndReason: g.EndReason, Version: g.Version, CreatedAt: g.CreatedAt, AdmittedAt: g.AdmittedAt, EndedAt: g.EndedAt}
	if denial != "" && (g.State == guestWaiting || g.State == guestAdmitted) {
		v.State, v.EndReason = "ended", denial
	}
	return v
}

// guestSessionView is the guest's own view: only what the meeting needs.
type guestSessionView struct {
	Guest struct {
		ID          string `json:"id"`
		DisplayName string `json:"displayName"`
		State       string `json:"state"`
		Version     int64  `json:"version"`
		Company     string `json:"company,omitempty"`
	} `json:"guest"`
	Meeting struct {
		Title         string    `json:"title"`
		OrganizerName string    `json:"organizerName"`
		CompanyName   string    `json:"companyName"`
		TimeZone      string    `json:"timeZone"`
		LocalStart    string    `json:"localStart"`
		StartAt       time.Time `json:"startAt"`
		EndAt         time.Time `json:"endAt"`
		CallActive    bool      `json:"callActive"`
		CallKind      string    `json:"callKind,omitempty"`
		Recording     string    `json:"recording,omitempty"`
	} `json:"meeting"`
	PollAfterMs int `json:"pollAfterMs"`
	// Moderation is the guest's own moderation state (T039, additive).
	Moderation guestModerationView `json:"moderation"`
	// Breakout is an admitted guest's place (T042, additive).
	Breakout *guestBreakoutView `json:"breakout,omitempty"`
	// Reminder says when a waiting guest may remind the host.
	Reminder *guestReminderView `json:"reminder,omitempty"`
}

func loadGuestSessionView(tx *gorm.DB, gc *guestContext) (guestSessionView, error) {
	return guestSessionViewWithState(tx, gc, nil, nil)
}

type guestMeetingNames struct {
	CompanyName   string
	OrganizerName string
}

func readGuestMeetingNames(tx *gorm.DB, m ConnectMeeting) (guestMeetingNames, error) {
	var names guestMeetingNames
	e := tx.Table("companies AS c").Select("c.name AS company_name, COALESCE(u.name, '') AS organizer_name").
		Joins("LEFT JOIN users AS u ON u.id = ?", m.OrganizerID).Where("c.id = ?", m.CompanyID).
		Limit(1).Scan(&names).Error
	return names, e
}

func guestSessionViewWithState(tx *gorm.DB, gc *guestContext, known *ConnectMeetingGuestRequest, lobby *ConnectMeetingLobby) (guestSessionView, error) {
	var v guestSessionView
	v.Guest.ID, v.Guest.DisplayName, v.Guest.State, v.Guest.Version = gc.Guest.ID, guestDisplayName(gc.Guest.DisplayName), gc.Guest.State, gc.Guest.Version
	names, e := readGuestMeetingNames(tx, gc.Meeting)
	if e != nil {
		return v, e
	}
	m := &v.Meeting
	m.Title, m.OrganizerName, m.CompanyName = gc.Meeting.Title, names.OrganizerName, names.CompanyName
	m.TimeZone, m.LocalStart, m.StartAt, m.EndAt = gc.Occurrence.TimeZone, gc.Occurrence.LocalStart, gc.Occurrence.StartAt, gc.Occurrence.EndAt
	if call, e := meetingCallForGuest(tx, gc.Occurrence); e == nil {
		m.CallActive, m.CallKind = true, call.Kind
		rec, e := activeRecording(tx, call.CompanyID, call.ID, false)
		if e != nil {
			return v, e
		}
		if rec != nil && rec.NoticeOnly {
			m.Recording = rec.State
		}
	} else {
		var refused *apiError
		if !errors.As(e, &refused) {
			return v, e
		}
	}
	v.PollAfterMs = guestLobbyPollMs
	var q ConnectMeetingGuestRequest
	if known != nil {
		q = *known
	} else if q, e = loadGuestRequest(tx, gc.Guest); e != nil {
		return v, e
	}
	v.Guest.Company = guestCompanyName(gc.Guest, q)
	if gc.Guest.State == guestWaiting {
		reminder := guestReminder(q)
		v.Reminder = &reminder
	}
	if v.Moderation, e = loadGuestModerationViewWithLobby(tx, gc, lobby); e != nil {
		return v, e
	}
	v.Breakout, e = loadGuestBreakoutView(tx, gc, time.Now().UTC())
	return v, e
}

// --- Host side (members) -----------------------------------------------------------

// requireMeetingOrganizer is the one authority for every host action on
// guests (issue, list and revoke links; admit and remove guests): the
// meeting's organizer, with full (not preview) access to the room and the
// right to host calls in it. Whether the meeting must still be scheduled is
// decided per action (revoke and remove also work after a cancellation).
func requireMeetingOrganizer(a *conversationScope, m ConnectMeeting) error {
	if m.OrganizerID != a.UserID || !a.can(roomCall) || a.previewOnly() {
		return denied()
	}
	return nil
}

// requireGuestLinkHost is the authority for the guest-link routes (issue,
// list, revoke): the organizer (requireMeetingOrganizer) or the current host
// of the link's occurrence (T039; controller decision: not co-hosts). o is
// nil when no single occurrence is named (then only the organizer).
func requireGuestLinkHost(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o *ConnectMeetingOccurrence) error {
	return requireGuestLinkAuthority(tx, a, m, o, true)
}

// requireGuestLinkReader is requireGuestLinkHost for listing and revoking:
// an organizer removed from the occurrence may still see and revoke its
// links (product owner, 2026-12-17), which only takes access away, but
// never issues one.
func requireGuestLinkReader(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o *ConnectMeetingOccurrence) error {
	return requireGuestLinkAuthority(tx, a, m, o, false)
}

func requireGuestLinkAuthority(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o *ConnectMeetingOccurrence, issuing bool) error {
	organizer := requireMeetingOrganizer(a, m) == nil
	if o == nil || o.ID == "" {
		if organizer {
			return nil
		}
		return denied()
	}
	// T039: someone removed from the occurrence gains nothing for it as the
	// organizer (no guest links into a meeting they may not enter).
	p, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, false)
	if e != nil {
		return e
	}
	if organizer && (!p.Removed || !issuing) {
		return nil
	}
	if p.Removed {
		return denied()
	}
	role, e := meetingRoleInOccurrence(tx, a, m, *o)
	if e != nil {
		return e
	}
	if role != meetingRoleHost {
		return denied()
	}
	return nil
}

// guestJoinBase is the browser origin of a guest join link. Production needs
// PUBLIC_BASE_URL (fail closed: no link is issued without it); only a
// non-production server falls back to the request's own host.
func (s *Server) guestJoinBase(r *http.Request) (string, error) {
	if base := strings.TrimRight(s.opts.PublicBaseURL, "/"); base != "" {
		return base, nil
	}
	if s.opts.Production || r.Host == "" {
		return "", &apiError{503, "guest_links_unconfigured", "Guest links need the server's public address (PUBLIC_BASE_URL).", nil}
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return scheme + "://" + r.Host, nil
}

func guestJoinURL(base, token string) string {
	return base + "/#/meet?invite=" + token
}

// issueGuestLink: POST /meetings/{mid}/guest-links. Organizer only. The token
// is in this response only; it is never stored, logged or audited.
func (s *Server) issueGuestLink(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		OccurrenceID     string `json:"occurrenceId"`
		MaxUses          *int   `json:"maxUses"`
		ExpiresInMinutes *int   `json:"expiresInMinutes"`
		Label            string `json:"label"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	uses := 1
	if input.MaxUses != nil {
		uses = *input.MaxUses
	}
	label := strings.TrimSpace(input.Label)
	if !clean(input.OccurrenceID, 80) || uses < 1 || uses > maxGuestLinkUses || (input.ExpiresInMinutes != nil && (*input.ExpiresInMinutes < 1 || *input.ExpiresInMinutes > maxGuestLinkMinutes)) {
		return invalid(fmt.Sprintf("Choose an occurrence, 1 to %d uses and an expiry of up to 30 days.", maxGuestLinkUses))
	}
	if label != "" {
		if cleaned, ok := cleanGuestText(label, maxGuestLinkLabel); !ok {
			return invalid("Keep the label under 80 characters.")
		} else {
			label = cleaned
		}
	}
	base, e := s.guestJoinBase(r)
	if e != nil {
		return e
	}
	now := time.Now().UTC()
	var link ConnectMeetingGuestLink
	var occurrence ConnectMeetingOccurrence
	var policy ConnectCompanyPolicy
	token := ""
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if a.previewOnly() || !a.can(roomCall) {
			return denied()
		}
		// T051: the company's guest policy (read here, never cached).
		if policy, e = companyPolicy(tx, a.CompanyID); e != nil {
			return e
		}
		if !policy.GuestsAllowed {
			return &apiError{403, "guests_off", "Guests are switched off for this company.", nil}
		}
		if policy.GuestLinkMaxUses != nil && uses > *policy.GuestLinkMaxUses {
			uses = *policy.GuestLinkMaxUses
		}
		o, e := lockOccurrence(tx, a, current.ID, input.OccurrenceID)
		if e != nil {
			return e
		}
		// T039: the organizer or the occurrence's current host.
		if e := requireGuestLinkHost(tx, a, current, &o); e != nil {
			return e
		}
		// The meeting's own lifecycle, as the scheduler defines it for every
		// organizer write: cancelled (and, with T036's series split, a
		// superseded series) takes no new links.
		if current.State != meetingScheduled {
			return meetingCancelledError()
		}
		if current.NextSeriesID != "" {
			return meetingSupersededError()
		}
		if o.State != meetingScheduled {
			return meetingCancelledError()
		}
		if !now.Before(o.EndAt) {
			return meetingEndedError()
		}
		if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
			return e
		}
		var live int64
		if e := activeGuestLinks(tx, a.CompanyID, current.ID, o.ID, policy, now).Count(&live).Error; e != nil {
			return e
		}
		if live >= maxGuestLinksPerOccurrence {
			return &apiError{409, "too_many_guest_links", "This meeting already has 20 open guest links. Revoke one first.", nil}
		}
		// An explicit expiry is stored as chosen; none means "until the
		// occurrence ends". linkExpiry caps both at the current end.
		var expires *time.Time
		if input.ExpiresInMinutes != nil {
			until := now.Add(time.Duration(*input.ExpiresInMinutes) * time.Minute)
			expires = &until
		}
		if deadline := linkExpiry(policy, ConnectMeetingGuestLink{CreatedAt: now, ExpiresAt: expires}, o); !deadline.After(o.StartAt.Add(-meetingJoinLead)) {
			return &apiError{422, "guest_link_expires_before_open", "The link would expire before guests can join. Choose a longer lifetime or create the link closer to the meeting.", nil}
		}
		occurrence = o
		var hash string
		if token, hash, e = newMeetingGuestToken(guestInvitePrefix); e != nil {
			return e
		}
		link = ConnectMeetingGuestLink{ID: newID("mgl"), CompanyID: a.CompanyID, MeetingID: current.ID, OccurrenceID: o.ID, ConversationID: a.Conversation.ID, TokenHash: hash, CreatedBy: a.UserID, Label: label, MaxUses: uses, ExpiresAt: expires, CreatedAt: now}
		if e := tx.Create(&link).Error; e != nil {
			return e
		}
		// The label can be a person's name: the audit row only says whether
		// there is one (T051, decision of 2026-12-17).
		return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_guest_link_issued", nil, map[string]any{"linkId": link.ID, "occurrenceId": o.ID, "maxUses": uses, "expiresAt": linkExpiry(policy, link, o), "labelled": label != ""})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"link": viewGuestLink(policy, link, occurrence, now), "token": token, "url": guestJoinURL(base, token)})
}

// listGuestLinks: GET /meetings/{mid}/guest-links[?occurrenceId=]. Organizer only.
func activeGuestLinks(tx *gorm.DB, company, meeting, occurrence string, policy ConnectCompanyPolicy, now time.Time) *gorm.DB {
	q := tx.Model(&ConnectMeetingGuestLink{}).
		Where("company_id=? AND meeting_id=? AND occurrence_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) AND use_count<max_uses", company, meeting, occurrence, now)
	if policy.GuestLinkMaxMinutes != nil {
		q = q.Where("created_at>?", now.Add(-time.Duration(*policy.GuestLinkMaxMinutes)*time.Minute))
	}
	return q
}

func (s *Server) listGuestLinks(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	out := []guestLinkView{}
	nextHistoryCursor := ""
	cursor := r.URL.Query().Get("historyCursor")
	if cursor != "" && !clean(cursor, 80) {
		return invalid("The guest link history cursor is invalid.")
	}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var current ConnectMeeting
		if tx.First(&current, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, m.ID, a.Conversation.ID).Error != nil {
			return missing()
		}
		// T039: the organizer, or the current host of the named occurrence.
		var named *ConnectMeetingOccurrence
		if id := r.URL.Query().Get("occurrenceId"); id != "" {
			var o ConnectMeetingOccurrence
			if e := tx.Where("company_id=? AND meeting_id=? AND id=?", a.CompanyID, current.ID, id).Limit(1).Find(&o).Error; e != nil {
				return e
			}
			named = &o
		}
		if a.previewOnly() {
			return denied()
		}
		if e := requireGuestLinkReader(tx, a, current, named); e != nil {
			return e
		}
		scoped := func() *gorm.DB {
			q := tx.Where("company_id=? AND meeting_id=?", a.CompanyID, current.ID)
			if o := r.URL.Query().Get("occurrenceId"); o != "" {
				q = q.Where("occurrence_id=?", o)
			}
			return q
		}
		q := scoped()
		if cursor != "" {
			var bound ConnectMeetingGuestLink
			if e := scoped().Where("id=?", cursor).Limit(1).Find(&bound).Error; e != nil {
				return e
			}
			if bound.ID == "" {
				return invalid("The guest link history cursor is invalid.")
			}
			q = q.Where("(created_at < ?) OR (created_at = ? AND id > ?)", bound.CreatedAt, bound.CreatedAt, bound.ID)
		}
		policy, e := companyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		var rows []ConnectMeetingGuestLink
		if named != nil && named.ID != "" && policy.GuestsAllowed && now.Before(named.EndAt) {
			if e := activeGuestLinks(tx, a.CompanyID, current.ID, named.ID, policy, now).Order("created_at DESC, id").Find(&rows).Error; e != nil {
				return e
			}
		}
		if named != nil && named.ID != "" {
			// Even exhausted links with live guests must remain revocable from
			// the first page. Exclude the same priority set from history pages.
			currentGuests := tx.Model(&ConnectMeetingGuest{}).Select("link_id").
				Where("company_id=? AND meeting_id=? AND occurrence_id=? AND state IN ?", a.CompanyID, current.ID, named.ID, []string{guestWaiting, guestAdmitted})
			var used []ConnectMeetingGuestLink
			if e := scoped().Where("id IN (?)", currentGuests).Order("created_at DESC, id").Find(&used).Error; e != nil {
				return e
			}
			seen := map[string]bool{}
			for _, link := range rows {
				seen[link.ID] = true
			}
			for _, link := range used {
				if !seen[link.ID] {
					rows = append(rows, link)
					seen[link.ID] = true
				}
			}
			if len(rows) > 0 {
				ids := make([]string, 0, len(rows))
				for _, link := range rows {
					ids = append(ids, link.ID)
				}
				q = q.Where("id NOT IN ?", ids)
			}
		}
		const pageSize = 200
		var latest []ConnectMeetingGuestLink
		if e := q.Order("created_at DESC, id").Limit(pageSize + 1).Find(&latest).Error; e != nil {
			return e
		}
		if len(latest) > pageSize {
			latest = latest[:pageSize]
			nextHistoryCursor = latest[pageSize-1].ID
		}
		if cursor != "" {
			rows = nil
		}
		rows = append(rows, latest...)
		if len(rows) == 0 {
			return nil
		}
		occurrenceIDs := []string{}
		for _, l := range rows {
			occurrenceIDs = append(occurrenceIDs, l.OccurrenceID)
		}
		var occurrences []ConnectMeetingOccurrence
		if e := tx.Where("company_id=? AND meeting_id=? AND id IN ?", a.CompanyID, current.ID, occurrenceIDs).Find(&occurrences).Error; e != nil {
			return e
		}
		occurrenceByID := map[string]ConnectMeetingOccurrence{}
		for _, o := range occurrences {
			occurrenceByID[o.ID] = o
		}
		for _, l := range rows {
			out = append(out, viewGuestLink(policy, l, occurrenceByID[l.OccurrenceID], now))
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"links": out, "nextHistoryCursor": nextHistoryCursor})
}

// endGuestGrantsLocked ends the active call grants of these guests in the
// caller's transaction and queues the provider removal of each.
func endGuestGrantsLocked(tx *gorm.DB, guestIDs []string) error {
	if len(guestIDs) == 0 {
		return nil
	}
	var grants []ConnectMeetingGuestGrant
	if e := lockCommunicationRow(tx, "UPDATE").Where("guest_id IN ? AND active=?", guestIDs, true).Order("id").Find(&grants).Error; e != nil {
		return e
	}
	for _, g := range grants {
		if e := endGuestGrantLocked(tx, g); e != nil {
			return e
		}
	}
	return nil
}

// endGuestsLocked moves live guests to a terminal state and ends their grants.
func endGuestsLocked(tx *gorm.DB, guests []ConnectMeetingGuest, state, reason, by string, now time.Time) error {
	ids := []string{}
	ended := []ConnectMeetingGuest{}
	for _, g := range guests {
		if g.State != guestWaiting && g.State != guestAdmitted {
			continue
		}
		res := tx.Model(&ConnectMeetingGuest{}).Where("id=? AND version=?", g.ID, g.Version).Updates(map[string]any{"state": state, "end_reason": reason, "ended_by": by, "ended_at": now, "version": g.Version + 1})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		ids = append(ids, g.ID)
		ended = append(ended, g)
	}
	// T040: a guest who leaves or is removed has its raised hand lowered.
	if e := lowerEndedGuestHandsLocked(tx, ended, state, now); e != nil {
		return e
	}
	// T038: the host notices of ended guests are obsolete.
	if len(ids) > 0 {
		if e := tx.Where("subject_id IN ?", ids).Delete(&ConnectMeetingLobbyNotice{}).Error; e != nil {
			return e
		}
	}
	if len(ids) > 0 {
		// T042: out of any breakout room in the same commit.
		if e := endBreakoutPlaces(tx, tx.Where("principal_kind=? AND principal_id IN ?", principalGuest, ids), by, now); e != nil {
			return e
		}
	}
	return endGuestGrantsLocked(tx, ids)
}

// revokeGuestLink: POST /meetings/{mid}/guest-links/{lid}/revoke. Organizer
// only (also after the meeting was cancelled). Every guest admitted through
// the link is removed in the same commit, with its call grant.
func (s *Server) revokeGuestLink(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	now := time.Now().UTC()
	var link ConnectMeetingGuestLink
	var occurrence ConnectMeetingOccurrence
	var policy ConnectCompanyPolicy
	// The removed guests' raised hands are lowered in this commit; their
	// hands frame goes out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if a.previewOnly() || !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&link, "company_id=? AND meeting_id=? AND id=?", a.CompanyID, current.ID, r.PathValue("lid")).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return missing()
			}
			return e
		}
		if e := tx.First(&occurrence, "company_id=? AND meeting_id=? AND id=?", a.CompanyID, current.ID, link.OccurrenceID).Error; e != nil {
			return e
		}
		// T039: the organizer or the link occurrence's current host.
		if e := requireGuestLinkReader(tx, a, current, &occurrence); e != nil {
			return e
		}
		if link.RevokedAt != nil {
			return &apiError{409, "guest_link_revoked", "This link was already revoked.", nil}
		}
		if policy, e = companyPolicy(tx, a.CompanyID); e != nil {
			return e
		}
		before := linkState(policy, link, occurrence, now)
		if e := tx.Model(&ConnectMeetingGuestLink{}).Where("id=?", link.ID).Updates(map[string]any{"revoked_at": now, "revoked_by": a.UserID}).Error; e != nil {
			return e
		}
		link.RevokedAt, link.RevokedBy = &now, a.UserID
		var guests []ConnectMeetingGuest
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND link_id=? AND state IN ?", a.CompanyID, link.ID, []string{guestWaiting, guestAdmitted}).Order("id").Find(&guests).Error; e != nil {
			return e
		}
		if e := endGuestsLocked(tx, guests, guestRemoved, "link_revoked", a.UserID, now); e != nil {
			return e
		}
		ended := []string{}
		for _, g := range guests {
			ended = append(ended, g.ID)
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_guest_link_revoked", map[string]any{"linkId": link.ID, "state": before}, map[string]any{"linkId": link.ID, "state": "revoked", "guestsRemoved": ended}); e != nil {
			return e
		}
		return appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	return respond(w, 200, map[string]any{"link": viewGuestLink(policy, link, occurrence, now)})
}

// listMeetingGuests: GET /meetings/{mid}/guests[?occurrenceId=]. Anyone who
// can read the meeting sees its guests (labelled), like the meeting itself.
func (s *Server) listMeetingGuests(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	out := []meetingGuestView{}
	nextHistoryCursor := ""
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var current ConnectMeeting
		if a.previewOnly() || tx.First(&current, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, m.ID, a.Conversation.ID).Error != nil {
			return missing()
		}
		var e error
		out, nextHistoryCursor, e = meetingGuestViews(tx, a, current, r.URL.Query().Get("occurrenceId"), time.Now().UTC(), r.URL.Query().Get("historyCursor"), false)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"guests": out, "nextHistoryCursor": nextHistoryCursor})
}

// meetingGuestViews lists the meeting's guests (of one occurrence when
// occurrenceID is set) as members see them; shared with the T038 lobby view.
func meetingGuestViews(tx *gorm.DB, a *conversationScope, current ConnectMeeting, occurrenceID string, now time.Time, historyCursor string, activeOnly bool) ([]meetingGuestView, string, error) {
	out := []meetingGuestView{}
	query := func() *gorm.DB {
		q := tx.Where("company_id=? AND meeting_id=?", a.CompanyID, current.ID)
		if occurrenceID != "" {
			q = q.Where("occurrence_id=?", occurrenceID)
		}
		return q
	}
	// The first page always includes all waiting and admitted guests. Only
	// terminal guest history is paginated, so a late arrival cannot vanish
	// behind hundreds of older records.
	active := []string{guestWaiting, guestAdmitted}
	var guests []ConnectMeetingGuest
	if historyCursor == "" {
		if e := query().Where("state IN ?", active).Order("created_at, id").Find(&guests).Error; e != nil {
			return out, "", e
		}
	}
	nextHistoryCursor := ""
	if !activeOnly {
		q := query().Where("state NOT IN ?", active)
		if historyCursor != "" {
			var cursor ConnectMeetingGuest
			if !clean(historyCursor, 80) {
				return out, "", invalid("Invalid guest history cursor.")
			}
			if e := query().Where("id=?", historyCursor).Limit(1).Find(&cursor).Error; e != nil {
				return out, "", e
			}
			if cursor.ID == "" {
				return out, "", invalid("Invalid guest history cursor.")
			}
			q = q.Where("(created_at < ? OR (created_at = ? AND id < ?))", cursor.CreatedAt, cursor.CreatedAt, cursor.ID)
		}
		var history []ConnectMeetingGuest
		const historyPageSize = 200
		if e := q.Order("created_at DESC, id DESC").Limit(historyPageSize + 1).Find(&history).Error; e != nil {
			return out, "", e
		}
		if len(history) > historyPageSize {
			history = history[:historyPageSize]
			nextHistoryCursor = history[len(history)-1].ID
		}
		guests = append(guests, history...)
	}
	if len(guests) == 0 {
		return out, nextHistoryCursor, nil
	}
	// One host check per occurrence (T039: its host may differ from the
	// organizer) and two batched reads for the whole page (no N+1).
	hostOK := map[string]bool{}
	for _, g := range guests {
		if _, done := hostOK[g.OccurrenceID]; done {
			continue
		}
		ok, e := meetingOccurrenceHostAvailable(tx, current, g.OccurrenceID)
		if e != nil {
			return out, "", e
		}
		hostOK[g.OccurrenceID] = ok
	}
	occurrenceIDs, linkIDs := []string{}, []string{}
	for _, g := range guests {
		occurrenceIDs, linkIDs = append(occurrenceIDs, g.OccurrenceID), append(linkIDs, g.LinkID)
	}
	var occurrences []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=? AND id IN ?", a.CompanyID, current.ID, occurrenceIDs).Find(&occurrences).Error; e != nil {
		return out, "", e
	}
	var links []ConnectMeetingGuestLink
	if e := tx.Where("company_id=? AND meeting_id=? AND id IN ?", a.CompanyID, current.ID, linkIDs).Find(&links).Error; e != nil {
		return out, "", e
	}
	occurrenceByID := map[string]ConnectMeetingOccurrence{}
	for _, o := range occurrences {
		occurrenceByID[o.ID] = o
	}
	linkByID := map[string]ConnectMeetingGuestLink{}
	for _, l := range links {
		linkByID[l.ID] = l
	}
	requests, e := loadGuestRequests(tx, a.CompanyID, guests)
	if e != nil {
		return out, "", e
	}
	for _, g := range guests {
		gc := &guestContext{Guest: g, Link: linkByID[g.LinkID], Meeting: current, Occurrence: occurrenceByID[g.OccurrenceID]}
		// A missing link or occurrence reads as revoked or cancelled.
		denial := guestRecordDenial(gc)
		if denial == "" {
			denial = occurrenceScheduleDenial(current, gc.Occurrence, now)
		}
		if denial == "" && !hostOK[g.OccurrenceID] {
			denial = "host_unavailable"
		}
		out = append(out, viewMeetingGuest(g, denial).withRequest(g, requests[g.ID]))
	}
	return out, nextHistoryCursor, nil
}

// admitMeetingGuest: POST /meetings/{mid}/guests/{gid}/admit {expectedVersion}.
// The T037 route, kept for older clients: organizer only, a waiting guest
// whose access is otherwise still valid. T038: it goes through the one
// admission state machine (decideLobbySubject) and reserves a seat.
func (s *Server) admitMeetingGuest(w http.ResponseWriter, r *http.Request) error {
	return s.decideMeetingGuest(w, r, admissionAdmit)
}

// removeMeetingGuest: POST /meetings/{mid}/guests/{gid}/remove. Organizer only
// (also after a cancellation). A waiting guest is turned away ("denied"), an
// admitted one removed; its grant ends and the provider removal is queued in
// the same commit. A removed guest cannot come back with the same session.
func (s *Server) removeMeetingGuest(w http.ResponseWriter, r *http.Request) error {
	return s.decideMeetingGuest(w, r, admissionRemove)
}

func (s *Server) decideMeetingGuest(w http.ResponseWriter, r *http.Request, action string) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		ExpectedVersion int64 `json:"expectedVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	var out meetingGuestView
	// A removed guest's raised hand is lowered in this commit; its hands
	// frame goes out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		subject, e := decideLobbySubject(tx, a, m.ID, lobbyGuest, r.PathValue("gid"), action, input.ExpectedVersion, s.callCapacity(), now)
		if e != nil {
			return e
		}
		out, e = loadMeetingGuestView(tx, subject.Guest)
		return e
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	return respond(w, 200, map[string]any{"guest": out})
}

// --- Guest side --------------------------------------------------------------------

type guestRefusal struct {
	link   ConnectMeetingGuestLink
	reason string
}

func (g *guestRefusal) Error() string { return "guest link refused" }

// endReplacedGuestSession ends the live guest session a redeeming browser
// already held (state left, reason "replaced"), with its call grants, audited
// on the old guest's meeting.
func endReplacedGuestSession(tx *gorm.DB, sessionHash string, now time.Time) error {
	var old ConnectMeetingGuest
	if e := lockCommunicationRow(tx, "UPDATE").Where("session_hash=?", sessionHash).Limit(1).Find(&old).Error; e != nil {
		return e
	}
	if old.ID == "" || (old.State != guestWaiting && old.State != guestAdmitted) {
		return nil
	}
	if e := endGuestsLocked(tx, []ConnectMeetingGuest{old}, guestLeft, "replaced", old.ID, now); e != nil {
		return e
	}
	return connectAudit(tx, old.CompanyID, old.ID, "meeting:"+old.MeetingID, "connect_meeting_guest_left", map[string]any{"guestId": old.ID, "state": old.State}, map[string]any{"guestId": old.ID, "state": guestLeft, "reason": "replaced"})
}

// guestLinkRefusal: why link takes no new guest at now ("" when it does). One
// rule for a redemption and for the preview before it.
func guestLinkRefusal(tx *gorm.DB, link ConnectMeetingGuestLink, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (string, error) {
	policy, e := companyPolicy(tx, link.CompanyID)
	if e != nil {
		return "", e
	}
	if state := linkState(policy, link, o, now); state != "active" {
		return state, nil
	}
	if !now.Before(o.EndAt) {
		return "meeting_ended", nil
	}
	return occurrenceDenial(tx, m, o, now)
}

// redeemGuestLink: POST /api/meeting-guest/redeem {token, displayName,
// company?}. With the preview, the only unauthenticated guest surface: limited
// per client address, one answer for every unusable link, and a refusal of a
// real link is audited. A browser whose earlier request through this link was
// refused keeps its count of requests (meeting_guest_requests.go).
func (s *Server) redeemGuestLink(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token       string `json:"token"`
		DisplayName string `json:"displayName"`
		Company     string `json:"company"`
		RetrySecret string `json:"retrySecret"`
		RecoverOnly bool   `json:"recoverOnly"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	address := s.clientAddress(r)
	hash, tokenValid := parseMeetingGuestToken(guestInvitePrefix, input.Token)
	release, err := s.enterGuestRedemption(w, r, address, hash)
	if err != nil {
		return err
	}
	defer release()
	refundLocal, ok := s.guestRedeems.reserve(address)
	if !ok {
		return guestAttemptLimited(w, s.guestRedeems, address)
	}
	refundShared, closeShared, err := s.sharedGuestAttempts(w, r, address, false)
	if err != nil {
		refundLocal()
		return err
	}
	defer closeShared()
	refund := func() { refundLocal(); refundShared() }
	name, ok := cleanGuestName(input.DisplayName)
	if !ok && !input.RecoverOnly {
		return invalid("Enter the name others will see (up to 60 characters).")
	}
	company, ok := cleanGuestCompany(input.Company)
	if !ok {
		return invalid("Enter a company name of up to 80 characters, or leave it empty.")
	}
	if !tokenValid {
		return guestLinkUnavailable()
	}
	// A browser that already holds a guest session gives it up: the cookie is
	// replaced below, so the old guest is ended rather than left behind in a
	// lobby (whatever meeting it was for).
	previousHash, _ := guestSessionHash(r)
	now := time.Now().UTC()
	var gc *guestContext
	var view guestSessionView
	var token, sessionHash string
	if input.RetrySecret != "" || input.RecoverOnly {
		token, sessionHash, ok = recoverableGuestToken(input.Token, input.RetrySecret)
		if !ok {
			return invalid("This join attempt could not be recovered. Reopen your meeting link.")
		}
	}
	// A replaced session's raised hand is lowered in this commit; its hands
	// frame goes out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	e := s.guestTransaction(ctx, func(tx *gorm.DB) error {
		// Lock order, the same as every meeting write (T038, and the hooks
		// that end an occurrence's guests, endOccurrenceGuests): the
		// company reference (for the audit row), the meeting's room (it
		// orders a redemption with every lobby decision and lets it notify
		// the host), the occurrence (which serializes
		// every redemption of the occurrence, whatever the link, so the per
		// occurrence guest limit holds), then the link (read again under its
		// lock), then a replaced guest session.
		var link ConnectMeetingGuestLink
		if e := tx.First(&link, "token_hash=?", hash).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return guestLinkUnavailable()
			}
			return e
		}
		companies := []string{link.CompanyID}
		if previousHash != "" {
			// The replaced session may belong to a meeting of another company,
			// and its end is audited there.
			var old ConnectMeetingGuest
			if e := tx.Select("company_id").Where("session_hash=?", previousHash).Limit(1).Find(&old).Error; e != nil {
				return e
			}
			if old.CompanyID != "" && old.CompanyID != link.CompanyID {
				companies = append(companies, old.CompanyID)
			}
		}
		sort.Strings(companies)
		lockStart := time.Now()
		for _, cid := range companies {
			if e := lockCompanyReference(tx, cid); e != nil {
				return e
			}
		}
		var room Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&room, "company_id=? AND id=?", link.CompanyID, link.ConversationID).Error; e != nil {
			return e
		}
		var m ConnectMeeting
		var o ConnectMeetingOccurrence
		if e := tx.First(&m, "company_id=? AND id=?", link.CompanyID, link.MeetingID).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&o, "company_id=? AND meeting_id=? AND id=?", link.CompanyID, link.MeetingID, link.OccurrenceID).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&link, "id=? AND token_hash=?", link.ID, hash).Error; e != nil {
			return e
		}
		noteGuestLockAcquisition(r.Context(), time.Since(lockStart))
		now = time.Now().UTC()
		// The occurrence lock serializes the first write and concurrent retries
		// on every backend replica. Recover before checking quota, so a guest
		// can recover even when their own request used the last invitation.
		if sessionHash != "" {
			var existing ConnectMeetingGuest
			if e := tx.Where("company_id=? AND meeting_id=? AND occurrence_id=? AND link_id=? AND session_hash=?",
				link.CompanyID, link.MeetingID, link.OccurrenceID, link.ID, sessionHash).Limit(1).Find(&existing).Error; e != nil {
				return e
			}
			if existing.ID != "" {
				if now.Sub(existing.CreatedAt) >= guestRedemptionRecoveryWindow {
					return guestLinkUnavailable()
				}
				if previousHash != "" && previousHash != sessionHash {
					var current ConnectMeetingGuest
					if e := tx.Select("id,state").Where("session_hash=?", previousHash).Limit(1).Find(&current).Error; e != nil {
						return e
					}
					if isLiveGuest(current) {
						return guestLinkUnavailable()
					}
				}
				gc = &guestContext{Guest: existing, Link: link, Meeting: m, Occurrence: o}
				if denial, e := guestDenial(tx, gc, now); e != nil {
					return e
				} else if denial != "" {
					return guestLinkUnavailable()
				}
				if !input.RecoverOnly {
					q, e := loadGuestRequest(tx, existing)
					if e != nil {
						return e
					}
					if name != existing.DisplayName || company != q.CompanyName {
						return &apiError{409, "guest_retry_details_changed", "Use the same name and company to retry this join request.", nil}
					}
				}
				var e error
				view, e = loadGuestSessionView(tx, gc)
				return e
			}
		}
		if input.RecoverOnly {
			return guestLinkUnavailable()
		}
		reason, e := guestLinkRefusal(tx, link, m, o, now)
		if e != nil {
			return e
		}
		if reason != "" {
			return &guestRefusal{link: link, reason: reason}
		}
		if now.Before(o.StartAt.Add(-meetingJoinLead)) {
			return &apiError{409, "meeting_not_open", "This meeting opens 15 minutes before it starts. Use your link again then.", nil}
		}
		// T038: a locked meeting takes no new guest (no use is consumed).
		lobby, e := loadMeetingLobby(tx, m, o)
		if e != nil {
			return e
		}
		if lobby.Locked {
			return meetingLockedError()
		}
		refusedBefore := 0
		if previousHash != "" {
			if refusedBefore, e = countRefusedGuestRequests(tx, previousHash, link.ID); e != nil {
				return e
			}
			if e := endReplacedGuestSession(tx, previousHash, now); e != nil {
				return e
			}
		}
		if full, e := guestLobbyFull(tx, link.CompanyID, o.ID); e != nil {
			return e
		} else if full {
			return guestLobbyFullError()
		}
		res := tx.Model(&ConnectMeetingGuestLink{}).Where("id=? AND revoked_at IS NULL AND use_count<max_uses", link.ID).Update("use_count", gorm.Expr("use_count+1"))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return &guestRefusal{link: link, reason: "used_up"}
		}
		if sessionHash == "" {
			if token, sessionHash, e = newMeetingGuestToken(guestSessionPrefix); e != nil {
				return e
			}
		}
		g := ConnectMeetingGuest{ID: newID("mgst"), CompanyID: link.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: m.ConversationID, LinkID: link.ID, DisplayName: name, SessionHash: sessionHash, State: guestWaiting, Version: 1, CreatedAt: now, CheckedAt: now}
		if e := tx.Create(&g).Error; e != nil {
			return e
		}
		joinRequest := ConnectMeetingGuestRequest{GuestID: g.ID, CompanyID: g.CompanyID, CompanyName: company, Requests: refusedBefore + 1, RequestedAt: now}
		if e := tx.Create(&joinRequest).Error; e != nil {
			return e
		}
		link.UseCount++
		gc = &guestContext{Guest: g, Link: link, Meeting: m, Occurrence: o}
		if e := connectAudit(tx, link.CompanyID, g.ID, "meeting:"+m.ID, "connect_meeting_guest_redeemed", map[string]any{"linkId": link.ID, "useCount": link.UseCount - 1}, map[string]any{"linkId": link.ID, "useCount": link.UseCount, "guestId": g.ID, "occurrenceId": o.ID, "displayName": name}); e != nil {
			return e
		}
		// T038: the host is told someone waits (a system event: no actor).
		if e := appendLobbyNotice(tx, &conversationScope{CompanyID: link.CompanyID, Conversation: room}, m, o, lobbyGuest, g.ID, g.Version, now); e != nil {
			return e
		}
		view, e = guestSessionViewWithState(tx, gc, &joinRequest, &lobby)
		return e
	})
	var refused *guestRefusal
	if errors.As(e, &refused) {
		if ae := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
			return connectAudit(tx, refused.link.CompanyID, "", "meeting:"+refused.link.MeetingID, "connect_meeting_guest_link_refused", nil, map[string]any{"linkId": refused.link.ID, "reason": refused.reason})
		}); ae != nil {
			return ae
		}
		return guestLinkUnavailable()
	}
	if e != nil {
		var api *apiError
		if !errors.As(e, &api) || api.Status >= http.StatusInternalServerError {
			refund()
		}
		return e
	}
	refund()
	s.sendMeetingHandFrames(frames)
	s.setGuestCookie(w, token, gc.Occurrence.EndAt.Add(meetingGuestOverrun))
	return respond(w, 200, view)
}

// withMeetingGuestRead authorizes the guest credential in one read-only
// snapshot: a current, valid guest or 401.
func (s *Server) withMeetingGuestRead(r *http.Request, fn func(*gorm.DB, *guestContext) error) error {
	hash, e := guestSessionHash(r)
	if e != nil {
		return e
	}
	var options []*sql.TxOptions
	if s.db.Dialector.Name() == "postgres" {
		options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	}
	ended := ""
	e = s.guestTransaction(r.Context(), func(tx *gorm.DB) error {
		var g ConnectMeetingGuest
		if e := tx.First(&g, "session_hash=?", hash).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return guestSessionEnded()
			}
			return e
		}
		noteRequestGuest(r.Context(), g.CompanyID, g.ID)
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return e
		}
		if denial, e := guestDenial(tx, gc, time.Now().UTC()); e != nil {
			return e
		} else if denial != "" {
			if isLiveGuest(g) {
				ended = g.ID
			}
			return guestSessionEnded()
		}
		return fn(tx, gc)
	}, options...)
	if ended != "" {
		// The read snapshot cannot write: the denial is persisted in its own
		// transaction (which checks it again under the locks).
		if _, fe := s.finalizeGuestDenial(r.Context(), ended); fe != nil {
			return fe
		}
	}
	return e
}

// withMeetingGuestWrite is the guest write boundary, in the communication
// lock order: the company reference, the organizer's membership (share), the
// room row (update), then the guest row (update). So a guest write is
// serialized with every host action and membership change in the room.
func (s *Server) withMeetingGuestWrite(r *http.Request, fn func(*gorm.DB, *guestContext) error) error {
	hash, e := guestSessionHash(r)
	if e != nil {
		return e
	}
	ended := false
	ctx, frames := withMeetingHandFrames(r.Context())
	e = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var g ConnectMeetingGuest
		if e := tx.First(&g, "session_hash=?", hash).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return guestSessionEnded()
			}
			return e
		}
		noteRequestGuest(r.Context(), g.CompanyID, g.ID)
		if e := lockCompanyReference(tx, g.CompanyID); e != nil {
			return e
		}
		var m ConnectMeeting
		if e := tx.First(&m, "company_id=? AND id=?", g.CompanyID, g.MeetingID).Error; e != nil {
			return e
		}
		// The memberships a guest's access derives from: the organizer's and,
		// after a transfer (T039), the occurrence's current host's, in sorted
		// order so concurrent writers never deadlock.
		var control ConnectMeetingControl
		if e := tx.Where("company_id=? AND occurrence_id=?", g.CompanyID, g.OccurrenceID).Limit(1).Find(&control).Error; e != nil {
			return e
		}
		hosts := []string{m.OrganizerID}
		if control.HostID != "" && control.HostID != m.OrganizerID {
			hosts = append(hosts, control.HostID)
		}
		sort.Strings(hosts)
		for _, id := range hosts {
			var host []Membership
			if e := lockCommunicationRow(tx, "SHARE").Where("company_id=? AND user_id=?", m.CompanyID, id).Find(&host).Error; e != nil {
				return e
			}
		}
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&g, "id=? AND session_hash=?", g.ID, hash).Error; e != nil {
			return guestSessionEnded()
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		if denial, e := guestDenial(tx, gc, now); e != nil {
			return e
		} else if denial != "" {
			if !isLiveGuest(g) {
				return guestSessionEnded()
			}
			// Persisted in this commit (the locks are already held), so the
			// answer below is final.
			ended = true
			return endGuestForGood(tx, g, denial, now)
		}
		return fn(tx, gc)
	})
	if e == nil && ended {
		// T040: the ended guest's raised hand was lowered in that commit.
		s.sendMeetingHandFrames(frames)
		return guestSessionEnded()
	}
	return e
}

// guestSession: GET /api/meeting-guest/session. The lobby polls it.
func (s *Server) guestSession(w http.ResponseWriter, r *http.Request) error {
	var view guestSessionView
	var until time.Time
	e := s.withMeetingGuestRead(r, func(tx *gorm.DB, gc *guestContext) error {
		var e error
		view, e = loadGuestSessionView(tx, gc)
		until = gc.Occurrence.EndAt.Add(meetingGuestOverrun)
		return e
	})
	if e != nil {
		return s.answerEndedGuest(w, r, e)
	}
	// The cookie follows the occurrence's current end (a reschedule moves
	// it); the session itself is checked against that end on every request.
	if cookie, ce := r.Cookie(guestCookieName); ce == nil {
		s.setGuestCookie(w, cookie.Value, until)
	}
	return respond(w, 200, view)
}

// guestCallToken: POST /api/meeting-guest/call/token. Admitted guests only,
// for the occurrence's running call (meetingCallForGuest), with a separate
// least-privilege grant: microphone (and camera in a video call), no data
// channel, no metadata changes, no screen share; labelled "(guest)".
func (s *Server) guestCallToken(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	var input struct {
		// Breakouts: see CommunicationCallGrant (T042, optional).
		Breakouts bool `json:"breakouts"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	// A guest never joins (or rejoins) a call no member is in: the provider
	// room is asked first, outside any transaction (fail closed when it cannot
	// answer). RunMeetingGuestPresence evicts a guest left alone later.
	var checked CommunicationCall
	if e := s.withMeetingGuestRead(r, func(tx *gorm.DB, gc *guestContext) error {
		if gc.Guest.State != guestAdmitted {
			return guestNotAdmitted()
		}
		var e error
		if checked, e = meetingCallForGuest(tx, gc.Occurrence); e != nil || !input.Breakouts {
			return e
		}
		// T042: say so before asking the provider about the main room.
		if place, e := loadGuestBreakoutView(tx, gc, time.Now().UTC()); e != nil || (place != nil && place.Place == "room") {
			if e == nil {
				e = breakoutAssignedError()
			}
			return e
		}
		return nil
	}); e != nil {
		return e
	}
	present, e := s.meetingCallHasMember(r.Context(), checked.Room)
	if e != nil {
		return callProviderUnavailableError()
	}
	if !present {
		return meetingHostAbsentError()
	}
	now := time.Now().UTC()
	var grant ConnectMeetingGuestGrant
	var call CommunicationCall
	token := ""
	var moving error
	publish := []string{}
	e = s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		if gc.Guest.State != guestAdmitted {
			return guestNotAdmitted()
		}
		// T041: the call row lock first, as the member token path takes it
		// (after the room lock withMeetingGuestWrite holds), so a guest and a
		// member never both take the last seat.
		var locked []CommunicationCall
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", gc.Occurrence.CompanyID, checked.ID).Find(&locked).Error; e != nil {
			return e
		}
		var e error
		if call, e = meetingCallForGuest(tx, gc.Occurrence); e != nil {
			return e
		}
		if call.ID != checked.ID {
			return meetingHostAbsentError()
		}
		// T042: nobody is in the main room and a breakout room. Before the
		// seat check: a guest coming back from a breakout room keeps its seat.
		if moving, e = breakoutMainJoin(tx, gc.Guest.CompanyID, call.ID, breakoutPrincipal{Kind: principalGuest, ID: gc.Guest.ID}, input.Breakouts, now); e != nil || moving != nil {
			return e
		}
		// T044: no guest consent exists yet, so a guest never joins a call
		// whose recording is pending or running (recording_no_guests). The
		// call row lock above orders this against startRecording.
		if e := recordingGuestRefusal(tx, call.CompanyID, call.ID); e != nil {
			return e
		}
		// T041: the call's participant cap counts guests. A guest who holds a
		// seat (a renewal of its grant) is never refused; its own old grants
		// end only after the check, so they still name its seat.
		if e := s.requireCallSeat(tx, call, callSeat{GuestID: gc.Guest.ID}, now); e != nil {
			return e
		}
		entry, e := s.readMeetingEntry(tx, call, callSeat{GuestID: gc.Guest.ID}, now)
		if e != nil {
			return e
		}
		if e := endGuestGrantsLocked(tx, []string{gc.Guest.ID}); e != nil {
			return e
		}
		grant = ConnectMeetingGuestGrant{Breakouts: input.Breakouts, ID: newID("mggr"), CompanyID: gc.Guest.CompanyID, GuestID: gc.Guest.ID, OccurrenceID: gc.Occurrence.ID, ConversationID: gc.Guest.ConversationID, CallID: call.ID, Active: true, ExpiresAt: now.Add(guestGrantTTL), CheckedAt: now, CreatedAt: now}
		grant.Identity = guestIdentityPrefix + gc.Guest.ID + "." + grant.ID
		if e := tx.Create(&grant).Error; e != nil {
			return e
		}
		// T039: ended for all and the guest's moderation row (refusals and the
		// row write), then the one read-only rule for what it may publish.
		if _, e := meetingGuestCallSources(tx, gc, call, guestCallSources(call.Kind), now); e != nil {
			return e
		}
		if e := applyMeetingEntry(tx, nil, call, gc.Guest.ID, entry, now); e != nil {
			return e
		}
		sources, e := guestGrantSources(tx, call, gc.Guest.ID)
		if e != nil {
			return e
		}
		publish = sources
		token, e = signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: grant.Identity, Name: gc.Guest.DisplayName + " (guest)", JWTID: grant.ID, NotBefore: now.Unix() - 1, Expires: grant.ExpiresAt.Unix(), Metadata: guestCallMetadata,
			Video: map[string]any{"roomJoin": true, "room": call.Room, "canPublish": len(sources) > 0, "canPublishSources": sources, "canSubscribe": true, "canPublishData": false, "canUpdateOwnMetadata": false}}, s.opts.LiveKitAPISecret)
		if e != nil {
			return e
		}
		return connectAudit(tx, gc.Guest.CompanyID, gc.Guest.ID, "meeting:"+gc.Meeting.ID, "connect_meeting_guest_joined", nil, map[string]any{"guestId": gc.Guest.ID, "callId": call.ID, "grantId": grant.ID})
	})
	if e != nil {
		return e
	}
	if moving != nil {
		return moving
	}
	scheme := "ws"
	if r.TLS != nil || s.opts.SecureCookies {
		scheme = "wss"
	}
	gateway := scheme + "://" + r.Host + "/api/meeting-guest/calls/" + call.ID + "/transport"
	return respond(w, 200, map[string]any{"token": token, "url": gateway, "expiresAt": grant.ExpiresAt, "publishSources": publish, "call": map[string]any{"id": call.ID, "kind": call.Kind, "state": call.State, "version": call.Version}})
}

// guestLeave: POST /api/meeting-guest/leave. The guest ends its own session.
func (s *Server) guestLeave(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	handUp := false
	var ended ConnectMeetingGuest
	e := s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		before := gc.Guest.State
		var e error
		if handUp, e = guestHasRaisedHand(tx, gc.Guest); e != nil {
			return e
		}
		ended = gc.Guest
		if e := endGuestsLocked(tx, []ConnectMeetingGuest{gc.Guest}, guestLeft, "left", gc.Guest.ID, now); e != nil {
			return e
		}
		return connectAudit(tx, gc.Guest.CompanyID, gc.Guest.ID, "meeting:"+gc.Meeting.ID, "connect_meeting_guest_left", map[string]any{"guestId": gc.Guest.ID, "state": before}, map[string]any{"guestId": gc.Guest.ID, "state": guestLeft})
	})
	if e != nil {
		// A session that has already ended (a final denial, persisted by the
		// boundary) still leaves the browser without its cookie.
		var refused *apiError
		if errors.As(e, &refused) && refused.Status == 401 {
			s.clearGuestCookie(w)
		}
		return e
	}
	if handUp {
		s.meetingLiveChanged(ConnectMeetingOccurrence{ID: ended.OccurrenceID, CompanyID: ended.CompanyID, ConversationID: ended.ConversationID}, "hands", nil)
	}
	s.clearGuestCookie(w)
	return ok(w, "")
}

// --- Guest media ---------------------------------------------------------------------

func (s *Server) authorizeMeetingGuestGrant(ctx context.Context, claims liveKitClaims, callID string, joining bool) error {
	return s.withAuthorizedMeetingGuestGrant(ctx, claims, callID, joining, nil)
}

// withAuthorizedMeetingGuestGrant re-authorizes a guest's call grant: the
// grant is active and is this call's grant for the token's identity, it was
// joined before its expiry, the guest is admitted and its access is valid
// (guestDenial), and the call is the occurrence's call as the seam
// (meetingCallForGuest) defines it, in the token's room.
func (s *Server) withAuthorizedMeetingGuestGrant(ctx context.Context, claims liveKitClaims, callID string, joining bool, fn func(*gorm.DB, ConnectMeetingGuestGrant) error) error {
	now := time.Now().UTC()
	if joining && (claims.Issuer != s.opts.LiveKitAPIKey || claims.Expires <= now.Unix() || claims.NotBefore > now.Unix()) {
		return denied()
	}
	var metadata struct {
		Guest bool `json:"schachGuest"`
	}
	if json.Unmarshal([]byte(claims.Metadata), &metadata) != nil || !metadata.Guest || !strings.HasPrefix(claims.Subject, guestIdentityPrefix) {
		return denied()
	}
	update := "UPDATE"
	var options []*sql.TxOptions
	if fn == nil {
		update = ""
		if s.db.Dialector.Name() == "postgres" {
			options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
		}
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var grant ConnectMeetingGuestGrant
		if e := lockCommunicationRow(tx, update).First(&grant, "call_id=? AND identity=? AND active=?", callID, claims.Subject, true).Error; e != nil {
			return missing()
		}
		// A grant is joined once, before its expiry; an unjoined grant past
		// its expiry is dead (the revocation job ends it).
		if grant.JoinedAt == nil && !now.Before(grant.ExpiresAt) {
			return denied()
		}
		var g ConnectMeetingGuest
		if e := tx.First(&g, "company_id=? AND id=?", grant.CompanyID, grant.GuestID).Error; e != nil {
			return missing()
		}
		if g.State != guestAdmitted || g.OccurrenceID != grant.OccurrenceID {
			return denied()
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return missing()
		}
		if denial, e := guestDenial(tx, gc, now); e != nil {
			return e
		} else if denial != "" {
			return denied()
		}
		call, e := meetingCallForGuest(tx, gc.Occurrence)
		if e != nil {
			var refused *apiError
			if errors.As(e, &refused) {
				return missing()
			}
			return e
		}
		if call.ID != callID || call.ID != grant.CallID || call.ConversationID != grant.ConversationID || claims.Video["room"] != call.Room {
			return denied()
		}
		// T042: no main-room media while the guest's place is a breakout room.
		if held, e := breakoutHoldsPrincipal(tx, grant.CompanyID, grant.CallID, grant.GuestID); e != nil || held {
			if e != nil {
				return e
			}
			return denied()
		}
		// T039 (T043's check, guest version): a token that may publish more
		// than the guest may now never opens a transport.
		// T044: nor while the call's recording is pending or running, or a
		// stray egress is being stopped: on joining and on every check, so a
		// guest never stays connected to a call that may be captured (the
		// revocation sweep then ends the grant at the provider).
		if e := recordingGuestRefusal(tx, call.CompanyID, call.ID); e != nil {
			var refused *apiError
			if errors.As(e, &refused) {
				return denied()
			}
			return e
		}
		if joining {
			allowed, e := guestGrantSources(tx, call, grant.GuestID)
			if e != nil {
				return e
			}
			if !sourcesWithin(tokenPublishSources(claims), allowed) {
				return callTokenOutdated()
			}
		}
		if fn != nil {
			return fn(tx, grant)
		}
		return nil
	}, options...)
}

// guestCallGateway proxies a guest's call signalling, like callGateway does
// for members, but authorized only by the guest grant (re-checked every
// second; a failed check closes the connection and ends the grant).
func (s *Server) guestCallGateway(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return missing()
	}
	if !s.communicationOriginAllowed(r) {
		return denied()
	}
	path := r.PathValue("path")
	if path != "rtc" && path != "rtc/validate" {
		return missing()
	}
	claims, e := parseCallToken(r.URL.Query().Get("access_token"), s.opts.LiveKitAPISecret, s.opts.LiveKitAPIKey)
	if e != nil {
		return e
	}
	callID := r.PathValue("call")
	if e = s.authorizeMeetingGuestGrant(r.Context(), claims, callID, true); e != nil {
		return e
	}
	target, e := url.Parse(s.opts.LiveKitURL)
	if e != nil {
		return e
	}
	var connected atomic.Value // The connected guest grant, once the socket is open.
	proxy := httputil.NewSingleHostReverseProxy(target)
	original := proxy.Director
	proxy.Director = func(out *http.Request) {
		original(out)
		out.URL.Path = "/" + path
		out.URL.RawPath = ""
		out.Header.Del("Cookie")
		out.Header.Del("Authorization")
	}
	proxy.ModifyResponse = func(response *http.Response) error {
		if response.StatusCode == http.StatusSwitchingProtocols {
			return s.withAuthorizedMeetingGuestGrant(r.Context(), claims, callID, true, func(tx *gorm.DB, grant ConnectMeetingGuestGrant) error {
				now := time.Now().UTC()
				if e := tx.Model(&ConnectMeetingGuestGrant{}).Where("id=?", grant.ID).Update("joined_at", now).Error; e != nil {
					return e
				}
				// T039: a restriction decided before this connection reaches
				// the provider now, and the guest counts as in the call.
				if e := requeueGuestCallPermission(tx, claims, grant, now); e != nil {
					return e
				}
				if e := meetingPresent(tx, grant.CompanyID, grant.CallID, grant.GuestID, now); e != nil {
					return e
				}
				connected.Store(grant)
				return nil
			})
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, e error) {
		http.Error(w, "Call transport unavailable.", 503)
	}
	proxy.ErrorLog = callProxyLog
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for seen := time.Now(); ; {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if e := s.authorizeMeetingGuestGrant(ctx, claims, callID, false); e != nil {
					cancel()
					var grant ConnectMeetingGuestGrant
					if s.db.First(&grant, "call_id=? AND identity=? AND active=?", callID, claims.Subject, true).Error == nil {
						_, _ = s.revokeMeetingGuestGrant(context.Background(), grant)
					}
					return
				}
				// T039: presence, only once the socket is open.
				if grant, ok := connected.Load().(ConnectMeetingGuestGrant); ok {
					seen = s.meetingSeen(ctx, seen, grant.CompanyID, callID, grant.GuestID)
				}
			}
		}
	}()
	proxy.ServeHTTP(w, r.WithContext(ctx))
	return nil
}

// revokeMeetingGuestGrant ends one guest grant whose access is gone and
// queues its provider removal (room lock, then grant).
func (s *Server) revokeMeetingGuestGrant(ctx context.Context, grant ConnectMeetingGuestGrant) (bool, error) {
	revoked := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", grant.CompanyID, grant.ConversationID).Error; e != nil {
			return e
		}
		var current ConnectMeetingGuestGrant
		if e := lockCommunicationRow(tx, "UPDATE").First(&current, "id=? AND active=?", grant.ID, true).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return nil
			}
			return e
		}
		if e := endGuestGrantLocked(tx, current); e != nil {
			return e
		}
		revoked = true
		// A guest still admitted whose access is gone (host unavailable,
		// occurrence cancelled or over) no longer counts in the hand queue
		// (staleMeetingHands): wake the admitted members after the commit.
		var g ConnectMeetingGuest
		if e := tx.Where("company_id=? AND id=?", current.CompanyID, current.GuestID).Limit(1).Find(&g).Error; e != nil {
			return e
		}
		if g.ID != "" {
			up, e := guestHasRaisedHand(tx, g)
			if e != nil {
				return e
			}
			if up {
				noteMeetingHandFrame(tx, ConnectMeetingOccurrence{ID: g.OccurrenceID, CompanyID: g.CompanyID, ConversationID: g.ConversationID})
			}
		}
		return nil
	})
	return revoked, e
}

// endGuestGrantLocked ends one guest grant and queues its provider removal.
func endGuestGrantLocked(tx *gorm.DB, g ConnectMeetingGuestGrant) error {
	// T044: checked_at marks when the grant ended, so a recording is refused
	// while a guest left less than callReconnectGrace ago (its provider
	// session may outlive the grant until the removal job runs).
	if e := tx.Model(&ConnectMeetingGuestGrant{}).Where("id=?", g.ID).Updates(map[string]any{"active": false, "checked_at": time.Now().UTC()}).Error; e != nil {
		return e
	}
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", g.CompanyID, g.CallID).Error; e != nil {
		return e
	}
	return enqueueCallJob(tx, call, "RemoveParticipant", g.Identity)
}

// RunMeetingGuestRevocations re-authorizes every active guest grant and ends
// (with provider removal) each one whose access is gone: a cancelled meeting
// or occurrence, an occurrence that is over, an organizer who can no longer
// host, an ended call. Host actions and link revocation end grants in their
// own commit; this worker bounds everything else to about one second. It
// then sweeps live guests (sweepMeetingGuests) and persists every final
// denial it finds, with or without a grant.
func (s *Server) RunMeetingGuestRevocations(ctx context.Context) (int, error) {
	// Hands frames for guests whose hand stopped counting (T040) go out
	// after this run's commits.
	ctx, frames := withMeetingHandFrames(ctx)
	defer s.sendMeetingHandFrames(frames)
	var grants []ConnectMeetingGuestGrant
	if e := s.db.WithContext(ctx).Where("active=?", true).Order("checked_at,id").Limit(500).Find(&grants).Error; e != nil {
		return 0, e
	}
	n := 0
	for _, g := range grants {
		if ctx.Err() != nil {
			return n, ctx.Err()
		}
		if e := s.db.WithContext(ctx).Model(&ConnectMeetingGuestGrant{}).Where("id=?", g.ID).Update("checked_at", time.Now().UTC()).Error; e != nil {
			return n, e
		}
		var call CommunicationCall
		room := ""
		if s.db.WithContext(ctx).First(&call, "company_id=? AND id=?", g.CompanyID, g.CallID).Error == nil {
			room = call.Room
		}
		claims := liveKitClaims{Subject: g.Identity, Metadata: guestCallMetadata, Video: map[string]any{"room": room}}
		e := s.authorizeMeetingGuestGrant(ctx, claims, g.CallID, false)
		if e == nil {
			continue
		}
		var refused *apiError
		if !errors.As(e, &refused) {
			return n, e
		}
		revoked, e := s.revokeMeetingGuestGrant(ctx, g)
		if e != nil {
			return n, e
		}
		if revoked {
			n++
		}
		// A final guest denial (not just an ended call) is persisted now.
		if _, e := s.finalizeGuestDenial(ctx, g.GuestID); e != nil {
			return n, e
		}
	}
	ended, e := s.sweepMeetingGuests(ctx, time.Now())
	return n + ended, e
}

func (s *Server) meetingGuestRoutes() {
	// Members (organizer manages; room readers see the lobby).
	s.route("POST /api/companies/{cid}/meetings/{mid}/guest-links", s.issueGuestLink)
	s.route("GET /api/companies/{cid}/meetings/{mid}/guest-links", s.listGuestLinks)
	s.route("POST /api/companies/{cid}/meetings/{mid}/guest-links/{lid}/revoke", s.revokeGuestLink)
	s.route("GET /api/companies/{cid}/meetings/{mid}/guests", s.listMeetingGuests)
	s.route("POST /api/companies/{cid}/meetings/{mid}/guests/{gid}/admit", s.admitMeetingGuest)
	s.route("POST /api/companies/{cid}/meetings/{mid}/guests/{gid}/remove", s.removeMeetingGuest)
	s.route("POST /api/companies/{cid}/meetings/{mid}/guests/{gid}/undo", s.undoMeetingGuest)
	// Guests: the only surfaces a guest credential reaches.
	s.guestRoute("POST /api/meeting-guest/preview", s.previewGuestLink)
	s.guestRoute("POST /api/meeting-guest/redeem", s.redeemGuestLink)
	s.guestRoute("POST /api/meeting-guest/remind", s.remindMeetingHost)
	s.guestRoute("POST /api/meeting-guest/ask-again", s.askAgainAsGuest)
	s.guestRoute("GET /api/meeting-guest/session", s.guestSession)
	s.guestRoute("POST /api/meeting-guest/call/token", s.guestCallToken)
	s.guestRoute("POST /api/meeting-guest/leave", s.guestLeave)
	s.guestRoute("GET /api/meeting-guest/calls/{call}/transport/{path...}", s.guestCallGateway)
}
