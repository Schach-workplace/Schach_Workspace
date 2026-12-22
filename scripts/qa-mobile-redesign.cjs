// Browser smoke test for the Expo app. Use only the loopback --demo server.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require(process.env.QA_PLAYWRIGHT || "playwright");
const root = path.resolve(process.cwd(), "data/mobile-store-qa/web");
const origin = "https://mobile.example.invalid";
const loopback =
  process.env.QA_SECOND_FIXTURE === "1"
    ? "http://127.0.0.1:19365"
    : "http://127.0.0.1:19364";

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
    // Hard reloads interrupt in-flight fetches in WebKit. Wait for the last
    // API read to settle, including requests issued by the room read receipt.
    const pending = new Set();
    let lastActivity = 0;
    page.on("request", (req) => {
      if (req.url().startsWith(origin + "/api/")) {
        pending.add(req);
        lastActivity = Date.now();
      }
    });
    page.on("response", (response) => {
      if (pending.delete(response.request())) lastActivity = Date.now();
    });
    for (const event of ["requestfinished", "requestfailed"]) {
      page.on(event, (req) => {
        if (pending.delete(req)) lastActivity = Date.now();
      });
    }
    async function settle() {
      const deadline = Date.now() + 30000;
      while (pending.size || Date.now() - lastActivity < 500) {
        if (Date.now() > deadline) {
          const paths = [...pending].map((req) => new URL(req.url()).pathname);
          throw Error(
            "Local API did not settle before navigation " + paths.join(", "),
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 75));
      }
    }
    const writes = [];
    // Do not echo sync cursors or other query data on failure.
    page.on("pageerror", (e) => errors.push(e.message.replace(/\?\S+/g, "?…")));
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (!pathname.startsWith("/api/")) return;
      const method = response.request().method();
      if (!response.ok()) {
        // This fixture deliberately has external sharing disabled.
        if (
          method === "GET" &&
          response.status() === 404 &&
          /^\/api\/companies\/[^/]+\/conversations\/[^/]+\/external-guests$/.test(
            pathname,
          )
        )
          return;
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
    const criterion = page.getByLabel("New checklist item", { exact: true });
    await criterion.tap();
    await criterion.fill("Verify signed drawing");
    assert.equal(await criterion.inputValue(), "Verify signed drawing");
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
    await settle();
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
    await settle();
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
    await settle();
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
    const receipts = () =>
      page
        .waitForResponse((r) =>
          /\/conversations\/[^/]+\/receipts$/.test(new URL(r.url()).pathname),
        )
        .then((r) => r.finished());
    const afterSend = receipts();
    await button("Send").tap();
    assert.ok((await sent).ok());
    await label(message).first().waitFor();
    await afterSend;
    const afterReload = receipts();
    await settle();
    await page.reload();
    await label(message).first().waitFor();
    await afterReload;
    assert.equal(await label(message).count(), 1);
    console.log("PASS direct message saved once and restored from history");
    await settle();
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
    await settle();
    await page.reload();
    await label(claimTitle).waitFor();
    await page
      .getByText(/1,300\.50/)
      .first()
      .waitFor();
    await button("Submit this draft").waitFor();
    console.log("PASS expense validation, amount and draft persistence");

    await settle();
    await page.goto(origin + "/more");
    await page.getByTestId("more-module-search").fill("People");
    await button("People").tap();
    await button("Manage people").tap();
    const policyRead = page.waitForRequest((r) =>
      r.url().endsWith("/connect/v2/policy"),
    );
    await button("Connect policy").tap();
    const request = await policyRead;
    const policyUrl = new URL(request.url());
    const companyPath = policyUrl.pathname.split("/connect/")[0];
    assert.match(companyPath, /^\/api\/companies\/[A-Za-z0-9_-]+$/);
    const company = companyPath.split("/").at(-1);
    assert.equal(company, "c-schach", "Expected the isolated demo tenant");
    const field = (label) => page.getByLabel(label, { exact: true });
    await button("Edit retention").tap();
    await field("Messages (days)").fill("14");
    const preview = page.waitForEvent("dialog").then(async (d) => {
      await d.dismiss();
      assert.match(d.message(), /Save retention changes/);
    });
    await button("Review changes").tap();
    await preview;
    await button("Cancel").tap();
    await button("Company settings, Retention").tap();
    await button("Audit exports").tap();
    const purpose = "QA review " + Date.now();
    await field("Export purpose").fill(purpose);
    await button("Request audit export").tap();
    await label(purpose).first().waitFor();
    const cancel = page.waitForEvent("dialog").then(async (d) => {
      if (!d.message().includes(purpose)) {
        await d.dismiss();
        throw Error("Unexpected cancellation");
      }
      await d.accept();
    });
    await button("Cancel request").first().tap();
    await cancel;
    await page
      .getByText(/Cancelled ·/)
      .first()
      .waitFor();
    console.log(
      "PASS policy preview dismissal and audit export request and cancellation",
    );
    async function seed(method, suffix, data) {
      const response = await context.request.fetch(
        loopback + companyPath + suffix,
        {
          method,
          maxRedirects: 0,
          data,
          headers: { authorization: request.headers().authorization },
        },
      );
      assert.ok(response.ok(), method + " " + suffix + " " + response.status());
      return response.json();
    }
    const channel = await seed("POST", "/conversations", {
      kind: "channel",
      title: "Mobile QA " + Date.now(),
      public: true,
      participantIds: [],
    });
    await seed("PUT", "/connect/v2/features/workflow_automation", {
      enabled: true,
    });
    await seed("POST", "/connect/v2/automation/service-accounts", {
      name: "Demo service " + Date.now(),
      roomIds: [channel.id],
      actions: ["message.post"],
    });
    await settle();
    await page.goto(origin + "/chat/" + channel.id + "?company=" + company);
    await field("Message").waitFor();
    await button("Conversation menu").tap();
    await button("Details").tap();
    await button("New automation").tap();
    await field("Automation name").fill("QA routing");
    await field("Keyword (optional)").fill("ONLY_QA");
    await field("Message to post").fill("Fixture response");
    await button("Create automation").tap();
    await button("Pause").tap();
    await button("Resume").waitFor();
    await button("Publish a new version").tap();
    await field("Message to post").fill("Updated fixture response");
    await button("Publish version").tap();
    await button("Run history").tap();
    await label("No runs yet.").waitFor();
    console.log(
      "PASS scoped workflow creation, pause, publication and run history",
    );
    await button("Set up voice room").tap();
    await field("Voice room name").fill("QA Stage");
    await button("Create voice room").tap();
    await button("Manage voice room").tap();
    await button("Make a stage").tap();
    await button("Plan a webinar").tap();
    await field("Webinar title").fill("QA presentation");
    await button("Schedule webinar").tap();
    await label("QA presentation").first().waitFor();
    await button("Manage webinar").tap();
    await page.getByRole("button", { name: /^Registrations \(/ }).tap();
    await label("Nobody has registered yet.").waitFor();
    const stopped = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().endsWith("/webinar"),
    );
    await button("Stop new questions").tap();
    assert.ok((await stopped).ok());
    await button("Stop new questions").waitFor({ state: "hidden" });
    await button("Manage webinar").tap();
    await button("Allow questions").waitFor();
    const closeWebinar = page.waitForEvent("dialog").then(async (d) => {
      if (!d.message().includes("QA presentation")) {
        await d.dismiss();
        throw Error("Unexpected close");
      }
      await d.accept();
    });
    await button("Close webinar").tap();
    await closeWebinar;
    await button("Close webinar").waitFor({ state: "hidden" });
    await button("Manage webinar").tap();
    await button("Schedule webinar").waitFor();
    console.log(
      "PASS voice room creation, stage conversion, scheduling, host list, questions and close",
    );

    await button("Close").tap();
    await field("Message").waitFor();
    // Let the room acknowledge the new stage thread before hard navigation.
    await context.addInitScript(() => {
      window.print = () => {
        const text = document.body.innerText;
        window.parent.qaPrint = {
          standalone:
            window !== window.parent && document.title === "Workspace report",
          currentPageOnly:
            text.includes("Page 1 only") && text.includes("Matching rows"),
          fields: document.querySelectorAll("button,input").length,
        };
      };
    });
    await settle();
    await page.goto(origin + "/more");
    await page.getByTestId("more-module-search").fill("Reports");
    await button("Reports").tap();
    await label("Ask about tasks").first().tap();
    await page
      .getByLabel("Question", { exact: true })
      .fill("Which tasks are pending?");
    await button("Suggest report").tap();
    await button("Run report").tap();
    await button("Print report page").waitFor();
    page.once("dialog", (dialog) => dialog.dismiss());
    await button("Print report page").tap();
    assert.equal(await page.evaluate(() => window.qaPrint), undefined);
    const approval = page.waitForResponse(
      (r) =>
        r.url().endsWith("/reports/questions") &&
        r.request().method() === "POST",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await button("Print report page").tap();
    assert.ok((await approval).ok());
    await page.waitForFunction(() => window.qaPrint);
    assert.deepEqual(await page.evaluate(() => window.qaPrint), {
      standalone: true,
      currentPageOnly: true,
      fields: 0,
    });
    console.log(
      "PASS cancelled print, reauthorization and isolated current-page browser print document",
    );

    await settle();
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
    await settle();
    await button("Sign out").tap();
    await button("Sign in").waitFor();
    await settle();
    await page.reload();
    await button("Sign in").waitFor();
    assert.equal(await testId("today").count(), 0);
    for (const ending of [
      "/auth/mobile-login",
      "/tasks",
      "/time",
      "/messages",
      "/expenses",
      "/audit-exports",
      "/workflows",
      "/versions",
      "/voice-room",
      "/webinar",
      "/auth/logout",
    ]) {
      assert.equal(
        writes.filter((url) => url.endsWith(ending)).length,
        1,
        "Expected one POST to " + ending,
      );
    }
    assert.equal(
      writes.filter((url) => url.endsWith("/reports/questions")).length,
      2,
    );
    assert.equal(
      writes.some((url) => url.endsWith("/devices")),
      false,
    );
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
