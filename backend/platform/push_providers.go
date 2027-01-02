package platform

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type NativePushProviders struct {
	FCMProject   string
	FCMToken     oauth2.TokenSource
	APNSKey      *ecdsa.PrivateKey
	APNSKeyID    string
	APNSTeamID   string
	APNSBundleID string
	APNSSandbox  bool
	client       *http.Client
}

func nativePushFromEnvironment() (PushSender, error) {
	p := &NativePushProviders{client: &http.Client{Timeout: 10 * time.Second}}
	if file := os.Getenv("FCM_SERVICE_ACCOUNT_FILE"); file != "" {
		data, e := os.ReadFile(file)
		if e != nil {
			return nil, e
		}
		var account struct {
			ProjectID string `json:"project_id"`
			TokenURI  string `json:"token_uri"`
		}
		if e := json.Unmarshal(data, &account); e != nil {
			return nil, e
		}
		if !regexp.MustCompile(`^[a-z][a-z0-9-]{4,62}$`).MatchString(account.ProjectID) || account.TokenURI != "https://oauth2.googleapis.com/token" {
			return nil, errors.New("FCM requires a project service account and Google's HTTPS token endpoint")
		}
		config, e := google.JWTConfigFromJSON(data, "https://www.googleapis.com/auth/firebase.messaging")
		if e != nil {
			return nil, e
		}
		p.FCMProject = account.ProjectID
		p.FCMToken = config.TokenSource(context.WithValue(context.Background(), oauth2.HTTPClient, p.client))
	}
	if file := os.Getenv("APNS_AUTH_KEY_FILE"); file != "" {
		data, e := os.ReadFile(file)
		if e != nil {
			return nil, e
		}
		block, _ := pem.Decode(data)
		if block == nil {
			return nil, errors.New("APNs requires a PEM token-signing key")
		}
		key, e := x509.ParsePKCS8PrivateKey(block.Bytes)
		if e != nil {
			return nil, e
		}
		var ok bool
		p.APNSKey, ok = key.(*ecdsa.PrivateKey)
		if !ok || p.APNSKey.Curve != elliptic.P256() {
			return nil, errors.New("APNs requires an ES256 token-signing key")
		}
		p.APNSKeyID = os.Getenv("APNS_KEY_ID")
		p.APNSTeamID = os.Getenv("APNS_TEAM_ID")
		p.APNSBundleID = os.Getenv("APNS_BUNDLE_ID")
		p.APNSSandbox = os.Getenv("APNS_SANDBOX") == "true"
		if !clean(p.APNSKeyID, 64) || !clean(p.APNSTeamID, 64) || !clean(p.APNSBundleID, 200) {
			return nil, errors.New("APNs key, team and native bundle identifiers are required")
		}
	}
	if p.FCMToken == nil && p.APNSKey == nil {
		return nil, nil
	}
	return p, nil
}

// nativePushData is the complete provider-visible custom data: opaque ids only,
// never titles, bodies, amounts, names, item types or source/target ids.
func nativePushData(hint PushHint) (map[string]string, string) {
	if hint.AttentionID != "" {
		return map[string]string{"eventId": hint.EventID, "companyId": hint.CompanyID, "attentionId": hint.AttentionID}, hint.AttentionID
	}
	if hint.CallID != "" {
		return map[string]string{"eventId": hint.EventID, "companyId": hint.CompanyID, "conversationId": hint.ConversationID, "callId": hint.CallID}, hint.CallID
	}
	if in(hint.alertKind, "meeting_reminder", "meeting_lobby", "meeting_invitation") {
		// T036: a reminder collapses only with itself, never with the room.
		return map[string]string{"eventId": hint.EventID, "companyId": hint.CompanyID, "conversationId": hint.ConversationID}, hint.EventID
	}
	return map[string]string{"eventId": hint.EventID, "companyId": hint.CompanyID, "conversationId": hint.ConversationID}, hint.ConversationID
}

// appName is the name of the app in every text of an alert (D-NOTIF-05). Builds
// from before keep the texts of nativePushTitle.
const appName = "Workspace"

// alertDeliveryPreview: this build of the app asks this server for the names
// and words of an alert (GET .../notifications/{event}/preview), so it gets the
// alert as data (Android) or with a type and a mark (iPhone). Every other
// device gets the finished alert.
const alertDeliveryPreview = "preview_v1"

