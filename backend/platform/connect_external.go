package platform

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T052: controlled external shared channels (pilot, OFF BY DEFAULT).
//
// Guests otherwise join scheduled meetings only (T002.02, T037). This is the
// one explicit exception, approved by the product owner on 2026-12-16: behind
// the tenant flag external_channels, a company admin of ONE host company may
// give ONE named outside person access to ONE named channel, for a bounded
// time. Nothing else changes: no shared tenancy, no second channel, no
// directory, no calls.
//
// Model (the T037 guest model, for a channel instead of a meeting):
//   - The guest is not a user: no users row, no company membership, no room
//     membership, no member session, no device. Its whole authority is one
//     row of connect_external_guests.
//   - It authenticates with its own cookie (schach_external, path
//     /api/external), whose domain-separated hash is stored on that row.
//   - Deny by default. Only handlers registered with externalRoute read that
//     cookie, all under /api/external/. Every other route refuses a request
//     that presents an external credential (route() in server.go), and member
//     authentication never finds one. externalRouteAllowList pins the list, and
//     TestExternalCredentialIsRejectedByEveryOtherRoute sweeps every registered
//     route, so a later route is denied without anyone remembering to.
//   - No external path carries a company, channel or guest id: the grant
//     decides the channel, so there is nothing to switch to.
//   - Every request re-checks the whole chain (externalDenial): the flag, the
//     grant's state and expiry, the channel, and the sponsor (the admin who
//     invited). The first denial ends the grant for good.

const (
	featureExternalChannels = "external_channels"

	externalRoutePrefix   = "/api/external/"
	externalCookieName    = "schach_external"
	externalCookiePath    = "/api/external"
	externalInvitePrefix  = "xgi_"
	externalSessionPrefix = "xgs_"
	// externalGuestPrefix starts every external guest id. The id is also the
	// message sender and media owner, so an external author is recognised from
	// the message row alone, even after the grant ended.
	externalGuestPrefix = "xguest_"
	externalScopeRole   = "external"

	externalInvited = "invited"
	externalActive  = "active"
	externalEnded   = "ended"

	// History an admin may open to the guest: from the moment it accepts
	// (default), or everything already posted.
	externalHistoryFromAcceptance = "from_acceptance"
	externalHistoryFull           = "full"

	externalInviteAddressLimit = 30
	// Invitations one admin, or one channel, may create per 15 minutes.
	externalInviteCreateLimit   = 30 // above maxExternalGuestsPerChannel
	externalDefaultDays         = 30
	externalMaxDays             = 90
	externalInviteDays          = 7
	maxExternalGuestsPerChannel = 20
	maxExternalName             = 60
	maxExternalOrganization     = 80
	externalSweepEvery          = 5 * time.Second
	externalSweepBatch          = 100
	// externalNoticeVersion is the wording of the consent notice (what the
	// guest is told before accepting). The accepted version is stored.
	externalNoticeVersion = 1

	// externalApprovalSetting is the operator's setting without which no
	// company can switch the pilot on (Options.ExternalChannelsApproved).
	externalApprovalSetting = "CONNECT_EXTERNAL_CHANNELS_APPROVED"
)

// externalRouteAllowList is everything an external guest can reach. A route
// registered with externalRoute that is not named here panics at startup.
var externalRouteAllowList = []string{
	"POST /api/external/invitation",
	"POST /api/external/accept",
	"POST /api/external/decline",
	"GET /api/external/session",
	"POST /api/external/leave",
	"GET /api/external/messages",
	"POST /api/external/messages",
	"POST /api/external/media",
	"POST /api/external/media/{mid}/upload",
	"POST /api/external/media/{mid}/finalize",
	"GET /api/external/media/{mid}/download",
	"GET /api/external/media/{mid}/preview",
	"GET /api/external/stream",
}

