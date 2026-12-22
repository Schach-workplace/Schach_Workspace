// Run only after starting a local, disposable --demo fixture. No external URLs.
const assert = require("node:assert/strict");
const root =
    process.env.QA_SECOND_FIXTURE === "1"
      ? "http://127.0.0.1:19365/api"
      : "http://127.0.0.1:19364/api",
  pp = "/companies/c-schach/connect/v2/policy",
  audit = pp + "/audit-exports";
async function api(path, token, body, method = body ? "POST" : "GET") {
  const r = await fetch(root + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    redirect: "error",
    body: JSON.stringify(body),
  });
  if (!r.ok) throw Error(method + " " + path + " " + r.status);
  if (path.endsWith("/download")) {
    assert.match(r.headers.get("content-type"), /^text\/csv/);
    const csv = await r.text();
    assert.ok(csv.includes("system,export_notice,audit_export"));
    return Number(r.headers.get("x-export-rows"));
  }
  return await r.json();
}
async function login(who) {
  const { session, token } = await api("/auth/mobile-login", null, {
    email: who + "@schach.demo",
    password: "SchachDemo!2026",
  });
  assert.ok(session.companies.length > 0 && token, "Expected demo membership");
  return token;
}
(async () => {
  const me = await login("founder"),
    other = await login("ceo");
  const p = await api(pp, me);
  assert.equal(p.role, "founder");
  assert.equal((await api(pp, other)).role, "ceo");
  const day = new Date().toISOString().slice(0, 10);
  const body = {
    from: day,
    to: day,
    scope: "connect_audit",
    actionPrefix: "",
    purpose: "QA review " + Date.now(),
    retryKey: crypto.randomUUID(),
  };
  const result = (await api(audit, me, body)).export;
  assert.equal(result.canDecide, false);
  assert.equal(result.id, (await api(audit, me, body)).export.id);
  assert.ok(
    (await api(audit, other)).exports.find((x) => x.id === result.id).canDecide,
  );
  await api(audit + "/" + result.id + "/approve", other, {});
  assert.ok(
    (await api(audit, me)).exports.find((x) => x.id === result.id).canDownload,
  );
  const rows = await api(audit + "/" + result.id + "/download", me, {});
  assert.ok(rows >= 0);
  assert.equal(
    (await api(audit, me)).exports.find((x) => x.id === result.id).downloads,
    1,
  );
  console.log(
    "PASS single audit request, second account approval and counted CSV download",
  );
  const reason = "QA safe retention hold " + Date.now();
  await api(pp + "/holds", me, {
    kind: "messages",
    reason,
    includeFiles: true,
  });
  const holds = (await api(pp, me)).holds.filter((x) => x.reason === reason);
  assert.deepEqual(holds.map((h) => h.kind).sort(), ["files", "messages"]);
  for (const hold of holds) {
    const rp = pp + "/holds/" + hold.id + "/release";
    const effect = await api(rp + "/preview", me, {});
    assert.equal(effect.total, 0);
    assert.ok(effect.confirmation);
    await api(rp, me, { confirmation: effect.confirmation });
    assert.equal(
      (await api(pp, me)).holds.some((x) => x.id === hold.id),
      false,
    );
  }
  console.log(
    "PASS separate message and file holds with zero-impact release previews",
  );
  const channel = await api("/companies/c-schach/conversations", me, {
    kind: "channel",
    title: "QA retention " + Date.now(),
    public: true,
    participantIds: [],
  });
  const path = "/companies/c-schach/conversations/" + channel.id + "/retention";
  const room = await api(path, me);
  const change = { messageRetentionDays: 14 };
  const preview = await api(path + "/preview", me, change);
  assert.equal(preview.total, 0);
  const saved = await api(
    path,
    me,
    {
      ...change,
      expectedVersion: room.version,
      confirmation: preview.confirmation,
    },
    "PATCH",
  );
  assert.equal(saved.overrides.messageRetentionDays, 14);
  assert.equal((await api(path, me)).retention.messages.days, 14);
  console.log("PASS room preview, confirmed save and server readback");
})().catch((e) => {
  console.error(
    e.name === "AssertionError"
      ? "Unexpected demo access, policy or export result."
      : e.message.slice(0, 150),
  );
  process.exitCode = 1;
});
