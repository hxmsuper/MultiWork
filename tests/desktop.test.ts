import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/server/app.ts";

async function fixture() {
  const key = "test".repeat(12);
  const app = createApp({
    key,
    read: async () => [],
    readMesh: async () => [
      {
        name: "Desk",
        id: "node-a",
        url: "https://example.test",
        connected: true,
      },
    ],
  });
  const headers = { host: "localhost", origin: "http://localhost" };
  const login = await app.inject({
    method: "POST",
    url: "/login",
    headers,
    payload: { key },
  });
  const cookie = String(login.headers["set-cookie"]).split(";")[0];
  const admin = (path: string, payload: object = {}) =>
    app.inject({
      method: "POST",
      url: "/api/v1/" + path,
      headers: { ...headers, cookie },
      payload,
    });
  const create = async (os = "macOS") => {
    const code = (await admin("pairing")).json().code.split("#")[1];
    return (
      await app.inject({
        method: "POST",
        url: "/agent/enroll",
        payload: { name: "Device", os, code },
      })
    ).json() as { id: string; token: string };
  };
  const source = (token: string, payload: object, path = "share") =>
    app.inject({
      method: "POST",
      url: "/agent/" + path,
      headers: { authorization: token },
      payload,
    });
  return { app, admin, create, source, cookie };
}
test("屏幕授权仅服务单个查看窗口，画面不进入快照，结束后旧请求失效", async () => {
  const { app, admin, create, source, cookie } = await fixture();
  try {
    const p = await create(),
      other = await create(),
      id = randomUUID(),
      viewer = randomUUID();
    const action = "read",
      revision = 0,
      path = "desktop/" + p.id;
    assert.equal(
      (await source("bad", { action: "start", id })).statusCode,
      401,
    );
    assert.equal(
      (await source(p.token, { action: "start", id })).statusCode,
      200,
    );
    assert.equal(
      (await source(other.token, { action: "update", id })).statusCode,
      410,
    );
    const frame = "/9j/dGVzdA==";
    await source(p.token, { action: "update", id, frame });
    assert.equal(
      (await admin(path, { action, viewer, revision })).json().frame,
      undefined,
    );
    assert.equal(
      (await source(p.token, { action: "update", id, frame: "not-jpeg" }))
        .statusCode,
      400,
    );
    await source(p.token, { action: "update", id, frame });
    assert.equal(
      (await admin(path, { action, viewer, revision })).json().frame,
      frame,
    );
    assert.equal(
      (await admin(path, { action, viewer: randomUUID(), revision }))
        .statusCode,
      409,
    );
    assert.equal(
      (await admin(path, { action, viewer, revision: 1 })).json().frame,
      undefined,
    );
    const snap = await app.inject({
      url: "/api/v1/snapshot",
      headers: { cookie },
    });
    assert.equal(snap.json().peers[0].sharing, true);
    assert.ok(!snap.body.includes(frame));
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/" + path,
          headers: { host: "localhost", origin: "http://localhost" },
          payload: { action, viewer, revision },
        })
      ).statusCode,
      401,
    );
    await admin(path, { action: "stop", viewer, revision });
    assert.equal(
      (await source(p.token, { action: "update", id })).statusCode,
      410,
    );
    const next = randomUUID();
    await source(p.token, { action: "start", id: next });
    assert.equal(
      (await source(p.token, { action: "stop", id })).statusCode,
      410,
    );
    await admin("peers/" + p.id + "/revoke");
    assert.equal(
      (await admin(path, { action, viewer, revision })).statusCode,
      410,
    );
    assert.equal(
      (await source(p.token, { action: "update", id: next })).statusCode,
      401,
    );
  } finally {
    await app.close();
  }
});
test("桌面绑定需要明确授权和已知独立节点；拒绝下发任意链接", async () => {
  const { app, admin, create, source } = await fixture();
  try {
    const a = await create(),
      b = await create();
    const bind = (peer: string, node: string | null) =>
      admin("peers/" + peer + "/mesh", { node });
    assert.equal((await bind(a.id, "node-a")).statusCode, 409);
    for (const p of [a, b])
      assert.equal(
        (
          await source(
            p.token,
            { recent: null, capabilities: { mesh: true } },
            "heartbeat",
          )
        ).statusCode,
        204,
      );
    assert.equal((await bind(a.id, "https://bad.example")).statusCode, 409);
    assert.equal((await bind(a.id, "node-a")).statusCode, 200);
    assert.equal((await bind(b.id, "node-a")).statusCode, 409);
    await bind(a.id, null);
    assert.equal((await bind(b.id, "node-a")).statusCode, 200);
    assert.equal(
      (
        await source(
          b.token,
          { recent: null, capabilities: { anydesk: "anydesk:123456?arg=abc" } },
          "heartbeat",
        )
      ).statusCode,
      400,
    );
  } finally {
    await app.close();
  }
});
test("内置 Hub 任务仅交付一次，按设备和线程鉴权，撤销清除临时回复", async () => {
  const { app, admin, create, source, cookie } = await fixture();
  try {
    const a = await create(),
      b = await create(),
      session = randomUUID();
    const path = "peers/" + a.id;
    const beat = (token: string, ack?: object) =>
      source(
        token,
        {
          recent: null,
          capabilities: {
            embedded: true,
            attached: [session],
            following: [session],
            rustdesk: "123456789",
          },
          replies: [{ id: session, reply: "only in detail" }],
          ack,
        },
        "heartbeat",
      );
    await beat(a.token);
    assert.equal(
      (await admin(path + "/message", { session: randomUUID(), text: "x" }))
        .statusCode,
      403,
    );
    const pending = Promise.resolve(
      admin(path + "/message", { session, text: "continue" }),
    );
    await new Promise((r) => setImmediate(r));
    assert.equal((await beat(b.token)).statusCode, 204);
    const delivery = (await beat(a.token)).json();
    assert.equal(delivery.text, "continue");
    assert.equal((await beat(a.token)).statusCode, 204);
    await beat(a.token, { id: delivery.id, accepted: true });
    assert.equal((await pending).statusCode, 204);
    const get = (s: string) =>
      app.inject({ url: "/api/v1/" + s, headers: { cookie } });
    assert.doesNotMatch((await get("snapshot")).body, /only in detail/);
    assert.match((await get(path + "/replies")).body, /only in detail/);
    assert.equal(
      (
        await source(
          a.token,
          { recent: null, capabilities: { rustdesk: "1234567?evil" } },
          "heartbeat",
        )
      ).statusCode,
      400,
    );
    await admin(path + "/revoke");
    assert.equal((await get(path + "/replies")).statusCode, 410);
  } finally {
    await app.close();
  }
});
test("浏览器输入需要本机授权，绑定当前查看者及新鲜画面，撤销后丢弃排队输入", async () => {
  const { app, admin, create, source } = await fixture();
  try {
    const a = await create(),
      id = randomUUID(),
      viewer = randomUUID(),
      path = "desktop/" + a.id,
      grant = randomUUID(),
      frame = "/9j/dGVzdA==";
    const update = (ticket?: string) =>
      source(a.token, { action: "update", id, frame, grant: ticket });
    const event = { kind: "tap", x: 0.2, y: 0.3 };
    const input = (revision: number, who = viewer, value: object = event) =>
      admin(path, { action: "input", viewer: who, revision, event: value });
    await source(a.token, { action: "start", id });
    await admin(path, { viewer, action: "read", revision: 0 });
    await update();
    assert.equal((await input(1)).statusCode, 403);
    await update(grant);
    assert.equal((await input(2, randomUUID())).statusCode, 409);
    assert.equal(
      (await input(2, viewer, { kind: "text", text: "x\ny" })).statusCode,
      400,
    );
    assert.equal((await input(2, viewer, { ...event, x: 2 })).statusCode, 400);
    assert.equal((await input(2)).statusCode, 200);
    assert.equal((await input(2)).statusCode, 409);
    assert.equal((await update()).json().event, undefined);
    await update(grant);
    assert.equal((await input(4)).statusCode, 200);
    assert.deepEqual((await update(grant)).json().event, event);
    assert.equal((await update(grant)).json().event, undefined);
    assert.equal((await input(1)).statusCode, 409);
    await admin(path, { action: "stop", viewer, revision: 6 });
    assert.equal((await input(6)).statusCode, 410);
  } finally {
    await app.close();
  }
});
test("多屏切换清除旧输入，限制快捷键和 Windows 原会话定位", async () => {
  const { app, admin, create, source } = await fixture();
  try {
    const p = await create("Windows"),
      path = "desktop/" + p.id,
      id = randomUUID(),
      viewer = randomUUID(),
      grant = randomUUID(),
      thread = randomUUID(),
      frame = "/9j/dGVzdA==";
    const update = (screen: number) =>
      source(p.token, { action: "update", id, grant, frame, screen, count: 2 });
    const input = (screen: number, revision: number, event: object) =>
      admin(path, { action: "input", screen, viewer, revision, event });
    const change = (screen: number) =>
      admin(path, { action: "switch", viewer, revision: 1, screen });
    const drag = { kind: "drag", x: 0, y: 0, toX: 1, toY: 1 };
    await source(p.token, { action: "start", id });
    await admin(path, { viewer, revision: 0, action: "read" });
    await update(0);
    assert.equal((await input(0, 1, drag)).statusCode, 200);
    assert.equal((await change(2)).statusCode, 409);
    assert.equal((await change(1)).statusCode, 200);
    assert.equal((await input(0, 1, drag)).statusCode, 409);
    assert.equal((await update(0)).json().target, 1);
    assert.equal((await update(1)).json().event, undefined);
    assert.equal((await input(1, 1, drag)).statusCode, 409);
    assert.equal((await input(0, 2, drag)).statusCode, 409);
    assert.equal(
      (await input(1, 2, { kind: "shortcut", key: "unsafe" })).statusCode,
      400,
    );
    assert.equal(
      (await input(1, 2, { kind: "wheel", x: 0, y: 0, steps: 999 })).statusCode,
      400,
    );
    const focus = { kind: "thread", id: thread };
    assert.equal((await input(1, 2, focus)).statusCode, 403);
    await source(
      p.token,
      { recent: null, capabilities: { following: [thread] } },
      "heartbeat",
    );
    assert.equal(
      (await input(1, 2, { ...focus, id: randomUUID() })).statusCode,
      403,
    );
    assert.equal((await input(1, 2, focus)).statusCode, 200);
    assert.deepEqual((await update(1)).json().event, focus);
  } finally {
    await app.close();
  }
});
test("审批限当前设备和已授权线程，动作受原请求约束，作废后不能重放", async () => {
  const { app, admin, create, source, cookie } = await fixture();
  try {
    const a = await create(),
      session = randomUUID(),
      ticket = randomUUID();
    const path = "peers/" + a.id + "/message";
    const beat = (pending: boolean, ack?: object) =>
      source(
        a.token,
        {
          recent: null,
          capabilities: {
            direct: true,
            embedded: true,
            attached: [session],
            following: [session],
          },
          replies: [
            {
              id: session,
              reply: null,
              history: [{ role: "user", text: "sensitive text" }],
              pending: pending
                ? [
                    {
                      ticket,
                      command: "echo test",
                      cwd: "/test",
                      reason: "test",
                      decline: false,
                    },
                  ]
                : [],
            },
          ],
          ack,
        },
        "heartbeat",
      );
    await beat(true);
    const decide = (decision: string) =>
      admin(path, { session, ticket, decision });
    assert.equal((await decide("decline")).statusCode, 410);
    assert.equal((await decide("acceptForSession")).statusCode, 400);
    assert.equal(
      (await admin(path, { session: randomUUID(), ticket, decision: "accept" }))
        .statusCode,
      403,
    );
    const snap = await app.inject({
      url: "/api/v1/snapshot",
      headers: { cookie },
    });
    assert.doesNotMatch(snap.body, /sensitive text|echo test/);
    const pending = Promise.resolve(decide("accept"));
    await new Promise((r) => setImmediate(r));
    const task = (await beat(true)).json();
    assert.equal(task.ticket, ticket);
    assert.equal(task.decision, "accept");
    await beat(false, { id: task.id, accepted: true });
    assert.equal((await pending).statusCode, 204);
    assert.equal((await decide("accept")).statusCode, 410);
  } finally {
    await app.close();
  }
});

