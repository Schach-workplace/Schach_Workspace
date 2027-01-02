# Speech service

The speech service turns spoken sentences into text, for live captions and the transcript of a call, and for the minutes of a meeting. It is one container, named `speech`. It loads the speech model when it starts and keeps it in memory while people speak. After a quiet moment, or when a summary begins, the model leaves the memory, and the next sentence brings it back in about 15 seconds. The old way started a new program for every sentence and loaded the model again each time.

Only the app talks to it, over a private Docker network. It has no port on the server and no way to the internet.

The program is `backend/tools/speech_server.py`. Its routes, fields and error codes are described there.

> Meeting minutes are not in every release. Without them this service writes live captions only, and the `MINUTES_*` settings and the part "Where sentences wait" have no effect.

## What you need

1. A model folder on the server (see below).
2. A secret that the app and the speech service share.
3. These lines in the `.env` file of the server:

| Setting | Meaning | Default |
|---|---|---|
| `SPEECH_MODEL_DIR` | Folder of the model on the server, for example `/opt/schach/speech/model` | none, must be set |
| `SPEECH_TOKEN` | The shared secret. Make one with `openssl rand -hex 32` | none, must be set |
| `SPEECH_PINS` | Checksum file, as the container sees it: `/speech/model/pins.json` | empty: only the tiny model starts |
| `SPEECH_MODEL_NAME` | Name of the model that `/health` shows, for example `large-v3-turbo` | `whisper-tiny` without a checksum file, else `model` |
| `SPEECH_CPUS` | CPUs the container may use. Not more than the server has, or Docker refuses to start it | `4` |
| `SPEECH_CPU_SHARES` | Its part of the CPU when the computer has too much to do. Everything else has 1024 | `256` |
| `SPEECH_MEMORY` | Memory limit | `4g` |
| `SPEECH_IDLE` | Seconds without speech after which the model leaves the memory. `0`: it always stays | `120` |
| `SPEECH_WORKERS` | Requests worked on at the same time. The app asks for this number and never sends more | `2` |
| `SPEECH_LANGUAGES` | Languages that people speak in meetings. Empty: every language of the model | `en,hi,mr` |
| `SPEECH_THREADS` | CPU threads for one sentence. Workers times threads should not be more than `SPEECH_CPUS` | `2` |
| `MINUTES_ENABLED` | Minutes exist on this server. Live captions use this service in any case | `false` |
| `CAPTIONS_ASK_EACH_PERSON` | `true`: each person in a call is asked, and only who agrees is written down. `false`: everybody is written down and told so | `false` |
| `MINUTES_COMPANY_IDS` | Companies that may use minutes. Empty means all | empty |
| `MINUTES_SPOOL_MAX_BYTES` | The most sound that may wait on the disk, in bytes | `4294967296` (4 GiB) |

## Where sentences wait

The app keeps each spoken sentence as a small file until the speech service has written it down. So nothing is lost when the service is slow or the app restarts. The file is deleted as soon as its text is stored, and after 24 hours in any case. When the record of a meeting is deleted, its files go at once.

- The files are in the volume `minutes_spool`, in the app at `/app/minutes-spool` (`MINUTES_SPOOL_ROOT`). The overlay sets both.
- The folder must belong to the app (user 100) with mode `0700`. A new volume gets this from the image. If you use a folder of the server in its place, run `chown 100:101` and `chmod 700` on it first.
- One speaker makes about 115 MB in one hour of speech. One meeting may use 1 GiB, all together `MINUTES_SPOOL_MAX_BYTES`. When it is full, new sentences are lost. The minutes then say how many parts are missing, and the log says `error_class=full`.
- Do not put this volume into a backup. It holds sound, and the sound must be gone when the text is there.
- If the log says `meeting minutes unavailable: minutes waiting line has no usable folder`, the folder is missing, is not private or cannot be written. The app runs without minutes until it is right.
- One app container at a time works with the volume. A second one leaves the minutes to the first and takes over when that one stops.

## CPU, memory and time

Measured with `large-v3-turbo` on four threads:

