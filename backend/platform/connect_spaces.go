package platform

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Connect 2.0 T019: spaces, categories, channel metadata, posting policy,
// favorites and collapsed navigation.
//
// A space groups channels of one project, department or selected team; a
// category orders channels inside a space. Neither grants room access: room
// visibility stays with conversations.public and conversation_members
// (T002.01), so every read of a room still goes through conversationAccess.
// Space membership only decides who sees the space itself, who may create
// channels in it (members) and who may manage it (managers and company
// leadership). Rooms without a space keep working: clients group them in the
// default "Channels" group.

const (
	postingOpen         = "open"
	postingAnnouncement = "announcement"

	spaceRoleManager = "manager"
	spaceRoleMember  = "member"

	maxSpaceSeedMembers = 1000
	maxSpaceCategories  = 100
	maxNavCollapsed     = 300
	maxNavFavorites     = 500
)

type ConnectSpace struct {
	ID           string  `json:"id" gorm:"primaryKey;size:80"`
	CompanyID    string  `json:"-" gorm:"size:80;index"`
	Name         string  `json:"name"`
	Kind         string  `json:"kind" gorm:"size:20"`
	ProjectID    *string `json:"projectId,omitempty" gorm:"size:80"`
	DepartmentID *string `json:"departmentId,omitempty" gorm:"size:80"`
	Icon         string  `json:"icon" gorm:"size:32"`
	Description  string  `json:"description"`
	Position     int64   `json:"position"`
	Version      int64   `json:"version"`
	Archived     bool    `json:"archived"`
	CreatedBy    string  `json:"createdBy" gorm:"size:80"`
	CreatedAt    string  `json:"createdAt"`
}

type ConnectSpaceMember struct {
	CompanyID   string `json:"-" gorm:"primaryKey;size:80"`
	SpaceID     string `json:"spaceId" gorm:"primaryKey;size:80"`
	UserID      string `json:"userId" gorm:"primaryKey;size:80;index"`
	Role        string `json:"role" gorm:"size:20"`
	CreatedAt   string `json:"createdAt"`
	DisplayName string `json:"displayName,omitempty" gorm:"-"`
}

type ConnectCategory struct {
	ID        string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID string `json:"-" gorm:"size:80;index"`
	SpaceID   string `json:"spaceId" gorm:"size:80;index"`
	Name      string `json:"name"`
	Position  int64  `json:"position"`
	Version   int64  `json:"version"`
	CreatedBy string `json:"createdBy" gorm:"size:80"`
	CreatedAt string `json:"createdAt"`
}

type ConnectRoomPreference struct {
	CompanyID        string `gorm:"primaryKey;size:80;index:connect_room_preferences_conversation,priority:1"`
	UserID           string `gorm:"primaryKey;size:80"`
	ConversationID   string `gorm:"primaryKey;size:80;index:connect_room_preferences_conversation,priority:2"`
	Favorite         bool
	FavoritePosition int64
	UpdatedAt        string
}

type ConnectNavSection struct {
	CompanyID  string `gorm:"primaryKey;size:80"`
	UserID     string `gorm:"primaryKey;size:80"`
	SectionKey string `gorm:"primaryKey;size:100"`
	Collapsed  bool
	UpdatedAt  string
}

// spaceView is a space as one actor sees it, with the rights the clients
// reflect (they never decide them).
type spaceView struct {
	ConnectSpace
	Role             string `json:"role"`
	CanManage        bool   `json:"canManage"`
	CanCreateChannel bool   `json:"canCreateChannel"`
}

// spaceAccess is the actor's standing in one space.
type spaceAccess struct {
	Space       ConnectSpace
	Role        string // manager, member or "" (not a member)
	Leadership  bool
	CompanyRole string
	RoomVisible bool // the space holds at least one room the actor can see
}

func (v spaceAccess) canManage() bool {
	return v.CompanyRole != "viewer" && (v.Leadership || v.Role == spaceRoleManager)
}

func (v spaceAccess) canCreateChannel() bool {
	return !v.Space.Archived && v.CompanyRole != "viewer" && (v.canManage() || v.Role == spaceRoleMember)
}

func (v spaceAccess) visible() bool {
	if v.Space.Archived {
		return v.canManage()
	}
	return v.Leadership || v.Role != "" || v.RoomVisible
}

func (v spaceAccess) view() spaceView {
	return spaceView{ConnectSpace: v.Space, Role: v.Role, CanManage: v.canManage(), CanCreateChannel: v.canCreateChannel()}
}

// visibleRoomSQL is the room visibility rule of conversationAccess and
// conversationListQuery (public, or an active member) for a conversations row
// aliased c. Arguments: visibleRoomArgs(userID). T020: a public channel the
// user is banned from is not visible.
var visibleRoomSQL = `(` + publicVisibleSQL("c", "?") + ` OR EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.company_id = c.company_id AND cm.conversation_id = c.id AND cm.user_id = ? AND cm.active = ?))`

func visibleRoomArgs(userID string) []any { return []any{true, userID, userID, true} }

