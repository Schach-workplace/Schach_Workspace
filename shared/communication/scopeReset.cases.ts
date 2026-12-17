import type { ScopeResetReason } from "./scopeReset";
import * as capabilities from "./messageCapabilities";
import { PresenceRoster, TypingIndicators } from "./presence";
import { offlineStore } from "./offline";
import { sealedVault } from "./offlineVault";
import { fakeDeviceStore, fakeKeychain } from "./offline.cases";

// T024: the offline queue's device vault, shared by every reset case. Data is
// "present" while memory holds a queued send or the device holds anything that
// opens with the current key.
const offlineDevice = fakeDeviceStore();
const offlineKeys = fakeKeychain();
offlineStore.configure(sealedVault(offlineDevice, offlineKeys));
const offlineReadable = () =>
  [...offlineDevice.map.values()].some((v) => v.startsWith(`k${offlineKeys.chain.key}:`));
import * as membership from "./membership";
import { scheduledStore } from "./scheduling";
import { mediaUploads } from "./resumableUpload";
import { bytesSource, fakeMediaServer, sha256 } from "./resumableUpload.cases";
import * as meetings from "./meetings";
import { callDevicePreferences, devicePreferenceScope } from "./callDevices";
import * as nativeCalls from "./nativeCallMirror";
import { channelFilesStore } from "./channelFiles";
import { boardReplicas } from "./boards";
import { captionDisplay } from "./callCaptions";

/** A client-specific store: seed() puts private state in, present() reports it. */
export interface ScopeStoreProbe {
  name: string;
  seed(): void;
  present(): boolean;
  /**
   * Reasons this store deliberately survives: live transport that still-mounted
   * views need survives a hard denial; a device preference survives a switch.
   * Logout always clears everything.
   */
  keepOn?: Array<Exclude<ScopeResetReason, "logout">>;
}

type ScopeModule = {
  resetConnectScope(reason: ScopeResetReason, keep?: readonly string[]): string[];
  registeredScopeResets(): string[];
  registerScopeReset(name: string, reset: (reason: ScopeResetReason) => void): () => void;
};

/**
 * Shared T018.02 cases: every scoped store is registered, and logout, a company
 * switch and a hard denial leave none of company A's private state behind.
 */