| Sound in one request | Time |
|---|---|
| One sentence of 1.4 s | 17.2 s |
| One sentence of 4.3 s | 17.7 s |
| Six sentences, 27.6 s with one second of silence between them | 19.4 s |

The model always works through a window of 30 seconds. So the app sends several sentences of one person together, at most 28 seconds. This is about six times faster, and the text is better: the model heard "slab cycle" correctly in the six sentences, and wrote "slide" when that sentence was alone. A sentence waits up to 45 seconds for more of the same person. After the meeting everything that waits goes at once.

- **The website goes first.** In a test with a full meeting the service took every CPU. The database got none, and the website did not answer for minutes. So the container has `cpu_shares: 256`, a quarter of the usual share. This only counts while there is too little CPU. On a quiet computer the service still gets all of `SPEECH_CPUS`.
- **The app does not wait for the service** (`service_started`, not `service_healthy`). Before, a missing model or a wrong checksum kept the whole website down. Now only the minutes wait: the sentences stay on the disk until the service is there.
- **Memory.** The speech model takes about 1.0 GB, and 1.7 GB for a moment while it is loaded. The model that writes the summary (`deploy/compose.intelligence.yaml`) takes about 3.7 GB while it works. On a computer with 6 GB for everything the summary model was killed while both were loaded. So the app asks the speech model to rest (`POST /rest`) before it writes a summary. When another meeting speaks at that time, both are needed at once: plan 8 GB or more for a server with many meetings. A summary that fails is tried again 7 times within about 8 hours.
- **A busy computer.** One pass can take up to 60 seconds then. The app waits up to 4 minutes for an answer, and when answers are slow it sends one request at a time. When the app gives up or stops, the service drops the request before the next pass of the model. A pass that runs already cannot be stopped.

## The model folder

The service never downloads a model. Copy the folder to the server yourself, for example with `scp -r`.

The folder holds the files of one faster-whisper (CTranslate2) model, directly in it: `config.json`, `model.bin`, `tokenizer.json`, `vocabulary.txt`, and for some models a few more.

Rules:

- No links. Every file must be a real file.
- No other files or folders in it, except names that start with a dot, the checksum file and the folder `indian`.
- The folder `indian` holds the models for Hindi and Marathi: `hi.onnx`, `hi.txt`, `mr.onnx`, `mr.txt`. They write these two languages far better
  than Whisper. Their checksums are fixed in `speech_indian.py`; `docs/meeting-minutes/MODEL.md` says where the files come from. The service uses them
  when `SPEECH_LANGUAGES` has `en`, `hi` and `mr`, and then its name ends with `+indic-conformer`. Without the folder Whisper writes every language.
- The container runs as user 100, group 101 (the same as the app). It must be able to read the folder: `chmod -R a+rX /opt/schach/speech/model`.
- On a server with SELinux, Docker sets the right label on the folder by itself (`:ro,z` in the overlay). So use a folder of its own. Never point `SPEECH_MODEL_DIR` at a system folder such as `/usr` or `/home`.

The folder of the tiny model that the old program uses (`INTELLIGENCE_WHISPER_DIR`) works as it is. Its checksums are built into the program, so it needs no checksum file.

## The checksum file

Every other model needs a checksum file. It is a small JSON file that maps each file name to its SHA-256 checksum. The service checks every file against it at each start. If one file differs, it does not start.

This command prints the file for a folder:

```bash
cd /opt/schach/speech/model
sha256sum -- * | awk 'BEGIN { printf "{" } { sub(/^\*/, "", $2); printf "%s\n  \"%s\": \"%s\"", (NR > 1 ? "," : ""), $2, $1 } END { print "\n}" }'
```

It prints, for example (shortened to two files):

```json
{
  "config.json": "a73a28cdfe1c43ccc7202fa333d1f89c202477271407ae9a7f19afa52039cac8",
  "model.bin": "dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1"
}
```

Steps:

1. Run the command **before** `pins.json` is in the folder, and save the output outside the folder, for example `> /tmp/pins.json`.
2. Compare the checksums with the ones written down when the model was chosen (`docs/meeting-minutes/MODEL.md`). Only then you know that it is the right model.
3. Move the file into the model folder as `pins.json`, make it readable (`chmod a+r`), and set `SPEECH_PINS=/speech/model/pins.json`.

