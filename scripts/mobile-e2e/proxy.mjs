// The fault switch: a small server between the phone (127.0.0.1:18090) and the test server
// (127.0.0.1:18080). Without rules it only passes everything on, also WebSockets and files.
// Rules make chosen requests go wrong on purpose. See docs/mobile-redesign/TEST_DATA.md.
//
//   GET    /__test__/rules          list the rules
//   POST   /__test__/rules          add one rule
//   DELETE /__test__/rules          remove all rules
//
// A rule: { method, path, times, action, status, body, ms }
//   method  "GET", "POST", ... or "*" (default)
//   path    regular expression, tested against the path with the query
//   times   how often it works, default 1
//   action  "fail"    answer with status (default 500) and body, the server gets nothing
//           "slow"    wait ms (default 5000), then pass it on
//           "drop"    the server gets the request and does it, but the answer never arrives
//           "refuse"  cut the connection, the server gets nothing
import http from "node:http";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { assertLocalTarget, PROXY_URL, SERVER_URL } from "./guard.mjs";

const ACTIONS = ["fail", "slow", "drop", "refuse"];
const FIELDS = ["method", "path", "times", "action", "status", "body", "ms"];
const DEFAULT_BODY = { error: { code: "internal_error", message: "The operation could not be completed. Please try again." } };
const HOP_HEADERS = ["connection", "keep-alive", "transfer-encoding"];

export function parseRule(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("A rule is one JSON object.");
  const unknown = Object.keys(input).filter((key) => !FIELDS.includes(key));
  if (unknown.length) throw new Error(`Unknown field: ${unknown.join(", ")}. Allowed: ${FIELDS.join(", ")}.`);
  if (!ACTIONS.includes(input.action)) throw new Error(`action must be one of: ${ACTIONS.join(", ")}.`);
  if (typeof input.path !== "string" || !input.path) throw new Error("path is required (a regular expression).");
  const whole = (name, value, min, max) => {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
    return value;
  };
  return {
    id: randomUUID().slice(0, 8),
    method: String(input.method ?? "*").toUpperCase(),
    path: input.path,
    pattern: new RegExp(input.path),
    times: whole("times", input.times ?? 1, 1, 1000),
    action: input.action,
    status: whole("status", input.status ?? 500, 400, 599),
    body: input.body ?? DEFAULT_BODY,
    ms: whole("ms", input.ms ?? 5000, 1, 120000),
    used: 0,
  };
}

const show = ({ pattern, ...rule }) => rule;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function keepHeaders(raw) {
  const kept = [];
  for (let i = 0; i < raw.length; i += 2) {
    if (!HOP_HEADERS.includes(raw[i].toLowerCase())) kept.push(raw[i], raw[i + 1]);
  }
  return kept;
}

