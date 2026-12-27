import { relay } from "../apps/server/relay.ts";
// Public smoke test is opt-in. Only synthetic data and an in-memory input sink are registered.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { resolve } from "node:path";
import Fastify from "fastify";
import { chromium } from "playwright-core";
import { openWall } from "../apps/server/mobile.ts";
import { connect, type Connector } from "../apps/server/tunnel.ts";
import { desktop } from "../apps/server/desktop.ts";
import { seal, unseal } from "../packages/contracts/mobile.ts";
import { companionPath } from "./companion-path.ts";

const external = process.argv.includes("--external");
process.env.MW_COMPANION_EXE = resolve(process.env.MW_GUI_EXE || companionPath);
let port = 0,
  lost = () => {},
  aborted = false;
const host = "synthetic-view.trycloudflare.com",
  origin = "https://" + host;
const simulated: Connector = async (p, signal, stop) => {
  port = p;
  lost = stop;
  signal.addEventListener("abort", () => {
    aborted = true;
  });
  return origin;
};
function forward(
  path: string,
  body?: string,
  headers: Record<string, string> = {},
) {
  return new Promise<{
    status: number;
    headers: Record<string, string>;
    body: Buffer;
  }>((ok, fail) => {
    const r = request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: body === undefined ? "GET" : "POST",
        headers: {
          host,
          origin,
          "x-forwarded-proto": "https",
          "content-type": "text/plain",
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          ok({
            status: res.statusCode!,
            headers: Object.fromEntries(
              Object.entries(res.headers).map(([k, v]) => [k, String(v)]),
            ),
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    r.on("error", fail);
    r.end(body);
  });
}
const server = Fastify(),
  peer = randomUUID(),
  id = randomUUID(),
  grant = randomUUID();
const shares = desktop(
  server,
  (v) => (v === "fixture" ? peer : undefined),
  () => {},
  () => false,
);
const send = (frame?: string) =>
  server.inject({
    method: "POST",
    url: "/agent/share",
    headers: { authorization: "fixture" },
    payload: {
      action: frame ? "update" : "start",
      id,
      grant,
      frame,
    },
  });
await send();
const guest = () =>
  openWall(
    shares,
    () => [
      {
        id: peer,
        name: "Sample-MW13",
        os: "Windows",
        seen: Date.now(),
        sharing: true,
        recent: null,
      },
    ],
    "127.0.0.1",
    "",
    0,
    undefined,
    external
      ? process.argv.includes("--cloudflare")
        ? connect
        : relay
      : simulated,
  );
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : "chrome",
});
let wall: Awaited<ReturnType<typeof guest>> | undefined,
  interval: NodeJS.Timeout | undefined;
try {
  const phone = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  phone.setDefaultTimeout(external ? 75000 : 18000);
  if (external) {
    phone.on("response", (r) => {
      if (r.request().resourceType() !== "fetch")
        console.log(r.request().resourceType(), r.status());
    });
    phone.on("requestfinished", async (r) => {
      if (!r.url().endsWith("/mobile/link")) return;
      const raw = r.postData();
      const res = await r.response();
      if (raw && res?.ok()) {
        const msg = await unseal(key, raw),
          result = await unseal(key, await res.text());
        console.log(
          msg.data?.action ?? "session",
          result.status,
          Math.round(r.timing().responseEnd),
          "ms",
        );
      }
    });
    phone.on("requestfailed", (r) =>
      console.log(r.resourceType(), r.failure()?.errorText),
    );
    phone.on("pageerror", (e) => console.log("Page error", e.name));
  }
  const frames = await phone.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#5261ac";
    ctx.fillRect(0, 0, 640, 360);
    const first = canvas.toDataURL("image/jpeg").split(",")[1];
    ctx.fillStyle = "#26bc65";
    ctx.fillRect(20, 20, 160, 160);
    return [first, canvas.toDataURL("image/jpeg").split(",")[1]];
  });
  let frame = frames[0];
  const sink: string[] = [];
  interval = setInterval(async () => {
    const r = await send(frame);
    if (r.statusCode === 200 && r.json().event) sink.push(r.json().event.kind);
  }, 200);
  wall = await guest();
  const info = wall.info()!;
  assert.ok(info.internet && !info.code && info.qr);
  const token = info.qr.split("#join=")[1];
  const key = Buffer.from(token, "base64url");
  let captured = "",
    cookie = "";
  if (!external) {
    for (const path of [
      "/gui/mobile",
      "/gui/start",
      "/agent/share",
      "/login",
      "/mobile/status",
      "/api/v1/snapshot",
      "/api/v1/desktop/" + peer,
    ]) {
      assert.equal((await forward(path)).status, 404);
    }
    assert.equal(
      (await forward("/", undefined, { host: "localhost" })).status,
      403,
    );
    assert.equal(
      (await forward("/", undefined, { "x-forwarded-proto": "http" })).status,
      403,
    );
    assert.equal((await forward("/mobile/link", "raw")).status, 403);
    // Invalid invitations cannot consume the real QR or create a pending challenge.
    const invalid = await seal(Buffer.alloc(32), {
      id: randomUUID(),
      path: "/mobile/join",
    });
    assert.equal((await forward("/mobile/link", invalid)).status, 403);
    assert.ok(wall.info()?.qr && !wall.info()!.challenge);
    const probe = await seal(key, { id: randomUUID(), path: "/mobile/status" });
    assert.equal(
      (
        await forward("/mobile/link", probe, {
          origin: "https://wrong.example",
        })
      ).status,
      403,
    );
    const result = await forward("/mobile/link", probe);
    assert.equal((await unseal(key, result.body.toString())).status, 401);
    assert.equal((await forward("/mobile/link", probe)).status, 409);
    assert.equal(
      (
        await forward(
          "/mobile/link",
          await seal(key, { id: randomUUID(), path: "/gui/start" }),
        )
      ).status,
      403,
    );
    await phone.route(origin + "/**", async (route) => {
      const req = route.request(),
        headers = await req.allHeaders();
      const data = req.postData() ?? undefined;
      const path = new URL(req.url()).pathname;
      if (data) {
        assert.equal(path, "/mobile/link");
        assert.ok(!data.includes(token) && !data.includes('"kind"'));
        if (headers.cookie) cookie = headers.cookie;
      }
      try {
        const reply = await forward(path, data, {
          origin: headers.origin ?? origin,
          cookie: headers.cookie ?? "",
        });
        if (data) {
          const m = await unseal(key, data);
          if (m.data?.action === "input") captured = data;
          assert.ok(
            !reply.body.includes("Sample-MW13") && !reply.body.includes(frame),
          );
        }
        await route.fulfill(reply);
      } catch {
        await route.abort().catch(() => {});
      }
    });
    console.log(
      "PASS isolated relay, HTTPS/host/origin, encrypted-only, replay checks",
    );
  }
  const url = info.qr;
  let opened = false;
  for (let i = 0; i < (external ? 10 : 1); i++) {
    try {
      const result = await phone.goto(url, {
        timeout: 18000,
        waitUntil: "commit",
      });
      if (external) console.log("Public HTTPS status", result?.status());
      if (result?.ok()) {
        opened = true;
        break;
      }
    } catch {}
    await pause(1500);
  }
  assert.ok(opened, "HTTPS entry not reachable");
  await phone.getByText(/确认码 \d{6}/).waitFor();
  assert.ok(!new URL(phone.url()).hash && !wall.info()?.qr);
  assert.equal(await phone.getByText(/Sample-MW13/).count(), 0);
  assert.ok(!wall.approve("bad"));
  if (!external) {
    const again = await forward(
      "/mobile/link",
      await seal(key, { id: randomUUID(), path: "/mobile/join" }),
    );
    assert.equal((await unseal(key, again.body.toString())).status, 429);
  }
  assert.ok(wall.approve(wall.info()!.challenge));
  await phone.getByText("查看共享屏幕", { exact: true }).tap();
  await phone.locator(".screen img.interactive").waitFor();
  frame = frames[1];
  await phone.waitForFunction(
    (encoded) =>
      document
        .querySelector<HTMLImageElement>(".screen img")
        ?.src.endsWith(encoded),
    frame,
  );
  await phone.getByLabel(/即时点击/).check();
  await phone.locator(".screen img.interactive").tap();
  for (let i = 0; i < 80 && !sink.length; i++) await pause(100);
  assert.deepEqual(sink, ["tap"]);
  await phone.setViewportSize({ width: 1180, height: 820 });
  assert.ok(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  if (!external) {
    assert.ok(captured && cookie);
    assert.equal(
      (await forward("/mobile/link", captured, { cookie })).status,
      409,
    );
    await pause(350);
    assert.deepEqual(sink, ["tap"]);
    lost();
    assert.ok(aborted);
    await phone.getByText(/同屏访问已结束/).waitFor();
  } else await wall.close();
  assert.ok(!shares.available(peer) && !wall.info());
  console.log(
    "PASS",
    external ? "public HTTPS" : "simulated HTTPS",
    "QR, approval, mobile frame and input, tablet, termination",
  );
} finally {
  clearInterval(interval);
  await wall?.close();
  await browser.close();
  await server.close();
}
