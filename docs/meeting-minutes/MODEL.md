# Models of the meeting minutes: what was measured

2 January 2027, on the owner's laptop (Intel Core Ultra 7 155H), in Docker with 6 GB of memory. The computer was busy with
other work, so the times are upper values, not promises for the server.

## Sound to text: `turbo` (faster-whisper large-v3-turbo, int8)

Words that were wrong, in a small test of a few sentences for each language:

| Model | English | Hindi | Marathi | Memory |
|---|---|---|---|---|
| tiny (the old one) | 17 % | unusable | unusable | small |
| small | 12 % | 56 % | about 108 % | not noted |
| **turbo** | 9 % | **32 %** | 100 % of the words, 19 % of the letters | 1.9 GB, now 1.0 GB (see below) |
| medium | 9 % | 53 % | 73 % of the words, 15 % of the letters | about 2.0 GB |

- `turbo` is the choice: best in Hindi, as good as `medium` in English. Marathi is readable and not reliable with either.
- A few sentences are not enough for a final word. Repeat with more sentences and with real voices before the release to all.
- One pass takes the same time for 1 second and for 28 seconds of sound, because the model always works through a window of
  30 seconds. With 4 threads: one sentence of 1.4 s took 17.2 s, one of 4.3 s took 17.7 s, and **six sentences together
  (27.6 s) took 19.4 s**. Together the text was also better ("slab cycle" was right; alone it became "slide").
- In the first real meeting with sound (two people, 15 sentences, clear computer voices in English) no sentence was missing
  and no word was wrong.

## Text to summary: `qwen3:4b-instruct-2507-q4_K_M` in the local Ollama

The instruction was tried on two meetings: the real English one and a written Hindi one. All facts were right in every
version. One answer took 54 to 151 seconds.

| Instruction | English | Hindi |
|---|---|---|
| The one of the recap | first point is the greeting | five next steps, one with a wrong word ("reschedule") |
| Long list of rules | invents a reason ("approved repair cost") | loses all next steps |
| **The one in use** (`minutesContentPrompt`) | no greeting, no reasons, all facts | all facts, all next steps |
| The same with "add no step that nobody spoke about" | no change | no change |

What stays weak: the model likes to fill the list of next steps, for example "Verify pump readiness" although the pump was
ready. So the page says that the computer wrote it and nobody checked it, and a step names who said it, not who must do it.

## Memory and processor of the server

- The summary model needs about 3.7 GB while it writes.
- The speech model needed 1.9 GB. With `MALLOC_MMAP_THRESHOLD_=1048576` (set in the image) it needs 1.0 GB, because the
  C library then returns large blocks at once. The text is the same. One pass took 12.2 to 14.1 s in place of 10.0 to
  10.8 s.
- When nobody speaks the model leaves the memory: 84 to 129 MB stay. To load it again takes 14 to 17 s. The library's own
  `unload_model` freed almost nothing (1.66 GB, then 1.52 GB), so the service drops the whole model.
- With 6 GB for everything (database, server, calls, both models) the summary model was stopped by the system while the
  speech model was loaded. In one meeting all 3 tries of that time failed. So the speech model rests now while a summary is
  written, and there are 8 tries.
- Without a limit the speech service took every processor core, and the website did not answer for minutes. It needs a limit
  (`SPEECH_CPUS`) and a low priority.
- Open: the numbers of the real server. Without them nobody can say whether both models fit there.

## Real meetings on the test server of the laptop (2 January 2027)

Two people with sound on the website, 6 GB for everything. Times from the end of the meeting.

| Meeting | All text written | Summary ready |
|---|---|---|
| 115 s, a third person in the Android app | 52 s | 174 s, first try |
| 60 s, speech service gone all the time, server restarted after the end | 155 s (93 s after the service was back) | 261 s, first try |
| The one whose summary had failed: the host pressed "Try again" | was there | 189 s after the press |

No sentence was lost in any of them.
