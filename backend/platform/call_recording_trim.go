package platform

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// RecordingTrimmer measures and shortens a recorded file (the part before a
// withdrawal). Nil means a cut can never be proven, so a recording somebody
// withdrew from is discarded.
type RecordingTrimmer interface {
	// Length is the end of the last media packet in the file, whatever the
	// file's header or edit list says.
	Length(ctx context.Context, path string) (time.Duration, error)
	// Trim writes a new file that holds only packets from the start of
	// source up to length.
	Trim(ctx context.Context, source, target string, length time.Duration) error
}

// FFmpegTrimmer runs ffprobe and ffmpeg on private local files. Packets are
// copied, never decoded, so the new file holds no data of a later packet.
type FFmpegTrimmer struct{ FFmpeg, FFprobe string }

// newFFmpegTrimmer returns nil when the tools are not installed.
func newFFmpegTrimmer() RecordingTrimmer {
	ffmpeg, e1 := exec.LookPath("ffmpeg")
	ffprobe, e2 := exec.LookPath("ffprobe")
	if e1 != nil || e2 != nil {
		return nil
	}
	return &FFmpegTrimmer{FFmpeg: ffmpeg, FFprobe: ffprobe}
}

func recordingTool(ctx context.Context, path string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, path, args...)
	// No server secrets reach the tool; its output is never logged.
	cmd.Env = []string{"PATH=/usr/bin:/bin", "LC_ALL=C"}
	cmd.WaitDelay = 2 * time.Second
	return cmd
}

