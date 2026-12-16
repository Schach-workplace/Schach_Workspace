package platform

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
)

// Connect 2.0 T048.02: shared boards and notes (channel knowledge tabs).
//
// A board belongs to one room and is read and written only through that
// room's scope (withCommunicationRead / the write boundary), so every
// session, company, membership, epoch, ban and archive rule of the room
// applies to it on every request; an outsider gets the room's uniform 404.
// A board is current room state, like the room topic, not history: every
// person who can currently read the room (not a preview-only non-member of a
// from_join channel) sees every board of it, and editing needs the room's
// posting right (canPost).
//
// Convergence: the server orders every accepted op batch into a gapless
// board revision. Each element carries its own version, and an op names the
// version it was based on. Ops on different elements merge whatever board
// revision the client started from; an op on an element that changed since
// the client saw it is a conflict, and the whole batch is refused (409
// board_conflict) with the current state of the conflicting elements, so the
// client rebases and resends. A delete is final (an edit of a deleted
// element is a conflict), a repeated delete and an edit that changes nothing
// are no-ops. Clients that apply the accepted batches in revision order (or
// reload "changes since") therefore converge on the server's state. A CRDT
// would make concurrent edits of one element merge without a round trip;
// see the T048 evidence for when that is worth it.

// Size bounds. Oversized input is refused before anything is written: a
// request body over boardMaxRequestBytes or a board whose element data would
// exceed boardMaxPayloadBytes with 413 board_payload_too_large; too many ops
// in a batch, elements, tombstones or boards with 422 board_limit.
var (
	boardMaxElements     = 2000
	boardMaxRows         = 10000
	boardMaxPayloadBytes = 1 << 20
	boardMaxPerRoom      = 50
	// boardKeepRevisions: the op ledger (idempotent replay) keeps the last
	// revisions of a board; older rows are pruned as the board advances.
	// Convergence does not need them ("changes since" reads the elements),
	// only the replay of a lost answer does, and an answer is retried within
	// seconds. A retry older than this is re-validated like a new batch: its
	// stale base versions conflict and the client rebases.
	boardKeepRevisions int64 = 1000
	boardPruneEvery    int64 = 50
)

const (
	boardMaxOpsPerBatch  = 100
	boardMaxRequestBytes = 256 << 10
	boardMaxElementBytes = 16 << 10
	boardMaxTextRunes    = 4000
	boardMaxPoints       = 400
	boardCoordLimit      = 100000
	boardMaxTitleRunes   = 120
	// boardMaxChanges: a "changes since" answer larger than this asks the
	// client to reload the snapshot instead.
	boardMaxChanges = 1000
)

type ConnectBoard struct {
	ID             string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string `json:"-" gorm:"size:80;index:connect_boards_room,priority:1;uniqueIndex:connect_boards_client,priority:1"`
	ConversationID string `json:"conversationId" gorm:"size:80;index:connect_boards_room,priority:2"`
	Kind           string `json:"kind" gorm:"size:20"`
	Title          string `json:"title" gorm:"size:120"`
	Revision       int64  `json:"revision"`
	ElementCount   int    `json:"elementCount"`
	RowCount       int    `json:"-"`
	PayloadBytes   int    `json:"-"`
	CreatedBy      string `json:"createdBy" gorm:"size:80;uniqueIndex:connect_boards_client,priority:2"`
	UpdatedBy      string `json:"updatedBy" gorm:"size:80"`
	ClientBoardID  string `json:"-" gorm:"size:100;uniqueIndex:connect_boards_client,priority:3"`
	RequestHash    string `json:"-" gorm:"size:64"`
	CreatedAt      string `json:"createdAt"`
	UpdatedAt      string `json:"updatedAt"`
}

type ConnectBoardElement struct {
	BoardID         string `gorm:"primaryKey;size:80;index:connect_board_elements_changes,priority:1"`
	ElementID       string `gorm:"primaryKey;size:80"`
	CompanyID       string `gorm:"size:80;index:connect_board_elements_company"`
	Kind            string `gorm:"size:20"`
	Data            string
	Version         int64
	Deleted         bool   `gorm:"not null;default:false"`
	UpdatedBy       string `gorm:"size:80"`
	UpdatedRevision int64  `gorm:"index:connect_board_elements_changes,priority:2"`
	UpdatedAt       string
}

