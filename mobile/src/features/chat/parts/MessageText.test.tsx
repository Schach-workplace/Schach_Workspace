// @vitest-environment happy-dom
// C-CHAT-04: all formats, links and the quote of an answer.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Linking } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as implementation from "../../../../../shared/communication/richText";
import { registerRichTextCases } from "../../../../../shared/communication/richText.cases";
import { Bubble } from "./Bubble";
import { MessageText, RichDocumentView, linkActions } from "./MessageText";

vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});

const RICH = implementation.RICH_TEXT_FORMAT;
const SERVER = "https://chat.example";
const MESSAGE = `${SERVER}/#connect?conversation=c1&message=m1`;

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const part = (type: string) => host.querySelector<HTMLElement>(`[data-testid="rich-${type}"], [data-testid^="rich-${type}|"]`);

// The same cases as the web app and the old page: equal structure, and nothing in a text is ever run
describe("the shared cases", () => {
  registerRichTextCases(it, expect, implementation, {
    async render(doc) {
      const place = document.createElement("div");
      document.body.append(place);
      const inner = createRoot(place);
      await act(async () => inner.render(<RichDocumentView doc={doc} server={SERVER} />));
      return {
        root: place,
        async cleanup() {
          await act(async () => inner.unmount());
          place.remove();
        },
      };
    },
    read(element) {
      const id = element.getAttribute("data-testid") ?? "";
      if (!id.startsWith("rich-")) return null;
      const bar = id.indexOf("|");
      return bar < 0 ? { type: id.slice(5) } : { type: id.slice(5, bar), attr: id.slice(bar + 1) };
    },
  });
});

describe("MessageText", () => {
  it("draws all nine formats and a mention", async () => {
    const body = [
      "**bold** _italic_ ~~strike~~ `code` [plan](https://files.example/a) @Dev Kulkarni",
      "- one",
      "1. first",
      "> said before",
      "```",
      "block",
      "```",
    ].join("\n");
    await show(<MessageText body={body} format={RICH} mentions={[{ userId: "dev", name: "Dev Kulkarni" }]} />);
    const words = Object.fromEntries(
      ["bold", "italic", "strike", "code", "list", "olist", "quote", "code_block", "mention"].map((type) => [type, part(type)?.textContent]),
    );
    expect(words).toEqual({
      bold: "bold",
      italic: "italic",
      strike: "strike",
      code: "code",
      list: "\u2022one",
      olist: "1.first",
      quote: "said before",
      code_block: "block",
      mention: "@Dev Kulkarni",
    });
    // The real address stands beside the words, and neither can turn the direction of the other
    expect(part("link")?.textContent).toBe("\u2068plan\u2069 (\u2068files.example\u2069)");
  });

  it("leaves the signs of a plain message as they are", async () => {
    await show(<MessageText body="2 ** 3 and **this**" />);
    expect(host.textContent).toBe("2 ** 3 and **this**");
  });

  it.each([["🏗️🎉", true], ["👏🏽", true], ["👍👍👍👍", false], ["Great work 🙏", false]])("shows %s big: %s", async (body, big) => {
    await show(<MessageText body={body} />);
    expect(host.querySelector("[data-testid=big-emoji]") !== null).toBe(big);
    expect(host.textContent).toBe(body);
  });

  it("opens a link outside and a message of this server inside the app", async () => {
    const openURL = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const onMessageLink = vi.fn();
    await show(<MessageText body="https://files.example/a" server={SERVER} onMessageLink={onMessageLink} />);
    await act(async () => part("link")?.click());
    expect(openURL).toHaveBeenCalledWith("https://files.example/a");
    await show(<MessageText body={MESSAGE} server={SERVER} onMessageLink={onMessageLink} />);
    await act(async () => part("link")?.click());
    expect(onMessageLink).toHaveBeenCalledWith({ conversationId: "c1", messageId: "m1" });
    expect(openURL).toHaveBeenCalledTimes(1);
  });

  it("tells when the phone cannot open a link", async () => {
    vi.spyOn(Linking, "openURL").mockRejectedValue(new Error("no app"));
    const onLinkFailed = vi.fn();
    await show(<MessageText body="https://files.example/a" onLinkFailed={onLinkFailed} />);
    await act(async () => part("link")?.click());
    expect(onLinkFailed).toHaveBeenCalledTimes(1);
  });
});

describe("linkActions", () => {
  it("offers every link once to the screen reader, also inside a list and in bold", async () => {
    const openURL = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const body = "**https://files.example/a**\n- https://files.example/a\n- mailto:site@example.com\n```\nhttps://code.example\n```";
    const actions = linkActions(body, RICH, {});
    expect(actions.map((action) => action.label)).toEqual(["Open the link to files.example", "Write to site@example.com"]);
    actions[1].onPress();
    expect(openURL).toHaveBeenCalledWith("mailto:site@example.com");
  });
});

describe("the quote of an answer", () => {
  it("jumps to the first message and does not open the options", async () => {
    const onPress = vi.fn();
    const onOptions = vi.fn();
    await show(
      <Bubble
        name="Aditi Rao"
        words="Yes"
        time="4:10 pm"
        quote={{ name: "Dev Kulkarni", words: "Is the slab ready?", onPress }}
        onOptions={onOptions}
      >
        <MessageText body="Yes" />
      </Bubble>,
    );
    expect(host.querySelector('[aria-label="Aditi Rao: Answer to Dev Kulkarni. Yes, 4:10 pm"]')).not.toBeNull();
    const quote = host.querySelector<HTMLElement>('[data-testid="reply-quote"]');
    expect(quote?.textContent).toBe("Dev KulkarniIs the slab ready?");
    // The bubble is the button. A second one inside it is wrong for a screen reader
    expect(host.querySelector("button button")).toBeNull();
    expect(quote?.getAttribute("aria-label")).toBeNull();
    await act(async () => quote?.click());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onOptions).not.toHaveBeenCalled();
  });
});