func (f *FFmpegTrimmer) Length(ctx context.Context, path string) (time.Duration, error) {
	cmd := recordingTool(ctx, f.FFprobe, "-v", "error", "-protocol_whitelist", "file", "-ignore_editlist", "1", "-f", "mov", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", path)
	out, e := cmd.StdoutPipe()
	if e != nil {
		return 0, e
	}
	if e := cmd.Start(); e != nil {
		return 0, e
	}
	length, readErr := lastPacketEnd(out)
	if readErr != nil {
		_, _ = io.Copy(io.Discard, out)
	}
	if e := cmd.Wait(); e != nil {
		return 0, errors.New("recording could not be measured")
	}
	return length, readErr
}

// lastPacketEnd reads "pts,duration" lines. A packet without a timestamp or
// a duration makes the file unmeasurable.
func lastPacketEnd(r io.Reader) (time.Duration, error) {
	last := time.Duration(0)
	lines := bufio.NewScanner(r)
	for lines.Scan() {
		fields := strings.Split(strings.Trim(strings.TrimSpace(lines.Text()), ","), ",")
		if len(fields) == 1 && fields[0] == "" {
			continue
		}
		if len(fields) < 2 {
			return 0, errors.New("recording packet without times")
		}
		pts, e1 := strconv.ParseFloat(fields[0], 64)
		duration, e2 := strconv.ParseFloat(fields[1], 64)
		if e1 != nil || e2 != nil || duration < 0 {
			return 0, errors.New("recording packet without times")
		}
		if end := time.Duration((pts + duration) * float64(time.Second)); end > last {
			last = end
		}
	}
	if e := lines.Err(); e != nil {
		return 0, e
	}
	if last <= 0 {
		return 0, errors.New("recording without media")
	}
	return last, nil
}

func (f *FFmpegTrimmer) Trim(ctx context.Context, source, target string, length time.Duration) error {
	cmd := recordingTool(ctx, f.FFmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-i", source,
		"-t", strconv.FormatFloat(length.Seconds(), 'f', 3, 64), "-map", "0:v?", "-map", "0:a?", "-c", "copy", "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", "-y", target)
	if e := cmd.Run(); e != nil {
		return errors.New("recording could not be trimmed")
	}
	return nil
}

// recordingTrimAllowance: the trim aims this much before the proven cut,
// because a copied packet may reach a little past the requested end. The
// result is measured and must end at or before the cut itself.
const recordingTrimAllowance = 250 * time.Millisecond

func (s *Server) recordingWorkFiles(rec ConnectCallRecording) (string, string) {
	base := filepath.Join(s.opts.RecordingWorkDir, rec.ID)
	return base + ".source.mp4", base + ".kept.mp4"
}

// removeRecordingWorkFiles deletes the private working copies; also called
// by the discard job, so a crash leaves nothing behind.
func (s *Server) removeRecordingWorkFiles(rec ConnectCallRecording) error {
	if s.opts.RecordingWorkDir == "" || !recordingOutputPattern.MatchString(recordingOutputName(rec)) {
		return nil
	}
	source, kept := s.recordingWorkFiles(rec)
	var failures []error
	for _, path := range []string{source, kept} {
		if e := os.Remove(path); e != nil && !errors.Is(e, os.ErrNotExist) {
			failures = append(failures, e)
		}
	}
	return errors.Join(failures...)
}

// keepBeforeWithdrawal writes the consented part of the recorder's output to
// a private working file and returns it open, with its measured length and
// the server time it ends at. Anything that leaves the end unproven is
// errRecordingCutUnproven. The full copy is deleted before this returns.
func (s *Server) keepBeforeWithdrawal(ctx context.Context, rec ConnectCallRecording, output io.Reader) (*os.File, time.Duration, time.Time, error) {
	none := time.Time{}
	trimmer := s.opts.RecordingTrimmer
	if !s.opts.RecordingKeepPart || trimmer == nil || s.opts.RecordingWorkDir == "" {
		return nil, 0, none, errRecordingCutUnproven
	}
	if e := os.MkdirAll(s.opts.RecordingWorkDir, 0700); e != nil {
		return nil, 0, none, e
	}
	source, kept := s.recordingWorkFiles(rec)
	defer os.Remove(source)
	file, e := os.OpenFile(source, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if e != nil {
		return nil, 0, none, e
	}
	limit := s.recordingMaxBytes()
	size, e := io.Copy(file, io.LimitReader(output, limit+1))
	if e = errors.Join(e, file.Close()); e != nil {
		return nil, 0, none, e
	}
	if size == 0 || size > limit || (rec.EgressSize > 0 && size != rec.EgressSize) {
		return nil, 0, none, errRecordingCutUnproven
	}
	unproven := func() (*os.File, time.Duration, time.Time, error) {
		_ = os.Remove(kept)
		if ctx.Err() != nil {
			return nil, 0, none, ctx.Err() // cut off, not disproven: retried
		}
		return nil, 0, none, errRecordingCutUnproven
	}
	length, e := trimmer.Length(ctx, source)
	if e != nil {
		return unproven()
	}
	cut, e := recordingCut(rec, length)
	if e != nil || cut <= recordingTrimAllowance {
		return unproven()
	}
	if e := trimmer.Trim(ctx, source, kept, cut-recordingTrimAllowance); e != nil {
		return unproven()
	}
	// The proof is the file itself: its last packet ends before the cut.
	measured, e := trimmer.Length(ctx, kept)
	if e != nil || measured > cut {
		return unproven()
	}
	if e := os.Chmod(kept, 0600); e != nil {
		return unproven()
	}
	result, e := os.Open(kept)
	if e != nil {
		return nil, 0, none, e
	}
	return result, measured, rec.WithdrawnAt.Add(-recordingCutMargin), nil
}

// Room messages about a recording somebody withdrew from. They name nobody.
const (
	recordingDiscardedBody = "The recording of this call was stopped because not everyone agreed to it. It was not kept."
	recordingKeptPartBody  = "The recording of this call was stopped because someone withdrew consent. Only the part before that was kept; everything after it was deleted."
)

// tellRoom posts one plain message about the recording as the person who
// asked for it, so people without the call screen (and older clients) learn
// the outcome. Someone who may no longer post in the room posts nothing.
func (s *Server) tellRoom(tx *gorm.DB, rec ConnectCallRecording, kind, body string) error {
	scope, e := conversationAccess(tx, rec.RequestedBy, rec.CompanyID, rec.ConversationID)
	if e == nil {
		notice := SendMessageInput{ClientMessageID: kind + ":" + rec.ID, Body: body}
		var m Message
		if m, _, e = s.postMessage(tx, scope, outgoingMessage{Input: notice, Hash: payloadHash(notice)}); e == nil {
			e = markNotice(tx, rec.CompanyID, m.ID, noticeRecordingOutcome)
		}
	}
	var refused *apiError
	if errors.As(e, &refused) {
		return nil
	}
	return e
}
