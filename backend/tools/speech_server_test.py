#!/usr/bin/env python3
"""Tests of speech_server.py with a fake model. They need no faster-whisper.

Run from the root of the repository:
    PYTHONUTF8=1 python -m unittest backend/tools/speech_server_test.py -v
"""
import http.client
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import unittest
import weakref
from unittest import mock
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import speech_server  # noqa: E402

try:
    import numpy
except ImportError:  # the service then gets the bytes themselves
    numpy = None

SECRET_TEXT = 'Budget des Projekts Falke'
SECRET_HINT = 'Yatindra Kulkarni'
TOKEN = 'token-for-tests-0123456789'
IDENTITY = speech_server.build_identity('1.2.1', 'whisper-test', 'ab' * 32)


class Segment:
    def __init__(self, start, end, text):
        self.start, self.end, self.text = start, end, text


class Info:
    def __init__(self, language):
        self.language = language


class FakeModel:
    supported_languages = ['mr', 'en', 'hi', 'yue', 'not a code']

    def __init__(self):
        self.calls = []
        self.segments = [Segment(0.0, 1.5, ' ' + SECRET_TEXT + ' '), Segment(1.5, 1.6, '  '), Segment(1.6, 4.2104, 'ist fertig.')]
        self.detected = 'en'
        self.entered = threading.Event()
        self.gate = None
        self.error = None
        self.chances = []

    def detect_language(self, audio=None):
        return self.chances[0][0], self.chances[0][1], self.chances

    def transcribe(self, audio, **options):
        self.calls.append((audio, options))
        self.entered.set()
        if self.gate is not None:
            self.gate.wait(20)
        if self.error is not None:
            raise self.error
        return iter(self.segments), Info(options.get('language') or self.detected)


def pcm(seconds=5.0):
    return b'\x00\x40' * int(seconds * speech_server.SAMPLE_RATE)  # every sample is 0.5


class ServiceCase(unittest.TestCase):
    token = ''
    workers = 2
    busy_wait = 5.0
    max_waiting = 4
    load = True
    only = ()

    def setUp(self):
        self.lines = []
        self.model = FakeModel()
        self.service = speech_server.SpeechService(
            token=self.token, workers=self.workers, busy_wait=self.busy_wait, max_waiting=self.max_waiting,
            log=self.lines.append, only=self.only, to_samples=None if numpy is not None else (lambda data: data))
        self.failed = threading.Event()
        self.service.on_load_failure = self.failed.set
        self.httpd = speech_server.make_server(self.service, '127.0.0.1', 0)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, kwargs={'poll_interval': 0.02}, daemon=True)
        self.thread.start()
        if self.load:
            self.service.start_loading(lambda: self.model, IDENTITY).join(5)

    def tearDown(self):
        if self.model.gate is not None:
            self.model.gate.set()
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(5)

    def call(self, method, path, body=None, headers=None, token=None):
        headers = dict(headers or {})
        if token is None:
            token = self.token
        if token:
            headers['Authorization'] = 'Bearer ' + token
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        try:
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            raw = response.read()
            return response.status, json.loads(raw), response
        finally:
            connection.close()

    def raw(self, request):
        """Sends bytes as they are and returns (status, JSON) of the answer."""
        with socket.create_connection(('127.0.0.1', self.port), timeout=10) as s:
            s.sendall(request)
            data = b''
            while True:
                chunk = s.recv(65536)
                if not chunk:
                    break
                data += chunk
        head, _, body = data.partition(b'\r\n\r\n')
        return int(head.split()[1]), json.loads(body), head.decode('latin-1')

    def wait_lines(self, count):
        for _ in range(200):
            if len([line for line in self.lines if ' route=' in line]) >= count:
                return
            threading.Event().wait(0.01)


class HealthTest(ServiceCase):
    load = False

    def test_not_ready_then_ready(self):
        for method, path, body in (('GET', '/health', None), ('GET', '/languages', None), ('POST', '/transcribe', pcm(1))):
            status, answer, _ = self.call(method, path, body)
            self.assertEqual((status, answer), (503, {'error': 'not_ready'}), path)
        self.assertEqual(self.model.calls, [])

        gate = threading.Event()

        def factory():
            gate.wait(5)
            return self.model
        loading = self.service.start_loading(factory, IDENTITY)
        self.assertEqual(self.call('GET', '/health')[0], 503)
        gate.set()
        loading.join(5)
        status, answer, response = self.call('GET', '/health')
        self.assertEqual(status, 200)
        self.assertEqual(answer, {'ok': True, 'identity': 'faster-whisper/1.2.1/whisper-test/abababababab', 'workers': 2})
        self.assertEqual(response.getheader('Content-Type'), 'application/json; charset=utf-8')
        self.assertFalse(self.failed.is_set())

    def test_load_failure_stops_the_service(self):
        def factory():
            raise RuntimeError('/secret/path of the provider')
        self.service.start_loading(factory, IDENTITY).join(5)
        self.assertTrue(self.failed.is_set())
        self.assertEqual(self.call('GET', '/health')[0], 503)
        self.assertNotIn('secret', '\n'.join(self.lines))
        self.assertIn('speech model=failed error=RuntimeError', self.lines)

    def test_the_factory_can_be_replaced(self):
        with mock.patch.object(speech_server, 'create_model', return_value=self.model) as factory:
            self.service.start_loading(lambda: speech_server.create_model(Path('/m'), 3, 2), IDENTITY).join(5)
        factory.assert_called_once_with(Path('/m'), 3, 2)
        self.assertEqual(self.call('GET', '/health')[0], 200)
        self.assertNotIn('faster_whisper', sys.modules)


