import { routeAccessLink } from "../accessLink";

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return routeAccessLink(path);
}