test("排队发送需设备和线程同时授权，不能审批，撤权后不再交付", async () => {
  const { app, admin, create, source } = await fixture();
  try {
    const device = await create("Windows"),
      other = await create("Windows");
    const session = randomUUID();
    const path = "peers/" + device.id + "/message";
    const input = { session, text: "next", queue: true };
    const beat = (queued: string[], following: string[], ack?: object) =>
      source(
        device.token,
        {
          recent: null,
          capabilities: { queued, following, embedded: false },
          ack,
        },
        "heartbeat",
      );
    await beat([session], []);
    assert.equal((await admin(path, input)).statusCode, 403);
    await beat([], [session]);
    assert.equal((await admin(path, input)).statusCode, 403);
    await beat([session], [session]);
    assert.equal(
      (await admin("peers/" + other.id + "/message", input)).statusCode,
      403,
    );
    assert.equal((await admin(path, { session, text: "now" })).statusCode, 403);
    assert.equal(
      (await admin(path, { session, ticket: randomUUID(), decision: "accept" }))
        .statusCode,
      403,
    );
    assert.equal(
      (
        await admin(path, {
          ...input,
          ticket: randomUUID(),
          decision: "accept",
        })
      ).statusCode,
      400,
    );
    const revoked = Promise.resolve(admin(path, input));
    await new Promise((r) => setImmediate(r));
    assert.equal((await beat([], [session])).statusCode, 204);
    assert.equal((await revoked).statusCode, 410);
    await beat([session], [session]);
    const pending = Promise.resolve(admin(path, input));
    await new Promise((r) => setImmediate(r));
    const { id, ...task } = (await beat([session], [session])).json();
    assert.deepEqual(task, input);
    assert.equal((await beat([session], [session])).statusCode, 204);
    await beat([session], [session], { id, accepted: true });
    assert.equal((await pending).statusCode, 204);
  } finally {
    await app.close();
  }
});

