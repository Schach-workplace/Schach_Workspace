package platform

import (
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"
)

func TestNotificationHistoryUsesAuthorizedCountAndReadCutoff(t *testing.T) {
	f := newWorkRequestFixture(t)
	path := "/api/companies/" + f.cid
	recipient := f.ids["planner@example.com"]
	created := time.Now().UTC().Add(-time.Minute).Truncate(time.Second).Format(time.RFC3339Nano)
	rows := make([]Notification, 0, 503)
	for i := 0; i < 501; i++ {
		rows = append(rows, Notification{ID: fmt.Sprintf("history-%03d", i), CompanyID: f.cid, UserID: recipient, CreatedAt: created})
	}
	rows = append(rows,
		Notification{ID: "hidden-task", CompanyID: f.cid, UserID: recipient, TaskID: "missing-task", CreatedAt: nowString()},
		Notification{ID: "another-recipient", CompanyID: f.cid, UserID: f.ids["engineer@example.com"], CreatedAt: nowString()},
		Notification{ID: "future-update", CompanyID: f.cid, UserID: recipient, CreatedAt: time.Now().UTC().Add(time.Hour).Format(time.RFC3339Nano)},
	)
	if err := f.s.db.CreateInBatches(&rows, 50).Error; err != nil {
		t.Fatal(err)
	}
	status, data, _ := req(t, f.s, "GET", path+"/bootstrap", nil, f.planner)
	if status != 200 || data["notificationTotal"] != float64(501) || data["notificationUnread"] != float64(501) || len(data["notifications"].([]any)) != 500 {
		t.Fatalf("incorrect count or legacy projection: %d total %v unread %v", status, data["notificationTotal"], data["notificationUnread"])
	}

	status, page, _ := req(t, f.s, "GET", path+"/notifications?limit=100&filter=unread", nil, f.planner)
	if status != 200 {
		t.Fatal(status, page)
	}
	snapshot := page["snapshot"].(string)
	if err := f.s.db.Create(&Notification{ID: "arrived-after-snapshot", CompanyID: f.cid, UserID: recipient, CreatedAt: nowString()}).Error; err != nil {
		t.Fatal(err)
	}
	seen := 0
	for {
		for _, v := range page["items"].([]any) {
			if id := v.(map[string]any)["id"]; id != rows[500-seen].ID {
				t.Fatalf("incorrect paging at %d: %v", seen, id)
			}
			seen++
		}
		if page["nextCursor"] == "" {
			break
		}
		query := url.Values{"limit": {"100"}, "filter": {"unread"}, "snapshot": {snapshot}, "cursor": {page["nextCursor"].(string)}}
		status, page, _ = req(t, f.s, "GET", path+"/notifications?"+query.Encode(), nil, f.planner)
		if status != 200 {
			t.Fatal(status, page)
		}
	}
	if seen != 501 {
		t.Fatal("incorrect history count", seen)
	}
	body := map[string]any{"ids": []string{}, "through": snapshot}
	if status, _, _ := req(t, f.s, "POST", path+"/notifications/read", body, f.engineer); status != http.StatusUnprocessableEntity {
		t.Fatal("another user reused the snapshot", status)
	}
	if status, data, _ := req(t, f.s, "POST", path+"/notifications/read", body, f.planner); status != http.StatusOK {
		t.Fatal(status, data)
	}
	status, data, _ = req(t, f.s, "GET", path+"/bootstrap", nil, f.planner)
	if status != 200 || data["notificationUnread"] != float64(1) {
		t.Fatal("the newly arrived notification must stay unread", status, data["notificationUnread"])
	}
	var hidden Notification
	if err := f.s.db.First(&hidden, "id = ?", "hidden-task").Error; err != nil || hidden.Read {
		t.Fatal("the scoped bulk mutation changed a hidden notification", err)
	}
	var future Notification
	if err := f.s.db.First(&future, "id = ?", "future-update").Error; err != nil || future.Read {
		t.Fatal("the scoped bulk mutation changed a future notification", err)
	}
}