class RoutesTest(ServiceCase):
    def test_languages_are_the_sorted_codes_of_the_model(self):
        self.assertEqual(self.call('GET', '/languages')[:2], (200, {'languages': ['en', 'hi', 'mr', 'yue']}))

    def test_unknown_route_and_wrong_method(self):
        self.assertEqual(self.call('GET', '/nothing')[:2], (404, {'error': 'not_found'}))
        self.assertEqual(self.call('POST', '/health', b'ab')[:2], (405, {'error': 'method_not_allowed'}))
        status, answer, response = self.call('GET', '/transcribe')
        self.assertEqual((status, answer, response.getheader('Allow')), (405, {'error': 'method_not_allowed'}, 'POST'))

    def test_json_shape(self):
        status, answer, response = self.call('POST', '/transcribe', pcm(5))
        self.assertEqual(status, 200)
        self.assertEqual(answer, {'language': 'en', 'text': SECRET_TEXT + ' ist fertig.', 'startMs': 0, 'endMs': 4210})
        self.assertEqual(list(answer), ['language', 'text', 'startMs', 'endMs'])
        self.assertEqual(response.getheader('Cache-Control'), 'no-store')
        self.assertEqual(response.getheader('Server'), 'speech')

    def test_text_in_other_scripts_is_not_escaped(self):
        self.model.segments = [Segment(0.25, 2.0, 'नमस्ते, बैठक शुरू करते हैं')]
        self.model.detected = 'hi'
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        connection.request('POST', '/transcribe', body=pcm(3))
        raw = connection.getresponse().read()
        connection.close()
        self.assertIn('नमस्ते'.encode('utf-8'), raw)
        self.assertEqual(json.loads(raw), {'language': 'hi', 'text': 'नमस्ते, बैठक शुरू करते हैं', 'startMs': 250, 'endMs': 2000})

    def test_no_speech_is_an_empty_text(self):
        self.model.segments = []
        self.assertEqual(self.call('POST', '/transcribe', pcm(2))[:2], (200, {'language': 'en', 'text': '', 'startMs': 0, 'endMs': 0}))
        self.model.segments = [Segment(0.0, 2.0, '   ')]
        self.assertEqual(self.call('POST', '/transcribe', pcm(2))[:2], (200, {'language': 'en', 'text': '', 'startMs': 0, 'endMs': 0}))

    def test_times_stay_inside_the_sound(self):
        self.model.segments = [Segment(-1.0, 0.5, 'a'), Segment(0.5, 99.0, 'b')]
        self.assertEqual(self.call('POST', '/transcribe', pcm(2))[1], {'language': 'en', 'text': 'a b', 'startMs': 0, 'endMs': 2000})
        self.model.segments = [Segment(float('nan'), float('inf'), 'a')]
        self.assertEqual(self.call('POST', '/transcribe', pcm(2))[1], {'language': 'en', 'text': 'a', 'startMs': 0, 'endMs': 2000})

    def test_the_model_gets_the_samples_and_the_fixed_options(self):
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        audio, options = self.model.calls[0]
        self.assertEqual(options, {'beam_size': 5, 'vad_filter': False, 'condition_on_previous_text': False,
                                   'language': None, 'hotwords': None,
                                   'temperature': [0.0, 0.4], 'max_new_tokens': 80})
        if numpy is None:
            self.skipTest('numpy is not installed')
        self.assertEqual((audio.dtype, audio.shape), (numpy.float32, (16000,)))
        self.assertTrue(bool((audio == 0.5).all()))
        self.assertEqual(speech_server.pcm_to_samples(b'\x00\x80\xff\x7f').tolist(), [-1.0, 32767 / 32768])

    def test_language(self):
        self.assertEqual(self.call('POST', '/transcribe?language=hi', pcm(1))[:2][1]['language'], 'hi')
        self.assertEqual(self.model.calls[-1][1]['language'], 'hi')
        self.assertEqual(self.call('POST', '/transcribe?language=', pcm(1))[0], 200)
        self.assertIsNone(self.model.calls[-1][1]['language'])
        before = len(self.model.calls)
        for query in ('language=xx', 'language=EN', 'language=en&language=hi', 'language=not%20a%20code', 'language=en%0A'):
            self.assertEqual(self.call('POST', '/transcribe?' + query, pcm(1))[:2], (400, {'error': 'invalid_language'}), query)
        self.assertEqual(len(self.model.calls), before)

    def test_hints(self):
        def heard(header):
            self.assertEqual(self.call('POST', '/transcribe', pcm(1), None if header is None else {'X-Speech-Hints': header})[0], 200)
            return self.model.calls[-1][1]['hotwords']
        self.assertIsNone(heard(None))
        self.assertIsNone(heard('%20%0A'))
        self.assertEqual(heard(quote('Yatindra Kulkarni, प्रोजेक्ट गरुड़, Falke+1', safe='')), 'Yatindra Kulkarni, प्रोजेक्ट गरुड़, Falke+1')
        self.assertEqual(heard('a%00b%0D%0Ac%1B%7Fd%09e%E2%80%A8f'), 'a b c d e f')
        self.assertEqual(heard('ab%FFcd'), 'ab cd')  # not UTF-8
        self.assertEqual(heard(quote('क्ष' + '\u200d', safe='')), 'क्ष\u200d')  # the joiner of Indian scripts stays
        self.assertEqual(heard('x' * 1500), 'x' * 1000)
        long = heard(quote('ह' * 1200, safe=''))
        self.assertEqual(long, 'ह' * 1000)
        self.assertEqual(heard(quote('😀' * 1001, safe='')), '😀' * 1000)

    def test_one_connection_serves_many_requests(self):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        try:
            for _ in range(3):
                connection.request('POST', '/transcribe', body=pcm(1))
                response = connection.getresponse()
                self.assertEqual((response.status, response.getheader('Connection')), (200, None))
                response.read()
            connection.request('GET', '/health')
            self.assertEqual(connection.getresponse().status, 200)
        finally:
            connection.close()

    def test_a_failure_of_the_model_says_nothing(self):
        self.model.error = RuntimeError(SECRET_TEXT)
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[:2], (500, {'error': 'failed'}))
        self.model.error = None
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)  # the worker is free again
        self.assertNotIn(SECRET_TEXT, '\n'.join(self.lines))
        self.assertIn('speech transcribe=failed error=RuntimeError', self.lines)


