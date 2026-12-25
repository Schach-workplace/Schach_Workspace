package platform

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// CompanyInvitation lets company leadership invite someone by email. Nobody
// joins until the invited person accepts; existing accounts accept after
// signing in, new people create their account from the emailed link. Only the
// SHA-256 of the link token is stored.
type CompanyInvitation struct {
	ID            string     `json:"id" gorm:"primaryKey;size:80"`
	CompanyID     string     `json:"-" gorm:"not null;index"`
	Email         string     `json:"email" gorm:"not null;index"`
	EmployeeID    string     `json:"employeeId,omitempty" gorm:"size:64;not null;default:'';uniqueIndex:invitation_employee_id,where:employee_id <> '' AND status = 'pending'"`
	EmployeeName  string     `json:"employeeName,omitempty" gorm:"size:120;not null;default:''"`
	Role          string     `json:"role" gorm:"not null"`
	DepartmentID  string     `json:"departmentId" gorm:"not null;default:''"`
	Title         string     `json:"title" gorm:"not null;default:''"`
	CapacityHours float64    `json:"capacityHours" gorm:"not null;default:0"`
	InvitedBy     string     `json:"invitedBy" gorm:"not null"`
	TokenHash     string     `json:"-" gorm:"not null;uniqueIndex;size:64"`
	Status        string     `json:"status" gorm:"not null"`
	CreatedAt     time.Time  `json:"createdAt"`
	ExpiresAt     time.Time  `json:"expiresAt"`
	RespondedAt   *time.Time `json:"respondedAt"`
	UserID        string     `json:"-" gorm:"not null;default:''"`
}

const (
	invitationTTL          = 14 * 24 * time.Hour
	invitationActorLimit   = 60
	invitationAddressLimit = 30
)

func invitationInvalid() error {
	return &apiError{Status: 400, Code: "invitation_invalid", Message: "This invitation has expired, was withdrawn or was already answered. Ask for a new invitation."}
}

func (s *Server) invitationRoutes() {
	s.route("GET /api/companies/{cid}/invitations", s.listCompanyInvitations)
	s.route("POST /api/companies/{cid}/invitations", s.createCompanyInvitation)
	s.route("POST /api/companies/{cid}/invitations/{id}/revoke", s.revokeCompanyInvitation)
	s.route("POST /api/companies/{cid}/invitations/{id}/resend", s.resendCompanyInvitation)
	s.route("GET /api/invitations", s.myInvitations)
	s.route("POST /api/invitations/{id}/accept", s.acceptMyInvitation)
	s.route("POST /api/invitations/{id}/decline", s.declineMyInvitation)
	s.route("POST /api/invitations/preview", s.previewInvitationLink)
	s.route("POST /api/invitations/join", s.joinFromInvitationLink)
}

// effectiveStatus reports pending invitations past their expiry as expired.
func (i CompanyInvitation) effectiveStatus(now time.Time) string {
	if i.Status == "pending" && !i.ExpiresAt.After(now) {
		return "expired"
	}
	return i.Status
}

func newInvitationToken() (string, string, error) {
	var b [32]byte
	if _, e := rand.Read(b[:]); e != nil {
		return "", "", e
	}
	token := hex.EncodeToString(b[:])
	return token, resetTokenHash(token), nil
}

func (s *Server) invitationLink(r *http.Request, token string) (string, error) {
	base, e := s.emailLinkBase(r)
	if e != nil {
		return "", e
	}
	return base + "/#/invitation?token=" + token, nil
}

// emailLinkBase is the origin of a link sent by email. Production needs
// PUBLIC_BASE_URL (fail closed: a queued email must never carry a link built
// from a request's Host header); only a non-production server falls back to
// the request's own host (review of T054).
func (s *Server) emailLinkBase(r *http.Request) (string, error) {
	if base := strings.TrimRight(s.opts.PublicBaseURL, "/"); base != "" {
		return base, nil
	}
	if s.opts.Production || r.Host == "" {
		return "", &apiError{503, "email_links_unconfigured", "Email links need the server's public address (PUBLIC_BASE_URL).", nil}
	}
	return "http://" + r.Host, nil
}

