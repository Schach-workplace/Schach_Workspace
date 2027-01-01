package platform

import (
	"cmp"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// The waiting line of the meeting minutes (M2-T02): every sentence that was
// heard and is not written down yet is one private file,
//
//	<root>/<session>/<start>.<end>.<speaker>.<consent>.<tries>.<first try>.<next try>.pcm
//
// so the line survives a restart. The name is built only from ids and numbers
// of this server and holds all that the worker needs; the start comes first,
// so the oldest sentence is the first name. A file is written under a
// temporary name and renamed when it is complete.
//
// One process at a time has a root (an advisory lock on <root>/.lock, which
// the system releases when the process dies). So the list in memory is exact,
// and no sentence is written down by two processes that share a disk.

const (
	minutesLockName   = ".lock"
	minutesTempPrefix = ".new-"
	minutesFileSuffix = ".pcm"
	// minutesSessionBytes is the limit of one meeting.
	minutesSessionBytes = 1 << 30
	// defaultMinutesSpoolBytes is the limit of the whole line.
	defaultMinutesSpoolBytes = 4 << 30
	// minutesSpoolLeastBytes is the smallest limit that a server may set.
	minutesSpoolLeastBytes = 16 << 20
)

var (
	// errMinutesSpoolFull: the sentence does not fit into the limits.
	errMinutesSpoolFull = errors.New("minutes waiting line is full")
	// errMinutesSpoolTaken: another process has this root.
	errMinutesSpoolTaken = errors.New("minutes waiting line belongs to another process")
	// errMinutesSpoolRoot: the root cannot be used. The reason is never in the
	// message, because it would name the path.
	errMinutesSpoolRoot = errors.New("minutes waiting line has no usable folder")
	errMinutesSound     = errors.New("minutes sentence is not readable")

	minutesNamePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
)

// minutesSentence is one waiting sentence: User spoke from At until End and
// was heard under decision Version of the consent row.
type minutesSentence struct {
	Session, User string
	Version       int64
	At, End       time.Time
	// Tries failed so far, the first of them at First. Next is the earliest
	// time of another try.
	Tries       int
	First, Next time.Time
	size        int64
}

// key names the sentence, however often it was tried.
func (m minutesSentence) key() string {
	return m.Session + "/" + strconv.FormatInt(m.At.UnixMicro(), 10) + "/" + m.User
}

func (m minutesSentence) file() string {
	stamp := func(at time.Time) string {
		if at.IsZero() {
			return "0"
		}
		return strconv.FormatInt(at.UnixMicro(), 10)
	}
	return strings.Join([]string{stamp(m.At), stamp(m.End), m.User, strconv.FormatInt(m.Version, 10), strconv.Itoa(m.Tries), stamp(m.First), stamp(m.Next)}, ".") + minutesFileSuffix
}

// parseMinutesFile reads a name that file wrote.
func parseMinutesFile(session, name string) (minutesSentence, bool) {
	parts := strings.Split(strings.TrimSuffix(name, minutesFileSuffix), ".")
	if !strings.HasSuffix(name, minutesFileSuffix) || len(parts) != 7 || !minutesNamePattern.MatchString(parts[2]) {
		return minutesSentence{}, false
	}
	numbers := map[int]int64{}
	for _, i := range []int{0, 1, 3, 4, 5, 6} {
		n, e := strconv.ParseInt(parts[i], 10, 64)
		if e != nil || n < 0 {
			return minutesSentence{}, false
		}
		numbers[i] = n
	}
	moment := func(n int64) time.Time {
		if n == 0 {
			return time.Time{}
		}
		return time.UnixMicro(n).UTC()
	}
	return minutesSentence{Session: session, User: parts[2], Version: numbers[3], At: moment(numbers[0]), End: moment(numbers[1]),
		Tries: int(numbers[4]), First: moment(numbers[5]), Next: moment(numbers[6])}, true
}

// minutesSpool is the waiting line of one root, held by this process.
type minutesSpool struct {
	root  string
	limit int64
	lock  *os.File

	mu sync.Mutex
	// bytes and used count files that wait and files that are being written.
	bytes   int64
	used    map[string]int64
	waiting map[string][]minutesSentence // by session, oldest first
}

// checkMinutesRoot: an absolute path to a private folder (0700) that is not a
// link. A missing folder is made when its parent exists.
func checkMinutesRoot(root string) error {
	if !filepath.IsAbs(root) {
		return errMinutesSpoolRoot
	}
	if e := os.Mkdir(root, 0700); e != nil && !errors.Is(e, os.ErrExist) {
		return errMinutesSpoolRoot
	}
	info, e := os.Lstat(root)
	if e != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return errMinutesSpoolRoot
	}
	probe, e := os.CreateTemp(root, minutesTempPrefix)
	if e != nil {
		return errMinutesSpoolRoot
	}
	_ = probe.Close()
	_ = os.Remove(probe.Name())
	return nil
}

