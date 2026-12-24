package platform

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

// inboxItemsOf reads the open Inbox and returns the items of one source.
func inboxItemsOf(t *testing.T, s *Server, cid, source string, c *http.Cookie) []map[string]any {
	t.Helper()
	found := []map[string]any{}
	for _, raw := range financeOK(t, s, "GET", "/api/companies/"+cid+"/attention?limit=100", nil, c)["items"].([]any) {
		if item := raw.(map[string]any); item["sourceId"] == source {
			found = append(found, item)
		}
	}
	return found
}

// otherCompany makes a second company of the founder.
func otherCompany(t *testing.T, s *Server, c *http.Cookie) string {
	t.Helper()
	return financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Other company", "slug": "other-inbox", "timezone": "UTC", "color": "#6366F1"}, c)["id"].(string)
}

// M5-T12.1: the amount is in the review item, and only an approver gets it.
func TestMobileInboxExpenseAmount(t *testing.T) {
	f := newFinanceFixture(t)
	sender, _ := f.person(t, "inbox-sender@example.com", "member", f.department)
	finance, _ := f.person(t, "inbox-finance@example.com", "finance", "")
	head, _ := f.person(t, "inbox-head@example.com", "head", f.department)
	sales := financeOK(t, f.s, "POST", f.base()+"/departments", map[string]any{"name": "Sales", "headId": "", "color": "#22C55E", "description": ""}, f.cookie)["id"].(string)
	salesHead, salesHeadID := f.person(t, "inbox-sales@example.com", "head", sales)
	other := otherCompany(t, f.s, f.cookie)
	expense := f.addExpense(t, 1250000, sender)
	path := f.base() + "/expenses/" + expense + "/transition"
	financeOK(t, f.s, "POST", path, map[string]any{"version": 1, "action": "submit"}, sender)
	// The same request again is refused and makes no second item.
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"version": 1, "action": "submit"}, sender); st != 409 {
		t.Fatal("repeated submit", st)
	}
	for name, c := range map[string]*http.Cookie{"founder": f.cookie, "finance": finance, "head": head} {
		items := inboxItemsOf(t, f.s, f.cid, expense, c)
		if len(items) != 1 || items[0]["kind"] != "expense_review" || items[0]["summary"] != "INR 12500.00" || items[0]["title"] != "Project materials" || items[0]["canDecide"] != true {
			t.Fatalf("%s: %v", name, items)
		}
	}
	// The sender may read the expense but has nothing to decide.
	if items := inboxItemsOf(t, f.s, f.cid, expense, sender); len(items) != 0 {
		t.Fatalf("sender: %v", items)
	}
	// A wrong row for a person without the right gives away nothing.
	var membership Membership
	if e := f.db.First(&membership, "company_id=? AND user_id=?", f.cid, salesHeadID).Error; e != nil {
		t.Fatal(e)
	}
	planted := AttentionItem{ID: "planted-review", CompanyID: f.cid, RecipientID: salesHeadID, MembershipEpoch: membership.AccessEpoch, SourceKind: "expense", SourceID: expense, SourceRevision: 2, OccurrenceKey: "planted", Kind: "expense_review", State: "open", Version: 1, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}
	if e := f.db.Create(&planted).Error; e != nil {
		t.Fatal(e)
	}
	for _, url := range []string{f.base() + "/attention/planted-review", f.base() + "/attention?count=true"} {
		st, b, w := req(t, f.s, "GET", url, nil, salesHead)
		if strings.Contains(w.Body.String(), "12500") || strings.HasSuffix(url, "planted-review") && st != 404 || st == 200 && b["openCount"] != float64(0) {
			t.Fatalf("amount for a head of another department: %s %d %s", url, st, w.Body.String())
		}
	}
	// Another company of the same approver does not show it, and its address
	// does not open it.
	if items := inboxItemsOf(t, f.s, other, expense, f.cookie); len(items) != 0 {
		t.Fatalf("other company: %v", items)
	}
	id := inboxItemsOf(t, f.s, f.cid, expense, f.cookie)[0]["id"].(string)
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+other+"/attention/"+id, nil, f.cookie); st != 404 {
		t.Fatal("item opened in another company", st)
	}
}

