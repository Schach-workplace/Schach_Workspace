#!/usr/bin/env python3
"""Speech service of the live captions and the meeting minutes: the model is loaded once. It stays in memory, or rests after a quiet moment
(--idle) and comes back with the next sentence.

Contract: docs/meeting-minutes/DECISIONS.md, section "Speech service". Plain HTTP on a private
network. No model-name resolution, no URL, no download, no file of the sound, and no log of the
sound, the text or the hints.
"""
import argparse
import collections
import ctypes
import gc
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import select
import signal
import socket
import sys
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
# One list of package versions and one set of checksums of the tiny model for both programs.
from whisper_transcribe import PINS as TINY_PINS, VERSIONS  # noqa: E402

INDIAN_LANGUAGES = ('hi', 'mr')

PYTHON_VERSION = (3, 14, 7)  # the same check as in whisper_transcribe.py
SAMPLE_RATE = 16000
MAX_AUDIO_BYTES = 960_000  # 30 s of 16 kHz mono signed 16 bit
MAX_HINT_CHARS = 1000
MAX_HINT_HEADER = 12 * MAX_HINT_CHARS  # one character is at most 12 percent-encoded characters
BUSY_WAIT_SECONDS = 90.0  # longer than one slow pass, so a request that waits gets its turn
CALLER_LOOK_SECONDS = 1.0  # how often a waiting request looks whether its caller is still there
MAX_CLIPS = 40  # sentences in one request
MAX_WAITING = 32  # requests that may wait for a worker; each holds at most MAX_AUDIO_BYTES
SOCKET_TIMEOUT_SECONDS = 60
DRAIN_SECONDS = 2
# Hindi and Marathi need far more tokens than English; fast speech in them stays under this
TOKENS_PER_SECOND = 40
# A small model that only tells speech from noise looks first. Whisper writes words for noise too, in any language.
# Careful values: a quiet voice must pass, because a lost sentence is worse than a line of nonsense.
VOICE_THRESHOLD = 0.35
VOICE_MIN_MS = 150
# Which language a sentence has (measured, docs/meeting-minutes/MODEL.md). The models for Hindi and Marathi
# (speech_indian.py) hear every sentence. When one of them is this sure, and fits better than the other, it is right:
# English gives at most 0.78. Else Whisper is asked about that sentence.
INDIAN_SURE = 0.85
INDIAN_CLEAR = 0.05
INDIAN_NOISE = 0.3  # less than this is no language at all
# English gives 0.90 to 1.00 for 'en'. Short pieces of Marathi reach 0.92. What the person spoke just before helps.
ENGLISH = {'': 0.93, 'en': 0.5, 'hi': 0.95, 'mr': 0.95}
# Spoken Hindi sounds like Urdu to Whisper, Marathi never does. Without Urdu it is Marathi, unless the Hindi model
# fits better by this much.
URDU = 0.06
HINDI_LEAD = {'': 0.12, 'en': 0.12, 'hi': 0.0, 'mr': 0.15}
INDIAN_FOLDER = 'indian'
ROUTES = {'/health': 'GET', '/languages': 'GET', '/transcribe': 'POST', '/rest': 'POST'}
_LANGUAGE = re.compile(r'^[a-z]{2,3}$')
_NAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')
_SHA256 = re.compile(r'^[0-9a-f]{64}$')
_CLIPS = re.compile(r'[0-9]{1,6}-[0-9]{1,6}(?:,[0-9]{1,6}-[0-9]{1,6})*')


class Refused(Exception):
    """The service must not start. The message is a fixed reason, never a provider error."""


class Busy(Exception):
    pass


class NoRoom(Exception):
    """The model rests and could not come back, mostly because the memory is full."""


class CallerGone(Exception):
    """Nobody waits for the answer any more, so the work on it ends."""


def verify_runtime():
    if sys.version_info[:3] != PYTHON_VERSION:
        raise Refused('python version')
    import importlib.metadata
    for name, expected in VERSIONS.items():
        try:
            found = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            found = None
        if found != expected:
            raise Refused('package version: ' + name)


