package platform

import (
	"net/http"
	"strings"
	"testing"
)

// T049 characterization: the existing Workspace work integrations in Connect
// (task conversion, split actions, intake, expense drafts, linked work and
// source revisions) recorded as they behave on the connect-2.0 base, before
// any T049 change. E026 is the end-to-end shape of this test.

type workRegression struct {
	f                 financeFixture
	room, root        string
	requester         string
	requesterC        *http.Cookie
	finance, outsider string
	financeC          *http.Cookie
	outsiderC         *http.Cookie
	viewerC           *http.Cookie
}

// newWorkRegression: a private group with the founder, a requester (member
// of Engineering), a finance user and a member of another department, and a
// company viewer outside the room. The room allows selected publication.
func newWorkRegression(t *testing.T) *workRegression {
	t.Helper()
	f := newFinanceFixture(t)
	w := &workRegression{f: f}
	other := financeOK(t, f.s, "POST", f.base()+"/departments", map[string]any{"name": "Sales", "headId": "", "color": "#22C55E", "description": ""}, f.cookie)["id"].(string)
	w.requesterC, w.requester = f.person(t, "requester@example.com", "member", f.department)
	w.financeC, w.finance = f.person(t, "finance@example.com", "finance", "")
	w.outsiderC, w.outsider = f.person(t, "sales@example.com", "member", other)
	addPerson(t, f.s, f.cookie, f.cid, "viewer@example.com", "viewer")
	w.viewerC = login(t, f.s, "viewer@example.com")
	w.room = newConversation(t, f.s, f.cookie, f.cid, []string{f.uid, w.requester, w.finance, w.outsider}, "group")
	allowPublication(t, f.s, f.cookie, f.cid, w.room)
	w.root = f.base() + "/conversations/" + w.room
	return w
}

func audienceSet(t *testing.T, b map[string]any) map[string]bool {
	t.Helper()
	out := map[string]bool{}
	for _, id := range b["audienceUserIds"].([]any) {
		out[id.(string)] = true
	}
	return out
}

// Task conversion: preview names the task audience, create is idempotent per
// retry key, a second actor reuses the primary claim, preview then reports
// the existing task; a changed body under the same key is a conflict.
func TestT049RegressionTaskConversionPreviewRetryStableIDs(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	m := sendMessage(t, s, w.requesterC, f.cid, w.room, "task-src", "Please prepare the delivery plan")
	input := conversionInput(m, taskBody(w.requester), "task-once")
	preview := financeOK(t, s, "POST", w.root+"/task-conversions/preview", input, w.requesterC)
	if preview["outcome"] != "created" || preview["notice"] == nil {
		t.Fatalf("preview %v", preview)
	}
	audience := audienceSet(t, preview)
	if !audience[w.requester] || !audience[f.uid] || audience[w.finance] || audience[w.outsider] {
		t.Fatalf("task audience %v", audience)
	}
	first := financeOK(t, s, "POST", w.root+"/task-conversions", input, w.requesterC)
	if first["outcome"] != "created" {
		t.Fatal(first)
	}
	again := financeOK(t, s, "POST", w.root+"/task-conversions", input, w.requesterC)
	if again["id"] != first["id"] || again["outcome"] != "existing" {
		t.Fatalf("retry %v vs %v", again, first)
	}
	input["retryKey"] = "founder-key"
	if b := financeOK(t, s, "POST", w.root+"/task-conversions", input, f.cookie); b["id"] != first["id"] {
		t.Fatal("primary action duplicated", b)
	}
	if b := financeOK(t, s, "POST", w.root+"/task-conversions/preview", input, w.requesterC); b["outcome"] != "existing" || b["existingTaskId"] != first["id"] {
		t.Fatal("preview after claim", b)
	}
	input["retryKey"] = "task-once"
	input["task"].(map[string]any)["title"] = "Different"
	if st, _, _ := req(t, s, "POST", w.root+"/task-conversions", input, w.requesterC); st != 409 {
		t.Fatal("changed retry", st)
	}
	var claims, sources int64
	s.db.Model(&CommunicationAction{}).Where("company_id=?", f.cid).Count(&claims)
	s.db.Model(&CommunicationWorkSource{}).Where("company_id=?", f.cid).Count(&sources)
	if claims != 1 || sources != 1 {
		t.Fatalf("claims %d sources %d", claims, sources)
	}
}

