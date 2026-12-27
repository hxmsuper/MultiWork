import { companionPath } from "./companion-path.ts";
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
  const launch = (args: string[]) =>
    spawn(companionPath, args, {
      env: {
        ...process.env,
        HOME: dir,
        HAPI_HOME: join(dir, "isolated-hapi"),
        MULTIWORK_BROWSER_TEST: "1",
        XDG_DATA_HOME: dir,
        MULTIWORK_DEVICE_HOME: dir,
        CODEX_HOME: dir,
        DOTNET_BUNDLE_EXTRACT_BASE_DIR: dir,
      },
    });
  const proc = launch(["--once"]);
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
  console.log("PASS native companion pairing and heartbeat");
  const thread = "5a1f9fea-1c82-45ee-a5d3-0b1db18a2e37";
  const log = join(dir, "sessions", "rollout-test-" + thread + ".jsonl");
  const line = (message: string) =>
    JSON.stringify({
      type: "event_msg",
      payload: { type: "agent_message", message },
    }) + "\n";
  writeFileSync(
    log,
    line("first") +
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "item_completed",
          thread_id: thread,
          item: {
            type: "UserMessage",
            content: [{ type: "text", text: "private prompt" }],
          },
        },
      }) +
      "\n" +
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "item_completed",
          thread_id: "00000000-0000-4000-8000-000000000001",
          item: {
            type: "AgentMessage",
            content: [{ type: "Text", text: "other thread" }],
          },
        },
      }) +
      "\n" +
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "output_text", text: "private content" }],
        },
      }) +
      "\n",
  );
  const returning = launch([]);
  const done = once(returning, "close");
  let output = "";
  returning.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  returning.stdin.end("n\ny\n1\na\ny\n123456789\ny\n");
  try {
    const timeout = Date.now() + 15000;
    while (true) {
      const data = await (
        await fetch(origin + "/api/v1/snapshot", { headers: { cookie } })
      ).json();
      if (data.peers[0].capabilities?.anydesk === "123456789") {
        assert.equal(data.peers[0].recent, null);
        assert.equal(data.peers[0].capabilities.mesh, true);
        assert.equal(data.peers[0].capabilities.codex, "noEndpoint");
        assert.deepEqual(data.peers[0].capabilities.following, [thread]);
        assert.doesNotMatch(JSON.stringify(data), /first|private content/);
        const base = origin + "/api/v1/peers/" + snap.peers[0].id;
        const read = async () =>
          (
            await (
              await fetch(base + "/replies", { headers: { cookie } })
            ).json()
          ).replies[0].reply;
        assert.equal(await read(), "first");
        const only = await (
          await fetch(base + "/replies", { headers: { cookie } })
        ).json();
        assert.deepEqual(only.replies, [
          { id: thread, reply: "first", history: [] },
        ]);
        assert.equal((await fetch(base + "/replies")).status, 401);
        assert.equal(
          (
            await fetch(base + "/message", {
              method: "POST",
              headers: { cookie, origin, "content-type": "application/json" },
              body: JSON.stringify({ session: thread, text: "blocked" }),
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await fetch(base + "/message", {
              method: "POST",
              headers: { cookie, origin, "content-type": "application/json" },
              body: JSON.stringify({
                session: thread,
                text: "cannot queue after read-only grant",
                queue: true,
              }),
            })
          ).status,
          403,
        );
        writeFileSync(log, line("second") + '{"type":"event_msg"', {
          flag: "a",
        });
        while ((await read()) !== "second") {
          assert.ok(Date.now() < timeout);
          await new Promise((r) => setTimeout(r, 200));
        }
        console.log("PASS live read-only follow without sharing prompts");
        break;
      }
      assert.ok(
        Date.now() < timeout && returning.exitCode === null,
        "Returning helper did not submit grants",
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const local = output.match(/http:\/\/127\.0\.0\.1:\d+\/#[A-F0-9]+/)?.[0];
    assert.ok(local);
    const page = new URL(local);
    const signal = (data: object) =>
      fetch(page.origin + "/signal", {
        method: "POST",
        headers: {
          origin: page.origin,
          "X-Local-Share": page.hash.slice(1),
          "content-type": "application/json",
        },
        body: JSON.stringify(data),
      });
    const layout = await (await signal({ action: "layout" })).json();
    const grant = (
      await (await signal({ action: "allow", layout, mapping: [0] })).json()
    ).ticket;
    assert.ok(grant);
    const focus = (id: string) =>
      signal({
        action: "input",
        screen: 0,
        grant,
        event: { kind: "thread", id },
      });
    assert.equal(
      (await focus("00000000-0000-4000-8000-000000000001")).status,
      403,
    );
    assert.equal(
      (await focus(thread)).status,
      process.platform === "win32" ? 200 : 403,
    );
    await signal({ action: "deny" });
    assert.equal((await focus(thread)).status, 403);
    console.log(
      "PASS non-WebSocket desktop thread selection and local consent (no OS launch)",
    );
    const revoke = await fetch(
      origin + "/api/v1/peers/" + snap.peers[0].id + "/revoke",
      { method: "POST", headers: { cookie, origin } },
    );
    assert.equal(revoke.status, 204);
    const result = await Promise.race([
      done,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(Error("revocation timeout")), 17000).unref(),
      ),
    ]);
    assert.equal(result[0], 0);
    console.log("PASS consent, re-pair avoidance, and revocation");
  } finally {
    if (returning.exitCode === null) returning.kill();
  }
} finally {
  await gatewayTest.close();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
