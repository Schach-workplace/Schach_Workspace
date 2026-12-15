type AudioContextConstructor = new () => AudioContext;

const RING_EVERY_MS = 3000;

/**
 * Plays a soft repeating ring for an incoming call and returns a stop function.
 * Browsers may refuse audio that no user gesture started (autoplay policy):
 * then the context stays suspended or resume() rejects. The ring is optional;
 * every failure is swallowed so the visual and announced alert still works.
 */
export function startRingtone(): () => void {
  const scope = globalThis as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  const Context = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Context) return () => {};
  let context: AudioContext;
  try {
    context = new Context();
  } catch {
    return () => {};
  }
  let stopped = false;
  const ring = () => {
    if (stopped) return;
    if (context.state !== 'running') {
      // Still blocked: try again on the next tick, silently.
      Promise.resolve()
        .then(() => context.resume())
        .then(() => {
          if (!stopped && context.state === 'running') ring();
        })
        .catch(() => {});
      return;
    }
    try {
      const now = context.currentTime;
      for (const offset of [0, 0.6]) {
        const tone = context.createOscillator();
        const volume = context.createGain();
        tone.frequency.value = 440;
        volume.gain.value = 0.08;
        tone.connect(volume).connect(context.destination);
        tone.start(now + offset);
        tone.stop(now + offset + 0.4);
      }
    } catch {
      /* A partial Web Audio implementation must not break the alert. */
    }
  };
  ring();
  const timer = setInterval(ring, RING_EVERY_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    Promise.resolve()
      .then(() => context.close())
      .catch(() => {});
  };
}
