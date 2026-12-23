// node --test scripts/mobile-e2e/seed.test.mjs
// Needs no Docker and no test server.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { answer } from "./fake-ai.mjs";
import { assertDemoSession, assertLocalTarget, Refused } from "./guard.mjs";
import { createProxy, parseRule } from "./proxy.mjs";
import { main } from "./seed.mjs";
import { longChat, LONG_CHAT_MESSAGES } from "./seed/chat.mjs";
import { Session } from "./seed/client.mjs";
import { day, localMinute } from "./seed/dates.mjs";
import { makePdf, makePng } from "./seed/files.mjs";
import { ADDED_PEOPLE, addedEmails, BASE_PEOPLE, INVITATIONS, MFA_PERSON, ROLE_PEOPLE, ROLES, TEMPORARY_PASSWORD_PERSON } from "./seed/plan.mjs";
import { totp } from "./seed/totp.mjs";

const FOREIGN = [
  "https://workplace.example.com",
  "http://192.168.1.20:18080",
  "http://10.0.2.2:18080",
  "http://0.0.0.0:18080",
  "http://127.0.0.1.example.com",
  "http://localhost.example.com",
  "http://127.0.0.1@example.com",
  "https://127.0.0.1:18080",
  "ftp://127.0.0.1",
  "example.com",
  "",
];

test("addresses that are not this computer are refused with a clear text", async () => {
  for (const address of FOREIGN) {
    assert.throws(() => assertLocalTarget(address), (error) => error instanceof Refused && /^Refused: .*Only http:\/\/127\.0\.0\.1/.test(error.message), address);
    assert.throws(() => new Session(address, {}), Refused, address);
    assert.throws(() => createProxy({ upstream: address }), Refused, address);
  }
  await assert.rejects(main(["--server", "https://workplace.example.com"]), Refused);
});

test("a password inside a refused address is not shown", () => {
  assert.throws(() => assertLocalTarget("http://someone:hidden-word@example.com"), (error) => !error.message.includes("hidden-word"));
});

test("this computer is accepted", () => {
  assert.equal(assertLocalTarget("http://127.0.0.1:18080/api/health"), "http://127.0.0.1:18080");
  assert.equal(assertLocalTarget("http://localhost:18090"), "http://localhost:18090");
});

test("a server without the demo people is refused", () => {
  const demo = { user: { id: "u-founder" }, companies: [{ id: "c-schach" }, { id: "c-meridian" }] };
  assert.doesNotThrow(() => assertDemoSession(demo));
  assert.throws(() => assertDemoSession({ ...demo, user: { id: "usr_1" } }), Refused);
  assert.throws(() => assertDemoSession({ ...demo, companies: [{ id: "c-schach" }] }), Refused);
  assert.throws(() => assertDemoSession(undefined), Refused);
});

test("the plan has a person for all 8 roles", () => {
  assert.deepEqual(Object.keys(ROLE_PEOPLE).sort(), [...ROLES].sort());
  assert.equal(new Set(ROLES).size, 8);
  assert.equal(new Set(Object.values(ROLE_PEOPLE)).size, 8);
  for (const person of ADDED_PEOPLE) assert.ok(ROLES.includes(person.schach.role), person.email);
  for (const role of ["admin", "viewer"]) {
    assert.equal(ADDED_PEOPLE.find((person) => person.email === ROLE_PEOPLE[role])?.schach.role, role);
  }
});

test("the plan has the special people, and all are fictional", () => {
  const emails = [...addedEmails(), ...Object.values(BASE_PEOPLE), ...Object.values(ROLE_PEOPLE)];
  for (const email of emails) assert.match(email, /@(schach\.demo|example\.test)$/);
  assert.equal(new Set(addedEmails()).size, addedEmails().length);
  assert.ok(ADDED_PEOPLE.some((person) => person.schach && person.meridian), "in two companies");
  assert.equal(ADDED_PEOPLE.filter((person) => person.name === "Amit Kumar").length, 2, "same name");
  assert.ok(addedEmails().includes(MFA_PERSON));
  assert.ok(addedEmails().includes(TEMPORARY_PASSWORD_PERSON));
  assert.deepEqual(INVITATIONS.map((invitation) => invitation.company).sort(), ["meridian", "schach"]);
});

test("the six numbers match the published examples (RFC 6238)", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp(secret, 59_000), "287082");
  assert.equal(totp(secret, 1_111_111_109_000), "081804");
  assert.equal(totp(secret, 1_234_567_890_000), "005924");
});

test("days are in the time zone of the company", () => {
  const evening = Date.parse("2026-12-24T19:00:00Z"); // already the next day in India
  assert.equal(day(0, evening), "2026-12-25");
  assert.equal(day(1, evening), "2026-12-26");
  assert.equal(localMinute(evening), "2026-12-25T00:30");
});