// loadSpaceAccess reads one space for the actor. A space the actor may not
// see is reported as missing, exactly like an unknown or foreign ID.
func loadSpaceAccess(tx *gorm.DB, a *conversationScope, spaceID string, lock bool) (spaceAccess, error) {
	v := spaceAccess{Leadership: leadership(a.CompanyRole), CompanyRole: a.CompanyRole}
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	if spaceID == "" {
		return v, missing()
	}
	if e := q.Where("company_id = ? AND id = ?", a.CompanyID, spaceID).First(&v.Space).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return v, missing()
		}
		return v, e
	}
	var m ConnectSpaceMember
	if e := tx.Where("company_id = ? AND space_id = ? AND user_id = ?", a.CompanyID, spaceID, a.UserID).Limit(1).Find(&m).Error; e != nil {
		return v, e
	}
	v.Role = m.Role
	if !v.Leadership && v.Role == "" {
		var n int64
		args := append([]any{a.CompanyID, spaceID}, visibleRoomArgs(a.UserID)...)
		if e := tx.Table("conversations AS c").Where("c.company_id = ? AND c.space_id = ? AND "+visibleRoomSQL, args...).Count(&n).Error; e != nil {
			return v, e
		}
		v.RoomVisible = n > 0
	}
	if !v.visible() {
		return v, missing()
	}
	return v, nil
}

var sectionKeyPattern = regexp.MustCompile(`^(favorites|channels|groups|direct|(space|category):[A-Za-z0-9_-]{1,80})$`)

// validLine reports whether s is at most max characters of one line with no
// control characters. Empty is allowed when optional.
func validLine(s string, max int, optional bool) bool {
	if !utf8.ValidString(s) || utf8.RuneCountInString(s) > max {
		return false
	}
	if strings.TrimSpace(s) == "" {
		return optional && s == ""
	}
	for _, r := range s {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

// validText allows newlines and tabs but no other control characters.
func validText(s string, max int) bool {
	if !utf8.ValidString(s) || utf8.RuneCountInString(s) > max {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return false
		}
	}
	return true
}

// validIcon accepts an emoji or a short token: at most 32 bytes, 12 code
// points, no spaces or control characters. Empty clears it.
func validIcon(s string) bool {
	if s == "" {
		return true
	}
	if len(s) > 32 || !utf8.ValidString(s) || utf8.RuneCountInString(s) > 12 {
		return false
	}
	for _, r := range s {
		if unicode.IsSpace(r) || (unicode.IsControl(r) && r != 0x200d) {
			return false
		}
	}
	return true
}

// Positions are bounded to a 32-bit range (also a CHECK in migration 73), so
// every client can hold them exactly.
const (
	minPosition = -1 << 31
	maxPosition = 1<<31 - 1
)

func validPosition(p int64) bool { return p >= minPosition && p <= maxPosition }

func invalidPosition() error {
	return invalid("A position is a whole number between -2147483648 and 2147483647.")
}

// nextPosition is one after the current maximum, refused at the bound.
func nextPosition(max int64) (int64, error) {
	if max >= maxPosition {
		return 0, invalid("The order is full. Move some items to lower positions first.")
	}
	return max + 1, nil
}

// connectAudit records one Connect administration change through the
// company activity log (audit), with before and after values as JSON. The
// rows carry a "connect:<subject>" key in task_id so the workspace activity
// feed (which every company viewer and leader reads) never lists them: a
// detail can name private room IDs or spaces the reader cannot see.
func connectAudit(tx *gorm.DB, cid, actor, subject, action string, before, after any) error {
	detail, e := json.Marshal(map[string]any{"subject": subject, "before": before, "after": after})
	if e != nil {
		return e
	}
	return audit(tx, cid, "connect:"+subject, actor, action, string(detail))
}

func placementAudit(p roomPlacement) map[string]any {
	out := map[string]any{"spaceId": nil, "categoryId": nil, "position": p.Position}
	if p.SpaceID != nil {
		out["spaceId"] = *p.SpaceID
	}
	if p.CategoryID != nil {
		out["categoryId"] = *p.CategoryID
	}
	return out
}

func spaceAudit(sp ConnectSpace) map[string]any {
	return map[string]any{"name": sp.Name, "icon": sp.Icon, "description": sp.Description, "position": sp.Position, "archived": sp.Archived}
}

// lockPlacementCategory share-locks a category a room is being placed in, so
// a concurrent delete either waits for the placement (and then moves the
// room to uncategorized) or wins first (and the placement is refused).
func lockPlacementCategory(tx *gorm.DB, cid, spaceID, id string) error {
	var c ConnectCategory
	if e := lockCommunicationRow(tx, "SHARE").Where("company_id = ? AND space_id = ? AND id = ?", cid, spaceID, id).Limit(1).Find(&c).Error; e != nil {
		return e
	}
	if c.ID == "" {
		return invalid("Choose a category of this space.")
	}
	return nil
}

// constraintConflict maps a unique or foreign-key violation from a lost race
// (two creates for one project, a delete against a concurrent move) to 409
// instead of a server error.
func constraintConflict(e error) error {
	if e == nil {
		return nil
	}
	if errors.Is(e, gorm.ErrDuplicatedKey) || errors.Is(e, gorm.ErrForeignKeyViolated) {
		return &apiError{409, "conflict", "This changed at the same time. Reload and try again.", nil}
	}
	text := e.Error()
	for _, marker := range []string{"SQLSTATE 23505", "SQLSTATE 23503", "UNIQUE constraint failed", "FOREIGN KEY constraint failed"} {
		if strings.Contains(text, marker) {
			return &apiError{409, "conflict", "This changed at the same time. Reload and try again.", nil}
		}
	}
	return e
}

// spaceExistsOnRace: two concurrent creates (or unarchives) for one project
// or department pass the count check; the partial unique index refuses the
// second, which is the same 409 the count check gives.
func spaceExistsOnRace(e error) error {
	if e == nil {
		return nil
	}
	if text := e.Error(); errors.Is(e, gorm.ErrDuplicatedKey) || strings.Contains(text, "SQLSTATE 23505") || strings.Contains(text, "UNIQUE constraint failed") {
		return &apiError{409, "space_exists", "This project or department already has a space.", nil}
	}
	return constraintConflict(e)
}

// revokeCompanySpaceRoles deletes every space role of a departing person
// (T019 review, item 2) and audits each manager role it ends. It runs inside
// the departure transaction (revokeCompanyConversations).
func revokeCompanySpaceRoles(tx *gorm.DB, cid, uid string) error {
	var rows []ConnectSpaceMember
	if e := tx.Where("company_id = ? AND user_id = ?", cid, uid).Order("space_id").Find(&rows).Error; e != nil {
		return e
	}
	for _, m := range rows {
		if m.Role != spaceRoleManager {
			continue
		}
		if e := connectAudit(tx, cid, "system:company_departure", "space:"+m.SpaceID, "connect_space_manager_revoked", map[string]any{"userId": uid, "role": m.Role}, map[string]any{"userId": uid, "role": "", "reason": "company_departure"}); e != nil {
			return e
		}
	}
	return tx.Where("company_id = ? AND user_id = ?", cid, uid).Delete(&ConnectSpaceMember{}).Error
}

func strPtr(s string) *string { return &s }

func sameRef(a, b *string) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// actorMembership reads the actor's company membership (role and department).
func actorMembership(tx *gorm.DB, a *conversationScope) (Membership, error) {
	var m Membership
	e := tx.Where("company_id = ? AND user_id = ? AND active = ?", a.CompanyID, a.UserID, true).First(&m).Error
	if e == gorm.ErrRecordNotFound {
		return m, missing()
	}
	return m, e
}

func (s *Server) spaceRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/nav", s.connectNav)
	s.route("PUT /api/companies/{cid}/connect/v2/nav/sections", s.setNavSection)
	s.route("POST /api/companies/{cid}/connect/v2/spaces", s.createSpace)
	s.route("GET /api/companies/{cid}/connect/v2/spaces/{sid}", s.getSpace)
	s.route("PATCH /api/companies/{cid}/connect/v2/spaces/{sid}", s.patchSpace)
	s.route("GET /api/companies/{cid}/connect/v2/spaces/{sid}/members", s.listSpaceMembers)
	s.route("POST /api/companies/{cid}/connect/v2/spaces/{sid}/members", s.changeSpaceMember)
	s.route("POST /api/companies/{cid}/connect/v2/spaces/{sid}/categories", s.createCategory)
	s.route("PATCH /api/companies/{cid}/connect/v2/spaces/{sid}/categories/{cat}", s.patchCategory)
	s.route("DELETE /api/companies/{cid}/connect/v2/spaces/{sid}/categories/{cat}", s.deleteCategory)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/preferences", s.patchRoomPreferences)
	s.route("POST /api/companies/{cid}/projects/{projectId}/conversation", s.openProjectConversation)
}

