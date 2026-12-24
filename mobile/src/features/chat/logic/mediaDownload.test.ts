// M7-T02.3: a file is opened with the signed-in access and never stays on the phone.
import { beforeEach, expect, it, vi } from "vitest";
import { downloadMedia, downloadPath } from "./mediaDownload";

const env = vi.hoisted(() => ({
  client: { generation: 1, endpoint: "https://s.example", token: "secret" },
  download: vi.fn(),
  share: vi.fn(async (_uri: string) => {}),
  available: vi.fn(async () => true),
  files: new Set<string>(),
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: env.available, shareAsync: env.share }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache:" },
  File: class {
    static downloadFileAsync = env.download;
    uri: string;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    get exists() {
      return env.files.has(this.uri);
    }
    delete() {
      env.files.delete(this.uri);
    }
  },
}));

beforeEach(() => {
  env.client.generation = 1;
  env.files.clear();
  env.share.mockClear();
  env.available.mockReset().mockResolvedValue(true);
  env.download.mockReset().mockImplementation(async (_url: string, target: { uri: string }) => {
    env.files.add(target.uri);
    return target;
  });
});

it("reads the file of a message with the signed-in access, shares it and leaves no copy behind", async () => {
  await downloadMedia("c", "room", "m1");
  expect(env.download).toHaveBeenCalledWith(
    "https://s.example/api/companies/c/conversations/room/media/m1/download",
    expect.objectContaining({ uri: "cache:/m1" }),
    { headers: { Authorization: "Bearer secret" }, idempotent: true },
  );
  expect(env.share).toHaveBeenCalledWith("cache:/m1");
  expect(env.files.size).toBe(0);
});

it("never opens a file that arrives after the person left the company", async () => {
  env.download.mockImplementation(async (_url: string, target: { uri: string }) => {
    env.files.add(target.uri);
    env.client.generation = 2;
    return target;
  });
  await expect(downloadPath("/companies/c/x", "plan.pdf")).rejects.toThrow("Company access changed.");
  expect(env.share).not.toHaveBeenCalled();
  expect(env.files.size).toBe(0);
});

it("says so when the phone cannot open files, and passes on a failed download", async () => {
  env.available.mockResolvedValue(false);
  await expect(downloadPath("/companies/c/x", "plan.pdf")).rejects.toThrow("This device cannot open the file.");
  expect(env.files.size).toBe(0);
  env.download.mockRejectedValue(new Error("Network request failed"));
  await expect(downloadPath("/companies/c/x", "plan.pdf")).rejects.toThrow("Network request failed");
  expect(env.share).not.toHaveBeenCalled();
});