export function registerScopeResetCases(
  it: any,
  expect: any,
  implementation: ScopeModule,
  shared: {
    drafts: typeof import("./drafts");
    attempts: typeof import("../business/attempts");
    exports: typeof import("./exportSelection");
    /** T019: the navigation snapshot cache. */
    spaces?: typeof import("./spaces");
    /** T023: recent search queries. */
    search?: typeof import("./search");
  },
  clientStores: ScopeStoreProbe[],
) {
  const { resetConnectScope, registeredScopeResets, registerScopeReset } = implementation;
  const draftScope = {
    serverOrigin: "https://one.test",
    companyId: "company-a",
    userId: "user-a",
    conversationId: "room-a",
    threadRootId: "",
  };
  const attemptScope = {
    serverOrigin: "https://one.test",
    companyId: "company-a",
    userId: "user-a",
    formId: "task:new",
  };
  const nativeSurface = {
    armed: false,
    ringing: false,
    reset() {
      nativeSurface.armed = false;
      nativeSurface.ringing = false;
    },
    dismissRinging() {
      nativeSurface.ringing = false;
    },
  };
  const typing = new TypingIndicators();
  const roster = new PresenceRoster();
  roster.watch(["user-b"]);
  const probes: ScopeStoreProbe[] = [
    {
      name: "drafts",
      seed: () => {
        shared.drafts.writeDraft(draftScope, { body: "Quarterly zirconledger" });
        shared.drafts.writeHistoryPosition(draftScope, {});
      },
      present: () =>
        shared.drafts.readDraft(draftScope).body !== "" ||
        shared.drafts.readHistoryPosition(draftScope) != null,
    },
    {
      name: "business_attempts",
      seed: () => {
        shared.attempts.beginAttempt(attemptScope, { title: "Private plan" }, "retry-a");
      },
      present: () => shared.attempts.readAttempt(attemptScope) !== undefined,
    },
    {
      name: "export_retry_keys",
      seed: () =>
        shared.exports.rememberExportRetryKey("company-a:room-a", {
          key: "export-a",
          fingerprint: "f",
        }),
      present: () => shared.exports.recallExportRetryKey("company-a:room-a") !== null,
    },
    {
      // T021: negotiated message formats of company A's server session.
      name: "message_capabilities",
      seed: () =>
        capabilities.rememberMessageCapabilities(capabilities.capabilityKey(draftScope), {
          messageFormats: ["connect.rich.v1"],
        }),
      present: () => capabilities.recallMessageCapabilities(capabilities.capabilityKey(draftScope)) !== null,
    },
    {
      // T020: the invitee's pending room invitations (private room titles).
      name: "room_invitations",
      seed: () =>
        membership.rememberRoomInvitations("company-a", "user-a", [
          {
            id: "rinv-a",
            conversationId: "room-a",
            inviteeId: "user-a",
            invitedBy: "user-b",
            status: "pending",
            createdAt: "2026-12-16T00:00:00Z",
            expiresAt: "2026-12-23T00:00:00Z",
            roomTitle: "Board room",
          },
        ]),
      present: () => membership.rememberedRoomInvitations("company-a", "user-a").length > 0,
    },
    {
      // T027: the sender's pending schedules (unsent text).
      name: "scheduled_messages",
      seed: () =>
        scheduledStore.set(scheduledStore.key("company-a", "user-a"), [
          {
            id: "sch-a",
            conversationId: "room-a",
            clientMessageId: "sched-a",
            body: "Scheduled zirconledger",
            mentionIds: [],
            mentionAll: false,
            replyToId: "",
            sendAt: "2026-12-21T03:30:00Z",
            timeZone: "Asia/Kolkata",
            localTime: "2026-12-21T09:00",
            status: "scheduled",
            version: 1,
            createdAt: "2026-12-16T00:00:00Z",
            updatedAt: "2026-12-16T00:00:00Z",
          },
        ]),
      present: () => scheduledStore.size() > 0,
    },
    ...(shared.spaces
      ? [
          {
            name: "connect_nav",
            seed: () =>
              shared.spaces!.writeNavCache(
                shared.spaces!.navCacheKey({ companyId: "company-a", userId: "user-a" }),
                { ...shared.spaces!.EMPTY_NAV, favorites: ["room-a"] },
              ),
            present: () => shared.spaces!.navCacheSize() > 0,
          },
        ]
      : []),
    ...(shared.search
      ? [
          {
            name: "recent_searches",
            seed: () => {
              shared.search!.rememberSearch(
                shared.search!.recentSearchKey({ companyId: "company-a", userId: "user-a" }),
                "zirconledger budget",
              );
            },
            present: () => shared.search!.recentSearchCount() > 0,
          },
        ]
      : []),
    // T025: received typing and presence (with last seen) of the old scope.
    {
      name: "presence",
      seed: () => {
        typing.apply({ conversationId: "room-a", userId: "user-b", state: "start" });
        roster.apply({ users: [{ userId: "user-b", status: "offline", lastSeenAt: "2026-12-16T10:31:00Z" }] });
      },
      present: () => typing.typists("room-a").length > 0 || roster.get("user-b") !== undefined,
    },
    {
      // T024: a queued send in memory and a sealed record on the device.
      name: "offline_queue",
      seed: () => {
        const ns = { serverOrigin: draftScope.serverOrigin, companyId: "company-a", userId: "user-a" };
        offlineStore.setPolicy("device");
        void offlineStore.attach(ns);
        void offlineStore.enqueue(
          { ...ns, conversationId: "room-a" },
          { clientMessageId: "queued-a", body: "Queued zirconledger", replyToId: "" },
        );
        // What an earlier run left on the device.
        offlineDevice.map.set("scope-earlier.a", `k${offlineKeys.chain.key}:sealed`);
      },
      present: () => offlineStore.items().length > 0 || offlineReadable(),
    },
    {
      // T047: a resumable upload of company A's file, blocked mid-transfer.
      name: "media_uploads",
      seed: () => {
        const server = fakeMediaServer();
        server.block(/parts/);
        void mediaUploads
          .start(
            { serverOrigin: draftScope.serverOrigin, companyId: "company-a", userId: "user-a", conversationId: "room-a" },
            bytesSource("Board minutes.pdf", 40),
            { key: "upload-a", transport: server.transport, sha256 },
          )
          .catch(() => undefined);
      },
      present: () => mediaUploads.size() > 0,
    },
    {
      // T036: an unsent meeting form (title, invitees) and its retry key.
      name: "meeting_drafts",
      seed: () =>
        meetings.meetingRetryKey(
          meetings.meetingDraftKey({ companyId: "company-a", userId: "user-a" }),
          { ...meetings.emptyMeetingForm("UTC", "2027-03-03"), conversationId: "room-a", title: "Board zirconledger review" },
          () => "retry-a",
        ),
      present: () => meetings.meetingDraftCount() > 0,
    },
    {
      // T032.01: remembered call devices per user on this device.
      name: "call_devices",
      keepOn: ["company_switch", "denied"],
      seed: () => {
        callDevicePreferences.set(devicePreferenceScope("https://one.test", "user-a"), {
          audioinput: { deviceId: "mic-a", label: "Alice's headset" },
        });
      },
      present: () => callDevicePreferences.size() > 0,
    },
    {
      // T030: a call the OS call surface rings (ids of company A's call).
      // Logout resets the surface (end, stop ringing, disarm); a denial stops
      // the ring but keeps the surface armed (see nativeCallMirror.test.ts).
      name: "native_calls",
      seed: () => {
        nativeSurface.armed = true;
        nativeSurface.ringing = true;
        nativeCalls.setNativeCallSurface(nativeSurface);
        nativeCalls.nativeCallMirror.set({ callId: "call-a", companyId: "company-a", state: "ringing" });
      },
      present: () => nativeCalls.nativeCallMirror.size() > 0 || nativeSurface.ringing,
      keepOn: ["company_switch"],
    },
    {
      // T048: the files tab of a private room (file names).
      name: "channel_files",
      seed: () =>
        channelFilesStore.set(channelFilesStore.key(draftScope.serverOrigin, "company-a", "user-a", "room-a"), {
          files: [
            {
              id: "med-a",
              conversationId: "room-a",
              messageId: "msg-a",
              userId: "user-b",
              fileName: "zirconledger budget.pdf",
              size: 10,
              mimeType: "application/pdf",
              sha256: "0".repeat(64),
              kind: "document",
              state: "clean",
              sequence: 3,
              createdAt: "2026-12-16T00:00:00Z",
            },
          ],
        }),
      present: () => channelFilesStore.size() > 0,
    },
    {
      // T048: an open board with an unsent local edit.
      name: "boards",
      seed: () => {
        const replica = boardReplicas.get(
          boardReplicas.key(draftScope.serverOrigin, "company-a", "user-a", "room-a", "brd-a"),
          "room-a",
          "brd-a",
        );
        replica.load({
          board: { id: "brd-a", conversationId: "room-a", kind: "board", title: "Plan", revision: 0, elementCount: 0, createdBy: "user-a", updatedBy: "user-a", createdAt: "", updatedAt: "" },
          revision: 0,
          elements: [],
          permissions: { edit: true, export: true },
        });
        replica.set("s1", { text: "Unsent zirconledger" }, "sticky");
      },
      present: () => boardReplicas.size() > 0,
    },
    {
      // T045.04: caption size, contrast and announcements on this device.
      name: "caption_display",
      keepOn: ["company_switch", "denied"],
      seed: () => captionDisplay.set({ size: "extra_large" }),
      present: () => captionDisplay.get().size === "extra_large",
    },
    ...clientStores,
  ];
  const seedAll = () => {
    for (const probe of probes) probe.seed();
    for (const probe of probes) expect([probe.name, probe.present()]).toEqual([probe.name, true]);
  };
  const remaining = () => probes.filter((probe) => probe.present()).map((probe) => probe.name);

  it("registers every scoped store of this client", () => {
    const names = registeredScopeResets();
    for (const probe of probes) expect(names).toContain(probe.name);
  });

  it("clears every scoped store on logout", () => {
    seedAll();
    const cleared = resetConnectScope("logout");
    expect(remaining()).toEqual([]);
    for (const probe of probes) expect(cleared).toContain(probe.name);
  });

  // T030: the native_calls probe reports ringing; arming is checked here.
  it("disarms the OS call surface on logout only (a denial or a switch keeps it armed)", () => {
    for (const reason of ["company_switch", "denied"] as const) {
      seedAll();
      resetConnectScope(reason);
      expect([reason, nativeSurface.armed]).toEqual([reason, true]);
    }
    seedAll();
    resetConnectScope("logout");
    expect(nativeSurface.armed).toBe(false);
    expect(nativeSurface.ringing).toBe(false);
  });

  for (const reason of ["company_switch", "denied"] as const) {
    it(`clears all company data on ${reason}, keeping only declared survivors`, () => {
      seedAll();
      resetConnectScope(reason);
      expect(remaining()).toEqual(
        probes.filter((probe) => probe.keepOn?.includes(reason)).map((probe) => probe.name),
      );
      // Shared stores never survive: they hold drafts, intents and export keys.
      for (const name of ["drafts", "business_attempts", "export_retry_keys", "connect_nav", "recent_searches", "offline_queue", "room_invitations", "scheduled_messages", "media_uploads", "meeting_drafts", "channel_files", "boards"])
        expect(remaining()).not.toContain(name);
      resetConnectScope("logout");
      expect(remaining()).toEqual([]);
    });
  }

  it("leaves only the stores the caller narrows itself on an access-basis change", () => {
    seedAll();
    const cleared = resetConnectScope("denied", ["business_attempts"]);
    expect(cleared).not.toContain("business_attempts");
    expect(remaining()).toContain("business_attempts");
    expect(remaining()).not.toContain("export_retry_keys");
    expect(remaining()).not.toContain("drafts");
    expect(remaining()).not.toContain("offline_queue");
    resetConnectScope("logout");
    expect(remaining()).toEqual([]);
  });

  it("keeps clearing the other stores when one store fails", () => {
    seedAll();
    const unregister = registerScopeReset("broken_for_test", () => {
      throw new Error("broken store");
    });
    try {
      const cleared = resetConnectScope("logout");
      expect(cleared).not.toContain("broken_for_test");
      expect(remaining()).toEqual([]);
    } finally {
      unregister();
    }
    expect(registeredScopeResets()).not.toContain("broken_for_test");
  });
}
