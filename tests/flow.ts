import { createApp } from "../apps/server/app.ts";
import { gateway } from "../apps/server/lan.ts";
import { hapi } from "../packages/connectors/hapi.ts";
import { chromium } from "playwright-core";
import {
  readdirSync,
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { once, EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { createServer, type ServerResponse } from "node:http";
import { WebSocket } from "ws";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID, randomBytes } from "node:crypto";
import assert from "node:assert/strict";

const windows = process.platform === "win32";
const local = process.env.MW_LOCAL === "1";
const direct = local || process.env.MW_DIRECT === "1";
const dir = mkdtempSync(
  windows
    ? join((await import("node:os")).tmpdir(), "mw-e2e-")
    : "/private/tmp/mw-e2e-",
);
const children: ChildProcess[] = [];
const exe = windows
  ? resolve("artifacts/win-x64/hapi.exe")
  : process.env.MULTIWORK_HAPI_BIN!;
assert.ok(
  exe && existsSync(exe),
  "Set MULTIWORK_HAPI_BIN to the macOS HAPI executable",
);
const work = join(dir, "work"),
  hubHome = join(dir, "hub"),
  home = join(dir, "codex"),
  sock = local
    ? join(home, "app-server-control", "app-server-control.sock")
    : join(dir, "engine.sock");
for (const d of [work, hubHome, home]) mkdirSync(d, { mode: 0o700 });
async function until(fn: () => unknown, label: string, timeout = 20000) {
  const t = Date.now();
  while (!(await fn())) {
    if (Date.now() - t > timeout) throw Error("Timed out: " + label);
    await wait(150);
  }
}
let pending: ServerResponse | undefined;
let sawOutput = false;
const model = createServer((req, res) => {
  if (local) {
    let body = "";
    req.on("data", (chunk) => (body += chunk.toString()));
    req.on("end", () => {
      if (!body.startsWith("{")) return;
      const messages = JSON.parse(body).input;
      if (
        Array.isArray(messages) &&
        messages.some(
          (m) =>
            m.type === "function_call_output" &&
            typeof m.output === "string" &&
            m.output.includes("MW_APPROVAL_TEST"),
        )
      )
        sawOutput = true;
    });
  }
  req.resume();
  if (!req.url?.endsWith("/responses")) {
    res.writeHead(404).end();
    return;
  }
  pending = res;
});
function finish(approval = false) {
  assert.ok(pending);
  const id = "resp_" + randomUUID();
  const events = [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      item: approval
        ? {
            type: "function_call",
            name: "exec_command",
            call_id: "call_" + randomUUID(),
            arguments: JSON.stringify({
              cmd: "echo MW_APPROVAL_TEST",
              sandbox_permissions: "require_escalated",
              justification: "MultiWork harmless approval test",
            }),
          }
        : {
            type: "message",
            id: "msg_" + randomUUID(),
            role: "assistant",
            content: [{ type: "output_text", text: "MW_TEST_PASS" }],
          },
    },
    {
      type: "response.completed",
      response: {
        id,
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    },
  ];
  pending.writeHead(200, { "content-type": "text/event-stream" });
  pending.end(
    events
      .map((e) => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n")
      .join(""),
  );
  pending = undefined;
}
async function port(server: ReturnType<typeof createServer>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const a = server.address();
  assert.ok(a && typeof a === "object");
  return a.port;
}
const placeholder = createServer(),
  hubPort = await port(placeholder);
await new Promise<void>((r) => placeholder.close(() => r()));
const embedded = direct || process.env.MW_EMBEDDED === "1";
const temp = createServer(),
  enginePort = await port(temp);
await new Promise<void>((r) => temp.close(() => r()));
const endpoint = "ws://127.0.0.1:" + enginePort;
const env = {
  ...(windows
    ? {
        SystemRoot: process.env.SystemRoot,
        TEMP: dir,
        TMP: dir,
        USERPROFILE: dir,
        LOCALAPPDATA: dir,
        APPDATA: dir,
      }
    : {}),
  ...(local
    ? { MULTIWORK_LOCAL_CONTROL: "1" }
    : direct
      ? { MULTIWORK_CODEX_WS_PORT: String(enginePort) }
      : {}),
  PATH: process.env.PATH,
  HOME: dir,
  LANG: "en_US.UTF-8",
  CODEX_HOME: home,
  HAPI_HOME: hubHome,
  HAPI_LISTEN_HOST: "127.0.0.1",
  HAPI_LISTEN_PORT: String(hubPort),
  HAPI_API_URL: "http://127.0.0.1:" + hubPort,
  HAPI_ANDROID_PUSH: "off",
  HAPI_IOS_PUSH: "off",
  HAPI_DISABLE_PEER_TOOLS: "1",
  MULTIWORK_HAPI_BIN: exe,
  MULTIWORK_CODEX_SOCKET: sock,
  MULTIWORK_DEVICE_HOME: join(dir, "device"),
  MULTIWORK_BROWSER_TEST: "1",
  DOTNET_BUNDLE_EXTRACT_BASE_DIR: dir,
};
function child(cmd: string, args: string[]) {
  const p = spawn(cmd, args, { cwd: work, env });
  children.unshift(p);
  p.on("error", () => console.error("spawn failed", cmd));
  p.stdout.resume();
  p.stderr.resume();
  return p;
}
const browser = await chromium.launch({
  channel: windows ? "msedge" : "chrome",
});
let ws: WebSocket | undefined;
let cleanup = async () => {};
try {
  const serverPort = await port(model);
  writeFileSync(
    join(home, "config.toml"),
    `model="test"
model_provider="localtest"
sandbox_mode="read-only"
approval_policy="on-request"
check_for_update_on_startup=false
[model_providers.localtest]
name="Local test fixture"
base_url="http://127.0.0.1:${serverPort}/v1"
wire_api="responses"
requires_openai_auth=false
supports_websockets=false
[analytics]
enabled=false
`,
  );
  const engine = child(process.env.MW_CODEX_EXE || "codex", [
    "app-server",
    "--listen",
    local ? "unix://" + sock : direct ? endpoint : "unix://" + sock,
  ]);
  if (local) {
    engine.stderr.pipe(process.stderr);
    engine.stdout.pipe(process.stdout);
    if (windows) {
      await wait(2200);
      console.log(
        "Private test endpoint",
        engine.exitCode,
        readdirSync(home, { recursive: true }).filter((x) =>
          String(x).includes("sock"),
        ),
      );
      assert.equal(engine.exitCode, null);
    }
  }
  if (!direct) child(exe, ["hub"]);
  await until(
    async () =>
      local
        ? windows || existsSync(sock)
        : direct
          ? fetch(endpoint.replace("ws:", "http:") + "/health").then(
              () => true,
              () => false,
            )
          : existsSync(sock) && existsSync(join(hubHome, "settings.json")),
    "runtime",
  );
  const socket = new EventEmitter();
  let send: (text: string) => void;
  if (local && (windows || process.env.MW_OWNER === "1")) {
    const owner = child("dotnet", [
      resolve("tests/socket-owner/bin/Release/net10.0/Owner.dll"),
      sock,
    ]);
    owner.stderr.pipe(process.stderr);
    const lines = createInterface({ input: owner.stdout });
    lines.on("line", (line) =>
      line === "ready" ? socket.emit("open") : socket.emit("message", line),
    );
    owner.on("exit", () => socket.emit("exit"));
    send = (text) => owner.stdin.write(text + "\n");
    await Promise.race([
      once(socket, "open"),
      once(socket, "exit").then(() => {
        throw Error("Test owner exited");
      }),
    ]);
  } else {
    const client = new WebSocket(
      local || !direct ? "ws+unix://" + sock + ":/" : endpoint,
    );
    ws = client;
    client.on("message", (m) => socket.emit("message", m));
    send = (text) => client.send(text);
    await once(client, "open");
  }
  let seq = 0;
  const replies = new Map<number, (message: any) => void>();
  let completed = 0;
  socket.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (local && msg.method?.includes("requestApproval"))
      console.log("Owner approval", msg.method, msg.params.availableDecisions);
    if (msg.method === "turn/completed") completed++;
    replies.get(msg.id)?.(msg);
  });
  function rpc(method: string, params: unknown): Promise<any> {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error(method + " timeout")),
        15000,
      );
      replies.set(id, (msg) => {
        clearTimeout(timeout);
        replies.delete(id);
        msg.error ? reject(Error(msg.error.message)) : resolve(msg.result);
      });
      send(JSON.stringify({ id, method, params }));
    });
  }
  await rpc("initialize", {
    clientInfo: { name: "multiwork_test", version: "1" },
    capabilities: { experimentalApi: true },
  });
  send(JSON.stringify({ method: "initialized" }));
  const threadId = (await rpc("thread/start", { cwd: work })).thread.id;
  const turn = () =>
    rpc("turn/start", {
      threadId,
      input: [{ type: "text", text: "Local integration probe" }],
    });
  await turn();
  await until(() => !!pending, "active native turn");
  console.log("Original Codex turn in progress");
  const hubToken = direct
    ? "unused"
    : JSON.parse(readFileSync(join(hubHome, "settings.json"), "utf8"))
        .cliApiToken;
  const key = randomBytes(32).toString("hex");
  const read = direct ? async () => [] : hapi(env.HAPI_API_URL, hubToken);
  const app = createApp({
    key,
    read,
    interval: 500,
    readMesh: async () => [
      {
        id: "node01",
        name: "Test Host",
        url: "https://mesh.example/?node=node01&viewmode=11",
        connected: true,
      },
    ],
  });
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const ingress = await gateway(app, "127.0.0.1", dir, 0);
  cleanup = async () => {
    await ingress.close();
    await app.close();
  };
  const admin = await (
    await browser.newContext({
      viewport: { width: windows ? 820 : 390, height: 844 },
      hasTouch: true,
    })
  ).newPage();
  admin.setDefaultTimeout(12000);
  await admin.goto(base);
  await admin.getByLabel("访问密钥").fill(key);
  await admin.getByRole("button", { name: "登录" }).click();
  await admin.getByText("添加电脑").click();
  const code = (await admin.getByLabel("配对码").inputValue()).split("#")[1];
  if (embedded) {
    env.HAPI_HOME = join(dir, "clean");
    env.MULTIWORK_HAPI_BIN = "";
  }
  const agent = child(
    resolve(
      windows
        ? "artifacts/win-x64/MultiWork.exe"
        : "artifacts/osx-arm64/MultiWork",
    ),
    [],
  );
  let output = "";
  agent.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  agent.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  function waitFor(label: string) {
    return until(() => {
      if (agent.exitCode !== null)
        throw Error("Helper exited: " + agent.exitCode);
      return output.includes(label);
    }, label);
  }
  try {
    agent.stdin.write(
      ingress.origin +
        "#" +
        code +
        "#" +
        ingress.fingerprint +
        "\nPaired Mac\nn\ny\n",
    );
    if (local) agent.stdin.write("y\n");
    if (!embedded) agent.stdin.write("y\n");
    await waitFor("仅连接指定编号");
    agent.stdin.write("1\n");
    await waitFor("已附加第");
    agent.stdin.write("a\ny\n123456789\ny\n");
    await waitFor("连接正常");
  } catch (e) {
    console.error(output.replace(/http[^\s]+/g, "[origin]"));
    throw e;
  }
  assert.equal(completed, 0);
  assert.ok((await rpc("thread/loaded/list", {})).data.includes(threadId));
  const card = admin.locator(".peer");
  await card
    .getByText(
      direct ? /Codex 原线程/ : embedded ? /内置 HAPI · 发送任务/ : /管理 work/,
    )
    .waitFor();
  assert.equal(
    await card.getByText(/AnyDesk/).getAttribute("href"),
    "anydesk:123456789",
  );
  admin.on("dialog", (d) => void d.accept());
  await card.locator("select").selectOption("node01");
  assert.match(
    (await card.getByText(/控制 Test Host/).getAttribute("href")) ?? "",
    /viewmode=11/,
  );
  if (direct) {
    const { peers } = await (
      await admin.request.get(base + "/api/v1/snapshot")
    ).json();
    const result = await admin.request.post(
      base + "/api/v1/peers/" + peers[0].id + "/message",
      {
        headers: { origin: base },
        data: {
          session: peers[0].capabilities.attached[0],
          text: "MUST_NOT_INTERRUPT",
        },
      },
    );
    assert.equal(result.status(), 502);
    assert.equal(completed, 0);
    console.log("PASS busy original thread refused follow-up");
  }
  finish();
  await until(() => completed === 1, "first turn finish");
  assert.ok(
    JSON.stringify(
      await rpc("thread/read", { threadId, includeTurns: true }),
    ).includes("MW_TEST_PASS"),
  );
  console.log(
    "PASS live attach while busy, same thread completed, provider binding",
  );
  if (embedded) {
    await card.locator(".thread summary").click();
    await card.getByText("MW_TEST_PASS").waitFor();
    await card.getByLabel("后续任务").fill("TERMINAL_CONTINUITY_PROBE");
    await card.getByText("发送至原线程").click();
    await card.getByText(direct ? /Codex 已接收/ : /HAPI 已接收/).waitFor();
  } else {
    const link = await card.getByText(/管理 work/).getAttribute("href");
    assert.ok(link);
    assert.equal(new URL(link).origin, env.HAPI_API_URL);
    const session = new URL(link).pathname.split("/").at(-1);
    const auth = await fetch(env.HAPI_API_URL + "/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken: hubToken }),
    });
    const credential = (await auth.json()).token;
    const send = await fetch(
      env.HAPI_API_URL + "/api/sessions/" + session + "/messages",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authorization: "Bearer " + credential,
        },
        body: JSON.stringify({
          text: "TERMINAL_CONTINUITY_PROBE",
          localId: randomUUID(),
        }),
      },
    );
    assert.equal(send.status, 200);
  }
  await until(() => !!pending, "HAPI follow-up");
  if (local) {
    await card.getByText(/Local integration probe/).waitFor();
    finish(true);
    await card.getByText(/echo MW_APPROVAL_TEST/).waitFor();
    await card.getByText("仅允许一次").waitFor({ timeout: 20000 });
    await card.getByText("仅允许一次").click();
    await card.getByText(/已向原进程发送决定/).waitFor();
    await until(() => !!pending, "original engine received acceptance");
    await until(
      () => sawOutput,
      "approved echo returned expected output",
      5000,
    );
    console.log(
      "PASS original process received one-time approval and returned echo output",
    );
  }
  finish();
  await until(() => completed === 2, "follow-up complete");
  assert.ok(
    JSON.stringify(
      await rpc("thread/read", { threadId, includeTurns: true }),
    ).includes("TERMINAL_CONTINUITY_PROBE"),
  );
  console.log("PASS follow-up on the original Codex thread");
  const sender = await browser.newPage();
  const url = output.match(/http:\/\/127\.0\.0\.1:\d+\/#[A-F0-9]+/)?.[0];
  assert.ok(url);
  // Only a synthetic test canvas is captured. No access to the user's screen.
  await sender.addInitScript(`(()=>{
 Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async()=>{
 const canvas=document.createElement('canvas')
 canvas.width=document.querySelectorAll("video").length?400:320;canvas.height=180
 const ctx=canvas.getContext('2d')
 setInterval(()=>{ctx.fillStyle='#2574ef';ctx.fillRect(0,0,320,180);ctx.fillStyle='#fff';ctx.fillText(String(Date.now()),10,30)},100)
 const stream=canvas.captureStream(10);
 stream.getVideoTracks()[0].getSettings=()=>({displaySurface:'monitor'});
 return stream
 }})
 })()`);
  await sender.goto(url);
  await sender.getByText("选择要共享的画面").click();
  await admin.getByText("查看共享屏幕").click();
  await admin.waitForFunction(
    () =>
      document.querySelector<HTMLImageElement>(".screen img")?.naturalWidth ===
      320,
    undefined,
    { timeout: 15000 },
  );
  sender.on("dialog", (d) => void d.accept());
  await sender.getByText("添加屏幕").click();
  await sender.getByLabel("画面 1 对应显示器").selectOption("0");
  await sender.getByLabel("画面 2 对应显示器").selectOption("1");
  await sender.getByText("允许控制 10 分钟").click();
  await admin.getByText(/已授权控制/).waitFor();
  await admin.locator(".screen img").tap();
  await waitFor("TEST input tap");
  await admin.getByLabel("远程文字").fill("触控测试");
  await admin.getByText("输入文字", { exact: true }).click();
  await waitFor("TEST input text");
  await admin.getByRole("button", { name: "画面 2" }).click();
  await admin.waitForFunction(
    () =>
      document.querySelector<HTMLImageElement>(".screen img")?.naturalWidth ===
      400,
  );
  await admin.getByText(/已授权控制/).waitFor();
  const box = (await admin.locator(".screen img").boundingBox())!;
  await admin.mouse.move(box.x + 10, box.y + 10);
  await admin.mouse.down();
  await admin.mouse.move(box.x + 100, box.y + 65);
  await admin.mouse.up();
  await waitFor("TEST input drag display 2");
  await admin.getByText("下滚", { exact: true }).click();
  await waitFor("TEST input wheel display 2");
  await admin.getByLabel("快捷键").selectOption("copy");
  await waitFor("TEST input shortcut copy");
  console.log("PASS multi-screen drag, wheel, shortcut");
  await sender.getByText("撤销控制", { exact: true }).click();
  await admin.getByLabel("远程文字").waitFor({ state: "detached" });
  console.log(
    "PASS touch viewer, opt-in input, local revoke (simulated native sink)",
  );
  await sender.getByText("停止共享").click();
  await admin.locator(".screen img").waitFor({ state: "detached" });
  console.log(
    "PASS two browser contexts, actual HTTPS image transfer and local stop",
  );
  const done = once(agent, "exit");
  if (direct) {
    const { peers } = await (
      await admin.request.get(base + "/api/v1/snapshot")
    ).json();
    const result = await admin.request.post(
      base + "/api/v1/peers/" + peers[0].id + "/revoke",
      { headers: { origin: base } },
    );
    assert.equal(result.status(), 204);
  } else agent.kill("SIGTERM");
  await done;
  assert.equal(engine.exitCode, null);
  await turn();
  await until(() => !!pending, "native owner can send after detach");
  finish();
  await until(() => completed === 3, "third turn finish");
  console.log("PASS original engine, socket and thread usable after detach");
} finally {
  ws?.close();
  for (const p of children)
    if (p.exitCode === null && p.signalCode === null) p.kill();
  model.closeAllConnections();
  model.close();
  await browser.close();
  await cleanup();
  await wait(400);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