// openMinutesSpool takes the root for this process and reads what waits there
// from before. limit 0 selects the default.
func openMinutesSpool(root string, limit int64) (*minutesSpool, error) {
	if e := checkMinutesRoot(root); e != nil {
		return nil, e
	}
	if limit <= 0 {
		limit = defaultMinutesSpoolBytes
	}
	lock, e := os.OpenFile(filepath.Join(root, minutesLockName), os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return nil, errMinutesSpoolRoot
	}
	if e := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); e != nil {
		_ = lock.Close()
		if errors.Is(e, syscall.EWOULDBLOCK) {
			return nil, errMinutesSpoolTaken
		}
		return nil, errMinutesSpoolRoot
	}
	p := &minutesSpool{root: root, limit: limit, lock: lock, used: map[string]int64{}, waiting: map[string][]minutesSentence{}}
	if e := p.load(); e != nil {
		p.close()
		return nil, errMinutesSpoolRoot
	}
	return p, nil
}

func (p *minutesSpool) close() { _ = p.lock.Close() }

// load lists the sentences that wait from before and removes files that were
// never finished.
func (p *minutesSpool) load() error {
	folders, e := os.ReadDir(p.root)
	if e != nil {
		return e
	}
	for _, folder := range folders {
		session := folder.Name()
		if !folder.IsDir() || !minutesNamePattern.MatchString(session) {
			if strings.HasPrefix(session, minutesTempPrefix) {
				_ = os.Remove(filepath.Join(p.root, session)) // left by checkMinutesRoot
			}
			continue
		}
		files, e := os.ReadDir(filepath.Join(p.root, session))
		if e != nil {
			return e
		}
		for _, file := range files {
			sentence, ok := parseMinutesFile(session, file.Name())
			info, e := file.Info()
			if !ok || e != nil || !info.Mode().IsRegular() {
				// A half-written sentence, or nothing of ours.
				_ = os.Remove(filepath.Join(p.root, session, file.Name()))
				continue
			}
			sentence.size = info.Size()
			p.add(sentence)
			p.reserve(session, sentence.size)
		}
		p.tidy(session)
	}
	return nil
}

func minutesOrder(a, b minutesSentence) int {
	return cmp.Or(a.At.Compare(b.At), cmp.Compare(a.User, b.User))
}

// add, reserve and tidy need mu, except while the spool is opened.
func (p *minutesSpool) add(m minutesSentence) {
	list := p.waiting[m.Session]
	at, _ := slices.BinarySearchFunc(list, m, minutesOrder)
	p.waiting[m.Session] = slices.Insert(list, at, m)
}

func (p *minutesSpool) reserve(session string, size int64) {
	p.bytes += size
	p.used[session] += size
}

// tidy forgets a session without files and removes its empty folder.
func (p *minutesSpool) tidy(session string) {
	if len(p.waiting[session]) == 0 {
		delete(p.waiting, session)
	}
	if p.used[session] == 0 {
		delete(p.used, session)
		_ = os.Remove(filepath.Join(p.root, session))
	}
}

func (p *minutesSpool) path(session, name string) string { return filepath.Join(p.root, session, name) }

// minutesDraft is a sentence on disk that does not wait in the line yet.
type minutesDraft struct {
	spool    *minutesSpool
	sentence minutesSentence
	name     string
}

// write stores the sound of a sentence. It joins the line with commit.
func (p *minutesSpool) write(m minutesSentence, pcm []int16) (*minutesDraft, error) {
	if !minutesNamePattern.MatchString(m.Session) || !minutesNamePattern.MatchString(m.User) || len(pcm) == 0 {
		return nil, errMinutesSound
	}
	m.size = int64(len(pcm)) * 2
	draft := &minutesDraft{spool: p, sentence: m, name: minutesTempPrefix + m.file()}
	file, e := draft.create()
	if e != nil {
		return nil, e
	}
	raw := make([]byte, 0, m.size)
	for _, v := range pcm {
		raw = binary.LittleEndian.AppendUint16(raw, uint16(v))
	}
	_, e = file.Write(raw)
	clear(raw)
	if e = errors.Join(e, file.Sync(), file.Close()); e != nil {
		draft.discard()
		return nil, e
	}
	return draft, nil
}

