package platform

import (
	"bytes"
	"encoding/json"
	"gorm.io/gorm"
	"net/http"
	"sort"
	"strings"
	"time"
)

type CommunicationDevice struct {
	ID           string `json:"id" gorm:"primaryKey;size:80"`
	UserID       string `json:"-" gorm:"index"`
	SessionHash  string `json:"-" gorm:"index"`
	Platform     string `json:"platform"`
	Name         string `json:"name"`
	PushProvider string `json:"-"`
	PushToken    string `json:"-"`
	// T030: the native call capability this build declared ('' for older
	// builds, browsers and iOS); see callDeliveryAndroidTelecom.
	CallDelivery string `json:"-" gorm:"size:40;not null;default:''"`
	// What this build can do with an alert ('' for older builds and browsers);
	// see alertDeliveryPreview (migration 125).
	AlertDelivery string `json:"-" gorm:"size:40;not null;default:''"`
	Active        bool   `json:"active"`
	CreatedAt     string `json:"createdAt"`
	LastSeenAt    string `json:"lastSeenAt"`
}

// CommunicationPreference holds the notification settings of one device in one
// company. The kinds of alerts are stored as "off", so a device without a row
// gets them all (migration 119). SoundOff keeps an alert silent. ShowDetails
// lets the device put names and words on the lock screen; they never pass
// through Google or Apple (notification_preview.go).
type CommunicationPreference struct {
	CompanyID    string `gorm:"primaryKey;size:80"`
	DeviceID     string `gorm:"primaryKey;size:80"`
	Muted        bool
	MentionsOnly bool
	Timezone     string
	QuietStart   string
	QuietEnd     string
	CallsOff     bool `gorm:"not null;default:false"`
	MentionsOff  bool `gorm:"not null;default:false"`
	MeetingsOff  bool `gorm:"not null;default:false"`
	WorkOff      bool `gorm:"not null;default:false"`
	SoundOff     bool `gorm:"not null;default:false"`
	ShowDetails  bool `gorm:"not null;default:false"`
}

type devicePreferenceView struct {
	DeviceID     string `json:"deviceId"`
	Muted        bool   `json:"muted"`
	MentionsOnly bool   `json:"mentionsOnly"`
	Timezone     string `json:"timezone"`
	QuietStart   string `json:"quietStart"`
	QuietEnd     string `json:"quietEnd"`
	Calls        bool   `json:"calls"`
	Mentions     bool   `json:"mentions"`
	Meetings     bool   `json:"meetings"`
	Work         bool   `json:"work"`
	Sound        bool   `json:"sound"`
	ShowDetails  bool   `json:"showDetails"`
}

func viewDevicePreference(p CommunicationPreference) devicePreferenceView {
	return devicePreferenceView{DeviceID: p.DeviceID, Muted: p.Muted, MentionsOnly: p.MentionsOnly, Timezone: p.Timezone, QuietStart: p.QuietStart, QuietEnd: p.QuietEnd,
		Calls: !p.CallsOff, Mentions: !p.MentionsOff, Meetings: !p.MeetingsOff, Work: !p.WorkOff, Sound: !p.SoundOff, ShowDetails: p.ShowDetails}
}

// devicePreferenceInput: only the fields that are sent change.
type devicePreferenceInput struct {
	DeviceID     string  `json:"deviceId"` // Accepted and ignored, the path names the device.
	Muted        *bool   `json:"muted"`
	MentionsOnly *bool   `json:"mentionsOnly"`
	Timezone     *string `json:"timezone"`
	QuietStart   *string `json:"quietStart"`
	QuietEnd     *string `json:"quietEnd"`
	Calls        *bool   `json:"calls"`
	Mentions     *bool   `json:"mentions"`
	Meetings     *bool   `json:"meetings"`
	Work         *bool   `json:"work"`
	Sound        *bool   `json:"sound"`
	ShowDetails  *bool   `json:"showDetails"`
}

func (v devicePreferenceInput) apply(p *CommunicationPreference) {
	set := func(to, from *bool) {
		if from != nil {
			*to = *from
		}
	}
	setOff := func(to, on *bool) {
		if on != nil {
			*to = !*on
		}
	}
	set(&p.Muted, v.Muted)
	set(&p.MentionsOnly, v.MentionsOnly)
	set(&p.ShowDetails, v.ShowDetails)
	setOff(&p.CallsOff, v.Calls)
	setOff(&p.MentionsOff, v.Mentions)
	setOff(&p.MeetingsOff, v.Meetings)
	setOff(&p.WorkOff, v.Work)
	setOff(&p.SoundOff, v.Sound)
	// The timezone and the quiet hours are one form. An app from before sends
	// the timezone each time and leaves the hours out to clear them.
	if v.Timezone != nil {
		p.Timezone, p.QuietStart, p.QuietEnd = *v.Timezone, "", ""
	}
	if v.QuietStart != nil {
		p.QuietStart = *v.QuietStart
	}
	if v.QuietEnd != nil {
		p.QuietEnd = *v.QuietEnd
	}
}

