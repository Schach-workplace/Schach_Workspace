#!/bin/sh
# Test answer for speech to text. It never listens to the sound, it always gives the same words.
# The server calls it like the real script: --verify, --languages, or --audio with --source-key.
set -eu

audio=
key=
lang=en
while [ $# -gt 0 ]; do
  case "$1" in
    --verify) exit 0 ;;
    --languages) printf '{"languages":["en","hi"]}\n'; exit 0 ;;
    --audio) audio=$2; shift ;;
    --source-key) key=$2; shift ;;
    --language) lang=$2; shift ;;
    --model) shift ;;
  esac
  shift
done

[ -f "$audio" ] || { echo "no audio file" >&2; exit 1; }
# The key goes into JSON as it is, so only simple signs are allowed.
case "$key" in
  '' | *[!A-Za-z0-9_.:/-]*) echo "unexpected source key" >&2; exit 1 ;;
esac

# 16 kHz, one channel, 16 bit: 32 bytes for each millisecond after a header of 44 bytes.
bytes=$(wc -c < "$audio")
end=$(( (bytes - 44) / 32 ))
[ "$end" -ge 1 ] || end=1

case "$lang" in
  hi) text='यह परीक्षण का पाठ है। चित्र जाँच के लिए तैयार हैं।' ;;
  *) lang=en; text='This is the test transcript. The gearbox drawings are ready for review.' ;;
esac
printf '{"language":"%s","segments":[{"startMs":0,"endMs":%s,"text":"%s","sourceKey":"%s"}]}\n' "$lang" "$end" "$text" "$key"