// validAlertDelivery: the capability is optional and only for phones.
func validAlertDelivery(platform string, value *string) bool {
	return value == nil || *value == "" || *value == alertDeliveryPreview && in(platform, "android", "ios")
}

func previewDevice(device CommunicationDevice) bool {
	return device.AlertDelivery == alertDeliveryPreview && in(device.PushProvider, "fcm", "apns")
}

// alertType is the class of an alert, a closed vocabulary. The phone picks the
// buttons, the group and the sound with it.
func alertType(hint PushHint) string {
	switch {
	case hint.CallID != "":
		return "call"
	case hint.AttentionID != "":
		return "work"
	}
	switch hint.alertKind {
	case "message_created", "message_automated", "thread_reply":
		return "message"
	case "message_mention":
		return "mention"
	case eventCallMissed:
		return "missed_call"
	case "meeting_reminder", "meeting_lobby", "meeting_invitation":
		return hint.alertKind
	}
	return "update"
}

// alertSounds: messages, mentions and meetings make a sound on an iPhone, unless
// the person switched it off. An Android phone decides that in its own groups.
func alertSounds(hint PushHint) bool {
	return !hint.silent && in(alertType(hint), "message", "mention", "meeting_reminder", "meeting_lobby", "meeting_invitation")
}

// generalAlertTitle is the short text of an alert without any name or word. It
// is fixed copy and a number, so Google and Apple may see it, and it is what
// stands on the lock screen when details are hidden.
func generalAlertTitle(kind string, count int) string {
	switch kind {
	case "message_created", "message_automated", "thread_reply":
		if count > 1 {
			return fmt.Sprintf("%d new messages", count)
		}
		return "New message"
	case "message_mention":
		return "You were mentioned"
	case eventCallMissed:
		return "Missed call"
	case "incoming_audio_call":
		return "Incoming voice call"
	case "incoming_video_call":
		return "Incoming video call"
	case "meeting_reminder":
		return "Meeting soon"
	case "meeting_lobby":
		return "Someone is waiting to join"
	case "meeting_invitation":
		return "Meeting invitation"
	case "task:assignment":
		return "Task for you"
	case "task:update":
		return "Task update"
	case "task:task_review":
		return "Review needed"
	case "task:deadline":
		return "Task is late soon"
	case "task:blocker":
		return "Task is blocked"
	case "expense:expense_review":
		return "Expense to approve"
	case "expense:expense_payment":
		return "Expense to pay"
	case "report_export:report_ready":
		return "Report is ready"
	case "goal:update":
		return "Goal needs an update"
	case "record:decision":
		return "Your answer is needed"
	case "intake:intake_triage":
		return "New request"
	case "bookmark:saved_reminder":
		return "Saved message reminder"
	case "finance_extraction:receipt_review", "finance_duplicate:duplicate_review", "finance_reconciliation:reconciliation_review":
		return "Finance check needed"
	case "notice:comment":
		return "New comment"
	case "notice:nudge":
		return "Update needed"
	case "notice:review":
		return "Your work was reviewed"
	case "notice:finance":
		return "Your expense was decided"
	case "notice:work_request":
		return "Your request was answered"
	case "notice:" + contentReportKind:
		return "New report to check"
	case "notice:" + contentReportAnswer:
		return "Your report was checked"
	case "notice:account_deleted":
		return "An account was deleted"
	case "notice:" + minutesReadyKind:
		return minutesReadyTitle
	case "notice:" + minutesTextKind:
		return minutesTextTitle
	}
	return "New in " + appName
}

func generalAlertBody() string { return "Open " + appName + " for details." }

// previewPushData is nativePushData for a device that adds the words itself: the
// same ids, the class of the alert, numbers and the settings of the device.
func previewPushData(hint PushHint) (map[string]string, string) {
	data, collapse := nativePushData(hint)
	flag := func(on bool) string {
		if on {
			return "1"
		}
		return "0"
	}
	data["type"], data["v"], data["alertType"] = "alert", "1", alertType(hint)
	data["silent"], data["showDetails"] = flag(hint.silent), flag(hint.showDetails)
	if hint.count > 0 {
		data["count"] = strconv.Itoa(hint.count)
	}
	if hint.missedCallID != "" {
		// Not callId: that key means a call that rings. A missed call is not
		// replaced by the next message of its chat.
		data["missedCallId"], collapse = hint.missedCallID, hint.EventID
	}
	return data, collapse
}

