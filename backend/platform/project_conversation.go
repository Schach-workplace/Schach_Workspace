package platform

import (
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
)

// M11-T34: the one main chat of a project, and the project of a meeting.
//
// The chat is a private group. Its members are the owner and the team of the
// project, and all of them can see the project. The project decides who is in
// the chat: nobody is added or invited in the chat itself, and a person who
// leaves the team leaves the chat in the same commit. The chat has no owner
// role, so it never blocks the departure of a person; the project owner is its
// moderator.

// ProjectConversation links a project to its chat (migration 126).
type ProjectConversation struct {
	CompanyID      string `gorm:"primaryKey;size:80;uniqueIndex:project_conversations_room,priority:1"`
	ProjectID      string `gorm:"primaryKey;size:80"`
	ConversationID string `gorm:"size:80;not null;uniqueIndex:project_conversations_room,priority:2"`
	CreatedAt      string `gorm:"not null"`
}

// projectTeam is the owner and the chosen team of a project.
func projectTeam(p Project) []string {
	team := append([]string{p.OwnerID}, p.MemberIDs...)
	slices.Sort(team)
	return slices.Compact(team)
}

func projectRoomRole(p Project, uid string) string {
	if uid == p.OwnerID {
		return "moderator"
	}
	return "member"
}

// projectRoomTitle cuts a project name to the length of a chat title.
func projectRoomTitle(name string) string {
	name = strings.TrimSpace(name)
	for len(name) > 120 {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	return strings.TrimSpace(name)
}

// projectRoom reads the chat of a project. Without a chat the ID is empty.
func projectRoom(tx *gorm.DB, cid, project, lock string) (Conversation, error) {
	var link ProjectConversation
	var c Conversation
	if e := tx.Where("company_id = ? AND project_id = ?", cid, project).Limit(1).Find(&link).Error; e != nil || link.ConversationID == "" {
		return c, e
	}
	e := lockCommunicationRow(tx, lock).Where("company_id = ? AND id = ?", cid, link.ConversationID).First(&c).Error
	return c, e
}

// requireOpenRoomTeam refuses a change of members in the chat of a project.
func requireOpenRoomTeam(tx *gorm.DB, c Conversation) error {
	var n int64
	if e := tx.Model(&ProjectConversation{}).Where("company_id = ? AND conversation_id = ?", c.CompanyID, c.ID).Count(&n).Error; e != nil {
		return e
	}
	if n > 0 {
		return invalid("The project team is in this chat. Change the team of the project instead.")
	}
	return nil
}

// projectChatLink is the chat of p for the caller: nil when the caller cannot
// open it. The ID is empty until the chat exists and the caller is in it.
func projectChatLink(db *gorm.DB, a *access, p Project) (map[string]any, error) {
	if !in(a.User.ID, projectTeam(p)...) {
		return nil, nil
	}
	c, e := projectRoom(db, a.Company.ID, p.ID, "")
	if e != nil {
		return nil, e
	}
	if c.ID == "" {
		if a.Member.Role == "viewer" {
			return nil, nil
		}
		return map[string]any{"conversationId": ""}, nil
	}
	var joined int64
	if e := db.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ? AND active = ?", a.Company.ID, c.ID, a.User.ID, true).Count(&joined).Error; e != nil {
		return nil, e
	}
	if joined == 0 {
		return map[string]any{"conversationId": ""}, nil
	}
	return map[string]any{"conversationId": c.ID}, nil
}

