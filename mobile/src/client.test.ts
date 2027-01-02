import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALL_REQUEST_TIMEOUT_MS, NativeClient, callRoute, companyNetworkMessage, logoutWaitMs, type ServerContact } from "./client";
import { READ_LIMIT_MS } from "./features/shell/connection";
const storage = vi.hoisted(() => new Map<string, string>());
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (k: string) => storage.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => {
    storage.set(k, v);
  }),
  deleteItemAsync: vi.fn(async (k: string) => {
    storage.delete(k);
  }),
}));
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("__DEV__", false);
});
/** M2-T05: a person in one open company. The answer to "is it still there?" */
function openCompany(c: NativeClient, id: string) {
  c.userId = "u";
  c.openCompany = () => id;
}
const sessionWith = (...companies: string[]) => ({
  ok: true,
  status: 200,
  json: async () => ({ user: { id: "u", name: "User" }, companies: companies.map((id) => ({ id, name: id })) }),
});
const isQuestion = (url: unknown) => String(url).endsWith("/api/auth/session");
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("native authorization boundary", () => {
  it("distinguishes disabled email editing from a required password change without dropping the token", async () => {
    const c = new NativeClient();
    c.endpoint = "https://fixture.invalid";
    c.token = "test-bearer";
    c.onPolicyChange = vi.fn();
    let code = "email_change_disabled";
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false, status: 403, json: async () => ({ error: { code } }),
    })));
    await expect(c.request("/auth/email/confirm", "POST", {})).rejects.toMatchObject({ code });
    expect(c.onPolicyChange).not.toHaveBeenCalled();
    code = "password_change_required";
    await expect(c.request("/companies/c/bootstrap")).rejects.toMatchObject({ code });
    expect(c.onPolicyChange).toHaveBeenCalledWith(403, true);
    expect(c.token).toBe("test-bearer");
  });
  it("keeps channel details open on disabled guest lists, but rechecks access on forbidden reads and missing writes", async () => {
    const c = new NativeClient();
    c.endpoint = "https://fixture.invalid";
    c.token = "test-bearer";
    c.onPolicyChange = vi.fn();
    openCompany(c, "co");
    const path = "/companies/co/conversations/r/external-guests";
    let companies = ["co"];
    let status = 404;
    const fetch = vi.fn(async (url: string) =>
      isQuestion(url) ? sessionWith(...companies) : new Response("{}", { status }));
    vi.stubGlobal("fetch", fetch);
    const questions = () => fetch.mock.calls.filter(([url]) => isQuestion(url)).length;
    const generation = c.generation;
    await expect(c.request(path)).rejects.toMatchObject({ status: 404 });
    expect(c.generation).toBe(generation);
    expect(questions()).toBe(0);
    // Refused, but the company is still open: only this list is not available.
    status = 403;
    await expect(c.request(path)).rejects.toMatchObject({ status: 403 });
    expect(questions()).toBe(1);
    expect(c.generation).toBe(generation);
    expect(c.onPolicyChange).not.toHaveBeenCalled();
    // The company is gone: a forbidden read and a missing write both find out.
    companies = [];
    for (const [method, refusal] of [["GET", 403], ["POST", 404]] as const) {
      c.clearGeneration();
      vi.mocked(c.onPolicyChange).mockClear();
      status = refusal;
      await expect(c.request(path, method, method === "POST" ? {} : undefined)).rejects.toMatchObject({ status: refusal });
      expect(c.onPolicyChange).toHaveBeenCalledOnce();
      expect(c.onPolicyChange).toHaveBeenCalledWith(403);
    }
  });
  it("does not ask for the access again when an older server has no minutes", async () => {
    const c = new NativeClient();
    c.endpoint = "https://fixture.invalid";
    c.token = "test-bearer";
    c.onPolicyChange = vi.fn();
    openCompany(c, "co");
    const fetch = vi.fn(async (url: string) => (isQuestion(url) ? sessionWith("co") : new Response("{}", { status: 404 })));
    vi.stubGlobal("fetch", fetch);
    const questions = () => fetch.mock.calls.filter(([url]) => isQuestion(url)).length;
    await expect(c.request("/companies/co/calls/call/minutes")).rejects.toMatchObject({ status: 404 });
    await expect(c.request("/companies/co/calls/call/minutes?occurrence=occ_1")).rejects.toMatchObject({ status: 404 });
    expect(questions()).toBe(0);
    await expect(c.request("/companies/co/calls/call/minutes/stop", "POST")).rejects.toMatchObject({ status: 404 });
    expect(questions()).toBe(1);
  });
  it("only shares redacted audit CSV from the authorized, counted POST, even without a content length", async () => {
    const c = new NativeClient();
    c.endpoint = "https://fixture.invalid";
    c.token = "test-bearer";
    const csv = "time,actor,action,subject,detail\n2026,system,export_notice,audit_export,Redacted\n";
    const headers = { "Content-Type": "text/csv; charset=utf-8", "X-Export-Rows": "0" };
    const fetch = vi.fn().mockResolvedValueOnce(new Response(csv, { headers }))
      .mockResolvedValueOnce(new Response(csv.split("\n")[0] + "\n", { headers }))
      .mockResolvedValueOnce(new Response(csv, { headers: { ...headers, "X-Export-Rows": "1" } }))
      .mockResolvedValueOnce(new Response(csv + 'now,system,edit,subject,"multi\nline"\n', { headers: { ...headers, "X-Export-Rows": "1" } }))
      .mockResolvedValueOnce(new Response(csv.slice(0, -1), { headers }))
      .mockResolvedValueOnce(new Response("error", { headers: { "Content-Type": "text/html" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(c.requestAuditCsv("co", "..")).rejects.toThrow();
    expect(new TextDecoder().decode(await c.requestAuditCsv("co", "a"))).toBe(csv);
    expect(fetch.mock.calls[0][0]).toBe("https://fixture.invalid/api/companies/co/connect/v2/policy/audit-exports/a/download");
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { Accept: "text/csv", Authorization: "Bearer test-bearer" } });
    await expect(c.requestAuditCsv("co", "a")).rejects.toThrow("incomplete");
    await expect(c.requestAuditCsv("co", "a")).rejects.toThrow("incomplete");
    await expect(c.requestAuditCsv("co", "a")).resolves.toBeInstanceOf(Uint8Array);
    await expect(c.requestAuditCsv("co", "a")).rejects.toThrow("incomplete");
    await expect(c.requestAuditCsv("co", "a")).rejects.toThrow("invalid");
  });
  it("exports exact statement CSV bytes and rejects incomplete or unauthorized copies", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "test-bearer";
    c.onPolicyChange = vi.fn();
    openCompany(c, "co");
    const csv = "recordOrdinal,reference\n1,particulars\n";
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(csv, {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Length": String(csv.length) },
      }))
      .mockResolvedValueOnce(new Response(csv, {
        headers: { "Content-Type": "text/csv", "Content-Length": String(csv.length + 1) },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }))
      .mockResolvedValueOnce(sessionWith());
    vi.stubGlobal("fetch", fetch);
    expect(new TextDecoder().decode(await c.requestStatementCsv("co", "stmt"))).toBe(csv);
    expect(fetch.mock.calls[0][0]).toBe("https://workspace.example.in/api/companies/co/finance/statement-imports/stmt/export");
    expect(fetch.mock.calls[0][1].headers).toMatchObject({ Accept: "text/csv", Authorization: "Bearer test-bearer" });
    await expect(c.requestStatementCsv("co", "stmt")).rejects.toThrow("incomplete");
    await expect(c.requestStatementCsv("co", "stmt")).rejects.toMatchObject({ status: 403 });
    expect(c.onPolicyChange).toHaveBeenCalledWith(403);
  });
  it("ignores a saved production session and rejects off-origin login on staging", async () => {
    const production = "https://work.schachengineers.com";
    vi.stubEnv("EXPO_PUBLIC_STAGING_BUILD", "1");
    vi.stubEnv("EXPO_PUBLIC_STAGING_SERVER_URL", "https://staging.example.invalid");
    vi.stubEnv("EXPO_PUBLIC_SERVER_URL", production);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    storage.set("schach.endpoint", production);
    storage.set("schach.session", "previous-session");
    const c = new NativeClient();
    await c.restore();
    expect(c.endpoint).toBe("https://staging.example.invalid");
    expect(c.token).toBe("");
    await expect(c.login(production, "qa@example.invalid", "fictional")).rejects.toThrow("staging");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps Expo Go on the chosen test server even when a production session was saved", async () => {
    const local = "http://192.168.1.9:8080";
    const previous = "https://workspace.example.in";
    vi.stubEnv("EXPO_PUBLIC_SERVER_URL", local);
    vi.stubEnv("EXPO_PUBLIC_EXPO_GO_SERVER_PIN", "1");
    vi.stubGlobal("__DEV__", true);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    storage.set("schach.endpoint", previous);
    storage.set("schach.session", "previous-session");

    const c = new NativeClient();
    await c.restore();
    expect(c.endpoint).toBe(local);
    expect(c.token).toBe("");
    await expect(
      c.login(previous, "qa@example.invalid", "fictional-password"),
    ).rejects.toThrow("Open Expo Go");
    expect(fetch).not.toHaveBeenCalled();

    storage.set("schach.endpoint", local);
    storage.set("schach.session", "local-session");
    await c.restore();
    expect(c.token).toBe("local-session");
  });
  it("lets only the local test build use http, and only to this phone's own address", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("reached the network")));
    const own = "http://127.0.0.1:18090";
    await expect(new NativeClient().login(own, "a", "b")).rejects.toThrow("secure");
    vi.stubEnv("EXPO_PUBLIC_QA_BUILD", "1");
    await expect(new NativeClient().login(own, "a", "b")).rejects.not.toThrow("secure");
    for (const other of ["http://workspace.example.in", "http://192.168.1.9:8080", "http://127.0.0.1.example.in"])
      await expect(new NativeClient().login(other, "a", "b")).rejects.toThrow("secure");
  });
  it("keeps bearer credentials out of URLs and requires HTTPS in release", async () => {
    const c = new NativeClient();
    await expect(
      c.login("http://workspace.example.in", "a", "b"),
    ).rejects.toThrow("secure");
    await expect(
      c.login("https://user:secret@workspace.example.in", "a", "b"),
    ).rejects.toThrow("without credentials");
    const fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetch);
    c.endpoint = "https://workspace.example.in";
    c.token = "secret-bearer";
    await c.request("/companies/one/conversations");
    expect(fetch.mock.calls[0][0]).not.toContain("secret");
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe(
      "Bearer secret-bearer",
    );
  });
  it("keeps per-row validation details from an atomic import rejection", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({
          error: {
            code: "invalid_import",
            message: "No rows were imported.",
            rows: [{ row: 2, message: "Bad reviewer." }],
          },
        }),
      }),
    );
    const failure = await c
      .request("/companies/one/tasks/import", "POST", { rows: [] })
      .catch((e) => e);
    expect(failure).toMatchObject({
      status: 422,
      code: "invalid_import",
      message: "No rows were imported.",
      rows: [{ row: 2, message: "Bad reviewer." }],
    });
  });
  it("rejects a response whose body finished after a company switch", async () => {
    let resolve: (v: unknown) => void = () => {};
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          new Promise((r) => {
            resolve = r;
          }),
      }),
    );
    const pending = c.request("/companies/old/conversations");
    await Promise.resolve();
    c.clearGeneration();
    resolve({ private: "old company" });
    await expect(pending).rejects.toThrow("changed");
  });
  it("keeps unavailable optional AI paths local and still invalidates access on denial", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.onPolicyChange = vi.fn();
    openCompany(c, "one");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) })
      .mockResolvedValueOnce(sessionWith("another")));
    await expect(c.requestReportQuestion("one", "/reports/questions/capabilities")).rejects.toMatchObject({ status: 404 });
    expect(c.generation).toBe(0);
    expect(c.onPolicyChange).not.toHaveBeenCalled();
    await expect(c.requestReportQuestion("one", "/projects/linked/chat", "POST", { question: "Status?" })).rejects.toMatchObject({ status: 403 });
    expect(c.generation).toBe(1);
    expect(c.onPolicyChange).toHaveBeenCalledWith(403);
  });
  it("aborts an AI response before it can update the current screen", async () => {
    const c = new NativeClient();
    const controller = new AbortController();
    let finish = (_value: unknown) => {};
    let networkSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, request: RequestInit) => {
      networkSignal = request.signal ?? undefined;
      return { ok: true, json: () => new Promise((resolve) => { finish = resolve; }) };
    }));
    const pending = c.requestReportQuestion("one", "/chat", "POST", { question: "Pending work?" }, controller.signal);
    await Promise.resolve();
    controller.abort();
    expect(networkSignal?.aborted).toBe(true);
    finish({ answer: "late answer" });
    await expect(pending).rejects.toThrow("cancelled");
  });
  it("classifies query transport failure without invalidating the workspace session", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    c.onPolicyChange = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(c.requestReportQuestion("one", "/chat", "POST", { question: "My tasks?" }))
      .rejects.toMatchObject({ status: 0, code: "network" });
    expect(c.generation).toBe(0);
    expect(c.token).toBe("session");
    expect(c.onPolicyChange).not.toHaveBeenCalled();
  });
  it("shows a readable server connection error during session checks and ordinary requests", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    c.onPolicyChange = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(
        new TypeError(
          "fetch failed: java.net.ConnectException: Failed to connect to /127.0.0.1:18791",
        ),
      ),
    );
    for (const path of ["/auth/session", "/companies/one/bootstrap"]) {
      await expect(c.request(path)).rejects.toMatchObject({
        status: 0,
        code: "network",
        message: companyNetworkMessage,
      });
    }
    expect(c.token).toBe("session");
    expect(c.generation).toBe(0);
    expect(c.onPolicyChange).not.toHaveBeenCalled();
  });
  it("clears the secure token after logout even when the network fails", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    storage.set("schach.session", "session");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await expect(c.logout()).resolves.toEqual({ confirmed: false });
    expect(c.token).toBe("");
    expect(storage.has("schach.session")).toBe(false);
  });
  it("signs out locally when the server never answers", async () => {
    vi.useFakeTimers();
    try {
      const c = new NativeClient();
      c.endpoint = "https://workspace.example.in";
      c.token = "session";
      storage.set("schach.session", "session");
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise(() => {})),
      );
      const done = c.logout();
      expect(c.token).toBe("");
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(logoutWaitMs + 10);
      await expect(done).resolves.toEqual({ confirmed: false });
      expect(c.token).toBe("");
      expect(storage.has("schach.session")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it("revokes the captured session without clearing a newer sign-in", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "old-session";
    storage.set("schach.session", c.token);
    let acknowledge!: (value: Response) => void;
    const send = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { acknowledge = resolve; }))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "new-session", session: { user: { id: "new-user" }, companies: [] } }),
      });
    vi.stubGlobal("fetch", send);
    const old = c.logout();
    await c.login(c.endpoint, "test@example.invalid", "synthetic");
    expect(send.mock.calls[0][1].headers.Authorization).toBe("Bearer old-session");
    acknowledge({ ok: true } as Response);
    await expect(old).resolves.toEqual({ confirmed: true });
    expect(storage.get("schach.session")).toBe("new-session");
    expect(c.userId).toBe("new-user");
  });
  it("retains the current session when an authenticator change rejects the code", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    c.onPolicyChange = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { code: "invalid_mfa" } }),
    }));
    await expect(c.request("/auth/mfa/disable", "POST", {})).rejects.toMatchObject({ code: "invalid_mfa" });
    expect(c.token).toBe("session");
    expect(c.onPolicyChange).not.toHaveBeenCalled();
  });
  it("forgets a revoked token so it is not restored on next launch", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    storage.set("schach.session", "session");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: { code: "unauthorized" } }),
      }),
    );
    await expect(c.request("/auth/session")).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.token).toBe("");
    expect(storage.has("schach.session")).toBe(false);
    const next = new NativeClient();
    await next.restore();
    expect(next.token).toBe("");
  });
  it("refuses a development HTTP endpoint restored into a release client", async () => {
    storage.set("schach.endpoint", "http://localhost:8080");
    storage.set("schach.session", "session");
    const c = new NativeClient();
    await c.restore();
    expect(c.token).toBe("");
    expect(storage.has("schach.session")).toBe(false);
  });
});