type ConnectBoardRevision struct {
	BoardID     string `gorm:"primaryKey;size:80;uniqueIndex:connect_board_revisions_client,priority:1"`
	Revision    int64  `gorm:"primaryKey"`
	CompanyID   string `gorm:"size:80;index:connect_board_revisions_company"`
	UserID      string `gorm:"size:80;uniqueIndex:connect_board_revisions_client,priority:2"`
	ClientOpID  string `gorm:"size:100;uniqueIndex:connect_board_revisions_client,priority:3"`
	RequestHash string `gorm:"size:64"`
	ElementIDs  string
	CreatedAt   string
}

// boardElementView is an element as clients see it. A tombstone has
// deleted=true and empty data.
type boardElementView struct {
	ID              string          `json:"id"`
	Kind            string          `json:"kind"`
	Version         int64           `json:"version"`
	Deleted         bool            `json:"deleted"`
	Data            json.RawMessage `json:"data"`
	UpdatedBy       string          `json:"updatedBy"`
	UpdatedRevision int64           `json:"updatedRevision"`
	UpdatedAt       string          `json:"updatedAt"`
}

func (e ConnectBoardElement) view() boardElementView {
	data := json.RawMessage(e.Data)
	if e.Deleted || len(data) == 0 {
		data = json.RawMessage("{}")
	}
	return boardElementView{ID: e.ElementID, Kind: e.Kind, Version: e.Version, Deleted: e.Deleted, Data: data, UpdatedBy: e.UpdatedBy, UpdatedRevision: e.UpdatedRevision, UpdatedAt: e.UpdatedAt}
}

// boardOrderKey is the element's "order" (notes block order, board
// z-order); elements without one sort first. Ties break by ID, so every
// client renders the same sequence.
func boardOrderKey(e ConnectBoardElement) string {
	var data struct {
		Order string `json:"order"`
	}
	_ = json.Unmarshal([]byte(e.Data), &data)
	return data.Order
}

func sortBoardElements(rows []ConnectBoardElement) {
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := boardOrderKey(rows[i]), boardOrderKey(rows[j])
		if a != b {
			return a < b
		}
		return rows[i].ElementID < rows[j].ElementID
	})
}

func boardViews(rows []ConnectBoardElement) []boardElementView {
	out := make([]boardElementView, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.view())
	}
	return out
}

var (
	boardIDPattern    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
	boardOrderPattern = regexp.MustCompile(`^[0-9a-z]{1,64}$`)
	boardColorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	boardColors       = []string{"yellow", "orange", "red", "pink", "purple", "blue", "green", "gray"}
	boardBlockStyles  = []string{"p", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "code"}
)

// boardKindKeys lists the data keys each element kind accepts.
var boardKindKeys = map[string][]string{
	"sticky":  {"x", "y", "w", "h", "text", "color", "order"},
	"text":    {"x", "y", "w", "h", "text", "color", "order"},
	"rect":    {"x", "y", "w", "h", "text", "color", "order"},
	"ellipse": {"x", "y", "w", "h", "text", "color", "order"},
	"line":    {"x", "y", "points", "color", "order"},
	"block":   {"order", "style", "text", "checked"},
}

func boardKindAllowed(boardKind, elementKind string) bool {
	if boardKind == "notes" {
		return elementKind == "block"
	}
	_, ok := boardKindKeys[elementKind]
	return ok && elementKind != "block"
}

func boardLimit(message string) error {
	return &apiError{Status: 422, Code: "board_limit", Message: message}
}

func boardTooLarge(message string) error {
	return &apiError{Status: 413, Code: "board_payload_too_large", Message: message}
}

func boardNumber(raw json.RawMessage, low, high float64) (float64, bool) {
	var v float64
	if json.Unmarshal(raw, &v) != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < low || v > high {
		return 0, false
	}
	return v, true
}

func boardText(v string) bool {
	if !utf8.ValidString(v) || utf8.RuneCountInString(v) > boardMaxTextRunes {
		return false
	}
	for _, r := range v {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return false
		}
	}
	return true
}

