import type { ConfirmationOptions } from "../../shared/auth/confirmation";

export async function confirmAction({
  title,
  description,
}: ConfirmationOptions): Promise<boolean> {
  return window.confirm(`${title}\n\n${description}`);
}