class BodyTest(ServiceCase):
    def test_too_long(self):
        status, answer, response = self.call('POST', '/transcribe', b'\x00' * (speech_server.MAX_AUDIO_BYTES + 2))
        self.assertEqual((status, answer, response.getheader('Connection')), (413, {'error': 'too_long'}, 'close'))
        # The answer comes from the header alone: nothing of the body has to arrive.
        status, answer, _ = self.raw(b'POST /transcribe HTTP/1.1\r\nHost: x\r\nContent-Length: 99999999999\r\n\r\n')
        self.assertEqual((status, answer), (413, {'error': 'too_long'}))
        self.assertEqual(self.model.calls, [])

    def test_the_longest_sound_is_accepted(self):
        status, answer, _ = self.call('POST', '/transcribe', b'\x00' * speech_server.MAX_AUDIO_BYTES)
        self.assertEqual((status, answer['endMs']), (200, 4210))
        self.assertEqual(len(self.model.calls), 1)

    def test_odd_and_empty(self):
        self.assertEqual(self.call('POST', '/transcribe', b'\x00' * 3201)[:2], (400, {'error': 'invalid_audio'}))
        self.assertEqual(self.call('POST', '/transcribe', b'')[:2], (400, {'error': 'invalid_audio'}))
        self.assertEqual(self.model.calls, [])

    def test_length_is_required(self):
        head = b'POST /transcribe HTTP/1.1\r\nHost: x\r\n'
        for request in (head + b'\r\n',
                        head + b'Transfer-Encoding: chunked\r\n\r\n4\r\nabcd\r\n0\r\n\r\n',
                        head + b'Content-Length: -2\r\n\r\n',
                        head + b'Content-Length: 4\r\nContent-Length: 6\r\n\r\nabcd',
                        head + b'Content-Length: four\r\n\r\nabcd'):
            status, answer, text = self.raw(request)
            self.assertEqual((status, answer), (400, {'error': 'invalid_audio'}), request)
            self.assertIn('Connection: close', text)
        self.assertEqual(self.model.calls, [])

    def test_a_body_shorter_than_announced(self):
        with socket.create_connection(('127.0.0.1', self.port), timeout=10) as s:
            s.sendall(b'POST /transcribe HTTP/1.1\r\nHost: x\r\nContent-Length: 3200\r\n\r\n' + b'\x00' * 100)
            s.shutdown(socket.SHUT_WR)
            data = b''
            while chunk := s.recv(65536):
                data += chunk
        self.assertTrue(data.startswith(b'HTTP/1.1 400 '))
        self.assertTrue(data.endswith(b'{"error":"invalid_audio"}'))
        self.assertEqual(self.model.calls, [])


class TokenTest(ServiceCase):
    token = TOKEN

    def test_every_route_needs_the_token(self):
        for method, path, body in (('GET', '/health', None), ('GET', '/languages', None),
                                   ('POST', '/transcribe', pcm(1)), ('GET', '/nothing', None)):
            for headers in ({}, {'Authorization': 'Bearer ' + TOKEN + 'x'}, {'Authorization': 'Bearer ' + TOKEN[:-1]},
                            {'Authorization': 'Basic ' + TOKEN}, {'Authorization': TOKEN}, {'Authorization': 'Bearer'}):
                status, answer, _ = self.call(method, path, body, headers, token='')
                self.assertEqual((status, answer), (401, {'error': 'unauthorized'}), (path, headers))
        self.assertEqual(self.model.calls, [])

    def test_the_token_opens(self):
        self.assertEqual(self.call('GET', '/health')[0], 200)
        self.assertEqual(self.call('GET', '/languages')[0], 200)
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        self.assertEqual(self.call('GET', '/health', headers={'Authorization': 'bearer ' + TOKEN}, token='')[0], 200)

    def test_without_a_token_the_service_is_open(self):
        self.service.token = b''
        self.assertEqual(self.call('GET', '/health', token='')[0], 200)


class BlockedCase(ServiceCase):
    workers = 1

    def blocked(self):
        """One request holds the only worker until the gate opens."""
        self.model.gate = threading.Event()
        first = {}
        thread = threading.Thread(target=lambda: first.update(answer=self.call('POST', '/transcribe', pcm(1))[:2]))
        thread.start()
        self.assertTrue(self.model.entered.wait(5))
        return first, thread


class ModelRestTest(BlockedCase):
    load = False

    def begin(self, seconds):
        """Each load is a new holder of the model, so that the test sees whether the service still keeps one."""
        self.made = []

        class Loaded(FakeModel):
            pass

        def make():
            if self.broken:
                raise MemoryError('provider text')
            one = Loaded()
            one.gate, one.entered = self.model.gate, self.model.entered
            self.made.append(weakref.ref(one))
            return one
        self.broken = False
        self.service._rest.seconds = seconds
        self.service.start_loading(make, IDENTITY).join(5)

    def until(self, check):
        for _ in range(500):
            if check():
                return True
            threading.Event().wait(0.01)
        return False

    def asleep(self):
        return all(one() is None for one in self.made)

    def rest(self):
        return self.call('POST', '/rest')[:2]

    def test_rests_after_a_quiet_moment_and_comes_back(self):
        self.begin(0.05)
        self.assertTrue(self.until(self.asleep))  # also when nobody ever spoke
        self.assertEqual(self.call('GET', '/health')[0], 200)  # it is ready all the same, and health does not wake it
        self.assertEqual(len(self.made), 1)
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        self.assertEqual(len(self.made), 2)
        self.assertTrue(self.until(self.asleep))

    def test_rests_at_once_when_the_app_asks(self):
        self.begin(60)
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        self.assertFalse(self.asleep())
        self.assertTrue(self.until(lambda: self.rest() == (200, {'resting': True})))
        self.assertTrue(self.asleep())
        self.assertEqual(self.rest(), (200, {'resting': True}))
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        self.assertEqual(self.call('GET', '/rest')[0], 405)

    def test_never_rests_while_somebody_is_heard(self):
        self.model.gate = threading.Event()
        self.begin(0.05)
        first = {}
        thread = threading.Thread(target=lambda: first.update(answer=self.call('POST', '/transcribe', pcm(1))[:2]))
        thread.start()
        self.assertTrue(self.model.entered.wait(5))
        self.assertEqual(self.rest(), (200, {'resting': False}))
        threading.Event().wait(0.2)
        self.assertFalse(self.asleep())
        self.model.gate.set()
        thread.join(10)
        self.assertEqual(first['answer'][0], 200)
        self.assertTrue(self.until(self.asleep))

    def test_stays_without_the_setting(self):
        self.begin(0)
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        self.assertEqual(self.rest(), (200, {'resting': False}))
        self.assertEqual(len(self.made), 1)

    def test_no_memory_to_come_back_is_a_failure_that_passes(self):
        self.begin(60)
        self.assertEqual(self.rest(), (200, {'resting': True}))
        self.broken = True
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[:2], (503, {'error': 'not_ready'}))
        self.broken = False
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)
        self.assertNotIn('provider text', ' '.join(self.lines))


