import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/clientInfo";
import { registerClientInfoCases } from "../../shared/communication/clientInfo.cases";
import { APP_VERSION } from "./clientInfo";

registerClientInfoCases(it, expect, implementation);

it("reports the version the app is built with", () => {
  const config = readFileSync(new URL("../app.config.ts", import.meta.url), "utf8");
  expect(/^ {2}version: "([^"]+)"/m.exec(config)?.[1]).toBe(APP_VERSION);
});