describe("native policy contact", () => {
  it("invalidates registered private UI and in-flight generations after an authorization denial", async () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    const clear = vi.fn();
    c.onPolicyChange = clear;
    openCompany(c, "one");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => isQuestion(url) ? sessionWith("another") : {
        ok: false,
        status: 404,
        json: async () => ({
          error: { message: "Current conversation unavailable" },
        }),
      }),
    );
    const generation = c.generation;
    await expect(
      c.request("/companies/one/conversations/private"),
    ).rejects.toThrow("unavailable");
    expect(clear).toHaveBeenCalledOnce();
    expect(c.generation).toBeGreaterThan(generation);
  });
});
it("exposes status/code while retaining a recoverable transport scope", async () => {
  const c = new NativeClient();
  c.endpoint = "https://workspace.example.in";
  const before = c.generation;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: { code: "refetch_required", message: "History changed" },
      }),
    }),
  );
  await expect(
    c.request("/companies/c/conversations/a/sync"),
  ).rejects.toMatchObject({ status: 409, code: "refetch_required" });
  expect(c.generation).toBe(before);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("offline")));
  await expect(c.request("/companies/c/bootstrap")).rejects.toMatchObject({
    status: 0,
    code: "network",
    message: companyNetworkMessage,
  });
  expect(c.generation).toBe(before);
});
it("sends additive evidence as multipart file with bearer auth and its own name", async () => {
  const c = new NativeClient();
  c.endpoint = "https://workspace.example.in";
  c.token = "private-token";
  const send = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ id: "evidence" }) });
  vi.doMock("expo/fetch", () => ({ fetch: send }));
  // A file of the phone has the name of our private copy. Expo sent that one (found on 26 December 2026)
  const file = Object.assign(new Blob(["evidence"], { type: "text/plain" }), { name: "schach-capture-1.txt" });
  await c.appendFile("/companies/c/tasks/t/attachments", file, 'Größe "Tor 2".txt');
  const options = send.mock.calls[0][1];
  expect(options.headers.Authorization).toBe("Bearer private-token");
  expect(options.headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=----Workspace\w+$/);
  const answer = new Response(options.body, { headers: { "Content-Type": options.headers["Content-Type"] } });
  const form = (await answer.formData()) as unknown as Map<string, File>;
  const sent = form.get("file")!;
  expect([...form.keys()]).toEqual(["file"]);
  expect(sent.name).toBe('Größe "Tor 2".txt');
  expect(sent.type).toBe("text/plain");
  expect(await sent.text()).toBe("evidence");
  expect(send.mock.calls[0][0]).not.toContain("private-token");
  send.mockClear();
  const pending = [
    c.appendFile("/companies/c/tasks/t/attachments", new Blob(), "test.txt"),
    c.stageFinanceFile("c", "intake", new Blob()),
    c.upload("c", "conversation", "media", new Blob()),
  ];
  c.clearGeneration();
  c.token = "replacement-token";
  for (const result of await Promise.allSettled(pending)) {
    expect(result).toMatchObject({ status: "rejected", reason: expect.any(Error) });
  }
  expect(send).not.toHaveBeenCalled();

  // M2-T05: a refused upload does not clear the work while the company is open.
  openCompany(c, "c");
  c.onPolicyChange = vi.fn();
  const generation = c.generation;
  vi.stubGlobal("fetch", vi.fn(async () => sessionWith("c")));
  send.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
  await expect(c.appendFile("/companies/c/tasks/t/attachments", new Blob(), "test.txt")).rejects.toMatchObject({ status: 404 });
  await expect(c.stageFinanceFile("c", "intake", new Blob())).rejects.toMatchObject({ status: 404 });
  expect(c.generation).toBe(generation);
  expect(c.onPolicyChange).not.toHaveBeenCalled();
  c.clearGeneration();
  vi.stubGlobal("fetch", vi.fn(async () => sessionWith()));
  await expect(c.stageFinanceFile("c", "intake", new Blob())).rejects.toMatchObject({ status: 404 });
  expect(c.onPolicyChange).toHaveBeenCalledOnce();
});
it("answers T048 files and boards exchanges in place without treating room refusals as access loss", async () => {
  const c = new NativeClient();
  c.endpoint = "https://workspace.example.in";
  c.token = "session";
  c.onPolicyChange = vi.fn();
  const answers = [
    { status: 200, body: { boards: [] } },
    { status: 403, body: { error: { code: "forbidden" } } },
    { status: 404, body: { error: { code: "not_found" } } },
  ];
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const a = answers.shift()!;
    return { ok: a.status < 300, status: a.status, json: async () => a.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  expect(await c.requestKnowledge("co", "GET", "/conversations/room-a/boards")).toEqual({ status: 200, body: { boards: [] } });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://workspace.example.in/api/companies/co/conversations/room-a/boards");
  expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer session");
  expect(await c.requestKnowledge("co", "POST", "/conversations/room-a/boards", { kind: "board" })).toMatchObject({ status: 403 });
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]!.body))).toEqual({ kind: "board" });
  expect(await c.requestKnowledge("co", "GET", "/conversations/room-a/files/m1")).toMatchObject({ status: 404 });
  expect(c.onPolicyChange).not.toHaveBeenCalled();
  expect(c.generation).toBe(0);
  // Only room file and board paths are accepted.
  expect(await c.requestKnowledge("co", "GET", "/conversations/room-a/messages")).toMatchObject({ status: 400 });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  // A network failure is status 0, never thrown; a 401 still ends the session.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  expect(await c.requestKnowledge("co", "GET", "/conversations/room-a/boards")).toEqual({ status: 0, body: null });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response));
  expect(await c.requestKnowledge("co", "GET", "/conversations/room-a/boards")).toMatchObject({ status: 401 });
  expect(c.onPolicyChange).toHaveBeenCalledWith(401);
  expect(c.token).toBe("");
});