test("the long chat and the files are real", () => {
  assert.ok(LONG_CHAT_MESSAGES >= 120);
  assert.equal(longChat().length, LONG_CHAT_MESSAGES);
  assert.ok(longChat().every((text) => text.length > 5));
  assert.deepEqual([...makePng(8, 8).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.match(makePdf(["A (test)"]).toString("latin1"), /^%PDF-1\.4[\s\S]*A \\\(test\\\)[\s\S]*%%EOF\n$/);
});

test("the test answers of the AI only use the given sources", () => {
  const prompt = (operation, more) => JSON.stringify({ operation, selectedSources: [{ key: "s1", text: "The bolts for axis B are missing." }], ...more });
  assert.deepEqual(answer(prompt("summary")).claims[0].sourceKeys, ["s1"]);
  assert.equal(answer(prompt("action_draft")).candidates[0].kind, "task");
  assert.equal(answer(prompt("meeting_recap")).actionItems.length, 1);
  const facts = { f1: { Key: "f1", Text: "12 tasks", SourceKeys: ["s1"], Relations: ["total"] } };
  assert.deepEqual(answer(prompt("report_explanation", { facts })).items[0], { factKey: "f1", relation: "total", explanationCode: "selected_fact_v1", sourceKeys: ["s1"] });
  assert.equal(answer(prompt("something else")), undefined);
});

test("rules of the fault switch are checked", () => {
  assert.throws(() => parseRule({ path: "x", action: "explode" }), /action/);
  assert.throws(() => parseRule({ action: "fail" }), /path/);
  assert.throws(() => parseRule({ path: "x", action: "fail", when: 1 }), /Unknown field: when/);
  assert.throws(() => parseRule({ path: "x", action: "fail", status: 200 }), /status/);
  assert.throws(() => parseRule({ path: "x", action: "slow", ms: 0 }), /ms/);
  assert.equal(parseRule({ path: "x", action: "fail" }).times, 1);
});

describe("fault switch", () => {
  let seen;
  let upstream;
  let proxy;
  let address;

  const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const stop = (server) => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  });
  const control = (method, body) => fetch(`${address}/__test__/rules`, { method, body: body && JSON.stringify(body) });
  const post = (path = "/api/tasks") => fetch(address + path, { method: "POST", body: "hello" });

  before(async () => {
    upstream = http.createServer((request, response) => {
      const parts = [];
      request.on("data", (part) => parts.push(part));
      request.on("end", () => {
        seen.push(`${request.method} ${request.url} ${Buffer.concat(parts)}`);
        response.writeHead(201, [["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"]].flat());
        response.end("done");
      });
    });
    upstream.on("upgrade", (request, socket) => {
      socket.on("error", () => {});
      socket.on("end", () => socket.end());
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      socket.on("data", (data) => socket.write(`echo ${data}`));
    });
    proxy = createProxy({ upstream: `http://127.0.0.1:${await listen(upstream)}` });
    address = `http://127.0.0.1:${await listen(proxy)}`;
  });
  beforeEach(async () => {
    seen = [];
    await control("DELETE");
  });
  after(async () => {
    await stop(proxy);
    await stop(upstream);
  });

  test("without a rule everything passes", async () => {
    const response = await post("/api/tasks?x=1");
    assert.equal(response.status, 201);
    assert.equal(await response.text(), "done");
    assert.deepEqual(response.headers.getSetCookie(), ["a=1", "b=2"]);
    assert.deepEqual(seen, ["POST /api/tasks?x=1 hello"]);
  });

  test("fail: a wrong answer once, the server gets nothing", async () => {
    assert.equal((await control("POST", { method: "POST", path: "/api/tasks$", action: "fail" })).status, 201);
    const response = await post();
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error.code, "internal_error");
    assert.deepEqual(seen, []);
    assert.equal((await post()).status, 201);
    assert.equal((await (await control("GET")).json()).rules[0].used, 1);
  });

  test("drop: the server does the work, the answer never arrives", async () => {
    await control("POST", { path: "/api/tasks", action: "drop" });
    await assert.rejects(post());
    assert.deepEqual(seen, ["POST /api/tasks hello"]);
  });

  test("refuse: no connection, the server gets nothing", async () => {
    await control("POST", { path: "/api/tasks", action: "refuse", times: 1 });
    await assert.rejects(post());
    assert.deepEqual(seen, []);
  });

  test("slow: the answer comes later", async () => {
    await control("POST", { path: "/api/tasks", action: "slow", ms: 300 });
    const start = performance.now();
    assert.equal((await post()).status, 201);
    assert.ok(performance.now() - start >= 280);
  });

  test("a wrong rule and a web page are refused", async () => {
    assert.equal((await control("POST", { path: "(", action: "fail" })).status, 400);
    const fromPage = await fetch(`${address}/__test__/rules`, { method: "DELETE", headers: { Origin: "http://example.com" } });
    assert.equal(fromPage.status, 403);
  });

  test("live connections (WebSocket) pass in both directions", async () => {
    const socket = net.connect(Number(new URL(address).port), "127.0.0.1");
    let text = "";
    const until = (part) =>
      new Promise((resolve, reject) => {
        const check = () => text.includes(part) && resolve();
        socket.on("data", check);
        socket.on("close", () => reject(new Error(`closed before "${part}"`)));
        check();
      });
    socket.on("data", (data) => (text += data));
    socket.write("GET /api/live HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    await until("101 Switching Protocols");
    socket.write("ping");
    await until("echo ping");
    socket.destroy();
  });
});