// ConnectExternalGuest is one person's grant to one channel: the invitation,
// the consent, the session and the ending, in one row.
type ConnectExternalGuest struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"size:80;not null;index:connect_external_guests_channel,priority:1"`
	ConversationID string `gorm:"size:80;not null;index:connect_external_guests_channel,priority:2"`
	// DisplayName and Organization are set by the admin, never by the guest,
	// so a guest cannot pose as someone else.
	DisplayName  string `gorm:"size:60;not null"`
	Organization string `gorm:"size:80;not null"`
	State        string `gorm:"size:16;not null;index:connect_external_guests_live,priority:1;check:connect_external_guests_state_check,state IN ('invited','active','ended')"`
	History      string `gorm:"size:20;not null;check:connect_external_guests_history_check,history IN ('from_acceptance','full')"`
	// HistoryFromSequence is the guest's history floor, fixed on acceptance.
	HistoryFromSequence int64 `gorm:"not null;default:0"`
	// AcceptSequence is the first sequence after acceptance. When the channel
	// later stops showing earlier history to new members, it is the floor.
	AcceptSequence int64   `gorm:"not null;default:0"`
	TokenHash      string  `gorm:"size:64;not null;uniqueIndex:connect_external_guests_token_hash_key"`
	SessionHash    *string `gorm:"size:64;uniqueIndex:connect_external_guests_session_hash_key"`
	InvitedBy      string  `gorm:"size:80;not null"`
	// FeatureVersion is the version of the tenant flag the grant was made
	// under. Every switch moves the flag's version, so a grant that slipped in
	// next to a switch-off never works under a later switch-on.
	FeatureVersion  int64      `gorm:"not null"`
	InviteExpiresAt time.Time  `gorm:"not null"`
	ExpiresAt       time.Time  `gorm:"not null"`
	AcceptedAt      *time.Time `gorm:""`
	NoticeVersion   int        `gorm:"type:integer;not null;default:0"`
	EndReason       string     `gorm:"size:32;not null;default:''"`
	EndedBy         string     `gorm:"size:80;not null;default:''"`
	EndedAt         *time.Time `gorm:""`
	Version         int64      `gorm:"not null"`
	CreatedAt       time.Time  `gorm:"not null"`
	// CheckedAt orders the sweep of live grants.
	CheckedAt time.Time `gorm:"not null;index:connect_external_guests_live,priority:2"`
}

func (ConnectExternalGuest) TableName() string { return "connect_external_guests" }

func migrateExternalChannels(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectExternalGuest{}, &ConnectMessageNotice{})
}

func (g ConnectExternalGuest) live() bool { return in(g.State, externalInvited, externalActive) }

// ExternalAuthor labels a message written by someone outside the company.
type ExternalAuthor struct {
	Name         string `json:"name"`
	Organization string `json:"organization,omitempty"`
}

func isExternalGuestID(id string) bool { return strings.HasPrefix(id, externalGuestPrefix) }

// externalAuthors resolves the labels of the external senders in ids. The id
// alone makes an author external: when the lookup fails or the row is gone
// the label stays, without a name.
func externalAuthors(tx *gorm.DB, cid string, ids []string) map[string]*ExternalAuthor {
	out, lookup := map[string]*ExternalAuthor{}, []string{}
	for _, id := range ids {
		if isExternalGuestID(id) && out[id] == nil {
			out[id] = &ExternalAuthor{Name: "External guest"}
			lookup = append(lookup, id)
		}
	}
	if len(lookup) == 0 {
		return out
	}
	var rows []ConnectExternalGuest
	if tx.Select("id", "display_name", "organization").Where("company_id=? AND id IN ?", cid, lookup).Find(&rows).Error == nil {
		for _, g := range rows {
			out[g.ID] = &ExternalAuthor{Name: guestDisplayName(g.DisplayName), Organization: g.Organization}
		}
	}
	return out
}

// labelExternalAuthors marks the external authors of projected messages.
func labelExternalAuthors(tx *gorm.DB, cid string, rows []Message) {
	ids := []string{}
	for _, m := range rows {
		ids = append(ids, m.SenderID)
	}
	labels := externalAuthors(tx, cid, ids)
	for i := range rows {
		rows[i].External = labels[rows[i].SenderID]
	}
}

// externalSharedRooms reports which of the rooms are shared with someone
// outside the company right now: an open invitation or an active guest,
// while the tenant flag is on and the operator has approved the pilot. Those
// rooms carry the external label. Without the approval no grant gives
// anything, so no room is shared.
func (s *Server) externalSharedRooms(tx *gorm.DB, cid string, ids []string) (map[string]bool, error) {
	out := map[string]bool{}
	if len(ids) == 0 {
		return out, nil
	}
	version, e := s.approvedExternalFeature(tx, cid)
	if e != nil || version == 0 {
		return out, e
	}
	now := time.Now().UTC()
	var shared []string
	if e := tx.Model(&ConnectExternalGuest{}).Distinct("conversation_id").
		Where("company_id=? AND conversation_id IN ? AND feature_version=? AND expires_at>? AND (state=? OR (state=? AND invite_expires_at>?))", cid, ids, version, now, externalActive, externalInvited, now).
		Pluck("conversation_id", &shared).Error; e != nil {
		return nil, e
	}
	for _, id := range shared {
		out[id] = true
	}
	return out, nil
}

// labelExternalRooms sets ExternalShared on already authorized rooms.
func (s *Server) labelExternalRooms(tx *gorm.DB, cid string, rows []Conversation) error {
	ids := []string{}
	for _, c := range rows {
		if c.Kind == "channel" {
			ids = append(ids, c.ID)
		}
	}
	shared, e := s.externalSharedRooms(tx, cid, ids)
	if e != nil {
		return e
	}
	for i := range rows {
		rows[i].ExternalShared = shared[rows[i].ID]
	}
	return nil
}

// externalFeature is the version of the company's flag while it is on, or 0
// while it is off. It ignores the operator's approval: callers that decide
// what anyone sees or may do use approvedExternalFeature.
func externalFeature(tx *gorm.DB, cid string) (int64, error) {
	var row ConnectTenantFeature
	if e := tx.Where("company_id=? AND feature=?", cid, featureExternalChannels).Limit(1).Find(&row).Error; e != nil || !row.Enabled {
		return 0, e
	}
	return row.Version, nil
}

// tenantFeatureApproved: a company admin cannot judge whether the whole
// server is ready for outsiders, so the operator decides that first.
func (s *Server) tenantFeatureApproved(feature string) error {
	if feature != featureExternalChannels || s.opts.ExternalChannelsApproved {
		return nil
	}
	return &apiError{403, "external_channels_not_approved", "External shared channels are not approved on this server. They need a completed security review, and an app version that shows the external labels for everyone in the company. Then the server operator sets " + externalApprovalSetting + "=true.", nil}
}

// endCompanyExternalGrants ends every grant of a company in the commit that
// switches the flag off. The returned step runs after that commit: it wakes
// the rooms and removes the bytes of the purged uploads.
func (s *Server) endCompanyExternalGrants(tx *gorm.DB, cid, by string, now time.Time) (func(), error) {
	live := []string{externalInvited, externalActive}
	var rooms []Conversation
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id IN (?)", cid, tx.Model(&ConnectExternalGuest{}).Select("conversation_id").Where("company_id=? AND state IN ?", cid, live)).Order("id").Find(&rooms).Error; e != nil {
		return nil, e
	}
	var uploads []CommunicationMedia
	for _, c := range rooms {
		var guests []ConnectExternalGuest
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND conversation_id=? AND state IN ?", cid, c.ID, live).Order("id").Find(&guests).Error; e != nil {
			return nil, e
		}
		for _, g := range guests {
			purged, e := endExternalGrant(tx, g, c, "feature_off", by, now)
			if e != nil {
				return nil, e
			}
			uploads = append(uploads, purged...)
		}
	}
	return func() {
		for _, c := range rooms {
			s.realtime.publish(cid, c.ID)
		}
		s.discardExternalUploads(context.Background(), uploads)
	}, nil
}

// --- Errors ------------------------------------------------------------------

// externalInviteUnavailable is the one answer for every invitation that
// cannot be used: malformed, unknown, used, revoked, expired, for a closed
// channel, or of a company whose flag is off. No oracle.
func externalInviteUnavailable() error {
	return &apiError{404, "invite_unavailable", "This invitation is not valid. Ask the person who invited you for a new one.", nil}
}
func externalUnauthenticated() error {
	return &apiError{401, "external_unauthenticated", "Open your invitation link to continue.", nil}
}
func externalSessionEnded() error {
	return &apiError{401, "external_session_ended", "Your access to this channel has ended.", nil}
}
func externalNotAllowed() error {
	return &apiError{401, "external_not_allowed", "External guests can only use their shared channel.", nil}
}

// --- Credentials ---------------------------------------------------------------

// externalHash is domain separated from session, invitation and meeting guest
// hashes, so an external token's hash never equals any other stored hash.
func externalHash(prefix, raw string) string {
	sum := sha256.Sum256([]byte("schach-external-channel:" + prefix + raw))
	return hex.EncodeToString(sum[:])
}

func newExternalToken(prefix string) (token, hash string, err error) {
	raw, _, err := newInvitationToken()
	if err != nil {
		return "", "", err
	}
	return prefix + raw, externalHash(prefix, raw), nil
}

func parseExternalToken(prefix, token string) (string, bool) {
	raw, found := strings.CutPrefix(strings.TrimSpace(token), prefix)
	if !found || len(raw) != 64 {
		return "", false
	}
	for _, c := range raw {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return "", false
		}
	}
	return externalHash(prefix, raw), true
}

// presentsExternalCredential: the request carries an external channel
// credential (cookie, or an "External" authorization, which no route
// accepts). Every route not registered with externalRoute refuses it.
func presentsExternalCredential(r *http.Request) bool {
	if _, e := r.Cookie(externalCookieName); e == nil {
		return true
	}
	auth := r.Header.Get("Authorization")
	return len(auth) >= 9 && strings.EqualFold(auth[:9], "external ")
}

func externalSessionHash(r *http.Request) (string, error) {
	cookie, e := r.Cookie(externalCookieName)
	if e != nil || cookie.Value == "" {
		return "", externalUnauthenticated()
	}
	hash, ok := parseExternalToken(externalSessionPrefix, cookie.Value)
	if !ok {
		return "", externalSessionEnded()
	}
	return hash, nil
}

func (s *Server) setExternalCookie(w http.ResponseWriter, token string, until time.Time) {
	http.SetCookie(w, &http.Cookie{Name: externalCookieName, Value: token, Path: externalCookiePath, HttpOnly: true, Secure: s.opts.SecureCookies, SameSite: http.SameSiteStrictMode, Expires: until, MaxAge: max(1, int(time.Until(until).Seconds()))})
}

func (s *Server) clearExternalCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: externalCookieName, Value: "", Path: externalCookiePath, HttpOnly: true, Secure: s.opts.SecureCookies, SameSite: http.SameSiteStrictMode, MaxAge: -1})
}

// cleanExternalLabel trims a name and refuses empty, over-long or
// control/format characters (bidi overrides included).
func cleanExternalLabel(v string, limit int) (string, bool) {
	v = strings.Join(strings.Fields(v), " ")
	if v == "" || !utf8.ValidString(v) || utf8.RuneCountInString(v) > limit {
		return "", false
	}
	for _, c := range v {
		if unicode.In(c, unicode.Cc, unicode.Cf) {
			return "", false
		}
	}
	return v, true
}

// --- Authority -------------------------------------------------------------------

// externalSponsorAllowed: the admin who invited the guest is still an
// unsuspended, active company admin who can open the channel. The guest's
// access derives from that person, as a meeting guest's does from the host.
func externalSponsorAllowed(tx *gorm.DB, g ConnectExternalGuest) (bool, error) {
	var u User
	if e := tx.Where("id=?", g.InvitedBy).Limit(1).Find(&u).Error; e != nil {
		return false, e
	}
	if u.ID == "" || u.Suspended {
		return false, nil
	}
	scope, e := conversationAccess(tx, g.InvitedBy, g.CompanyID, g.ConversationID)
	if e != nil {
		var refused *apiError
		if errors.As(e, &refused) {
			return false, nil
		}
		return false, e
	}
	return leadership(scope.CompanyRole) && !scope.previewOnly(), nil
}

// externalGuestPolicy: whether the company's admin policy (T051) allows
// guests at all, and until when this invitation may be accepted. It reads the
// policy on every check, so a stricter policy also ends access given before
// it. A variable so tests can stand in a policy.
var externalGuestPolicy = func(tx *gorm.DB, g ConnectExternalGuest) (allowed bool, inviteUntil time.Time, e error) {
	policy, e := companyPolicy(tx, g.CompanyID)
	if e != nil {
		return false, time.Time{}, e
	}
	return policy.GuestsAllowed, policy.guestLinkDeadline(g.CreatedAt, g.InviteExpiresAt), nil
}

// approvedExternalFeature is externalFeature behind the operator's switch:
// without CONNECT_EXTERNAL_CHANNELS_APPROVED the pilot is off for every
// company (a server-wide kill switch), whatever the company flags say.
func (s *Server) approvedExternalFeature(tx *gorm.DB, cid string) (int64, error) {
	if !s.opts.ExternalChannelsApproved {
		return 0, nil
	}
	return externalFeature(tx, cid)
}

// externalDenial: why this grant gives nothing right now ("" when it does).
func (s *Server) externalDenial(tx *gorm.DB, g ConnectExternalGuest, c Conversation, now time.Time) (string, error) {
	if !g.live() {
		return "ended", nil
	}
	allowed, inviteUntil, e := externalGuestPolicy(tx, g)
	if e != nil {
		return "", e
	}
	switch {
	case !allowed:
		return "guests_not_allowed", nil
	case !now.Before(g.ExpiresAt), g.State == externalInvited && !now.Before(inviteUntil):
		return "expired", nil
	case c.ID != g.ConversationID || c.CompanyID != g.CompanyID || c.Kind != "channel" || c.Archived:
		return "channel_closed", nil
	}
	version, e := s.approvedExternalFeature(tx, g.CompanyID)
	if e != nil {
		return "", e
	}
	if version == 0 || version != g.FeatureVersion {
		return "feature_off", nil
	}
	ok, e := externalSponsorAllowed(tx, g)
	if e != nil {
		return "", e
	}
	if !ok {
		return "sponsor_unavailable", nil
	}
	return "", nil
}

// externalHistoryFloor is the first sequence the guest may read now. Full
// history granted at acceptance narrows to the acceptance point as soon as
// the channel shows new members only what follows their joining (a grant
// from before AcceptSequence existed then sees nothing older than now).
func externalHistoryFloor(g ConnectExternalGuest, c Conversation) int64 {
	floor := g.HistoryFromSequence
	if c.HistoryVisibility != historyFull {
		accept := g.AcceptSequence
		if accept == 0 {
			accept = c.NextSequence + 1
		}
		floor = max(floor, accept)
	}
	return floor
}

// externalScope is what the shared communication code sees for a guest: one
// joined room, no company role, no right to manage.
func externalScope(g ConnectExternalGuest, c Conversation) *conversationScope {
	return &conversationScope{CompanyID: g.CompanyID, UserID: g.ID, Role: externalScopeRole, CompanyRole: externalScopeRole,
		HistoryFromSequence: externalHistoryFloor(g, c), Version: c.Version, Epoch: 1, Conversation: c, Joined: true, sessionHash: *g.SessionHash}
}

// lockExternalGrant takes the locks of a grant write in the communication
// lock order: sponsor membership and user (share), the room row, the grant
// row. So a guest write, a revocation and a membership change of the sponsor
// are serialized. A caller that audits takes lockCompanyReference first.
func lockExternalGrant(tx *gorm.DB, g *ConnectExternalGuest, roomLock string) (Conversation, error) {
	var c Conversation
	var members []Membership
	if e := lockCommunicationRow(tx, "SHARE").Where("company_id=? AND user_id=?", g.CompanyID, g.InvitedBy).Find(&members).Error; e != nil {
		return c, e
	}
	var users []User
	if e := lockCommunicationRow(tx, "SHARE").Where("id=?", g.InvitedBy).Find(&users).Error; e != nil {
		return c, e
	}
	if e := lockCommunicationRow(tx, roomLock).First(&c, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
		return c, e
	}
	return c, lockCommunicationRow(tx, "UPDATE").First(g, "id=? AND company_id=?", g.ID, g.CompanyID).Error
}

// endExternalGrant ends a live grant for good, under its locks: the session
// hash goes, so the credential matches nothing, and every upload the guest has
// not posted is purged. Posted messages and files stay in the channel as
// company records under the channel's retention; the guest no longer reads
// them. The returned files' bytes are removed after the commit
// (discardExternalUploads); a missed one is removed by the media reconcile.
func endExternalGrant(tx *gorm.DB, g ConnectExternalGuest, c Conversation, reason, by string, now time.Time) ([]CommunicationMedia, error) {
	if !g.live() {
		return nil, nil
	}
	if e := tx.Model(&ConnectExternalGuest{}).Where("id=? AND state=?", g.ID, g.State).Updates(map[string]any{"state": externalEnded, "end_reason": reason, "ended_by": by, "ended_at": now, "session_hash": nil, "version": g.Version + 1}).Error; e != nil {
		return nil, e
	}
	var uploads []CommunicationMedia
	if e := tx.Where("company_id=? AND conversation_id=? AND user_id=? AND message_id=? AND state<>?", g.CompanyID, g.ConversationID, g.ID, "", "purged").Find(&uploads).Error; e != nil {
		return nil, e
	}
	if len(uploads) > 0 {
		if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND conversation_id=? AND user_id=? AND message_id=?", g.CompanyID, g.ConversationID, g.ID, "").Update("state", "purged").Error; e != nil {
			return nil, e
		}
	}
	actor := by
	if actor == "" {
		actor = g.ID
	}
	if e := connectAudit(tx, g.CompanyID, actor, "external_guest:"+g.ID, "connect_external_guest_ended", map[string]any{"state": g.State}, map[string]any{"state": externalEnded, "reason": reason, "conversationId": g.ConversationID, "uploadsPurged": len(uploads),
		// Who had access stays identifiable after retention anonymizes the row.
		"name": g.DisplayName, "organization": g.Organization, "invitedBy": g.InvitedBy, "acceptedAt": g.AcceptedAt}); e != nil {
		return nil, e
	}
	return uploads, externalAccessChanged(tx, g.CompanyID, by, c)
}

// externalAccessChanged tells the room's members that its external label or
// guest list changed, so every client reads them again.
func externalAccessChanged(tx *gorm.DB, cid, actor string, c Conversation) error {
	return appendCommunicationEvent(tx, &conversationScope{CompanyID: cid, UserID: actor, Conversation: c}, eventPolicyChanged, "", 0)
}

func (s *Server) discardExternalUploads(ctx context.Context, uploads []CommunicationMedia) {
	for _, m := range uploads {
		s.discardMediaBytes(context.WithoutCancel(ctx), m, CommunicationMediaUpload{})
	}
}

// finalizeExternalDenial checks a denial again under the locks and, when it
// still holds, ends the grant. It reports whether the grant ended.
func (s *Server) finalizeExternalDenial(ctx context.Context, id string, now time.Time) (bool, error) {
	ended := false
	var g ConnectExternalGuest
	var uploads []CommunicationMedia
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := tx.First(&g, "id=?", id).Error; e != nil {
			return e
		}
		if e := lockCompanyReference(tx, g.CompanyID); e != nil {
			return e
		}
		c, e := lockExternalGrant(tx, &g, "UPDATE")
		if e != nil {
			return e
		}
		reason, e := s.externalDenial(tx, g, c, now)
		if e != nil || reason == "" || !g.live() {
			return e
		}
		ended = true
		uploads, e = endExternalGrant(tx, g, c, reason, "", now)
		return e
	})
	if e != nil || !ended {
		return false, e
	}
	s.realtime.publish(g.CompanyID, g.ConversationID)
	s.discardExternalUploads(ctx, uploads)
	return true, nil
}

// RunExternalGuestSweep ends live grants that lost their authority while
// nobody used them (expired, channel archived, sponsor gone), so
// the external label disappears and abandoned uploads are purged.
func (s *Server) RunExternalGuestSweep(ctx context.Context, now time.Time) (int, error) {
	var due []ConnectExternalGuest
	dueQuery := s.db.WithContext(ctx).Where("state IN ?", []string{externalInvited, externalActive})
	if s.opts.ExternalChannelsApproved {
		dueQuery = dueQuery.Where("checked_at<=?", now.Add(-externalSweepEvery))
	} // without the operator's approval every live grant is due: it ends now
	if e := dueQuery.Order("checked_at,id").Limit(externalSweepBatch).Find(&due).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, g := range due {
		if ctx.Err() != nil {
			break
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		ended, e := s.finalizeExternalDenial(item, g.ID, now)
		if e == nil && !ended {
			e = s.db.WithContext(item).Model(&ConnectExternalGuest{}).Where("id=?", g.ID).Update("checked_at", now).Error
		}
		cancel()
		if e != nil {
			failures = append(failures, e)
		} else if ended {
			count++
		}
	}
	return count, errors.Join(failures...)
}

// --- The external request boundary ---------------------------------------------

type externalRequestKey struct{}

// externalRequest marks a request served by an externalRoute. The marker is
// set only there; with it, the shared communication transactions authorize the
// external grant instead of a member session (communicationTransactionLocked),
// and member authentication refuses (authenticate).
func externalRequest(r *http.Request) bool { return r.Context().Value(externalRequestKey{}) != nil }

// externalRoute registers an external guest surface. It must be named in
// externalRouteAllowList. While no company has the pilot on, it answers like a
// path that does not exist.
func (s *Server) externalRoute(pattern string, fn endpoint) {
	if !in(pattern, externalRouteAllowList...) || !strings.HasPrefix(pattern[strings.IndexByte(pattern, ' ')+1:], externalRoutePrefix) {
		panic("external route not on the allow-list: " + pattern)
	}
	fn = s.limitExternalGuest(pattern, fn)
	s.register(pattern, func(w http.ResponseWriter, r *http.Request) error {
		if !s.opts.ExternalChannelsApproved {
			return missing() // the operator's kill switch
		}
		var on int64
		if e := s.db.WithContext(r.Context()).Model(&ConnectTenantFeature{}).Where("feature=? AND enabled=?", featureExternalChannels, true).Limit(1).Count(&on).Error; e != nil {
			return e
		}
		if on == 0 {
			return missing()
		}
		return fn(w, r.WithContext(context.WithValue(r.Context(), externalRequestKey{}, true)))
	}, routeExternal)
}

// externalSnapshot: one read-only snapshot on PostgreSQL, so the authority and
// what it opens are read in the same state.
func externalSnapshot(db *gorm.DB) []*sql.TxOptions {
	if db.Dialector.Name() != "postgres" {
		return nil
	}
	return []*sql.TxOptions{{Isolation: sql.LevelRepeatableRead, ReadOnly: true}}
}

// externalTransaction is the guest form of communicationTransactionLocked: it
// authorizes the external cookie against a live grant and runs fn in that one
// room. A denial of a live grant is persisted, so it is final. fence, when
// given, takes the company lock before every other lock.
func (s *Server) externalTransaction(r *http.Request, readOnly bool, roomLock string, fence func(*gorm.DB, string) error, fn func(*gorm.DB, *conversationScope) error) error {
	hash, e := externalSessionHash(r)
	if e != nil {
		return e
	}
	var options []*sql.TxOptions
	if readOnly {
		options = externalSnapshot(s.db)
	}
	refused := ""
	var written *conversationScope
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var g ConnectExternalGuest
		if e := tx.Where("session_hash=?", hash).Limit(1).Find(&g).Error; e != nil {
			return e
		}
		if g.ID == "" {
			return externalSessionEnded()
		}
		if fence != nil {
			if e := fence(tx, g.CompanyID); e != nil {
				return e
			}
		}
		var c Conversation
		var e error
		if readOnly {
			e = tx.First(&c, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error
		} else {
			c, e = lockExternalGrant(tx, &g, roomLock)
		}
		if e != nil {
			return e
		}
		if g.State != externalActive || g.SessionHash == nil || *g.SessionHash != hash {
			return externalSessionEnded()
		}
		reason, e := s.externalDenial(tx, g, c, time.Now().UTC())
		if e != nil {
			return e
		}
		if reason != "" {
			refused = g.ID
			return externalSessionEnded()
		}
		scope := externalScope(g, c)
		written = scope
		return fn(tx, scope)
	}, options...)
	if refused != "" {
		if _, fe := s.finalizeExternalDenial(r.Context(), refused, time.Now().UTC()); fe != nil {
			return fe
		}
	}
	if e == nil && !readOnly && written != nil && written.appended {
		s.realtime.publish(written.CompanyID, written.Conversation.ID)
	}
	return e
}