it.each([true, false])(
  "contextual thread404 reauthorizes metadata before choosing source absence vs policy denial (%s)",
  async (authorized) => {
    const c = new NativeClient();
    c.endpoint = "https://test.example";
    c.token = "token";
    const policy = vi.fn();
    c.onPolicyChange = policy;
    openCompany(c, "c");
    const gone = {
      ok: false,
      status: 404,
      json: async () => ({ error: { code: "not_found", message: "Gone" } }),
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(gone)
        .mockResolvedValueOnce(
          authorized
            ? { ok: true, json: async () => ({ conversation: { id: "a" } }) }
            : gone,
        )
        .mockResolvedValueOnce(sessionWith()),
    );
    await expect(
      c.requestThread("/companies/c/conversations/a/messages/deleted/thread"),
    ).rejects.toMatchObject(
      authorized ? { contextualSource: true } : { status: 404 },
    );
    expect(policy).toHaveBeenCalledTimes(authorized ? 0 : 1);
    expect(c.generation).toBe(authorized ? 0 : 1);
  },
);

it("accepts only an older-reply cursor as a thread source query (T009.02)", async () => {
  const c = new NativeClient();
  c.endpoint = "https://test.example";
  c.token = "token";
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ root: { id: "r" }, messages: [] }) }));
  vi.stubGlobal("fetch", fetch);
  const base = "/companies/c/conversations/a/messages/r/thread";
  await expect(c.requestThread(base + "?cursor=abc%2D_1")).resolves.toMatchObject({ root: { id: "r" } });
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain(base + "?cursor=abc%2D_1");
  for (const path of [base + "?cursor=", base + "?other=1", base + "?cursor=a&x=1", base + "/x"])
    await expect(c.requestThread(path)).rejects.toThrow("Choose a conversation message source.");
});