func roleLabel(role string) string {
	return map[string]string{"founder": "Founder", "ceo": "CEO", "admin": "Admin", "head": "Department head", "manager": "Manager", "finance": "Finance", "member": "Member", "viewer": "Viewer"}[role]
}

func (s *Server) queueInvitationEmail(tx *gorm.DB, r *http.Request, inv CompanyInvitation, company Company, inviter User, token string) error {
	link, e := s.invitationLink(r, token)
	if e != nil {
		return e
	}
	who := strings.TrimSpace(inviter.Name)
	if who == "" {
		who = "Your company"
	}
	greeting := "Hello"
	if name := strings.TrimSpace(inv.EmployeeName); name != "" {
		greeting += " " + name
	}
	workspace := workspaceEmailName(company.Name)
	body := greeting + ",\n\n" + who + " invited you to join " + workspace + " as " + roleLabel(inv.Role) + ".\n\n" + invitationActionPrompt + "\n\n" + link + "\n\nIf you already have an account, sign in with this email address to accept. Otherwise the link lets you create your account.\n\nThe invitation expires on " + inv.ExpiresAt.UTC().Format("2 January 2006") + ". If you did not expect it, you can ignore this email.\n"
	if inv.EmployeeID != "" {
		body += "\nYour employee ID is " + inv.EmployeeID + ". After accepting, you can sign in using this ID or your email.\n"
	}
	return s.enqueueEmail(tx, EmailMessage{To: inv.Email, Subject: emailSubject(emailKindInvitation, workspace), Body: body, CompanyName: company.Name, Kind: emailKindInvitation}, invitationTTL)
}

func (s *Server) persistCompanyInvitation(tx *gorm.DB, r *http.Request, a *access, member Membership, email, employeeName string, now time.Time) (CompanyInvitation, error) {
	token, hash, e := newInvitationToken()
	if e != nil {
		return CompanyInvitation{}, e
	}
	inv := CompanyInvitation{
		ID: newID("inv"), CompanyID: a.Company.ID, Email: email,
		EmployeeID: member.EmployeeID, EmployeeName: employeeName,
		Role: member.Role, DepartmentID: member.DepartmentID, Title: member.Title, CapacityHours: member.CapacityHours,
		InvitedBy: a.User.ID, TokenHash: hash, Status: "pending", CreatedAt: now, ExpiresAt: now.Add(invitationTTL),
	}
	if e = lockEmployeeIDs(tx, inv.EmployeeID); e != nil {
		return inv, e
	}
	if e = employeeIDAvailable(tx, inv.EmployeeID, "", ""); e != nil {
		return inv, e
	}
	if e = tx.Create(&inv).Error; e != nil {
		if inv.EmployeeID != "" && isUniqueViolation(e) {
			return inv, conflict()
		}
		return inv, e
	}
	if e = s.queueInvitationEmail(tx, r, inv, a.Company, a.User, token); e != nil {
		return inv, e
	}
	return inv, audit(tx, a.Company.ID, "", a.User.ID, "invitation_sent", "Invitation sent to "+email+" as "+roleLabel(inv.Role)+".")
}

type invitationView struct {
	ID            string     `json:"id"`
	Email         string     `json:"email"`
	EmployeeID    string     `json:"employeeId,omitempty"`
	EmployeeName  string     `json:"employeeName,omitempty"`
	Role          string     `json:"role"`
	DepartmentID  string     `json:"departmentId"`
	Title         string     `json:"title"`
	CapacityHours float64    `json:"capacityHours"`
	InvitedByName string     `json:"invitedByName"`
	Status        string     `json:"status"`
	CreatedAt     time.Time  `json:"createdAt"`
	ExpiresAt     time.Time  `json:"expiresAt"`
	RespondedAt   *time.Time `json:"respondedAt"`
	CompanyID     string     `json:"companyId,omitempty"`
	CompanyName   string     `json:"companyName,omitempty"`
}

