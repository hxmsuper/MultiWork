// Full browser wall with synthetic capture sources and an isolated HTTPS viewer.
import { chromium, type Page } from "playwright-core";
import { createApp } from "../apps/server/app.ts";
import { openWall } from "../apps/server/mobile.ts";
import { desktop } from "../apps/server/desktop.ts";
import { companionPath } from "./companion-path.ts";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";

const dir = mkdtempSync(join(tmpdir(), "mw-wall-"));
const windows = process.platform === "win32";
if (windows || process.platform === "darwin")
  process.env.MW_COMPANION_EXE = resolve(
    process.env.MW_GUI_EXE || companionPath,
  );
const browser = await chromium.launch({
  channel: windows ? "msedge" : "chrome",
});
const key = randomUUID();
const app = createApp({ key, read: async () => [] });
const origin = await app.listen({ host: "127.0.0.1", port: 0 });
const admin = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
});
const clean: (() => void)[] = [];
const errors: string[] = [];
function monitor(page: Page) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
}
monitor(admin);
const login = await app.inject({
  method: "POST",
  url: "/login",
  headers: { host: "localhost", origin: "http://localhost" },
  payload: { key },
});
const cookie = String(login.headers["set-cookie"]).split(";")[0];
async function until(f: () => boolean) {
  for (let n = 0; n < 150; n++) {
    if (f()) return;
    await pause(80);
  }
  throw Error("condition timeout");
}
const peers: {
  id: string;
  token: string;
  sid: string;
  grant: string;
  name: string;
  events: string[];
  profile?: string;
}[] = [];
const mobileHost = Fastify();
const mobileShares = desktop(
  mobileHost,
  (token) => peers.find((p) => p.token === token)?.id,
  () => {},
  () => false,
);
let mobile: Awaited<ReturnType<typeof openWall>> | undefined;
async function init() {
  const jpg = await admin.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 270;
    const ctx = canvas.getContext("2d")!;
    const frames: string[][] = [];
    for (let i = 1; i <= 9; i++) {
      const variants: string[] = [];
      for (let t = 0; t < 3; t++) {
        const gradient = ctx.createLinearGradient(0, 0, 480, 270);
        gradient.addColorStop(0, "hsl(" + (160 + i * 26) + ",58%,40%)");
        gradient.addColorStop(1, "hsl(" + (190 + i * 26) + ",65%,18%)");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 480, 270);
        ctx.fillStyle = "#0d1729";
        ctx.fillRect(32, 30, 416, 210);
        ctx.fillStyle = "#26324a";
        ctx.fillRect(32, 30, 416, 31);
        ctx.font = "14px monospace";
        ctx.fillStyle = "#c8d8ff";
        ctx.fillText("Simulation  /  desktop 0" + i, 52, 51);
        ctx.font = "19px monospace";
        ctx.fillStyle = "#ffffff";
        ctx.fillText("$ test --worker " + i, 52, 106);
        ctx.fillStyle = i === 1 ? "#ffcc72" : "#7cf1c2";
        ctx.fillText(
          i === 1 ? "Waiting for approval" : "Running task " + i + " …",
          52,
          150,
        );
        ctx.fillStyle = "#31405b";
        ctx.fillRect(52, 190, 372, 9);
        ctx.fillStyle = i === 1 ? "#ffcc72" : "#7cf1c2";
        ctx.fillRect(52, 190, i * 31 + t * 16, 9);
        variants.push(canvas.toDataURL("image/jpeg").split(",")[1]);
      }
      frames.push(variants);
    }
    return frames;
  });
  for (let i = 1; i <= 9; i++) {
    const code = (
      await app.inject({
        method: "POST",
        url: "/api/v1/pairing",
        headers: { host: "localhost", origin: "http://localhost", cookie },
      })
    )
      .json()
      .code.split("#")[1];
    const name = "开发机 " + i;
    const peer = {
      ...(
        await app.inject({
          method: "POST",
          url: "/agent/enroll",
          payload: { name, os: "Windows", code },
        })
      ).json(),
      sid: randomUUID(),
      name,
      events: [],
      grant: randomUUID(),
    };
    peers.push(peer);
    const thread = randomUUID();
    const beat = () =>
      app.inject({
        method: "POST",
        url: "/agent/heartbeat",
        headers: { authorization: peer.token },
        payload: {
          recent: null,
          capabilities: { following: [thread] },
          replies: [
            {
              id: thread,
              reply: "private",
              activity: i === 1 ? "waitingOnApproval" : "active",
            },
          ],
        },
      });
    await beat();
    const heart = setInterval(() => void beat(), 3000);
    clean.push(() => clearInterval(heart));
    let tick = 0;
    const share = (action: string) =>
      app.inject({
        method: "POST",
        url: "/agent/share",
        headers: { authorization: peer.token },
        payload: {
          action,
          id: peer.sid,
          frame: jpg[i - 1][tick++ % 3],
          grant: peer.grant,
        },
      });
    await share("start");
    const interval = setInterval(async () => {
      const r = await share("update");
      if (r.statusCode !== 200) return;
      const update = r.json();
      peer.profile = update.profile ?? "focus";
      if (update.event) peer.events.push(update.event.kind);
    }, 260);
    clean.push(() => clearInterval(interval));
  }
  return jpg;
}
try {
  const frame = await init();
  await admin.goto(origin);
  await admin.getByLabel("访问密钥").fill(key);
  await admin.getByRole("button", { name: "登录" }).click();
  await admin.getByText("全部同屏", { exact: true }).click();
  await admin.locator(".mosaic img").nth(8).waitFor();
  const first = admin.locator(".tile").first(),
    second = admin.locator(".tile").nth(1);
  await first.getByText("等待审批").waitFor();
  assert.equal(await admin.locator(".tile.alerting").count(), 1);
  await until(() => peers.every((p) => p.profile === "preview"));
  for (const size of [2, 4, 6, 9]) {
    await admin.getByLabel("同屏布局").selectOption(String(size));
    assert.equal(await admin.locator(".bay:visible").count(), size);
    if (size === 2) {
      await until(() => peers[5].profile === "parked");
      await admin.getByLabel("下一组").click();
      await admin.locator(".tile").nth(2).locator("img").waitFor();
      await admin.getByLabel("上一组").click();
    }
  }
  await admin.waitForFunction(
    () =>
      Array.from(
        document.querySelectorAll<HTMLImageElement>(".mosaic img"),
      ).filter((img) => img.naturalWidth === 480).length === 9,
  );
  const frames = await admin
    .locator(".mosaic img")
    .evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLImageElement).src.split(",")[1]),
    );
  assert.equal(new Set(frames).size, 9);
  frames.forEach((f, i) => assert.ok(frame[i].includes(f)));
  await admin.waitForFunction(
    (first) =>
      document
        .querySelector<HTMLImageElement>(".mosaic img")
        ?.src.split(",")[1] !== first,
    frames[0],
  );
  if (process.env.MW_SCREENSHOTS)
    await admin
      .locator(".remoteWall")
      .screenshot({ path: "artifacts/qa11/wall.png" });
  console.log(
    "PASS 9 simultaneous peers, 2/4/6/9 layouts, paging, idle bandwidth and approval badge",
  );
  await first.locator("img").click();
  await first.locator("img.interactive").waitFor();
  assert.equal(await admin.locator(".interactive").count(), 1);
  await first.locator("img").dblclick();
  await first.getByLabel("返回同屏").waitFor();
  await pause(500);
  assert.equal(peers.flatMap((p) => p.events).length, 0);
  await first.getByLabel("返回同屏").click();
  await first.locator("img").click();
  await until(() => peers[0].events.length === 1);
  await first.locator("img").click();
  await second.getByLabel("选中 开发机 2").click();
  await second.locator("img.interactive").waitFor();
  await second.locator("img").click();
  await until(() => peers[1].events.length === 1);
  assert.deepEqual(
    peers.map((p) => p.events.length),
    [1, 1, 0, 0, 0, 0, 0, 0, 0],
  );
  console.log(
    "PASS double click consumed locally, exclusive focus and cancelled delayed tap",
  );
  const wait = admin.waitForEvent("popup");
  await second.getByLabel("独立窗口").click();
  const popup = await wait;
  monitor(popup);
  await popup.locator(".screen img.interactive").waitFor();
  await popup.getByText("回车", { exact: true }).click();
  await until(() => peers[1].events.includes("enter"));
  await popup.close();
  await second.locator("img").waitFor();
  await admin.getByText("全屏", { exact: true }).click();
  await admin.getByText("退出全屏").click();
  await admin.request.post(
    origin + "/api/v1/peers/" + peers[0].id + "/revoke",
    { headers: { origin } },
  );
  await admin.locator(".tile.alerting").waitFor({ state: "detached" });
  assert.equal(await admin.locator(".tile").count(), 8);
  console.log(
    "PASS independent window, keyboard routing, restore, fullscreen and single-device revocation",
  );
  const chosen = peers.slice(1, 5);
  const sink: string[] = [];
  for (const p of chosen) {
    const share = (action: string) =>
      mobileHost.inject({
        method: "POST",
        url: "/agent/share",
        headers: { authorization: p.token },
        payload: {
          action,
          id: p.sid,
          frame: frame[peers.indexOf(p)][0],
          grant: p.grant,
        },
      });
    await share("start");
    const t = setInterval(async () => {
      const res = await share("update");
      if (res.statusCode === 200 && res.json().event) sink.push(p.id);
    }, 250);
    clean.push(() => clearInterval(t));
  }
  mobile = await openWall(
    mobileShares,
    () =>
      chosen.map(({ id, name }) => ({
        id,
        name,
        os: "Windows",
        seen: Date.now(),
        recent: null,
        sharing: true,
        capabilities: { queued: ["secret"] },
      })),
    "127.0.0.1",
    dir,
    0,
  );
  const { origin: url, code } = mobile.info()!;
  const phone = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  monitor(phone);
  await phone.goto(url);
  const api = (path: string, data: object, from = url) =>
    phone.request.post(url + path, { headers: { origin: from }, data });
  const path = "/api/v1/desktop/" + chosen[0].id;
  assert.equal((await api(path, {})).status(), 401);
  assert.equal(
    (await api("/mobile/join", { code }, "https://invalid.example")).status(),
    403,
  );
  await phone.getByLabel("一次性访问码").fill(code);
  await phone.getByText("申请访问", { exact: true }).tap();
  await phone.getByText(/确认码 \d{6}/).waitFor();
  assert.equal((await api(path, {})).status(), 403);
  assert.equal((await api("/mobile/join", { code })).status(), 429);
  assert.ok(!mobile.approve("bad"));
  assert.ok(mobile.approve(mobile.info()!.challenge));
  assert.equal((await api("/gui/start", {})).status(), 404);
  assert.equal((await api("/api/v1/pairing", {})).status(), 404);
  assert.doesNotMatch(
    await (await phone.request.get(url + "/mobile/status")).text(),
    /secret|queued|capabilities|token/,
  );
  await phone.getByText("全部同屏", { exact: true }).tap();
  await phone.locator(".tile img").nth(3).waitFor();
  await phone.getByText("全屏", { exact: true }).tap();
  assert.equal(
    await phone
      .locator(".bay")
      .nth(1)
      .evaluate(
        (el) =>
          el.getBoundingClientRect().top ===
          el.previousElementSibling!.getBoundingClientRect().top,
      ),
    true,
  );
  await phone.getByText("退出全屏", { exact: true }).tap();
  const image = phone.locator(".tile img").first();
  await image.tap();
  await phone.locator("img.interactive").waitFor();
  await pause(400);
  await image.tap();
  await until(() => sink.length > 0);
  assert.deepEqual(sink, [chosen[0].id]);
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [820, 1180],
    [1180, 820],
    [360, 720],
  ]) {
    await phone.setViewportSize({ width, height });
    if (process.env.MW_SCREENSHOTS && width === 390)
      await phone.screenshot({ path: "artifacts/qa11/phone.png" });
    assert.ok(
      await phone.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      String(width),
    );
  }
  const b = (await image.boundingBox())!;
  await phone.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await phone.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await phone.getByLabel("返回同屏").waitFor();
  await phone.getByLabel("返回同屏").tap();
  await pause(450);
  assert.equal(sink.length, 1);
  await mobile.close();
  await phone.getByText(/同屏访问已结束/).waitFor();
  assert.equal(mobileShares.available(chosen[0].id), false);
  assert.deepEqual(errors, []);
  console.log(
    "PASS isolated mobile HTTPS, consent, touch focus, double tap, portrait / landscape phone and tablet, shutdown",
  );
} finally {
  clean.forEach((stop) => stop());
  await browser.close();
  await mobile?.close();
  await mobileHost.close();
  await app.close();
  rmSync(dir, { force: true, recursive: true, maxRetries: 5 });
}
