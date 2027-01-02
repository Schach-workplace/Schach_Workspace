// Sends the newest iPhone version of TestFlight to Apple's review. After the approval Apple gives it to everybody.
// Used by .github/workflows/mobile-release.yml:  node appstore.mjs <notes>
// APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, APPLE_API_KEY_P8: the key of App Store Connect. It is never printed.
import { createPrivateKey, sign } from "node:crypto";
import { pathToFileURL } from "node:url";

const APP = "com.schachengineers.workspace";
const API = "https://api.appstoreconnect.apple.com";
// A version in one of these states still takes another build
const OPEN = ["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"];

export function appStore({ keyId, issuer, key }, call = fetch) {
  const privateKey = createPrivateKey(key);

  function token() {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const text = `${part({ alg: "ES256", kid: keyId, typ: "JWT" })}.${part({ iss: issuer, iat: now, exp: now + 900, aud: "appstoreconnect-v1" })}`;
    return `${text}.${sign("sha256", Buffer.from(text), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  }

  async function ask(method, address, data) {
    const answer = await call(API + address, {
      method,
      headers: { authorization: `Bearer ${token()}`, ...(data ? { "content-type": "application/json" } : {}) },
      body: data ? JSON.stringify({ data }) : undefined,
    });
    const text = await answer.text();
    if (!answer.ok) {
      let why = text.slice(0, 800);
      try {
        why = JSON.parse(text).errors.map((e) => e.detail ?? e.title).join(" ");
      } catch {
        // Not the usual form of Apple
      }
      throw new Error(`App Store ${answer.status}: ${why}`);
    }
    return text ? JSON.parse(text) : {};
  }

  const to = (type, id) => ({ data: { type, id } });

  return async function everybody(notes) {
    const app = (await ask("GET", `/v1/apps?filter[bundleId]=${APP}`)).data[0];
    if (!app) throw new Error("App Store Connect does not have this app yet. Make it there once by hand.");
    const builds = await ask("GET", `/v1/builds?filter[app]=${app.id}&filter[processingState]=VALID&filter[expired]=false&sort=-uploadedDate&limit=1&include=preReleaseVersion`);
    const build = builds.data[0];
    if (!build) throw new Error("TestFlight has no finished version yet. Send one to the testers first.");
    const versionString = builds.included.find((i) => i.type === "preReleaseVersions").attributes.version;

    const versions = (await ask("GET", `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`)).data;
    const state = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState;
    let version = versions.find((v) => OPEN.includes(state(v)));
    const same = versions.find((v) => v !== version && v.attributes.versionString === versionString);
    if (same) throw new Error(`Version ${versionString} is already at Apple (${state(same)}). Raise the version in mobile/app.config.ts and send it to the testers first.`);
    const attributes = { versionString, releaseType: "AFTER_APPROVAL" };
    version = version
      ? (await ask("PATCH", `/v1/appStoreVersions/${version.id}`, { type: "appStoreVersions", id: version.id, attributes })).data
      : (await ask("POST", "/v1/appStoreVersions", { type: "appStoreVersions", attributes: { platform: "IOS", ...attributes }, relationships: { app: to("apps", app.id) } })).data;
    await ask("PATCH", `/v1/appStoreVersions/${version.id}/relationships/build`, { type: "builds", id: build.id });

    // Apple takes "What's new" only from the second public version on
    const words = notes.trim().slice(0, 500);
    if (words && versions.some((v) => !OPEN.includes(state(v)))) {
      const languages = (await ask("GET", `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data;
      for (const one of languages)
        await ask("PATCH", `/v1/appStoreVersionLocalizations/${one.id}`, { type: "appStoreVersionLocalizations", id: one.id, attributes: { whatsNew: words } });
    }

    // One that an earlier try left open is used again
    const open = (await ask("GET", `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW`)).data[0];
    const review = open ?? (await ask("POST", "/v1/reviewSubmissions", { type: "reviewSubmissions", attributes: { platform: "IOS" }, relationships: { app: to("apps", app.id) } })).data;
    const items = open ? (await ask("GET", `/v1/reviewSubmissions/${review.id}/items`)).data : [];
    if (!items.length)
      await ask("POST", "/v1/reviewSubmissionItems", {
        type: "reviewSubmissionItems",
        relationships: { reviewSubmission: to("reviewSubmissions", review.id), appStoreVersion: to("appStoreVersions", version.id) },
      });
    await ask("PATCH", `/v1/reviewSubmissions/${review.id}`, { type: "reviewSubmissions", id: review.id, attributes: { submitted: true } });
    return { versionString, build: build.attributes.version };
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { APPLE_API_KEY_ID: keyId, APPLE_API_ISSUER_ID: issuer, APPLE_API_KEY_P8: key } = process.env;
  if (!keyId || !issuer || !key) throw new Error("An Apple secret is missing.");
  const { versionString, build } = await appStore({ keyId, issuer, key })(process.argv[2] ?? "");
  console.log(`Version ${versionString} (${build}) waits for Apple's review. After the approval everybody gets it.`);
}