// Exact revision: a stale source revision is a conflict, a removed source is
// not found, a room with private message sharing still permits work, and after an edit
// the linked task stays linked with its source flagged out of date.
func TestT049RegressionExactRevisionAndSelectedPublication(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	m := sendMessage(t, s, w.requesterC, f.cid, w.room, "rev-src", "Original instruction")
	tid := financeOK(t, s, "POST", w.root+"/task-conversions", conversionInput(m, taskBody(w.requester), "rev-task"), w.requesterC)["id"].(string)
	financeOK(t, s, "PATCH", w.root+"/messages/"+m["id"].(string), map[string]any{"expectedRevision": 1, "body": "Edited instruction"}, w.requesterC)
	links := financeOK(t, s, "GET", w.root+"/work-links", nil, w.requesterC)["tasks"].([]any)
	if len(links) != 1 || links[0].(map[string]any)["id"] != tid {
		t.Fatal("edited source dropped the link", links)
	}
	src := financeOK(t, s, "GET", w.root+"/work-links/"+tid+"/sources", nil, w.requesterC)["sources"].([]any)
	row := src[0].(map[string]any)
	if row["outOfDate"] != true || row["revision"] != float64(1) || row["currentRevision"] != float64(2) {
		t.Fatal("stale source not flagged", row)
	}
	other := sendMessage(t, s, w.requesterC, f.cid, w.room, "rev-other", "Second instruction")
	stale := conversionInput(other, taskBody(w.requester), "rev-stale")
	stale["sources"] = []any{map[string]any{"messageId": other["id"], "revision": 1}, map[string]any{"messageId": m["id"], "revision": 1}}
	if st, _, _ := req(t, s, "POST", w.root+"/task-conversions", stale, w.requesterC); st != 409 {
		t.Fatal("stale revision accepted", st)
	}
	financeOK(t, s, "PATCH", w.root+"/messages/"+other["id"].(string), map[string]any{"expectedRevision": 1, "removed": true}, w.requesterC)
	removed := conversionInput(other, taskBody(w.requester), "rev-removed")
	if st, _, _ := req(t, s, "POST", w.root+"/task-conversions", removed, w.requesterC); st != 404 {
		t.Fatal("removed source accepted", st)
	}
	// New rooms retain private message sharing while permitting work publication.
	closed := newConversation(t, s, f.cookie, f.cid, []string{f.uid, w.requester}, "group")
	cm := sendMessage(t, s, w.requesterC, f.cid, closed, "closed-src", "Private")
	in := conversionInput(cm, taskBody(w.requester), "closed")
	in["expectedPolicyVersion"] = 1
	expenseIn := conversionInput(cm, nil, "closed-expense")
	delete(expenseIn, "task")
	expenseIn["expectedPolicyVersion"] = 1
	expenseIn["expense"] = f.expense(100)
	intakeIn := map[string]any{"retryKey": "closed-intake", "anchorMessageId": cm["id"], "sourceRevision": 1, "expectedPolicyVersion": 1, "departmentId": f.department, "title": "Closed", "summary": "Closed"}
	for _, action := range []struct {
		suffix string
		body   any
	}{
		{"/task-conversions/preview", in}, {"/task-conversions", in},
		{"/expense-conversions/preview", expenseIn}, {"/expense-conversions", expenseIn},
		{"/requests/preview", intakeIn}, {"/requests", intakeIn},
		{"/work-actions", map[string]any{"retryKey": "closed-split", "anchorMessageId": cm["id"], "sourceRevision": 1, "expectedPolicyVersion": 1, "titles": []string{"A", "B"}}},
	} {
		if st, _, rw := req(t, s, "POST", f.base()+"/conversations/"+closed+action.suffix, action.body, w.requesterC); st != 200 {
			t.Fatalf("%s with default-private sharing: %d %s", action.suffix, st, rw.Body.String())
		}
	}
	// Policy version must match the reviewed one.
	in = conversionInput(sendMessage(t, s, w.requesterC, f.cid, w.room, "rev-policy", "Policy"), taskBody(w.requester), "rev-policy")
	in["expectedPolicyVersion"] = 1
	if st, _, _ := req(t, s, "POST", w.root+"/task-conversions", in, w.requesterC); st != 409 {
		t.Fatal("old policy version accepted", st)
	}
}

