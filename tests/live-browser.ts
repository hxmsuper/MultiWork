import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createApp } from "../apps/server/app.ts";
import { initial } from "../packages/connectors/mock.ts";
import { mesh } from "../packages/connectors/mesh.ts";
import { hapi } from "../packages/connectors/hapi.ts";
const real = process.env.MW_REAL === "1";
const config = real
  ? JSON.parse(readFileSync(".multiwork/live.json", "utf8"))
  : null;
const key = config?.key ?? "x".repeat(48);
const reader = config?.mesh;
const app = createApp({
  key,
  readMesh: reader
    ? mesh(
        reader.api,
        reader.user,
        reader.password,
        reader.bindings ?? {},
        reader.web,
      )
    : real
      ? undefined
      : async () => [
          {
            id: "n1",
            name: "Desktop",
            connected: true,
            url: "https://remote.test/?node=n1&viewmode=11",
          },
        ],
  read: real
    ? hapi(config.hapi.api, config.hapi.token)
    : async () =>
        initial().devices.map((d) => ({
          ...d,
          sessionUrl: "https://hub.example/sessions/" + d.id,
        })),
});
const url = await app.listen({ host: "127.0.0.1", port: 0 });
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const ctx = await browser.newContext();
    ctx.setDefaultTimeout(10000);
    const p = await ctx.newPage();
    await p.goto(url);
    await p.getByLabel("访问密钥").fill(key);
    await p.getByRole("button", { name: "登录" }).click();
    await p.getByText("在 HAPI 打开").waitFor();
    if (real)
      await p.locator("aside").getByText("Codex", { exact: true }).waitFor();
    if (reader) {
      await p.getByText("远程桌面", { exact: true }).first().waitFor();
      assert.equal(await p.getByText("MeshCentral 连接中断").count(), 0);
    }
    if (!real)
      assert.equal(
        await p.getByText("打开桌面").getAttribute("href"),
        "https://remote.test/?node=n1&viewmode=11",
      );
    assert.equal(await p.getByText("模拟处理完成").count(), 0);
    await p.getByText("多屏模式").click();
    const second = ctx.waitForEvent("page");
    await p.getByText("独立窗口").click();
    const panel = await second;
    await panel.getByText("在 HAPI 打开").waitFor();
    const title = await panel.locator("h3").innerText();
    assert.equal(title, await p.locator("h3").innerText());
    if (!real) {
      await p.locator(".device").nth(1).click();
      assert.notEqual(title, await p.locator("h3").innerText());
      assert.equal(title, await panel.locator("h3").innerText());
    }
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 850 });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await p.getByText("退出").click();
    await panel.getByLabel("访问密钥").waitFor();
    console.log(
      "PASS: login, HAPI link, pinned panel, viewport checks, logout revocation",
      real ? "real" : "fixture",
    );
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
}
