// U-KNOW-04 (M11-T31): saving, two versions, only read and deleted each have their own words, and no change is lost
// without one.
import { expect, it, vi } from "vitest";
import { BoardReplica, draftGuard, type BoardTransport } from "../../../../../shared/communication/boards";
import { fakeBoardServer } from "../../../../../shared/communication/boards.cases";
import { boardNote, boardSaving, SAVING_WORDS, showText } from "./useBoard";

vi.mock("react-native", () => ({ AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) }, Share: {} }));
vi.mock("../../../client", () => ({ client: { endpoint: "https://test" } }));
vi.mock("../logic/mediaDownload", () => ({ downloadPath: async () => {} }));

const noInternet: BoardTransport = async () => ({ status: 0, body: null });
const refused: BoardTransport = async () => ({ status: 404, body: { error: { code: "not_found" } } });
const words = (replica: BoardReplica) => SAVING_WORDS[boardSaving(replica)];

/** A board with one note "first", open for the person that the test is about. */
async function opened(options?: { edit?: boolean }) {
  const server = fakeBoardServer("board", options);
  server.apply("bob", "b0", [{ op: "set", id: "s1", kind: "sticky", baseVersion: 0, data: { text: "first", x: 1, y: 1 } }]);
  const mine = server.transport("alice") as BoardTransport;
  const replica = new BoardReplica("room-a", "brd_1");
  expect(words(replica)).toBe("Loading");
  await replica.open(mine);
  return { server, replica, mine };
}
const write = (replica: BoardReplica, text: string) =>
  replica.commitDraft("s1", { text }, draftGuard({ value: text, focus: { value: "first", version: 1 } }, showText));

it("keeps a change without internet, says so, and sends it later", async () => {
  const { server, replica, mine } = await opened();
  expect(words(replica)).toBe("Saved");
  write(replica, "mine");
  expect(words(replica)).toBe("Saving…");
  await replica.flush(noInternet);
  expect(words(replica)).toBe("Not saved, no internet");
  expect(replica.element("s1")?.data.text).toBe("mine");
  await replica.flush(mine);
  expect(words(replica)).toBe("Saved");
  expect(server.state()[0].data.text).toBe("mine");
});

it("asks which text stays when two people wrote, and never overwrites by itself", async () => {
  const { server, replica, mine } = await opened();
  server.apply("bob", "b1", [{ op: "set", id: "s1", baseVersion: 1, data: { text: "from Bob" } }]);
  write(replica, "mine");
  await replica.flush(mine);
  expect(boardNote(replica)).toMatchObject({ kind: "twoVersions", mine: "mine" });
  expect(server.state()[0].data.text).toBe("from Bob");
  replica.keepMine();
  await replica.flush(mine);
  expect(server.state()[0].data.text).toBe("mine");
  expect(boardNote(replica)).toBeNull();
});

it("shows the text again when somebody deleted the item", async () => {
  const { server, replica, mine } = await opened();
  server.apply("bob", "b1", [{ op: "delete", id: "s1", baseVersion: 1 }]);
  write(replica, "mine");
  await replica.flush(mine);
  expect(boardNote(replica)).toMatchObject({ kind: "deletedItem", mine: "mine" });
});

it("has different words for every case", async () => {
  const reader = await opened({ edit: false });
  const readOnly = boardNote(reader.replica);
  expect(readOnly).toMatchObject({ kind: "readOnly" });
  expect(readOnly?.text).toContain("Only read");

  const { replica } = await opened();
  await replica.poll(refused);
  expect(words(replica)).toBe("Not available");
  expect(boardNote(replica)).toEqual({ kind: "gone", text: "This is not available any more." });

  const { replica: other } = await opened();
  expect(boardNote(other, "This item was deleted.")).toEqual({ kind: "refused", text: "This item was deleted." });
  expect(new Set(Object.values(SAVING_WORDS)).size).toBe(Object.keys(SAVING_WORDS).length);
});