// boardValue validates one data value of an element kind and returns its
// canonical form.
func boardValue(kind, key string, raw json.RawMessage) (any, error) {
	if !in(key, boardKindKeys[kind]...) {
		return nil, invalid("A " + kind + " has no property " + strconv.Quote(key) + ".")
	}
	bad := invalid("The " + key + " of a " + kind + " is not valid.")
	switch key {
	case "x", "y":
		if v, ok := boardNumber(raw, -boardCoordLimit, boardCoordLimit); ok {
			return v, nil
		}
	case "w", "h":
		if v, ok := boardNumber(raw, 0, boardCoordLimit); ok {
			return v, nil
		}
	case "text":
		var v string
		if json.Unmarshal(raw, &v) == nil {
			if !boardText(v) {
				return nil, invalid("Text allows up to " + strconv.Itoa(boardMaxTextRunes) + " characters, without control characters.")
			}
			return v, nil
		}
	case "color":
		var v string
		if json.Unmarshal(raw, &v) == nil && (in(v, boardColors...) || boardColorPattern.MatchString(v)) {
			return v, nil
		}
	case "order":
		var v string
		if json.Unmarshal(raw, &v) == nil && boardOrderPattern.MatchString(v) {
			return v, nil
		}
	case "style":
		var v string
		if json.Unmarshal(raw, &v) == nil && in(v, boardBlockStyles...) {
			return v, nil
		}
	case "checked":
		var v bool
		if json.Unmarshal(raw, &v) == nil {
			return v, nil
		}
	case "points":
		var values []json.RawMessage
		if json.Unmarshal(raw, &values) == nil && len(values) <= boardMaxPoints {
			out := make([]float64, 0, len(values))
			for _, value := range values {
				v, ok := boardNumber(value, -boardCoordLimit, boardCoordLimit)
				if !ok {
					return nil, bad
				}
				out = append(out, v)
			}
			return out, nil
		}
	}
	return nil, bad
}

type boardOpInput struct {
	Op          string                     `json:"op"`
	ID          string                     `json:"id"`
	Kind        string                     `json:"kind,omitempty"`
	BaseVersion int64                      `json:"baseVersion"`
	Data        map[string]json.RawMessage `json:"data,omitempty"`
}

type boardBatchInput struct {
	ClientOpID string         `json:"clientOpId"`
	Ops        []boardOpInput `json:"ops"`
}

// validateBoardBatch checks everything that does not need the stored board.
func validateBoardBatch(input boardBatchInput) error {
	if input.ClientOpID == "" || len(input.ClientOpID) > 100 || !boardIDPattern.MatchString(input.ClientOpID) {
		return invalid("Send a clientOpId of 1 to 100 letters, digits, '-' or '_'.")
	}
	if len(input.Ops) == 0 {
		return invalid("Send at least one op.")
	}
	if len(input.Ops) > boardMaxOpsPerBatch {
		return boardLimit("A batch allows up to " + strconv.Itoa(boardMaxOpsPerBatch) + " ops.")
	}
	for _, op := range input.Ops {
		if !boardIDPattern.MatchString(op.ID) {
			return invalid("Element IDs are 1 to 80 letters, digits, '-' or '_'.")
		}
		if op.BaseVersion < 0 {
			return invalid("baseVersion cannot be negative.")
		}
		switch op.Op {
		case "set":
			if op.Kind != "" {
				if _, ok := boardKindKeys[op.Kind]; !ok {
					return invalid("Unknown element kind.")
				}
			}
		case "delete":
			if op.Kind != "" || len(op.Data) > 0 {
				return invalid("A delete carries no kind or data.")
			}
		default:
			return invalid("An op is \"set\" or \"delete\".")
		}
	}
	return nil
}

// boardConflict is the 409 answer to a batch with stale ops.
type boardConflict struct {
	revision  int64
	conflicts []map[string]any
}

func (c *boardConflict) Error() string { return "board_conflict" }

// boardPermissions: edit follows the posting rule, export needs a room that
// is not archived, manage (a room owner or moderator who can participate)
// deletes any board or export; a creator deletes their own board while they
// can edit, and their own export while they can read it.
func boardPermissions(a *conversationScope) map[string]bool {
	return map[string]bool{"edit": a.canPost(), "export": !a.Conversation.Archived, "manage": boardManager(a)}
}

func boardManager(a *conversationScope) bool { return a.canManage() && a.canParticipate() }

