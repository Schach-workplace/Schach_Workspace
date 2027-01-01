package platform

import "time"

type Company struct {
	PermissionEpoch      int64  `json:"companyPermissionEpoch" gorm:"not null;default:1;check:permission_epoch > 0"`
	ID                   string `json:"id" gorm:"primaryKey;size:80"`
	Name                 string `json:"name"`
	Slug                 string `json:"slug" gorm:"uniqueIndex"`
	Industry             string `json:"industry"`
	Timezone             string `json:"timezone"`
	Color                string `json:"color"`
	LogoID               string `json:"logoId,omitempty" gorm:"size:80;not null;default:''"`
	CreatedAt            string `json:"createdAt"`
	NextTaskNumber       int64  `json:"-"`
	Currency             string `json:"currency" gorm:"default:INR"`
	FiscalYearStartMonth int    `json:"fiscalYearStartMonth" gorm:"default:4"`
	NextExpenseNumber    int64  `json:"-" gorm:"default:0"`
	Version              int64  `json:"version" gorm:"not null;default:1;check:version > 0"`
}
type User struct {
	SessionEpoch           int64  `json:"-" gorm:"not null;default:1;check:session_epoch > 0"`
	Suspended              bool   `json:"-"`
	PasswordChangeRequired bool   `json:"-" gorm:"not null;default:false"`
	ID                     string `json:"id" gorm:"primaryKey;size:80"`
	Name                   string `json:"name"`
	Email                  string `json:"email" gorm:"uniqueIndex"`
	IsPlatformAdmin        bool   `json:"isPlatformAdmin"`
	PasswordHash           string `json:"-"`
	// The terms of use that the person accepted, and an account that its person
	// deleted (migration 131).
	TermsVersion    string     `json:"-" gorm:"size:20;not null;default:''"`
	TermsAcceptedAt *time.Time `json:"-"`
	DeletedAccount  *time.Time `json:"-" gorm:"column:deleted_at"`
}
type Membership struct {
	Version       int64   `json:"membershipVersion" gorm:"not null;default:1;check:version > 0"`
	AccessEpoch   int64   `json:"memberAccessEpoch" gorm:"not null;default:1;check:access_epoch > 0"`
	ID            string  `json:"membershipId" gorm:"primaryKey;size:80"`
	CompanyID     string  `json:"-" gorm:"uniqueIndex:membership_company_user;index"`
	UserID        string  `json:"id" gorm:"uniqueIndex:membership_company_user;index"`
	EmployeeID    string  `json:"employeeId" gorm:"size:64;not null;default:'';uniqueIndex:membership_employee_id,where:employee_id <> ''"`
	Role          string  `json:"role"`
	DepartmentID  string  `json:"departmentId"`
	ManagerID     string  `json:"managerId"`
	Title         string  `json:"title"`
	CapacityHours float64 `json:"capacityHours"`
	Avatar        string  `json:"avatar"`
	Active        bool    `json:"active"`
}
type Person struct {
	CompanyPermissionEpoch int64   `json:"companyPermissionEpoch"`
	MembershipVersion      int64   `json:"membershipVersion"`
	MemberAccessEpoch      int64   `json:"memberAccessEpoch"`
	ID                     string  `json:"id"`
	MembershipID           string  `json:"membershipId"`
	Name                   string  `json:"name"`
	Email                  string  `json:"email"`
	EmployeeID             string  `json:"employeeId"`
	Role                   string  `json:"role"`
	DepartmentID           string  `json:"departmentId"`
	ManagerID              string  `json:"managerId"`
	Title                  string  `json:"title"`
	CapacityHours          float64 `json:"capacityHours"`
	Avatar                 string  `json:"avatar"`
	Active                 bool    `json:"active"`
}
type Department struct {
	Version                 int64  `json:"version" gorm:"not null;default:1;check:version > 0"`
	ID                      string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID               string `json:"companyId" gorm:"index;uniqueIndex:department_planned_head_employee_id,where:planned_head_employee_id <> ''"`
	Name                    string `json:"name"`
	HeadID                  string `json:"headId"`
	PlannedHeadEmployeeID   string `json:"plannedHeadEmployeeId,omitempty" gorm:"size:64;not null;default:'';uniqueIndex:department_planned_head_employee_id,where:planned_head_employee_id <> ''"`
	PlannedHeadInvitationID string `json:"plannedHeadInvitationId,omitempty" gorm:"size:80;not null;default:''"`
	Color                   string `json:"color"`
	Description             string `json:"description"`
}
type Project struct {
	Version                 int64    `json:"version" gorm:"default:1"`
	TaskOwnerPolicy         string   `json:"taskOwnerPolicy" gorm:"default:actor"`
	DefaultTaskOwnerID      string   `json:"defaultTaskOwnerId"`
	DefaultReviewerID       string   `json:"defaultReviewerId"`
	DefaultRequiresApproval bool     `json:"defaultRequiresApproval"`
	ID                      string   `json:"id" gorm:"primaryKey;size:80"`
	CompanyID               string   `json:"companyId" gorm:"index"`
	Name                    string   `json:"name"`
	Description             string   `json:"description"`
	DepartmentID            string   `json:"departmentId"`
	OwnerID                 string   `json:"ownerId"`
	MemberIDs               []string `json:"memberIds,omitempty" gorm:"serializer:json;type:jsonb"`
	StartDate               string   `json:"startDate,omitempty" gorm:"not null;default:''"`
	DueDate                 string   `json:"dueDate"`
	Color                   string   `json:"color"`
	Status                  string   `json:"status"`
}
type ChecklistItem struct {
	ID   string `json:"id"`
	Text string `json:"text"`
	Done bool   `json:"done"`
}
type Task struct {
	ID                   string             `json:"id" gorm:"primaryKey;size:80"`
	Code                 string             `json:"code" gorm:"uniqueIndex:task_company_code"`
	CompanyID            string             `json:"companyId" gorm:"uniqueIndex:task_company_code;index"`
	ProjectID            string             `json:"projectId"`
	DepartmentID         string             `json:"departmentId" gorm:"index"`
	ParentID             string             `json:"parentId"`
	Title                string             `json:"title"`
	Description          string             `json:"description"`
	OwnerID              string             `json:"ownerId" gorm:"index"`
	CreatedBy            string             `json:"createdBy"`
	ReviewerID           string             `json:"reviewerId"`
	Status               string             `json:"status" gorm:"index"`
	Priority             string             `json:"priority"`
	StartDate            string             `json:"startDate"`
	DueDate              string             `json:"dueDate" gorm:"index"`
	DeadlineMode         string             `json:"deadlineMode" gorm:"default:all_day"`
	DueAt                DeadlineInstant    `json:"dueAt" gorm:"type:timestamptz"`
	DueTimezone          string             `json:"dueTimezone"`
	OriginalDeadlineMode string             `json:"originalDeadlineMode" gorm:"default:all_day"`
	OriginalDueAt        DeadlineInstant    `json:"originalDueAt" gorm:"type:timestamptz"`
	OriginalDueTimezone  string             `json:"originalDueTimezone"`
	OriginalDueDate      string             `json:"originalDueDate"`
	Progress             float64            `json:"progress"`
	EstimateProvided     bool               `json:"estimateProvided"`
	CollaboratorHours    map[string]float64 `json:"collaboratorHours,omitempty" gorm:"serializer:json;type:jsonb"`
	EstimatedHours       float64            `json:"estimatedHours"`
	ActualHours          float64            `json:"actualHours"`
	Tags                 []string           `json:"tags" gorm:"serializer:json;type:jsonb"`
	Checklist            []ChecklistItem    `json:"checklist" gorm:"serializer:json;type:jsonb"`
	Dependencies         []string           `json:"dependencies" gorm:"serializer:json;type:jsonb"`
	Collaborators        []string           `json:"collaborators" gorm:"serializer:json;type:jsonb"`
	Recurrence           string             `json:"recurrence"`
	RequiresApproval     bool               `json:"requiresApproval"`
	BlockerReason        string             `json:"blockerReason"`
	DeadlineChangeReason string             `json:"deadlineChangeReason"`
	SubmissionNote       string             `json:"submissionNote" gorm:"not null;default:''"`
	SubmittedAt          string             `json:"submittedAt" gorm:"not null;default:''"`
	CompletedAt          string             `json:"completedAt"`
	CreatedAt            string             `json:"createdAt"`
	UpdatedAt            string             `json:"updatedAt"`
	Version              int64              `json:"version"`
	Assignment           *TaskAssignment    `json:"assignment,omitempty" gorm:"-"`
	Comments             []Comment          `json:"comments" gorm:"foreignKey:TaskID;references:ID"`
	TimeEntries          []TimeEntry        `json:"timeEntries" gorm:"foreignKey:TaskID;references:ID"`
	Attachments          []Attachment       `json:"attachments" gorm:"foreignKey:TaskID;references:ID"`
}
type Comment struct {
	ID        string `json:"id" gorm:"primaryKey;size:80"`
	TaskID    string `json:"-" gorm:"index"`
	CompanyID string `json:"-" gorm:"index"`
	UserID    string `json:"userId"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
}
type TimeEntry struct {
	ID        string  `json:"id" gorm:"primaryKey;size:80"`
	TaskID    string  `json:"-" gorm:"index"`
	CompanyID string  `json:"-" gorm:"index"`
	UserID    string  `json:"userId"`
	Hours     float64 `json:"hours"`
	Date      string  `json:"date"`
	Note      string  `json:"note"`
	CreatedAt string  `json:"createdAt"`
}
type Attachment struct {
	ID         string `json:"id" gorm:"primaryKey;size:80"`
	TaskID     string `json:"-" gorm:"index"`
	CompanyID  string `json:"-" gorm:"index"`
	FileName   string `json:"fileName"`
	MimeType   string `json:"mimeType"`
	Size       int64  `json:"size"`
	UploadedBy string `json:"uploadedBy"`
	CreatedAt  string `json:"createdAt"`
	Data       []byte `json:"-"`
}
type Goal struct {
	Version                 int64      `json:"version" gorm:"default:1"`
	CurrentMeasurementID    string     `json:"currentMeasurementId" gorm:"default:''"`
	MeasurementCoverageFrom *time.Time `json:"measurementCoverageFrom"`
	LegacyObservedCurrent   *float64   `json:"legacyObservedCurrent"`
	LegacyObservedUnit      string     `json:"legacyObservedUnit" gorm:"default:''"`
	ID                      string     `json:"id" gorm:"primaryKey;size:80"`
	CompanyID               string     `json:"companyId" gorm:"index"`
	Name                    string     `json:"name"`
	Description             string     `json:"description"`
	OwnerID                 string     `json:"ownerId"`
	DepartmentID            string     `json:"departmentId"`
	Unit                    string     `json:"unit"`
	MeasureName             string     `json:"measureName,omitempty" gorm:"not null;default:''"`
	Baseline                float64    `json:"baseline"`
	Target                  float64    `json:"target"`
	Current                 float64    `json:"current"`
	DueDate                 string     `json:"dueDate"`
	TaskIDs                 []string   `json:"taskIds" gorm:"serializer:json;type:jsonb"`
}
type Activity struct {
	ID        string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID string `json:"companyId" gorm:"index"`
	TaskID    string `json:"taskId" gorm:"index"`
	UserID    string `json:"userId"`
	Action    string `json:"action"`
	Detail    string `json:"detail"`
	CreatedAt string `json:"createdAt" gorm:"index"`
}
type Notification struct {
	ID        string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID string `json:"companyId" gorm:"index"`
	UserID    string `json:"userId" gorm:"index"`
	TaskID    string `json:"taskId"`
	ExpenseID string `json:"expenseId" gorm:"default:''"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	Kind      string `json:"kind"`
	Read      bool   `json:"read"`
	CreatedAt string `json:"createdAt"`

	// The guide or the development plan that the update is about.
	KnowledgeID       string `json:"knowledgeId,omitempty" gorm:"default:''"`
	DevelopmentPlanID string `json:"developmentPlanId,omitempty" gorm:"default:''"`

	// The meeting or the chat that the update opens (a recording that ends).
	ConversationID string `json:"conversationId,omitempty" gorm:"not null;default:''"`
	MeetingID      string `json:"meetingId,omitempty" gorm:"not null;default:''"`
	OccurrenceID   string `json:"occurrenceId,omitempty" gorm:"not null;default:''"`
}
type SessionRecord struct {
	SessionEpoch int64  `json:"-" gorm:"not null;default:1;check:session_epoch > 0"`
	TokenHash    string `gorm:"primaryKey;size:64"`
	UserID       string `gorm:"index"`
	CreatedAt    time.Time
	ExpiresAt    time.Time `gorm:"index"`
}