test("预览与隐藏画面禁止输入，切换操作对象丢弃排队输入，恢复后必须收到新帧", async () => {
  const { app, create, source, admin } = await fixture();
  try {
    const p = await create(),
      path = "desktop/" + p.id,
      id = randomUUID(),
      viewer = randomUUID(),
      grant = randomUUID(),
      frame = "/9j/dGVzdA==";
    const read = (profile: string) =>
      admin(path, { action: "read", viewer, revision: 0, profile });
    const send = (revision: number) =>
      admin(path, {
        action: "input",
        viewer,
        revision,
        event: { kind: "enter" },
      });
    const update = async () =>
      (await source(p.token, { action: "update", id, frame, grant })).json();
    await source(p.token, { action: "start", id });
    await read("focus");
    await update();
    assert.equal((await send(1)).statusCode, 200);
    await read("preview");
    const preview = await update();
    assert.equal(preview.profile, "preview");
    assert.equal(preview.event, undefined);
    assert.equal((await send(2)).statusCode, 403);
    await read("parked");
    assert.equal((await update()).profile, "parked");
    assert.equal((await read("parked")).json().frame, undefined);
    assert.equal((await read("focus")).json().control, false);
    await update();
    assert.equal((await send(2)).statusCode, 409);
    assert.equal((await send(3)).statusCode, 200);
    assert.deepEqual((await update()).event, { kind: "enter" });
  } finally {
    await app.close();
  }
});