// canCreateSpace: leadership creates any space; a head creates the own
// department's space, project spaces in that department and team spaces; a
// manager creates spaces for projects it owns or belongs to, and team spaces.
func canCreateSpace(m Membership, kind string, project *Project, department string) bool {
	if leadership(m.Role) {
		return true
	}
	switch m.Role {
	case "head":
		switch kind {
		case "department":
			return m.DepartmentID != "" && department == m.DepartmentID
		case "project":
			return project.OwnerID == m.UserID || (m.DepartmentID != "" && project.DepartmentID == m.DepartmentID)
		case "team":
			return true
		}
	case "manager":
		switch kind {
		case "project":
			return project.OwnerID == m.UserID || in(m.UserID, project.MemberIDs...)
		case "team":
			return true
		}
	}
	return false
}

func canCreateAnySpace(role string) bool { return leadership(role) || in(role, "head", "manager") }

func (s *Server) connectNav(w http.ResponseWriter, r *http.Request) error {
	out := map[string]any{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		lead := leadership(a.CompanyRole)
		var memberships []ConnectSpaceMember
		if e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, a.UserID).Find(&memberships).Error; e != nil {
			return e
		}
		roles := map[string]string{}
		for _, m := range memberships {
			roles[m.SpaceID] = m.Role
		}
		var spaces []ConnectSpace
		q := tx.Where("company_id = ?", a.CompanyID)
		if !lead {
			args := append([]any{a.CompanyID, a.UserID, a.CompanyID}, visibleRoomArgs(a.UserID)...)
			q = q.Where("(id IN (SELECT space_id FROM connect_space_members WHERE company_id = ? AND user_id = ?) OR id IN (SELECT c.space_id FROM conversations c WHERE c.company_id = ? AND c.space_id IS NOT NULL AND "+visibleRoomSQL+"))", args...)
		}
		if e := q.Order("position, name, id").Find(&spaces).Error; e != nil {
			return e
		}
		views := []spaceView{}
		full, partial := []string{}, []string{}
		for _, sp := range spaces {
			v := spaceAccess{Space: sp, Role: roles[sp.ID], Leadership: lead, CompanyRole: a.CompanyRole, RoomVisible: true}
			if !v.visible() {
				continue
			}
			views = append(views, v.view())
			if lead || v.Role != "" {
				full = append(full, sp.ID)
			} else {
				partial = append(partial, sp.ID)
			}
		}
		categories := []ConnectCategory{}
		if len(full) > 0 {
			var rows []ConnectCategory
			if e := tx.Where("company_id = ? AND space_id IN ?", a.CompanyID, full).Find(&rows).Error; e != nil {
				return e
			}
			categories = append(categories, rows...)
		}
		if len(partial) > 0 {
			// Seen only through a room: only categories that hold a visible room.
			var rows []ConnectCategory
			args := append([]any{a.CompanyID, partial, a.CompanyID}, visibleRoomArgs(a.UserID)...)
			if e := tx.Where("company_id = ? AND space_id IN ? AND id IN (SELECT c.category_id FROM conversations c WHERE c.company_id = ? AND c.category_id IS NOT NULL AND "+visibleRoomSQL+")", args...).Find(&rows).Error; e != nil {
				return e
			}
			categories = append(categories, rows...)
		}
		sort.Slice(categories, func(i, j int) bool {
			x, y := categories[i], categories[j]
			if x.SpaceID != y.SpaceID {
				return x.SpaceID < y.SpaceID
			}
			if x.Position != y.Position {
				return x.Position < y.Position
			}
			if x.Name != y.Name {
				return x.Name < y.Name
			}
			return x.ID < y.ID
		})
		// Favorites only for rooms the actor can see now: removal from a
		// private room hides it here without deleting the preference.
		favorites := []string{}
		args := append([]any{a.CompanyID, a.UserID, true}, visibleRoomArgs(a.UserID)...)
		if e := tx.Table("connect_room_preferences AS p").Select("p.conversation_id").
			Joins("JOIN conversations c ON c.company_id = p.company_id AND c.id = p.conversation_id").
			Where("p.company_id = ? AND p.user_id = ? AND p.favorite = ? AND "+visibleRoomSQL, args...).
			Order("p.favorite_position, p.conversation_id").Limit(maxNavFavorites).Pluck("p.conversation_id", &favorites).Error; e != nil {
			return e
		}
		// The favorite rooms themselves (same projection as the conversation
		// list), so a favorite past the first list page is still shown.
		favoriteRooms := []Conversation{}
		if len(favorites) > 0 {
			if e := a.loadCompanyDirectory(tx); e != nil {
				return e
			}
			if e := conversationListQuery(tx, a.CompanyID, a.UserID).Where("id IN ?", favorites).Order("created_at,id").Find(&favoriteRooms).Error; e != nil {
				return e
			}
			if e := a.projectListRows(s, tx, favoriteRooms); e != nil {
				return e
			}
		}
		collapsed := []string{}
		if e := tx.Model(&ConnectNavSection{}).Where("company_id = ? AND user_id = ? AND collapsed = ?", a.CompanyID, a.UserID, true).Order("section_key").Limit(maxNavCollapsed).Pluck("section_key", &collapsed).Error; e != nil {
			return e
		}
		out["spaces"], out["categories"], out["favorites"], out["collapsed"] = views, categories, favorites, collapsed
		out["favoriteRooms"] = favoriteRooms
		out["canCreateSpace"] = canCreateAnySpace(a.CompanyRole)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) setNavSection(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Key       string `json:"key"`
		Collapsed bool   `json:"collapsed"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !sectionKeyPattern.MatchString(input.Key) {
		return invalid("Choose a navigation section.")
	}
	// The key is the actor's own UI state: it is stored as given and never
	// checked against (or used to reveal) spaces or categories.
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !input.Collapsed {
			return tx.Where("company_id = ? AND user_id = ? AND section_key = ?", a.CompanyID, a.UserID, input.Key).Delete(&ConnectNavSection{}).Error
		}
		var n int64
		if e := tx.Model(&ConnectNavSection{}).Where("company_id = ? AND user_id = ? AND section_key <> ?", a.CompanyID, a.UserID, input.Key).Count(&n).Error; e != nil {
			return e
		}
		if n >= maxNavCollapsed {
			return invalid("Too many collapsed sections. Expand some first.")
		}
		row := ConnectNavSection{CompanyID: a.CompanyID, UserID: a.UserID, SectionKey: input.Key, Collapsed: true, UpdatedAt: nowString()}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "company_id"}, {Name: "user_id"}, {Name: "section_key"}}, DoUpdates: clause.AssignmentColumns([]string{"collapsed", "updated_at"})}).Create(&row).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "key": input.Key, "collapsed": input.Collapsed})
}

func (s *Server) createSpace(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Name         string   `json:"name"`
		Kind         string   `json:"kind"`
		ProjectID    string   `json:"projectId"`
		DepartmentID string   `json:"departmentId"`
		Icon         string   `json:"icon"`
		Description  string   `json:"description"`
		MemberIDs    []string `json:"memberIds"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Name = strings.TrimSpace(input.Name)
	if !validLine(input.Name, 80, false) || !in(input.Kind, "project", "department", "team") || !validIcon(input.Icon) || !validText(input.Description, 500) || len(input.MemberIDs) > 200 {
		return invalid("Choose a space name up to 80 characters, a kind (project, department or team), a short icon and up to 200 members.")
	}
	if (input.Kind == "project") != (input.ProjectID != "") || (input.Kind == "department") != (input.DepartmentID != "") {
		return invalid("A project space names one project; a department space names one department; a team space names neither.")
	}
	var view spaceView
	e := s.withCommunicationTransaction(r, input.MemberIDs, func(tx *gorm.DB, a *conversationScope) error {
		m, e := actorMembership(tx, a)
		if e != nil {
			return e
		}
		if !canCreateAnySpace(m.Role) {
			return denied()
		}
		var project Project
		seed := map[string]string{a.UserID: spaceRoleManager}
		sp := ConnectSpace{ID: newID("spc"), CompanyID: a.CompanyID, Name: input.Name, Kind: input.Kind, Icon: input.Icon, Description: input.Description, Version: 1, CreatedBy: a.UserID, CreatedAt: nowString()}
		var activeSeed []string
		switch input.Kind {
		case "project":
			if e := tx.Where("company_id = ? AND id = ?", a.CompanyID, input.ProjectID).First(&project).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return invalid("Choose a project of this company.")
				}
				return e
			}
			sp.ProjectID = strPtr(project.ID)
			activeSeed = append([]string{project.OwnerID}, project.MemberIDs...)
		case "department":
			var d Department
			if e := tx.Where("company_id = ? AND id = ?", a.CompanyID, input.DepartmentID).First(&d).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return invalid("Choose a department of this company.")
				}
				return e
			}
			sp.DepartmentID = strPtr(d.ID)
			if e := tx.Model(&Membership{}).Where("company_id = ? AND department_id = ? AND active = ?", a.CompanyID, d.ID, true).Order("user_id").Limit(maxSpaceSeedMembers).Pluck("user_id", &activeSeed).Error; e != nil {
				return e
			}
		}
		if !canCreateSpace(m, input.Kind, &project, input.DepartmentID) {
			return denied()
		}
		if sp.ProjectID != nil || sp.DepartmentID != nil {
			var n int64
			q := tx.Model(&ConnectSpace{}).Where("company_id = ? AND archived = ?", a.CompanyID, false)
			if sp.ProjectID != nil {
				q = q.Where("project_id = ?", *sp.ProjectID)
			} else {
				q = q.Where("department_id = ?", *sp.DepartmentID)
			}
			if e := q.Count(&n).Error; e != nil {
				return e
			}
			if n > 0 {
				return &apiError{409, "space_exists", "This project or department already has a space.", nil}
			}
		}
		var position struct{ P int64 }
		if e := tx.Model(&ConnectSpace{}).Select("COALESCE(MAX(position), 0) AS p").Where("company_id = ?", a.CompanyID).Scan(&position).Error; e != nil {
			return e
		}
		if sp.Position, e = nextPosition(position.P); e != nil {
			return e
		}
		if e := tx.Create(&sp).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "space:"+sp.ID, "connect_space_created", nil, map[string]any{"name": sp.Name, "kind": sp.Kind, "projectId": sp.ProjectID, "departmentId": sp.DepartmentID, "icon": sp.Icon, "position": sp.Position}); e != nil {
			return e
		}
		// Seeded project or department people join only while they are
		// active, unsuspended company members; named members were already
		// checked (and share-locked) by the transaction.
		if len(activeSeed) > 0 {
			var eligible []string
			if e := tx.Table("memberships AS m").Joins("JOIN users u ON u.id = m.user_id").Where("m.company_id = ? AND m.active = ? AND u.suspended = ? AND m.user_id IN ?", a.CompanyID, true, false, activeSeed).Pluck("m.user_id", &eligible).Error; e != nil {
				return e
			}
			for _, id := range eligible {
				if seed[id] == "" {
					seed[id] = spaceRoleMember
				}
			}
		}
		for _, id := range input.MemberIDs {
			if seed[id] == "" {
				seed[id] = spaceRoleMember
			}
		}
		ids := make([]string, 0, len(seed))
		for id := range seed {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		rows := make([]ConnectSpaceMember, 0, len(ids))
		for _, id := range ids {
			rows = append(rows, ConnectSpaceMember{CompanyID: a.CompanyID, SpaceID: sp.ID, UserID: id, Role: seed[id], CreatedAt: sp.CreatedAt})
		}
		if e := tx.CreateInBatches(&rows, 200).Error; e != nil {
			return e
		}
		view = spaceAccess{Space: sp, Role: spaceRoleManager, Leadership: leadership(m.Role), CompanyRole: m.Role}.view()
		return nil
	})
	if e != nil {
		return spaceExistsOnRace(e)
	}
	return respond(w, 200, map[string]any{"ok": true, "id": view.ID, "space": view})
}