class BusyTest(BlockedCase):
    busy_wait = 0.3

    def test_busy_after_the_wait(self):
        first, thread = self.blocked()
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[:2], (429, {'error': 'busy'}))
        self.assertEqual(self.call('GET', '/health')[0], 200)  # health never waits for a worker
        self.model.gate.set()
        thread.join(10)
        self.assertEqual(first['answer'][0], 200)
        self.assertEqual(len(self.model.calls), 1)
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)

    def test_a_waiting_request_runs_when_the_worker_is_free(self):
        self.service.busy_wait = 10
        first, thread = self.blocked()
        second = {}
        other = threading.Thread(target=lambda: second.update(answer=self.call('POST', '/transcribe', pcm(1))[:2]))
        other.start()
        threading.Event().wait(0.2)
        self.assertEqual(len(self.model.calls), 1)
        self.model.gate.set()
        thread.join(10)
        other.join(10)
        self.assertEqual((first['answer'][0], second['answer'][0], len(self.model.calls)), (200, 200, 2))

    def test_the_oldest_request_is_the_next(self):
        line, order = speech_server.WorkerLine(1), []
        line.take(5, lambda: False)

        def wait(number):
            line.take(20, lambda: False)
            order.append(number)
            line.give_back()
        threads = []
        for number in range(5):
            threads.append(threading.Thread(target=wait, args=(number,)))
            threads[-1].start()
            while len(line._waiting) <= number:
                threading.Event().wait(0.001)
        line.give_back()
        for thread in threads:
            thread.join(10)
        self.assertEqual(order, [0, 1, 2, 3, 4])

    def test_the_wait_is_longer_than_a_slow_pass(self):
        self.assertGreater(speech_server.BUSY_WAIT_SECONDS, 60)


class FullLineTest(BlockedCase):
    max_waiting = 0
    busy_wait = 30

    def test_busy_at_once_when_the_line_is_full(self):
        first, thread = self.blocked()
        status, answer, response = self.call('POST', '/transcribe', pcm(1))  # at once: the line is full
        self.assertEqual((status, answer, response.getheader('Connection')), (429, {'error': 'busy'}, 'close'))
        self.model.gate.set()
        thread.join(10)
        self.assertEqual(first['answer'][0], 200)


class LogTest(ServiceCase):
    token = TOKEN

    def test_one_line_per_request_without_sound_text_hints_or_token(self):
        start = len(self.lines)
        self.call('GET', '/health')
        self.call('POST', '/transcribe?language=hi', pcm(2.5), {'X-Speech-Hints': quote(SECRET_HINT, safe='')})
        self.call('POST', '/transcribe?language=xx', pcm(1))
        self.call('GET', '/' + SECRET_HINT.replace(' ', '') + '?q=' + SECRET_HINT.replace(' ', ''))
        self.call('GET', '/health', token='wrong-' + TOKEN)
        self.wait_lines(5)
        lines = self.lines[start:]
        self.assertEqual(len(lines), 5, lines)
        self.assertRegex(lines[0], r'^speech route=/health method=GET status=200 ms=\d+ audio_s=0\.00$')
        self.assertRegex(lines[1], r'^speech route=/transcribe method=POST status=200 ms=\d+ audio_s=2\.50$')
        self.assertRegex(lines[2], r'^speech route=/transcribe method=POST status=400 ms=\d+ audio_s=0\.00$')
        self.assertRegex(lines[3], r'^speech route=other method=GET status=404 ms=\d+ audio_s=0\.00$')
        self.assertRegex(lines[4], r'^speech route=/health method=GET status=401 ms=\d+ audio_s=0\.00$')
        everything = '\n'.join(self.lines)
        for secret in (SECRET_TEXT, 'Falke', 'fertig', SECRET_HINT, 'Yatindra', 'Kulkarni', TOKEN, 'language', '=hi', '=xx'):
            self.assertNotIn(secret, everything, secret)

    def test_nothing_goes_to_the_standard_streams(self):
        with mock.patch('sys.stderr') as stderr, mock.patch('sys.stdout') as stdout:
            self.call('POST', '/transcribe', pcm(1), {'X-Speech-Hints': quote(SECRET_HINT, safe='')})
            with socket.create_connection(('127.0.0.1', self.port), timeout=10) as s:
                s.sendall(b'BROKEN\r\n\r\n')  # not HTTP: the standard library answers and would log it
                while s.recv(65536):
                    pass
            self.wait_lines(1)
        self.assertEqual(stderr.write.call_args_list, [])
        self.assertEqual(stdout.write.call_args_list, [])


class ModelFilesTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / 'model'
        self.root.mkdir()
        self.pins = {}
        for name, content in (('config.json', b'{}'), ('model.bin', b'weights'), ('tokenizer.json', b'[]')):
            (self.root / name).write_bytes(content)
            self.pins[name] = speech_server.hashlib.sha256(content).hexdigest()

    def refused(self, reason, root=None, pins=None, ignore=()):
        with self.assertRaises(speech_server.Refused) as raised:
            speech_server.verify_model(root or self.root, pins or self.pins, ignore)
        self.assertEqual(str(raised.exception), reason)

    def test_a_matching_folder_gives_the_checksum_of_the_model(self):
        digest = speech_server.verify_model(self.root, self.pins)
        self.assertEqual(digest, speech_server.hashlib.sha256(b'weights').hexdigest())
        self.assertEqual(speech_server.build_identity('1.2.1', 'large-v3-turbo', digest), 'faster-whisper/1.2.1/large-v3-turbo/' + digest[:12])

    def test_a_changed_file_is_refused(self):
        (self.root / 'model.bin').write_bytes(b'other weights')
        self.refused('model identity: model.bin')

    def test_a_missing_file_is_refused(self):
        (self.root / 'tokenizer.json').unlink()
        self.refused('model path: tokenizer.json')

    def test_a_file_without_checksum_is_refused(self):
        (self.root / 'preprocessor_config.json').write_bytes(b'{}')
        self.refused('model file without checksum: preprocessor_config.json')
        speech_server.verify_model(self.root, self.pins, ('preprocessor_config.json',))
        (self.root / 'preprocessor_config.json').unlink()
        (self.root / '.cache').mkdir()  # hidden entries are never read by the model
        speech_server.verify_model(self.root, self.pins)

    def test_the_path_must_be_absolute_resolved_and_a_folder(self):
        self.refused('model path', root=Path('model'))
        self.refused('model path', root=self.root / '..' / 'model')
        self.refused('model path', root=self.root / 'model.bin')
        self.refused('model path', root=self.root.parent / 'nothing')

    def test_links_are_refused(self):
        target = self.root.parent / 'elsewhere.bin'
        target.write_bytes(b'weights')
        (self.root / 'model.bin').unlink()
        try:
            (self.root / 'model.bin').symlink_to(target)
            link = self.root.parent / 'link'
            link.symlink_to(self.root, target_is_directory=True)
        except OSError:
            self.skipTest('this system does not allow links')
        self.refused('model path: model.bin')
        self.refused('model path', root=link)

    def test_pins_file(self):
        file = self.root.parent / 'pins.json'
        file.write_text(json.dumps(self.pins), encoding='utf-8')
        self.assertEqual(speech_server.load_pins(str(file)), (self.pins, True))
        for wrong in ('', 'x', '[]', '{}', json.dumps({'config.json': self.pins['config.json']}),
                      json.dumps({**self.pins, 'model.bin': 'ABCDEF'}), json.dumps({**self.pins, 'model.bin': self.pins['model.bin'].upper()}),
                      json.dumps({**self.pins, '../model.bin': self.pins['model.bin']}), json.dumps({**self.pins, 'a/b': self.pins['model.bin']}),
                      json.dumps({**self.pins, '.hidden': self.pins['model.bin']}), json.dumps({**self.pins, 'x': 5})):
            file.write_text(wrong, encoding='utf-8')
            with self.assertRaises(speech_server.Refused, msg=wrong):
                speech_server.load_pins(str(file))
        with self.assertRaises(speech_server.Refused):
            speech_server.load_pins(str(self.root.parent / 'nothing.json'))

    def test_without_pins_only_the_tiny_model_of_the_old_program_starts(self):
        import whisper_transcribe
        pins, given = speech_server.load_pins('')
        self.assertEqual((pins, given), (whisper_transcribe.PINS, False))
        self.assertIsNot(pins, whisper_transcribe.PINS)
        self.assertIs(speech_server.VERSIONS, whisper_transcribe.VERSIONS)
        self.refused('model identity: config.json', pins=pins)  # this folder is not the tiny model


class StartTest(unittest.TestCase):
    def run_main(self, arguments, runtime=None):
        lines = []
        with mock.patch.object(speech_server, '_stderr_log', lines.append), \
                mock.patch.object(speech_server, 'verify_runtime', runtime or (lambda: None)), \
                mock.patch.object(speech_server, 'make_server', side_effect=AssertionError('must not listen')), \
                mock.patch.object(speech_server, 'create_model', side_effect=AssertionError('must not load')), \
                mock.patch.dict(os.environ, {'HF_HUB_OFFLINE': '0'}):
            code = speech_server.main(arguments)
            offline = [os.environ.get(name) for name in ('HF_HUB_OFFLINE', 'TRANSFORMERS_OFFLINE', 'HF_DATASETS_OFFLINE')]
        self.assertEqual(offline, ['1', '1', '1'])
        return code, lines

    def test_wrong_packages_refuse_the_start(self):
        def runtime():
            raise speech_server.Refused('package version: faster-whisper')
        with tempfile.TemporaryDirectory() as folder:
            code, lines = self.run_main(['--model', str(Path(folder).resolve())], runtime)
        self.assertEqual((code, lines), (2, ['speech refused to start: package version: faster-whisper']))

    def test_the_runtime_check(self):
        import importlib.metadata
        found = dict(speech_server.VERSIONS)

        def version(name):
            if found[name] is None:
                raise importlib.metadata.PackageNotFoundError(name)
            return found[name]

        def reason():
            with self.assertRaises(speech_server.Refused) as raised:
                speech_server.verify_runtime()
            return str(raised.exception)
        with mock.patch.object(importlib.metadata, 'version', version):
            with mock.patch.object(speech_server, 'PYTHON_VERSION', sys.version_info[:3]):
                speech_server.verify_runtime()
                found['ctranslate2'] = '4.8.3'
                self.assertEqual(reason(), 'package version: ctranslate2')
                found['ctranslate2'] = None
                self.assertEqual(reason(), 'package version: ctranslate2')
            with mock.patch.object(speech_server, 'PYTHON_VERSION', (2, 7, 18)):
                self.assertEqual(reason(), 'python version')
        self.assertEqual(speech_server.PYTHON_VERSION, (3, 14, 7))
        self.assertEqual(set(found), {'faster-whisper', 'av', 'ctranslate2', 'huggingface_hub'})

    def test_a_folder_that_is_not_the_tiny_model_needs_pins(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / 'model.bin').write_bytes(b'weights')
            code, lines = self.run_main(['--model', str(root)])
            self.assertEqual(code, 2)
            self.assertEqual(lines, ['speech refused to start: model path: config.json'])
            pins = root / 'pins.json'
            pins.write_text(json.dumps({'model.bin': speech_server.hashlib.sha256(b'other').hexdigest()}), encoding='utf-8')
            code, lines = self.run_main(['--model', str(root), '--pins', str(pins)])
            self.assertEqual((code, lines), (2, ['speech refused to start: model identity: model.bin']))

    def test_arguments(self):
        for wrong in (['--model', '/m', '--workers', '0'], ['--model', '/m', '--threads', '65'],
                      ['--model', '/m', '--listen', '8090'], ['--listen', '0.0.0.0:8090']):
            with mock.patch('sys.stderr'), self.assertRaises(SystemExit, msg=wrong):
                speech_server.main(wrong)