it.each([
  ["GET", "/intelligence/jobs/raw", 403, "expired", true],
  ["GET", "/intelligence/jobs/raw", 403, "source_unavailable", false],
  ["GET", "/intelligence/jobs/raw", 401, "expired", false],
  ["GET", "/intelligence/jobs/raw", 404, "expired", false],
  ["POST", "/intelligence/jobs/raw/publication-access", 403, "expired", false],
  ["POST", "/intelligence/jobs/raw/cancel", 403, "expired", false],
  ["GET", "/tasks/raw", 403, "expired", false],
] as const)(
  "actual native raw expiry transport classification %s %s %s %s",
  async (method, path, status, code, preserve) => {
    const { beginAttempt, readAttempt, clearAllBusinessAttempts } =
      await import("../../shared/business/attempts");
    clearAllBusinessAttempts();
    const c = new NativeClient();
    c.endpoint = "https://owned.test";
    openCompany(c, "co");
    const scope = {
      serverOrigin: c.endpoint,
      companyId: "co",
      userId: "actor",
      formId: "$intelligence-review:raw:0",
    };
    const original = beginAttempt(
      scope,
      { title: "Human authored", intelligenceBasis: { jobId: "raw" } },
      "original-key",
      {
        path: "/tasks",
        method: "POST",
        canonical: true,
        sources: ["/intelligence/jobs/raw/publication-access"],
      },
    );
    const retired = vi.fn(() => clearAllBusinessAttempts());
    c.onPolicyChange = retired;
    const cancel = vi.fn();
    c.registerCancellation(cancel);
    const generation = c.generation;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => isQuestion(url) ? sessionWith() : {
        ok: false,
        status,
        json: async () => ({ error: { code, message: "Raw unavailable" } }),
      }),
    );
    await expect(
      c.request("/companies/co" + path, method),
    ).rejects.toMatchObject({ status, code });
    expect(c.generation).toBe(generation + (preserve ? 0 : 1));
    expect(retired).toHaveBeenCalledTimes(preserve ? 0 : 1);
    expect(cancel).toHaveBeenCalledTimes(preserve ? 0 : 1);
    expect(readAttempt(scope)).toBe(preserve ? original : undefined);
    clearAllBusinessAttempts();
  },
);

