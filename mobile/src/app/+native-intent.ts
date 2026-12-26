import { routeAccessLink } from "../accessLink";
import { linkHandled } from "../lateLink";

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  linkHandled(path);
  return routeAccessLink(path);
}