def load_pins(path):
    """The checksums to trust: the given JSON file, or the ones of the tiny model."""
    if not path:
        return dict(TINY_PINS), False
    try:
        file = Path(path)
        if not file.is_file() or file.stat().st_size > 65536:
            raise ValueError
        pins = json.loads(file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        raise Refused('pins file') from None
    if not isinstance(pins, dict) or not 0 < len(pins) <= 64 or 'model.bin' not in pins:
        raise Refused('pins file')
    for name, digest in pins.items():
        if not isinstance(name, str) or not isinstance(digest, str) or not _SHA256.match(digest):
            raise Refused('pins file')
        if not name or name.startswith('.') or '/' in name or '\\' in name or '\x00' in name:
            raise Refused('pins file')
    return pins, True


def verify_model(root, pins, ignore=()):
    """Every pinned file has its checksum, and the folder holds no other file. Returns the
    checksum of model.bin."""
    root = Path(root)
    try:
        if not root.is_absolute() or root.resolve() != root or root.is_symlink() or not root.is_dir():
            raise Refused('model path')
        found = sorted(entry.name for entry in root.iterdir())
    except OSError:
        raise Refused('model path') from None
    for name in found:
        # A file without a recorded checksum must not be loaded. Hidden entries are never read.
        if name not in pins and name not in ignore and not name.startswith('.'):
            raise Refused('model file without checksum: ' + name)
    for name, digest in pins.items():
        path = root / name
        try:
            if path.is_symlink() or not path.is_file():
                raise Refused('model path: ' + name)
            with path.open('rb') as f:
                if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
                    raise Refused('model identity: ' + name)
        except OSError:
            raise Refused('model path: ' + name) from None
    return pins.get('model.bin', '')


def build_identity(version, name, model_sha256):
    return 'faster-whisper/%s/%s/%s' % (version, name, model_sha256[:12])


def set_offline():
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['TRANSFORMERS_OFFLINE'] = '1'
    os.environ['HF_DATASETS_OFFLINE'] = '1'
    os.environ['TOKENIZERS_PARALLELISM'] = 'false'


def create_model(root, threads, workers):
    """The only place that touches faster-whisper. Tests replace it with a fake."""
    set_offline()
    from faster_whisper import WhisperModel

    class OneLook(WhisperModel):
        """Most of the work on a short sentence is the first look at its sound. The library looks once to find the
        language and again to write the words. Here the second look takes the result of the first one."""
        _looks = threading.local()

        def detect_language(self, *args, **kwargs):
            self._looks.keep, self._looks.kept = True, None
            try:
                return super().detect_language(*args, **kwargs)
            finally:
                self._looks.keep = False

        def encode(self, features):
            kept, self._looks.kept = getattr(self._looks, 'kept', None), None
            if kept is None:
                kept = super().encode(features)
            if getattr(self._looks, 'keep', False):
                self._looks.keep, self._looks.kept = False, kept
            return kept

        def language_chances(self, samples):
            """How likely each language is. Looks only at the length of the sentence in place of 30 s."""
            from faster_whisper.audio import pad_or_trim
            features = self.feature_extractor(samples)
            steps = min(3000, (len(samples) // 160 + 199) // 100 * 100)
            return {code[2:-2]: chance for code, chance in
                    self.model.detect_language(super().encode(pad_or_trim(features, steps)))[0]}

        def forget(self):
            self._looks.kept = None

    return OneLook(str(root), device='cpu', compute_type='int8', local_files_only=True,
                   cpu_threads=threads, num_workers=workers)


def pcm_to_samples(pcm):
    import numpy
    return numpy.frombuffer(pcm, dtype='<i2').astype(numpy.float32) / 32768.0


def hears_voice(samples):
    """Whether somebody speaks in the sound. The model is part of the faster-whisper package."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps
    return bool(get_speech_timestamps(samples, VadOptions(
        threshold=VOICE_THRESHOLD, min_speech_duration_ms=VOICE_MIN_MS, min_silence_duration_ms=100)))


def has_words(text):
    """Dots and dashes alone are no words."""
    return any(unicodedata.category(c)[0] in 'LN' for c in text)


def clean_hints(raw):
    """The decoded X-Speech-Hints header: no control characters, at most MAX_HINT_CHARS."""
    if not raw:
        return None
    text = unquote(raw[:MAX_HINT_HEADER], encoding='utf-8', errors='replace')
    text = ''.join(' ' if unicodedata.category(c) in ('Cc', 'Cs', 'Zl', 'Zp') or c == '\ufffd' else c for c in text)
    text = ' '.join(text.split())[:MAX_HINT_CHARS].strip()
    return text or None


def read_clips(raw, samples):
    """The X-Speech-Clips header: 'first-end,first-end' counts samples, in order and without overlap.
    None without the header. ValueError for anything else."""
    if raw is None:
        return None
    if not _CLIPS.fullmatch(raw) or raw.count(',') >= MAX_CLIPS:
        raise ValueError('clips')
    clips, before = [], 0
    for part in raw.split(','):
        start, end = (int(number) for number in part.split('-'))
        if start < before or end <= start or end > samples:
            raise ValueError('clips')
        clips.append((start, end))
        before = end
    return clips


def choose_clip(start, end, clips):
    """The clip that a segment belongs to; all times in milliseconds. A segment that fills more than one clip goes
    to the first of them, else the largest overlap counts, and in the silence between two clips the nearest one.
    So every word has exactly one clip."""
    def overlap(clip):
        return min(end, clip[1]) - max(start, clip[0])  # below zero: how far away the clip is
    for index, clip in enumerate(clips):
        if overlap(clip) * 2 >= clip[1] - clip[0]:
            return index
    return max(range(len(clips)), key=lambda index: overlap(clips[index]))


def split_segments(segments, clips):
    """One text for each clip, with times that count from the start of the clip."""
    bounds = [(start * 1000 / SAMPLE_RATE, end * 1000 / SAMPLE_RATE) for start, end in clips]
    heard = [[] for _ in clips]
    for start, end, text in segments:
        heard[choose_clip(start, end, bounds)].append((start, end, text))
    answer = []
    for (first, last), parts in zip(bounds, heard):
        length = math.ceil(last - first)
        start = min(max(round(parts[0][0] - first), 0), length) if parts else 0
        end = min(max(round(parts[-1][1] - first), start), length) if parts else 0
        answer.append({'text': ' '.join(text for _, _, text in parts), 'startMs': start, 'endMs': end})
    return answer


def _milliseconds(seconds, fallback, limit):
    try:
        value = float(seconds)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(value):
        return fallback
    return min(max(round(value * 1000), 0), limit)


def _token_limit(milliseconds, hints):
    """Text, start signs and hints share 448 tokens; the library refuses a limit that does not fit in there."""
    tokens = 40 + milliseconds * TOKENS_PER_SECOND // 1000
    if hints:  # they take up to 223
        return tokens if tokens <= 210 else None
    return min(tokens, 440)


class WorkerLine:
    """The workers and the requests that wait for one, first come, first served."""

    def __init__(self, workers):
        self._free = workers
        self._waiting = collections.deque()
        self._changed = threading.Condition()

    def take(self, seconds, gone):
        """Waits for a worker. A caller that goes away meanwhile gets none: it may already ask again."""
        until, ticket = time.monotonic() + seconds, object()
        with self._changed:
            self._waiting.append(ticket)
            try:
                while self._free == 0 or self._waiting[0] is not ticket:
                    left = until - time.monotonic()
                    if left <= 0:
                        raise Busy()
                    self._changed.wait(min(left, CALLER_LOOK_SECONDS))
                    if gone():
                        raise CallerGone()
                self._free -= 1
            finally:
                self._waiting.remove(ticket)
                self._changed.notify_all()

    def give_back(self):
        with self._changed:
            self._free += 1
            self._changed.notify_all()


def give_memory_back():
    """Python and the C library keep what the model used. This returns it to the computer."""
    gc.collect()
    try:
        ctypes.CDLL('libc.so.6').malloc_trim(0)
    except (OSError, AttributeError):  # not glibc
        pass


class ModelRest:
    """Takes the model out of the memory when nobody speaks: after a quiet moment, or when the app asks because the
    model that writes the summary needs the room. The next sentence makes it again, which needs no new check of the
    files: the folder is mounted read-only. The unload_model of the library is not used: on a processor it freed
    almost nothing. seconds 0: the model always stays."""

    def __init__(self, seconds, log):
        self.seconds = seconds
        self.log = log
        self.model = None
        self._make = None
        self._users = 0
        self._timer = None
        self._lock = threading.Lock()

    def begin(self, make, model):
        """The model is loaded for the first time, and nobody speaks yet."""
        with self._lock:
            self._make, self.model = make, model
            self._arm()

    def wake(self):
        """The model. It stays at least until done is called."""
        with self._lock:
            self._stop_timer()
            if self.model is None:
                started = time.monotonic()
                try:
                    self.model = self._make()
                except Exception as error:  # never the provider's message
                    self.log('speech model=missing error=' + type(error).__name__)
                    raise NoRoom() from None
                self.log('speech model=awake ms=%d' % round((time.monotonic() - started) * 1000))
            self._users += 1
            return self.model

    def done(self):
        with self._lock:
            self._users -= 1
            self._arm()

    def rest(self):
        """Rest now, unless somebody is heard. Returns whether the model is out of the memory."""
        with self._lock:
            if self.seconds and not self._users:
                self._stop_timer()
                self._drop()
            return self._make is not None and self.model is None

    def _stop_timer(self):
        if self._timer is not None:
            self._timer.cancel()
            self._timer = None

    def _arm(self):
        if not self.seconds or self._users or self._timer is not None or self.model is None:
            return
        timer = threading.Timer(self.seconds, lambda: self._quiet(timer))
        timer.daemon = True
        self._timer = timer
        timer.start()

    def _quiet(self, timer):
        with self._lock:
            if self._timer is timer and not self._users:  # else somebody spoke meanwhile
                self._timer = None
                self._drop()

    def _drop(self):
        if self.model is not None:
            self.model = None
            give_memory_back()
            self.log('speech model=asleep')


def _stderr_log(line):
    print(line, file=sys.stderr, flush=True)


class SpeechService:
    def __init__(self, token='', workers=2, busy_wait=BUSY_WAIT_SECONDS, max_waiting=MAX_WAITING,
                 log=None, to_samples=None, only=(), idle=0, voice=None, indian=None):
        self.token = (token or '').encode('utf-8')
        self.busy_wait = busy_wait
        self.log = log or _stderr_log
        self.to_samples = to_samples or pcm_to_samples
        self.voice = voice or (lambda samples: True)
        self.indian = indian  # speech_indian.IndianModels, or None: Whisper hears every language
        self.on_load_failure = lambda: os._exit(2)
        self.identity = ''
        self.only = tuple(only)  # empty: every language of the model
        self.languages = []
        self._ready = threading.Event()
        self.workers = workers
        self._rest = ModelRest(idle, self.log)
        self._workers = WorkerLine(workers)
        self._slots = threading.BoundedSemaphore(workers + max_waiting)

    @property
    def ready(self):
        return self._ready.is_set()

    def start_loading(self, factory, identity):
        """Loads the model beside the listener; until it is there every route answers 503."""
        def run():
            try:
                model = factory()
                languages = sorted({str(code) for code in model.supported_languages if _LANGUAGE.match(str(code))})
                if self.only:
                    languages = [code for code in languages if code in self.only]
                if not languages:
                    raise ValueError('languages')
            except Exception as error:  # never the provider's message, a path or prose
                self.log('speech model=failed error=' + type(error).__name__)
                self.on_load_failure()
                return
            self.languages, self.identity = languages, identity
            self._rest.begin(factory, model)
            self._ready.set()
            self.log('speech model=ready identity=' + identity)
        thread = threading.Thread(target=run, name='speech-model', daemon=True)
        thread.start()
        return thread

    def enter(self):
        """A place in the line. Taken before the sound is read, so that memory stays bounded."""
        return self._slots.acquire(blocking=False)

    def leave(self):
        self._slots.release()

    def rest(self):
        return self._rest.rest()

    def _hear_language(self, model, samples):
        """The most likely one of the allowed languages. Marathi is otherwise often taken for Sinhala or Kannada."""
        if len(self.languages) == 1:
            return self.languages[0]
        _, _, chances = model.detect_language(audio=samples)
        chances = {str(code): chance for code, chance in chances}
        return max(self.languages, key=lambda code: chances.get(code, 0.0))

    @staticmethod
    def _clear(heard):
        return heard[0].sure >= INDIAN_SURE and (len(heard) < 2 or heard[0].fit - heard[1].fit >= INDIAN_CLEAR)

    @staticmethod
    def _choose(model, samples, heard, before):
        """The right one of the answers of the Indian models, or None: it is English."""
        ask = getattr(model, 'language_chances', None)
        chances = ask(samples) if ask else {str(code): chance for code, chance in model.detect_language(audio=samples)[2]}
        if chances.get('en', 0.0) >= ENGLISH[before]:
            return None
        answers = {one.language: one for one in heard}
        hindi, marathi = answers['hi'], answers['mr']
        if chances.get('ur', 0.0) >= URDU or hindi.fit - marathi.fit > HINDI_LEAD[before]:
            return hindi
        return marathi

    def _hear_mixed(self, samples, language, hints, clips, gone, before):
        """Hindi and Marathi from their own models, English from Whisper, each sentence in its own language."""
        whole = clips or [(0, len(samples))]
        answers, unclear, english = [None] * len(whole), [], []
        for index, (start, end) in enumerate(whole):
            if gone():
                raise CallerGone()
            if language == 'en':
                english.append(index)
                continue
            heard = self.indian.hear(samples[start:end], (language,) if language else INDIAN_LANGUAGES)
            answers[index] = heard[0]
            if not language and not self._clear(heard):
                unclear.append((index, heard))
        if not unclear and not english:
            return whole, answers, []

        def only(indexes):  # one window for all of them, with silence in the place of the others
            quiet = samples * 0
            for index in indexes:
                start, end = whole[index]
                quiet[start:end] = samples[start:end]
            return quiet
        model = self._rest.wake()
        try:
            for index, heard in unclear:
                if gone():
                    raise CallerGone()
                start, end = whole[index]
                if index:
                    before = answers[index - 1].language if answers[index - 1] else 'en'
                answers[index] = self._choose(model, samples[start:end], heard, before)
                if answers[index] is None:
                    english.append(index)
            if gone():
                raise CallerGone()
            for index in english:
                answers[index] = None
            parts, _ = self._whisper(model, only(english), 'en', hints, gone) if english else ([], '')
        finally:
            getattr(model, 'forget', lambda: None)()  # the first look belongs to this sentence only
            model = None
            self._rest.done()
        return whole, answers, parts

    def _whisper(self, model, samples, language, hints, gone):
        limit = math.ceil(len(samples) * 1000 / SAMPLE_RATE)
        # Without these two limits one unclear sentence of ten seconds can keep a worker busy for a minute:
        # the model tries again five times and each time writes until its own limit.
        segments, info = model.transcribe(
            samples, beam_size=5, vad_filter=False, condition_on_previous_text=False,
            temperature=[0.0, 0.4], max_new_tokens=_token_limit(limit, hints),
            language=language, hotwords=hints)
        parts = []
        for segment in segments:  # the model runs while this loop reads
            text = str(segment.text).strip()
            if has_words(text):
                start = _milliseconds(segment.start, 0, limit)
                parts.append((start, max(_milliseconds(segment.end, limit, limit), start), text))
            if gone():
                raise CallerGone()
        return parts, str(getattr(info, 'language', '') or '')

    def _mixed_answer(self, samples, language, hints, clips, gone, before):
        whole, answers, parts = self._hear_mixed(samples, language, hints, clips, gone, before)
        places = [index for index, answer in enumerate(answers) if answer is None]
        written = [None] * len(whole)
        for index, text in zip(places, split_segments(parts, [whole[i] for i in places]) if places else []):
            written[index] = {**text, 'language': 'en'}
        for index, heard in enumerate(answers):
            if heard is not None:
                length = math.ceil((whole[index][1] - whole[index][0]) * 1000 / SAMPLE_RATE)
                known = has_words(heard.text) and heard.sure >= INDIAN_NOISE
                written[index] = {'text': heard.text if known else '', 'startMs': min(heard.start, length) if known else 0,
                                  'endMs': min(heard.end, length) if known else 0, 'language': heard.language}
        said = [(one, whole[index][0] * 1000 // SAMPLE_RATE) for index, one in enumerate(written) if one['text']]
        answer = {'language': said[-1][0]['language'] if said else (language or ''),
                  'text': ' '.join(one['text'] for one, _ in said),
                  'startMs': said[0][1] + said[0][0]['startMs'] if said else 0,
                  'endMs': said[-1][1] + said[-1][0]['endMs'] if said else 0}
        if clips:
            answer['clips'] = written
        return answer

    def transcribe(self, pcm, language, hints, clips=None, gone=lambda: False, before=''):
        """The text of the sound. gone says that the caller went away: the work then ends before the next run of the
        model. One run cannot be stopped; it takes one window of 30 s."""
        self._workers.take(self.busy_wait, gone)
        model = None
        parts, heard = [], ''
        try:
            if gone():
                raise CallerGone()
            limit = math.ceil(len(pcm) // 2 * 1000 / SAMPLE_RATE)
            samples = self.to_samples(pcm)
            if not self.voice(samples):
                return self._answer(parts, heard, language, clips)
            if self.indian is not None:
                return self._mixed_answer(samples, language, hints, clips, gone, before)
            model = self._rest.wake()
            if not language and self.only:
                language = self._hear_language(model, samples)
                if gone():
                    raise CallerGone()
            parts, heard = self._whisper(model, samples, language, hints, gone)
        finally:
            if model is not None:
                getattr(model, 'forget', lambda: None)()
                model = None  # a rest right after this must find no one who holds the model
                self._rest.done()
            self._workers.give_back()
        return self._answer(parts, heard, language, clips)

    @staticmethod
    def _answer(parts, heard, language, clips):
        answer = {'language': heard if _LANGUAGE.match(heard) else (language or ''),
                  'text': ' '.join(text for _, _, text in parts),
                  'startMs': parts[0][0] if parts else 0, 'endMs': parts[-1][1] if parts else 0}
        if clips:
            answer['clips'] = split_segments(parts, clips)
        return answer


def make_handler(service):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        timeout = SOCKET_TIMEOUT_SECONDS

        def version_string(self):  # no Python version in the Server header
            return 'speech'

        def log_message(self, format, *args):  # the standard line holds the query; ours does not
            pass

        def do_GET(self):
            self._serve('GET')

        def do_POST(self):
            self._serve('POST')

        def _serve(self, method):
            started = time.monotonic()
            self._seconds = 0.0
            self._length, self._must_close = self._declared_length()
            self._unread = self._length or 0
            route = urlsplit(self.path).path
            try:
                status = self._route(method, route)
            except OSError:  # the caller went away or was too slow
                status = 0
                self.close_connection = True
            service.log('speech route=%s method=%s status=%d ms=%d audio_s=%.2f' % (
                route if route in ROUTES else 'other', method, status,
                round((time.monotonic() - started) * 1000), self._seconds))

        def _declared_length(self):
            """(bytes of the body or None, whether the connection cannot be used again)."""
            if self.headers.get('Transfer-Encoding') is not None:
                return None, True
            raw = self.headers.get_all('Content-Length') or []
            if not raw:
                return None, False
            if len(raw) != 1 or not re.fullmatch(r'[0-9]{1,12}', raw[0].strip()):
                return None, True
            return int(raw[0]), False

        def _send(self, status, payload, allow=None):
            body = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            close = self._must_close or self._unread > 0
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            if allow:
                self.send_header('Allow', allow)
            if close:
                self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()
            if close:
                self.close_connection = True
                self._drain()
            return status

        def _drain(self):
            """Reads and drops a bounded part of a refused body, so that the answer arrives."""
            left = min(self._unread, MAX_AUDIO_BYTES + 1)
            self._unread = 0
            try:
                self.connection.settimeout(DRAIN_SECONDS)
                while left > 0:
                    chunk = self.rfile.read(min(left, 65536))
                    if not chunk:
                        break
                    left -= len(chunk)
            except OSError:
                pass

        def _authorized(self):
            if not service.token:
                return True
            scheme, _, given = self.headers.get('Authorization', '').strip().partition(' ')
            given = given.strip().encode('latin-1', 'replace')  # the bytes as they came
            return hmac.compare_digest(given, service.token) and scheme.lower() == 'bearer'

        def _route(self, method, route):
            if not self._authorized():
                return self._send(401, {'error': 'unauthorized'})
            if route not in ROUTES:
                return self._send(404, {'error': 'not_found'})
            if method != ROUTES[route]:
                return self._send(405, {'error': 'method_not_allowed'}, allow=ROUTES[route])
            if not service.ready:
                return self._send(503, {'error': 'not_ready'})
            if route == '/health':
                return self._send(200, {'ok': True, 'identity': service.identity, 'workers': service.workers})
            if route == '/rest':
                return self._send(200, {'resting': service.rest()})
            if route == '/languages':
                return self._send(200, {'languages': service.languages})
            return self._transcribe()

        def _caller_gone(self):
            """The caller closed the connection. Bytes of a next request do not count as closed."""
            try:
                readable, _, _ = select.select([self.connection], [], [], 0)
                return bool(readable) and self.connection.recv(1, socket.MSG_PEEK) == b''
            except (OSError, ValueError):
                return True

        def _transcribe(self):
            length = self._length
            if self._must_close or length is None:  # no length: nothing says where the body ends
                self._must_close = True
                return self._send(400, {'error': 'invalid_audio'})
            if length > MAX_AUDIO_BYTES:
                return self._send(413, {'error': 'too_long'})
            if length == 0 or length % 2:
                return self._send(400, {'error': 'invalid_audio'})
            values = parse_qs(urlsplit(self.path).query, keep_blank_values=True).get('language', [''])
            if len(values) != 1 or (values[0] and values[0] not in service.languages):
                return self._send(400, {'error': 'invalid_language'})
            language = values[0] or None
            hints = clean_hints(self.headers.get('X-Speech-Hints'))
            before = self.headers.get('X-Speech-Before', '')
            before = before if before in service.languages else ''
            named = self.headers.get_all('X-Speech-Clips') or [None]
            try:
                clips = read_clips(named[0] if len(named) == 1 else '', length // 2)
            except ValueError:
                return self._send(400, {'error': 'invalid_clips'})
            if not service.enter():
                return self._send(429, {'error': 'busy'})
            try:
                pcm = self.rfile.read(length)  # never more than MAX_AUDIO_BYTES
                self._unread = 0
                if len(pcm) != length:
                    self._must_close = True
                    return self._send(400, {'error': 'invalid_audio'})
                self._seconds = length / 2 / SAMPLE_RATE
                try:
                    result = service.transcribe(pcm, language, hints, clips, self._caller_gone, before)
                except Busy:
                    return self._send(429, {'error': 'busy'})
                except NoRoom:
                    return self._send(503, {'error': 'not_ready'})
                except CallerGone:
                    self.close_connection = True
                    return 0
                except Exception as error:  # never the provider's message
                    service.log('speech transcribe=failed error=' + type(error).__name__)
                    return self._send(500, {'error': 'failed'})
                return self._send(200, result)
            finally:
                service.leave()

    return Handler


class SpeechHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, address, service):
        self.service = service
        super().__init__(address, make_handler(service))

    def handle_error(self, request, client_address):  # no traceback, no address
        error = sys.exception()
        self.service.log('speech connection=failed error=' + (type(error).__name__ if error else 'unknown'))


def make_server(service, host, port):
    return SpeechHTTPServer((host, port), service)


def _bounded(low, high):
    def parse(value):
        number = int(value)
        if not low <= number <= high:
            raise argparse.ArgumentTypeError('out of range')
        return number
    return parse


def _listen(value):
    host, _, port = value.rpartition(':')
    if not host or not port.isdigit() or not 0 < int(port) < 65536:
        raise argparse.ArgumentTypeError('host:port')
    return host, int(port)


def _languages(value):
    codes = [code.strip().lower() for code in value.split(',') if code.strip()]
    if any(not _LANGUAGE.match(code) for code in codes):
        raise argparse.ArgumentTypeError('language codes such as en,hi,mr')
    return tuple(dict.fromkeys(codes))


def main(argv=None):
    p = argparse.ArgumentParser(description='Speech service: faster-whisper, model loaded once.')
    p.add_argument('--model', required=True, help='absolute folder of the model')
    p.add_argument('--pins', default='', help='JSON file: file name to sha256. Without it only the tiny model starts')
    p.add_argument('--name', default='', help='name of the model in /health; default: the name of the folder')
    p.add_argument('--listen', default='0.0.0.0:8090', type=_listen)
    p.add_argument('--workers', default=2, type=_bounded(1, 16), help='transcriptions at the same time')
    p.add_argument('--threads', default=4, type=_bounded(1, 64), help='CPU threads of one transcription')
    p.add_argument('--languages', default=(), type=_languages,
                   help='languages that people speak, such as en,hi,mr. Empty: every language of the model')
    p.add_argument('--idle', default=0, type=_bounded(0, 86400),
                   help='seconds without speech after which the model leaves the memory. 0: it stays')
    args = p.parse_args(argv)
    set_offline()
    log = _stderr_log
    try:
        verify_runtime()
        pins, given = load_pins(args.pins)
        root = Path(args.model)
        ignore = ()
        if given and Path(args.pins).is_absolute() and Path(args.pins).parent == root:
            ignore = (Path(args.pins).name,)  # the checksum file may lie in the folder itself
        indian = None
        if (root / INDIAN_FOLDER).is_dir() and all(code in args.languages for code in ('en', *INDIAN_LANGUAGES)):
            import speech_indian
            verify_model(root / INDIAN_FOLDER, {**speech_indian.PINS})
            indian = speech_indian.IndianModels(root / INDIAN_FOLDER, args.threads)
        ignore += (INDIAN_FOLDER,)
        digest = verify_model(root, pins, ignore)
        name = args.name or ('whisper-tiny' if not given else root.name)
        if not _NAME.match(name):
            raise Refused('model name')
    except Refused as reason:
        log('speech refused to start: %s' % reason)
        return 2
    token = os.environ.get('SPEECH_TOKEN', '').strip()
    if not token:
        log('speech warning: SPEECH_TOKEN is empty, every caller on the network is accepted')
    service = SpeechService(token=token, workers=args.workers, log=log, only=args.languages,
                            idle=args.idle, voice=hears_voice, indian=indian)
    try:
        httpd = make_server(service, *args.listen)
    except OSError:
        log('speech refused to start: listen address')
        return 2
    service.start_loading(lambda: create_model(root, args.threads, args.workers),
                          build_identity(VERSIONS['faster-whisper'], name, digest) + ('+indic-conformer' if indian else ''))

    def stop(*_):  # as process 1 of a container there is no standard action for SIGTERM
        raise SystemExit(0)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    log('speech listening workers=%d threads=%d' % (args.workers, args.threads))
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