// scopedBoard loads a board of the scope's room. A preview-only non-member
// of a from_join channel reads nothing of it.
func scopedBoard(tx *gorm.DB, a *conversationScope, id string, lock string) (ConnectBoard, error) {
	var b ConnectBoard
	if a.previewOnly() || !boardIDPattern.MatchString(id) {
		return b, missing()
	}
	e := lockCommunicationRow(tx, lock).Where("company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, id).First(&b).Error
	if e == gorm.ErrRecordNotFound {
		return b, missing()
	}
	return b, e
}

func boardTitle(v string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" || !boardText(v) || utf8.RuneCountInString(v) > boardMaxTitleRunes || strings.ContainsAny(v, "\n\t") {
		return "", invalid("A title has 1 to " + strconv.Itoa(boardMaxTitleRunes) + " characters on one line.")
	}
	return v, nil
}

func (s *Server) listBoards(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if a.previewOnly() {
			return missing()
		}
		boards := []ConnectBoard{}
		if e := tx.Where("company_id=? AND conversation_id=?", a.CompanyID, a.Conversation.ID).Order("created_at, id").Limit(boardMaxPerRoom * 2).Find(&boards).Error; e != nil {
			return e
		}
		out = map[string]any{"boards": boards, "permissions": boardPermissions(a)}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) createBoard(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ClientBoardID string `json:"clientBoardId"`
		Kind          string `json:"kind"`
		Title         string `json:"title"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !boardIDPattern.MatchString(input.ClientBoardID) || len(input.ClientBoardID) > 100 {
		return invalid("Send a clientBoardId of 1 to 100 letters, digits, '-' or '_'.")
	}
	if !in(input.Kind, "board", "notes") {
		return invalid("A board kind is \"board\" or \"notes\".")
	}
	title, e := boardTitle(input.Title)
	if e != nil {
		return e
	}
	var board ConnectBoard
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		hash := payloadHash(input)
		e := tx.Where("company_id=? AND created_by=? AND client_board_id=?", a.CompanyID, a.UserID, input.ClientBoardID).First(&board).Error
		if e == nil {
			if board.RequestHash != hash || board.ConversationID != a.Conversation.ID {
				return conflict()
			}
			return nil
		}
		if e != gorm.ErrRecordNotFound {
			return e
		}
		var count int64
		if e := tx.Model(&ConnectBoard{}).Where("company_id=? AND conversation_id=?", a.CompanyID, a.Conversation.ID).Count(&count).Error; e != nil {
			return e
		}
		if count >= int64(boardMaxPerRoom) {
			return boardLimit("A room allows up to " + strconv.Itoa(boardMaxPerRoom) + " boards and notes.")
		}
		now := nowString()
		board = ConnectBoard{ID: newID("brd"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, Kind: input.Kind, Title: title, CreatedBy: a.UserID, UpdatedBy: a.UserID, ClientBoardID: input.ClientBoardID, RequestHash: hash, CreatedAt: now, UpdatedAt: now}
		if e := tx.Create(&board).Error; e != nil {
			return e
		}
		// The title is room content: the audit names the room and kind only.
		return connectAudit(tx, a.CompanyID, a.UserID, "board:"+board.ID, "connect_board_created", nil, map[string]any{"conversationId": a.Conversation.ID, "kind": board.Kind})
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"board": board})
}

func (s *Server) getBoard(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		board, e := scopedBoard(tx, a, r.PathValue("bid"), "")
		if e != nil {
			return e
		}
		rows := []ConnectBoardElement{}
		if e := tx.Where("board_id=? AND company_id=? AND deleted=?", board.ID, a.CompanyID, false).Limit(boardMaxElements + 1).Find(&rows).Error; e != nil {
			return e
		}
		sortBoardElements(rows)
		out = map[string]any{"board": board, "revision": board.Revision, "elements": boardViews(rows), "permissions": boardPermissions(a)}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func (s *Server) boardChanges(w http.ResponseWriter, r *http.Request) error {
	since, e := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	if e != nil || since < 0 {
		return invalid("Send since, the last board revision you applied.")
	}
	var out map[string]any
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		board, e := scopedBoard(tx, a, r.PathValue("bid"), "")
		if e != nil {
			return e
		}
		out = map[string]any{"board": board, "revision": board.Revision, "elements": []boardElementView{}, "permissions": boardPermissions(a)}
		if since > board.Revision {
			out["reset"] = true
			return nil
		}
		rows := []ConnectBoardElement{}
		if e := tx.Where("board_id=? AND company_id=? AND updated_revision>?", board.ID, a.CompanyID, since).Order("updated_revision, element_id").Limit(boardMaxChanges + 1).Find(&rows).Error; e != nil {
			return e
		}
		if len(rows) > boardMaxChanges {
			out["reset"] = true
			return nil
		}
		out["elements"] = boardViews(rows)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// decodeBoardBatch reads an op batch with its own body limit, so an
// oversized batch is a 413 rather than a JSON error.
func decodeBoardBatch(w http.ResponseWriter, r *http.Request) (boardBatchInput, error) {
	var input boardBatchInput
	r.Body = http.MaxBytesReader(w, r.Body, boardMaxRequestBytes)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if e := d.Decode(&input); e != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(e, &tooLarge) {
			return input, boardTooLarge("A batch allows up to " + strconv.Itoa(boardMaxRequestBytes>>10) + " KiB.")
		}
		return input, &apiError{400, "invalid_json", "Invalid JSON body: " + e.Error(), nil}
	}
	return input, nil
}

// boardWorking is one element while a batch is applied.
type boardWorking struct {
	stored  *ConnectBoardElement
	kind    string
	data    map[string]any
	deleted bool
	changed bool
}

func elementData(raw string) map[string]any {
	out := map[string]any{}
	if raw != "" {
		_ = json.Unmarshal([]byte(raw), &out)
	}
	return out
}

func canonicalData(data map[string]any) string {
	b, _ := json.Marshal(data)
	return string(b)
}

func (s *Server) applyBoardOps(w http.ResponseWriter, r *http.Request) error {
	input, e := decodeBoardBatch(w, r)
	if e != nil {
		return e
	}
	if e := validateBoardBatch(input); e != nil {
		return e
	}
	hash := payloadHash(input)
	var out map[string]any
	// The room row is share-locked (membership changes wait, other board
	// writers do not); the board row lock orders batches of one board.
	e = s.communicationTransactionLocked(r, nil, false, "SHARE", func(tx *gorm.DB, a *conversationScope) error {
		board, e := scopedBoard(tx, a, r.PathValue("bid"), "UPDATE")
		if e != nil {
			return e
		}
		if !a.canPost() {
			return denied()
		}
		var previous ConnectBoardRevision
		e = tx.Where("board_id=? AND user_id=? AND client_op_id=?", board.ID, a.UserID, input.ClientOpID).First(&previous).Error
		if e == nil {
			if previous.RequestHash != hash {
				return conflict()
			}
			ids := []string{}
			_ = json.Unmarshal([]byte(previous.ElementIDs), &ids)
			rows := []ConnectBoardElement{}
			if len(ids) > 0 {
				if e := tx.Where("board_id=? AND company_id=? AND element_id IN ?", board.ID, a.CompanyID, ids).Find(&rows).Error; e != nil {
					return e
				}
			}
			sortBoardElements(rows)
			out = map[string]any{"board": board, "revision": previous.Revision, "elements": boardViews(rows), "replayed": true}
			return nil
		}
		if e != gorm.ErrRecordNotFound {
			return e
		}
		ids := []string{}
		seen := map[string]bool{}
		for _, op := range input.Ops {
			if !seen[op.ID] {
				seen[op.ID] = true
				ids = append(ids, op.ID)
			}
		}
		stored := []ConnectBoardElement{}
		if e := tx.Where("board_id=? AND company_id=? AND element_id IN ?", board.ID, a.CompanyID, ids).Find(&stored).Error; e != nil {
			return e
		}
		work := map[string]*boardWorking{}
		for i := range stored {
			row := &stored[i]
			work[row.ElementID] = &boardWorking{stored: row, kind: row.Kind, data: elementData(row.Data), deleted: row.Deleted}
		}
		conflicts := map[string]bool{}
		for _, op := range input.Ops {
			el := work[op.ID]
			// The base is compared with the element as it was before this
			// batch, so several ops of one client on one element agree.
			version := int64(0)
			if el != nil && el.stored != nil {
				version = el.stored.Version
			}
			if op.Op == "delete" {
				if el == nil || el.deleted {
					continue // nothing to delete: converges, never a conflict
				}
				if el.stored == nil {
					delete(work, op.ID) // created and deleted in this batch
					continue
				}
				if op.BaseVersion != version {
					conflicts[op.ID] = true
					continue
				}
				el.deleted, el.data, el.changed = true, map[string]any{}, true
				continue
			}
			if el == nil {
				if op.BaseVersion != 0 {
					conflicts[op.ID] = true
					continue
				}
				if op.Kind == "" {
					return invalid("A new element needs a kind.")
				}
				el = &boardWorking{kind: op.Kind, data: map[string]any{}}
				work[op.ID] = el
			}
			if el.deleted {
				conflicts[op.ID] = true
				continue
			}
			if op.Kind != "" && op.Kind != el.kind {
				return invalid("An element keeps its kind.")
			}
			if !boardKindAllowed(board.Kind, el.kind) {
				return invalid("A " + board.Kind + " has no " + el.kind + " elements.")
			}
			next := map[string]any{}
			for k, v := range el.data {
				next[k] = v
			}
			for key, raw := range op.Data {
				if string(raw) == "null" {
					delete(next, key)
					continue
				}
				v, e := boardValue(el.kind, key, raw)
				if e != nil {
					return e
				}
				next[key] = v
			}
			if canonicalData(next) == canonicalData(el.data) && el.stored != nil && !el.changed {
				continue // changes nothing: a no-op, never a conflict
			}
			if el.stored != nil && op.BaseVersion != version {
				conflicts[op.ID] = true
				continue
			}
			el.data, el.changed = next, true
		}
		if len(conflicts) > 0 {
			list := []map[string]any{}
			for _, id := range ids {
				if !conflicts[id] {
					continue
				}
				item := map[string]any{"id": id, "element": nil}
				for _, row := range stored {
					if row.ElementID == id {
						item["element"] = row.view()
					}
				}
				list = append(list, item)
			}
			return &boardConflict{revision: board.Revision, conflicts: list}
		}
		changed := []string{}
		elements, rows, payload := board.ElementCount, board.RowCount, board.PayloadBytes
		for _, id := range ids {
			el := work[id]
			if el == nil || !el.changed {
				continue
			}
			changed = append(changed, id)
			// A stored tombstone never changes (an edit of it conflicts).
			wasLive := el.stored != nil && !el.stored.Deleted
			if el.stored == nil {
				rows++
			}
			if wasLive {
				payload -= len(el.stored.Data)
			}
			if el.deleted {
				if wasLive {
					elements--
				}
				continue
			}
			size := len(canonicalData(el.data))
			if size > boardMaxElementBytes {
				return boardTooLarge("An element allows up to " + strconv.Itoa(boardMaxElementBytes>>10) + " KiB.")
			}
			payload += size
			if !wasLive {
				elements++
			}
		}
		if len(changed) == 0 {
			// Every op was a no-op: the board does not move.
			rows := []ConnectBoardElement{}
			if e := tx.Where("board_id=? AND company_id=? AND element_id IN ?", board.ID, a.CompanyID, ids).Find(&rows).Error; e != nil {
				return e
			}
			sortBoardElements(rows)
			out = map[string]any{"board": board, "revision": board.Revision, "elements": boardViews(rows), "noop": true}
			return nil
		}
		if elements > boardMaxElements || rows > boardMaxRows {
			return boardLimit("A board allows up to " + strconv.Itoa(boardMaxElements) + " elements.")
		}
		if payload > boardMaxPayloadBytes {
			return boardTooLarge("A board allows up to " + strconv.Itoa(boardMaxPayloadBytes>>10) + " KiB of content.")
		}
		now := nowString()
		revision := board.Revision + 1
		result := []ConnectBoardElement{}
		for _, id := range changed {
			el := work[id]
			row := ConnectBoardElement{BoardID: board.ID, ElementID: id, CompanyID: a.CompanyID, Kind: el.kind, Data: canonicalData(el.data), Version: 1, Deleted: el.deleted, UpdatedBy: a.UserID, UpdatedRevision: revision, UpdatedAt: now}
			if el.deleted {
				row.Data = "{}"
			}
			if el.stored != nil {
				row.Version = el.stored.Version + 1
				if e := tx.Model(&ConnectBoardElement{}).Where("board_id=? AND element_id=? AND company_id=? AND version=?", board.ID, id, a.CompanyID, el.stored.Version).Updates(map[string]any{"data": row.Data, "version": row.Version, "deleted": row.Deleted, "updated_by": row.UpdatedBy, "updated_revision": revision, "updated_at": now}).Error; e != nil {
					return e
				}
			} else if e := tx.Create(&row).Error; e != nil {
				return e
			}
			result = append(result, row)
		}
		list, _ := json.Marshal(changed)
		if e := tx.Create(&ConnectBoardRevision{BoardID: board.ID, Revision: revision, CompanyID: a.CompanyID, UserID: a.UserID, ClientOpID: input.ClientOpID, RequestHash: hash, ElementIDs: string(list), CreatedAt: now}).Error; e != nil {
			return e
		}
		if revision%boardPruneEvery == 0 && revision > boardKeepRevisions {
			if e := tx.Where("board_id=? AND company_id=? AND revision<=?", board.ID, a.CompanyID, revision-boardKeepRevisions).Delete(&ConnectBoardRevision{}).Error; e != nil {
				return e
			}
		}
		update := tx.Model(&ConnectBoard{}).Where("id=? AND company_id=? AND revision=?", board.ID, a.CompanyID, board.Revision).Updates(map[string]any{"revision": revision, "element_count": elements, "row_count": rows, "payload_bytes": payload, "updated_by": a.UserID, "updated_at": now})
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return conflict()
		}
		board.Revision, board.ElementCount, board.RowCount, board.PayloadBytes, board.UpdatedBy, board.UpdatedAt = revision, elements, rows, payload, a.UserID, now
		sortBoardElements(result)
		out = map[string]any{"board": board, "revision": revision, "elements": boardViews(result)}
		return nil
	})
	var stale *boardConflict
	if errors.As(e, &stale) {
		return respond(w, 409, map[string]any{"error": map[string]any{"code": "board_conflict", "message": "Someone changed these elements since you opened them. Your edit was not applied; review it against the current board."}, "revision": stale.revision, "conflicts": stale.conflicts})
	}
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// deleteBoard removes a board or notes page with its elements, op ledger
// and exports (their media is purged and the bytes removed after the
// commit): its creator while they can edit, or a room manager. The room
// gets its slot back (boardMaxPerRoom).
func (s *Server) deleteBoard(w http.ResponseWriter, r *http.Request) error {
	var media []CommunicationMedia
	var board ConnectBoard
	e := s.communicationTransactionLocked(r, nil, false, "SHARE", func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if board, e = scopedBoard(tx, a, r.PathValue("bid"), "UPDATE"); e != nil {
			return e
		}
		if !(board.CreatedBy == a.UserID && a.canPost()) && !boardManager(a) {
			return denied()
		}
		exports := []ConnectBoardExport{}
		if e := tx.Where("company_id=? AND board_id=?", a.CompanyID, board.ID).Find(&exports).Error; e != nil {
			return e
		}
		if len(exports) > 0 {
			ids := make([]string, 0, len(exports))
			for _, x := range exports {
				ids = append(ids, x.MediaID)
			}
			if e := tx.Where("company_id=? AND id IN ? AND state<>?", a.CompanyID, ids, "purged").Find(&media).Error; e != nil {
				return e
			}
		}
		if e := purgeBoardExportRows(tx, exports, media); e != nil {
			return e
		}
		for _, model := range []any{&ConnectBoardElement{}, &ConnectBoardRevision{}} {
			if e := tx.Where("board_id=? AND company_id=?", board.ID, a.CompanyID).Delete(model).Error; e != nil {
				return e
			}
		}
		if e := tx.Where("company_id=? AND id=?", a.CompanyID, board.ID).Delete(&ConnectBoard{}).Error; e != nil {
			return e
		}
		// The title is room content: the audit names the room, kind and size.
		return connectAudit(tx, a.CompanyID, a.UserID, "board:"+board.ID, "connect_board_deleted", map[string]any{"conversationId": a.Conversation.ID, "kind": board.Kind, "createdBy": board.CreatedBy, "revision": board.Revision, "elements": board.ElementCount, "exports": len(exports)}, nil)
	})
	if e != nil {
		return e
	}
	for _, m := range media {
		s.discardMediaBytes(r.Context(), m, CommunicationMediaUpload{})
	}
	return ok(w, board.ID)
}

func (s *Server) boardRoutes() {
	s.route("DELETE /api/companies/{cid}/conversations/{id}/boards/{bid}", s.deleteBoard)
	s.route("GET /api/companies/{cid}/conversations/{id}/boards", s.listBoards)
	s.route("POST /api/companies/{cid}/conversations/{id}/boards", s.createBoard)
	s.route("GET /api/companies/{cid}/conversations/{id}/boards/{bid}", s.getBoard)
	s.route("GET /api/companies/{cid}/conversations/{id}/boards/{bid}/changes", s.boardChanges)
	s.route("POST /api/companies/{cid}/conversations/{id}/boards/{bid}/ops", s.applyBoardOps)
}
