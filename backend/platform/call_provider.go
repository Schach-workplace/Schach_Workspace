package platform

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type liveKitClaims struct {
	Issuer    string         `json:"iss"`
	Subject   string         `json:"sub"`
	NotBefore int64          `json:"nbf"`
	Expires   int64          `json:"exp"`
	JWTID     string         `json:"jti"`
	Metadata  string         `json:"metadata"`
	Video     map[string]any `json:"video"`
	// Name is the participant's display name (T037: a guest's, labelled
	// "(guest)"); member grants leave it empty.
	Name string `json:"name,omitempty"`
}

func signCallToken(claims liveKitClaims, secret string) (string, error) {
	body, e := json.Marshal(claims)
	if e != nil {
		return "", e
	}
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	input := header + "." + base64.RawURLEncoding.EncodeToString(body)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(input))
	return input + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

// verifyHS256 checks an HS256 JWT signed with the provider secret and returns
// its decoded claims payload.
func verifyHS256(token, secret string) ([]byte, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 || len(token) > 10000 {
		return nil, false
	}
	signature, e := base64.RawURLEncoding.DecodeString(parts[2])
	if e != nil {
		return nil, false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(parts[0] + "." + parts[1]))
	if !hmac.Equal(signature, mac.Sum(nil)) {
		return nil, false
	}
	header, e := base64.RawURLEncoding.DecodeString(parts[0])
	if e != nil {
		return nil, false
	}
	var algorithm struct {
		Algorithm string `json:"alg"`
	}
	if json.Unmarshal(header, &algorithm) != nil || algorithm.Algorithm != "HS256" {
		return nil, false
	}
	body, e := base64.RawURLEncoding.DecodeString(parts[1])
	if e != nil {
		return nil, false
	}
	return body, true
}
func parseCallToken(token, secret, issuer string) (liveKitClaims, error) {
	var claims liveKitClaims
	body, valid := verifyHS256(token, secret)
	if !valid || json.Unmarshal(body, &claims) != nil || claims.Issuer != issuer || claims.Expires <= time.Now().Unix() || claims.NotBefore > time.Now().Unix() {
		return claims, denied()
	}
	return claims, nil
}
func (s *Server) liveKitAdmin(ctx context.Context, operation string, body map[string]string) error {
	fields := make(map[string]any, len(body))
	for k, v := range body {
		fields[k] = v
	}
	_, e := s.liveKitRoomService(ctx, operation, fields)
	return e
}

// liveKitRoomOccupancy reports how many participants the provider currently
// holds in a room. A room the provider does not know is empty. Any other
// failure is returned so callers never infer emptiness from an outage.
func (s *Server) liveKitRoomOccupancy(ctx context.Context, room string) (int, error) {
	listed, e := s.liveKitRoomParticipants(ctx, room)
	return liveKitHumanCount(listed), e
}

// liveKitRoomParticipants lists a room's participants, with the same rules.
func (s *Server) liveKitRoomParticipants(ctx context.Context, room string) ([]liveKitParticipant, error) {
	data, e := s.liveKitRoomService(ctx, "ListParticipants", map[string]any{"room": room})
	if e != nil {
		return nil, e
	}
	if len(data) == 0 {
		return nil, nil
	}
	var listed struct {
		Participants []liveKitParticipant `json:"participants"`
	}
	if e := json.Unmarshal(data, &listed); e != nil {
		return nil, errors.New("call provider occupancy unreadable")
	}
	return listed.Participants, nil
}

// liveKitParticipant is the part of a provider ParticipantInfo occupancy
// needs. Kind is the protojson enum: a name or a number.
type liveKitParticipant struct {
	Identity string `json:"identity"`
	Kind     any    `json:"kind"`
}

// liveKitHumanCount counts the people in a room (T028, E015): standard and
// SIP participants. Egress recorders, ingress and agents are not humans and
// never keep an empty call alive.
func liveKitHumanCount(participants []liveKitParticipant) int {
	n := 0
	for _, p := range participants {
		switch kind := p.Kind.(type) {
		case nil:
			n++
		case string:
			if in(kind, "", "STANDARD", "SIP") {
				n++
			}
		case float64:
			if kind == 0 || kind == 3 {
				n++
			}
		}
	}
	return n
}

// liveKitRoomService calls a server-only Twirp RoomService operation and
// returns its response body; a provider not_found answer yields an empty body.
func (s *Server) liveKitRoomService(ctx context.Context, operation string, body map[string]any) ([]byte, error) {
	target, e := url.Parse(s.opts.LiveKitURL)
	if e != nil {
		return nil, e
	}
	target.Path = "/twirp/livekit.RoomService/" + operation
	grants := map[string]any{"room": body["room"]}
	switch operation {
	case "RemoveParticipant", "ListParticipants", "UpdateParticipant": // UpdateParticipant: T039 moderation.
		grants["roomAdmin"] = true
	case "DeleteRoom":
		grants["roomCreate"] = true // Required by LiveKit; server-only, never a participant token.
	default:
		return nil, errors.New("unsupported call provider operation")
	}
	token, e := signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: "schach-server", NotBefore: time.Now().Unix() - 1, Expires: time.Now().Unix() + 60, Video: grants}, s.opts.LiveKitAPISecret)
	if e != nil {
		return nil, e
	}
	data, e := json.Marshal(body)
	if e != nil {
		return nil, e
	}
	request, e := http.NewRequestWithContext(ctx, "POST", target.String(), strings.NewReader(string(data)))
	if e != nil {
		return nil, e
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response, e := (&http.Client{Timeout: 10 * time.Second}).Do(request)
	if e != nil {
		return nil, e
	}
	defer response.Body.Close()
	data, _ = io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode == 404 {
		var failure struct {
			Code string `json:"code"`
		}
		if json.Unmarshal(data, &failure) == nil && failure.Code == "not_found" {
			return nil, nil
		}
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, errors.New("call provider operation failed")
	}
	return data, nil
}