func (s *Server) getSpace(w http.ResponseWriter, r *http.Request) error {
	var view spaceView
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), false)
		if e != nil {
			return e
		}
		if !v.Leadership && v.Role == "" {
			return denied()
		}
		view = v.view()
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"space": view})
}

func (s *Server) patchSpace(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64   `json:"expectedVersion"`
		Name            *string `json:"name"`
		Icon            *string `json:"icon"`
		Description     *string `json:"description"`
		Position        *int64  `json:"position"`
		Archived        *bool   `json:"archived"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view spaceView
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), true)
		if e != nil {
			return e
		}
		// Space order is company-wide: leadership only.
		if !v.canManage() || (input.Position != nil && !v.Leadership) {
			return denied()
		}
		if input.ExpectedVersion != v.Space.Version {
			return conflict()
		}
		sp := v.Space
		if input.Name != nil {
			name := strings.TrimSpace(*input.Name)
			if !validLine(name, 80, false) {
				return invalid("A space name up to 80 characters is required.")
			}
			sp.Name = name
		}
		if input.Icon != nil {
			if !validIcon(*input.Icon) {
				return invalid("Choose an emoji or a short icon.")
			}
			sp.Icon = *input.Icon
		}
		if input.Description != nil {
			if !validText(*input.Description, 500) {
				return invalid("A space description is at most 500 characters.")
			}
			sp.Description = *input.Description
		}
		if input.Position != nil {
			if !validPosition(*input.Position) {
				return invalidPosition()
			}
			sp.Position = *input.Position
		}
		if input.Archived != nil && *input.Archived != sp.Archived {
			if !*input.Archived && (sp.ProjectID != nil || sp.DepartmentID != nil) {
				var n int64
				q := tx.Model(&ConnectSpace{}).Where("company_id = ? AND archived = ? AND id <> ?", a.CompanyID, false, sp.ID)
				if sp.ProjectID != nil {
					q = q.Where("project_id = ?", *sp.ProjectID)
				} else {
					q = q.Where("department_id = ?", *sp.DepartmentID)
				}
				if e := q.Count(&n).Error; e != nil {
					return e
				}
				if n > 0 {
					return &apiError{409, "space_exists", "This project or department already has a space.", nil}
				}
			}
			sp.Archived = *input.Archived
		}
		sp.Version++
		if e := tx.Save(&sp).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "space:"+sp.ID, "connect_space_updated", spaceAudit(v.Space), spaceAudit(sp)); e != nil {
			return e
		}
		v.Space = sp
		view = v.view()
		return nil
	})
	if e != nil {
		return spaceExistsOnRace(e)
	}
	return respond(w, 200, map[string]any{"ok": true, "space": view})
}

func (s *Server) listSpaceMembers(w http.ResponseWriter, r *http.Request) error {
	members := []ConnectSpaceMember{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), false)
		if e != nil {
			return e
		}
		if !v.Leadership && v.Role == "" {
			return denied()
		}
		if e := tx.Where("company_id = ? AND space_id = ?", a.CompanyID, v.Space.ID).Order("user_id").Limit(maxSpaceSeedMembers + 200).Find(&members).Error; e != nil {
			return e
		}
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		// Departed or suspended people stay listed (managers may remove them)
		// but without a display name, like room members.
		for i := range members {
			id := members[i].UserID
			if user := a.companyUsers[id]; a.activeCompanyUsers[id] && !user.Suspended {
				members[i].DisplayName = user.Name
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"members": members})
}

func (s *Server) changeSpaceMember(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		UserID string `json:"userId"`
		Role   string `json:"role"`
		Active bool   `json:"active"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Role, spaceRoleManager, spaceRoleMember) || input.UserID == "" {
		return invalid("Choose a person and a space role (manager or member).")
	}
	extras := []string{}
	if input.Active {
		extras = append(extras, input.UserID)
	}
	e := s.withCommunicationTransaction(r, extras, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), true)
		if e != nil {
			return e
		}
		if !v.canManage() {
			return denied()
		}
		var old ConnectSpaceMember
		if e := tx.Where("company_id = ? AND space_id = ? AND user_id = ?", a.CompanyID, v.Space.ID, input.UserID).Limit(1).Find(&old).Error; e != nil {
			return e
		}
		if old.Role == spaceRoleManager && (!input.Active || input.Role != spaceRoleManager) {
			// Only managers who are still active company members count.
			var managers int64
			if e := tx.Model(&ConnectSpaceMember{}).Where("company_id = ? AND space_id = ? AND role = ? AND user_id <> ? AND EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = connect_space_members.company_id AND m.user_id = connect_space_members.user_id AND m.active = ?)", a.CompanyID, v.Space.ID, spaceRoleManager, input.UserID, true).Count(&managers).Error; e != nil {
				return e
			}
			if managers == 0 {
				return invalid("Add another space manager first.")
			}
		}
		nextRole := ""
		if input.Active {
			nextRole = input.Role
		}
		if (old.Role == spaceRoleManager) != (nextRole == spaceRoleManager) {
			action := "connect_space_manager_granted"
			if old.Role == spaceRoleManager {
				action = "connect_space_manager_revoked"
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "space:"+v.Space.ID, action, map[string]any{"userId": input.UserID, "role": old.Role}, map[string]any{"userId": input.UserID, "role": nextRole}); e != nil {
				return e
			}
		}
		if !input.Active {
			return tx.Where("company_id = ? AND space_id = ? AND user_id = ?", a.CompanyID, v.Space.ID, input.UserID).Delete(&ConnectSpaceMember{}).Error
		}
		if input.Role == spaceRoleManager {
			var target Membership
			if e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, input.UserID).First(&target).Error; e != nil {
				return e
			}
			if target.Role == "viewer" {
				return invalid("A company viewer cannot manage a space.")
			}
		}
		row := ConnectSpaceMember{CompanyID: a.CompanyID, SpaceID: v.Space.ID, UserID: input.UserID, Role: input.Role, CreatedAt: nowString()}
		if old.UserID != "" {
			row.CreatedAt = old.CreatedAt
		}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "company_id"}, {Name: "space_id"}, {Name: "user_id"}}, DoUpdates: clause.AssignmentColumns([]string{"role"})}).Create(&row).Error
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("sid"))
}