// Independent business policies: the task, expense and intake audiences are
// computed by their own rules; a chat member without finance rights for the
// department is denied; a company viewer cannot convert; the chat never
// approves or pays an expense; the outsider never sees the linked expense or
// intake.
func TestT049RegressionIndependentExpenseIntakeAudiences(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = store, cleanTestScanner{}
	receipt := []byte("%PDF-1.4\n% receipt\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n")
	mediaID := uploadCleanTestMedia(t, s, w.requesterC, f.cid, w.room, "receipt.pdf", receipt)
	m := financeOK(t, s, "POST", w.root+"/messages", map[string]any{"clientMessageId": "expense-src", "body": "Paid for material", "mediaIds": []string{mediaID}}, w.requesterC)["message"].(map[string]any)
	expenseInput := conversionInput(m, nil, "expense-once")
	delete(expenseInput, "task")
	expenseInput["expense"] = f.expense(4200)
	expenseInput["publication"] = map[string]any{"excerpt": "", "attachmentIds": []string{mediaID}}
	ep := financeOK(t, s, "POST", w.root+"/expense-conversions/preview", expenseInput, w.requesterC)
	expenseAudience := audienceSet(t, ep)
	if !expenseAudience[w.requester] || !expenseAudience[w.finance] || expenseAudience[w.outsider] {
		t.Fatalf("expense audience %v", expenseAudience)
	}
	taskInput := conversionInput(m, taskBody(w.requester), "task-on-expense")
	taskAudience := audienceSet(t, financeOK(t, s, "POST", w.root+"/task-conversions/preview", taskInput, w.requesterC))
	if taskAudience[w.finance] {
		t.Fatal("finance reads a task it has no relation to", taskAudience)
	}
	intakeInput := map[string]any{"retryKey": "intake-once", "anchorMessageId": m["id"], "sourceRevision": 1, "expectedPolicyVersion": 2, "departmentId": f.department, "title": "Material request", "summary": "Selected summary"}
	intakeAudience := audienceSet(t, financeOK(t, s, "POST", w.root+"/requests/preview", intakeInput, w.requesterC))
	if intakeAudience[w.finance] || intakeAudience[w.outsider] || !intakeAudience[w.requester] {
		t.Fatal("intake audience", intakeAudience)
	}
	// Unauthorized business access from inside the same chat.
	outsiderExpense := conversionInput(m, nil, "outsider-expense")
	delete(outsiderExpense, "task")
	outsiderExpense["expense"] = f.expense(4200)
	for _, suffix := range []string{"/expense-conversions/preview", "/expense-conversions"} {
		if st, _, _ := req(t, s, "POST", w.root+suffix, outsiderExpense, w.outsiderC); st != 403 {
			t.Fatalf("member without department finance rights %s: %d", suffix, st)
		}
	}
	outsiderTask := conversionInput(m, taskBody(w.requester), "outsider-task")
	if st, _, _ := req(t, s, "POST", w.root+"/task-conversions/preview", outsiderTask, w.outsiderC); st != 403 {
		t.Fatal("member assigned work to another person", st)
	}
	if st, _, _ := req(t, s, "POST", w.root+"/task-conversions/preview", taskInput, w.viewerC); st != 404 && st != 403 {
		t.Fatal("viewer outside the room converted", st)
	}
	// Publish expense draft with its receipt, then intake.
	id := financeOK(t, s, "POST", w.root+"/expense-conversions", expenseInput, w.requesterC)["id"].(string)
	if again := financeOK(t, s, "POST", w.root+"/expense-conversions", expenseInput, w.requesterC)["id"]; again != id {
		t.Fatal("expense retry duplicated")
	}
	var expense Expense
	if e := s.db.First(&expense, "id=?", id).Error; e != nil {
		t.Fatal(e)
	}
	var receipts int64
	s.db.Model(&ExpenseReceipt{}).Where("expense_id=?", id).Count(&receipts)
	if expense.Status != "draft" || expense.ReviewedBy != "" || expense.PaidBy != "" || receipts != 1 {
		t.Fatalf("expense auto-advanced %+v receipts=%d", expense, receipts)
	}
	rid := financeOK(t, s, "POST", w.root+"/requests", intakeInput, w.requesterC)["id"].(string)
	// The outsider (in the room) sees neither the expense link nor the intake.
	st, b, body := req(t, s, "GET", w.root+"/expense-links", nil, w.outsiderC)
	if st != 200 || len(b["expenses"].([]any)) != 0 || strings.Contains(body.Body.String(), id) {
		t.Fatal("expense leaked to outsider", body.Body.String())
	}
	st, _, body = req(t, s, "GET", f.base()+"/communication/requests", nil, w.outsiderC)
	if st != 200 || strings.Contains(body.Body.String(), rid) {
		t.Fatal("intake leaked to outsider", st, body.Body.String())
	}
	// Finance (in the room) sees the expense link; the requester too.
	for _, c := range []*http.Cookie{w.financeC, w.requesterC} {
		if l := financeOK(t, s, "GET", w.root+"/expense-links", nil, c)["expenses"].([]any); len(l) != 1 {
			t.Fatal("expense link hidden from its audience", l)
		}
	}
	// Editing the source does not change the published draft.
	financeOK(t, s, "PATCH", w.root+"/messages/"+m["id"].(string), map[string]any{"expectedRevision": 1, "body": "Edited"}, w.requesterC)
	if e := s.db.First(&expense, "id=?", id).Error; e != nil || expense.Status != "draft" || expense.AmountMinor != 4200 {
		t.Fatal("source edit changed the draft", expense)
	}
	financeOK(t, s, "PATCH", w.root+"/messages/"+m["id"].(string), map[string]any{"expectedRevision": 2, "removed": true}, w.requesterC)
	for _, c := range []*http.Cookie{w.financeC, w.requesterC} {
		if links := financeOK(t, s, "GET", w.root+"/expense-links", nil, c)["expenses"].([]any); len(links) != 0 {
			t.Fatal("removed source still exposes an expense in the room", links)
		}
	}
}

