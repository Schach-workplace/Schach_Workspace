package platform

import (
	"context"
	"encoding/json"
	"errors"
	"time"
	"unicode/utf8"
)

// T046.02: one draft from a selection of any advertised size.
//
// The local model reads about 7,000 tokens at once, and how many tokens a
// text needs depends on its script. So the selection has one budget in
// characters, which the user sees and the server checks before it accepts
// anything, and the worker gives the model the selection in consecutive
// parts. A part that is still too long is halved. Size alone therefore never
// fails a selection that was accepted.

const (
	// maxRecapCharacters is the budget: the characters of each segment plus
	// one. maxRecapBytes is the same budget for the rare text that needs four
	// bytes a character. Both fit the intelligence runtime's source limits.
	maxRecapCharacters = 19000
	maxRecapBytes      = 60000
	// maxRecapSegmentBytes fits one model call even at a token per byte. The
	// transcript store keeps at most 2,000 characters a segment.
	maxRecapSegmentBytes = 6400
	// recapPartTokens is the estimated size of one part, well under
	// recapInputTokens, which is what the model accepts for a recap.
	recapPartTokens  = 4500
	recapInputTokens = 7168
	recapCallTimeout = 120 * time.Second
	recapJobTimeout  = 12 * time.Minute
	// maxRecapResultBytes leaves room in the 64 KiB result column.
	maxRecapResultBytes = 60000
)

// recapSelectionSize is what the budget counts; the clients count the same.
func recapSelectionSize(segments []TranscriptSegment) (characters, bytes int) {
	for _, seg := range segments {
		characters += utf8.RuneCountInString(seg.Text) + 1
		bytes += len(seg.Text) + 1
	}
	return characters, bytes
}

// recapTokens estimates a text's tokens on the high side: three ASCII
// characters, or half of any other character, per token.
func recapTokens(text string) int {
	ascii, other := 0, 0
	for _, r := range text {
		if r < utf8.RuneSelf {
			ascii++
		} else {
			other++
		}
	}
	return (ascii+2)/3 + 2*other
}

// recapParts cuts the sources into consecutive parts of about one call.
func recapParts(sources []GroundedSource) [][]GroundedSource {
	return recapPartsOf(sources, recapPartTokens)
}

// recapPartsOf cuts the sources into consecutive parts of about max tokens.
func recapPartsOf(sources []GroundedSource, max int) [][]GroundedSource {
	parts := [][]GroundedSource{}
	start, size := 0, 0
	for i, source := range sources {
		tokens := recapTokens(source.Text) + 12
		if i > start && size+tokens > max {
			parts = append(parts, sources[start:i])
			start, size = i, 0
		}
		size += tokens
	}
	return append(parts, sources[start:])
}

// recapDraft is what the model wrote about all parts together. dropped counts
// the entries that were left out because they cite nothing they were shown.
type recapDraft struct {
	claims  []IntelligenceClaim
	items   []IntelligenceRecapItem
	dropped int
}

// askRecapModel gives one part to the local model.
type askRecapModel func(part []GroundedSource) (ProviderOutput, error)

// draftRecapParts drafts each part and joins the answers in order. Each answer
// is checked against its own part: an entry may cite only what the model was
// shown for it. A part that is too long is halved; with halveInvalid a part
// with an unusable answer is halved once as well.
func draftRecapParts(parts [][]GroundedSource, halveInvalid bool, ask askRecapModel) (recapDraft, error) {
	type piece struct {
		sources []GroundedSource
		halved  bool
	}
	draft := recapDraft{}
	waiting := []piece{}
	for _, part := range parts {
		waiting = append(waiting, piece{sources: part})
	}
	for len(waiting) > 0 {
		part := waiting[0]
		waiting = waiting[1:]
		out, e := ask(part.sources)
		answer := recapDraft{}
		if e == nil {
			keys := map[string]bool{}
			for _, source := range part.sources {
				keys[source.Key] = true
			}
			answer.claims, answer.items, answer.dropped, e = validateMeetingRecapOutput(out.Raw, keys)
		}
		var refused *apiError
		if errors.As(e, &refused) && len(part.sources) > 1 {
			tooLong, invalid := refused.Code == "source_too_large", refused.Code == "invalid_output" && halveInvalid && !part.halved
			if tooLong || invalid {
				half := len(part.sources) / 2
				waiting = append([]piece{{part.sources[:half], part.halved || invalid}, {part.sources[half:], part.halved || invalid}}, waiting...)
				continue
			}
		}
		if e != nil {
			return draft, e
		}
		draft.claims, draft.items = append(draft.claims, answer.claims...), append(draft.items, answer.items...)
		draft.dropped += answer.dropped
	}
	return draft, nil
}

// generateMeetingRecap drafts the selection of a person.
func (s *Server) generateMeetingRecap(ctx context.Context, job IntelligenceJob, manifest SourceManifest) (IntelligenceResult, error) {
	result := IntelligenceResult{SchemaVersion: 1, Operation: meetingRecapOperation, SourceSetHash: manifest.SourceSetHash, Limitations: []string{"Generated content can be wrong. Citations identify provenance and do not prove a claim."}}
	sources := recapGroundedSources(recapManifestSegments(manifest))
	if len(sources) == 0 {
		return result, intelligenceError(403, "source_unavailable")
	}
	timeout := recapCallTimeout
	if c := s.opts.Intelligence; c.SummaryTimeout > 0 && c.SummaryTimeout < timeout {
		timeout = c.SummaryTimeout
	}
	draft, e := draftRecapParts(recapParts(sources), false, func(part []GroundedSource) (ProviderOutput, error) {
		call, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		return s.opts.Intelligence.Summary.Generate(call, GroundedInput{Operation: meetingRecapOperation, Sources: part, Language: job.Selection.Language, Facts: DeterministicFacts{}})
	})
	result.Claims, result.RecapItems, result.Dropped = draft.claims, draft.items, draft.dropped
	if e != nil {
		return result, e
	}
	if len(result.Claims) == 0 {
		return result, intelligenceError(422, "invalid_output")
	}
	return trimRecapResult(result)
}

// trimRecapResult keeps the draft within what a review may hold and what the
// result column stores. What is left out is counted, and the reviewer is told.
func trimRecapResult(result IntelligenceResult) (IntelligenceResult, error) {
	if extra := len(result.Claims) - maxRecapSummary; extra > 0 {
		result.Claims, result.Dropped = result.Claims[:maxRecapSummary], result.Dropped+extra
	}
	if extra := len(result.RecapItems) - maxRecapItems; extra > 0 {
		result.RecapItems, result.Dropped = result.RecapItems[:maxRecapItems], result.Dropped+extra
	}
	for {
		raw, e := json.Marshal(result)
		if e != nil {
			return result, e
		}
		if len(raw) <= maxRecapResultBytes {
			return result, nil
		}
		if n := len(result.RecapItems); n > 0 && n >= len(result.Claims) {
			result.RecapItems = result.RecapItems[:n-1]
		} else if n := len(result.Claims); n > 1 {
			result.Claims = result.Claims[:n-1]
		} else {
			return result, intelligenceError(422, "invalid_output")
		}
		result.Dropped++
	}
}