describe("T030 native call requests", () => {
  const callClient = () => {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "test-bearer";
    c.onPolicyChange = vi.fn();
    return c;
  };
  it("treats 403 and 404 as this call being gone, never as a change of company access", async () => {
    const c = callClient();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const generation = c.generation;
    await expect(c.requestCall("/companies/co/calls/call-1")).rejects.toMatchObject({ status: 404 });
    await expect(c.requestCall("/companies/co/calls/call-1/answer", "POST", { deviceId: "d" })).rejects.toMatchObject({ status: 403 });
    expect(c.onPolicyChange).not.toHaveBeenCalled();
    expect(c.generation).toBe(generation);
    expect(c.token).toBe("test-bearer");
  });
  it("is not cancelled by clearGeneration (backgrounding, a company switch)", async () => {
    const c = callClient();
    let resolve!: (r: Response) => void;
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>((r) => (resolve = r));
    }));
    const answer = c.requestCall<{ ok: boolean }>("/companies/co/calls/call-1/answer", "POST", { deviceId: "d" });
    c.clearGeneration();
    expect(signal?.aborted ?? false).toBe(false);
    resolve(new Response(JSON.stringify({ ok: true })));
    await expect(answer).resolves.toEqual({ ok: true });
  });
  it("still ends the session on 401 and refuses a changed account and other paths", async () => {
    const c = callClient();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("{}", { status: 401 })));
    await expect(c.requestCall("/companies/co/calls/incoming")).rejects.toMatchObject({ status: 401 });
    expect(c.onPolicyChange).toHaveBeenCalledWith(401);
    expect(c.token).toBe("");
    const d = callClient();
    vi.stubGlobal("fetch", vi.fn(async () => {
      d.token = "someone-else";
      return new Response("{}");
    }));
    await expect(d.requestCall("/companies/co/calls/incoming")).rejects.toThrow("account changed");
    await expect(d.requestCall("/companies/co/conversations/x")).rejects.toThrow("Choose a call path.");
  });
  // T030 fix round 2: (method, path) pairs, no dot segments, bounded in time.
  // Phone finding 125: the tests of the pages replace the client, so an address that is missing in its list shows only here
  it("accepts every address that the app gives to requestCall", () => {
    const src = import.meta.dirname;
    const found: string[] = [];
    for (const name of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(name) || name.includes(".test.")) continue;
      const text = readFileSync(join(src, name), "utf8");
      const path = /const path = `([^`]+)`/.exec(text)?.[1] ?? "";
      const sent = (address: string) => address.replace("${path}", path).replace(/\$\{[^}]+\}/g, "x");
      for (const [, address, named, method = "GET"] of text.matchAll(
        /requestCall(?:<.*>)?\(\s*(?:`([^`]+)`|(path))(?:,\s*"([A-Z]+)")?/g,
      )) {
        const full = sent(named ? path : address!).replace(/^x\/calls/, "/companies/x/calls");
        // connectCall.ts chooses the last word itself: "answer" or "token", see the next test
        if (full.includes("/calls/") && !full.endsWith("/calls/x/x")) found.push(`${method} ${full}`);
      }
    }
    for (const action of ["kind", "present", "ask-unmute", "renew", "token"])
      expect(found).toContain(`POST /companies/x/calls/x/${action}`);
    const refused = found.filter((one) => !callRoute(one.split(" ")[0]!, one.split(" ")[1]!));
    expect(refused).toEqual([]);
  });
  it("accepts only the call routes with their method and no dot segments", () => {
    expect(callRoute("GET", "/companies/co/calls/incoming")).toBe(true);
    expect(callRoute("GET", "/companies/co/calls/call-1")).toBe(true);
    for (const action of ["answer", "decline", "participant", "token", "renew", "handoff", "kind", "present", "ask-unmute"])
      expect(callRoute("POST", `/companies/co/calls/call-1/${action}`)).toBe(true);
    expect(callRoute("POST", "/companies/co/calls/incoming")).toBe(false);
    expect(callRoute("GET", "/companies/co/calls/call-1/renew")).toBe(false);
    expect(callRoute("DELETE", "/companies/co/calls/call-1")).toBe(false);
    expect(callRoute("GET", "/companies/co/calls/call-1/answer")).toBe(false);
    expect(callRoute("POST", "/companies/co/calls/call-1/end")).toBe(false);
    expect(callRoute("GET", "/companies/co/calls/..")).toBe(false);
    expect(callRoute("POST", "/companies/../calls/x/answer")).toBe(false);
    expect(callRoute("POST", "/companies/co/calls/%2E%2e/token")).toBe(false);
    expect(callRoute("GET", "/companies/co/calls/.")).toBe(false);
    expect(callRoute("GET", "/companies/co/calls/call-1?x=1")).toBe(false);
  });
  it("gives up after its timeout with an unknown outcome (status 0), never hanging", async () => {
    vi.useFakeTimers();
    try {
      const c = callClient();
      vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
      ));
      const answer = c.requestCall("/companies/co/calls/call-1/answer", "POST", { deviceId: "d" });
      const outcome = expect(answer).rejects.toMatchObject({ status: 0, code: "timeout" });
      await vi.advanceTimersByTimeAsync(CALL_REQUEST_TIMEOUT_MS);
      await outcome;
      expect(c.onPolicyChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("T031 CallKit requests", () => {
  function signedIn() {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "test-bearer";
    c.onPolicyChange = vi.fn();
    return c;
  }
  it("answers 403/404 in place: an older server, an unbound device or another company's call", async () => {
    const c = signedIn();
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ call: { id: "call_1" } }))));
    await expect(c.requestCallKit("/devices/dev_1/voip", "PUT", { token: "a" })).rejects.toMatchObject({ status: 404 });
    await expect(c.requestCallKit("/companies/other/calls/call_1")).rejects.toMatchObject({ status: 403, code: "forbidden" });
    expect(c.onPolicyChange).not.toHaveBeenCalled();
    expect(c.generation).toBe(0);
    await expect(c.requestCallKit("/companies/other/calls/call_1")).resolves.toEqual({ call: { id: "call_1" } });
  });
  it("still ends the session on 401", async () => {
    const c = signedIn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    await expect(c.requestCallKit("/companies/co/calls/call_1/answer", "POST", {})).rejects.toMatchObject({ status: 401 });
    expect(c.onPolicyChange).toHaveBeenCalledWith(401);
    expect(c.token).toBe("");
  });
  it("survives the app leaving the foreground (CallKit UI) but not sign-out", async () => {
    const c = signedIn();
    const pending: Array<(r: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      pending.push(resolve);
      init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    const answer = c.requestCallKit<{ ok: boolean }>("/companies/co/calls/call_1/answer", "POST", { deviceId: "dev" });
    const ordinary = c.request("/companies/co/conversations");
    c.clearGeneration();
    await expect(ordinary).rejects.toBeDefined();
    pending[0](new Response(JSON.stringify({ ok: true })));
    await expect(answer).resolves.toEqual({ ok: true });
    const late = c.requestCallKit("/companies/co/calls/call_1/token", "POST", {});
    c.forgetToken();
    await expect(late).rejects.toMatchObject({ status: 0, code: "cancelled" });
  });
  it("reports a lost or timed-out request as unknown (status 0)", async () => {
    vi.useFakeTimers();
    try {
      const c = signedIn();
      vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })));
      const answer = c.requestCallKit("/companies/co/calls/call_1/answer", "POST", {});
      const check = expect(answer).rejects.toMatchObject({ status: 0, code: "cancelled" });
      await vi.advanceTimersByTimeAsync(20000);
      await check;
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Network request failed")));
      await expect(c.requestCallKit("/companies/co/calls/call_1")).rejects.toMatchObject({ status: 0, code: "network" });
    } finally {
      vi.useRealTimers();
    }
  });
  it("only allows CallKit paths", async () => {
    const c = signedIn();
    await expect(c.requestCallKit("/companies/co/conversations")).rejects.toThrow("Choose a CallKit path.");
    await expect(c.requestCallKit("/devices/../voip")).rejects.toThrow("Choose a CallKit path.");
    await expect(c.requestCallKit("/companies/co/calls/incoming")).rejects.toThrow("Choose a CallKit path.");
    await expect(c.requestCallKit("/companies/co/calls/incoming/answer", "POST", {})).rejects.toThrow("Choose a CallKit path.");
  });
});

