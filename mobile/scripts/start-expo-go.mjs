import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";

// Local Metro only: no EAS build, Apple login or paid account is needed.
const mobile = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(
  new URL("../node_modules/expo/bin/cli", import.meta.url),
);
// Use the current LAN address for the default local Compose API. Exclude
// virtualization adapters so the phone receives a reachable address.
const lan = Object.entries(networkInterfaces())
  .filter(
    ([name]) => !/docker|wsl|vmware|virtual|vethernet|vpn|loopback/i.test(name),
  )
  .flatMap(([, addresses]) => addresses ?? [])
  .find(
    ({ family, internal, address }) =>
      family === "IPv4" && !internal && !address.startsWith("169.254."),
  );

let origin;
try {
  const server = new URL(
    process.env.EXPO_PUBLIC_SERVER_URL?.trim() ||
      `http://${lan?.address ?? "127.0.0.1"}:8080`,
  );
  if (
    !["http:", "https:"].includes(server.protocol) ||
    server.username ||
    server.password ||
    server.search ||
    server.hash ||
    server.pathname !== "/"
  ) {
    throw new Error(
      "Set EXPO_PUBLIC_SERVER_URL to a server origin with no credentials or path.",
    );
  }
  origin = server.origin;
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
console.log(`Workspace API: ${origin}`);

const child = spawn(
  process.execPath,
  // Expo defaults to LAN; leave host overrides mutually exclusive (for example
  // --offline and --localhost cannot be combined with an explicit --lan).
  [cli, "start", "--go", ...process.argv.slice(2)],
  {
    cwd: mobile,
    stdio: "inherit",
    env: {
      ...process.env,
      EXPO_PUBLIC_SERVER_URL: origin,
      EXPO_PUBLIC_EXPO_GO_SERVER_PIN: "1",
    },
  },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
});
