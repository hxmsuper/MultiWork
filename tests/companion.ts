import { gateway } from "../apps/server/lan.ts";
import { createApp } from "../apps/server/app.ts";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { join } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";
const dir = mkdtempSync(join(tmpdir(), "mw-native-"));
const key = "t".repeat(48);
const app = createApp({ key, read: async () => [] });
const origin = await app.listen({ host: "127.0.0.1", port: 0 });
const gatewayTest = await gateway(app, "127.0.0.1", dir, 0);
try {
  const login = await fetch(origin + "/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const invite = await (
    await fetch(origin + "/api/v1/pairing", {
      method: "POST",
      headers: { cookie, origin },
    })
  ).json();
  mkdirSync(join(dir, "sessions"));
  writeFileSync(
    join(dir, "sessions", "rollout-example.jsonl"),
    "private content",
  );
  const proc = spawn("./artifacts/osx-arm64/MultiWork", ["--once"], {
    env: {
      ...process.env,
      HOME: dir,
      XDG_DATA_HOME: dir,
      MULTIWORK_DEVICE_HOME:dir,
      CODEX_HOME: dir,
      DOTNET_BUNDLE_EXTRACT_BASE_DIR: dir,
    },
  });
  const closed = once(proc, "close");
  proc.stdout.pipe(process.stdout);
  proc.stderr.pipe(process.stderr);
  proc.stdin.end(
    gatewayTest.origin +
      "#" +
      invite.code.split("#")[1] +
      "#" +
      gatewayTest.fingerprint +
      "\nDemo\ny\n",
  );
  assert.equal((await closed)[0], 0);
  const snap = await (
    await fetch(origin + "/api/v1/snapshot", { headers: { cookie } })
  ).json();
  assert.equal(snap.peers[0].name, "Demo");
  assert.equal(snap.peers[0].recent.length, 1);
  assert.ok(snap.peers[0].seen > 0);
  assert.doesNotMatch(JSON.stringify(snap), /rollout-example|private content/);
  console.log("PASS native Mac companion pairing and heartbeat");
} finally {
  await gatewayTest.close();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