func (s *Server) createCategory(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Name     string `json:"name"`
		Position *int64 `json:"position"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Name = strings.TrimSpace(input.Name)
	if !validLine(input.Name, 80, false) {
		return invalid("A category name up to 80 characters is required.")
	}
	if input.Position != nil && !validPosition(*input.Position) {
		return invalidPosition()
	}
	var category ConnectCategory
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), true)
		if e != nil {
			return e
		}
		if !v.canManage() {
			return denied()
		}
		if v.Space.Archived {
			return invalid("Unarchive the space first.")
		}
		var stats struct {
			N int64
			P int64
		}
		if e := tx.Model(&ConnectCategory{}).Select("COUNT(*) AS n, COALESCE(MAX(position), 0) AS p").Where("company_id = ? AND space_id = ?", a.CompanyID, v.Space.ID).Scan(&stats).Error; e != nil {
			return e
		}
		if stats.N >= maxSpaceCategories {
			return invalid("A space holds at most 100 categories.")
		}
		category = ConnectCategory{ID: newID("cat"), CompanyID: a.CompanyID, SpaceID: v.Space.ID, Name: input.Name, Version: 1, CreatedBy: a.UserID, CreatedAt: nowString()}
		if input.Position != nil {
			category.Position = *input.Position
		} else if category.Position, e = nextPosition(stats.P); e != nil {
			return e
		}
		if e := tx.Create(&category).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "space:"+v.Space.ID, "connect_category_created", nil, map[string]any{"categoryId": category.ID, "name": category.Name, "position": category.Position})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "id": category.ID, "category": category})
}

func loadCategory(tx *gorm.DB, a *conversationScope, spaceID, id string) (ConnectCategory, error) {
	var c ConnectCategory
	e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND space_id = ? AND id = ?", a.CompanyID, spaceID, id).First(&c).Error
	if e == gorm.ErrRecordNotFound {
		return c, missing()
	}
	return c, e
}

func (s *Server) patchCategory(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64   `json:"expectedVersion"`
		Name            *string `json:"name"`
		Position        *int64  `json:"position"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var category ConnectCategory
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), true)
		if e != nil {
			return e
		}
		if !v.canManage() {
			// A visible category of a space the actor cannot manage.
			return denied()
		}
		category, e = loadCategory(tx, a, v.Space.ID, r.PathValue("cat"))
		if e != nil {
			return e
		}
		if input.ExpectedVersion != category.Version {
			return conflict()
		}
		before := map[string]any{"categoryId": category.ID, "name": category.Name, "position": category.Position}
		if input.Name != nil {
			name := strings.TrimSpace(*input.Name)
			if !validLine(name, 80, false) {
				return invalid("A category name up to 80 characters is required.")
			}
			category.Name = name
		}
		if input.Position != nil {
			if !validPosition(*input.Position) {
				return invalidPosition()
			}
			category.Position = *input.Position
		}
		category.Version++
		if e := tx.Save(&category).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "space:"+v.Space.ID, "connect_category_updated", before, map[string]any{"categoryId": category.ID, "name": category.Name, "position": category.Position})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "category": category})
}

