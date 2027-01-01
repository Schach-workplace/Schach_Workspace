package platform

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"gorm.io/gorm"
	"net/http"
	"sort"
	"strings"
)

func (s *Server) createConversation(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Title          string   `json:"title"`
		Kind           string   `json:"kind"`
		Public         bool     `json:"public"`
		ParticipantIDs []string `json:"participantIds"`
		Forwarding     string   `json:"forwarding"`
		// T019: optional placement and channel details (additive).
		SpaceID       string `json:"spaceId"`
		CategoryID    string `json:"categoryId"`
		Topic         string `json:"topic"`
		Description   string `json:"description"`
		Icon          string `json:"icon"`
		PostingPolicy string `json:"postingPolicy"`
		// T020 (T002.01): public channel history; default full.
		HistoryVisibility string `json:"historyVisibility"`
		// T022: optional forum layout and tag set (channels only).
		Layout    *string   `json:"layout"`
		ForumTags *[]string `json:"forumTags"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if e := validateForumSettings(input.Kind, input.Layout, input.ForumTags); e != nil {
		return e
	}
	if input.HistoryVisibility == "" {
		input.HistoryVisibility = historyFull
	}
	if !in(input.HistoryVisibility, historyFull, historyFromJoin) || (input.HistoryVisibility == historyFromJoin && !(input.Public && input.Kind == "channel")) {
		return invalid("Only public channels can show history from the join point.")
	}
	if input.PostingPolicy == "" {
		input.PostingPolicy = postingOpen
	}
	if !in(input.PostingPolicy, postingOpen, postingAnnouncement) {
		return invalid("Choose open or announcement posting.")
	}
	if (input.SpaceID != "" || input.CategoryID != "" || input.PostingPolicy != postingOpen) && input.Kind != "channel" {
		return invalid("Only channels are placed in spaces or limited to announcements.")
	}
	if input.CategoryID != "" && input.SpaceID == "" {
		return invalid("Choose a space for the category.")
	}
	if input.Kind == "dm" && (input.Topic != "" || input.Description != "" || input.Icon != "") {
		return invalid("Direct messages have no channel details.")
	}
	if e := validateRoomDetails(&input.Topic, &input.Description, &input.Icon); e != nil {
		return e
	}
	if input.Kind == "dm" {
		input.Title = "Direct message"
	}
	if !in(input.Kind, "dm", "group", "channel") || !clean(input.Title, 120) || len(input.ParticipantIDs) > maxMeetingInvitees { // The people of a large meeting get a chat too.
		return invalid(fmt.Sprintf("Choose a conversation kind, title and up to %d participants.", maxMeetingInvitees))
	}
	if input.Forwarding == "" {
		input.Forwarding = "deny"
	}
	if !in(input.Forwarding, "deny", "selected") {
		return invalid("Choose deny or selected message sharing.")
	}
	if input.Public && input.Kind != "channel" {
		return invalid("Only channels may be public.")
	}
	id := ""
	e := s.withCommunicationTransaction(r, input.ParticipantIDs, func(tx *gorm.DB, a *conversationScope) error {
		if a.CompanyRole == "viewer" {
			return denied()
		}
		set := map[string]bool{a.UserID: true}
		for _, uid := range input.ParticipantIDs {
			set[uid] = true
		}
		ids := []string{}
		for uid := range set {
			ids = append(ids, uid)
		}
		sort.Strings(ids)
		pair := ""
		if input.Kind == "dm" {
			if len(ids) != 2 {
				return invalid("DMs require exactly two participants.")
			}
			if input.Public {
				return invalid("DMs are private.")
			}
			pair = strings.Join(ids, ":")
			if tx.Dialector.Name() == "postgres" {
				if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", a.CompanyID+":"+pair).Error; e != nil {
					return e
				}
			}
			var existing Conversation
			var blocked int64
			if e := tx.Model(&CommunicationBlock{}).Where("company_id=? AND user_id IN ? AND blocked_user_id IN ?", a.CompanyID, ids, ids).Count(&blocked).Error; e != nil {
				return e
			}
			if blocked > 0 {
				return denied()
			}
			if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND pair_key = ?", a.CompanyID, pair).First(&existing).Error; e == nil {
				if e := reopenDepartedDM(tx, a, existing); e != nil {
					return e
				}
				scope, e := conversationAccess(tx, a.UserID, a.CompanyID, existing.ID)
				if e != nil {
					return e
				}
				if scope.Blocked {
					return denied()
				}
				id = existing.ID
				return nil
			} else if e != gorm.ErrRecordNotFound {
				return e
			}
		}
		c := Conversation{ID: newID("con"), CompanyID: a.CompanyID, Title: strings.TrimSpace(input.Title), Kind: input.Kind, Public: input.Public, PairKey: pair, Forwarding: input.Forwarding, Version: 1, CreatedBy: a.UserID, CreatedAt: nowString(), Topic: input.Topic, Description: input.Description, Icon: input.Icon, PostingPolicy: input.PostingPolicy, HistoryVisibility: input.HistoryVisibility, Layout: layoutChat, ForumTags: stringList{}}
		if input.Layout != nil {
			c.Layout = *input.Layout
		}
		if input.ForumTags != nil {
			c.ForumTags = stringList(*input.ForumTags)
		}
		if input.SpaceID != "" {
			// T019.01: a channel is created in a space by its members and
			// managers only; an invisible space is reported as missing.
			v, e := loadSpaceAccess(tx, a, input.SpaceID, false)
			if e != nil {
				return e
			}
			if v.Space.Archived {
				return invalid("This space is archived.")
			}
			if !v.canCreateChannel() {
				return denied()
			}
			c.SpaceID = strPtr(v.Space.ID)
			if input.CategoryID != "" {
				if e := lockPlacementCategory(tx, a.CompanyID, v.Space.ID, input.CategoryID); e != nil {
					return e
				}
				c.CategoryID = strPtr(input.CategoryID)
			}
		}
		id = c.ID
		return insertConversation(tx, c, ids)
	})
	if e != nil {
		return e
	}
	return ok(w, id)
}

func insertConversation(tx *gorm.DB, c Conversation, ids []string) error {
	if e := tx.Create(&c).Error; e != nil {
		return e
	}
	for _, uid := range ids {
		role := "member"
		if uid == c.CreatedBy {
			role = "owner"
		}
		cm := ConversationMember{CompanyID: c.CompanyID, ConversationID: c.ID, UserID: uid, Role: role, Active: true, HistoryFromSequence: 1, Epoch: 1}
		if e := tx.Create(&cm).Error; e != nil {
			return e
		}
		if e := tx.Create(&ConversationInterval{ID: newID("join"), CompanyID: c.CompanyID, ConversationID: c.ID, UserID: uid, FromSequence: 1, JoinedAt: nowString()}).Error; e != nil {
			return e
		}
	}
	return nil
}

type conversationListCursor struct{ Company, User, CreatedAt, ID string }

func conversationListQuery(tx *gorm.DB, companyID, userID string) *gorm.DB {
	// T020: a public channel the user is banned from is not listed.
	return tx.Model(&Conversation{}).Where("company_id = ? AND ("+publicVisibleSQL("conversations", "?")+" OR EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.company_id = conversations.company_id AND cm.conversation_id = conversations.id AND cm.user_id = ? AND cm.active = ?))", companyID, true, userID, userID, true)
}

// Both callers have already authorized the conversation and selected its active
// DM peer. Project the name from the current company directory snapshot.
func (a *conversationScope) projectDMPeer(c *Conversation, peerID string) {
	c.PeerID = peerID
	if user := a.companyUsers[peerID]; a.activeCompanyUsers[peerID] && !user.Suspended {
		c.PeerName = user.Name
	}
}

// projectListRows projects DM peers and block state onto already-authorized
// list rows (the conversation list and the T019 favorite rooms). The caller
// has loaded the company directory.
func (a *conversationScope) projectListRows(s *Server, tx *gorm.DB, rows []Conversation) error {
	if e := s.labelExternalRooms(tx, a.CompanyID, rows); e != nil {
		return e
	}
	// Only project peers for DMs in this already-authorized company page.
	dmIDs := []string{}
	for _, row := range rows {
		if row.Kind == "dm" {
			dmIDs = append(dmIDs, row.ID)
		}
	}
	if len(dmIDs) == 0 {
		return nil
	}
	var peers []ConversationMember
	if e := tx.Where("company_id = ? AND conversation_id IN ? AND user_id <> ? AND active = ?", a.CompanyID, dmIDs, a.UserID, true).Find(&peers).Error; e != nil {
		return e
	}
	peerByConversation := map[string]string{}
	for _, peer := range peers {
		peerByConversation[peer.ConversationID] = peer.UserID
	}
	var blocks []CommunicationBlock
	if e := tx.Where("company_id=? AND (user_id=? OR blocked_user_id=?)", a.CompanyID, a.UserID, a.UserID).Find(&blocks).Error; e != nil {
		return e
	}
	blockedPeers := map[string]bool{}
	ownBlocks := map[string]bool{}
	for _, block := range blocks {
		if block.UserID == a.UserID {
			blockedPeers[block.BlockedUserID], ownBlocks[block.BlockedUserID] = true, true
		} else {
			blockedPeers[block.UserID] = true
		}
	}
	for i := range rows {
		if peerID := peerByConversation[rows[i].ID]; peerID != "" {
			a.projectDMPeer(&rows[i], peerID)
			rows[i].PostingBlocked = blockedPeers[peerID]
			rows[i].BlockedByYou = ownBlocks[peerID]
		}
	}
	return nil
}

func (s *Server) listConversations(w http.ResponseWriter, r *http.Request) error {
	rows := []Conversation{}
	cursor := ""
	hasMore := false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		q := conversationListQuery(tx, a.CompanyID, a.UserID)
		if raw := r.URL.Query().Get("cursor"); raw != "" {
			data, e := base64.RawURLEncoding.DecodeString(raw)
			var position conversationListCursor
			if e != nil || len(data) > 2048 || json.Unmarshal(data, &position) != nil {
				return invalid("Invalid conversation cursor.")
			}
			if position.Company != a.CompanyID || position.User != a.UserID {
				return &apiError{409, "refetch_required", "Fetch the current company conversation list again.", nil}
			}
			q = q.Where("(created_at>? OR (created_at=? AND id>?))", position.CreatedAt, position.CreatedAt, position.ID)
		}
		if e := q.Order("created_at,id").Limit(101).Find(&rows).Error; e != nil {
			return e
		}
		hasMore = len(rows) > 100
		if hasMore {
			rows = rows[:100]
		}
		if e := a.projectListRows(s, tx, rows); e != nil {
			return e
		}
		if len(rows) > 0 {
			last := rows[len(rows)-1]
			data, _ := json.Marshal(conversationListCursor{a.CompanyID, a.UserID, last.CreatedAt, last.ID})
			cursor = base64.RawURLEncoding.EncodeToString(data)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"conversations": rows, "cursor": cursor, "hasMore": hasMore})
}
func (s *Server) getConversation(w http.ResponseWriter, r *http.Request) error {
	var c Conversation
	members := []ConversationMember{}
	var permissions map[string]bool
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		c = a.Conversation
		permissions = roomPermissions(a)
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		labelled := []Conversation{c}
		if e := s.labelExternalRooms(tx, a.CompanyID, labelled); e != nil {
			return e
		}
		c = labelled[0]
		if e := tx.Where("company_id = ? AND conversation_id = ? AND active = ?", a.CompanyID, c.ID, true).Find(&members).Error; e != nil {
			return e
		}
		for i := range members {
			id := members[i].UserID
			if id != a.UserID {
				// T017.03: another member's read position is a receipt. It is
				// shown only through the gated receipts endpoint.
				members[i].ReadSequence = 0
			}
			if user := a.companyUsers[id]; a.activeCompanyUsers[id] && !user.Suspended {
				members[i].DisplayName = user.Name
			}
		}
		if c.Kind == "dm" {
			c.PostingBlocked = a.Blocked
			c.BlockedByYou = a.BlockedByViewer
			for _, member := range members {
				if member.UserID != a.UserID {
					a.projectDMPeer(&c, member.UserID)
				}
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"conversation": c, "members": members, "permissions": permissions})
}
func (s *Server) patchConversation(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		ExpectedVersion int64   `json:"expectedVersion"`
		Title           *string `json:"title"`
		Archived        *bool   `json:"archived"`
		Forwarding      *string `json:"forwarding"`
		// T019: channel details, placement and posting policy (additive).
		// An empty spaceId takes the room out of its space; an empty
		// categoryId leaves it uncategorized in its space.
		Topic         *string `json:"topic"`
		Description   *string `json:"description"`
		Icon          *string `json:"icon"`
		SpaceID       *string `json:"spaceId"`
		CategoryID    *string `json:"categoryId"`
		Position      *int64  `json:"position"`
		PostingPolicy *string `json:"postingPolicy"`
		// T020 (T002.01): public channel history, "full" or "from_join".
		HistoryVisibility *string `json:"historyVisibility"`
		// T022: forum layout and the tags a forum offers (channel details).
		Layout    *string   `json:"layout"`
		ForumTags *[]string `json:"forumTags"`
	}
	if e := decode(w, r, &in); e != nil {
		return e
	}
	if e := validateForumSettings("channel", in.Layout, in.ForumTags); e != nil {
		return e
	}
	if in.HistoryVisibility != nil && *in.HistoryVisibility != historyFull && *in.HistoryVisibility != historyFromJoin {
		return invalid("Choose full or from_join history.")
	}
	if e := validateRoomDetails(in.Topic, in.Description, in.Icon); e != nil {
		return e
	}
	if in.PostingPolicy != nil && *in.PostingPolicy != postingOpen && *in.PostingPolicy != postingAnnouncement {
		return invalid("Choose open or announcement posting.")
	}
	if in.Position != nil && !validPosition(*in.Position) {
		return invalidPosition()
	}
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		c := a.Conversation
		forum := in.Layout != nil || in.ForumTags != nil
		details := in.Topic != nil || in.Description != nil || in.Icon != nil || forum
		legacy := in.Title != nil || in.Archived != nil || in.Forwarding != nil
		placing := in.SpaceID != nil || in.CategoryID != nil || in.Position != nil
		if forum && c.Kind != "channel" {
			return invalid("Only channels can be forums.")
		}
		if !details && !placing && in.PostingPolicy == nil && in.HistoryVisibility == nil {
			legacy = true // an empty PATCH keeps its old meaning (manager version bump)
		}
		if in.HistoryVisibility != nil && *in.HistoryVisibility != c.HistoryVisibility {
			if e := changeHistoryVisibility(tx, a, *in.HistoryVisibility); e != nil {
				return e
			}
			c.HistoryVisibility = *in.HistoryVisibility
		}
		if c.Kind == "dm" && (details || placing || in.PostingPolicy != nil) {
			return invalid("Direct messages have no channel details or placement.")
		}
		if in.PostingPolicy != nil && c.Kind != "channel" {
			return invalid("Only channels can be limited to announcements.")
		}
		if (legacy && !a.canManage()) || (details && !canEditRoomDetails(a)) || (in.PostingPolicy != nil && !canSetPostingPolicy(a)) {
			return denied()
		}
		next := roomPlacement{SpaceID: c.SpaceID, CategoryID: c.CategoryID, Position: c.Position}
		if in.SpaceID != nil {
			if *in.SpaceID == "" {
				next.SpaceID, next.CategoryID = nil, nil
			} else if !sameRef(c.SpaceID, in.SpaceID) {
				next.SpaceID, next.CategoryID = strPtr(*in.SpaceID), nil
			}
		}
		if in.CategoryID != nil {
			next.CategoryID = nil
			if *in.CategoryID != "" {
				next.CategoryID = strPtr(*in.CategoryID)
			}
		}
		if in.Position != nil {
			next.Position = *in.Position
		}
		if e := resolvePlacement(tx, a, roomPlacement{SpaceID: c.SpaceID, CategoryID: c.CategoryID, Position: c.Position}, next); e != nil {
			return e
		}
		if in.ExpectedVersion != a.Version {
			return conflict()
		}
		before := roomPlacement{SpaceID: c.SpaceID, CategoryID: c.CategoryID, Position: c.Position}
		if !(sameRef(before.SpaceID, next.SpaceID) && sameRef(before.CategoryID, next.CategoryID) && before.Position == next.Position) {
			if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_placed", placementAudit(before), placementAudit(next)); e != nil {
				return e
			}
		}
		if in.PostingPolicy != nil && *in.PostingPolicy != c.PostingPolicy {
			if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_posting_policy", c.PostingPolicy, *in.PostingPolicy); e != nil {
				return e
			}
			// Calls in an announcement channel are for owners and moderators:
			// readers' grants end in this commit (RemoveParticipant queued).
			if *in.PostingPolicy == postingAnnouncement {
				if e := revokeReaderCallGrantsLocked(tx, a.CompanyID, c.ID); e != nil {
					return e
				}
			}
		}
		c.SpaceID, c.CategoryID, c.Position = next.SpaceID, next.CategoryID, next.Position
		if in.Topic != nil {
			c.Topic = *in.Topic
		}
		if in.Description != nil {
			c.Description = *in.Description
		}
		if in.Icon != nil {
			c.Icon = *in.Icon
		}
		if in.PostingPolicy != nil {
			c.PostingPolicy = *in.PostingPolicy
		}
		if forum {
			before := map[string]any{"layout": c.Layout, "forumTags": []string(c.ForumTags)}
			if in.Layout != nil {
				c.Layout = *in.Layout
			}
			if in.ForumTags != nil {
				c.ForumTags = stringList(*in.ForumTags)
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_forum", before, map[string]any{"layout": c.Layout, "forumTags": []string(c.ForumTags)}); e != nil {
				return e
			}
		}
		if in.Title != nil {
			if !clean(*in.Title, 120) {
				return invalid("A title up to 120 characters is required.")
			}
			c.Title = strings.TrimSpace(*in.Title)
		}
		if in.Archived != nil {
			// An archived room accepts no posts or calls: its grants end in
			// this commit rather than at the next sweep (T018.03).
			if *in.Archived && !c.Archived {
				if e := revokeRoomCallGrantsLocked(tx, a.CompanyID, c.ID, ""); e != nil {
					return e
				}
			}
			c.Archived = *in.Archived
		}
		if in.Forwarding != nil {
			if a.Role != "owner" {
				return denied()
			}
			if *in.Forwarding != "deny" && *in.Forwarding != "selected" {
				return invalid("Choose deny or selected message sharing.")
			}
			c.Forwarding = *in.Forwarding
		}
		c.Version++
		if e := tx.Save(&c).Error; e != nil {
			return e
		}
		return appendCommunicationEvent(tx, a, "policy_changed", "", 0)
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("id"))
}
func (s *Server) changeConversationMember(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		UserID          string `json:"userId"`
		Role            string `json:"role"`
		Active          bool   `json:"active"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Role, "owner", "moderator", "member", "viewer") {
		return invalid("Choose a conversation role.")
	}
	extras := []string{}
	if input.Active {
		extras = append(extras, input.UserID)
	}
	e := s.withCommunicationTransaction(r, extras, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canManage() {
			return denied()
		}
		if input.ExpectedVersion != a.Version {
			return conflict()
		}
		c := a.Conversation
		if c.Kind == "dm" {
			return invalid("DM participants are fixed.")
		}
		if e := requireOpenRoomTeam(tx, c); e != nil {
			return e
		}
		var old ConversationMember
		e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, c.ID, input.UserID).First(&old).Error
		if e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		if old.Role == "owner" || input.Role == "owner" {
			if a.Role != "owner" {
				return denied()
			}
			if old.Role == "owner" && (!input.Active || input.Role != "owner") {
				return invalid("Transfer ownership before removing the owner.")
			}
		}
		if input.Role == "owner" && !input.Active {
			return invalid("The conversation owner must be active.")
		}
		if input.Role == "owner" && input.UserID != a.UserID {
			if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND role = ?", a.CompanyID, c.ID, "owner").Update("role", "member").Error; e != nil {
				return e
			}
		}
		action := "connect_room_member_role"
		switch {
		case old.Active && !input.Active:
			// Removal (T020: an unfollow for a public channel, never a ban):
			// interval closed, read position kept, grants end in this commit.
			action = "connect_room_member_removed"
			if _, e := deactivateRoomMember(tx, c, input.UserID); e != nil {
				return e
			}
			if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, c.ID, input.UserID).Update("role", input.Role).Error; e != nil {
				return e
			}
		case input.Active && !old.Active:
			// Adding or re-adding: the history floor follows T002.01
			// (joinHistoryFloor). A banned person is not re-added.
			action = "connect_room_member_added"
			if c.Public {
				banned, e := roomBanned(tx, a.CompanyID, c.ID, input.UserID)
				if e != nil {
					return e
				}
				if banned {
					return invalid("Lift the ban before adding this person.")
				}
			}
			if _, e := activateRoomMember(tx, c, input.UserID, input.Role); e != nil {
				return e
			}
		case old.Active:
			// Demotion to a role that cannot post ends call grants (T018.03).
			if input.Role == "viewer" {
				if e := revokeRoomCallGrantsLocked(tx, a.CompanyID, c.ID, input.UserID); e != nil {
					return e
				}
			}
			if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, c.ID, input.UserID).Update("role", input.Role).Error; e != nil {
				return e
			}
		default:
			if _, e := deactivateRoomMember(tx, c, input.UserID); e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, action, map[string]any{"userId": input.UserID, "member": old.Active, "role": old.Role}, map[string]any{"userId": input.UserID, "member": input.Active, "role": input.Role}); e != nil {
			return e
		}
		return finishMembershipChange(tx, a, c)
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("id"))
}
func (s *Server) communicationRoutes() {
	s.route("POST /api/companies/{cid}/conversations/{id}/exports", s.exportSelectedCommunication)
	s.route("GET /api/companies/{cid}/communication/briefing", s.publishedWorkBriefing)
	s.route("GET /api/companies/{cid}/communication/readiness", s.communicationReadiness)
	s.route("GET /api/platform/worker-dead-letters", s.listWorkerDeadLetters)
	s.route("GET /api/companies/{cid}/connect/v2/stream", s.streamRealtime)
	s.route("POST /api/companies/{cid}/connect/v2/sync/batch", s.replayBatch)
	s.route("GET /api/platform/realtime-gateway", s.realtimeGatewayAdmin)
	s.route("PUT /api/platform/realtime-gateway", s.realtimeGatewayAdmin)
	s.route("GET /api/companies/{cid}/conversations/{id}/work-actions", s.listCommunicationActions)
	s.messageRoutes()
	s.dailyCommunicationRoutes()
	s.receiptRoutes()
	s.messageFormatRoutes()
	s.presenceRoutes()
	s.communicationControlRoutes()
	s.threadRoutes()
	s.mediaRoutes()
	// T048: files tab, file links, boards and notes, board exports.
	s.channelFileRoutes()
	s.boardRoutes()
	s.boardExportRoutes()
	s.deviceRoutes()
	s.mfaRoutes()
	s.callRoutes()
	s.callSessionRoutes()
	s.callRecordingRoutes()
	s.callCaptionRoutes()
	s.meetingMinutesRoutes()
	s.structuredRoutes()
	s.intakeRoutes()
	s.communicationFinanceRoutes()
	s.route("POST /api/companies/{cid}/conversations/{id}/work-actions", s.createCommunicationBundle)
	s.route("GET /api/companies/{cid}/conversations/{id}/work-links/{task}/sources", s.conversationTaskSources)
	s.route("POST /api/companies/{cid}/conversations/{id}/task-conversions/preview", s.previewTaskConversion)
	s.route("POST /api/companies/{cid}/conversations/{id}/task-conversions", s.convertMessageToTask)
	s.route("GET /api/companies/{cid}/conversations/{id}/work-links", s.conversationWorkLinks)
	s.route("POST /api/companies/{cid}/conversations", s.createConversation)
	s.route("GET /api/companies/{cid}/conversations", s.listConversations)
	s.route("GET /api/companies/{cid}/conversations/{id}", s.getConversation)
	s.route("PATCH /api/companies/{cid}/conversations/{id}", s.patchConversation)
	s.route("POST /api/companies/{cid}/conversations/{id}/members", s.changeConversationMember)
	s.spaceRoutes()
	s.membershipRoutes()
	s.scheduledMessageRoutes()
	s.forwardRoutes()
	s.meetingRoutes()
	s.policyRoutes()
}

