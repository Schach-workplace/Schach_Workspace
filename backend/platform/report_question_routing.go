package platform

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// ReportQuestionRouter proposes a preset only. The app validates its response
// and the user confirms the typed report separately.
type ReportQuestionRouter interface {
	ProposeReportQuestion(context.Context, string) (json.RawMessage, error)
}

const reportQuestionRoutingDeadline = 1250 * time.Millisecond

type reportQuestionRoute struct {
	Selection string `json:"selection,omitempty"`
}

var reportTaskListWording = regexp.MustCompile(`^(?:show(?: me)?|list|display|give me) (?:all )?(?:the )?(pending|overdue) (?:tasks|work items|jobs)$`)
var reportDeadlineWording = regexp.MustCompile(`^(?:(?:show(?: me)?|list|display|give me|what are) )?(?:all )?(?:the )?(?:task )?(?:deadlines?|due dates)$`)

func matchReportQuestionPreset(text string) string {
	normalized := strings.Join(strings.Fields(strings.ToLower(strings.TrimRight(text, "?!. "))), " ")
	if match := reportTaskListWording.FindStringSubmatch(normalized); match != nil {
		return match[1]
	}
	if reportDeadlineWording.MatchString(normalized) {
		return reportQuestionDeadlines
	}
	switch normalized {
	case "what still needs to be done", "which tasks are still open", "what tasks are still open":
		return "pending"
	case "what work is late", "which tasks are past due", "what tasks are late":
		return "overdue"
	case "what work do i have today", "show my tasks due today":
		return "today"
	case "what is due next week", "what work is due next week":
		return "next_week"
	case "show tasks waiting for review", "what tasks are waiting for review":
		return "review"
	case "show my review queue", "what reviews are assigned to me":
		return "my_reviews"
	default:
		return ""
	}
}

func reportQuestionPresetAllowed(a *access, selection string) bool {
	switch selection {
	case "pending", "overdue", reportQuestionDeadlines, "next_week", "review":
		return true
	case "today", "my_reviews":
		return a.Member.Role != "viewer"
	default:
		return false
	}
}

func (s *Server) proposeReportQuestion(w http.ResponseWriter, r *http.Request) error {
	if !s.opts.ReportQuestionsEnabled {
		return missing()
	}
	ctx, cancel := context.WithTimeout(r.Context(), reportQuestionRoutingDeadline)
	defer cancel()
	r = r.WithContext(ctx)
	a, err := s.access(r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")

	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<10))
	var request struct {
		Question string `json:"question"`
	}
	if err != nil || !utf8.Valid(raw) || !decodeReportQuestionObject(raw, &request, "question") {
		return invalid("Enter a valid report question.")
	}
	question := strings.TrimSpace(request.Question)
	if question == "" || utf8.RuneCountInString(question) > 500 || strings.IndexFunc(question, unicode.IsControl) >= 0 {
		return invalid("Enter a short report question of up to 500 characters.")
	}

	route := reportQuestionRoute{Selection: matchReportQuestionPreset(question)}
	if route.Selection == "" && s.opts.ReportQuestionRouter != nil {
		route = s.modelReportQuestionRoute(r, a, question)
		// A proposal can outlive a session or membership while inference is running.
		fresh, err := s.access(r)
		if err != nil {
			return err
		}
		if accessBasis(a) != accessBasis(fresh) {
			return denied()
		}
	}
	if !reportQuestionPresetAllowed(a, route.Selection) {
		route = reportQuestionRoute{}
	}
	return respond(w, http.StatusOK, route)
}

func (s *Server) modelReportQuestionRoute(r *http.Request, a *access, question string) reportQuestionRoute {
	// Reserve the remainder of the request deadline for the authorization recheck.
	ctx, cancel := context.WithTimeout(r.Context(), 750*time.Millisecond)
	defer cancel()
	actor := a.Member.UserID
	if _, busy := s.reportQuestionActors.LoadOrStore(actor, struct{}{}); busy {
		return reportQuestionRoute{}
	}
	defer s.reportQuestionActors.Delete(actor)
	select {
	case s.reportQuestionAdmissions <- struct{}{}:
		defer func() { <-s.reportQuestionAdmissions }()
	default:
		return reportQuestionRoute{}
	}
	release, err := s.opts.LocalProviderBudget.Acquire(ctx)
	if err != nil {
		return reportQuestionRoute{}
	}
	defer release()
	raw, err := s.opts.ReportQuestionRouter.ProposeReportQuestion(ctx, question)
	var route reportQuestionRoute
	if err != nil || ctx.Err() != nil || len(raw) > 256 || !utf8.Valid(raw) ||
		!decodeReportQuestionObject(raw, &route, "selection") {
		return reportQuestionRoute{}
	}
	return route
}
