// A small client for the real HTTP interface of the server.
import { assertLocalTarget } from "../guard.mjs";

export class ApiError extends Error {
  constructor(status, code, message, where) {
    super(`${where}: ${status} ${code} - ${message}`);
    this.status = status;
    this.code = code;
    this.serverMessage = message;
  }
}

async function call(base, method, path, { token, body, raw, form } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) {
    // fetch writes the header with the border between the parts
    payload = form;
  } else if (raw) {
    headers["Content-Type"] = "application/octet-stream";
    payload = raw;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  // redirect "error": an answer must never send us to another address.
  const response = await fetch(`${base}/api${path}`, { method, headers, body: payload, redirect: "error", signal: AbortSignal.timeout(60_000) });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    // The answer is not JSON. The status below says enough.
  }
  if (!response.ok) {
    throw new ApiError(response.status, data.error?.code ?? "no_code", data.error?.message ?? "no message", `${method} ${path.split("?")[0]}`);
  }
  return { data, response };
}

function sessionToken(response) {
  for (const cookie of response.headers.getSetCookie()) {
    const match = /^schach_(?:session|page_session)=([0-9a-f]{64})/.exec(cookie);
    if (match) return match[1];
  }
  throw new Error("The server did not give a session after the sign-in.");
}

/** One signed-in person. Signs in again once when the server ended the session (a role change does that). */
export class Session {
  #base;
  #credentials;
  #token;

  constructor(base, credentials) {
    this.#base = assertLocalTarget(base);
    this.#credentials = credentials;
  }

  async signIn() {
    const { data, response } = await call(this.#base, "POST", "/auth/login", { body: this.#credentials });
    this.#token = sessionToken(response);
    this.user = data.user;
    this.companies = data.companies ?? [];
    return this;
  }

  async request(method, path, options = {}) {
    try {
      return (await call(this.#base, method, path, { ...options, token: this.#token })).data;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      await this.signIn();
      return (await call(this.#base, method, path, { ...options, token: this.#token })).data;
    }
  }

  get(path) {
    return this.request("GET", path);
  }
  post(path, body) {
    return this.request("POST", path, { body });
  }
  patch(path, body) {
    return this.request("PATCH", path, { body });
  }
}

export const signIn = (base, email, password, more = {}) => new Session(base, { email, password, ...more }).signIn();

/** A request without a sign-in. */
export const publicPost = async (base, path, body) => (await call(assertLocalTarget(base), "POST", path, { body })).data;