// deleteCategory moves the category's channels to the space's uncategorized
// group (each room's version moves and policy_changed is emitted, so clients
// and replay cursors pick up the new placement), then deletes the category.
func (s *Server) deleteCategory(w http.ResponseWriter, r *http.Request) error {
	expected, err := strconv.ParseInt(r.URL.Query().Get("expectedVersion"), 10, 64)
	if err != nil {
		return invalid("expectedVersion is required.")
	}
	moved, published := []string{}, []string{}
	cid := r.PathValue("cid")
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		v, e := loadSpaceAccess(tx, a, r.PathValue("sid"), true)
		if e != nil {
			return e
		}
		if !v.canManage() {
			return denied()
		}
		catID := r.PathValue("cat")
		// Lock order (conversation, then dependent record): the rooms first,
		// then the category, as a placement does (room lock, then a share
		// lock on the category). A placement that committed first is moved
		// here; one that commits later finds no category (422); a placement
		// that holds the category share lock makes the delete fail with a
		// foreign-key conflict (409), never a deadlock.
		var rooms []Conversation
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND space_id = ? AND category_id = ?", a.CompanyID, v.Space.ID, catID).Order("id").Find(&rooms).Error; e != nil {
			return e
		}
		category, e := loadCategory(tx, a, v.Space.ID, catID)
		if e != nil {
			return e
		}
		if expected != category.Version {
			return conflict()
		}
		all := []string{}
		for _, c := range rooms {
			if e := tx.Model(&Conversation{}).Where("company_id = ? AND id = ?", a.CompanyID, c.ID).Updates(map[string]any{"category_id": nil, "version": c.Version + 1}).Error; e != nil {
				return e
			}
			if e := appendCommunicationEvent(tx, &conversationScope{CompanyID: a.CompanyID, UserID: a.UserID, Conversation: c}, eventPolicyChanged, "", 0); e != nil {
				return e
			}
			all = append(all, c.ID)
		}
		if e := tx.Delete(&category).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "space:"+v.Space.ID, "connect_category_deleted", map[string]any{"categoryId": category.ID, "name": category.Name, "position": category.Position, "rooms": all}, nil); e != nil {
			return e
		}
		published = all
		// The answer names only rooms the actor can see: a private room in
		// the category moves too, but its ID is not disclosed (review item 1).
		if len(all) > 0 {
			args := append([]any{a.CompanyID, all}, visibleRoomArgs(a.UserID)...)
			if e := tx.Table("conversations AS c").Where("c.company_id = ? AND c.id IN ? AND "+visibleRoomSQL, args...).Order("c.id").Pluck("c.id", &moved).Error; e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return constraintConflict(e)
	}
	for _, id := range published {
		s.realtime.publish(cid, id)
	}
	if moved == nil {
		moved = []string{}
	}
	return respond(w, 200, map[string]any{"ok": true, "moved": moved})
}