// Alert titles describe the event using fixed copy. Private record content is
// loaded only after the recipient opens Workspace and passes authorization.
// These are the texts of builds from before and of browsers, which compare them.
func nativePushTitle(hint PushHint) string {
	switch hint.alertKind {
	case "message_created":
		return "New chat message"
	case "message_automated":
		return "New automated chat message"
	case "message_mention":
		return "Mentioned in chat"
	case "meeting_reminder":
		return "Meeting reminder"
	case "meeting_lobby":
		return "Someone is waiting in your meeting lobby"
	case "thread_reply":
		return "New reply in a thread you follow"
	case "call_missed":
		return "Missed Workspace call"
	case "incoming_audio_call":
		return "Incoming Workspace voice call"
	case "incoming_video_call":
		return "Incoming Workspace video call"
	case "task:assignment":
		return "Task assigned"
	case "task:update":
		return "Task update"
	case "task:task_review":
		return "Task review requested"
	case "task:deadline":
		return "Task deadline reminder"
	case "task:blocker":
		return "Task blocked"
	case "expense:expense_review":
		return "Expense review requested"
	case "expense:expense_payment":
		return "Expense ready to pay"
	case "report_export:report_ready":
		return "Report ready"
	case "goal:update":
		return "Goal update reminder"
	case "record:decision":
		return "Decision requested"
	case "record:update":
		return "Work record update"
	case "intake:intake_triage":
		return "Request ready for triage"
	case "bookmark:saved_reminder":
		return "Saved message reminder"
	case "finance_extraction:receipt_review", "finance_duplicate:duplicate_review", "finance_reconciliation:reconciliation_review":
		return "Finance review requested"
	case "meeting_invitation":
		return "Meeting invitation"
	case "notice:comment":
		return "New comment"
	case "notice:nudge":
		return "Update requested"
	case "notice:review":
		return "Your work was reviewed"
	case "notice:finance":
		return "Expense decided"
	case "notice:work_request":
		return "Your request was answered"
	case "notice:milestone":
		return "Milestone update"
	case "notice:" + minutesReadyKind:
		return minutesReadyTitle
	case "notice:" + minutesTextKind:
		return minutesTextTitle
	case "notice:recording_expiring":
		return "A recording will be deleted soon"
	case "notice:guide_review":
		return "Guide review requested"
	case "notice:guide_review_due":
		return "Guide review reminder"
	case "notice:guide_returned":
		return "Guide sent back"
	case "notice:guide_published":
		return "Guide published"
	case "notice:" + contentReportKind:
		return "New report to check"
	case "notice:" + contentReportAnswer:
		return "Your report was checked"
	case "notice:account_deleted":
		return "An account was deleted"
	}
	if hint.ConversationID != "" {
		return "Conversation update"
	}
	return "Inbox update"
}