test("仅焦点设备交换单路视频，跨窗口、跨屏、撤权及重复输入均隔离", async () => {
  const { app, admin, create, source } = await fixture();
  try {
    const p = await create(),
      id = randomUUID(),
      grant = randomUUID(),
      viewer = randomUUID(),
      path = "desktop/" + p.id;
    const update = {
      action: "update",
      id,
      capable: true,
      count: 2,
      grant,
      frame: "/9j/AA==",
    };
    const read = { action: "read", viewer, revision: 0 };
    const sdp = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=";
    const rtc = {
      id: randomUUID(),
      fps: 60,
      offer: sdp + "recvonly\r\n",
      live: false,
    };
    await source(p.token, { action: "start", id });
    await admin(path, read);
    await source(p.token, update);
    for (const invalid of [
      { ...rtc, fps: 100 },
      { ...rtc, offer: rtc.offer + "m=audio 9 RTP/AVP 0" },
      { ...rtc, offer: "x".repeat(24001) },
    ])
      assert.equal(
        (await admin(path, { ...read, rtc: invalid })).statusCode,
        400,
      );
    assert.equal((await admin(path, { ...read, rtc })).json().rtc.id, rtc.id);
    assert.equal(
      (await admin(path, { ...read, rtc, viewer: randomUUID() })).statusCode,
      409,
    );
    assert.equal((await source(p.token, update)).json().rtc.offer, rtc.offer);
    const answer = sdp + "sendonly\r\n";
    await source(p.token, { ...update, rtc: { id: randomUUID(), answer } });
    assert.equal(
      (await admin(path, { ...read, rtc })).json().rtc.answer,
      undefined,
    );
    await source(p.token, { ...update, rtc: { id: rtc.id, answer } });
    const result = (await admin(path, { ...read, rtc })).json();
    assert.equal(result.rtc.answer, answer);
    const waiting = () =>
      source(p.token, { action: "wait", id, grant }).then((r) => r.json());
    const first = waiting();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      (
        await admin(path, {
          action: "input",
          viewer,
          revision: result.revision,
          event: { kind: "enter" },
        })
      ).statusCode,
      200,
    );
    assert.equal((await first).event.kind, "enter");
    assert.equal((await source(p.token, update)).json().event, undefined);
    const second = waiting();
    await admin(path, { ...read, profile: "preview", rtc });
    assert.equal((await second).waiting, false);
    assert.equal((await source(p.token, update)).json().rtc, undefined);
    await admin(path, { ...read, rtc });
    await admin(path, { ...read, action: "switch", screen: 1 });
    assert.equal(
      (await source(p.token, { ...update, screen: 1 })).json().rtc,
      undefined,
    );
    assert.equal((await admin(path, { ...read, rtc })).json().rtc, undefined);
    await admin(path, { ...read, action: "stop" });
    assert.equal((await source(p.token, update)).statusCode, 410);
  } finally {
    await app.close();
  }
});