export function createProxy({ upstream = SERVER_URL, log = () => {} } = {}) {
  const target = new URL(assertLocalTarget(upstream));
  const rules = [];

  const take = (request) => {
    const rule = rules.find((r) => r.used < r.times && (r.method === "*" || r.method === request.method) && r.pattern.test(request.url));
    if (rule) {
      rule.used += 1;
      // Without the query, because it can hold a token.
      log(`${rule.action}: ${request.method} ${request.url.split("?")[0]} (${rule.used} of ${rule.times})`);
    }
    return rule;
  };

  const forward = (request) =>
    http.request({
      hostname: target.hostname,
      port: target.port || 80,
      method: request.method,
      path: request.url,
      headers: request.headers,
      agent: false,
    });

  const json = (response, status, body) => {
    const text = JSON.stringify(body);
    response.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), "Cache-Control": "no-store" });
    response.end(text);
  };

  async function control(request, response) {
    // A web page in a browser must not be able to change the rules.
    if (request.headers.origin) return json(response, 403, { error: "not for browsers" });
    if (request.url !== "/__test__/rules") return json(response, 404, { error: "Only /__test__/rules exists." });
    if (request.method === "GET") return json(response, 200, { rules: rules.map(show) });
    if (request.method === "DELETE") {
      rules.length = 0;
      return json(response, 200, { rules: [] });
    }
    if (request.method !== "POST") return json(response, 405, { error: "Use GET, POST or DELETE." });
    const parts = [];
    for await (const part of request) parts.push(part);
    try {
      const rule = parseRule(JSON.parse(Buffer.concat(parts).toString("utf8")));
      rules.push(rule);
      return json(response, 201, { rule: show(rule) });
    } catch (error) {
      return json(response, 400, { error: error.message });
    }
  }

  async function handle(request, response) {
    if (request.url.startsWith("/__test__/")) return control(request, response);
    const rule = take(request);
    if (rule?.action === "refuse") return request.socket.destroy();
    if (rule?.action === "fail") {
      // Read the body first, so that the phone always gets the answer and not a cut connection.
      request.resume();
      request.on("end", () => json(response, rule.status, rule.body));
      return;
    }
    if (rule?.action === "slow") {
      await wait(rule.ms);
      if (response.destroyed) return;
    }

    const outgoing = forward(request);
    outgoing.on("response", (incoming) => {
      if (rule?.action === "drop") {
        // The server is done with its work when the answer is complete.
        incoming.resume();
        incoming.on("close", () => request.socket.destroy());
        return;
      }
      response.writeHead(incoming.statusCode, incoming.statusMessage, keepHeaders(incoming.rawHeaders));
      incoming.on("error", () => response.destroy());
      incoming.pipe(response);
    });
    outgoing.on("error", () => {
      if (response.headersSent || response.destroyed) response.destroy();
      else json(response, 502, { error: { code: "proxy_no_server", message: "The test server does not answer." } });
    });
    response.on("close", () => {
      if (!response.writableFinished) outgoing.destroy();
    });
    request.pipe(outgoing);
  }

  const server = http.createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  server.requestTimeout = 0; // large files over a slow line

  server.on("upgrade", async (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    const rule = take(request);
    if (rule && rule.action !== "slow") return socket.destroy();
    if (rule) {
      await wait(rule.ms);
      if (socket.destroyed) return;
    }
    const outgoing = forward(request);
    const headText = (incoming, raw) => {
      let text = `HTTP/1.1 ${incoming.statusCode} ${incoming.statusMessage}\r\n`;
      for (let i = 0; i < raw.length; i += 2) text += `${raw[i]}: ${raw[i + 1]}\r\n`;
      return `${text}\r\n`;
    };
    outgoing.on("upgrade", (incoming, upstreamSocket, upstreamHead) => {
      upstreamSocket.on("error", () => socket.destroy());
      upstreamSocket.on("close", () => socket.destroy());
      socket.on("close", () => upstreamSocket.destroy());
      socket.setNoDelay(true);
      upstreamSocket.setNoDelay(true);
      socket.write(headText(incoming, incoming.rawHeaders));
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) upstreamSocket.write(head);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    outgoing.on("response", (incoming) => {
      // The server said no (for example 401). Give the answer on and close.
      socket.write(headText(incoming, [...keepHeaders(incoming.rawHeaders), "Connection", "close"]));
      incoming.pipe(socket);
    });
    outgoing.on("error", () => socket.destroy());
    outgoing.end();
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // --log <file>: start-server.ps1 runs it without a window, so the lines go into a file.
  const { values } = parseArgs({ options: { log: { type: "string" } } });
  const log = (text) => {
    const line = `${new Date().toISOString()} ${text}`;
    console.log(line);
    if (values.log) appendFileSync(values.log, `${line}\n`);
  };
  // A second phone at the same time gets a fault switch of its own: MOBILE_SWITCH_PORT=18092
  const { hostname, port: usual } = new URL(PROXY_URL);
  const port = /^1809\d$/.test(process.env.MOBILE_SWITCH_PORT ?? "") ? process.env.MOBILE_SWITCH_PORT : usual;
  const server = createProxy({ log });
  server.on("error", (error) => {
    log(`The fault switch cannot start: ${error.code ?? error.message}`);
    process.exit(1);
  });
  server.listen(Number(port), hostname, () => log(`fault switch: ${hostname}:${port} -> ${SERVER_URL}`));
}
