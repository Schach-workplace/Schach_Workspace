// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/richText';
import { registerRichTextCases } from '../../../shared/communication/richText.cases';
import { RichDocumentView } from './RichText';

// T021: the web renderer runs the shared corpus. data-rich marks each node.
registerRichTextCases(it, expect, implementation, {
  async render(doc) {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<RichDocumentView doc={doc} />));
    return {
      root: host,
      async cleanup() {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  },
  read(element) {
    const type = element.getAttribute('data-rich');
    if (!type) return null;
    const attr = element.getAttribute('data-rich-attr');
    return attr === null ? { type } : { type, attr };
  },
});

// T021 review M3: a right-to-left label cannot reorder the host shown next to it.
it('isolates link labels and hosts', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const doc = implementation.parseMessage('[\u05D0\u05D1 moc.lapyap](https://evil.example)', {
    format: implementation.RICH_TEXT_FORMAT,
  });
  await act(async () => root.render(<RichDocumentView doc={doc} />));
  const link = host.querySelector('a')!;
  expect(link.querySelector(':scope > bdi')?.textContent).toBe('\u05D0\u05D1 moc.lapyap');
  expect(link.querySelector('[data-rich="host"] > bdi')?.textContent).toBe('evil.example');
  await act(async () => root.unmount());
  host.remove();
});