func (s *Server) invitationViews(db *gorm.DB, rows []CompanyInvitation, withCompany bool) ([]invitationView, error) {
	ids, cids := []string{}, []string{}
	for _, i := range rows {
		ids, cids = append(ids, i.InvitedBy), append(cids, i.CompanyID)
	}
	names, companies := map[string]string{}, map[string]string{}
	if len(rows) > 0 {
		var users []User
		if e := db.Where("id IN ?", ids).Find(&users).Error; e != nil {
			return nil, e
		}
		for _, u := range users {
			names[u.ID] = u.Name
		}
		var cs []Company
		if e := db.Where("id IN ?", cids).Find(&cs).Error; e != nil {
			return nil, e
		}
		for _, c := range cs {
			companies[c.ID] = c.Name
		}
	}
	now := time.Now().UTC()
	out := make([]invitationView, 0, len(rows))
	for _, i := range rows {
		v := invitationView{ID: i.ID, Email: i.Email, EmployeeID: i.EmployeeID, EmployeeName: i.EmployeeName, Role: i.Role, DepartmentID: i.DepartmentID, Title: i.Title, CapacityHours: i.CapacityHours, InvitedByName: names[i.InvitedBy], Status: i.effectiveStatus(now), CreatedAt: i.CreatedAt, ExpiresAt: i.ExpiresAt, RespondedAt: i.RespondedAt}
		if withCompany {
			v.CompanyID, v.CompanyName = i.CompanyID, companies[i.CompanyID]
		}
		out = append(out, v)
	}
	return out, nil
}

// canGrantRole mirrors direct person creation: leadership may grant roles up
// to its own rank, and only a founder may grant founder.
func canGrantRole(inviter Membership, role string) bool {
	return inviter.Active && leadership(inviter.Role) && rank(role) > 0 && rank(role) <= rank(inviter.Role) && (role != "founder" || inviter.Role == "founder")
}

func (s *Server) listCompanyInvitations(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	if e := peopleAdministration(a); e != nil {
		return e
	}
	var rows []CompanyInvitation
	query := s.db.WithContext(r.Context()).Where("company_id=?", a.Company.ID).Order("created_at DESC, id")
	if r.URL.Query().Get("status") == "pending" {
		query = query.Where("status=?", "pending")
	} else {
		query = query.Limit(200)
	}
	if e := query.Find(&rows).Error; e != nil {
		return e
	}
	views, e := s.invitationViews(s.db.WithContext(r.Context()), rows, false)
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"invitations": views, "available": s.opts.Mailer != nil})
}

