import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { newestVersion, playStore } from "./play.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = { client_email: "robot@example.test", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };

/** A pretend Google Play. `refuse` can answer a request with an error. */
function google({ track = {}, refuse = () => null } = {}) {
  const seen = [];
  const call = async (address, { method, body, headers }) => {
    const path = address.replace(/^https:\/\/[^/]+/, "").replace("/androidpublisher/v3/applications/com.schachengineers.workspace", "");
    const json = typeof body === "string" ? JSON.parse(body) : body;
    seen.push({ method, path, json, headers });
    const error = refuse(seen.at(-1));
    if (error) return new Response(error, { status: 400 });
    if (path === "/token") return Response.json({ access_token: "token-1" });
    if (path.startsWith("/upload")) return Response.json({ versionCode: 101 });
    if (path.endsWith("/details")) return Response.json({ defaultLanguage: "en-GB" });
    if (method === "GET") return Response.json(track);
    return Response.json({ id: "e1" });
  };
  return { call, seen };
}

test("sends a file to the testers, with the notes, and finishes", async () => {
  const { call, seen } = google();
  assert.deepEqual(await playStore(account, call).testers(Buffer.from("aab"), " Calls ring again. "), { versionCode: 101, status: "completed" });
  const put = seen.find((r) => r.method === "PUT");
  assert.equal(put.path, "/edits/e1/tracks/internal");
  assert.deepEqual(put.json.releases, [{ versionCodes: ["101"], releaseNotes: [{ language: "en-GB", text: "Calls ring again." }], status: "completed" }]);
  assert.equal(seen.at(-1).path, "/edits/e1:commit");
  assert.ok(seen.slice(1).every((r) => r.headers.authorization === "Bearer token-1"));
});

test("gives everybody the newest finished version of the testers, never a new file", async () => {
  const notes = [{ language: "en-GB", text: "Calls ring again." }];
  const track = { releases: [{ status: "draft", versionCodes: ["103"] }, { status: "completed", versionCodes: ["102"], releaseNotes: notes }, { status: "completed", versionCodes: ["99"] }] };
  const { call, seen } = google({ track });
  assert.deepEqual(await playStore(account, call).everybody(), { versionCode: 102, status: "completed" });
  const put = seen.find((r) => r.method === "PUT");
  assert.equal(put.path, "/edits/e1/tracks/production");
  assert.deepEqual(put.json.releases, [{ versionCodes: ["102"], releaseNotes: notes, status: "completed" }]);
  assert.ok(!seen.some((r) => r.path.startsWith("/upload")));
});

test("gives nothing to everybody when the testers have nothing", async () => {
  const { call, seen } = google({ track: { releases: [{ status: "draft", versionCodes: ["103"] }] } });
  await assert.rejects(playStore(account, call).everybody(), /Send one to them first/);
  assert.ok(!seen.some((r) => r.method === "PUT"));
  assert.throws(() => newestVersion(undefined), /no finished version/);
});

test("an app that was never public becomes a draft", async () => {
  const { call } = google({ refuse: (r) => (r.json?.releases?.[0].status === "completed" ? "Only releases with status draft may be created on draft app." : null) });
  assert.equal((await playStore(account, call).testers(Buffer.from("aab"), "")).status, "draft");
});

test("stops at any other answer, without the key in the words", async () => {
  const refused = google({ refuse: (r) => (r.path.startsWith("/upload") ? "Version code 101 has already been used." : null) });
  await assert.rejects(playStore(account, refused.call).testers(Buffer.from("aab"), ""), /already been used/);
  assert.ok(!refused.seen.some((r) => r.path.endsWith(":commit")));
  const key = google({ refuse: (r) => (r.path === "/token" ? "invalid_grant" : null) });
  await assert.rejects(playStore(account, key.call).everybody(), (error) => /refused the key/.test(error.message) && !error.message.includes("PRIVATE"));
});
