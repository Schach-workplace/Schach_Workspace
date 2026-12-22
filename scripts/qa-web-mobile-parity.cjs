// Run only with the isolated, fictional --demo --migrate database documented in docs/uiux.
// Requires Playwright on NODE_PATH and an installed browser. No production URL override.
const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.QA_PLAYWRIGHT || "playwright");
const base = "http://127.0.0.1:19364/";
const isWebKit = !!process.env.QA_WEBKIT;
const size = isWebKit
  ? [375, 812]
  : process.env.QA_NARROW
    ? [360, 780]
    : [1360, 920];

async function run() {
  const browser = isWebKit
    ? await webkit.launch({ executablePath: process.env.QA_WEBKIT })
    : await chromium.launch({ channel: process.env.QA_CHANNEL || "msedge" });
  const [width, height] = size;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: width < 600,
    hasTouch: width < 600,
    timezoneId: "Asia/Kolkata",
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);
  try {
    await page.goto(base + "#tasks");
    await page.locator("input:visible").first().fill("founder@schach.demo");
    await page.locator("input[type=password]").fill("SchachDemo!2026");
    await page.locator("input[type=password]").press("Enter");
    await page
      .getByRole("heading", { name: /My work|Overview|All tasks|Chats|Good /i })
      .first()
      .waitFor();
    await page.goto(base + "#tasks");
    await page
      .getByRole("button", { name: /new task|create task|add task/i })
      .first()
      .click();
    const title = "QA checklist " + Date.now();
    await page.getByRole("textbox", { name: "Task title" }).fill(title);
    const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    await page.locator("input[type=date]").last().fill(date);
    const effort = page.getByRole("textbox", { name: /Estimated effort/ });
    await effort.fill("");
    assert.equal(await effort.inputValue(), "");
    const check = page.getByRole("textbox", { name: "New checklist item" });
    await check.fill("Check 1");
    const create = page.getByRole("button", {
      name: "Create task",
      exact: true,
    });
    await create.click();
    await page
      .getByText(/unfinished checklist/i)
      .first()
      .waitFor();
    assert(await check.evaluate((el) => el === document.activeElement));
    await check.press("Enter");
    for (let i = 2; i <= 4; i++) {
      await check.fill("Check " + i);
      await check.press("Enter");
    }
    await create.click();
    await page.getByText(title, { exact: true }).first().click();
    for (const i of [1, 2])
      await page
        .getByRole("checkbox", { name: "Complete criterion " + i })
        .check();
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await page
      .getByRole("checkbox", { name: "Complete criterion 1" })
      .waitFor({ state: "hidden" });
    await page.getByText("Changes saved.", { exact: true }).first().waitFor();
    await page.goto("about:blank");
    await page.goto(base + "#tasks");
    await page.getByText(title, { exact: true }).first().waitFor();
    const tree = await page.locator("body").ariaSnapshot({ timeout: 5000 });
    const index = tree.indexOf(title);
    assert(
      index >= 0 && tree.slice(index, index + 700).includes("50%"),
      "Task must be 50% after reload",
    );
    await page.getByText(title, { exact: true }).first().click();
    for (const i of [1, 2, 3, 4])
      assert.equal(
        await page
          .getByRole("checkbox", { name: "Complete criterion " + i })
          .isChecked(),
        i <= 2,
      );
    console.log(
      width,
      "PASS demo sign-in, draft protection, creation and saved checklist progress",
    );
    await page.goto(base + "#people");
    await page
      .getByRole("heading", { name: /People & organisation/ })
      .first()
      .waitFor();
    const search = page.getByPlaceholder(/Search name, email or employee ID/i);
    await search.fill("Meera");
    await page
      .getByText(/Meera Iyer/)
      .first()
      .waitFor();
    console.log(width, "PASS People search");
    await page.goto(base + "#calendar");
    await page
      .getByRole("heading", { name: /Calendar/i })
      .first()
      .waitFor();
    await page.getByText("Meetings", { exact: true }).first().waitFor();
    console.log(width, "PASS Calendar and meetings");
    // Create an isolated demo room, then use the real scheduler and guest lobby.
    const scheduler = page.getByRole("button", {
      name: "Schedule meeting",
      exact: true,
    });
    const roomRequest = page.waitForResponse(
      (r) =>
        r.url().startsWith(base + "api/companies/") &&
        r.url().endsWith("/conversations") &&
        r.request().method() === "GET",
    );
    await scheduler.click();
    const roomsUrl = (await roomRequest).url();
    const room = "QA calendar " + Date.now();
    async function seed(url, data) {
      assert(url.startsWith(base + "api/companies/"));
      const result = await context.request.post(url, {
        data,
        headers: { Origin: new URL(base).origin },
      });
      if (!result.ok())
        throw Error(
          "Demo server returned " +
            result.status() +
            " " +
            (await result.json()).message,
        );
      return result.json();
    }
    await seed(roomsUrl, {
      kind: "channel",
      title: room,
      public: true,
      participantIds: [],
    });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await scheduler.click();
    await page
      .getByRole("combobox", { name: "Conversation", exact: true })
      .click();
    await page.getByRole("option", { name: room }).click({ timeout: 20000 });
    const meetingTitle = "QA meeting " + Date.now();
    await page.getByLabel("Title", { exact: true }).fill(meetingTitle);
    const duration = page.getByLabel("Duration (minutes)");
    await duration.fill("");
    assert.equal(await duration.inputValue(), "");
    await duration.fill("1.5");
    const saveMeeting = page.getByRole("button", {
      name: "Schedule",
      exact: true,
    });
    await saveMeeting.click();
    await page
      .getByText(/whole minutes/)
      .first()
      .waitFor({ timeout: 20000 });
    await duration.fill("30");
    const localTime = new Date(Date.now() + (330 + 4) * 60000).toISOString();
    await page.getByLabel("Date", { exact: true }).fill(localTime.slice(0, 10));
    await page
      .getByLabel("Time", { exact: true })
      .fill(localTime.slice(11, 16));
    const scheduled = page.waitForResponse(
      (r) => r.url().endsWith("/meetings") && r.request().method() === "POST",
      { timeout: 20000 },
    );
    await saveMeeting.click();
    const saved = await scheduled;
    const result = await saved.json();
    if (!saved.ok()) throw Error("Schedule failed " + result.message);
    assert.equal(result.durationMinutes, 30);
    assert.equal(result.occurrences.length, 1);
    const meetingUrl = saved.url() + "/" + result.id;
    const occurrenceId = result.occurrences[0].id;
    const issued = await seed(meetingUrl + "/guest-links", {
      occurrenceId,
      maxUses: 2,
      label: "QA invite",
    });
    assert(issued.url.startsWith(base + "#/meet?invite="));
    for (const signedIn of [true, false]) {
      if (!signedIn) await context.clearCookies();
      await page.goto("about:blank");
      await page.goto(issued.url);
      const name = signedIn ? "QA signed visitor" : "QA outside visitor";
      await page.getByLabel("Your name").fill(name);
      await page.getByRole("button", { name: "Continue to the lobby" }).click();
      await page.locator(".guest-meeting-lobby").waitFor({ timeout: 20000 });
      const text = await page.locator("body").innerText();
      assert(
        text.includes("Rohan") &&
          text.includes(meetingTitle) &&
          text.includes(name),
      );
      assert(!page.url().includes("invite="));
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.getByRole("button", { name: /Leave/ }).first().click();
      await page.locator(".guest-meeting-lobby").waitFor({ state: "hidden" });
      console.log(
        width,
        "PASS schedule, guest link and leave",
        signedIn ? "with account cookie" : "without account cookie",
      );
    }
    assert.deepEqual(errors, []);
  } catch (e) {
    const redact = (s) =>
      String(s).replace(/cmg_[a-z0-9_-]+/gi, "[guest link removed]");
    console.error(redact(e.message), errors.slice(0, 3).map(redact));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e.name);
  process.exitCode = 1;
});
