package migrations

import (
	"io/fs"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var (
	lineComment = regexp.MustCompile(`--[^\n]*`)
	whitespace  = regexp.MustCompile(`\s+`)
	dollarTag   = regexp.MustCompile(`^\w*$`)
	// identPattern matches an identifier, quoted or not, optionally
	// schema-qualified.
	identPattern = `((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)`
	alterTableRe = regexp.MustCompile(`(?i)^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?` + identPattern + ` (.*)$`)
	notValidRe   = regexp.MustCompile(`(?i)^ADD CONSTRAINT ` + identPattern + ` .* NOT VALID$`)
)

// AlterTable splits "ALTER TABLE [IF EXISTS] [ONLY] t a1, a2" into the
// unquoted table name and its actions (split on top-level commas).
func AlterTable(stmt string) (table string, actions []string, ok bool) {
	m := alterTableRe.FindStringSubmatch(stmt)
	if m == nil {
		return "", nil, false
	}
	return Identifier(m[1]), splitTopLevel(m[2]), true
}

// splitTopLevel splits on commas outside parentheses and quotes.
func splitTopLevel(s string) []string {
	parts, depth, quote, start := []string{}, 0, byte(0), 0
	for i := 0; i < len(s); i++ {
		switch c := s[i]; {
		case quote != 0:
			if c == quote {
				quote = 0
			}
		case c == '\'' || c == '"':
			quote = c
		case c == '(':
			depth++
		case c == ')':
			depth--
		case c == ',' && depth == 0:
			parts = append(parts, strings.TrimSpace(s[start:i]))
			start = i + 1
		}
	}
	return append(parts, strings.TrimSpace(s[start:]))
}

// Statements splits SQL into statements on semicolons outside quotes,
// quoted identifiers and dollar quotes, with line comments removed and
// whitespace collapsed to single spaces.
func Statements(sql string) []string {
	sql = lineComment.ReplaceAllString(sql, "")
	out, current := []string{}, strings.Builder{}
	flush := func() {
		if s := strings.TrimSpace(whitespace.ReplaceAllString(current.String(), " ")); s != "" {
			out = append(out, s)
		}
		current.Reset()
	}
	quote, dollar := byte(0), ""
	for i := 0; i < len(sql); i++ {
		c := sql[i]
		switch {
		case dollar != "":
			if strings.HasPrefix(sql[i:], dollar) {
				current.WriteString(dollar)
				i += len(dollar) - 1
				dollar = ""
				continue
			}
		case quote != 0:
			if c == quote {
				quote = 0
			}
		case c == '\'' || c == '"':
			quote = c
		case c == '$':
			if end := strings.IndexByte(sql[i+1:], '$'); end >= 0 && dollarTag.MatchString(sql[i+1:i+1+end]) {
				dollar = sql[i : i+end+2]
				current.WriteString(dollar)
				i += end + 1
				continue
			}
		case c == ';':
			flush()
			continue
		}
		current.WriteByte(c)
	}
	flush()
	return out
}

// Identifier returns the unquoted last part of a possibly schema-qualified,
// possibly quoted name: `public."Messages"` -> `Messages`.
func Identifier(raw string) string {
	raw = strings.TrimSpace(raw)
	if i := strings.LastIndex(raw, "."); i >= 0 && strings.Count(raw[:i], `"`)%2 == 0 {
		raw = raw[i+1:]
	}
	return strings.Trim(raw, `"`)
}

// NotValidConstraints lists every constraint an up file adds NOT VALID, as
// the OnlineConstraint that must register it, in version order.
func NotValidConstraints(fsys fs.FS) ([]OnlineConstraint, error) {
	names, e := fs.Glob(fsys, "*.up.sql")
	if e != nil {
		return nil, e
	}
	out := []OnlineConstraint{}
	for _, file := range names {
		version, e := strconv.Atoi(strings.SplitN(file, "_", 2)[0])
		if e != nil {
			continue
		}
		data, e := fs.ReadFile(fsys, file)
		if e != nil {
			return nil, e
		}
		for _, stmt := range Statements(string(data)) {
			table, actions, ok := AlterTable(stmt)
			if !ok {
				continue
			}
			for _, action := range actions {
				if m := notValidRe.FindStringSubmatch(action); m != nil {
					out = append(out, OnlineConstraint{Version: version, Table: table, Name: Identifier(m[1])})
				}
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Version < out[j].Version })
	return out, nil
}

// UnregisteredNotValid lists the NOT VALID constraints of fsys that registry
// does not validate with the same version, table and name.
func UnregisteredNotValid(fsys fs.FS, registry []OnlineConstraint) ([]OnlineConstraint, error) {
	declared, e := NotValidConstraints(fsys)
	if e != nil {
		return nil, e
	}
	// Keyed by the whole entry: a later migration may add a constraint of the
	// same name again (T051's 99 replaces the job check of 81), and each
	// declaration needs its own entry.
	known := map[OnlineConstraint]bool{}
	for _, c := range registry {
		known[c] = true
	}
	missing := []OnlineConstraint{}
	for _, c := range declared {
		if !known[c] {
			missing = append(missing, c)
		}
	}
	return missing, nil
}
