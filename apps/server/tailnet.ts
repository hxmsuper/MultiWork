import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync } from "node:fs";
import { isIPv4 } from "node:net";
import { promisify } from "node:util";

// Only known local installations. No executable, DNS name or IP comes from the browser.
const executable = (
  process.platform === "win32"
    ? ["C:\\Program Files\\Tailscale\\tailscale.exe"]
    : [
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        "/opt/homebrew/bin/tailscale",
        "/usr/local/bin/tailscale",
      ]
).find((path) => existsSync(path));
export const installed = !!executable;
async function cli(args: string[]) {
  if (!executable) throw Error("Missing Tailscale");
  const { stdout } = await promisify(execFile)(executable, args, {
    windowsHide: true,
    timeout: 60000,
    encoding: "utf8",
    maxBuffer: 4194304,
  });
  return stdout;
}
export async function tailnet(run = cli) {
  const { Self, BackendState } = JSON.parse(await run(["status", "--json"]));
  const dns = Self?.DNSName?.toLowerCase().replace(/\.$/, "");
  const host = Self?.TailscaleIPs?.find(
    (v: string) =>
      isIPv4(v) && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(v),
  );
  if (
    BackendState !== "Running" ||
    !host ||
    !dns ||
    !/^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net$/.test(dns)
  )
    throw Error("Check MagicDNS");
  const pem = await run(["cert", "--cert-file", "-", "--key-file", "-", dns]);
  const cert = pem
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)
    ?.join("\n");
  const key = pem.match(
    /-----BEGIN ((?:RSA |EC )?PRIVATE KEY)-----[\s\S]+?-----END \1-----/,
  )?.[0];
  if (!key || !cert) throw Error("No certificate");
  const leaf = new X509Certificate(cert);
  if (
    leaf.checkHost(dns, { subject: "never", wildcards: false }) !== dns ||
    Date.parse(leaf.validFrom) > Date.now() ||
    Date.parse(leaf.validTo) <= Date.now()
  )
    throw Error("Certificate mismatch");
  return {
    dns,
    host,
    key,
    cert,
    fingerprint: leaf.fingerprint256.replaceAll(":", ""),
  };
}
