// Compares speech models for the minutes. It asks a running speech service (docs/deploy/SPEECH_SERVICE.md)
// to write down sentences whose right text is known, and counts the wrong words and the time.
//
//   node scripts/speech-bench/bench.mjs http://127.0.0.1:8091 <folder> [sentences per language, default 12] [at the same time, default 1]
//
// It takes the languages in turn and starts nothing new after SECONDS_LIMIT (default 60), so a slow model gives a result too.
//
// The folder has one folder for each language (en_us, hi_in, mr_in) with test.tsv and the .wav files of the
// public collection google/fleurs (16 kHz, one channel). SPEECH_TOKEN is read from the environment.
import fs from "node:fs";

const [url, folder, perLanguage = "12", together = "1"] = process.argv.slice(2);
if (!url || !folder) { console.error("Give the address of the service and the folder."); process.exit(2); }
const headers = process.env.SPEECH_TOKEN ? { authorization: `Bearer ${process.env.SPEECH_TOKEN}` } : {};

// Only letters, marks and digits count, not commas or capital letters
const words = (s) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// The sound of a .wav file as 16 bit numbers, at most 29 seconds; null when the file is cut off or of another kind
function read(path) {
  const b = fs.readFileSync(path);
  let format = 0, bits = 0;
  for (let at = 12; at + 8 <= b.length; at += 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) & 1)) {
    const kind = b.toString("latin1", at, at + 4), size = b.readUInt32LE(at + 4), from = at + 8;
    if (kind === "fmt ") {
      format = b.readUInt16LE(from); bits = b.readUInt16LE(from + 14);
      if (b.readUInt16LE(from + 2) !== 1 || b.readUInt32LE(from + 4) !== 16000) return null;
    }
    if (kind !== "data") continue;
    if (from + size > b.length) return null;
    const step = bits / 8, count = Math.min(size / step, 29 * 16000), out = Buffer.alloc(count * 2);
    for (let i = 0; i < count; i++) {
      const v = format === 3 && bits === 32 ? b.readFloatLE(from + i * 4) * 32767 : b.readInt16LE(from + i * step);
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2);
    }
    return out;
  }
  return null;
}

const jobs = [];
for (const name of fs.readdirSync(folder).filter((n) => fs.existsSync(`${folder}/${n}/test.tsv`))) {
  let taken = 0;
  for (const line of fs.readFileSync(`${folder}/${name}/test.tsv`, "utf8").split("\n")) {
    const [, file, right] = line.split("\t");
    const path = `${folder}/${name}/${file}`;
    if (taken >= Number(perLanguage) || !file || !fs.existsSync(path)) continue;
    const pcm = read(path);
    if (!pcm || pcm.length < 32000) continue;
    taken++;
    jobs.push({ language: name.slice(0, 2), right, pcm });
  }
}

if (!jobs.length) { console.error("No sentence was found in this folder."); process.exit(1); }
// One sentence of each language, then the next one
const seen = {};
for (const job of jobs) job.turn = seen[job.language] = (seen[job.language] ?? 0) + 1;
jobs.sort((a, b) => a.turn - b.turn);
const limit = Number(process.env.SECONDS_LIMIT ?? 60) * 1000;
const sums = {};
const started = Date.now();
let next = 0;
async function worker() {
  while (next < jobs.length && Date.now() - started < limit) {
    const job = jobs[next++], t = Date.now();
    const r = await fetch(`${url}/transcribe`, { method: "POST", headers: { ...headers, "content-type": "application/octet-stream" }, body: job.pcm });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    const out = await r.json();
    const sum = (sums[job.language] ??= { sentences: 0, wrong: 0, words: 0, letters: 0, wrongLetters: 0, sound: 0, ms: 0, found: {}, examples: [] });
    const right = words(job.right), heard = words(out.text);
    sum.sentences++; sum.words += right.length; sum.wrong += distance(right, heard);
    sum.letters += right.join("").length; sum.wrongLetters += distance([...right.join("")], [...heard.join("")]);
    sum.sound += job.pcm.length / 32000; sum.ms += Date.now() - t;
    sum.found[out.language] = (sum.found[out.language] ?? 0) + 1;
    if (sum.examples.length < 2) sum.examples.push({ right: job.right, heard: out.text });
  }
}
await Promise.all(Array.from({ length: Number(together) }, worker));
const model = (await (await fetch(`${url}/health`, { headers })).json()).identity;
const sound = Object.values(sums).reduce((n, s) => n + s.sound, 0);
console.log(`\n${model}: ${Object.values(sums).reduce((n, s) => n + s.sentences, 0)} of ${jobs.length} sentences, ${Math.round(sound)} s of speech in ${((Date.now() - started) / 1000).toFixed(1)} s`);
for (const [language, s] of Object.entries(sums))
  console.log(`  ${language}: wrong words ${(100 * s.wrong / s.words).toFixed(0)} %, wrong letters ${(100 * s.wrongLetters / s.letters).toFixed(0)} %, ${(s.ms / 1000 / s.sound).toFixed(2)} s of work for 1 s of speech, language found ${JSON.stringify(s.found)}`);
if (process.env.EXAMPLES) for (const [language, s] of Object.entries(sums)) for (const e of s.examples) console.log(`  ${language}\n    right: ${e.right}\n    heard: ${e.heard}`);