func (d *minutesDraft) create() (*os.File, error) {
	p, m := d.spool, d.sentence
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.bytes+m.size > p.limit || p.used[m.Session]+m.size > minutesSessionBytes {
		return nil, errMinutesSpoolFull
	}
	if e := os.Mkdir(filepath.Join(p.root, m.Session), 0700); e != nil && !errors.Is(e, os.ErrExist) {
		return nil, e
	}
	file, e := os.OpenFile(p.path(m.Session, d.name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		p.tidy(m.Session)
		return nil, e
	}
	p.reserve(m.Session, m.size)
	return file, nil
}

// commit puts the sentence into the line.
func (d *minutesDraft) commit() error {
	p, m := d.spool, d.sentence
	p.mu.Lock()
	defer p.mu.Unlock()
	if e := os.Rename(p.path(m.Session, d.name), p.path(m.Session, m.file())); e != nil {
		return e
	}
	p.add(m)
	return nil
}

func (d *minutesDraft) discard() {
	p, m := d.spool, d.sentence
	p.mu.Lock()
	defer p.mu.Unlock()
	_ = os.Remove(p.path(m.Session, d.name))
	p.reserve(m.Session, -m.size)
	p.tidy(m.Session)
}

// sessions are the sessions with waiting sentences, the one that waits
// longest first.
func (p *minutesSpool) sessions() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]string, 0, len(p.waiting))
	for session := range p.waiting {
		out = append(out, session)
	}
	slices.SortFunc(out, func(a, b string) int {
		return cmp.Or(minutesOrder(p.waiting[a][0], p.waiting[b][0]), cmp.Compare(a, b))
	})
	return out
}

// oldest are the first n sentences of a session; n < 0 means all.
func (p *minutesSpool) oldest(session string, n int) []minutesSentence {
	p.mu.Lock()
	defer p.mu.Unlock()
	list := p.waiting[session]
	if n >= 0 && n < len(list) {
		list = list[:n]
	}
	return slices.Clone(list)
}

func (p *minutesSpool) count(session string) int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.waiting[session])
}

// read is the sound of a waiting sentence. Any error is final: the file is
// gone or is not what was written.
func (p *minutesSpool) read(m minutesSentence) ([]int16, error) {
	raw, e := os.ReadFile(p.path(m.Session, m.file()))
	if e != nil || len(raw) == 0 || len(raw)%2 != 0 || int64(len(raw)) != m.size {
		return nil, errMinutesSound
	}
	pcm := make([]int16, len(raw)/2)
	for i := range pcm {
		pcm[i] = int16(binary.LittleEndian.Uint16(raw[2*i:]))
	}
	clear(raw)
	return pcm, nil
}

// take removes the sentence from the list and returns it as it is listed now.
// It needs mu.
func (p *minutesSpool) take(m minutesSentence) (minutesSentence, bool) {
	list := p.waiting[m.Session]
	at, found := slices.BinarySearchFunc(list, m, minutesOrder)
	if !found {
		return m, false
	}
	m = list[at]
	p.waiting[m.Session] = slices.Delete(list, at, at+1)
	return m, true
}

// retry counts a failed try of a waiting sentence. The count is in the file
// name, so it survives a restart.
func (p *minutesSpool) retry(m minutesSentence, now, next time.Time) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	m, found := p.take(m)
	if !found {
		return nil
	}
	tried := m
	tried.Tries, tried.Next = m.Tries+1, next
	if tried.First.IsZero() {
		tried.First = now
	}
	e := os.Rename(p.path(m.Session, m.file()), p.path(m.Session, tried.file()))
	if e != nil {
		tried = m
	}
	p.add(tried)
	return e
}

// delete removes a sentence that is settled. When its file cannot be removed
// it still leaves the line; the file is looked at again after a restart.
func (p *minutesSpool) delete(m minutesSentence) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	m, found := p.take(m)
	if !found {
		return nil
	}
	e := os.Remove(p.path(m.Session, m.file()))
	p.reserve(m.Session, -m.size)
	p.tidy(m.Session)
	if errors.Is(e, os.ErrNotExist) {
		e = nil
	}
	return e
}

// sweep deletes every sentence that was heard before cutoff and counts them
// by session.
func (p *minutesSpool) sweep(cutoff time.Time) map[string]int {
	out := map[string]int{}
	for _, session := range p.sessions() {
		for _, m := range p.oldest(session, -1) {
			if !m.At.Before(cutoff) {
				break
			}
			_ = p.delete(m)
			out[session]++
		}
	}
	return out
}

// drop deletes all that waits for a session.
func (p *minutesSpool) drop(session string) {
	for _, m := range p.oldest(session, -1) {
		_ = p.delete(m)
	}
}