func validateDevicePreference(p CommunicationPreference) error {
	if _, e := time.LoadLocation(p.Timezone); e != nil {
		return invalid("Choose an IANA attention timezone.")
	}
	if (p.QuietStart == "") != (p.QuietEnd == "") {
		return invalid("Choose both quiet-hour boundaries or neither.")
	}
	for _, clock := range []string{p.QuietStart, p.QuietEnd} {
		if clock != "" {
			if _, e := time.Parse("15:04", clock); e != nil {
				return invalid("Quiet hours use HH:MM.")
			}
		}
	}
	return nil
}

// loadDevicePreference returns the saved settings of a device, or the defaults
// in the timezone of the company.
func loadDevicePreference(tx *gorm.DB, companyID, deviceID string) (CommunicationPreference, error) {
	var pref CommunicationPreference
	e := tx.First(&pref, "company_id=? AND device_id=?", companyID, deviceID).Error
	if e != gorm.ErrRecordNotFound {
		return pref, e
	}
	var company Company
	if e := tx.Select("id", "timezone").First(&company, "id=?", companyID).Error; e != nil {
		return pref, e
	}
	return CommunicationPreference{CompanyID: companyID, DeviceID: deviceID, Timezone: company.Timezone}, nil
}

// ownDevice finds an active device of the caller's own session. Any other
// device answers like one that does not exist.
func ownDevice(tx *gorm.DB, r *http.Request, userID string) (CommunicationDevice, error) {
	var device CommunicationDevice
	raw, e := sessionToken(r)
	if e != nil {
		return device, e
	}
	e = tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", r.PathValue("device"), userID, hashToken(raw), true).Error
	if e == gorm.ErrRecordNotFound {
		return device, missing()
	}
	return device, e
}