func (SessionRecord) TableName() string { return "sessions" }

type AutomationRecord struct {
	Key       string `gorm:"primaryKey;size:240"`
	CompanyID string `gorm:"index"`
	CreatedAt string
}
type Session struct {
	User                   User      `json:"user"`
	Companies              []Company `json:"companies"`
	PasswordChangeRequired bool      `json:"passwordChangeRequired,omitempty"`
	TermsVersion           string    `json:"termsVersion"`
	TermsAccepted          bool      `json:"termsAccepted"`
}

// Keep assignment options separate from the permission-scoped people and
// department records. Task creators do not need emails or personnel details.
type taskAssignmentOptions struct {
	Owners        []taskOwnerOption        `json:"owners"`
	Collaborators []taskCollaboratorOption `json:"collaborators"`
	Departments   []taskDepartmentOption   `json:"departments"`
}

type taskCollaboratorOption struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	DepartmentID string `json:"departmentId"`
}

type taskOwnerOption struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	DepartmentID string `json:"departmentId"`
	ReviewerID   string `json:"reviewerId"`
}

type taskDepartmentOption struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type WorkspaceData struct {
	TaskAssignments *taskAssignmentOptions `json:"taskAssignments,omitempty"`

	ReadBasis          string            `json:"readBasis"`
	Company            Company           `json:"company"`
	Me                 Person            `json:"me"`
	Departments        []Department      `json:"departments"`
	People             []Person          `json:"people"`
	Projects           []Project         `json:"projects"`
	Tasks              []Task            `json:"tasks"`
	Goals              []Goal            `json:"goals"`
	Activities         []Activity        `json:"activities"`
	Notifications      []Notification    `json:"notifications"`
	NotificationTotal  int64             `json:"notificationTotal"`
	NotificationUnread int64             `json:"notificationUnread"`
	FinanceScope       string            `json:"financeScope"`
	ExpenseCategories  []ExpenseCategory `json:"expenseCategories"`
	Budgets            []Budget          `json:"budgets"`
	Expenses           []Expense         `json:"expenses"`
	FinanceEvents      []FinanceEvent    `json:"financeEvents"`

	PeopleBulkImportEnabled bool `json:"peopleBulkImportEnabled,omitempty"`
}