// openProjectConversation returns the chat of a project for a person of its
// team. The first call makes the chat; the company lock keeps it the only one.
// A person who left the chat comes back in, with the usual new history start.
func (s *Server) openProjectConversation(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	id, joined := "", false
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		p, e := scopedProject(tx, a, r.PathValue("projectId"))
		if e != nil {
			return e
		}
		team := projectTeam(p)
		if !in(a.User.ID, team...) {
			return denied()
		}
		c, e := projectRoom(tx, a.Company.ID, p.ID, "UPDATE")
		if e != nil {
			return e
		}
		if c.ID != "" {
			id = c.ID
			if joined, e = activateRoomMember(tx, c, a.User.ID, projectRoomRole(p, a.User.ID)); e != nil || !joined {
				return e
			}
			return finishMembershipChange(tx, &conversationScope{CompanyID: a.Company.ID, UserID: a.User.ID, Conversation: c}, c)
		}
		if a.Member.Role == "viewer" {
			return denied()
		}
		now := nowString()
		c = Conversation{ID: newID("con"), CompanyID: a.Company.ID, Title: projectRoomTitle(p.Name), Kind: "group", Forwarding: "deny", Version: 1, CreatedBy: a.User.ID, CreatedAt: now, PostingPolicy: postingOpen, HistoryVisibility: historyFull, Layout: layoutChat, ForumTags: stringList{}}
		if e := tx.Create(&c).Error; e != nil {
			return e
		}
		if e := tx.Create(&ProjectConversation{CompanyID: a.Company.ID, ProjectID: p.ID, ConversationID: c.ID, CreatedAt: now}).Error; e != nil {
			return e
		}
		for _, uid := range team {
			if !a.activeUser(uid) {
				continue
			}
			if _, e := activateRoomMember(tx, c, uid, projectRoomRole(p, uid)); e != nil {
				return e
			}
		}
		id = c.ID
		return connectAudit(tx, a.Company.ID, a.User.ID, "room:"+c.ID, "connect_project_room_created", nil, map[string]any{"projectId": p.ID})
	})
	if e != nil {
		return e
	}
	if joined {
		s.realtime.publish(a.Company.ID, id)
	}
	return respond(w, 200, map[string]any{"ok": true, "conversationId": id})
}

// syncProjectRoom brings the chat of a project in line with a changed project:
// new people of the team come in, everybody outside the team goes out. A person
// of the team who left the chat stays out until they open it again. The caller
// holds the company lock.
func syncProjectRoom(tx *gorm.DB, a *access, before, after Project) error {
	previous, team := projectTeam(before), projectTeam(after)
	oldTitle, title := projectRoomTitle(before.Name), projectRoomTitle(after.Name)
	if slices.Equal(previous, team) && before.OwnerID == after.OwnerID && oldTitle == title {
		return nil
	}
	c, e := projectRoom(tx, a.Company.ID, after.ID, "UPDATE")
	if e != nil || c.ID == "" {
		return e
	}
	changed := false
	// A title that somebody gave the chat by hand stays.
	if oldTitle != title && c.Title == oldTitle {
		if e := tx.Model(&Conversation{}).Where("company_id = ? AND id = ?", c.CompanyID, c.ID).Update("title", title).Error; e != nil {
			return e
		}
		c.Title, changed = title, true
	}
	var inside []string
	if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND active = ?", c.CompanyID, c.ID, true).Order("user_id").Pluck("user_id", &inside).Error; e != nil {
		return e
	}
	for _, uid := range inside {
		if in(uid, team...) {
			continue
		}
		if _, e := deactivateRoomMember(tx, c, uid); e != nil {
			return e
		}
		changed = true
	}
	for _, uid := range team {
		if !in(uid, inside...) && (in(uid, previous...) || !a.activeUser(uid)) {
			continue
		}
		updated, e := activateRoomMember(tx, c, uid, projectRoomRole(after, uid))
		if e != nil {
			return e
		}
		changed = changed || updated
	}
	if !changed {
		return nil
	}
	return finishMembershipChange(tx, &conversationScope{CompanyID: c.CompanyID, UserID: a.User.ID, Conversation: c}, c)
}

// readableProjectNames names those of the given projects that the caller may
// see. A project that is not in the answer is hidden, foreign or unknown.
func readableProjectNames(tx *gorm.DB, a *conversationScope, ids []string) (map[string]string, error) {
	names, asked := map[string]string{}, map[string]bool{"": true}
	var reader *access
	for _, id := range ids {
		if asked[id] {
			continue
		}
		asked[id] = true
		if reader == nil {
			var e error
			if reader, e = communicationWorkAccess(tx, a); e != nil {
				return nil, e
			}
		}
		p, visible, e := readableProject(tx, reader, id)
		if e != nil {
			return nil, e
		}
		if visible {
			names[id] = p.Name
		}
	}
	return names, nil
}

// requireMeetingProject: a meeting names only a project its organizer can see.
// A hidden, a foreign and an unknown project give the same answer.
func requireMeetingProject(tx *gorm.DB, a *conversationScope, id string) error {
	if id == "" {
		return nil
	}
	names, e := readableProjectNames(tx, a, []string{id})
	if e != nil {
		return e
	}
	if _, visible := names[id]; !visible {
		return invalid("Choose a project that you can open.")
	}
	return nil
}