describe("M2-T04.2 how long answers take", () => {
  /** A server that is silent until the request is given up. */
  const silent = () => vi.fn((_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) =>
      init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
  function measured() {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    const contacts: ServerContact[] = [];
    c.onContact = (contact) => void contacts.push(contact);
    return { c, contacts };
  }
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("ends reading after 20 seconds as a missing answer, and never a change", async () => {
    const { c, contacts } = measured();
    vi.stubGlobal("fetch", silent());
    let sent = false;
    const change = c.request("/companies/c/tasks", "POST", {}).finally(() => (sent = true)).catch(() => {});
    const read = expect(c.request("/companies/c/tasks")).rejects.toMatchObject({
      status: 0, code: "network", message: companyNetworkMessage,
    });
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS - 1);
    expect(contacts).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await read;
    expect(contacts).toEqual([{ status: 0, ms: READ_LIMIT_MS, read: true }]);
    await vi.advanceTimersByTimeAsync(10 * READ_LIMIT_MS);
    expect(sent).toBe(false);
    c.clearGeneration();
    await change;
  });

  it("also ends when only the start of the answer came", async () => {
    const { c, contacts } = measured();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => ({
      ok: true, status: 200,
      json: () => new Promise((_resolve, reject) =>
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    })));
    const read = expect(c.request("/companies/c/tasks")).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
    await read;
    expect(contacts).toEqual([{ status: 0, ms: READ_LIMIT_MS, read: true }]);
  });

  it("tells every answer with its time, also a refusal, but no cancelled request", async () => {
    const { c, contacts } = measured();
    let status = 200;
    vi.stubGlobal("fetch", vi.fn(async () => {
      await new Promise((done) => setTimeout(done, 6000));
      return { ok: status < 400, status, json: async () => ({}) };
    }));
    const first = c.request("/companies/c/tasks");
    await vi.advanceTimersByTimeAsync(6000);
    await first;
    status = 422;
    const second = expect(c.request("/companies/c/tasks", "POST", {})).rejects.toMatchObject({ status: 422 });
    await vi.advanceTimersByTimeAsync(6000);
    await second;
    expect(contacts).toEqual([
      { status: 200, ms: 6000, read: true },
      { status: 422, ms: 6000, read: false },
    ]);
    vi.stubGlobal("fetch", silent());
    const left = expect(c.request("/companies/c/tasks")).rejects.toBeDefined();
    c.clearGeneration();
    await left;
    expect(contacts).toHaveLength(2);
  });
});

