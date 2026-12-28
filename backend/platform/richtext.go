package platform

import (
	"net/http"
	"strings"

	"gorm.io/gorm"
)

// Connect 2.0 T021.01: message formats. The body always holds the readable
// source, so a client that does not know a format shows it as plain text.
// "" is legacy plain text; richTextFormat is the shared safe subset parsed
// and rendered by shared/communication/richText.ts (never as HTML). The
// server validates what it can check without rendering: the format name,
// the size bounds and the absence of hidden controls in rich messages.
// TestRichTextCorpusMatchesServerValidation runs the shared adversarial
// corpus against validateMessageContent, and the client mirrors this rule in
// messageBodyProblem, so both sides give the same verdict.
const richTextFormat = "connect.rich.v1"

// richTextMaxLines bounds the line count of a rich message.
const richTextMaxLines = 1000

// messageFormats are the accepted values of a message's format.
var messageFormats = []string{"", richTextFormat}

// richTextForbiddenRanges are refused in rich messages and removed by every
// client before display: C0 controls except tab, line feed and carriage
// return; DEL and C1 controls; the Arabic letter mark and the left-to-right
// and right-to-left marks; bidi embeddings, overrides and isolates (Trojan
// Source); interlinear annotation controls.
var richTextForbiddenRanges = [][2]rune{
	{0x0000, 0x0008}, {0x000B, 0x000C}, {0x000E, 0x001F}, {0x007F, 0x009F},
	{0x061C, 0x061C}, {0x200E, 0x200F}, {0x202A, 0x202E}, {0x2066, 0x2069}, {0xFFF9, 0xFFFB},
}

func richTextForbidden(r rune) bool {
	for _, span := range richTextForbiddenRanges {
		if r >= span[0] && r <= span[1] {
			return true
		}
	}
	return false
}

// validateMessageContent checks a body for its format. Legacy plain text
// keeps exactly the previous rule.
func validateMessageContent(format, body string) error {
	if !in(format, messageFormats...) {
		return invalid("Unsupported message format.")
	}
	if e := validateMessageBody(body); e != nil {
		return e
	}
	if format != richTextFormat {
		return nil
	}
	for _, r := range body {
		if richTextForbidden(r) {
			return invalid("Remove hidden control characters from the message.")
		}
	}
	normalized := strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n")
	if strings.Count(normalized, "\n")+1 > richTextMaxLines {
		return invalid("Messages can have at most 1,000 lines.")
	}
	return nil
}

// connectCapabilities is the explicit capability negotiation of T021: a
// client sends `format` only after this lists it (the JSON decoder refuses
// unknown fields, so an older server would reject it). It never grants
// access; outside the company it answers not_found like every room read.
func (s *Server) connectCapabilities(w http.ResponseWriter, r *http.Request) error {
	var release map[string]any
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		release = s.releaseCapability(tx, a.CompanyID, requestClientCapability(r))
		release["realtimeV2"] = release["enabled"] == true && !s.realtime.cfg.Disabled
		return nil
	}); e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	return respond(w, 200, map[string]any{
		"messageFormats":           []string{richTextFormat},
		"messageBodyMaxCharacters": 10000,
		"richTextMaxLines":         richTextMaxLines,
		// T024.02 (additive): where clients may keep drafts and queued sends.
		"offlineStorage": offlineStoragePolicy(s.opts),
		// T027 (additive): scheduled send and forwarding are offered; URL
		// previews (F038) are not (no safe fetcher is configured).
		"scheduledSend": true,
		"forwarding":    true,
		"urlPreviews":   false,
		// T056 (additive): whether this tenant is in the Connect 2.0 release
		// cohort. Older clients ignore it; the server enforces the gate.
		"release": release,
	})
}

// offlineStoragePolicy is "memory" only when the deployment asked for it;
// clients treat a missing field (an older server) as memory too.
func offlineStoragePolicy(options Options) string {
	if options.OfflineStorage == "memory" {
		return "memory"
	}
	return "device"
}

func (s *Server) messageFormatRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/capabilities", s.connectCapabilities)
}