func (s *Server) messageRoutes() {
	s.route("GET /api/companies/{cid}/communication/stream", s.streamCommunication)
	s.route("GET /api/companies/{cid}/conversations/{id}/stream", s.streamCommunication)
	s.route("POST /api/companies/{cid}/conversations/{id}/messages", s.sendMessage)
	s.route("GET /api/companies/{cid}/conversations/{id}/messages", s.listMessages)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/messages/{mid}", s.editMessage)
	s.route("GET /api/companies/{cid}/conversations/{id}/sync", s.syncCommunication)
}

// reopenDepartedDM: a departure archives the DM and ends the departed
// person's membership in it. When both people are active company members
// again, opening the DM rejoins them from the current point only; history
// from before the departure stays closed to the returning person.
func reopenDepartedDM(tx *gorm.DB, a *conversationScope, c Conversation) error {
	if !c.Archived {
		return nil
	}
	var inactive []ConversationMember
	if e := tx.Where("company_id = ? AND conversation_id = ? AND active = ?", a.CompanyID, c.ID, false).Order("user_id").Find(&inactive).Error; e != nil {
		return e
	}
	if len(inactive) == 0 {
		return nil
	}
	for _, m := range inactive {
		m.Active = true
		m.HistoryFromSequence = c.NextSequence + 1
		m.ReadSequence = c.NextSequence
		m.Epoch++
		if e := tx.Save(&m).Error; e != nil {
			return e
		}
		if e := tx.Create(&ConversationInterval{ID: newID("join"), CompanyID: a.CompanyID, ConversationID: c.ID, UserID: m.UserID, FromSequence: m.HistoryFromSequence, JoinedAt: nowString()}).Error; e != nil {
			return e
		}
	}
	if e := tx.Model(&Conversation{}).Where("id = ? AND company_id = ?", c.ID, a.CompanyID).Updates(map[string]any{"archived": false, "version": c.Version + 1}).Error; e != nil {
		return e
	}
	c.Archived = false
	c.Version++
	return appendCommunicationEvent(tx, &conversationScope{CompanyID: a.CompanyID, UserID: a.UserID, Conversation: c}, "membership_changed", "", 0)
}
