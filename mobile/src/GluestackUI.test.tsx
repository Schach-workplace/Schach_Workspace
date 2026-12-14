// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Checkbox, TextInput } from "./GluestackUI";
import { Action } from "./ConnectUI";

vi.unmock("./GluestackUI");
vi.mock("react-native", async () => ({
  ...await vi.importActual<Record<string, unknown>>("react-native-web"),
}));
vi.mock("react-native-safe-area-context", () => ({}));

it("preserves named read-only fields and blocks busy actions while checkboxes remain controlled", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const submit = vi.fn();
  const check = vi.fn();
  try {
    await act(async () => root.render(
      <>
        <TextInput accessibilityLabel="Name" value="Fictional QA" />
        <TextInput accessibilityLabel="Review notes" value="Submitted" multiline editable={false} />
        <Action title="Save changes" busy onPress={submit} />
        <Checkbox value="verify" aria-label="Verify delivery" isChecked={false} onChange={check} />
      </>,
    ));

    expect(container.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.value).toBe("Fictional QA");
    const notes = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Review notes"]');
    expect(notes?.value).toBe("Submitted");
    expect(notes?.readOnly).toBe(true);

    const action = container.querySelector<HTMLElement>('[aria-label="Save changes"]');
    expect(action?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => action?.click());
    expect(submit).not.toHaveBeenCalled();

    const checkbox = container.querySelector<HTMLElement>('[role="checkbox"]');
    expect(checkbox?.getAttribute("aria-checked")).toBe("false");
    await act(async () => checkbox?.click());
    expect(check).toHaveBeenCalledExactlyOnceWith(true);
    expect(checkbox?.getAttribute("aria-checked")).toBe("false");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