test("跨网快速回退只为最近实际送达的画面接受延迟点击", async () => {
  const { desktop } = await import("../apps/server/desktop.ts");
  const { default: Fastify } = await import("fastify");
  const app = Fastify(),
    mobile = Fastify();
  const id = randomUUID(),
    viewer = randomUUID(),
    grant = randomUUID();
  const shares = desktop(
    app,
    () => "test",
    () => {},
    () => false,
  );
  shares.register(mobile, "approved", true);
  const view = (revision: number, action = "read") =>
    mobile.inject({
      method: "POST",
      url: "/api/v1/desktop/test",
      payload: {
        action,
        viewer,
        revision,
        fast: true,
        event: action === "input" ? { kind: "enter" } : undefined,
      },
    });
  const update = (index = 0) =>
    app.inject({
      method: "POST",
      url: "/agent/share",
      payload: {
        action: "update",
        id,
        grant,
        frame: "/9j/" + Buffer.from([index]).toString("base64"),
      },
    });
  try {
    await app.inject({
      method: "POST",
      url: "/agent/share",
      payload: { action: "start", id },
    });
    await view(0);
    assert.equal((await update()).json().internet, true);
    assert.equal((await view(0)).json().revision, 1);
    await update();
    assert.equal((await view(1)).json().frame, undefined);
    for (let i = 0; i < 8; i++) await update(i + 1);
    assert.equal((await view(2, "input")).statusCode, 409);
    assert.equal((await view(1, "input")).statusCode, 200);
    assert.equal((await update()).json().event.kind, "enter");
    await new Promise((r) => setTimeout(r, 1850));
    assert.equal((await view(1, "input")).statusCode, 409);
  } finally {
    await app.close();
    await mobile.close();
  }
});

