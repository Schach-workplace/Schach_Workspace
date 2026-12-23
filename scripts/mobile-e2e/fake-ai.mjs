// Test answers of the AI for the local test server. It speaks the small part of the Ollama
// interface that the server uses, and always answers with words from the given sources.
// No model, no download, no internet. Runs in the container "ai" (see compose.yaml).
import http from "node:http";
import { pathToFileURL } from "node:url";

const HOST = "127.0.0.1";
const PORT = 11434;
const MODEL = "qwen3:4b-instruct-2507-q4_K_M";
const DIGEST = "0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0";

const short = (text, max) => {
  const letters = Array.from(String(text ?? "").replace(/\s+/g, " ").trim());
  return letters.length > max ? `${letters.slice(0, max - 3).join("")}...` : letters.join("");
};

export function answer(prompt) {
  const input = JSON.parse(prompt);
  const sources = (input.selectedSources ?? []).filter((source) => source?.key && short(source.text, 10));
  const claims = (count) =>
    sources.slice(0, count).map((source) => ({ text: short(source.text, 200), sourceKeys: [source.key], confidence: "supported" }));
  const first = sources[0];
  switch (input.operation) {
    case "summary":
      return { claims: claims(3) };
    case "action_draft":
      return {
        candidates: first
          ? [
              {
                kind: "task",
                title: short(first.text, 120),
                description: short(first.text, 400),
                sourceKeys: [first.key],
                ownerId: null,
                dueDate: null,
                reviewerId: null,
                amountMinor: null,
                currency: null,
                unresolved: ["owner", "dueDate"],
              },
            ]
          : [],
      };
    case "report_explanation":
      return {
        items: Object.entries(input.facts ?? {})
          .filter(([, fact]) => fact.Relations?.length)
          .slice(0, 3)
          .map(([key, fact]) => ({
            factKey: key,
            relation: fact.Relations[0],
            explanationCode: "selected_fact_v1",
            sourceKeys: fact.SourceKeys,
          })),
      };
    case "meeting_recap":
      return {
        summary: claims(3),
        actionItems: first
          ? [
              {
                title: short(first.text, 120),
                description: short(first.text, 400),
                sourceKeys: [first.key],
                unresolved: ["owner", "dueDate"],
              },
            ]
          : [],
      };
    default:
      return undefined;
  }
}

async function readJson(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 4 * 1024 * 1024) throw new Error("too large");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

async function handle(request, response) {
  const send = (status, body) => {
    const text = JSON.stringify(body);
    response.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
    response.end(text);
  };
  const route = `${request.method} ${request.url}`;
  if (route === "GET /api/version") return send(200, { version: "0.40.6" });
  if (route === "GET /api/tags") return send(200, { models: [{ name: MODEL, digest: DIGEST }] });
  if (route === "POST /api/show") return send(200, { capabilities: ["completion"] });
  if (route !== "POST /api/generate") return send(404, { error: "not found" });
  let body;
  let result;
  try {
    body = await readJson(request);
    result = answer(body.prompt);
  } catch {
    return send(400, { error: "bad request" });
  }
  if (!result) {
    console.log("fake AI: unknown operation, answered with 400");
    return send(400, { error: "unknown operation" });
  }
  return send(200, {
    model: body.model,
    response: JSON.stringify(result),
    done: true,
    done_reason: "stop",
    prompt_eval_count: 200,
    eval_count: 100,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--check")) {
    const ok = await fetch(`http://${HOST}:${PORT}/api/version`).then((r) => r.ok, () => false);
    process.exit(ok ? 0 : 1);
  }
  http
    .createServer((request, response) => {
      handle(request, response).catch(() => response.destroy());
    })
    .listen(PORT, HOST, () => console.log(`fake AI on ${HOST}:${PORT}`));
}
