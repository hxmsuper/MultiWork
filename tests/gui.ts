import { createRequire } from "node:module";
const jsQR: typeof import("jsqr").default = createRequire(import.meta.url)(
  "jsqr",
);
import { openWall } from "../apps/server/mobile.ts";
import { chromium, type Page } from "playwright-core";
import { gateway } from "../apps/server/lan.ts";
import { createApp } from "../apps/server/app.ts";
import { companionPath } from "./companion-path.ts";
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "mw-wizard-"));
const exe = resolve(process.env.MW_GUI_EXE || companionPath);
const windows = process.platform === "win32";
const browser = await chromium.launch({
  args: [
    "--use-fake-device-for-media-stream",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ],
  channel: windows ? "msedge" : "chrome",
});
const manager = await browser.newPage();
const helper = await browser.newPage({
  viewport: { width: 390, height: 850 },
  hasTouch: true,
});
const pages = [manager, helper];
// Isolated fake media only. Permit ICE to enumerate the LAN interface on multi-NIC runners.
for (const page of pages) await page.context().grantPermissions(["camera"]);
const home = join(dir, "codex");
mkdirSync(join(home, "sessions"), { recursive: true });
function record(project: string) {
  const id = randomUUID();
  writeFileSync(
    join(home, "sessions", "rollout-test-" + id + ".jsonl"),
    [
      { type: "session_meta", payload: { cwd: join(dir, project) } },
      {
        type: "event_msg",
        payload: { type: "user_message", message: "user-" + project },
      },
      {
        type: "event_msg",
        payload: { type: "agent_message", message: "assistant-" + project },
      },
    ]
      .map((x) => JSON.stringify(x) + "\n")
      .join(""),
  );
  return id;
}
const chosen = record("界面项目");
const hidden = record("PrivateProject");
function launch(page: Page) {
  const child = spawn(exe, ["--gui"], {
    cwd: dir,
    windowsHide: true,
    env: {
      ...process.env,
      MULTIWORK_DEVICE_HOME: join(dir, page === manager ? "host" : "client"),
      CODEX_HOME: home,
      MULTIWORK_BROWSER_TEST: "1",
      MULTIWORK_CODEX_EXE: exe,
      DOTNET_BUNDLE_EXTRACT_BASE_DIR: join(dir, "runtime"),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise<URL>((ok, fail) => {
    const timer = setTimeout(() => fail(Error("startup timeout")), 25000);
    child.once("error", fail);
    child.once("exit", (code) => {
      if (code !== 0) fail(Error("wrapper exit " + code));
    });
    createInterface({ input: child.stdout }).once("line", (line) => {
      clearTimeout(timer);
      ok(new URL(line.trim()));
    });
  });
}
const button = (page: Page, name: string) => page.getByRole("button", { name });
try {
  process.env.MW_COMPANION_EXE = exe;
  const testHost = createApp({ key: randomUUID(), read: async () => [] });
  const listener = await gateway(testHost, "127.0.0.1", join(dir, "tls"), 0);
  await listener.close();
  await testHost.close();
  assert.match(listener.fingerprint, /^[A-F0-9]{64}$/);
  console.log("PASS packaged certificate generator");
  for (const page of pages) {
    page.setDefaultTimeout(15000);
    const url = await launch(page);
    assert.equal((await fetch(url.origin + "/gui/catalog")).status, 401);
    await page.goto(url.href);
    await page.getByText("这台电脑要做什么？").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(
      (
        await fetch(url.origin + "/login", {
          method: "POST",
          headers: { origin: url.origin, "content-type": "application/json" },
          body: JSON.stringify({ key: url.hash.slice(1) }),
        })
      ).status,
      401,
    );
  }
  console.log(
    "PASS isolated desktop bootstrap, unauthenticated requests and ticket replay denied",
  );
  await button(manager, "管理电脑").click();
  await button(manager, "生成本机测试码").click();
  const code = await manager.getByLabel("配对码").inputValue();
  await button(helper, "连接这台电脑").click();
  await helper.getByLabel("配对码").fill(code);
  await helper.getByLabel("电脑名称").fill("开发机 02");
  const row = helper.getByRole("checkbox", { name: /界面项目/ });
  await row.waitFor();
  assert.equal(await helper.locator("input:checked").count(), 0);
  assert.equal(
    await helper.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await row.check();
  await helper.getByLabel("允许排队发送 " + chosen.slice(-8)).check();
  await helper.getByLabel("启用浏览器远程控制").check();
  record("NewArrival");
  await button(helper, "确认授权并连接").click();
  await helper.getByRole("heading", { name: "已连接" }).waitFor();
  await helper.getByText("仅查看", { exact: true }).waitFor();
  await manager.getByText("开发机 02", { exact: false }).waitFor();
  await manager.getByText("只读跟踪").click();
  await manager.getByText("assistant-界面项目").waitFor();
  await manager.getByText("user-界面项目").waitFor();
  const snap = await manager.evaluate(
    async () => await (await fetch("/api/v1/snapshot")).json(),
  );
  assert.deepEqual(snap.peers[0].capabilities.following, [chosen]);
  assert.doesNotMatch(
    JSON.stringify(snap),
    new RegExp(hidden + "|PrivateProject|NewArrival"),
  );
  assert.equal(
    (
      await fetch(new URL(manager.url()).origin + "/agent/enroll", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Other",
          os: "Windows",
          code: code.split("#")[1],
        }),
      })
    ).ok,
    false,
  );
  console.log(
    "PASS GUI pairing, one-use code, reorder-safe consent, queue fallback and hidden sessions",
  );
  const connector = join(
    dirname(exe),
    windows ? "cloudflared.exe" : "cloudflared",
  );
  assert.match(
    execFileSync(connector, ["--version"], {
      encoding: "utf8",
      windowsHide: true,
    }),
    /cloudflared version 2026\.12\.2/,
  );
  await manager.locator(".mobileAccess summary").click();
  const internet = button(manager, "生成跨网二维码");
  await internet.waitFor();
  assert.ok(await internet.isDisabled());
  await manager.getByLabel(/同意本次使用 Tunnelmole/).check();
  assert.ok(await internet.isEnabled());
  await manager.getByLabel("临时入口服务").selectOption("Cloudflare");
  assert.ok(await internet.isDisabled());
  await manager.getByLabel(/同意本次使用 Cloudflare/).check();
  assert.ok(await internet.isEnabled());
  assert.equal(
    await manager.evaluate(
      async () =>
        (
          await fetch("/gui/mobile", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "internet",
              provider: "Cloudflare",
            }),
          })
        ).status,
    ),
    400,
  );
  console.log(
    "PASS installed connector, internet off by default, explicit consent required",
  );
  // Feed the installed dashboard a loopback-only invitation, then decode the actual SVG.
  const guest = await openWall(
    { register() {}, release() {} },
    () => [],
    "127.0.0.1",
    dir,
    0,
  );
  try {
    const info = guest.info()!;
    await manager.route("**/gui/mobile", (route) =>
      route.fulfill({ json: { addresses: [], viewer: guest.info() } }),
    );
    const pixels = await manager.locator(".mobileQR").evaluate(async (el) => {
      const img = new Image();
      img.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(new XMLSerializer().serializeToString(el));
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 360;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, 360, 360);
      return Array.from(ctx.getImageData(0, 0, 360, 360).data);
    });
    const decoded = jsQR(new Uint8ClampedArray(pixels), 360, 360)?.data;
    assert.equal(decoded, info.qr);
    assert.ok(decoded?.startsWith(info.origin + "/#join="));
    const tablet = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 820, height: 1180 },
      ignoreHTTPSErrors: true,
    });
    const paths: string[] = [];
    tablet.on("request", (r) => paths.push(r.url()));
    await tablet.goto(decoded!);
    await tablet.getByText(/确认码 \d{6}/).waitFor({ timeout: 10000 });
    assert.equal(tablet.url(), info.origin + "/");
    assert.ok(!paths.some((u) => u.includes("join=")));
    assert.ok(!guest.info()!.qr && !guest.info()!.code);
    assert.ok(!guest.info()!.approved);
    for (const data of [{ token: decoded!.split("=")[1] }, { code: info.code }])
      assert.equal(
        (
          await tablet.request.post(info.origin + "/mobile/join", {
            headers: { origin: info.origin },
            data,
          })
        ).status(),
        429,
      );
    assert.ok(guest.approve(guest.info()!.challenge));
    await tablet.getByText(/暂无共享画面/).waitFor();
    await tablet.close();
    console.log(
      "PASS decoded installed QR, tablet, fragment erased, pending consent, replay and manual code invalidated",
    );
  } finally {
    await guest.close();
    await manager.unroute("**/gui/mobile");
  }
  const popup = helper.waitForEvent("popup");
  await helper.getByText("打开屏幕授权").click();
  const share = await popup;
  await share.locator("#start").waitFor();
  assert.ok(await share.locator("#grant").isDisabled());
  // The installed helper must scale capture at the source, not just shrink a full frame in CSS.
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
  await button(manager, "全部同屏").click();
  const width = async (n: number) =>
    manager.waitForFunction(
      (size) =>
        document.querySelector<HTMLImageElement>(".tile img")?.naturalWidth ===
        size,
      n,
      { timeout: 20000 },
    );
  await width(512);
  await manager.locator(".tile img").click();
  await width(1280);
  const quality = manager.getByLabel("视频目标帧率");
  for (const target of [30, 60]) {
    if (target === 60) await quality.selectOption("60");
    await manager
      .locator(".streamOptions span")
      .filter({ hasText: /WebRTC/ })
      .waitFor();
    const stats = await manager
      .locator(".screen video")
      .evaluate(async (el) => {
        const v = el as HTMLVideoElement;
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 40;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        const q = v.getVideoPlaybackQuality();
        const start = performance.now(),
          first = q.totalVideoFrames - q.droppedVideoFrames;
        const ages: number[] = [];
        for (let i = 0; i < 60; i++) {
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
              ((last.totalVideoFrames - last.droppedVideoFrames - first) *
                10000) /
                (performance.now() - start),
            ) / 10,
          medianMs: ages[30],
          p95Ms: ages[56],
        };
      });
    console.log("WebRTC target", target, stats);
    assert.ok(stats.fps > 5 && stats.medianMs < 1500);
  }
  await share.locator("#sources select").selectOption("0");
  share.once("dialog", (d) => d.accept());
  await share.locator("#grant").click();
  await manager.getByLabel(/即时点击/).check();
  const image = manager.locator(".tile img.interactive");
  await image.scrollIntoViewIfNeeded();
  const timings: number[] = [];
  for (let i = 0; i < 7; i++) {
    const received = share.waitForResponse(
      (r) =>
        r.url().endsWith("/signal") &&
        r.request().postDataJSON()?.action === "input",
      { timeout: 3500 },
    );
    const start = Date.now();
    await image.click();
    assert.ok((await received).ok());
    timings.push(Date.now() - start);
  }
  console.log(
    "PASS immediate click through local test input sink, median ms",
    timings.sort((a, b) => a - b)[3],
  );
  await share.locator("#deny").click();
  await image.waitFor({ state: "detached" });
  await quality.selectOption("0");
  await manager.locator(".screen video").waitFor({ state: "hidden" });
  await manager.evaluate(() =>
    Object.defineProperty(window, "RTCPeerConnection", { value: undefined }),
  );
  await quality.selectOption("30");
  await manager.getByText("已回退 JPEG").waitFor();
  const received = new Set<string>();
  const watch = (r: import("playwright-core").Request) => {
    if (!r.url().endsWith("/signal")) return;
    const data = r.postDataJSON();
    if (data.frame) received.add(data.frame);
  };
  share.on("request", watch);
  await manager.waitForTimeout(1500);
  share.off("request", watch);
  console.log("Fallback snapshots in 1.5s", received.size);
  assert.ok(received.size > 6);
  console.log("PASS live playback, revoke, manual JPEG, automatic fallback");
  await button(manager, "全部同屏").click();
  await width(512);
  await share.locator("#stop").click();
  await manager.locator(".tile img").waitFor({ state: "detached" });
  console.log("PASS installed capture adaptation, 512 -> 1280 -> 512");
  const reopened = await launch(helper);
  assert.equal(reopened.origin, new URL(helper.url()).origin);
  await helper.goto("about:blank");
  await helper.goto(reopened.href);
  await button(helper, "连接这台电脑").click();
  await button(helper, "断开并重新选择权限").click();
  await helper.getByText("已配对的管理端").waitFor();
  assert.equal(await helper.locator("input:checked").count(), 0);
  await assert.rejects(fetch(share.url()));
  await button(helper, "确认授权并连接").click();
  await helper.getByText("本次会话授权 · 0").waitFor();
  assert.equal(await helper.getByText("打开屏幕授权").count(), 0);
  await button(helper, "断开并重新选择权限").click();
  helper.once("dialog", (d) => d.accept());
  await button(helper, "更换管理端").click();
  await helper.getByLabel("配对码").fill(code);
  await button(helper, "确认授权并连接").click();
  await helper.getByText(/连接失败或已被移除/).waitFor();
  console.log(
    "PASS remote opt-in, consent page, re-open, disconnect, no inherited grants, forget and invalid invite",
  );
} finally {
  for (const page of pages) {
    try {
      page.once("dialog", (d) => d.accept());
      await button(page, "退出应用").click({ timeout: 2500 });
      await page.getByText(/MultiWork 已退出/).waitFor({ timeout: 2500 });
    } catch {
      await page
        .evaluate(() => fetch("/gui/quit", { method: "POST" }))
        .catch(() => {});
    }
  }
  await browser.close();
  await new Promise((r) => setTimeout(r, 1200));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
}
