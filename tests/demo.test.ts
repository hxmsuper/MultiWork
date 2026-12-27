import test from "node:test";
import assert from "node:assert/strict";
import { createDemo } from "../apps/server/app.ts";
import { initial, transition } from "../packages/connectors/mock.ts";
test("断线保留快照，拒绝处理，恢复后同名项目互不影响", () => {
  const base = initial(),
    offline = transition(base, "disconnect")!;
  assert.equal(offline.observedAt, base.observedAt);
  assert.equal(transition(offline, "resolve"), null);
  const resumed = transition(offline, "connect")!;
  const done = transition(resumed, "resolve")!;
  assert.deepEqual(done.devices.slice(1), base.devices.slice(1));
  assert.equal(done.devices[0].status, "running");
  assert.equal(transition(done, "resolve"), null);
  assert.equal(transition(done, "reset")!.revision, 5);
});
test("拒绝跨站操作和过期请求", async () => {
  const app = createDemo();
  try {
    const send = (origin: string) =>
      app.inject({
        method: "POST",
        url: "/demo/action",
        headers: { origin, host: "localhost" },
        payload: { action: "resolve", revision: 1 },
      });
    assert.equal((await send("https://example.org")).statusCode, 403);
    assert.equal((await send("http://localhost")).statusCode, 200);
    assert.equal((await send("http://localhost")).statusCode, 409);
  } finally {
    await app.close();
  }
});
