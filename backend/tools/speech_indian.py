"""Hindi and Marathi for the speech service: the IndicConformer models of AI4Bharat (IIT Madras, MIT licence), as
ONNX files. They know these two languages far better than Whisper and need a fraction of its time. They write no
commas and full stops. docs/meeting-minutes/MODEL.md has the numbers and where the files come from.
"""
import threading

import numpy as np

# File name in the folder `indian`: checksum. Only these files are ever loaded.
PINS = {
    'hi.onnx': 'c2044177b6d44494fe40be755466845a4c7bd1b5a5d1f6a15b33b2b4ba6011cd',
    'hi.txt': '152e58dc9469feb8f74fb006245616ad7cd91b3f7a5ace72ec53f970db10c981',
    'mr.onnx': 'df2d4fb0af1a2b395e6f21f6536c5dfd6510e7db9b567b634f0bc0b412d34c93',
    'mr.txt': '1fa2b1c57360011169a4c47d987b41662ab1187c11fcbfa2af2bd827560b2f65',
}
LANGUAGES = ('hi', 'mr')
RATE = 16000
STEP_MS = 40  # the sound that one answer of the model stands for
WINDOW, HOP, SIZE, BANDS = 400, 160, 512, 80


def mel_bands():
    """The 80 bands of pitch that the models were trained with (scale of Slaney)."""
    top = 15 + np.log(RATE / 2 / 1000) / (np.log(6.4) / 27)
    points = np.linspace(0, top, BANDS + 2)
    edges = np.where(points < 15, points * 200 / 3, 1000 * np.exp((points - 15) * np.log(6.4) / 27))
    pitch = np.linspace(0, RATE / 2, SIZE // 2 + 1)
    rise = (pitch - edges[:-2, None]) / (edges[1:-1] - edges[:-2])[:, None]
    fall = (edges[2:, None] - pitch) / (edges[2:] - edges[1:-1])[:, None]
    return (np.maximum(0, np.minimum(rise, fall)) * (2 / (edges[2:] - edges[:-2]))[:, None]).astype(np.float32)


_BANDS = mel_bands()
_SHAPE = np.zeros(SIZE, np.float32)
_SHAPE[(SIZE - WINDOW) // 2:(SIZE + WINDOW) // 2] = np.hanning(WINDOW)


def features(samples):
    """The picture of the sound that the models read: 80 bands for every 10 ms."""
    count = max(len(samples) // HOP, 1)
    sound = np.pad(np.concatenate([samples[:1], samples[1:] - 0.97 * samples[:-1]]), SIZE // 2)
    frames = np.lib.stride_tricks.sliding_window_view(sound, SIZE)[::HOP][:count] * _SHAPE
    power = np.abs(np.fft.rfft(frames, axis=1)) ** 2
    picture = np.log(_BANDS @ power.T.astype(np.float32) + 2 ** -24)
    spread = picture.std(axis=1, ddof=1, keepdims=True) if picture.shape[1] > 1 else 0
    return ((picture - picture.mean(axis=1, keepdims=True)) / (spread + 1e-5)).astype(np.float32)


class Heard:
    """What one model wrote. sure: how sure it is of the signs it wrote, 0 to 1. fit: how well the whole sound fits
    the language, 0 is best; it compares two languages better than sure."""

    def __init__(self, language, text, start, end, sure, fit):
        self.language, self.text, self.start, self.end, self.sure, self.fit = language, text, start, end, sure, fit


def read_signs(chances, signs, language):
    """Takes the best sign of every step; repeated signs count once, the last sign of the list is 'nothing'."""
    nothing = len(signs) - 1
    best, sure = chances.argmax(axis=1), chances.max(axis=1)
    written = best != nothing
    fresh = written & (np.concatenate([[-1], best[:-1]]) != best)
    text = ' '.join(''.join(signs[i] for i in best[fresh]).replace('\u2581', ' ').split())
    if not text:
        return Heard(language, '', 0, 0, 0.0, float(sure.mean()) if len(sure) else -9.0)
    steps = np.flatnonzero(written)
    return Heard(language, text, int(steps[0]) * STEP_MS, (int(steps[-1]) + 1) * STEP_MS,
                 float(np.exp(sure[written]).mean()), float(sure.mean()))


class IndianModels:
    def __init__(self, folder, threads):
        import onnxruntime
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = threads
        # Memory goes back after each sentence; otherwise the longest sentence so far is kept for ever
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        # Waiting threads must not burn the processor that Whisper needs
        options.add_session_config_entry('session.intra_op.allow_spinning', '0')
        self._models = {}
        for language in LANGUAGES:
            with open('%s/%s.txt' % (folder, language), encoding='utf-8') as file:
                signs = [line.rsplit(' ', 1)[0] for line in file.read().split('\n') if line]
            session = onnxruntime.InferenceSession('%s/%s.onnx' % (folder, language), options,
                                                   providers=['CPUExecutionProvider'])
            self._models[language] = (session, signs)
        self._lock = threading.Lock()  # one sentence at a time: they are short, and each uses all threads

    def hear(self, samples, languages=LANGUAGES):
        """One answer for each language, the better fit first."""
        picture = features(samples)[None]
        length = np.array([picture.shape[2]], dtype=np.int64)
        answers = []
        with self._lock:
            for language in languages:
                session, signs = self._models[language]
                chances = session.run(['logprobs'], {'audio_signal': picture, 'length': length})[0][0]
                answers.append(read_signs(chances, signs, language))
        return sorted(answers, key=lambda heard: -heard.fit)
