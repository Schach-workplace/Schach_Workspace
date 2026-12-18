// T056: the client identification header, run by web and mobile.
import type * as Implementation from "./clientInfo";

export function registerClientInfoCases(it: any, expect: any, implementation: typeof Implementation) {
  const { clientInfo, clientHeaders, CONNECT_CLIENT_CAPABILITY, CLIENT_HEADER } = implementation;
  // The server accepts exactly this shape (releaseClientPattern in Go).
  const accepted = /^(web|ios|android)\/\d{1,4}(\.\d{1,4}){0,3} cap=\d{1,3}$/;

  it("names only the platform, the app version and a capability number", () => {
    expect(clientInfo("web", "1.1.0")).toBe(`web/1.1.0 cap=${CONNECT_CLIENT_CAPABILITY}`);
    for (const version of ["1.1.0", "2.0.0-beta.1+build.77", "", "dev", "12345.1", "1.2.3.4.5"])
      for (const platform of ["web", "ios", "android"] as const)
        expect([version, accepted.test(clientInfo(platform, version))]).toEqual([version, true]);
  });

  it("is not sent on a cross-origin browser request, which would need a new preflight", () => {
    expect(clientHeaders("web/1.1.0 cap=1", true)).toEqual({ [CLIENT_HEADER]: "web/1.1.0 cap=1" });
    expect(clientHeaders("web/1.1.0 cap=1", false)).toEqual({});
  });
}
