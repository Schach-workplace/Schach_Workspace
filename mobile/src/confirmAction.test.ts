import { expect, it, vi } from "vitest";
import { confirmAction } from "./confirmAction";
import { signOutConfirmation } from "../../shared/auth/confirmation";

const alert = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({ Alert: { alert } }));

it("cancels on dismissal and only confirms from the destructive button", async () => {
  let confirmation = confirmAction(signOutConfirmation);
  const [, , buttons, options] = alert.mock.lastCall!;
  expect(buttons.map((button: { text: string }) => button.text)).toEqual([
    "Cancel",
    "Sign out",
  ]);
  expect(await confirmAction(signOutConfirmation)).toBe(false);
  options.onDismiss();
  expect(await confirmation).toBe(false);

  confirmation = confirmAction(signOutConfirmation);
  const [, , secondButtons] = alert.mock.lastCall!;
  secondButtons[0].onPress();
  expect(await confirmation).toBe(false);

  confirmation = confirmAction(signOutConfirmation);
  const [, , finalButtons, finalOptions] = alert.mock.lastCall!;
  expect(finalButtons[1].style).toBe("destructive");
  finalButtons[1].onPress();
  finalOptions.onDismiss();
  expect(await confirmation).toBe(true);
});
