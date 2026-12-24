// U-CHAT-14: files are checked before the upload.
import { beforeEach, expect, it, vi } from "vitest";
import {
  EMPTY, MAX_FILES, NO_EXCEL, TOO_BIG, TOO_MANY, WRONG_KIND, checkFiles, keepCopy, pickFiles, pickPhotos, refusalOf,
  sendRefusal, type Picked,
} from "./chooseFiles";

const env = vi.hoisted(() => ({ library: vi.fn(), documents: vi.fn(), size: 10, copied: 0, deleted: 0 }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "id" }));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: env.library }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.documents }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    exists = true;
    size = env.size;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    async copy() {
      env.copied++;
    }
    delete() {
      env.deleted++;
    }
  },
}));

const MIB = 1024 * 1024;
const photo = (n: number): Picked => ({ uri: `file:///${n}.jpg`, name: `${n}.jpg`, size: 10 });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(env, { size: 10, copied: 0, deleted: 0 });
});

it("takes 25 MiB and refuses one byte more", () => {
  expect(refusalOf({ name: "plan.pdf", size: 25 * MIB })).toBeNull();
  expect(refusalOf({ name: "plan.pdf", size: 25 * MIB + 1 })).toEqual(TOO_BIG);
  expect(TOO_BIG.title).toBe("Choose a file up to 25 MB");
  expect(refusalOf({ name: "plan.pdf", size: 0 })).toEqual(EMPTY);
  // The phone does not tell the size: the copy is checked
  expect(refusalOf({ name: "plan.pdf" })).toBeNull();
});

it("says which kinds work", () => {
  for (const ending of ["pdf", "PNG", "jpg", "jpeg", "webp", "txt", "csv", "webm", "mp4", "m4a", "wav", "ogg", "mp3"])
    expect(refusalOf({ name: `a.${ending}`, size: 1 }), ending).toBeNull();
  for (const name of ["Rates.xlsx", "rates.xls"]) expect(refusalOf({ name, size: 1 })).toEqual(NO_EXCEL);
  for (const name of ["letter.docx", "tools.zip", "run.exe", "noending"])
    expect(refusalOf({ name, size: 1 })).toEqual(WRONG_KIND);
  expect(refusalOf({ name: "Scan", mime: "application/pdf", size: 1 })).toBeNull();
});

it("takes ten files together and no more", () => {
  const many = Array.from({ length: MAX_FILES + 1 }, (_, n) => photo(n));
  expect(checkFiles(many.slice(1), MAX_FILES)).toEqual({ good: many.slice(1), refusal: null });
  const result = checkFiles(many, MAX_FILES);
  expect(result.good).toHaveLength(MAX_FILES);
  expect(result.refusal).toEqual(TOO_MANY);
  // Two are chosen already
  expect(checkFiles(many, MAX_FILES - 2).good).toHaveLength(MAX_FILES - 2);
});

it("keeps the good files when one is refused", () => {
  const bad = { uri: "x", name: "rates.xlsx", size: 1 };
  expect(checkFiles([photo(1), bad, photo(2)], MAX_FILES)).toEqual({ good: [photo(1), photo(2)], refusal: NO_EXCEL });
});

it("asks the phone for several photos and files, and gives nothing when the person goes back", async () => {
  env.library.mockResolvedValue({ canceled: true, assets: null });
  env.documents.mockResolvedValue({ canceled: true, assets: null });
  expect(await pickPhotos(4)).toEqual([]);
  expect(await pickFiles()).toEqual([]);
  expect(env.library).toHaveBeenCalledWith(expect.objectContaining({ allowsMultipleSelection: true, selectionLimit: 4 }));
  expect(env.documents).toHaveBeenCalledWith(expect.objectContaining({ multiple: true }));

  env.library.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///x.png", fileName: null, type: "image" }] });
  expect(await pickPhotos(4)).toEqual([{ uri: "file:///x.png", name: "Photo.png", mime: undefined, size: undefined }]);
});

it("copies the file, and deletes the copy when it is too big after all", async () => {
  expect(await keepCopy({ uri: "content://1", name: "plan.pdf" })).toEqual({
    id: "id", uri: "cache/schach-capture-id.pdf", name: "plan.pdf", mime: "application/pdf", size: 10, kind: "file",
  });
  env.size = 25 * MIB + 1;
  expect(await keepCopy({ uri: "content://2", name: "plan.pdf" })).toEqual(TOO_BIG);
  expect(env.copied).toBe(2);
  expect(env.deleted).toBe(1);
});

it("has a sentence for each reason of the server", () => {
  for (const code of [
    "media_upload_incomplete", "media_upload_missing", "media_unavailable", "media_changed", "media_store_unavailable",
    "media_unconfigured", "scanner_unconfigured", "media_scanner_unavailable", "media_size", "media_parts_missing",
    "media_part_checksum",
  ])
    expect(sendRefusal({ code, status: 409, message: "technical words" }).detail ?? "", code).not.toContain("technical");
  expect(sendRefusal({ status: 0, message: "Network request failed" })).toEqual({
    title: "Not sent", detail: "Check your connection.",
  });
  expect(
    sendRefusal({ code: "validation", status: 400, message: "Media scanning rejected the file." }).title,
  ).toBe("This file was refused");
});
