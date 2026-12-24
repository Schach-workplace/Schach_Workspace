// U-NOTIF-18
import { readFileSync } from "node:fs";
import type { NotificationAction, NotificationCategoryOptions, NotificationResponse } from "expo-notifications";
import { describe, expect, it } from "vitest";
import { alertData, iosAlertCategories, iosAlertPress, setIosAlertButtons } from "./iosAlertButtons";

async function registered() {
  const all = new Map<string, { actions: NotificationAction[]; placeholder?: string }>();
  await setIosAlertButtons({
    async setNotificationCategoryAsync(identifier: string, actions: NotificationAction[], options?: NotificationCategoryOptions) {
      all.set(identifier, { actions, placeholder: options?.previewPlaceholder });
      return { identifier, actions };
    },
  });
  return all;
}

const ids = { companyId: "co_1", eventId: "ev_1", conversationId: "cv_1" };
const response = (actionIdentifier: string, more: { userText?: string; payload?: object } = {}) =>
  ({
    actionIdentifier,
    ...(more.userText === undefined ? {} : { userText: more.userText }),
    notification: { date: 0, request: { identifier: "n", content: { data: null }, trigger: { type: "push", payload: more.payload ?? ids } } },
  }) as unknown as NotificationResponse;

describe("buttons for each type of alert", () => {
  it.each([
    ["actions_reply_mark_read", ["Reply", "Mark read"]],
    ["actions_call_back_message", ["Call back", "Message"]],
    ["actions_open_chat_clear", ["Open chat", "Clear"]],
    ["actions_join_details", ["Join", "Details"]],
    ["actions_details", ["Details"]],
    ["actions_reject_approve", ["Reject", "Approve"]],
    ["message", ["Reply", "Mark read"]],
    ["missed_call", ["Open chat", "Clear"]],
    ["meeting_reminder", ["Join", "Details"]],
    // Without the name nobody is let in from the alert.
    ["meeting_lobby", []],
    ["work", []],
  ])("%s", async (id, words) => {
    expect((await registered()).get(id)?.actions.map((a) => a.buttonTitle)).toEqual(words);
  });

  it("asks to unlock for Reply, Reject and Approve", async () => {
    for (const { actions } of (await registered()).values())
      for (const { identifier, options } of actions)
        expect(options?.isAuthenticationRequired).toBe(["reply", "reject", "approve"].includes(identifier));
  });

  it("opens the app for everything that must not get lost when it was closed", async () => {
    const actions = [...(await registered()).values()].flatMap((c) => c.actions);
    const quiet = actions.filter((a) => a.options?.opensAppToForeground === false).map((a) => a.identifier);
    expect(new Set(quiet)).toEqual(new Set(["mark_read", "clear"]));
    expect(actions.find((a) => a.identifier === "reply")?.textInput).toEqual({ submitButtonTitle: "Send", placeholder: "Write a reply" });
  });

  it("has general words for every type when the iPhone hides previews", async () => {
    const all = await registered();
    expect(all.size).toBe(iosAlertCategories.length);
    for (const { placeholder } of all.values()) expect(placeholder).toBeTruthy();
    expect(all.get("actions_reject_approve")?.placeholder).toBe("Someone is waiting to join");
    expect(all.get("message")?.placeholder).toBe("New message");
  });

  it("uses names that iPhone and Expo accept, and that the helper writes", () => {
    for (const { id } of iosAlertCategories) expect(id).toMatch(/^[a-z_]+$/);
    const helper = readFileSync(new URL("../../../plugins/alertContent/ios/NotificationService.swift", import.meta.url), "utf8");
    expect(helper).toContain('"actions_" + buttons.joined(separator: "_")');
  });
});

describe("the pressed button", () => {
  it("reads the ids where an iPhone alert has them", () => {
    expect(alertData(response("reply").notification)).toEqual(ids);
    expect(iosAlertPress(response("approve"))).toEqual({ action: "approve", ...ids });
    expect(iosAlertPress(response("reply", { userText: "  On my way " }))).toEqual({ action: "reply", ...ids, text: "On my way" });
  });

  it("is nothing for a tap, an unknown button, an empty reply and broken ids", () => {
    expect(iosAlertPress(response("expo.modules.notifications.actions.DEFAULT"))).toBeNull();
    expect(iosAlertPress(response("open"))).toBeNull();
    expect(iosAlertPress(response("delete_all"))).toBeNull();
    expect(iosAlertPress(response("reply", { userText: "  " }))).toBeNull();
    expect(iosAlertPress(response("approve", { payload: { ...ids, eventId: "../x" } }))).toBeNull();
    expect(iosAlertPress(response("approve", { payload: {} }))).toBeNull();
  });
});