// M5-T12.5: an approved expense asks the people who can pay it, and the items
// close when it is paid or cancelled.
func TestMobileInboxExpensePayment(t *testing.T) {
	f := newFinanceFixture(t)
	f.addBudget(t, 10000000, "active")
	sender, _ := f.person(t, "pay-sender@example.com", "member", f.department)
	approver, _ := f.person(t, "pay-approver@example.com", "finance", "")
	payer, _ := f.person(t, "pay-payer@example.com", "finance", "")
	head, headID := f.person(t, "pay-head@example.com", "head", f.department)
	other := otherCompany(t, f.s, f.cookie)
	waiting := func(step, expense string, want int) {
		t.Helper()
		for name, c := range map[string]*http.Cookie{"founder": f.cookie, "payer": payer} {
			items := inboxItemsOf(t, f.s, f.cid, expense, c)
			if len(items) != want {
				t.Fatalf("%s: %s has %v, want %d", step, name, items, want)
			}
			if want == 1 && (items[0]["kind"] != "expense_payment" || items[0]["summary"] != "INR 12500.00" || items[0]["canDecide"] != true || items[0]["sourceKind"] != "expense") {
				t.Fatalf("%s: %s has %v", step, name, items)
			}
		}
		// Not the approver, because others can pay. Not the sender and not the
		// head, who may not record a payment.
		for name, c := range map[string]*http.Cookie{"approver": approver, "sender": sender, "head": head} {
			if items := inboxItemsOf(t, f.s, f.cid, expense, c); len(items) != 0 {
				t.Fatalf("%s: %s has %v", step, name, items)
			}
		}
	}
	approved := func() (string, string) {
		t.Helper()
		expense := f.addExpense(t, 1250000, sender)
		path := f.base() + "/expenses/" + expense + "/transition"
		financeOK(t, f.s, "POST", path, map[string]any{"version": 1, "action": "submit"}, sender)
		financeOK(t, f.s, "POST", path, map[string]any{"version": 2, "action": "approve"}, approver)
		return expense, path
	}
	expense, path := approved()
	waiting("approved", expense, 1)
	// The same approval again and a repair pass make no second item.
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"version": 2, "action": "approve"}, approver); st != 409 {
		t.Fatal("repeated approval", st)
	}
	if _, e := f.s.ReconcileAttention(t.Context(), f.cid, "expense:", 100); e != nil {
		t.Fatal(e)
	}
	waiting("repeated", expense, 1)
	// The filter Decisions only, which Home uses too, shows it.
	found := false
	for _, raw := range financeOK(t, f.s, "GET", f.base()+"/attention?state=open&decisionsOnly=true&limit=100", nil, payer)["items"].([]any) {
		found = found || raw.(map[string]any)["sourceId"] == expense
	}
	if !found {
		t.Fatal("Decisions only hides the payment")
	}
	// A wrong row for a person who may not pay gives away nothing.
	var membership Membership
	if e := f.db.First(&membership, "company_id=? AND user_id=?", f.cid, headID).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.db.Create(&AttentionItem{ID: "planted-payment", CompanyID: f.cid, RecipientID: headID, MembershipEpoch: membership.AccessEpoch, SourceKind: "expense", SourceID: expense, SourceRevision: 3, OccurrenceKey: "planted", Kind: "expense_payment", State: "open", Version: 1, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	if st, _, w := req(t, f.s, "GET", f.base()+"/attention/planted-payment", nil, head); st != 404 || strings.Contains(w.Body.String(), "12500") {
		t.Fatal("payment item for a head", st, w.Body.String())
	}
	waiting("planted", expense, 1)
	// Another company of the same person does not show it.
	if items := inboxItemsOf(t, f.s, other, expense, f.cookie); len(items) != 0 {
		t.Fatalf("other company: %v", items)
	}
	id := inboxItemsOf(t, f.s, f.cid, expense, f.cookie)[0]["id"].(string)
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+other+"/attention/"+id, nil, f.cookie); st != 404 {
		t.Fatal("item opened in another company", st)
	}
	closed := func(step, expense string) {
		t.Helper()
		waiting(step, expense, 0)
		var open int64
		if e := f.db.Model(&AttentionItem{}).Where("source_id=? AND kind='expense_payment' AND state='open'", expense).Count(&open).Error; e != nil || open != 0 {
			t.Fatal(step, "open rows", open, e)
		}
	}
	financeOK(t, f.s, "POST", path, map[string]any{"version": 3, "action": "pay", "paidDate": f.today, "paymentMethod": "bank_transfer", "paymentReference": "BANK-INBOX"}, payer)
	closed("paid", expense)
	expense, path = approved()
	waiting("second expense", expense, 1)
	financeOK(t, f.s, "POST", path, map[string]any{"version": 3, "action": "void", "note": "Order cancelled before any payment"}, approver)
	closed("cancelled", expense)
	if title := nativePushTitle(PushHint{AttentionID: "item", alertKind: "expense:expense_payment"}); title != "Expense ready to pay" {
		t.Fatal(title)
	}
}

