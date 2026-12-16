package platform

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"schach.local/workspace/backend/migrations"
)

func TestOnlineFailureMessageSeparatesViolationsFromUnfinishedWork(t *testing.T) {
	violation := errors.Join(fmt.Errorf("build index x (re-run to resume): boom"), &migrations.ConstraintViolation{Table: "messages", Name: "messages_format_check", Err: errors.New("check violated")})
	if got := onlineFailureMessage(violation); !strings.Contains(got, "violating rows") || strings.Contains(got, "indexes are missing") {
		t.Fatal(got)
	}
	if got := onlineFailureMessage(errors.New("lock timeout")); !strings.Contains(got, "not finished") || strings.Contains(got, "violating") {
		t.Fatal(got)
	}
}
