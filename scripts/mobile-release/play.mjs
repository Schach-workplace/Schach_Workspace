// Sends the Android app to Google Play. Used by .github/workflows/mobile-release.yml.
//   node play.mjs testers <file.aab> <notes>   uploads the file for the internal testers
//   node play.mjs everybody                    gives the newest version of the testers to everybody
// PLAY_SERVICE_ACCOUNT_JSON: the key of the service account. It is never printed.
// No package is used here, so that no other code sees the key.
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const APP = "com.schachengineers.workspace";
const API = "https://androidpublisher.googleapis.com";
const TESTERS = "internal";
const EVERYBODY = "production";
const DRAFT_APP = /draft app/i;

/** The newest finished version that the testers have. */
export function newestVersion(track) {
  const codes = (track?.releases ?? []).filter((r) => r.status === "completed").flatMap((r) => r.versionCodes ?? []).map(Number);
  if (!codes.length) throw new Error("The testers have no finished version yet. Send one to them first.");
  return Math.max(...codes);
}

export function playStore(account, call = fetch) {
  let token = "";

  async function signIn() {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const text = `${part({ alg: "RS256", typ: "JWT" })}.${part({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign("RSA-SHA256").update(text).sign(account.private_key, "base64url");
    const answer = await call("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${text}.${signature}` }),
    });
    if (!answer.ok) throw new Error(`Google refused the key of the service account (${answer.status}).`);
    token = (await answer.json()).access_token;
  }

  async function ask(method, address, body, type = "application/json") {
    const answer = await call(API + address, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": type }) },
      body: body === undefined || type !== "application/json" ? body : JSON.stringify(body),
    });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`Google Play ${answer.status}: ${text.slice(0, 800)}`);
    return text ? JSON.parse(text) : {};
  }

  const edits = `/androidpublisher/v3/applications/${APP}/edits`;

  /** Writes one release and finishes the edit. An app that was never public takes only drafts. */
  async function publish(edit, track, release) {
    const write = async (status) => {
      await ask("PUT", `${edits}/${edit}/tracks/${track}`, { track, releases: [{ ...release, status }] });
      await ask("POST", `${edits}/${edit}:commit`);
      return status;
    };
    try {
      return await write("completed");
    } catch (error) {
      if (!DRAFT_APP.test(error.message)) throw error;
      return write("draft");
    }
  }

  return {
    async testers(file, notes) {
      await signIn();
      const { id } = await ask("POST", edits, {});
      const { versionCode } = await ask("POST", `/upload${edits}/${id}/bundles?uploadType=media`, file, "application/octet-stream");
      const { defaultLanguage } = await ask("GET", `${edits}/${id}/details`);
      const words = notes.trim().slice(0, 500);
      const status = await publish(id, TESTERS, {
        versionCodes: [String(versionCode)],
        ...(words && defaultLanguage ? { releaseNotes: [{ language: defaultLanguage, text: words }] } : {}),
      });
      return { versionCode, status };
    },
    async everybody() {
      await signIn();
      const { id } = await ask("POST", edits, {});
      const track = await ask("GET", `${edits}/${id}/tracks/${TESTERS}`);
      const versionCode = newestVersion(track);
      const tested = track.releases.find((r) => (r.versionCodes ?? []).map(Number).includes(versionCode));
      const status = await publish(id, EVERYBODY, {
        versionCodes: [String(versionCode)],
        ...(tested.releaseNotes ? { releaseNotes: tested.releaseNotes } : {}),
      });
      return { versionCode, status };
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [step, file, notes = ""] = process.argv.slice(2);
  if (!process.env.PLAY_SERVICE_ACCOUNT_JSON) throw new Error("PLAY_SERVICE_ACCOUNT_JSON is missing.");
  const play = playStore(JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON));
  if (step !== "testers" && step !== "everybody") throw new Error("Use: play.mjs testers <file.aab> <notes> | everybody");
  const { versionCode, status } = step === "testers" ? await play.testers(readFileSync(file), notes) : await play.everybody();
  console.log(`Google Play has version code ${versionCode}: ${step}, ${status}.`);
  if (status === "draft") console.log("::warning::The app was never public, so Google took only a draft. Finish it once by hand in Play Console.");
}