## Start

From `/opt/schach`, add the overlay to the usual command:

```bash
docker compose -f compose.yaml -f compose.production.yaml -f deploy/compose.speech.yaml up -d --build
```

The first build takes a few minutes. The first start of a large model can take a minute: the service first checks the files, then loads the model.

Use the same `-f` list in every later command. If you leave the overlay out, the app loses the address of the speech service (`SPEECH_URL`) and goes back to the old program.

## Check that it works

```bash
docker compose -f compose.yaml -f compose.production.yaml -f deploy/compose.speech.yaml ps speech
```

The state must be `healthy`.

To ask the service itself:

```bash
docker compose -f compose.yaml -f compose.production.yaml -f deploy/compose.speech.yaml exec speech \
  python3 -c "import os,urllib.request as u;r=u.Request('http://127.0.0.1:8090/health');r.add_header('Authorization','Bearer '+os.environ['SPEECH_TOKEN']);print(u.urlopen(r,timeout=4).read().decode())"
```

The answer looks like this:

```json
{"ok":true,"identity":"faster-whisper/1.2.1/whisper-tiny/dcb76c6586fc"}
```

The last part is the start of the checksum of `model.bin`. It tells you which model is really loaded.

The log shows one line for each request: the route, the status, the time in milliseconds and the length of the sound in seconds.

```bash
docker compose -f compose.yaml -f compose.production.yaml -f deploy/compose.speech.yaml logs speech --tail 30
```

## If it does not start

The log says `speech refused to start:` and a reason.

| Reason | What to do |
|---|---|
| `model path` | The folder is missing, is not readable for user 100, or is a link. Check `SPEECH_MODEL_DIR` and the rights |
| `model path: <file>` | This file is missing or is a link. Without `SPEECH_PINS` the service expects the four files of the tiny model |
| `model identity: <file>` | This file is not the one in the checksum file. Copy the model again. Do not change the checksum to make it fit |
| `model file without checksum: <file>` | The folder holds a file that the checksum file does not name. Remove it or make the checksum file again |
| `pins file` | The checksum file is missing, is not readable, or is not the JSON shown above |
| `package version`, `python version` | The image was not built from this repository. Build it again |

If the log says `speech model=failed`, the files match their checksums, but the program could not load them as a model. Check that the folder holds a faster-whisper (CTranslate2) model.

If the container starts again and again without such a line, the memory limit is too small for the model. Raise `SPEECH_MEMORY`.

If Docker says that the range of CPUs is too small, lower `SPEECH_CPUS` to the number of CPUs of the server.

## Limits

- One request is one piece of sound of at most 30 seconds (960,000 bytes: 16 kHz, one channel, 16 bit).
- One request holds at most 40 sentences (`X-Speech-Clips`).
- `SPEECH_WORKERS` requests are worked on at the same time. Up to 32 more wait, the oldest goes first. A request that waits more than 90 seconds gets the answer `busy`. This is longer than one slow pass.
- With the folder `indian` each sentence of a request has its own language. Without it, one request has one language: the one that is heard most. Inside one sentence there is always one language, and English words in a Hindi sentence are written in Hindi letters.
- Hints (names of people and projects) are at most 1,000 characters. Longer hints are cut.
- The container may use `SPEECH_CPUS` CPUs and `SPEECH_MEMORY` memory. A larger model needs more memory and more time for each sentence.

## What it never does

- It never opens a connection to the internet. Its network has no way out.
- It never downloads a model and never looks one up by name.
- It never writes the sound to a disk. The sound is in memory only while the sentence is written. The disk of the container is read-only.
- It never writes the sound, the text or the hints into the log.
- It never starts with a model file that does not match its checksum.
- Started with this overlay, it never answers without the secret.

## Tests

The tests use a stand-in for the model. They need no model and no extra package:

```bash
PYTHONUTF8=1 python -m unittest backend/tools/speech_server_test.py -v
```
