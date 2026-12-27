import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { createApp } from "../apps/server/app.ts";
import { hapi, normalize, origin } from "../packages/connectors/hapi.ts";
import { mesh, nodes } from "../packages/connectors/mesh.ts";

const machine = { id: "box", metadata: { host: "studio", platform: "win32" } };
const session = {
  id: "job1",
  active: true,
  metadata: {
    flavor: "codex",
    path: "C:\\private\\Atlas",
    machineId: "box",
    name: "secret prompt",
  },
  thinking: true,
  pendingRequestsCount: 2,
};
test("会话降敏，多任务、未知状态与离线机器", () => {
  const rows = normalize(
    {
      sessions: [
        session,
        { ...session, id: "job2", active: false },
        { ...session, id: "job3", pendingRequestsCount: 0 },
        {
          ...session,
          id: "job4",
          thinking: false,
          pendingRequestsCount: undefined,
        },
        { ...session, id: "job5", metadata: { flavor: "other" } },
      ],
    },
    { machines: [machine, { id: "box2" }] },
    "https://hub.test",
  );
  assert.deepEqual(
    rows.map((d) => d.status),
    ["waiting", "inactive", "running", "connected", "unknown"],
  );
  assert.equal(rows[0].name, "studio");
  assert.equal(rows[0].project, "Atlas");
  assert.equal(rows[0].sessionUrl, "https://hub.test/sessions/job1");
  assert.doesNotMatch(JSON.stringify(rows), /private|secret prompt/);
  assert.throws(() =>
    normalize({ sessions: [{ active: true }] }, { machines: [] }, ""),
  );
  for (const input of [
    "http://example.org",
    "https://name:pass@hub.test",
    "https://host/path",
    "file:///tmp/a",
  ])
    assert.throws(() => origin(input));
});
test("HAPI 登录、JWT 过期、重新认证", async () => {
  let logins = 0,
    expired = false;
  const server = createServer((req, res) => {
    if (req.url === "/api/auth") {
      logins++;
      res.end(JSON.stringify({ token: "test" }));
      return;
    }
    if (req.headers.authorization !== "Bearer test" || expired) {
      res.writeHead(401);
      res.end();
      return;
    }
    res.end(
      JSON.stringify(
        req.url === "/api/machines"
          ? { machines: [machine] }
          : { sessions: [session] },
      ),
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const read = hapi("http://127.0.0.1:" + addr.port, "fake");
    assert.equal((await read())[0].requests, 2);
    expired = true;
    await assert.rejects(read, /auth/);
    expired = false;
    assert.equal((await read())[0].requests, 2);
    assert.equal(logins, 2);
  } finally {
    server.close();
  }
});
test("Mesh 仅发 nodes，连接位和指定设备桌面地址", async () => {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(wss, "listening");
  wss.on("connection", (ws, req) => {
    assert.equal(req.url, "/control.ashx");
    assert.equal(req.headers["x-meshauth"], "dQ==,cA==");
    ws.on("message", (raw) => {
      const data = JSON.parse(raw.toString());
      assert.equal(data.action, "nodes");
      ws.send(
        JSON.stringify({
          ...data,
          nodes: {
            group: [
              { _id: "node//a", name: "A", conn: 17 },
              { _id: "node//b", name: "B", conn: 16 },
            ],
          },
        }),
      );
    });
  });
  try {
    const addr = wss.address();
    assert.ok(addr && typeof addr !== "string");
    const result = await mesh(
      "http://127.0.0.1:" + addr.port,
      "u",
      "p",
      { a: "box" },
      "https://remote.test",
    )();
    assert.equal(result[0].machineId, "box");
    assert.equal(result[0].url, "https://remote.test/?node=a&viewmode=11");
    assert.deepEqual(
      result.map((n) => n.connected),
      [true, false],
    );
    assert.throws(() =>
      nodes(
        { group: [{ name: "A", _id: "node//bad?" }] },
        "https://remote.test",
        {},
      ),
    );
  } finally {
    wss.close();
  }
});
test("HTTPS 域名、跨站防护、凭据撤销和禁止演示写入", async () => {
  const key = "k".repeat(40);
  const app = createApp({
    key,
    publicOrigin: "https://mw.test",
    read: async () => [],
  });
  const headers = { host: "mw.test", origin: "https://mw.test" };
  const login = {
    method: "POST" as const,
    url: "/login",
    headers,
    payload: { key },
  };
  try {
    assert.equal(
      (
        await app.inject({
          ...login,
          headers: { ...headers, origin: "https://evil.test" },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (await app.inject({ ...login, payload: { key: "no" } })).statusCode,
      401,
    );
    const snapshot = {
      method: "GET" as const,
      url: "/api/v1/snapshot",
      headers,
    };
    assert.equal((await app.inject(snapshot)).statusCode, 401);
    const response = await app.inject(login);
    const cookie = String(response.headers["set-cookie"]);
    assert.match(cookie, /^__Host-mw=.*HttpOnly; SameSite=Strict; Secure/);
    const auth = { ...headers, cookie: cookie.split(";")[0] };
    assert.equal(
      (await app.inject({ ...snapshot, headers: auth })).statusCode,
      200,
    );
    assert.equal(
      (await app.inject({ ...login, url: "/demo/action", headers: auth }))
        .statusCode,
      404,
    );
    assert.equal(
      (await app.inject({ ...login, url: "/logout", headers: auth }))
        .statusCode,
      204,
    );
    assert.equal(
      (await app.inject({ ...snapshot, headers: auth })).statusCode,
      401,
    );
  } finally {
    await app.close();
  }
});
test("上游失联保留快照，恢复后同步，不混入演示数据", async () => {
  let fail = false;
  const key = "q".repeat(40);
  const app = createApp({
    key,
    interval: 10,
    read: async () => {
      if (fail) throw Error("internal error with secrets");
      return normalize(
        { sessions: [session] },
        { machines: [machine] },
        "https://hub.test",
      );
    },
  });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/login",
      headers: { host: "localhost", origin: "http://localhost" },
      payload: { key },
    });
    const headers = {
      host: "localhost",
      cookie: String(login.headers["set-cookie"]).split(";")[0],
    };
    const state = async () =>
      (await app.inject({ url: "/api/v1/snapshot", headers })).json();
    const good = await state();
    assert.equal(good.devices.length, 1);
    fail = true;
    await new Promise((r) => setTimeout(r, 40));
    const stale = await state();
    assert.equal(stale.online, false);
    assert.equal(stale.observedAt, good.observedAt);
    assert.deepEqual(stale.devices, good.devices);
    assert.doesNotMatch(JSON.stringify(stale), /secrets/);
    fail = false;
    await new Promise((r) => setTimeout(r, 40));
    assert.equal((await state()).online, true);
  } finally {
    await app.close();
  }
});
