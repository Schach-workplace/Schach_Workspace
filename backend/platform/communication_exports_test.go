package platform

import (
	"strings"
	"testing"
)

func TestSelectedExportIsCurrentOwnerOnlyAndAuditedPrivately(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	allowPublication(t, s, c, cid, conv)
	m := sendMessage(t, s, mc, cid, conv, "export", "Selected private content")
	body := map[string]any{"expectedPolicyVersion": 2, "messageIds": []string{m["id"].(string)}, "purpose": "Authorized selected record copy", "acknowledgedIndependentCopy": true}
	root := "/api/companies/" + cid + "/conversations/" + conv + "/exports"
	if st, _, _ := req(t, s, "POST", root, body, mc); st != 403 {
		t.Fatal("member transcript export", st)
	}
	result := financeOK(t, s, "POST", root, body, c)
	if len(result["messages"].([]any)) != 1 {
		t.Fatal(result)
	}
	var audit CommunicationExportAudit
	if e := s.db.First(&audit, "company_id=? AND conversation_id=?", cid, conv).Error; e != nil || audit.ActorID != owner {
		t.Fatal("missing private export audit", e)
	}
	var broad []Activity
	s.db.Where("company_id=?", cid).Find(&broad)
	for _, a := range broad {
		if strings.Contains(a.Detail, "Selected private content") {
			t.Fatal("private export in broad activity")
		}
	}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+conv+"/members", map[string]any{"expectedVersion": 2, "userId": uid, "active": false, "role": "member"}, c)
	if st, _, _ := req(t, s, "POST", root, body, mc); st != 404 {
		t.Fatal("revoked export", st)
	}
}

func TestRetryableSelectedExportPinsReviewedRevisionsAndReusesAudit(t *testing.T) {
	s, c, cid, owner, uid, member := conversationFixture(t)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	allowPublication(t, s, c, cid, conv)
	message := sendMessage(t, s, member, cid, conv, "selected", "Reviewed text")
	sendMessage(t, s, member, cid, conv, "unselected", "Unselected private text")
	id := message["id"].(string)
	root := "/api/companies/" + cid + "/conversations/" + conv
	body := map[string]any{
		"expectedPolicyVersion": 2, "messageIds": []string{id}, "messageRevisions": map[string]int64{id: 1},
		"purpose": "Reviewed selection", "acknowledgedIndependentCopy": true, "retryKey": "mobile-export",
	}
	draft := financeOK(t, s, "POST", root+"/exports", body, c)
	replay := financeOK(t, s, "POST", root+"/exports", body, c)
	rows := replay["messages"].([]any)
	if replay["auditId"] != draft["auditId"] || replay["exportedAt"] != draft["exportedAt"] ||
		len(rows) != 1 || rows[0].(map[string]any)["body"] != "Reviewed text" {
		t.Fatal("export replay changed outcome", replay)
	}
	body["purpose"] = "A different selection intent"
	if st, _, _ := req(t, s, "POST", root+"/exports", body, c); st != 409 {
		t.Fatal("modified export reused retry key", st)
	}
	body["purpose"] = "Reviewed selection"
	financeOK(t, s, "PATCH", root+"/messages/"+id, map[string]any{"expectedRevision": 1, "body": "Edited after review"}, member)
	if st, _, _ := req(t, s, "POST", root+"/exports", body, c); st != 409 {
		t.Fatal("stale reviewed revision was exported", st)
	}
	var count int64
	if err := s.db.Model(&CommunicationExportAudit{}).Where("conversation_id=?", conv).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("export retry or rejection created another audit", count, err)
	}
}

func TestPublishedWorkBriefingDoesNotHarvestPrivateMessages(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	conv := newConversation(t, s, mc, cid, []string{uid}, "group")
	sendMessage(t, s, mc, cid, conv, "private", "Do not harvest this private briefing")
	_ = createTask(t, s, c, cid, taskBody(owner))
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/communication/briefing", nil, c)
	if st != 200 || b["visibleTaskCount"] != float64(1) || strings.Contains(w.Body.String(), conv) || strings.Contains(w.Body.String(), "harvest") {
		t.Fatal("briefing leaks or omits visible work", st, w.Body.String())
	}
}
