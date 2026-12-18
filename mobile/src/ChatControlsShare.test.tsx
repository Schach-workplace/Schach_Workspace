// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Share } from "react-native";
import ChatControls from "./ChatControls";
import { RICH_TEXT_FORMAT } from "../../shared/communication/richText";

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("div", {}, children),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, accessibilityLabel, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
  PersonAvatar: () => null,
}));
vi.mock("./MessageInteractions", () => ({ default: () => null }));
vi.mock("./confirmAction", () => ({ confirmAction: async () => true }));
vi.mock("./client", () => ({ client: { endpoint: "https://chat.example", request: vi.fn() } }));
const setError = vi.fn();
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "cmp_1",
    session: { user: { id: "usr_me" } },
    work: { me: { role: "member" }, people: [] },
    setError,
  }),
}));

// T021 review M2: sharing a message shares its plain text, never the markup.
it("shares the message text without markers and the link with IDs only", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const share = vi.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const message = {
    id: "msg_1",
    conversationId: "cnv_1",
    senderId: "usr_other",
    body: "**Ship** _it_: [the plan](https://docs.example.com/p)",
    format: RICH_TEXT_FORMAT,
    revision: 1,
    removed: false,
  } as any;
  await act(async () =>
    root.render(
      <ChatControls
        conversation={{ id: "cnv_1", kind: "channel", participants: [] } as any}
        members={[{ userId: "usr_me", role: "member", epoch: 1 }]}
        message={message}
        format={RICH_TEXT_FORMAT}
        onRefresh={async () => {}}
        onClose={() => {}}
      />,
    ),
  );
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Share message text"]')!.click());
  expect(share).toHaveBeenLastCalledWith({ message: "Ship it: the plan (https://docs.example.com/p)" });
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Share message link"]')!.click());
  expect(share).toHaveBeenLastCalledWith({
    message: "https://chat.example/#connect?company=cmp_1&conversation=cnv_1&message=msg_1",
  });
  expect(setError).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  host.remove();
});
