import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createDemo } from "../apps/server/app.ts";
const app = createDemo();
const url = await app.listen({ host: "127.0.0.1", port: 0 });
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const pages = await Promise.all(
      [1440, 768, 390, 320].map(async (width) => {
        const p = await browser.newPage({ viewport: { width, height: 900 } });
        p.setDefaultTimeout(5000);
        await p.goto(url);
        await p.getByText(/1 项待处理/).waitFor();
        assert.equal(await p.locator(".device").count(), 3);
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        return p;
      }),
    );
    const [desktop, tablet, phone, narrow] = pages;
    await desktop.getByText("模拟断线").click();
    await phone.getByText("数据已过期").waitFor();
    assert.ok(await phone.getByText("模拟处理完成").isDisabled());
    await tablet.getByText("恢复连接").click();
    await phone.getByText("模拟处理完成").click();
    await Promise.all(pages.map((p) => p.getByText("待办已清空").waitFor()));
    await narrow.reload();
    await narrow.getByText("待办已清空").waitFor();
    await desktop.getByText("重置演示").click();
    await phone.getByText(/1 项待处理/).waitFor();
    console.log("PASS: four viewports, stale guard, sync, reload and reset");
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
}
