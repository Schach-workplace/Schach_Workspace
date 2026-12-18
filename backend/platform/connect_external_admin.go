package platform

import (
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T052.01/.04, host side: a company admin names one outside person for one
// channel, hands them the link, and can end the access at any time. Nothing is
// sent by the server: the admin delivers the link.

type externalGuestView struct {
	ID           string     `json:"id"`
	Name         string     `json:"name"`
	Organization string     `json:"organization"`
	State        string     `json:"state"`
	External     bool       `json:"external"`
	AcceptedAt   *time.Time `json:"acceptedAt,omitempty"`
	ExpiresAt    time.Time  `json:"expiresAt"`
	// For managers only.
	History         string     `json:"history,omitempty"`
	InviteExpiresAt *time.Time `json:"inviteExpiresAt,omitempty"`
	InvitedBy       string     `json:"invitedBy,omitempty"`
	EndReason       string     `json:"endReason,omitempty"`
	EndedAt         *time.Time `json:"endedAt,omitempty"`
}

func viewExternalGuest(g ConnectExternalGuest, manager bool, now time.Time) externalGuestView {
	v := externalGuestView{ID: g.ID, Name: guestDisplayName(g.DisplayName), Organization: g.Organization, State: g.State, External: true, AcceptedAt: g.AcceptedAt, ExpiresAt: g.ExpiresAt}
	if g.live() && (!now.Before(g.ExpiresAt) || g.State == externalInvited && !now.Before(g.InviteExpiresAt)) {
		v.State = externalEnded
		if manager {
			v.EndReason = "expired"
		}
	}
	if manager {
		v.History, v.InvitedBy, v.EndedAt = g.History, g.InvitedBy, g.EndedAt
		if g.State == externalInvited {
			v.InviteExpiresAt = &g.InviteExpiresAt
		}
		if g.EndReason != "" {
			v.EndReason = g.EndReason
		}
	}
	return v
}

// canManageExternalGuests: an active company admin who is a member of the
// channel. Room owners and moderators who are not company admins cannot.
func canManageExternalGuests(a *conversationScope) bool {
	return leadership(a.CompanyRole) && a.Joined
}

// externalRoom gates a member surface: room access first (the transaction),
// then the flag, so an outsider and a flag-off company both get not_found.
func (s *Server) externalRoom(tx *gorm.DB, a *conversationScope) error {
	if a.previewOnly() || !s.opts.ExternalChannelsApproved {
		return missing() // without the operator's approval the pilot is off
	}
	return requireFeature(tx, a.CompanyID, featureExternalChannels)
}

// listExternalGuests: GET .../external-guests. Every member of the room sees
// who from outside reads it; managers also see invitations' details and
// endings.
func (s *Server) listExternalGuests(w http.ResponseWriter, r *http.Request) error {
	out := []externalGuestView{}
	manage, shareable := false, false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if e := s.externalRoom(tx, a); e != nil {
			return e
		}
		manage = canManageExternalGuests(a)
		shareable = a.Conversation.Kind == "channel" && !a.Conversation.Archived
		var rows []ConnectExternalGuest
		if e := tx.Where("company_id=? AND conversation_id=?", a.CompanyID, a.Conversation.ID).Order("created_at DESC,id").Limit(100).Find(&rows).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		for _, g := range rows {
			v := viewExternalGuest(g, manage, now)
			if manage || v.State != externalEnded {
				out = append(out, v)
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"guests": out, "canManage": manage, "canInvite": manage && shareable, "maxDays": externalMaxDays, "defaultDays": externalDefaultDays})
}

// externalJoinBase is the public address the invitation link opens.
func (s *Server) externalJoinBase(r *http.Request) (string, error) {
	if base := strings.TrimRight(s.opts.PublicBaseURL, "/"); base != "" {
		return base, nil
	}
	if s.opts.Production || r.Host == "" {
		return "", &apiError{503, "external_links_unconfigured", "Invitation links need the server's public address (PUBLIC_BASE_URL).", nil}
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return scheme + "://" + r.Host, nil
}

// The token travels in the fragment, so it is never sent to a server as part
// of a page request, a referrer or an access log.
func externalJoinURL(base, token string) string { return base + "/#/external?invite=" + token }

// inviteExternalGuest: POST .../external-guests. The token is in this
// response only; it is never stored, logged or audited.
func (s *Server) inviteExternalGuest(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Name          string `json:"name"`
		Organization  string `json:"organization"`
		ExpiresInDays int    `json:"expiresInDays"`
		History       string `json:"history"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	base, baseError := s.externalJoinBase(r)
	var g ConnectExternalGuest
	token := ""
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := s.externalRoom(tx, a); e != nil {
			return e
		}
		if !canManageExternalGuests(a) {
			return denied()
		}
		c := a.Conversation
		if c.Kind != "channel" || c.Archived {
			return invalid("Only an open channel can be shared with someone outside the company.")
		}
		name, ok := cleanExternalLabel(input.Name, maxExternalName)
		if !ok {
			return invalid("Enter the person's name (up to 60 characters).")
		}
		organization, ok := cleanExternalLabel(input.Organization, maxExternalOrganization)
		if !ok {
			return invalid("Enter the person's organization (up to 80 characters).")
		}
		if input.ExpiresInDays == 0 {
			input.ExpiresInDays = externalDefaultDays
		}
		if input.ExpiresInDays < 1 || input.ExpiresInDays > externalMaxDays {
			return invalid("External access lasts 1 to 90 days.")
		}
		if input.History == "" {
			input.History = externalHistoryFromAcceptance
		}
		if !in(input.History, externalHistoryFromAcceptance, externalHistoryFull) {
			return invalid("Choose the history the guest may read: from_acceptance or full.")
		}
		if input.History == externalHistoryFull && c.HistoryVisibility == historyFromJoin {
			return invalid("New members of this channel do not see its earlier history, so a guest cannot either.")
		}
		if baseError != nil {
			return baseError
		}
		// Per admin and per channel, so neither one admin nor several on
		// one channel can mint links in bulk.
		if s.externalInviteActors.blocked(a.CompanyID+":"+a.UserID) || s.externalInviteRooms.blocked(a.CompanyID+":"+c.ID) {
			return tooManyAttempts()
		}
		s.externalInviteActors.take(a.CompanyID + ":" + a.UserID)
		s.externalInviteRooms.take(a.CompanyID + ":" + c.ID)
		var live int64
		if e := tx.Model(&ConnectExternalGuest{}).Where("company_id=? AND conversation_id=? AND state IN ?", a.CompanyID, c.ID, []string{externalInvited, externalActive}).Count(&live).Error; e != nil {
			return e
		}
		if live >= maxExternalGuestsPerChannel {
			return &apiError{409, "external_limit", "This channel already has the maximum number of external guests.", nil}
		}
		var hash string
		{
			var e error
			if token, hash, e = newExternalToken(externalInvitePrefix); e != nil {
				return e
			}
		}
		version, e := s.approvedExternalFeature(tx, a.CompanyID)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		g = ConnectExternalGuest{FeatureVersion: version, ID: newID(strings.TrimSuffix(externalGuestPrefix, "_")), CompanyID: a.CompanyID, ConversationID: c.ID, DisplayName: name, Organization: organization, State: externalInvited, History: input.History,
			TokenHash: hash, InvitedBy: a.UserID, InviteExpiresAt: now.AddDate(0, 0, min(externalInviteDays, input.ExpiresInDays)), ExpiresAt: now.AddDate(0, 0, input.ExpiresInDays), Version: 1, CreatedAt: now, CheckedAt: now}
		if allowed, _, e := externalGuestPolicy(tx, g); e != nil {
			return e
		} else if !allowed {
			return &apiError{403, "guests_not_allowed", "Your company's policy does not allow guests.", nil}
		}
		if e := tx.Create(&g).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "external_guest:"+g.ID, "connect_external_guest_invited", nil, map[string]any{"conversationId": c.ID, "name": name, "organization": organization, "history": g.History, "expiresAt": g.ExpiresAt}); e != nil {
			return e
		}
		return appendCommunicationEvent(tx, a, eventPolicyChanged, "", 0)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"guest": viewExternalGuest(g, true, time.Now().UTC()), "token": token, "url": externalJoinURL(base, token)})
}

// revokeExternalGuest: POST .../external-guests/{gid}/revoke ends one guest's
// access in this commit, whoever invited them and whatever state the channel
// is in. Other guests are untouched. Revoking twice succeeds.
func (s *Server) revokeExternalGuest(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var g ConnectExternalGuest
	var uploads []CommunicationMedia
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := s.externalRoom(tx, a); e != nil {
			return e
		}
		if !canManageExternalGuests(a) {
			return denied()
		}
		find := func() error {
			return lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, r.PathValue("gid")).Limit(1).Find(&g).Error
		}
		if e := find(); e != nil {
			return e
		}
		if g.ID == "" {
			return missing()
		}
		if !g.live() {
			return nil
		}
		var e error
		if uploads, e = endExternalGrant(tx, g, a.Conversation, "revoked", a.UserID, time.Now().UTC()); e != nil {
			return e
		}
		a.appended = true
		g = ConnectExternalGuest{}
		return find()
	})
	if e != nil {
		return e
	}
	s.discardExternalUploads(r.Context(), uploads)
	return respond(w, 200, map[string]any{"guest": viewExternalGuest(g, true, time.Now().UTC())})
}

func (s *Server) externalChannelRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/external-guests", s.listExternalGuests)
	s.route("POST /api/companies/{cid}/conversations/{id}/external-guests", s.inviteExternalGuest)
	s.route("POST /api/companies/{cid}/conversations/{id}/external-guests/{gid}/revoke", s.revokeExternalGuest)

	s.externalRoute("POST /api/external/invitation", s.previewExternalInvitation)
	s.externalRoute("POST /api/external/accept", s.acceptExternalInvitation)
	s.externalRoute("POST /api/external/decline", s.declineExternalInvitation)
	s.externalRoute("GET /api/external/session", s.externalSession)
	s.externalRoute("POST /api/external/leave", s.leaveExternalChannel)
	s.externalRoute("GET /api/external/messages", s.listExternalMessages)
	s.externalRoute("POST /api/external/messages", s.sendExternalMessage)
	// Files use the member media pipeline (reservation, verified bytes, scan,
	// quota, streamed download with the revocation fence); the guest's
	// grant replaces the member session in every check.
	s.externalRoute("POST /api/external/media", s.reserveMedia)
	s.externalRoute("POST /api/external/media/{mid}/upload", s.uploadMedia)
	s.externalRoute("POST /api/external/media/{mid}/finalize", s.finalizeMedia)
	s.externalRoute("GET /api/external/media/{mid}/download", s.downloadMedia)
	s.externalRoute("GET /api/external/media/{mid}/preview", s.previewCommunicationMedia)
	s.externalRoute("GET /api/external/stream", s.streamExternalChannel)
}
