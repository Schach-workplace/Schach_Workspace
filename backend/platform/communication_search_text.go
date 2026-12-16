package platform

import (
	"regexp"
	"strings"
	"unicode"

	"gorm.io/gorm"
)

// Connect 2.0 T023.01: the text a message is found by.
//
// The index holds the words of the message's plain text (T021
// messagePlainText semantics), never its markup: lowercased runs of letters,
// combining marks and digits, joined by single spaces. The words of
// messagePlainText(body) equal the words of the source body once hidden
// controls are removed and, for rich messages, the code-fence lines are
// dropped: every other marker (**, _, ~~, `, >, list bullets, [label](url))
// is punctuation, and link labels, targets, mentions and code keep their
// source characters. TestSearchTokensMatchSharedPlainText checks this
// against the T021 corpus words computed by the shared TypeScript parser
// (shared/communication/search.golden.json), and shared/communication/search.ts
// uses the same word rule for highlighting.
//
// PostgreSQL indexes to_tsvector('simple', search_text); since search_text
// is already a list of words, the database parser and this tokenizer agree,
// and a query term t matches as the prefix t:*. The SQLite fallback matches
// the same words with LIKE '% t%' over ' ' || search_text.
const (
	searchMaxTerms     = 8
	searchMaxTermRunes = 100
	searchMaxQuery     = 200
)

var (
	searchFenceOpen  = regexp.MustCompile("^```[A-Za-z0-9_+.#-]{0,20}[ \t]*$")
	searchFenceClose = regexp.MustCompile("^```[ \t]*$")
)

func searchWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsMark(r) || unicode.IsNumber(r)
}

// searchTokens splits text into lowercased words (at most
// searchMaxTermRunes runes each, the same bound as the shared client rule).
func searchTokens(text string) []string {
	out := []string{}
	word := []rune{}
	flush := func() {
		if len(word) > 0 {
			if len(word) > searchMaxTermRunes {
				word = word[:searchMaxTermRunes]
			}
			out = append(out, strings.ToLower(string(word)))
			word = word[:0]
		}
	}
	for _, r := range text {
		if searchWordRune(r) {
			word = append(word, r)
		} else {
			flush()
		}
	}
	flush()
	return out
}

// messageSearchSource is the body reduced to what messagePlainText keeps,
// as far as words are concerned: hidden controls removed (every format, as
// sanitizeRichInput does) and, for rich messages, the fence lines of code
// blocks dropped (their content stays).
func messageSearchSource(format, body string) string {
	body = strings.Map(func(r rune) rune {
		if richTextForbidden(r) {
			return -1
		}
		return r
	}, body)
	body = strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n")
	if format != richTextFormat {
		return body
	}
	lines := strings.Split(body, "\n")
	kept := make([]string, 0, len(lines))
	for i := 0; i < len(lines); i++ {
		if !searchFenceOpen.MatchString(lines[i]) {
			kept = append(kept, lines[i])
			continue
		}
		j := i + 1
		for j < len(lines) && !searchFenceClose.MatchString(lines[j]) {
			kept = append(kept, lines[j])
			j++
		}
		i = j // the closing fence (or the end) is skipped by the loop
	}
	return strings.Join(kept, "\n")
}

// messageSearchText is the indexed text of a message: empty once it is
// removed or its content purged, so a tombstone is never found.
func messageSearchText(format, body string, removed bool) string {
	if removed {
		return ""
	}
	return strings.Join(searchTokens(messageSearchSource(format, body)), " ")
}

// BeforeSave keeps search_text in step with the body in the same statement
// as every message create and save (send, edit, removal, media, fixtures),
// so an edit re-indexes and a removal unindexes in the same transaction,
// without a database trigger. Map updates (retention) set search_text
// explicitly; a hook on an empty model (tx.Model(&Message{})) does nothing.
func (m *Message) BeforeSave(*gorm.DB) error {
	if m.ID == "" {
		return nil
	}
	m.SearchText = messageSearchText(m.Format, m.Body, m.Removed || m.ContentPurged)
	return nil
}