// Linked work is filtered by the reader's task access at read time, not at
// creation: the outsider in the room never sees a task it cannot read.
func TestT049RegressionLinkedWorkFilteredAtReadTime(t *testing.T) {
	w := newWorkRegression(t)
	s, f := w.f.s, w.f
	m := sendMessage(t, s, w.requesterC, f.cid, w.room, "read-src", "Work")
	tid := financeOK(t, s, "POST", w.root+"/task-conversions", conversionInput(m, taskBody(w.requester), "read-task"), w.requesterC)["id"].(string)
	if l := financeOK(t, s, "GET", w.root+"/work-links", nil, w.outsiderC)["tasks"].([]any); len(l) != 0 {
		t.Fatal("task leaked to a room member without task access", l)
	}
	if st, _, _ := req(t, s, "GET", w.root+"/work-links/"+tid+"/sources", nil, w.outsiderC); st != 404 {
		t.Fatal("sources of an unreadable task", st)
	}
	// The viewer reads every task but is not in the room: uniform 404.
	if st, _, _ := req(t, s, "GET", w.root+"/work-links", nil, w.viewerC); st != 404 {
		t.Fatal("work links outside the room", st)
	}
	// Removing the source message hides the link.
	financeOK(t, s, "PATCH", w.root+"/messages/"+m["id"].(string), map[string]any{"expectedRevision": 1, "removed": true}, w.requesterC)
	if l := financeOK(t, s, "GET", w.root+"/work-links", nil, w.requesterC)["tasks"].([]any); len(l) != 0 {
		t.Fatal("removed source still links", l)
	}
}