// M5-T12.5: the approver is asked only when nobody else can pay.
func TestMobileInboxPaymentApproverRule(t *testing.T) {
	f := newFinanceFixture(t)
	f.addBudget(t, 10000000, "active")
	approver, _ := f.person(t, "alone-approver@example.com", "finance", "")
	approved := func() string {
		t.Helper()
		// The founder sends it, and a sender never pays the own expense.
		expense := f.addExpense(t, 1250000, f.cookie)
		path := f.base() + "/expenses/" + expense + "/transition"
		financeOK(t, f.s, "POST", path, map[string]any{"version": 1, "action": "submit"}, f.cookie)
		financeOK(t, f.s, "POST", path, map[string]any{"version": 2, "action": "approve"}, approver)
		if items := inboxItemsOf(t, f.s, f.cid, expense, f.cookie); len(items) != 0 {
			t.Fatalf("the sender is asked to pay: %v", items)
		}
		return expense
	}
	if items := inboxItemsOf(t, f.s, f.cid, approved(), approver); len(items) != 1 || items[0]["kind"] != "expense_payment" {
		t.Fatalf("nobody else can pay: %v", items)
	}
	second, _ := f.person(t, "alone-second@example.com", "finance", "")
	expense := approved()
	if items := inboxItemsOf(t, f.s, f.cid, expense, approver); len(items) != 0 {
		t.Fatalf("the approver is asked although another person can pay: %v", items)
	}
	if items := inboxItemsOf(t, f.s, f.cid, expense, second); len(items) != 1 || items[0]["kind"] != "expense_payment" {
		t.Fatalf("second payer: %v", items)
	}
}

// Migration 117 is the same file for both migration owners.
func TestMobileInboxPaymentMigrationMirror(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "117_mobile_expense_payment." + direction + ".sql"
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
}

// M5-T12.2: the number of open items that are not snoozed, only on request.
func TestMobileInboxOpenCount(t *testing.T) {
	s, c, cid, uid, task := attentionFixture(t)
	path := "/api/companies/" + cid + "/attention"
	count := func(query string) float64 {
		t.Helper()
		n, found := financeOK(t, s, "GET", path+"?count=true"+query, nil, c)["openCount"].(float64)
		if !found {
			t.Fatal("no openCount")
		}
		return n
	}
	// Without the option the answer has the same fields as before.
	before := financeOK(t, s, "GET", path, nil, c)
	if len(before) != 4 {
		t.Fatalf("old answer changed: %v", before)
	}
	for _, field := range []string{"items", "cursor", "hasMore", "readBasis"} {
		if _, found := before[field]; !found {
			t.Fatal("missing old field", field)
		}
	}
	start := float64(len(before["items"].([]any)))
	if start < 1 || count("") != start {
		t.Fatalf("count %v, listed %v", count(""), start)
	}
	// The number is for the whole Inbox: more than one batch, any page or filter.
	now := time.Now().UTC()
	for range 120 {
		row := AttentionItem{ID: newID("counted"), CompanyID: cid, RecipientID: uid, SourceKind: "task", SourceID: task, OccurrenceKey: newID("occurrence"), Kind: "update", State: "open", Version: 1, CreatedAt: now, UpdatedAt: now}
		if e := s.db.Create(&row).Error; e != nil {
			t.Fatal(e)
		}
	}
	// An item whose source the person may not read is never counted.
	if e := s.db.Create(&AttentionItem{ID: "hidden-source", CompanyID: cid, RecipientID: uid, SourceKind: "task", SourceID: "no-such-task", OccurrenceKey: "hidden", Kind: "update", State: "open", Version: 1, CreatedAt: now, UpdatedAt: now}).Error; e != nil {
		t.Fatal(e)
	}
	for _, query := range []string{"", "&limit=1", "&state=resolved", "&decisionsOnly=true"} {
		if n := count(query); n != start+120 {
			t.Fatalf("count with %q: %v, want %v", query, n, start+120)
		}
	}
	// Snoozed items wait and are not counted; a snooze that is over counts.
	financeOK(t, s, "POST", path+"/attention-test/transition", map[string]any{"expectedVersion": 1, "retryKey": "count-snooze", "action": "snooze", "snoozedUntil": now.Add(time.Hour).Format(time.RFC3339)}, c)
	if n := count(""); n != start+119 {
		t.Fatal("snoozed item counted", n)
	}
	if e := s.db.Model(&AttentionItem{}).Where("id=?", "attention-test").Update("snoozed_until", now.Add(-time.Hour)).Error; e != nil {
		t.Fatal(e)
	}
	if n := count(""); n != start+120 {
		t.Fatal("item not back after its snooze", n)
	}
	// Removing it, also with a repeated request, counts down once.
	for range 2 {
		financeOK(t, s, "POST", path+"/attention-test/transition", map[string]any{"expectedVersion": 2, "retryKey": "count-resolve", "action": "resolve", "reason": "Seen"}, c)
	}
	if n := count(""); n != start+119 {
		t.Fatal("resolved item counted", n)
	}
	if st, _, _ := req(t, s, "GET", path+"?count=maybe", nil, c); st != 422 {
		t.Fatal("unknown count option", st)
	}
	// Everybody has their own number, and each company its own.
	addPerson(t, s, c, cid, "inbox-count@example.com", "member")
	member := login(t, s, "inbox-count@example.com")
	if n := financeOK(t, s, "GET", path+"?count=true", nil, member)["openCount"]; n != float64(0) {
		t.Fatal("count of another person", n)
	}
	other := otherCompany(t, s, c)
	if n := financeOK(t, s, "GET", "/api/companies/"+other+"/attention?count=true", nil, c)["openCount"]; n != float64(0) {
		t.Fatal("count across companies", n)
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+other+"/attention?count=true", nil, member); st != 403 {
		t.Fatal("count in a company without membership", st)
	}
}