test("跨网控制只接受当前连接、屏幕与许可，回退不重复投递，TURN 密钥留在管理端", async () => {
  const { desktop } = await import("../apps/server/desktop.ts");
  const { default: Fastify } = await import("fastify");
  const app = Fastify(),
    mobile = Fastify();
  const shares = desktop(
    app,
    () => "test",
    () => {},
    () => false,
  );
  shares.register(mobile, "mobile", true);
  const id = randomUUID(),
    viewer = randomUUID(),
    grant = randomUUID(),
    cid = randomUUID();
  const source = (payload: object) =>
    app.inject({
      method: "POST",
      url: "/agent/share",
      payload: { id, count: 2, ...payload },
    });
  const view = (payload: object = {}, server = mobile) =>
    server.inject({
      method: "POST",
      url: "/api/v1/desktop/test",
      payload: { viewer, revision: 0, action: "read", ...payload },
    });
  const desc = (direction: string) =>
    "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=" +
    direction +
    "\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  const rtc = { id: cid, offer: desc("recvonly"), live: false, fps: 30 };
  const frame = "/9j/AA==";
  const update = {
    action: "update",
    capable: true,
    direct: true,
    grant,
    frame,
  };
  const msg = {
    action: "direct",
    grant,
    rtc: { id: cid },
    seq: 1,
    event: { kind: "tap", x: 0, y: 1 },
  };
  const secret = randomUUID(),
    env = process.env;
  const previous = {
    MULTIWORK_TURN_URLS: env.MULTIWORK_TURN_URLS,
    MULTIWORK_TURN_SECRET: env.MULTIWORK_TURN_SECRET,
  };
  try {
    env.MULTIWORK_TURN_URLS =
      "turn:example.test:3478,turns:example.test:5349?transport=tcp";
    env.MULTIWORK_TURN_SECRET = secret;
    await source({ action: "start" });
    assert.equal((await view({ rtc }, app)).statusCode, 400);
    await view();
    await source(update);
    const config = await view();
    assert.equal(config.json().iceServers.length, 2);
    assert.ok(!config.body.includes(secret));
    assert.equal(
      (
        await view({
          rtc: { ...rtc, offer: rtc.offer + "m=audio 9 RTP/AVP 0" },
        })
      ).statusCode,
      400,
    );
    await view({ rtc });
    const answer = (await source(update)).json().rtc;
    assert.notEqual(
      answer.iceServers[1].username,
      config.json().iceServers[1].username,
    );
    assert.equal((await source(msg)).statusCode, 403);
    const answered = { ...update, rtc: { id: cid, answer: desc("sendonly") } };
    await source(answered);
    assert.equal(
      (await view({ rtc: { ...rtc, live: true } })).json().frame,
      undefined,
    );
    for (const bad of [
      { grant: randomUUID() },
      { rtc: { id: randomUUID() } },
      { event: { kind: "thread", id: randomUUID() } },
    ])
      assert.equal((await source({ ...msg, ...bad })).statusCode, 403);
    assert.equal((await source({ ...msg, screen: 1 })).statusCode, 409);
    assert.equal(
      (await source({ ...msg, event: { ...msg.event, x: 2 } })).statusCode,
      400,
    );
    assert.deepEqual((await source(msg)).json().event, msg.event);
    assert.equal((await source(msg)).statusCode, 409);
    assert.equal(
      (await source({ ...answered, grant: undefined })).json().event,
      undefined,
    );
    assert.equal((await source({ ...msg, seq: 2 })).statusCode, 403);
    await source(answered);
    assert.equal((await view()).json().frame, frame);
    assert.equal((await source({ ...msg, seq: 2 })).statusCode, 403);
    await view({ rtc });
    await source(answered);
    await view({ action: "switch", screen: 1 });
    assert.equal((await source(msg)).statusCode, 403);
    shares.release("mobile");
    assert.equal((await source(msg)).statusCode, 410);
  } finally {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete env[key];
      else env[key] = value;
    await app.close();
    await mobile.close();
  }
});
