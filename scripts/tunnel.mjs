import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
} from "node:fs";
import { join, resolve } from "node:path";

const version = "2026.12.2";
function asset(name, url, digest) {
  const path = resolve("artifacts/deps/cloudflared-" + version + "-" + name);
  const candidate = existsSync(path) ? path : path + ".download";
  if (candidate !== path)
    execFileSync("curl", [
      "-fsSL",
      "--retry",
      "4",
      "--connect-timeout",
      "20",
      "--max-time",
      "900",
      "https://" + url,
      "-o",
      candidate,
    ]);
  if (
    createHash("sha256").update(readFileSync(candidate)).digest("hex") !==
    digest
  )
    throw Error("cloudflared integrity check failed: " + name);
  if (candidate !== path) renameSync(candidate, path);
  return path;
}

export function bundleTunnel(root, mac) {
  const name = mac ? "darwin-arm64.tgz" : "windows-amd64.exe";
  const archive = asset(
    name,
    "github.com/cloudflare/cloudflared/releases/download/" +
      version +
      "/cloudflared-" +
      name,
    mac
      ? "9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3"
      : "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264",
  );
  const license = asset(
    "LICENSE",
    "raw.githubusercontent.com/cloudflare/cloudflared/" + version + "/LICENSE",
    "58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd",
  );
  const binary = join(root, mac ? "cloudflared" : "cloudflared.exe");
  if (mac) {
    execFileSync("tar", ["-xf", archive, "-C", root, "cloudflared"]);
    chmodSync(binary, 0o755);
  } else copyFileSync(archive, binary);
  const reported = execFileSync(binary, ["--version"], {
    encoding: "utf8",
    timeout: 12000,
    windowsHide: true,
  });
  if (!reported.includes("cloudflared version " + version))
    throw Error("Unexpected cloudflared version");
  return (
    "cloudflared " +
    version +
    " · Cloudflare, Inc. · https://github.com/cloudflare/cloudflared/tree/" +
    version +
    "\n" +
    readFileSync(license, "utf8")
  );
}