class AllowedLanguages(ServiceCase):
    only = ('en', 'hi', 'mr')

    def test_takes_the_most_likely_allowed_language(self):
        self.model.chances = [('si', 0.6), ('mr', 0.2), ('hi', 0.1), ('en', 0.05)]
        status, answer, _ = self.call('POST', '/transcribe', pcm())
        self.assertEqual((status, answer['language']), (200, 'mr'))
        self.assertEqual(self.model.calls[0][1]['language'], 'mr')

    def test_keeps_a_language_that_the_caller_names(self):
        self.call('POST', '/transcribe?language=hi', pcm())
        self.assertEqual(self.model.calls[0][1]['language'], 'hi')

    def test_offers_and_accepts_only_these(self):
        self.assertEqual(self.call('GET', '/languages')[1], {'languages': ['en', 'hi', 'mr']})
        self.assertEqual(self.call('POST', '/transcribe?language=yue', pcm())[0], 400)


class NoAllowedLanguage(ServiceCase):
    only = ('xx',)

    def test_does_not_start(self):
        self.assertTrue(self.failed.wait(5))
        self.assertFalse(self.service.ready)


class NoiseTest(ServiceCase):
    """Noise gives no words, and the model is not even asked."""

    def test_sound_without_a_voice_gives_no_text(self):
        self.service.voice = lambda samples: False
        status, body, _ = self.call('POST', '/transcribe', pcm())
        self.assertEqual((status, body['text'], body['startMs'], body['endMs']), (200, '', 0, 0))
        self.assertEqual(self.model.calls, [])
        self.service.voice = lambda samples: True
        self.assertNotEqual(self.call('POST', '/transcribe', pcm())[1]['text'], '')

    def test_dots_are_no_words(self):
        for text, words in (('. . .', False), ('-', False), ('', False), ('नमस्ते', True), ('ok', True), ('5', True)):
            self.assertEqual(speech_server.has_words(text), words, text)