func sessionToken(r *http.Request) (string, error) {
	// Read the page credential after pilot issuance is disabled as well,
	// so rolling back the web service does not switch a browser's actor.
	if page := r.CookiesNamed(pageCookieName); len(page) > 0 {
		if len(page) == 1 && len(page[0].Value) == 64 {
			return page[0].Value, nil
		}
		return "", unauthenticated()
	}
	if cookie, e := r.Cookie(cookieName); e == nil && len(cookie.Value) == 64 {
		return cookie.Value, nil
	}
	if value := r.Header.Get("Authorization"); strings.HasPrefix(value, "Bearer ") && len(value) == 71 {
		return strings.TrimPrefix(value, "Bearer "), nil
	}
	return "", &apiError{401, "unauthenticated", "Please sign in to continue.", nil}
}
func (s *Server) registerDevice(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID     string  `json:"deviceId"`
		Platform     string  `json:"platform"`
		Name         string  `json:"name"`
		PushProvider *string `json:"pushProvider"`
		PushToken    *string `json:"pushToken"`
		// T030: optional; nil keeps the stored capability (older builds never send it).
		CallDelivery *string `json:"callDelivery"`
		// Optional; it belongs to the push token. A build that sends its token
		// without it is an older one and gets the finished alert.
		AlertDelivery *string `json:"alertDelivery"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Platform, "android", "ios", "web") || !clean(input.Name, 120) || (input.PushToken != nil && len(*input.PushToken) > 4096) || (input.PushProvider != nil && !in(*input.PushProvider, "", "fcm", "apns", "webpush")) || (input.PushToken == nil) != (input.PushProvider == nil) {
		return invalid("Choose a device platform, name and optional native push provider.")
	}
	// T026.02: a browser registers its Web Push subscription. It is stored in
	// canonical form, so the same subscription always compares equal.
	if !validCallDelivery(input.Platform, input.CallDelivery) {
		return invalid("This device declared an unknown native call capability.")
	}
	if !validAlertDelivery(input.Platform, input.AlertDelivery) {
		return invalid("This device declared an unknown alert capability.")
	}
	if input.PushProvider != nil && *input.PushProvider == "webpush" && *input.PushToken != "" {
		if input.Platform != "web" {
			return invalid("Web Push is only for browser devices.")
		}
		if s.opts.WebPush == nil {
			return &apiError{Status: 503, Code: "web_push_unavailable", Message: "Browser notifications are not set up on this server."}
		}
		_, canonical, e := s.opts.WebPush.parseSubscription(*input.PushToken)
		if e != nil {
			return invalid("This browser returned an unusable notification subscription.")
		}
		input.PushToken = &canonical
	}
	id := input.DeviceID
	if id == "" {
		id = newID("dev")
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "token_hash=? AND expires_at>?", hash, time.Now().UTC()).Error; e != nil {
			return sessionLookupFailure(e)
		}
		if _, e := fenceSessionUser(tx, session, "SHARE"); e != nil {
			return e
		}
		var existing CommunicationDevice
		e := tx.First(&existing, "id=?", id).Error
		if e == nil && existing.UserID != u.ID {
			return missing()
		}
		if e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		created := existing.CreatedAt
		if created == "" {
			created = nowString()
		}
		provider, token := existing.PushProvider, existing.PushToken
		if input.PushProvider != nil {
			provider, token = *input.PushProvider, *input.PushToken
		}
		delivery := existing.CallDelivery
		if input.CallDelivery != nil {
			delivery = *input.CallDelivery
		}
		if input.Platform != "android" {
			delivery = ""
		}
		alerts := existing.AlertDelivery
		if input.AlertDelivery != nil {
			alerts = *input.AlertDelivery
		} else if input.PushToken != nil || input.Platform != existing.Platform {
			alerts = ""
		}
		if e := tx.Save(&CommunicationDevice{ID: id, UserID: u.ID, SessionHash: hash, Platform: input.Platform, Name: input.Name, PushProvider: provider, PushToken: token, CallDelivery: delivery, AlertDelivery: alerts, Active: true, CreatedAt: created, LastSeenAt: nowString()}).Error; e != nil {
			return e
		}
		// T026.03: a push token belongs to one device registration. When it
		// arrives here (token rotation, reinstall or another account signing in
		// on the same phone), every other registration holding it is retired,
		// so the previous holder can never receive another hint on it.
		if token == "" {
			return nil
		}
		return tx.Model(&CommunicationDevice{}).Where("push_provider=? AND push_token=? AND id<>?", provider, token, id).Update("push_token", "").Error
	})
	if e != nil {
		return e
	}
	push, ring := s.alertSetup(input.Platform)
	return respond(w, 200, map[string]any{"ok": true, "id": id, "push": push, "voip": ring})
}

// alertSetup reports whether this server can send alerts to a platform and, for
// an iPhone, whether it can ring it. Without them the app can tell the person
// that it stays silent, instead of asking for a permission that brings nothing.
func (s *Server) alertSetup(platform string) (push, voip bool) {
	switch platform {
	case "web":
		return s.opts.WebPush != nil, false
	case "ios":
		voip = s.opts.VoIPSender != nil
	}
	switch sender := s.opts.PushSender.(type) {
	case nil:
	case *NativePushProviders:
		push = platform == "android" && sender.FCMToken != nil || platform == "ios" && sender.APNSKey != nil
	default:
		push = true
	}
	return push, voip
}

// readDevicePreferences: GET the notification settings of the caller's device.
func (s *Server) readDevicePreferences(w http.ResponseWriter, r *http.Request) error {
	var pref CommunicationPreference
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		device, e := ownDevice(tx, r, a.UserID)
		if e != nil {
			return e
		}
		pref, e = loadDevicePreference(tx, a.CompanyID, device.ID)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, viewDevicePreference(pref))
}

// devicePreferences: POST changes only the settings that are sent.
func (s *Server) devicePreferences(w http.ResponseWriter, r *http.Request) error {
	var input devicePreferenceInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		// The lock on the device puts two saves at once in a row, so neither
		// loses the field of the other.
		device, e := ownDevice(lockCommunicationRow(tx, "UPDATE"), r, a.UserID)
		if e != nil {
			return e
		}
		pref, e := loadDevicePreference(tx, a.CompanyID, device.ID)
		if e != nil {
			return e
		}
		input.apply(&pref)
		if e := validateDevicePreference(pref); e != nil {
			return e
		}
		return tx.Save(&pref).Error
	})
	if e != nil {
		return e
	}
	return ok(w, "")
}
func (s *Server) communicationInbox(w http.ResponseWriter, r *http.Request) error {
	rows := []struct {
		CommunicationInbox
		Kind      string `json:"kind"`
		CreatedAt string `json:"createdAt"`
		MessageID string `json:"messageId,omitempty"`
	}{}
	e := s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		// The same authority as the notification center and badge (T026).
		query := notificationInboxScope(tx, a.CompanyID, a.UserID).Select("i.*, e.kind AS kind, e.created_at AS created_at, e.message_id AS message_id")
		if e := query.Order("e.created_at DESC,e.id").Limit(100).Scan(&rows).Error; e != nil {
			return e
		}
		ids := []string{}
		for _, row := range rows {
			if row.Kind == "message_created" && row.MessageID != "" {
				ids = append(ids, row.MessageID)
			}
		}
		var mentioned []Message
		if len(ids) != 0 {
			if e := tx.Select("id", "mention_all", "mention_ids").Where("company_id=? AND removed=false AND id IN ?", a.CompanyID, ids).Find(&mentioned).Error; e != nil {
				return e
			}
		}
		mentions := map[string]bool{}
		for _, message := range mentioned {
			mentions[message.ID] = message.MentionAll || in(a.UserID, message.MentionIDs...)
		}
		for i := range rows {
			if rows[i].Kind == "message_created" && mentions[rows[i].MessageID] {
				rows[i].Kind = "message_mention"
			} else {
				rows[i].MessageID = ""
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"events": rows})
}

type nativeLoginCapture struct {
	header http.Header
	body   bytes.Buffer
	status int
}

func (w *nativeLoginCapture) Header() http.Header    { return w.header }
func (w *nativeLoginCapture) WriteHeader(status int) { w.status = status }
func (w *nativeLoginCapture) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = 200
	}
	return w.body.Write(b)
}
func (s *Server) mobileLogin(w http.ResponseWriter, r *http.Request) error {
	capture := &nativeLoginCapture{header: http.Header{}}
	if e := s.login(capture, r); e != nil {
		return e
	}
	if capture.status != 200 {
		return invalid("Native login failed.")
	}
	response := &http.Response{Header: capture.header}
	token := ""
	for _, cookie := range response.Cookies() {
		if cookie.Name == cookieName {
			token = cookie.Value
		}
	}
	var session Session
	if e := json.Unmarshal(capture.body.Bytes(), &session); e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"session": session, "token": token})
}
func (s *Server) deviceRoutes() {
	s.route("POST /api/admin/users/{user}/offboard", s.globalOffboard)
	s.route("POST /api/auth/mobile-login", s.mobileLogin)
	s.route("POST /api/devices", s.registerDevice)
	s.route("GET /api/devices", s.listDevices)
	s.route("POST /api/devices/{device}/revoke", s.revokeDevice)
	s.route("GET /api/companies/{cid}/devices/{device}/preferences", s.readDevicePreferences)
	s.route("POST /api/companies/{cid}/devices/{device}/preferences", s.devicePreferences)
	s.route("POST /api/companies/{cid}/communication/inbox/{event}/ack", s.ackCommunicationInbox)
	s.route("GET /api/companies/{cid}/communication/inbox", s.communicationInbox)
	s.notificationHistoryRoutes()
	s.notificationRoutes()
	s.voipRoutes()
}

func (s *Server) listDevices(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	rows := []CommunicationDevice{}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "token_hash=? AND expires_at>?", hash, time.Now().UTC()).Error; e != nil {
			return sessionLookupFailure(e)
		}
		if _, e := fenceSessionUser(tx, session, "SHARE"); e != nil {
			return e
		}
		return tx.Where("user_id=?", u.ID).Order("created_at,id").Find(&rows).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"devices": rows})
}

// Revoking a lost device revokes its entire bound session, including non-device
// HTTP access. Other sessions and company memberships remain intact.
func (s *Server) revokeDevice(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=?", r.PathValue("device"), u.ID).Error; e != nil {
			return missing()
		}
		keys := []string{hash, device.SessionHash}
		sort.Strings(keys)
		var actorSession SessionRecord
		for i, key := range keys {
			if i > 0 && key == keys[i-1] {
				continue
			}
			var session SessionRecord
			e := lockCommunicationRow(tx, "UPDATE").First(&session, "token_hash=?", key).Error
			if key == hash {
				if e != nil {
					return sessionLookupFailure(e)
				}
				if session.UserID != u.ID || !session.ExpiresAt.After(time.Now().UTC()) {
					return unauthenticated()
				}
			}
			if e != nil && e != gorm.ErrRecordNotFound {
				return e
			}
			if key == hash {
				actorSession = session
			}
		}
		if _, e := fenceSessionUser(tx, actorSession, "UPDATE"); e != nil {
			return e
		}
		if e := revokeSessionCapabilitiesLocked(tx, u.ID, []string{device.SessionHash}, SessionRevocationScope{}); e != nil {
			return e
		}
		var current CommunicationDevice
		if e := lockCommunicationRow(tx, "UPDATE").First(&current, "id=? AND user_id=?", device.ID, u.ID).Error; e != nil {
			return missing()
		}
		// A concurrent registration can bind the device to a new session. Refetch
		// instead of revoking a session we did not lock.
		if current.SessionHash != device.SessionHash {
			return conflict()
		}
		if e := tx.Model(&CommunicationDevice{}).Where("user_id=? AND session_hash=?", u.ID, current.SessionHash).Updates(map[string]any{"active": false, "push_token": "", "call_delivery": ""}).Error; e != nil {
			return e
		}
		return tx.Where("token_hash=? AND user_id=?", current.SessionHash, u.ID).Delete(&SessionRecord{}).Error
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("device"))
}