// M5-T12.3: a chat update names its sender by id.
func TestMobileInboxChatSender(t *testing.T) {
	f := newNotifyFixture(t)
	center := "/api/companies/" + f.cid + "/communication/notifications"
	addPerson(t, f.s, f.owner, f.cid, "inbox-outsider@example.com", "member")
	outsider := login(t, f.s, "inbox-outsider@example.com")
	other := otherCompany(t, f.s, f.owner)
	f.post(map[string]any{"clientMessageId": "sender-1", "body": "@member", "mentionIds": []string{f.memberID}})
	// A second delivery run makes no second item.
	f.deliver()
	f.deliver()
	items := financeOK(t, f.s, "GET", center, nil, f.member)["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["senderId"] != f.ownerID || items[0].(map[string]any)["reason"] != reasonMention {
		t.Fatalf("member items %v", items)
	}
	// Not for the person who wrote it, nor for somebody outside the room.
	for name, c := range map[string]*http.Cookie{"sender": f.owner, "outsider": outsider} {
		if items := financeOK(t, f.s, "GET", center, nil, c)["items"].([]any); len(items) != 0 {
			t.Fatalf("%s items %v", name, items)
		}
	}
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+other+"/communication/notifications", nil, f.member); st == 200 {
		t.Fatal("updates of a company without membership")
	}
	// Calls and meetings carry no sender, so the old answer stays the same.
	raw, e := json.Marshal(notificationItem{EventID: "e", Reason: reasonCall})
	if e != nil || strings.Contains(string(raw), "senderId") {
		t.Fatal(string(raw), e)
	}
	// After leaving the room the update and its sender are gone.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": conversationVersionOf(t, f.s, f.cid, f.room), "userId": f.memberID, "role": "member", "active": false}, f.owner)
	if items := financeOK(t, f.s, "GET", center, nil, f.member)["items"].([]any); len(items) != 0 {
		t.Fatalf("items after leaving %v", items)
	}
}

