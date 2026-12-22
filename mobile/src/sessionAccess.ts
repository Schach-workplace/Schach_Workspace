import type { WebinarState } from "../../shared/communication/stage";

export function canSeeSessions(visibility: string | undefined, joined?: boolean) {
  return visibility !== "from_join" || joined === true;
}

export function canAskWebinar(
  state: Pick<WebinarState, "canManage" | "canRegister" | "registered">,
  registrationRequired: boolean,
) {
  return state.canManage || (state.canRegister && (!registrationRequired || state.registered));
}
