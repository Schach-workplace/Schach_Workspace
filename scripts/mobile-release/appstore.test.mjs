import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { appStore } from "./appstore.mjs";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const keys = { keyId: "K1", issuer: "I1", key: privateKey.export({ type: "pkcs8", format: "pem" }) };

/** A pretend App Store Connect. */
function apple({ versions = [], build = true, open = [], items = [] } = {}) {
  const seen = [];
  const call = async (address, { method, body }) => {
    const path = address.replace("https://api.appstoreconnect.apple.com", "");
    seen.push({ method, path, data: body ? JSON.parse(body).data : undefined });
    if (method === "PATCH" && path.includes("/relationships/")) return new Response(null, { status: 204 });
    if (method !== "GET") return Response.json({ data: { id: path.includes("Submission") ? "s1" : path.split("/")[3] ?? "v-new" } });
    if (path.startsWith("/v1/apps?")) return Response.json({ data: [{ id: "a1" }] });
    if (path.startsWith("/v1/builds"))
      return Response.json({ data: build ? [{ id: "b1", attributes: { version: "1004" } }] : [], included: [{ type: "preReleaseVersions", attributes: { version: "1.0.1" } }] });
    if (path.includes("/appStoreVersions?")) return Response.json({ data: versions });
    if (path.endsWith("Localizations")) return Response.json({ data: [{ id: "l1" }] });
    if (path.endsWith("/items")) return Response.json({ data: items });
    return Response.json({ data: open });
  };
  return { call, seen };
}
const version = (id, versionString, appVersionState) => ({ id, attributes: { versionString, appVersionState } });
const changes = (seen) => seen.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`);

test("an update: new version, tested build, notes, review", async () => {
  const { call, seen } = apple({ versions: [version("v0", "1.0.0", "READY_FOR_DISTRIBUTION")] });
  assert.deepEqual(await appStore(keys, call)("Calls ring again."), { versionString: "1.0.1", build: "1004" });
  assert.deepEqual(changes(seen), [
    "POST /v1/appStoreVersions",
    "PATCH /v1/appStoreVersions/v-new/relationships/build",
    "PATCH /v1/appStoreVersionLocalizations/l1",
    "POST /v1/reviewSubmissions",
    "POST /v1/reviewSubmissionItems",
    "PATCH /v1/reviewSubmissions/s1",
  ]);
  assert.equal(seen.find((r) => r.path.endsWith("/build")).data.id, "b1");
  assert.deepEqual(seen.at(-1).data.attributes, { submitted: true });
});

test("the first version uses the open page of the store and sends no What's new", async () => {
  const { call, seen } = apple({ versions: [version("v1", "1.0", "PREPARE_FOR_SUBMISSION")] });
  await appStore(keys, call)("First.");
  assert.equal(seen.find((r) => r.method === "PATCH").data.attributes.versionString, "1.0.1");
  assert.ok(!seen.some((r) => r.path.includes("Localizations")));
});

test("goes on after a try that stopped half way", async () => {
  const { call, seen } = apple({ versions: [version("v1", "1.0.1", "PREPARE_FOR_SUBMISSION")], open: [{ id: "s1" }], items: [{ id: "i1" }] });
  await appStore(keys, call)("");
  assert.deepEqual(changes(seen), ["PATCH /v1/appStoreVersions/v1", "PATCH /v1/appStoreVersions/v1/relationships/build", "PATCH /v1/reviewSubmissions/s1"]);
});

test("changes nothing without a build, or when the version is already at Apple", async () => {
  const none = apple({ build: false });
  await assert.rejects(appStore(keys, none.call)(""), /testers first/);
  const same = apple({ versions: [version("v1", "1.0.1", "WAITING_FOR_REVIEW")] });
  await assert.rejects(appStore(keys, same.call)(""), /already at Apple \(WAITING_FOR_REVIEW\)/);
  assert.deepEqual([...changes(none.seen), ...changes(same.seen)], []);
});