// M5-T12.4: a blocked task is told once to the people who can help.
func TestMobileInboxBlockedTask(t *testing.T) {
	f := newFinanceFixture(t)
	owner, ownerID := f.person(t, "blocked-owner@example.com", "member", f.department)
	_, reviewerID := f.person(t, "blocked-reviewer@example.com", "member", "")
	head, headID := f.person(t, "blocked-head@example.com", "head", f.department)
	colleague, colleagueID := f.person(t, "blocked-colleague@example.com", "member", f.department)
	sales := financeOK(t, f.s, "POST", f.base()+"/departments", map[string]any{"name": "Sales", "headId": "", "color": "#22C55E", "description": ""}, f.cookie)["id"].(string)
	_, salesHeadID := f.person(t, "blocked-sales@example.com", "head", sales)
	other := otherCompany(t, f.s, f.cookie)
	body := taskBody(ownerID)
	body["reviewerId"] = reviewerID
	body["departmentId"] = f.department
	id := createTask(t, f.s, f.cookie, f.cid, body)
	path := f.base() + "/tasks/" + id
	told := func(step string, founder, reviewer, departmentHead int64) {
		t.Helper()
		for _, person := range []struct {
			name, uid string
			want      int64
		}{
			{"founder", f.uid, founder}, {"reviewer", reviewerID, reviewer}, {"head", headID, departmentHead},
			{"owner", ownerID, 0}, {"colleague", colleagueID, 0}, {"head of sales", salesHeadID, 0},
		} {
			var n int64
			if e := f.db.Model(&Notification{}).Where("company_id=? AND task_id=? AND user_id=? AND kind=?", f.cid, id, person.uid, "blocker").Count(&n).Error; e != nil {
				t.Fatal(e)
			}
			if n != person.want {
				t.Fatalf("%s: %s was told %d times, want %d", step, person.name, n, person.want)
			}
		}
	}
	nameHead := func(head string) {
		t.Helper()
		if e := f.db.Model(&Department{}).Where("id=?", f.department).Update("head_id", head).Error; e != nil {
			t.Fatal(e)
		}
	}
	// A person who may not read the task cannot block it, and nobody is told.
	if st, _, _ := req(t, f.s, "PATCH", path, map[string]any{"version": 1, "status": "blocked", "blockerReason": "Not my task"}, colleague); st != 404 {
		t.Fatal("colleague blocked the task", st)
	}
	told("refused", 0, 0, 0)
	block := map[string]any{"version": 1, "status": "blocked", "blockerReason": "Drawing is missing"}
	financeOK(t, f.s, "PATCH", path, block, owner)
	told("blocked by the owner", 1, 1, 1)
	// The same request again, and an edit of the blocked task, tell nobody.
	if st, _, _ := req(t, f.s, "PATCH", path, block, owner); st != 409 {
		t.Fatal("repeated request", st)
	}
	financeOK(t, f.s, "PATCH", path, map[string]any{"version": 2, "blockerReason": "Drawing is still missing"}, owner)
	told("edited while blocked", 1, 1, 1)
	// The update opens the task and names the person.
	var update map[string]any
	for _, raw := range financeOK(t, f.s, "GET", f.base()+"/notifications?filter=unread", nil, head)["items"].([]any) {
		if n := raw.(map[string]any); n["kind"] == "blocker" {
			update = n
		}
	}
	if update == nil || update["title"] != "Task blocked" || update["taskId"] != id || !strings.Contains(update["body"].(string), "marked") || !strings.Contains(update["body"].(string), "A concrete delivery") {
		t.Fatalf("update of the head: %v", update)
	}
	// The owner still has one blocker item, as before.
	blockers := 0
	for _, item := range inboxItemsOf(t, f.s, f.cid, id, owner) {
		if item["kind"] == "blocker" {
			blockers++
		}
	}
	if blockers != 1 {
		t.Fatal("blocker items of the owner", blockers)
	}
	// Blocked again later is a new event. The founder caused it and is not told.
	nameHead(headID)
	financeOK(t, f.s, "PATCH", path, map[string]any{"version": 3, "status": "in_progress"}, owner)
	financeOK(t, f.s, "PATCH", path, map[string]any{"version": 4, "status": "blocked", "blockerReason": "Lift is broken"}, f.cookie)
	told("blocked by the founder", 1, 2, 2)
	// A named head who may not read the task is not told about it.
	nameHead(colleagueID)
	financeOK(t, f.s, "PATCH", path, map[string]any{"version": 5, "status": "in_progress"}, owner)
	financeOK(t, f.s, "PATCH", path, map[string]any{"version": 6, "status": "blocked", "blockerReason": "Lift is broken again"}, owner)
	told("head without the right", 2, 3, 2)
	var elsewhere int64
	if e := f.db.Model(&Notification{}).Where("company_id=?", other).Count(&elsewhere).Error; e != nil || elsewhere != 0 {
		t.Fatal("told in another company", elsewhere, e)
	}
}