func (s *Server) createCompanyInvitation(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	if e := peopleAdministration(a); e != nil {
		return e
	}
	var input struct {
		Email         string   `json:"email"`
		Role          string   `json:"role"`
		DepartmentID  string   `json:"departmentId"`
		Title         string   `json:"title"`
		CapacityHours *float64 `json:"capacityHours"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if !validEmail(email) {
		return invalid("Enter a valid email address.")
	}
	if s.opts.Mailer == nil {
		return &apiError{Status: 503, Code: "email_unavailable", Message: "Email is not configured on this server, so invitations cannot be sent. Add the person directly instead."}
	}
	capacity := 40.0
	if input.CapacityHours != nil {
		capacity = *input.CapacityHours
	}
	title := strings.TrimSpace(input.Title)
	if !s.inviteActors.take(a.Company.ID + ":" + a.User.ID) {
		return tooManyAttempts()
	}
	var inv CompanyInvitation
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if !canGrantRole(a.Member, input.Role) {
			return denied()
		}
		member := Membership{UserID: "invitation", Role: input.Role, DepartmentID: input.DepartmentID, Title: title, CapacityHours: capacity}
		if e := validateMember(tx, a, member); e != nil {
			return e
		}
		var existing User
		if e := tx.Where("email=?", email).First(&existing).Error; e == nil {
			// Directory membership is already visible to leadership, so this
			// reveals nothing beyond the company's own People list.
			if _, member := a.Members[existing.ID]; member {
				return invalid("This person already has a membership in this company; edit or rejoin it from People.")
			}
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		now := time.Now().UTC()
		// Preserve any employee ID reserved by the staff workbook when replacing
		// an invitation for the same email through the regular invitation form.
		var previous CompanyInvitation
		if e := tx.Where("company_id=? AND email=? AND status=?", a.Company.ID, email, "pending").Order("created_at DESC, id").First(&previous).Error; e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		if previous.EmployeeID != "" {
			member.EmployeeID = previous.EmployeeID
			if e := lockEmployeeIDs(tx, member.EmployeeID); e != nil {
				return e
			}
		}
		// Re-inviting replaces any earlier pending invitation for this email.
		if e := tx.Model(&CompanyInvitation{}).Where("company_id=? AND email=? AND status=?", a.Company.ID, email, "pending").Updates(map[string]any{"status": "revoked", "responded_at": now}).Error; e != nil {
			return e
		}
		var e error
		inv, e = s.persistCompanyInvitation(tx, r, a, member, email, previous.EmployeeName, now)
		return e
	})
	if e != nil {
		return e
	}
	views, e := s.invitationViews(s.db.WithContext(r.Context()), []CompanyInvitation{inv}, false)
	if e != nil {
		return e
	}
	return respond(w, 201, map[string]any{"invitation": views[0]})
}

// scopedCompanyInvitation loads an invitation the actor may manage.
func scopedCompanyInvitation(tx *gorm.DB, a *access, id string) (CompanyInvitation, error) {
	var inv CompanyInvitation
	if e := peopleAdministration(a); e != nil {
		return inv, e
	}
	if e := tx.First(&inv, "id=? AND company_id=?", id, a.Company.ID).Error; e != nil {
		return inv, missing()
	}
	if !canGrantRole(a.Member, inv.Role) {
		return inv, missing()
	}
	return inv, nil
}

func (s *Server) revokeCompanyInvitation(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		inv, e := scopedCompanyInvitation(tx, a, r.PathValue("id"))
		if e != nil {
			return e
		}
		if inv.Status != "pending" {
			return invalid("Only a pending invitation can be withdrawn.")
		}
		res := tx.Model(&CompanyInvitation{}).Where("id=? AND status=?", inv.ID, "pending").Updates(map[string]any{"status": "revoked", "responded_at": time.Now().UTC()})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "invitation_revoked", "Invitation for "+inv.Email+" withdrawn.")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}

func (s *Server) resendCompanyInvitation(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	if s.opts.Mailer == nil {
		return &apiError{Status: 503, Code: "email_unavailable", Message: "Email is not configured on this server, so invitations cannot be sent."}
	}
	if !s.inviteActors.take(a.Company.ID + ":" + a.User.ID) {
		return tooManyAttempts()
	}
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		inv, e := scopedCompanyInvitation(tx, a, r.PathValue("id"))
		if e != nil {
			return e
		}
		if inv.Status != "pending" {
			return invalid("Only a pending or expired invitation can be sent again.")
		}
		token, hash, e := newInvitationToken()
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		// A fresh link replaces the old one and restarts the 14 days; the
		// current sender becomes the inviter whose authority is checked.
		res := tx.Model(&CompanyInvitation{}).Where("id=? AND status=?", inv.ID, "pending").Updates(map[string]any{"token_hash": hash, "expires_at": now.Add(invitationTTL), "invited_by": a.User.ID})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		inv.ExpiresAt, inv.InvitedBy = now.Add(invitationTTL), a.User.ID
		if e := s.queueInvitationEmail(tx, r, inv, a.Company, a.User, token); e != nil {
			return e
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "invitation_resent", "Invitation for "+inv.Email+" sent again.")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}

func (s *Server) myInvitations(w http.ResponseWriter, r *http.Request) error {
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var rows []CompanyInvitation
	if e := s.db.WithContext(r.Context()).Where("email=? AND status=? AND expires_at>?", strings.ToLower(u.Email), "pending", time.Now().UTC()).Order("created_at DESC").Limit(50).Find(&rows).Error; e != nil {
		return e
	}
	views, e := s.invitationViews(s.db.WithContext(r.Context()), rows, true)
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"invitations": views})
}

func (s *Server) declineMyInvitation(w http.ResponseWriter, r *http.Request) error {
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		// The company reference comes before the invitation row, as in every
		// invitation write of the company.
		var at, inv CompanyInvitation
		if e := tx.Select("company_id").First(&at, "id=? AND email=?", r.PathValue("id"), strings.ToLower(u.Email)).Error; e != nil {
			return missing()
		}
		if e := lockCompanyReference(tx, at.CompanyID); e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&inv, "id=? AND email=?", r.PathValue("id"), strings.ToLower(u.Email)).Error; e != nil {
			return missing()
		}
		if inv.effectiveStatus(time.Now().UTC()) != "pending" {
			return invitationInvalid()
		}
		now := time.Now().UTC()
		if e := tx.Model(&CompanyInvitation{}).Where("id=? AND status=?", inv.ID, "pending").Updates(map[string]any{"status": "declined", "responded_at": now, "user_id": u.ID}).Error; e != nil {
			return e
		}
		return audit(tx, inv.CompanyID, "", "", "invitation_declined", inv.Email+" declined the invitation.")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}

func (s *Server) acceptMyInvitation(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var inv CompanyInvitation
	if e := s.db.WithContext(r.Context()).First(&inv, "id=? AND email=?", r.PathValue("id"), strings.ToLower(u.Email)).Error; e != nil {
		return missing()
	}
	if e := s.acceptInvitation(r.Context(), inv.ID, u.ID, hash, nil); e != nil {
		return e
	}
	var company Company
	if e := s.db.WithContext(r.Context()).First(&company, "id=?", inv.CompanyID).Error; e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "company": company})
}

// acceptInvitation creates the membership under the same lock order as
// People writes (Company, sessions, memberships, users), then re-checks that
// the inviter can still grant the role. sessionHash proves the accepting
// session is still valid. newUser is set when the account is created from the link.
func (s *Server) acceptInvitation(ctx context.Context, invitationID, inviteeID, sessionHash string, newUser *User) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var inv CompanyInvitation
		if e := tx.First(&inv, "id=?", invitationID).Error; e != nil {
			return invitationInvalid()
		}
		if e := lockCompany(tx, inv.CompanyID); e != nil {
			return e
		}
		// Read the current plan under the company fence before locking the session
		// and membership union. A head accepting may change existing reports.
		if e := tx.First(&inv, "id=?", invitationID).Error; e != nil {
			return invitationInvalid()
		}
		var department Department
		if inv.DepartmentID != "" {
			if e := tx.First(&department, "id=? AND company_id=?", inv.DepartmentID, inv.CompanyID).Error; e != nil && e != gorm.ErrRecordNotFound {
				return e
			}
		}
		plannedHead := department.PlannedHeadInvitationID == inv.ID && department.PlannedHeadEmployeeID != "" && department.PlannedHeadEmployeeID == inv.EmployeeID
		affected := []string{inviteeID}
		if plannedHead {
			var reports []string
			if e := tx.Model(&Membership{}).Where("company_id=? AND department_id=? AND role NOT IN ? AND user_id<>?", inv.CompanyID, department.ID, []string{"founder", "ceo", "admin"}, inviteeID).Order("user_id").Pluck("user_id", &reports).Error; e != nil {
				return e
			}
			affected = append(affected, reports...)
		}
		var sessions []SessionRecord
		if e := lockCommunicationRow(tx, "UPDATE").Where("user_id IN ?", affected).Order("token_hash").Find(&sessions).Error; e != nil {
			return e
		}
		var members []Membership
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=?", inv.CompanyID).Order("user_id").Find(&members).Error; e != nil {
			return e
		}
		a := &access{Members: map[string]Membership{}, Users: map[string]User{}, LockedSessions: sessions}
		ids := []string{}
		for _, m := range members {
			a.Members[m.UserID] = m
			ids = append(ids, m.UserID)
		}
		if _, member := a.Members[inviteeID]; !member {
			ids = append(ids, inviteeID)
		}
		sort.Strings(ids)
		for _, id := range ids {
			mode := "SHARE"
			if in(id, affected...) {
				mode = "UPDATE"
			}
			var u User
			e := lockCommunicationRow(tx, mode).First(&u, "id=?", id).Error
			if e == gorm.ErrRecordNotFound {
				continue
			}
			if e != nil {
				return e
			}
			a.Users[id] = u
		}
		if newUser == nil {
			invitee, ok := a.Users[inviteeID]
			var session SessionRecord
			for _, row := range sessions {
				if row.TokenHash == sessionHash {
					session = row
				}
			}
			if !ok || !validCurrentSession(session, invitee) {
				return unauthenticated()
			}
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&inv, "id=?", invitationID).Error; e != nil {
			return invitationInvalid()
		}
		if inv.effectiveStatus(time.Now().UTC()) != "pending" {
			return invitationInvalid()
		}
		email := ""
		if newUser != nil {
			email = newUser.Email
		} else {
			email = strings.ToLower(a.Users[inviteeID].Email)
		}
		if email != inv.Email {
			return missing()
		}
		inviter, ok := a.Members[inv.InvitedBy]
		inviterUser := a.Users[inv.InvitedBy]
		if !ok || inviterUser.Suspended || !canGrantRole(inviter, inv.Role) {
			return &apiError{Status: 409, Code: "invitation_authority_changed", Message: "The person who invited you can no longer grant this access. Ask them to invite you again."}
		}
		if e := tx.First(&a.Company, "id=?", inv.CompanyID).Error; e != nil {
			return e
		}
		a.User, a.Member = inviterUser, inviter
		if _, member := a.Members[inviteeID]; member {
			return invalid("You already have a membership in this company. Ask an administrator to rejoin you.")
		}
		if e := prelockPeopleRevocationSources(tx, inv.CompanyID, affected); e != nil {
			return e
		}
		if newUser != nil {
			if inv.EmployeeName != "" {
				newUser.Name = inv.EmployeeName
			}
			res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(newUser)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return &apiError{Status: 409, Code: "account_exists", Message: "An account already uses this email. Sign in to accept the invitation."}
			}
			a.Users[newUser.ID] = *newUser
		}
		invitee := a.Users[inviteeID]
		if invitee.Suspended {
			return invalid("A suspended account cannot join a company.")
		}
		m := Membership{ID: newID("mem"), CompanyID: inv.CompanyID, UserID: inviteeID, Version: 1, AccessEpoch: 1, Role: inv.Role, EmployeeID: inv.EmployeeID, DepartmentID: inv.DepartmentID, Title: inv.Title, CapacityHours: inv.CapacityHours, Active: true}
		if plannedHead && !in(m.Role, "head", "founder", "ceo", "admin", "finance") {
			if !canGrantRole(inviter, "head") {
				return invalid("Ask your administrator to correct your department head invitation.")
			}
			m.Role = "head"
		}
		if !plannedHead && department.PlannedHeadInvitationID == "" && department.PlannedHeadEmployeeID != "" && !leadership(m.Role) {
			head := a.Members[department.HeadID]
			if head.EmployeeID == department.PlannedHeadEmployeeID && head.DepartmentID == department.ID && a.activeUser(head.UserID) {
				m.ManagerID = head.UserID
			}
		}
		if e := lockEmployeeIDs(tx, m.EmployeeID); e != nil {
			return e
		}
		if e := employeeIDAvailable(tx, m.EmployeeID, m.ID, inv.ID); e != nil {
			return e
		}
		if e := validateMember(tx, a, m); e != nil {
			return e
		}
		// Bulk employee activation can provision a login before accepting its
		// invitation. A first membership for such an account still needs a
		// personal password. People who create their own password on the invite
		// link, or already have a membership, retain their existing credentials.
		if newUser == nil && inv.EmployeeID != "" && !invitee.PasswordChangeRequired {
			var memberships int64
			if e := tx.Model(&Membership{}).Where("user_id=?", inviteeID).Count(&memberships).Error; e != nil {
				return e
			}
			if memberships == 0 {
				if e := tx.Model(&User{}).Where("id=?", inviteeID).Update("password_change_required", true).Error; e != nil {
					return e
				}
			}
		}
		before := cloneMembers(a.Members)
		if e := tx.Create(&m).Error; e != nil {
			return e
		}
		a.Members[inviteeID] = m
		if plannedHead {
			for _, id := range affected[1:] {
				old := a.Members[id]
				next := old
				next.ManagerID = m.UserID
				if e := validateMember(tx, a, next); e != nil {
					return e
				}
				if e := commitMemberPatch(tx, a, old, next, "Assigned department head accepted invitation.", "reporting_updated"); e != nil {
					return e
				}
			}
			oldVersion := department.Version
			department.HeadID = m.UserID
			department.PlannedHeadInvitationID = ""
			department.Version++
			if e := commitDepartmentRevision(tx, a, department, oldVersion); e != nil {
				return e
			}
		}
		if _, e := finalizeMembershipConsequences(tx, a, before, a.Members, "Accepted invitation.", "invitation_accepted"); e != nil {
			return e
		}
		res := tx.Model(&CompanyInvitation{}).Where("id=? AND status=?", inv.ID, "pending").Updates(map[string]any{"status": "accepted", "responded_at": time.Now().UTC(), "user_id": inviteeID, "role": m.Role})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		return audit(tx, inv.CompanyID, "", inviteeID, "invitation_accepted", auditName(invitee)+" accepted the invitation and joined as "+roleLabel(m.Role)+".")
	})
}

func (s *Server) invitationByToken(r *http.Request, token string) (CompanyInvitation, error) {
	var inv CompanyInvitation
	token = strings.TrimSpace(token)
	if len(token) != 64 {
		return inv, invitationInvalid()
	}
	if !s.inviteAddresses.take(s.clientAddress(r)) {
		return inv, tooManyAttempts()
	}
	if e := s.db.WithContext(r.Context()).First(&inv, "token_hash=?", resetTokenHash(token)).Error; e != nil {
		return inv, invitationInvalid()
	}
	if inv.effectiveStatus(time.Now().UTC()) != "pending" {
		return inv, invitationInvalid()
	}
	return inv, nil
}

// previewInvitationLink shows the link holder what they were invited to and
// whether to sign in or create an account. Only the mailbox owner has the link.
func (s *Server) previewInvitationLink(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token string `json:"token"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	inv, e := s.invitationByToken(r, input.Token)
	if e != nil {
		return e
	}
	views, e := s.invitationViews(s.db.WithContext(r.Context()), []CompanyInvitation{inv}, true)
	if e != nil {
		return e
	}
	var n int64
	if e := s.db.WithContext(r.Context()).Model(&User{}).Where("email=?", inv.Email).Count(&n).Error; e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"invitation": views[0], "accountExists": n > 0})
}