describe("M2-T05 one refused page (D-SHELL-02)", () => {
  const refusal = (status = 404) => ({ ok: false, status, json: async () => ({}) });
  function member() {
    const c = new NativeClient();
    c.endpoint = "https://workspace.example.in";
    c.token = "session";
    c.onPolicyChange = vi.fn();
    openCompany(c, "co");
    return c;
  }

  it("keeps the work and the other requests, and asks once for ten refused answers", async () => {
    const c = member();
    const cancel = vi.fn();
    c.registerCancellation(cancel);
    let questions = 0;
    let finishOther!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (isQuestion(url)) {
        questions++;
        return sessionWith("co");
      }
      if (url.endsWith("/slow")) return new Promise((resolve) => { finishOther = resolve; });
      return refusal();
    }));
    const other = c.request("/companies/co/slow");
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => c.request("/companies/co/tasks/t" + i)));
    for (const result of results)
      expect(result).toMatchObject({ status: "rejected", reason: { status: 404, message: "This is not available any more." } });
    expect(questions).toBe(1);
    expect(c.generation).toBe(0);
    expect(cancel).not.toHaveBeenCalled();
    expect(c.onPolicyChange).not.toHaveBeenCalled();
    finishOther({ ok: true, status: 200, json: async () => ({ fine: true }) });
    await expect(other).resolves.toEqual({ fine: true });
  });

  it("clears everything once when the company is gone, and signs out when the session is over", async () => {
    const c = member();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (isQuestion(url) ? sessionWith("another") : refusal())));
    await Promise.allSettled([1, 2, 3].map((i) => c.request("/companies/co/tasks/t" + i)));
    expect(c.generation).toBe(1);
    expect(vi.mocked(c.onPolicyChange!).mock.calls).toEqual([[403]]);
    expect(c.token).toBe("session");

    const d = member();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => refusal(isQuestion(url) ? 401 : 404)));
    await expect(d.request("/companies/co/tasks/t")).rejects.toMatchObject({ status: 404 });
    expect(vi.mocked(d.onPolicyChange!).mock.calls).toEqual([[401]]);
    expect(d.token).toBe("");
  });

  it("does not wait for a question when the company itself answers no", async () => {
    const c = member();
    const fetch = vi.fn(async (_url: string) => refusal());
    vi.stubGlobal("fetch", fetch);
    await expect(c.request("/companies/co/bootstrap")).rejects.toMatchObject({ status: 404 });
    expect(fetch).toHaveBeenCalledOnce();
    expect(c.onPolicyChange).toHaveBeenCalledWith(403);
  });

  it("keeps everything while the question has no answer", async () => {
    const c = member();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (isQuestion(url)) throw new TypeError("Network request failed");
      return refusal(403);
    }));
    await expect(c.request("/companies/co/tasks/t")).rejects.toMatchObject({ status: 403 });
    expect(c.generation).toBe(0);
    expect(c.onPolicyChange).not.toHaveBeenCalled();
  });

  it("does not give a refused answer of the old company to the new one", async () => {
    const c = member();
    let answer!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      isQuestion(url) ? new Promise((resolve) => { answer = resolve; }) : refusal()));
    const pending = expect(c.request("/companies/co/tasks/t")).rejects.toThrow("Account or company changed");
    await vi.waitFor(() => expect(answer).toBeDefined());
    c.clearGeneration();
    c.openCompany = () => "next";
    answer(sessionWith("next"));
    await pending;
    expect(c.onPolicyChange).not.toHaveBeenCalled();
  });

  it("has nothing to clear while no company is open", async () => {
    const c = member();
    c.openCompany = () => "";
    const fetch = vi.fn(async (_url: string) => refusal(403));
    vi.stubGlobal("fetch", fetch);
    await expect(c.request("/invitations/i/accept", "POST", {})).rejects.toMatchObject({ status: 403 });
    expect(fetch).toHaveBeenCalledOnce();
    expect(c.onPolicyChange).not.toHaveBeenCalled();
  });
});
