// Browser smoke test for the Expo app. Use only the loopback --demo server.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require(process.env.QA_PLAYWRIGHT || "playwright");
const root = path.resolve(process.cwd(), "data/mobile-store-qa/web");
const origin = "https://mobile.example.invalid";
const loopback = "http://127.0.0.1:19364";

// These web implementations are empty in Expo SDK 58. Supply only browser-local
// test adapters. Never write adapted bundles to disk or change the release app.
function webAdapters(source) {
  return source
    .replace(
      "var ExpoSecureStore = _interopDefault(_ExpoSecureStore);",
      "$& Object.assign(ExpoSecureStore.default, {getValueWithKeyAsync: async k => sessionStorage.getItem(k), setValueWithKeyAsync: async (v,k) => sessionStorage.setItem(k,v), deleteValueWithKeyAsync: async k => sessionStorage.removeItem(k)});",
    )
    .replace(
      "class Alert {\n    static alert() {}",
      'class Alert { static alert(title, message, buttons) {if(buttons) buttons[confirm(title + " " + message) ? buttons.length-1 : 0]?.onPress?.()}',
    );
}

async function run() {
  const iosSize = Boolean(process.env.QA_WEBKIT);
  const engine = iosSize ? webkit : chromium;
  const browser = await engine.launch({
    executablePath:
      process.env.QA_WEBKIT || process.env.QA_CHROMIUM || undefined,
  });
  try {
    console.log(
      engine.name(),
      browser.version(),
      iosSize ? "390x844 dark" : "360x780 light",
    );
    const context = await browser.newContext({
      viewport: iosSize
        ? { width: 390, height: 844 }
        : { width: 360, height: 780 },
      hasTouch: true,
      isMobile: true,
      timezoneId: "Asia/Kolkata",
      serviceWorkers: "block",
      colorScheme: iosSize ? "dark" : "light",
    });
    const page = await context.newPage();
    const errors = [];
    const writes = [];
    // Do not echo sync cursors or other query data on failure.
    page.on("pageerror", (e) => errors.push(e.message.replace(/\?\S+/g, "?…")));
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (!pathname.startsWith("/api/")) return;
      const method = response.request().method();
      if (!response.ok()) {
        if (pathname !== "/api/auth/mobile-login" || response.status() !== 401)
          errors.push(
            method + " " + pathname + " returned " + response.status(),
          );
      } else if (method === "POST") {
        writes.push(pathname);
      }
    });
    page.setDefaultTimeout(30000);
    // Browser WebSockets cannot carry the native bearer header. Exercise polling.
    await context.addInitScript(() => {
      window.WebSocket = undefined;
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/")) {
        const headers = req.headers();
        const response = await context.request.fetch(
          loopback + url.pathname + url.search,
          {
            method: req.method(),
            maxRedirects: 0,
            data: req.postDataBuffer() ?? undefined,
            headers: {
              accept: "application/json",
              ...(headers.authorization && {
                authorization: headers.authorization,
              }),
              ...(headers["content-type"] && {
                "content-type": headers["content-type"],
              }),
            },
          },
        );
        return route.fulfill({ response });
      }
      const file = path.resolve(
        root,
        "." +
          (req.isNavigationRequest()
            ? "/index.html"
            : decodeURIComponent(url.pathname)),
      );
      if (
        !file.startsWith(root + path.sep) ||
        !fs.existsSync(file) ||
        !fs.statSync(file).isFile()
      )
        return route.fulfill({ status: 404 });
      if (file.endsWith(".js"))
        return route.fulfill({
          contentType: "text/javascript",
          body: webAdapters(fs.readFileSync(file, "utf8")),
        });
      return route.fulfill({ path: file });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const label = (name) => page.getByText(name, { exact: true });
    const testId = (id) => page.getByTestId("workspace-" + id);
    await page.goto(origin);
    await testId("get-started").tap();
    await page
      .getByLabel("Email or employee ID", { exact: true })
      .fill("founder@schach.demo");
    const password = page.getByLabel("Password", { exact: true });
    await password.fill("WrongPassword!");
    const denied = page.waitForResponse((r) =>
      r.url().endsWith("/api/auth/mobile-login"),
    );
    await button("Sign in").tap();
    assert.equal((await denied).status(), 401);
    await password.fill("SchachDemo!2026");
    await button("Sign in").tap();
    await testId("today").waitFor();
    assert.equal(await button("Dismiss error").count(), 0);
    console.log("PASS rejected credentials, sign-in and Today");

    await button("New task").tap();
    const title = "Mobile QA " + Date.now();
    const submit = button("Create task");
    assert.ok(await submit.isDisabled());
    await page.getByLabel(/^Task title/).fill(title);
    await button("Tomorrow").tap();
    await button("Outcome & checklist").tap();
    await page.getByLabel("New checklist item").fill("Verify signed drawing");
    await button("Add").tap();
    await submit.tap();
    await page
      .getByRole("textbox", { name: "Search tasks", exact: true })
      .fill(title);
    await page
      .getByRole("button", { name: new RegExp("^Open: " + title) })
      .tap();
    await label("Verify signed drawing").tap();
    await page.getByText(/1\/1 complete/).waitFor();
    await button("Save changes").tap();
    await button("Mark in progress").tap();
    await label("In progress").filter({ visible: true }).first().waitFor();
    await page.reload();
    await page.getByText(/1\/1 complete/).waitFor();
    await label("In progress").filter({ visible: true }).first().waitFor();
    await button("Log time").tap();
    await page.getByLabel("Hours", { exact: true }).fill("1.5");
    await page
      .getByLabel("Work completed", { exact: true })
      .fill("Checked drawings");
    await button("Save time entry").tap();
    await page.getByText(/1\.5 h logged/).waitFor();
    await page.reload();
    await label("Evidence & time").tap();
    await button("Time entries").tap();
    await label("Checked drawings").waitFor();
    assert.equal(await label("Checked drawings").count(), 1);
    console.log(
      "PASS task creation, saved checklist, status and time across reloads",
    );

    // Start this journey from the Home deep link so cached task navigation
    // history cannot leave two mounted headers during a tab transition.
    await page.goto(origin + "/home");
    await testId("today").waitFor();
    await testId("company-selector").tap();
    await button("Meridian Works").tap();
    await button("Cancel").tap();
    await button("Close").tap();
    await page
      .getByRole("button", { name: /Schach Engineers.*Switch company/ })
      .first()
      .tap();
    await button("Meridian Works").tap();
    await button("Switch company").tap();
    await page
      .getByRole("button", { name: /Meridian Works.*Switch company/ })
      .first()
      .waitFor();
    await testId("today").waitFor();
    await testId("tab-work").tap();
    await page
      .getByRole("textbox", { name: "Search tasks", exact: true })
      .fill(title);
    await label("No work matches these filters.").waitFor();
    assert.equal(await label(title).count(), 0);
    await page
      .getByRole("button", { name: /Meridian Works.*Switch company/ })
      .last()
      .tap();
    await button("Schach Engineers").tap();
    await button("Switch company").tap();
    await page
      .getByRole("button", { name: /Schach Engineers.*Switch company/ })
      .first()
      .waitFor();
    console.log("PASS switch cancellation and cross-company task isolation");

    await testId("tab-connect").tap();
    const conversations = page.getByTestId("connect-conversation-filter");
    await conversations.fill("NoMatchesForThisRoom999");
    await label("No matching conversations").waitFor();
    await button("Clear filters").tap();

    // The recipient exists only in the disposable --demo fixture.
    await button("New conversation").tap();
    await button("Aditi Rao").tap();
    const message = "Demo message " + Date.now();
    await page.getByLabel("Message", { exact: true }).fill(message);
    const sent = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/messages"),
    );
    // Message rendering can precede the read/receipt fetches. Wait for
    // receipt delivery before unloading each document in WebKit.
    const receipts = () => page.waitForResponse(
      (r) => /\/conversations\/[^/]+\/receipts$/.test(new URL(r.url()).pathname),
    ).then((r) => r.finished());
    const afterSend = receipts();
    await button("Send").tap();
    assert.ok((await sent).ok());
    await label(message).first().waitFor();
    await afterSend;
    const afterReload = receipts();
    await page.reload();
    await label(message).first().waitFor();
    await afterReload;
    await page.waitForLoadState("networkidle");
    assert.equal(await label(message).count(), 1);
    console.log("PASS direct message saved once and restored from history");
    await page.goto(origin + "/chats");
    await testId("tab-inbox").tap();
    await label("Status").first().waitFor();
    await label("Notifications").first().tap();
    await page
      .getByText(/Unread \(\d+\)/)
      .first()
      .waitFor();
    await label("Chat updates").tap();
    await testId("tab-more").tap();
    const search = page.getByTestId("more-module-search");
    await search.fill("NoSuchModuleHere");
    await label("No matching modules").waitFor();
    await button("Clear search").tap();
    await search.fill("Finance");
    await button("Finance").tap();
    console.log("PASS Chat filters, Inbox and module search");

    await button("New expense").tap();
    const claimTitle = "QA supplies " + Date.now();
    const saveDraft = button("Save expense draft");
    await page.getByLabel("Expense title", { exact: true }).fill(claimTitle);
    assert.ok(await saveDraft.isDisabled());
    await page.getByLabel("Vendor", { exact: true }).fill("Demo Stationery");
    await page.getByLabel("Amount (INR)", { exact: true }).fill("1300.50");
    await page.getByLabel(/^Expense date/).fill("2026-10-10");
    await button("Engineering").tap();
    await button("Materials").tap();
    await saveDraft.tap();
    await label(claimTitle).filter({ visible: true }).first().waitFor();
    await page.reload();
    await label(claimTitle).waitFor();
    await page
      .getByText(/1,300\.50/)
      .first()
      .waitFor();
    await button("Submit this draft").waitFor();
    console.log("PASS expense validation, amount and draft persistence");

    await page.goto(origin + "/more");
    await search.fill("Account");
    await button("Account").tap();
    await label("Security").tap();
    await label("Authenticator protection").waitFor();
    await label("Devices").tap();
    await label("Privacy and devices").waitFor();
    page.once("dialog", (dialog) => dialog.dismiss());
    await button("Sign out").tap();
    await label("Privacy and devices").waitFor();
    page.once("dialog", (dialog) => dialog.accept());
    await button("Sign out").tap();
    await button("Sign in").waitFor();
    await page.reload();
    await button("Sign in").waitFor();
    assert.equal(await testId("today").count(), 0);
    for (const ending of [
      "/auth/mobile-login",
      "/tasks",
      "/time",
      "/messages",
      "/expenses",
      "/auth/logout",
    ]) {
      assert.equal(
        writes.filter((url) => url.endsWith(ending)).length,
        1,
        "Expected one POST to " + ending,
      );
    }
    assert.equal(writes.includes("/devices"), false);
    assert.deepEqual(errors, []);
    console.log(
      "PASS account sections, canceled and confirmed sign-out, no duplicate writes",
    );
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error.message.slice(0, 1300));
  process.exitCode = 1;
});
