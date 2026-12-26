// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { callFailedMessage } from "../features/calls/start/callErrors";
import { noMessages } from "../features/shell/messages";
import { addMessage, takeBackMessages, type MessageQueue } from "./Message";

vi.mock("react-native", async () => await vi.importActual("react-native-web"));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({}) }));
vi.mock("./icons", () => ({ icons: {} }));
vi.mock("./useMotion", () => ({ useReduceMotion: () => false }));

const empty: MessageQueue = { state: noMessages("app"), waiting: [] };
const failedCall = callFailedMessage("Could not call Aditi", new Error("x"), vi.fn());
const other = { kind: "failed", title: "Task not saved" } as const;

it("takes the card about a call back when the call works after all", () => {
  const queue = takeBackMessages(addMessage(empty, "app", failedCall), "call");
  expect(queue.state.now).toBeNull();
  expect(queue.waiting).toEqual([]);
});

it("keeps every other failure, also one that waits behind the call", () => {
  const behind = takeBackMessages(addMessage(addMessage(empty, "app", other), "app", failedCall), "call");
  expect(behind.state.now?.title).toBe("Task not saved");
  const before = takeBackMessages(addMessage(addMessage(empty, "app", failedCall), "app", other), "call");
  expect(before.state.now?.title).toBe("Task not saved");
  expect(before.waiting).toEqual([]);
});
