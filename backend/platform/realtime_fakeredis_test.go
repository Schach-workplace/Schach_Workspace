package platform

import (
	"bufio"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeRedis speaks the part of RESP2 the broker uses (AUTH, PING, XADD,
// XREVRANGE, XREAD with BLOCK) over one in-memory stream per key, so broker
// outage, fallback and re-promotion are tested without a Redis container.
// down() closes the listener and every client connection (an outage); up()
// listens again on the same address.
type fakeRedis struct {
	t       *testing.T
	addr    string
	mu      sync.Mutex
	cond    *sync.Cond
	l       net.Listener
	conns   map[net.Conn]bool
	streams map[string][]fakeEntry
	seq     int64
	auth    []string // last AUTH arguments seen
}

type fakeEntry struct {
	id     int64
	fields []string
}

func startFakeRedis(t *testing.T) *fakeRedis {
	t.Helper()
	f := &fakeRedis{t: t, conns: map[net.Conn]bool{}, streams: map[string][]fakeEntry{}}
	f.cond = sync.NewCond(&f.mu)
	l, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	f.addr = l.Addr().String()
	f.serve(l)
	t.Cleanup(f.down)
	return f
}

func (f *fakeRedis) serve(l net.Listener) {
	f.mu.Lock()
	f.l = l
	f.mu.Unlock()
	go func() {
		for {
			conn, e := l.Accept()
			if e != nil {
				return
			}
			f.mu.Lock()
			f.conns[conn] = true
			f.mu.Unlock()
			go f.handle(conn)
		}
	}()
}

func (f *fakeRedis) down() {
	f.mu.Lock()
	if f.l != nil {
		_ = f.l.Close()
		f.l = nil
	}
	for conn := range f.conns {
		_ = conn.Close()
	}
	f.conns = map[net.Conn]bool{}
	f.cond.Broadcast()
	f.mu.Unlock()
}

func (f *fakeRedis) up() {
	f.t.Helper()
	var l net.Listener
	var e error
	for i := 0; i < 50; i++ {
		if l, e = net.Listen("tcp", f.addr); e == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if e != nil {
		f.t.Fatalf("fake redis up: %v", e)
	}
	f.serve(l)
}

func (f *fakeRedis) entries(stream string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.streams[stream])
}

func (f *fakeRedis) handle(conn net.Conn) {
	defer func() {
		f.mu.Lock()
		delete(f.conns, conn)
		f.mu.Unlock()
		_ = conn.Close()
	}()
	r := bufio.NewReader(conn)
	for {
		v, e := readRESP(r)
		if e != nil {
			return
		}
		raw, _ := v.([]any)
		args := make([]string, len(raw))
		for i, a := range raw {
			args[i], _ = a.(string)
		}
		if len(args) == 0 {
			return
		}
		reply, alive := f.reply(conn, args)
		if !alive {
			return
		}
		if _, e := conn.Write([]byte(reply)); e != nil {
			return
		}
	}
}

func (f *fakeRedis) alive(conn net.Conn) bool { return f.conns[conn] }

func respBulk(s string) string { return "$" + strconv.Itoa(len(s)) + "\r\n" + s + "\r\n" }

func respEntries(list []fakeEntry) string {
	out := "*" + strconv.Itoa(len(list)) + "\r\n"
	for _, entry := range list {
		out += "*2\r\n" + respBulk(strconv.FormatInt(entry.id, 10)+"-0") + "*" + strconv.Itoa(len(entry.fields)) + "\r\n"
		for _, field := range entry.fields {
			out += respBulk(field)
		}
	}
	return out
}

func (f *fakeRedis) reply(conn net.Conn, args []string) (string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.alive(conn) {
		return "", false
	}
	switch strings.ToUpper(args[0]) {
	case "AUTH":
		f.auth = append([]string(nil), args[1:]...)
		return "+OK\r\n", true
	case "PING":
		return "+PONG\r\n", true
	case "SELECT":
		return "+OK\r\n", true
	case "XADD":
		// XADD stream MAXLEN ~ n * k v ...
		f.seq++
		f.streams[args[1]] = append(f.streams[args[1]], fakeEntry{id: f.seq, fields: append([]string(nil), args[6:]...)})
		f.cond.Broadcast()
		return respBulk(strconv.FormatInt(f.seq, 10) + "-0"), true
	case "XREVRANGE":
		list := f.streams[args[1]]
		if len(list) == 0 {
			return "*0\r\n", true
		}
		return respEntries(list[len(list)-1:]), true
	case "XREAD":
		// XREAD COUNT n BLOCK ms STREAMS stream last
		block, _ := strconv.Atoi(args[4])
		stream, last := args[6], args[7]
		after, _ := strconv.ParseInt(strings.TrimSuffix(last, "-0"), 10, 64)
		deadline := time.Now().Add(time.Duration(block) * time.Millisecond)
		timer := time.AfterFunc(time.Duration(block)*time.Millisecond, func() {
			f.mu.Lock()
			f.cond.Broadcast()
			f.mu.Unlock()
		})
		defer timer.Stop()
		for {
			if !f.alive(conn) {
				return "", false
			}
			fresh := []fakeEntry{}
			for _, entry := range f.streams[stream] {
				if entry.id > after {
					fresh = append(fresh, entry)
				}
			}
			if len(fresh) > 0 {
				return "*1\r\n*2\r\n" + respBulk(stream) + respEntries(fresh), true
			}
			if !time.Now().Before(deadline) {
				return "*-1\r\n", true
			}
			f.cond.Wait()
		}
	}
	return "-ERR unknown command\r\n", true
}