// patchRoomPreferences stores the actor's own favorite for a room the actor
// can currently read (T019.04). It never changes what the actor may see.
func (s *Server) patchRoomPreferences(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Favorite *bool `json:"favorite"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Favorite == nil {
		return invalid("Nothing to change.")
	}
	var pref ConnectRoomPreference
	e := s.communicationTransactionLocked(r, nil, false, "SHARE", func(tx *gorm.DB, a *conversationScope) error {
		if e := tx.Where("company_id = ? AND user_id = ? AND conversation_id = ?", a.CompanyID, a.UserID, a.Conversation.ID).Limit(1).Find(&pref).Error; e != nil {
			return e
		}
		if pref.ConversationID != "" && pref.Favorite == *input.Favorite {
			return nil
		}
		pref = ConnectRoomPreference{CompanyID: a.CompanyID, UserID: a.UserID, ConversationID: a.Conversation.ID, Favorite: *input.Favorite, UpdatedAt: nowString()}
		if pref.Favorite {
			var count, position int64
			var stats struct {
				N int64
				P int64
			}
			if e := tx.Model(&ConnectRoomPreference{}).Select("COUNT(*) AS n, COALESCE(MAX(favorite_position), 0) AS p").Where("company_id = ? AND user_id = ? AND favorite = ?", a.CompanyID, a.UserID, true).Scan(&stats).Error; e != nil {
				return e
			}
			count, position = stats.N, stats.P
			if count >= maxNavFavorites {
				return invalid("You have too many favorites. Remove some first.")
			}
			pref.FavoritePosition = position + 1
		}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "company_id"}, {Name: "user_id"}, {Name: "conversation_id"}}, DoUpdates: clause.AssignmentColumns([]string{"favorite", "favorite_position", "updated_at"})}).Create(&pref).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "favorite": pref.Favorite, "favoritePosition": pref.FavoritePosition})
}

// roomPermissions are the rights a client reflects for one room. The server
// enforces each of them again on the request.
func roomPermissions(a *conversationScope) map[string]bool {
	return map[string]bool{
		"post":             a.canPost(),
		"react":            a.can(roomReact),
		"removeOwn":        a.can(roomRemoveOwn),
		"call":             a.can(roomCall),
		"manage":           a.canManage(),
		"editDetails":      canEditRoomDetails(a),
		"setPostingPolicy": canSetPostingPolicy(a),
		// T020 (additive): membership actions.
		"join":                 joinableRoom(a.Conversation) && !a.Joined && !a.Conversation.Archived,
		"leave":                a.Joined && a.Conversation.Kind != "dm",
		"invite":               canInvite(a),
		"ban":                  canBan(a),
		"joined":               a.Joined,
		"setHistoryVisibility": canSetHistoryVisibility(a, historyFromJoin) || canSetHistoryVisibility(a, historyFull),
		// Per direction (T002.01): to from_join by the owner or leadership,
		// back to full by company leadership only.
		"setHistoryFromJoin": canSetHistoryVisibility(a, historyFromJoin),
		"setHistoryFull":     canSetHistoryVisibility(a, historyFull),
	}
}

// canEditRoomDetails: topic, description and icon. Room owners and
// moderators, and company leadership for channels it can already reach
// (never a private room it is not in: conversationAccess hides those).
func canEditRoomDetails(a *conversationScope) bool {
	if a.Conversation.Kind == "dm" || a.CompanyRole == "viewer" {
		return false
	}
	return a.canManage() || (a.Conversation.Kind == "channel" && leadership(a.CompanyRole))
}

// canSetPostingPolicy: the room owner or company leadership, channels only.
func canSetPostingPolicy(a *conversationScope) bool {
	if a.Conversation.Kind != "channel" || a.CompanyRole == "viewer" {
		return false
	}
	return a.Role == "owner" || leadership(a.CompanyRole)
}

// roomPlacement is a requested move of a room (T019.01/.02).
type roomPlacement struct {
	SpaceID    *string
	CategoryID *string
	Position   int64
}

// resolvePlacement validates and authorizes a change of space, category or
// position. Moving out of a space needs the right to manage it; moving into
// a space needs its management, or room management plus space membership;
// reordering company channels (no space) is leadership only.
func resolvePlacement(tx *gorm.DB, a *conversationScope, current, next roomPlacement) error {
	spaceChanged := !sameRef(current.SpaceID, next.SpaceID)
	changed := spaceChanged || !sameRef(current.CategoryID, next.CategoryID) || current.Position != next.Position
	if !changed {
		return nil
	}
	if a.Conversation.Kind != "channel" {
		return invalid("Only channels are placed in spaces and categories.")
	}
	if next.CategoryID != nil && next.SpaceID == nil {
		return invalid("Choose a space for the category.")
	}
	lead := leadership(a.CompanyRole)
	var target spaceAccess
	if next.SpaceID != nil {
		v, e := loadSpaceAccess(tx, a, *next.SpaceID, false)
		if e != nil {
			return e
		}
		if v.Space.Archived {
			return invalid("This space is archived.")
		}
		target = v
		if next.CategoryID != nil {
			if e := lockPlacementCategory(tx, a.CompanyID, v.Space.ID, *next.CategoryID); e != nil {
				return e
			}
		}
	}
	// Source side.
	if current.SpaceID != nil {
		source, e := loadSpaceAccess(tx, a, *current.SpaceID, false)
		var notFound *apiError
		if e != nil && !(errors.As(e, &notFound) && notFound.Status == 404) {
			return e
		}
		if e != nil || !source.canManage() {
			// A room in a space the actor cannot manage stays where it is,
			// unless the actor manages the room and only takes it out.
			if !(spaceChanged && next.SpaceID == nil && a.Role == "owner") {
				return denied()
			}
		}
	} else if spaceChanged {
		if !a.canManage() && !lead {
			return denied()
		}
	} else if !lead {
		// Reordering company channels.
		return denied()
	}
	// Target side.
	if next.SpaceID != nil && spaceChanged {
		if !target.canManage() && !(a.canManage() && target.canCreateChannel()) {
			return denied()
		}
	}
	return nil
}

// validateRoomDetails checks the T019.02 channel detail fields.
func validateRoomDetails(topic, description, icon *string) error {
	if topic != nil && !validLine(*topic, 250, true) {
		return invalid("A topic is one line of at most 250 characters.")
	}
	if description != nil && !validText(*description, 1000) {
		return invalid("A description is at most 1000 characters.")
	}
	if icon != nil && !validIcon(*icon) {
		return invalid("Choose an emoji or a short icon.")
	}
	return nil
}