// joinFromInvitationLink creates a new account for the invited email and
// joins the company in one step. Existing accounts must sign in and accept.
func (s *Server) joinFromInvitationLink(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token    string `json:"token"`
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if e := validatePassword(input.Password); e != nil {
		return e
	}
	inv, e := s.invitationByToken(r, input.Token)
	if e != nil {
		return e
	}
	name := strings.TrimSpace(input.Name)
	if inv.EmployeeName != "" {
		name = inv.EmployeeName
	}
	if !clean(name, 120) {
		return invalid("Enter your name (up to 120 characters).")
	}
	hash, e := passwordHash(input.Password)
	if e != nil {
		return e
	}
	user := &User{ID: newID("usr"), Name: name, Email: inv.Email, PasswordHash: hash, SessionEpoch: 1}
	if e := s.acceptInvitation(r.Context(), inv.ID, user.ID, "", user); e != nil {
		return e
	}
	return respond(w, 201, map[string]any{"ok": true, "email": inv.Email, "message": "Your account is ready. Sign in to continue."})
}

// hasPendingInvitation lets an account without company memberships sign in to
// answer its invitations.
func hasPendingInvitation(tx *gorm.DB, email string) (bool, error) {
	var n int64
	e := tx.Model(&CompanyInvitation{}).Where("email=? AND status=? AND expires_at>?", strings.ToLower(email), "pending", time.Now().UTC()).Count(&n).Error
	return n > 0, e
}
