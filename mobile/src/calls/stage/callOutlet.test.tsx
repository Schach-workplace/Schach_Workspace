// @vitest-environment happy-dom
// T041.01: the call is drawn once, in the window on top. The full page stays where it opened.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CallOutlet, CallOutletContent } from "./callOutlet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
type Page = { full?: boolean; call?: boolean; sheets?: string[] };
const show = ({ full = false, call = true, sheets = [] }: Page) =>
  act(async () =>
    root.render(
      <>
        {call ? <CallOutletContent full={full}>The call</CallOutletContent> : null}
        <div id="page">
          <CallOutlet />
        </div>
        {sheets.map((id) => (
          <div id={id} key={id}>
            <CallOutlet sheet />
          </div>
        ))}
      </>,
    ),
  );
/** Where the call is drawn. */
const places = () => [...host.children].filter((place) => place.textContent === "The call").map((place) => place.id);

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("moves the small card to the sheet on top, and back", async () => {
  await show({});
  expect(places()).toEqual(["page"]);
  await show({ sheets: ["one"] });
  expect(places()).toEqual(["one"]);
  await show({ sheets: ["one", "two"] });
  expect(places()).toEqual(["two"]);
  await show({ sheets: ["one"] });
  expect(places()).toEqual(["one"]);
  await show({});
  expect(places()).toEqual(["page"]);
});

it("keeps the full page where it opened when a sheet comes", async () => {
  await show({ full: true });
  await show({ full: true, sheets: ["one"] });
  expect(places()).toEqual(["page"]);
  // It becomes small while the sheet is open
  await show({ sheets: ["one"] });
  expect(places()).toEqual(["one"]);
  // Opened again from that sheet, it leaves only when the sheet closes
  await show({ full: true, sheets: ["one"] });
  expect(places()).toEqual(["one"]);
  await show({ full: true });
  expect(places()).toEqual(["page"]);
});

it("draws nothing after the call", async () => {
  await show({ sheets: ["one"] });
  await show({ call: false, sheets: ["one"] });
  expect(places()).toEqual([]);
});
