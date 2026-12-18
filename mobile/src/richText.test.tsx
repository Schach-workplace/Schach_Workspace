// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/richText";
import { registerRichTextCases } from "../../shared/communication/richText.cases";
import { RichDocumentView } from "./RichText";

// T021: the native renderer runs the shared corpus under react-native-web.
// testID "rich-<type>|<attr>" becomes data-testid and marks each node.
registerRichTextCases(it, expect, implementation, {
  async render(doc) {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<RichDocumentView doc={doc} server="https://chat.example" />));
    return {
      root: host,
      async cleanup() {
        await act(async () => root.unmount());
        host.remove();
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

// T021 review M3: a right-to-left label cannot reorder the host shown next to it.
it("isolates link labels and hosts with first-strong isolates", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const doc = implementation.parseMessage("[\u05D0\u05D1 moc.lapyap](https://evil.example)", {
    format: implementation.RICH_TEXT_FORMAT,
  });
  await act(async () => root.render(<RichDocumentView doc={doc} />));
  const link = host.querySelector('[data-testid^="rich-link|"]')!;
  expect(link.textContent).toBe("\u2068\u05D0\u05D1 moc.lapyap\u2069 (\u2068evil.example\u2069)");
  await act(async () => root.unmount());
  host.remove();
});
