import type { FastifyInstance } from "fastify";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";

const win = process.platform === "win32";
function executable() {
  const wrapper = process.env.MW_COMPANION_EXE;
  if (!wrapper) return;
  const file = join(dirname(wrapper), win ? "cloudflared.exe" : "cloudflared");
  if (existsSync(file)) return file;
}
export const internetAvailable = () => !!executable();
export type Connector = (
  port: number,
  signal: AbortSignal,
  onLost: () => void,
  edge?: FastifyInstance,
) => Promise<string>;

// One short-lived connector, no named tunnels, saved logins, or user-supplied upstreams.
export const connect: Connector = async (port, signal, onLost) => {
  const bin = executable();
  if (
    !bin ||
    signal.aborted ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65535
  )
    throw Error("Unavailable");
  const dir = mkdtempSync(join(tmpdir(), "mw-view-"));
  const config = join(dir, "config.yml");
  writeFileSync(config, "{}\n", { mode: 0o600 });
  const child = spawn(
    bin,
    [
      "tunnel",
      "--config",
      config,
      "--no-autoupdate",
      "--protocol",
      "http2",
      "--url",
      "http://127.0.0.1:" + port,
    ],
    {
      cwd: dir,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        HOME: dir,
        USERPROFILE: dir,
        TEMP: dir,
        TMP: dir,
        TMPDIR: dir,
        ...(win
          ? {
              SystemRoot: process.env.SystemRoot,
              WINDIR: process.env.WINDIR,
              LOCALAPPDATA: dir,
              APPDATA: dir,
            }
          : {}),
      },
    },
  );
  return new Promise<string>((resolve, reject) => {
    let url = "",
      connected = false,
      ready = false;
    const kill = () => {
      if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    };
    const failure = () =>
      Error(
        url
          ? "No Cloudflare edge connection"
          : "No Cloudflare temporary address",
      );
    function cancel() {
      kill();
      reject(signal.aborted ? Error("Tunnel closed") : failure());
    }
    const timer = setTimeout(cancel, 40000);
    signal.addEventListener("abort", cancel, { once: true });
    process.once("exit", kill);
    child.once("error", cancel);
    child.once("close", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      process.removeListener("exit", kill);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
      if (!ready) reject(failure());
      else if (!signal.aborted) onLost();
    });
    for (const input of [child.stdout, child.stderr]) {
      const lines = createInterface({ input });
      lines.on("line", (line) => {
        if (ready || signal.aborted) return;
        const match = line.match(
          /https:\/\/[a-z0-9-]{1,63}\.trycloudflare\.com(?=\s|$)/,
        );
        if (match) url = match[0];
        if (line.includes("Registered tunnel connection")) connected = true;
        if (url && connected) {
          clearTimeout(timer);
          ready = true;
          resolve(url);
        }
      });
    }
  });
};