func (p *NativePushProviders) Send(ctx context.Context, device CommunicationDevice, hint PushHint) error {
	// T030: a ring-stop hint exists only as a native data message; it never
	// becomes a visible alert on any other device.
	if hint.callCancel != "" && !nativeCallDevice(device) {
		return ErrPushExpired
	}
	data, collapse := nativePushData(hint)
	alert := map[string]string{"title": nativePushTitle(hint), "body": "Open Workspace for details."}
	general := previewDevice(device)
	if general {
		alert = map[string]string{"title": generalAlertTitle(hint.alertKind, hint.count), "body": generalAlertBody()}
	}
	// A ringing call stays a finished alert for every device without the native
	// call screen; only the other alerts wait for the words.
	preview := general && hint.CallID == ""
	if preview {
		data, collapse = previewPushData(hint)
	}
	var target, bearer string
	var payload any
	headers := map[string]string{}
	expiration := time.Now().Add(time.Minute)
	channel := "schach-updates"
	if hint.CallID != "" {
		if time.Now().After(hint.callExpires) {
			return ErrPushExpired
		}
		expiration = hint.callExpires
		channel = "schach-incoming-calls"
		alert["body"] = "Open Workspace to answer."
		if general {
			alert["body"] = "Open " + appName + " to answer."
		}
	}
	switch device.PushProvider {
	case "fcm":
		if p.FCMToken == nil {
			return errors.New("FCM delivery is not configured")
		}
		token, e := p.FCMToken.Token()
		if e != nil {
			return errors.New("FCM authorization unavailable")
		}
		bearer = token.AccessToken
		target = "https://fcm.googleapis.com/v1/projects/" + p.FCMProject + "/messages:send"
		notification := map[string]any{"channel_id": channel}
		if hint.Badge != nil {
			notification["notification_count"] = *hint.Badge
		}
		android := map[string]any{"collapse_key": collapse, "ttl": "60s", "notification": notification}
		if hint.CallID != "" {
			android["priority"] = "HIGH"
			android["ttl"] = fmt.Sprintf("%ds", max(0, int(time.Until(expiration).Seconds())))
		}
		payload = map[string]any{"message": map[string]any{"token": device.PushToken, "notification": alert, "data": data, "android": android}}
		if preview {
			// Data only, so the app builds the alert itself. title and message are
			// the general text it shows when this server does not answer it.
			data["title"], data["message"] = alert["title"], alert["body"]
			if hint.Badge != nil {
				data["badge"] = strconv.Itoa(*hint.Badge)
			}
			payload = map[string]any{"message": map[string]any{"token": device.PushToken, "data": data, "android": map[string]any{"priority": "HIGH", "collapse_key": collapse, "ttl": "60s"}}}
		}
		// T030: a build with the native call bridge gets a data message only.
		if message := nativeCallFCMMessage(device, hint, expiration); message != nil {
			payload = map[string]any{"message": message}
		}
	case "apns":
		if p.APNSKey == nil {
			return errors.New("APNs delivery is not configured")
		}
		if _, e := hex.DecodeString(device.PushToken); e != nil || len(device.PushToken) != 64 {
			return ErrPushDeviceGone
		}
		header, _ := json.Marshal(map[string]string{"alg": "ES256", "kid": p.APNSKeyID})
		body, _ := json.Marshal(map[string]any{"iss": p.APNSTeamID, "iat": time.Now().Unix()})
		input := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(body)
		hash := sha256.Sum256([]byte(input))
		r, s, e := ecdsa.Sign(rand.Reader, p.APNSKey, hash[:])
		if e != nil {
			return e
		}
		signature := make([]byte, 64)
		r.FillBytes(signature[:32])
		s.FillBytes(signature[32:])
		bearer = input + "." + base64.RawURLEncoding.EncodeToString(signature)
		host := "https://api.push.apple.com"
		if p.APNSSandbox {
			host = "https://api.sandbox.push.apple.com"
		}
		target = host + "/3/device/" + device.PushToken
		// T026.03: the app icon badge is a count only; 0 clears it. Without a
		// known count (attention hints) the icon is left unchanged.
		aps := map[string]any{"alert": alert}
		if hint.Badge != nil {
			aps["badge"] = *hint.Badge
		}
		if hint.CallID != "" || alertSounds(hint) {
			aps["sound"] = "default"
		}
		if preview {
			aps["category"] = alertType(hint)
			if hint.ConversationID != "" {
				aps["thread-id"] = hint.ConversationID
			}
			// The mark lets the app put the words in before the alert shows. With
			// hidden details it is left out, so the words never leave this server.
			if hint.showDetails {
				aps["mutable-content"] = 1
			}
		}
		apns := map[string]any{"aps": aps}
		for k, v := range data {
			apns[k] = v
		}
		payload = apns
		headers["apns-topic"] = p.APNSBundleID
		headers["apns-push-type"] = "alert"
		headers["apns-priority"] = "10"
		headers["apns-expiration"] = fmt.Sprint(expiration.Unix())
		headers["apns-collapse-id"] = collapse
	default:
		return ErrPushDeviceGone
	}
	body, e := json.Marshal(payload)
	if e != nil {
		return e
	}
	request, e := http.NewRequestWithContext(ctx, "POST", target, bytes.NewReader(body))
	if e != nil {
		return e
	}
	request.Header.Set("Authorization", "Bearer "+bearer)
	request.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		request.Header.Set(k, v)
	}
	response, e := p.client.Do(request)
	if e != nil {
		return errors.New("native push transport unavailable")
	}
	defer response.Body.Close()
	body, _ = io.ReadAll(io.LimitReader(response.Body, 8192))
	if response.StatusCode >= 200 && response.StatusCode < 300 {
		return nil
	}
	if device.PushProvider == "apns" {
		var failure struct {
			Reason string `json:"reason"`
		}
		if json.Unmarshal(body, &failure) == nil && in(failure.Reason, "BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic") {
			return ErrPushDeviceGone
		}
	} else if strings.Contains(string(body), `"UNREGISTERED"`) {
		return ErrPushDeviceGone
	}
	return errors.New("native push provider rejected the hint")
}