class FakeIndian:
    """Answers by the loudness of the clip: its first sample is the key of the answers."""

    def __init__(self, answers):
        self.answers, self.asked = answers, []

    def hear(self, samples, languages=('hi', 'mr')):
        import speech_indian
        key = round(float(samples[len(samples) // 2]) * 10)
        self.asked.append((key, tuple(languages)))
        heard = [speech_indian.Heard(language, text, 40, 400, sure, fit)
                 for language, text, sure, fit in self.answers[key] if language in languages]
        return sorted(heard, key=lambda one: -one.fit)


def tone(tenth, seconds):
    return int(tenth * 3276.8).to_bytes(2, 'little', signed=True) * int(seconds * speech_server.SAMPLE_RATE)


@unittest.skipIf(numpy is None, 'numpy is only in the image')
class IndianTest(ServiceCase):
    only = ('en', 'hi', 'mr')
    HINDI, MARATHI, ENGLISH, SHORT, NOISE = 1, 2, 3, 4, 5
    ANSWERS = {
        HINDI: [('hi', 'काम हो गया', 0.96, -0.02), ('mr', 'काम ह गय', 0.8, -0.07)],
        MARATHI: [('hi', 'काम झल', 0.7, -0.1), ('mr', 'काम झाले', 0.95, -0.03)],
        ENGLISH: [('hi', 'द वर्क', 0.6, -0.25), ('mr', 'द वॉ', 0.5, -0.3)],
        SHORT: [('hi', 'हां', 0.7, -0.10), ('mr', 'हो', 0.7, -0.13)],
        NOISE: [('hi', 'क', 0.1, -0.5), ('mr', 'क', 0.1, -0.6)],
    }

    def setUp(self):
        super().setUp()
        self.service.indian = FakeIndian(self.ANSWERS)
        self.model.chances = [('en', 0.97), ('ur', 0.01), ('hi', 0.02)]
        self.model.segments = [Segment(0.0, 1.0, 'The work is done.')]

    def hear(self, sound, path='/transcribe', **headers):
        status, answer, _ = self.call('POST', path, sound, {name.replace('_', '-'): value for name, value in headers.items()})
        self.assertEqual(status, 200)
        return answer

    def test_hindi_and_marathi_do_not_need_whisper(self):
        for key, language, text in ((self.HINDI, 'hi', 'काम हो गया'), (self.MARATHI, 'mr', 'काम झाले')):
            self.assertEqual(self.hear(tone(key, 2)), {'language': language, 'text': text, 'startMs': 40, 'endMs': 400})
        self.assertEqual(self.model.calls, [])

    def test_english_comes_from_whisper(self):
        answer = self.hear(tone(self.ENGLISH, 2))
        self.assertEqual((answer['language'], answer['text']), ('en', 'The work is done.'))
        self.assertEqual(self.model.calls[0][1]['language'], 'en')

    def test_hindi_sounds_like_urdu_and_marathi_does_not(self):
        for chances, language in (([('ur', 0.3), ('hi', 0.6), ('en', 0.1)], 'hi'), ([('hi', 0.8), ('en', 0.2)], 'mr')):
            self.model.chances = chances
            self.assertEqual(self.hear(tone(self.SHORT, 2))['language'], language)
        self.assertEqual(self.model.calls, [])  # no words of Whisper are needed

    def test_a_short_answer_goes_on_in_the_language_before(self):
        self.model.chances = [('en', 0.94), ('hi', 0.05)]
        self.assertEqual(self.hear(tone(self.SHORT, 1))['language'], 'en')
        self.assertEqual(self.hear(tone(self.SHORT, 1), X_Speech_Before='hi')['text'], 'हां')
        self.assertEqual(self.hear(tone(self.SHORT, 1), X_Speech_Before='mr')['text'], 'हो')
        self.assertEqual(self.hear(tone(self.SHORT, 1), X_Speech_Before='xx')['language'], 'en')
        self.model.chances = [('en', 0.6), ('hi', 0.3)]
        self.assertEqual(self.hear(tone(self.SHORT, 1))['language'], 'mr')
        self.assertEqual(self.hear(tone(self.SHORT, 1), X_Speech_Before='en')['language'], 'en')

    def test_whisper_is_asked_about_each_sentence_alone(self):
        """One English sentence once took the Hindi ones beside it along: they came out empty."""
        asked = []

        def detect_language(audio=None):
            asked.append(len(audio))
            return 'en', 1.0, [('en', 1.0)] if float(audio[0]) > 0.25 and float(audio[0]) < 0.35 else [('ur', 0.4), ('hi', 0.6)]
        self.model.detect_language = detect_language
        rate = speech_server.SAMPLE_RATE
        answer = self.hear(tone(self.SHORT, 2) + tone(self.ENGLISH, 3) + tone(self.SHORT, 1),
                           X_Speech_Clips='0-%d,%d-%d,%d-%d' % (2 * rate, 2 * rate, 5 * rate, 5 * rate, 6 * rate))
        self.assertEqual([clip['language'] for clip in answer['clips']], ['hi', 'en', 'hi'])
        self.assertEqual((answer['clips'][0]['text'], answer['clips'][2]['text'], asked), ('हां', 'हां', [2 * rate, 3 * rate, rate]))

    def test_each_sentence_of_a_pack_has_its_own_language(self):
        gap, rate = tone(0, 1), speech_server.SAMPLE_RATE
        sound = tone(self.HINDI, 1) + gap + tone(self.ENGLISH, 2) + gap + tone(self.MARATHI, 1)
        self.model.segments = [Segment(2.1, 3.9, 'The work is done.')]
        answer = self.hear(sound, X_Speech_Clips='0-%d,%d-%d,%d-%d' % (rate, 2 * rate, 4 * rate, 5 * rate, 6 * rate))
        self.assertEqual([(clip['language'], clip['text']) for clip in answer['clips']],
                         [('hi', 'काम हो गया'), ('en', 'The work is done.'), ('mr', 'काम झाले')])
        self.assertEqual((answer['clips'][1]['startMs'], answer['clips'][2]['endMs']), (100, 400))
        given = self.model.calls[0][0]  # Whisper hears only the English sentence
        self.assertEqual((float(given[0]), float(given[-1])), (0.0, 0.0))
        self.assertGreater(float(given[3 * rate]), 0.2)

    def test_a_named_language_is_kept(self):
        self.assertEqual(self.hear(tone(self.ENGLISH, 2), '/transcribe?language=mr')['language'], 'mr')
        self.assertEqual(self.service.indian.asked, [(self.ENGLISH, ('mr',))])
        self.assertEqual(self.hear(tone(self.HINDI, 2), '/transcribe?language=en')['language'], 'en')

    def test_a_sound_that_fits_no_language_gives_no_text(self):
        self.model.chances = [('hi', 0.9)]
        self.assertEqual(self.hear(tone(self.NOISE, 2))['text'], '')


@unittest.skipIf(numpy is None, 'numpy is only in the image')
class SignsTest(unittest.TestCase):
    def test_repeated_signs_count_once_and_nothing_parts_them(self):
        import speech_indian
        signs = ['\u2581घ', 'र', '\u2581है', '<blk>']
        steps = [3, 0, 0, 1, 3, 1, 2, 3]
        chances = numpy.log(numpy.full((len(steps), 4), 0.01, numpy.float32))
        for step, sign in enumerate(steps):
            chances[step, sign] = numpy.log(0.97)
        heard = speech_indian.read_signs(chances, signs, 'hi')
        self.assertEqual((heard.text, heard.start, heard.end), ('घरर है', 40, 280))
        self.assertAlmostEqual(heard.sure, 0.97, places=3)
        self.assertEqual(speech_indian.read_signs(chances[:1], signs, 'hi').text, '')

    def test_the_picture_of_the_sound(self):
        import speech_indian
        for count in (1, 200, 16000, 16001):
            picture = speech_indian.features(numpy.ones(count, numpy.float32) * 0.1)
            self.assertEqual(picture.shape, (80, max(count // 160, 1)))
            self.assertTrue(numpy.isfinite(picture).all())


class WorkLimit(ServiceCase):
    def test_one_sentence_has_a_limit_and_one_second_try(self):
        self.call('POST', '/transcribe', pcm(5))
        options = self.model.calls[0][1]
        self.assertEqual((options['temperature'], options['max_new_tokens']), ([0.0, 0.4], 240))

    def test_the_limit_fits_beside_hints(self):
        self.assertEqual(speech_server._token_limit(30000, None), 440)
        self.assertEqual(speech_server._token_limit(3000, 'Kumkang'), 160)
        self.assertIsNone(speech_server._token_limit(20000, 'Kumkang'))

    def test_reads_the_list_of_languages(self):
        self.assertEqual(speech_server._languages('en, hi,en'), ('en', 'hi'))
        self.assertEqual(speech_server._languages(''), ())
        with self.assertRaises(Exception):
            speech_server._languages('en,not a code')


SECOND = speech_server.SAMPLE_RATE


def clip_header(*clips):
    return {'X-Speech-Clips': ','.join('%d-%d' % (start * SECOND, end * SECOND) for start, end in clips)}


class ClipsTest(ServiceCase):
    """Several sentences in one request."""

    def texts(self, segments, *clips, seconds=20):
        self.model.segments = [Segment(*segment) for segment in segments]
        status, answer, _ = self.call('POST', '/transcribe', pcm(seconds), clip_header(*clips))
        self.assertEqual(status, 200)
        every = [word for _, _, text in segments for word in text.split()]
        self.assertEqual(sorted(word for clip in answer['clips'] for word in clip['text'].split()), sorted(every))  # none lost, none doubled
        return [clip['text'] for clip in answer['clips']]

    def test_one_text_for_each_clip(self):
        self.model.segments = [Segment(0.1, 1.9, 'one'), Segment(3.0, 5.0, 'two'), Segment(5.0, 6.5, 'and more')]
        status, answer, _ = self.call('POST', '/transcribe', pcm(12), clip_header((0, 2), (3, 7), (8, 12)))
        self.assertEqual((status, answer), (200, {'language': 'en', 'text': 'one two and more', 'startMs': 100, 'endMs': 6500, 'clips': [
            {'text': 'one', 'startMs': 100, 'endMs': 1900}, {'text': 'two and more', 'startMs': 0, 'endMs': 3500}, {'text': '', 'startMs': 0, 'endMs': 0}]}))
        self.assertEqual(len(self.model.calls), 1)
        self.assertEqual(self.model.calls[0][1]['max_new_tokens'], 440)  # for the whole sound

    def test_a_segment_goes_to_exactly_one_clip(self):
        clips = ((0, 2), (3, 7), (8, 12))
        self.assertEqual(self.texts([(0, 2.4, 'a'), (2.4, 7.3, 'b'), (7.3, 12, 'c')], *clips), ['a', 'b', 'c'])  # times are not exact
        self.assertEqual(self.texts([(0, 7, 'a b'), (8, 12, 'c')], *clips), ['a b', '', 'c'])  # over two clips: the first
        self.assertEqual(self.texts([(1.8, 7, 'b')], *clips), ['', 'b', ''])  # it only touches the first
        self.assertEqual(self.texts([(2.1, 2.2, 'a'), (2.8, 2.9, 'b'), (19, 20, 'c')], *clips), ['a', 'b', 'c'])  # in the silence

    def test_times_stay_inside_the_clip(self):
        self.model.segments = [Segment(2.5, 99.0, 'two')]
        self.assertEqual(self.call('POST', '/transcribe', pcm(6), clip_header((0, 2), (3, 6)))[1]['clips'][1], {'text': 'two', 'startMs': 0, 'endMs': 3000})

    def test_the_header_is_strict(self):
        most = ','.join('%d-%d' % (n * 2, n * 2 + 1) for n in range(speech_server.MAX_CLIPS))
        self.assertEqual(self.call('POST', '/transcribe', pcm(1), {'X-Speech-Clips': most})[0], 200)
        calls = len(self.model.calls)
        for value in ('', 'a', '0', '0-', '0-10;20-30', '0-10, 20-30', '0-10,', '-1-10', '10-10', '20-10', '0-10,5-20', '20-30,0-10',
                      '0-16001', '0-1234567', '\xb2-9', most + ',200-201'):
            self.assertEqual(self.call('POST', '/transcribe', pcm(1), {'X-Speech-Clips': value.encode('latin-1')})[:2], (400, {'error': 'invalid_clips'}), value)
        self.assertEqual(self.raw(b'POST /transcribe HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\nX-Speech-Clips: 0-1\r\nX-Speech-Clips: 1-2\r\n\r\nabcd')[:2],
                         (400, {'error': 'invalid_clips'}))
        self.assertEqual(len(self.model.calls), calls)


class CallerGoneTest(BlockedCase):
    """A request whose caller gave up must not keep the model busy beside the next try."""
    only = ('en', 'hi')

    def setUp(self):
        super().setUp()
        self.model.chances = [('en', 0.9)]

    def send(self):
        s = socket.create_connection(('127.0.0.1', self.port), timeout=10)
        body = pcm(1)
        s.sendall(b'POST /transcribe HTTP/1.1\r\nHost: x\r\nContent-Length: %d\r\n\r\n' % len(body) + body)
        return s

    def statuses(self):
        return [line.split('status=')[1].split()[0] for line in self.lines if ' route=' in line]

    def test_a_waiting_request_is_dropped(self):
        first, thread = self.blocked()
        self.send().close()
        self.wait_lines(1)  # long before busy_wait, and while the worker is still taken
        self.assertEqual(self.statuses(), ['0'])
        self.model.gate.set()
        thread.join(10)
        self.assertEqual((first['answer'][0], len(self.model.calls)), (200, 1))

    def test_the_work_ends_before_the_next_run(self):
        hearing, go_on = threading.Event(), threading.Event()

        def detect_language(audio=None):
            hearing.set()
            go_on.wait(10)
            return 'en', 0.9, self.model.chances
        self.model.detect_language = detect_language
        caller = self.send()
        self.assertTrue(hearing.wait(5))
        caller.close()
        go_on.set()
        self.wait_lines(1)
        self.assertEqual((self.statuses(), self.model.calls), (['0'], []))
        self.assertEqual(self.call('POST', '/transcribe', pcm(1))[0], 200)  # the worker is free again

    def test_the_work_ends_between_two_windows(self):
        read = []

        def windows():
            for number in range(3):
                read.append(number)
                yield Segment(number, number + 1, 'word')
        self.model.segments = windows()
        with self.assertRaises(speech_server.CallerGone):
            self.service.transcribe(pcm(3), 'en', None, gone=lambda: bool(read))
        self.assertEqual(read, [0])


if __name__ == '__main__':
    unittest.main()
