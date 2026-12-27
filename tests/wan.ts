// Run after npm run build. Only the synthetic viewer can reach the temporary public origin.
import { readFileSync } from "node:fs";
import { relay, type Connector } from "../apps/server/relay.ts";
// Public smoke test is opt-in. Only synthetic data and an in-memory input sink are registered.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { chromium } from "playwright-core";
import { openWall } from "../apps/server/mobile.ts";
import { desktop } from "../apps/server/desktop.ts";

const external = process.argv.includes("--external");
let edge: FastifyInstance;

const host = "test-video.tunnelmole.net",
  origin = "https://" + host;
const simulated: Connector = async (app) => {
  edge = app;
  return origin;
};
const server = Fastify(),
  peer = randomUUID(),
  grant = randomUUID();
const shares = desktop(
  server,
  (v) => (v === "fixture" ? peer : undefined),
  () => {},
  () => false,
);
const sink: number[] = [];
let checked = 0;
server.get("/", async (_, res) =>
  res
    .type("text/html")
    .send(
      '<div id="status"></div><button id="start">start</button><button id="stop">stop</button><button id="grant">allow</button><button id="deny">deny</button><button id="add"></button><div id="sources"></div>',
    ),
);
server.post<{
  Body: { action: string; grant?: string; event?: { kind: string } };
}>("/signal", async (req, res) => {
  const data = req.body;
  if (data.action === "layout")
    return [{ x: 0, y: 0, width: 1280, height: 720 }];
  if (data.action === "allow") return { ticket: grant };
  if (data.action === "deny") return {};
  if (data.action === "input") {
    assert.equal(data.grant, grant);
    assert.equal(data.event?.kind, "tap");
    sink.push(Date.now());
    return { ok: true };
  }
  const r = await server.inject({
    url: "/agent/share",
    method: "POST",
    headers: { authorization: "fixture" },
    payload: data,
  });
  if (data.action === "direct" && r.statusCode === 200) checked++;
  return res.code(r.statusCode).type("application/json").send(r.body);
});
const url = await server.listen({ host: "127.0.0.1", port: 0 });
const guest = () =>
  openWall(
    shares,
    () => [
      {
        id: peer,
        name: "Fixture",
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
    external ? relay : simulated,
  );
const browser = await chromium.launch({
  args: [
    "--use-fake-device-for-media-stream",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ],
  channel: process.platform === "win32" ? "msedge" : "chrome",
});

const wall = await guest().catch(async (e) => {
  await browser.close();
  await server.close();
  throw e;
});
try {
  const share = await browser.newPage({ permissions: ["camera"] });
  const phone = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    permissions: ["camera"],
  });
  phone.setDefaultTimeout(external ? 70000 : 30000);
  if (!external) {
    // No external STUN traffic for CI.
    for (const page of [phone, share])
      await page.addInitScript(() => {
        const Peer = RTCPeerConnection;
        window.RTCPeerConnection = class extends Peer {
          constructor(config?: RTCConfiguration) {
            if (
              config?.iceServers?.[0]?.urls !== "stun:stun.cloudflare.com:3478"
            )
              throw Error("Expected WAN config");
            super({ iceServers: [] });
          }
        };
      });
    await phone.route(origin + "/**", async (route) => {
      const req = route.request(),
        headers = await req.allHeaders();
      const result = await edge.inject({
        url: new URL(req.url()).pathname,
        method: req.method() === "POST" ? "POST" : "GET",
        headers: {
          host,
          origin,
          "x-forwarded-proto": "https",
          "content-type": "text/plain",
          cookie: headers.cookie ?? "",
        },
        payload: req.postData() ?? undefined,
      });
      await route
        .fulfill({
          status: result.statusCode,
          headers: Object.fromEntries(
            Object.entries(result.headers).map(([k, v]) => [k, String(v)]),
          ),
          body: result.rawPayload,
        })
        .catch(() => {});
    });
  }
  await share.goto(url);
  await share.addScriptTag({
    content: readFileSync("apps/companion/share.js", "utf8"),
  });
  await share.evaluate(`(() => {
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext("2d");
        setInterval(() => {
          ctx.fillStyle = "#267bd8";
          ctx.fillRect(0, 0, 1280, 720);
          ctx.fillStyle = "white";
          ctx.fillText(String(Date.now()), 4, 25);
          const time=Date.now();
          for(let k=0;k<16;k++){
            ctx.fillStyle=(time>>k)&1?"white":"black";
            ctx.fillRect(40*k,0,40,40);
          }
          ctx.fillStyle="white";
          ctx.fillRect(time%1200,80,70,400);
        }, 16);
        const stream = canvas.captureStream(60);
        stream.getVideoTracks()[0].getSettings=()=>({displaySurface:"monitor"});
        return stream;
      },
    });
  })()`);
  await share.locator("#start").click();

  await share.waitForFunction(() =>
    document.querySelector("#status")?.textContent?.includes("等待"),
  );
  const cdp = await phone.context().newCDPSession(phone);
  await cdp.send("Network.enable");
  const delay = Number(process.env.MW_TEST_DELAY ?? 40);
  await cdp.send("Network.emulateNetworkConditionsByRule", {
    matchedNetworkConditions: [
      {
        urlPattern: "",
        latency: delay,
        downloadThroughput: 1250000,
        uploadThroughput: 1250000,
      },
    ],
  });
  const entry = wall.info()!.qr!;
  const elapsed: number[] = [];
  phone.on("requestfinished", (r) => {
    if (r.url().endsWith("/mobile/link"))
      elapsed.push(Math.round(r.timing().responseEnd));
  });
  let opened = false;
  for (let i = 0; i < (external ? 10 : 1); i++) {
    try {
      const result = await phone.goto(entry, {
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

  assert.ok(wall.approve(wall.info()!.challenge));
  const view = phone.getByText("查看共享屏幕", { exact: true });
  await view.waitFor();
  const begin = Date.now();
  await view.tap();
  share.on("dialog", (dialog) => dialog.accept());
  await share.click("#grant");
  const live = phone.locator(".streamOptions span");
  try {
    await phone.getByText(/快速控制/).waitFor();
  } catch (e) {
    console.log(
      await live.allTextContents(),
      await share.textContent("#status"),
    );
    throw e;
  }
  console.log(
    "Connected",
    await live.innerText(),
    Date.now() - begin,
    "ms until indicators",
  );
  assert.ok(await phone.getByLabel(/即时点击/).isChecked());
  await phone.setViewportSize({ width: 1180, height: 820 });
  const stats = await phone.locator(".screen video").evaluate(async (el) => {
    const v = el as HTMLVideoElement;
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 40;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const q = v.getVideoPlaybackQuality();
    const start = performance.now(),
      first = q.totalVideoFrames - q.droppedVideoFrames;
    const ages: number[] = [];
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 50));
      ctx.drawImage(v, 0, 0, 1280, 720);
      const pixels = ctx.getImageData(0, 20, 640, 1).data;
      let stamp = 0;
      for (let k = 0; k < 16; k++)
        if (pixels[4 * (40 * k + 20)] > 127) stamp |= 1 << k;
      ages.push((Date.now() - stamp) & 65535);
    }
    ages.sort((a, b) => a - b);
    const last = v.getVideoPlaybackQuality();
    return {
      fps:
        Math.round(
          ((last.totalVideoFrames - last.droppedVideoFrames - first) * 10000) /
            (performance.now() - start),
        ) / 10,
      medianMs: ages[99],
      p95Ms: ages[189],
    };
  });

  console.log(
    "WAN",
    external ? "public HTTPS + same host" : "isolated",
    delay,
    await live.innerText(),
    stats,
  );
  const img = phone.locator(".screen img.interactive");
  const delays: number[] = [];
  await phone.evaluate(() =>
    document.addEventListener(
      "pointerup",
      () => (document.body.dataset.tap = String(Date.now())),
      true,
    ),
  );
  for (let i = 1; i <= 8; i++) {
    await img.tap();
    const at = Number(await phone.evaluate(() => document.body.dataset.tap));
    for (let j = 0; j < 120 && sink.length < i; j++) await pause(20);
    assert.equal(sink.length, i);
    delays.push(sink[i - 1] - at);
    await pause(200);
  }
  assert.equal(checked, 8);
  console.log("pointerup -> synthetic input ms", delays);
  await share.click("#deny");
  await phone.getByText(/实时预览 · 只读/).waitFor();
  assert.equal(await img.count(), 0);
  if (!external) {
    // Lose the source peer while continuing to send the fallback JPEG heartbeat.
    await share.evaluate("active.video.pc.close()");
    await phone.getByText("已回退 JPEG", { exact: true }).waitFor();
  }
  await phone.getByLabel("视频目标帧率").selectOption("0");
  await phone.locator(".screen video").waitFor({ state: "hidden" });
  await phone.getByText("JPEG", { exact: true }).waitFor();
  console.log("RPC ms", Math.min(...elapsed), Math.max(...elapsed));
  await wall.close();
  assert.ok(!shares.available(peer));
  assert.ok(stats.fps > 5 && stats.medianMs < 1000);
  if (process.argv.includes("--benchmark")) {
    assert.ok(stats.fps >= 30 && stats.p95Ms < 200);
    assert.ok(Math.max(...delays) < 200 && Math.min(...delays) >= delay - 5);
  }
  console.log("PASS WAN QR, WebRTC, checked input, revoke, JPEG and stop");
} finally {
  await browser.close();
  await wall.close();
  await server.close();
}
