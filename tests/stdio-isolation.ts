// Real stdio app-server, paired workbench and browser sharing. A simulated
// Desktop owner draws the approval and handles a tap from the test input sink.
// No operating system input or capture of the physical desktop.
import { chromium } from "playwright-core";
import { companionPath } from "./companion-path.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  realpathSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createApp } from "../apps/server/app.ts";
import {
  configureModel,
  until,
  pending,
  sawOutput,
  model,
  finish,
} from "./native-model.ts";

const windows = process.platform === "win32";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "mw-stdio-")));
const home = join(dir, "codex"),
  work = join(dir, "work");
for (const path of [home, work]) mkdirSync(path, { mode: 0o700 });
const children: ChildProcess[] = [];
function launch(command: string, args: string[]) {
  const child = spawn(command, args, {
    cwd: work,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      LANG: "en_US.UTF-8",
      CODEX_HOME: home,
      HAPI_HOME: join(dir, "hapi"),
      MULTIWORK_DEVICE_HOME: join(dir, "device"),
      DOTNET_BUNDLE_EXTRACT_BASE_DIR: dir,
      MULTIWORK_CODEX_EXE: process.env.MW_CODEX_EXE,
      MULTIWORK_LOCAL_CONTROL: "1",
      MULTIWORK_BROWSER_TEST: "1",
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
    },
  });
  children.push(child);
  child.stderr.resume();
  return child;
}
async function stdio() {
  const child = launch(process.env.MW_CODEX_EXE || "codex", [
    "app-server",
    "--stdio",
  ]);
  let seq = 0;
  const replies = new Map<number, (msg: any) => void>();
  const approvals: any[] = [];
  const completed: any[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    if (!msg.method) replies.get(msg.id)?.(msg);
    if (msg.method === "item/commandExecution/requestApproval")
      approvals.push(msg);
    if (msg.method === "turn/completed") completed.push(msg.params);
  });
  const send = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + "\n");
  function rpc(method: string, params: unknown): Promise<any> {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        replies.delete(id);
        reject(Error(method + " timeout"));
      }, 10000);
      replies.set(id, (msg) => {
        clearTimeout(timeout);
        replies.delete(id);
        if (msg.error) reject(Error(msg.error.message));
        else resolve(msg.result);
      });
      send({ id, method, params });
    });
  }
  await rpc("initialize", {
    clientInfo: { name: "multiwork_test", version: "1" },
    capabilities: { experimentalApi: true },
  });
  send({ method: "initialized" });
  return { child, approvals, completed, send, rpc };
}
const key = randomBytes(32).toString("hex");
const app = createApp({ key, read: async () => [], interval: 500 });
const socket = join(home, "app-server-control", "app-server-control.sock");
try {
  await configureModel(home, true);
  const owner = await stdio();
  const pid = owner.child.pid;
  const threadId = (await owner.rpc("thread/start", { cwd: work })).thread.id;
  const input = [{ type: "text", text: "Local integration probe" }];
  const start = async () => {
    const result = await owner.rpc("turn/start", { threadId, input });
    await until(() => !!pending, "inference");
    return result.turn.id;
  };
  const first = await start();
  finish();
  await until(() => owner.completed.length === 1, "persisted turn");
  assert.equal(owner.completed[0].turn.id, first);
  const busy = await start();
  assert.ok(!existsSync(socket));
  const alreadyPending = process.argv.includes("--approval-before-pairing");
  const triggerApproval = async () => {
    finish(true);
    await until(() => owner.approvals.length === 1, "original approval");
    const request = owner.approvals[0];
    assert.equal(request.params.threadId, threadId);
    assert.equal(request.params.turnId, busy);
    assert.match(request.params.command, /echo MW_APPROVAL_TEST/);
    assert.ok(request.params.availableDecisions.includes("accept"));
    return request;
  };
  // In this case even the second process does not exist when the prompt fires.
  const prior = alreadyPending ? await triggerApproval() : undefined;
  const second = await stdio();
  const loaded = async (engine: typeof owner) =>
    (await engine.rpc("thread/loaded/list", {})).data;
  assert.deepEqual(await loaded(owner), [threadId]);
  assert.deepEqual(await loaded(second), []);
  const saved = (
    await second.rpc("thread/read", { threadId, includeTurns: true })
  ).thread;
  assert.equal(saved.id, threadId);
  assert.equal(saved.status.type, "notLoaded");
  assert.ok(JSON.stringify(saved.turns).includes("MW_TEST_PASS"));
  console.log("Independent process: saved thread status", saved.status.type);
  assert.deepEqual(await loaded(second), []);
  await assert.rejects(
    second.rpc("turn/steer", {
      threadId,
      expectedTurnId: busy,
      input: [{ type: "text", text: "Independent test message" }],
    }),
    (error: Error) => {
      console.log("Independent turn/steer:", error.message);
      return /thread.*(not found|not loaded|unknown|does not exist)|no active turn/i.test(
        error.message,
      );
    },
  );
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  let cookie = "";
  const request = (path: string, method = "GET", data?: unknown) =>
    fetch(origin + path, {
      method,
      headers: {
        origin,
        cookie,
        ...(data ? { "content-type": "application/json" } : {}),
      },
      body: JSON.stringify(data),
    });
  const login = await request("/login", "POST", { key });
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  const invite = await (await request("/api/v1/pairing", "POST")).json();
  const gui = process.argv.includes("--gui-agent");
  const helper = launch(
    process.env.MW_GUI_EXE || companionPath,
    gui ? ["--gui-agent"] : [],
  );
  let events = "";
  helper.stdout.on("data", (chunk) => {
    events += chunk.toString();
  });
  if (gui)
    helper.stdin.write(
      JSON.stringify({
        name: "Stdio GUI",
        code: invite.code,
        origin: null,
        sessions: [{ id: threadId, send: true }],
        remote: true,
      }) + "\n",
    );
  else helper.stdin.end(invite.code + "\nStdio test\nn\ny\nq1\nn\ny\n");
  const snapshot = async () =>
    (await (await request("/api/v1/snapshot")).json()).peers[0];
  await until(
    async () => (await snapshot())?.capabilities?.following?.includes(threadId),
    "explicit read permission",
  );
  const peer = await snapshot();
  assert.equal(peer.capabilities.codex, "noEndpoint");
  assert.deepEqual(peer.capabilities.attached, []);
  if (!peer.capabilities.queued?.includes(threadId)) {
    const metadata = (
      await second.rpc("thread/read", { threadId, includeTurns: false })
    ).thread;
    console.error(
      "Queue eligibility",
      events.match(/Codex 队列不可用 \[.*?\]/g),
      {
        root: metadata.parentThreadId === null,
        source: metadata.source,
        ephemeral: metadata.ephemeral,
        fixture: home,
        record: metadata.path,
      },
    );
  }
  assert.deepEqual(peer.capabilities.queued, [threadId]);
  const base = "/api/v1/peers/" + peer.id;
  const read = async () =>
    (await (await request(base + "/replies")).json()).replies[0];
  const row = await read();
  assert.equal(row.id, threadId);
  assert.equal(row.reply, "MW_TEST_PASS");
  console.log(
    "Paired history:",
    row.history.map((m: any) => m.role),
  );
  const user = { role: "user", text: input[0].text };
  assert.deepEqual(row.history, [
    user,
    { role: "assistant", text: row.reply },
    user,
  ]);
  assert.equal(owner.completed.length, 1);
  const approval = prior ?? (await triggerApproval());
  const readThread = async (client: typeof owner) =>
    (await client.rpc("thread/read", { threadId, includeTurns: true })).thread;
  const live = await readThread(owner);
  assert.equal(live.id, threadId);
  assert.equal(live.turns.at(-1).id, busy);
  assert.ok(live.status.activeFlags.includes("waitingOnApproval"));
  const copy = await readThread(second);
  assert.equal(copy.id, threadId);
  assert.equal(copy.status.type, "notLoaded");
  assert.equal(copy.status.activeFlags, undefined);
  await assert.rejects(
    second.rpc("thread/resume", { threadId }),
    /active writer/i,
  );
  const followup = "工作台排队 · next prompt";
  assert.equal(
    (
      await request(base + "/message", "POST", {
        session: threadId,
        ticket: randomUUID(),
        decision: "accept",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(base + "/message", "POST", {
        session: randomUUID(),
        text: followup,
        queue: true,
      })
    ).status,
    403,
  );
  const pendingSince = (await snapshot()).seen;
  const browser = await chromium.launch({
    channel: windows ? "msedge" : "chrome",
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    page.setDefaultTimeout(15000);
    await page.goto(origin);
    await page.getByLabel("访问密钥").fill(key);
    await page.getByRole("button", { name: "登录" }).click();
    await page.getByText("Codex 原线程 · 排队发送").tap();
    await page.locator(".thread").getByText("MW_TEST_PASS").waitFor();
    assert.equal(await page.getByText("仅允许一次").count(), 0);
    async function submit(text: string) {
      await page.getByLabel("后续任务").fill(text);
      page.once("dialog", (dialog) => dialog.accept());
      const reply = page.waitForResponse(
        (r) =>
          r.url() === origin + base + "/message" &&
          r.request().method() === "POST",
      );
      await page.getByRole("button", { name: "加入原线程队列" }).tap();
      assert.equal((await reply).status(), 204);
      await page.getByText("Codex 已确认入队，尚未确认执行。").waitFor();
    }
    await submit(followup);
    const queued = (await owner.rpc("thread/queue/list", { threadId })).data;
    assert.equal(queued.length, 1);
    assert.equal(queued[0].input[0].text, followup);
    assert.equal(owner.completed.length, 1);
    assert.equal(pending, undefined);
    await until(
      async () => (await snapshot()).seen > pendingSince,
      "heartbeat while approval pending",
    );
    assert.equal(second.approvals.length, 0);
    assert.equal((await read()).pending?.length ?? 0, 0);
    assert.deepEqual(owner.approvals, [approval]);
    console.log(
      "Approval first received",
      alreadyPending ? "before pairing" : "after pairing",
      "by the original client only",
    );
    assert.ok(
      (await readThread(owner)).status.activeFlags.includes(
        "waitingOnApproval",
      ),
    );
    await page.getByText(/如需远控审批/).waitFor();
    const shareUrl = () =>
      events.match(/http:\/\/127\.0\.0\.1:\d+\/#[A-F0-9]+/)?.[0];
    await until(() => shareUrl(), "local screen permission page");
    const sender = await browser.newPage();
    sender.setDefaultTimeout(15000);
    // Render the original approval on a synthetic 16:9 screen. Capture only
    // this canvas and never call the system screen picker in the fixture.
    await sender.addInitScript(`(({cmd,thread})=>{
        window.syntheticApproval = true;
        Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
          value: async () => {
            const canvas = document.createElement("canvas");
            canvas.width = 640;
            canvas.height = 360;
            const ctx = canvas.getContext("2d");
            setInterval(() => {
              ctx.fillStyle = "#16243b";
              ctx.fillRect(0, 0, 640, 360);
              ctx.font = "22px sans-serif";
              ctx.fillStyle = "white";
              ctx.fillText("Test approval · " + thread, 40, 62);
              ctx.fillText(cmd, 40, 136, 560);
              ctx.fillStyle = "#206548";
              ctx.fillRect(360, 216, 192, 72);
              ctx.fillStyle = "white";
              ctx.fillText("Allow once", 396, 262);
            }, 100);
            const stream = canvas.captureStream(10);
            Object.defineProperty(stream.getVideoTracks()[0], "getSettings", {
              value: () => ({ displaySurface: "monitor" }),
            });
            return stream;
          },
        });
      })(${JSON.stringify({ cmd: approval.params.command, thread: threadId.slice(-8) })})`);
    await sender.goto(shareUrl()!);
    assert.equal(await sender.evaluate("window.syntheticApproval"), true);
    await sender.getByText("选择要共享的画面").click();
    await sender.getByText("等待已登录的工作台查看…").waitFor();
    await page.getByRole("button", { name: "远控处理审批" }).tap();
    const screen = page.locator(".screen");
    await screen
      .getByText("核对会话 · " + threadId.slice(-8), { exact: false })
      .waitFor();
    await screen.getByText("实时预览 · 只读").waitFor();
    await screen.locator("img").waitFor();
    assert.equal(await screen.getByLabel("远程文字").count(), 0);
    assert.ok(!events.includes("TEST input"));
    await sender.getByLabel("画面 1 对应显示器").selectOption("0");
    sender.once("dialog", (d) => d.accept());
    await sender.getByText("允许控制 10 分钟").click();
    await screen.getByText(/已授权控制/).waitFor();
    if (windows) {
      await screen.getByText("定位 Codex · " + threadId.slice(-8)).tap();
      await until(
        () => events.includes("TEST focus thread " + threadId),
        "correct Windows thread selected",
      );
    }
    const box = await screen.locator("img").boundingBox();
    assert.ok(box);
    await page.touchscreen.tap(
      box.x + (box.width * 456) / 640,
      box.y + (box.height * 252) / 360,
    );
    const tap = () => events.match(/TEST input tap display 1 at (\d+),(\d+)/);
    await until(() => tap(), "remote tap delivered to simulated display");
    // Only a click inside the displayed Allow once button can approve the
    // isolated echo. The original owner, never the queue client, replies.
    const [, x, y] = tap()!;
    assert.ok(+x >= 360 * 3 && +x < 552 * 3 && +y >= 216 * 3 && +y < 288 * 3);
    assert.equal(owner.approvals.length, 1);
    assert.equal((events.match(/TEST input tap/g) ?? []).length, 1);
    owner.send({ id: approval.id, result: { decision: "accept" } });
    await sender.getByText("撤销控制", { exact: true }).click();
    await screen.getByText("实时预览 · 只读").waitFor();
    await sender.getByText("停止共享", { exact: true }).click();
    await screen.waitFor({ state: "detached" });
    await page.getByText(/如需远控审批/).waitFor();
    console.log(
      "PASS browser approval handoff, original owner via synthetic display, local revoke",
    );
    await until(
      () => !!pending && sawOutput,
      "original process completed test echo",
    );
    finish();
    await until(() => owner.completed.length === 2, "original task finished");
    assert.equal(owner.completed[1].turn.id, busy);
    assert.equal(owner.completed[1].turn.status, "completed");
    await until(() => !!pending, "original engine drains queued submission");
    const current = await readThread(owner);
    assert.equal(current.turns.at(-1).status, "inProgress");
    assert.ok(JSON.stringify(current.turns.at(-1).items).includes(followup));
    assert.deepEqual(
      (await owner.rpc("thread/queue/list", { threadId })).data,
      [],
    );
    finish();
    await until(() => owner.completed.length === 3, "queued turn finished");
    assert.equal(owner.completed[2].threadId, threadId);
    assert.equal(owner.completed[2].turn.id, current.turns.at(-1).id);
    assert.equal(owner.completed[2].turn.status, "completed");
    await until(
      async () => (await read()).history.length >= 6,
      "post-approval history",
    );
    const assistant = { role: "assistant", text: row.reply };
    assert.deepEqual((await read()).history, [
      ...row.history,
      assistant,
      { role: "user", text: followup },
      assistant,
    ]);
    console.log(
      "PASS queued via paired workbench while pending, original engine consumed once after approval",
    );
    const idleText = "空闲时来自工作台的消息 " + randomUUID();
    assert.equal((await readThread(owner)).status.type, "idle");
    const startedAt = Date.now();
    await submit(idleText);
    // External queue writes are polled every 10 s. Do not nudge the owner
    // with another turn/start, resume, or queue/start in this interval.
    await until(
      () => !!pending,
      "idle thread automatically takes external submission",
      26000,
    );
    const idleTurn = (await readThread(owner)).turns.at(-1);
    assert.equal(idleTurn.status, "inProgress");
    assert.ok(JSON.stringify(idleTurn.items).includes(idleText));
    assert.deepEqual(
      (await owner.rpc("thread/queue/list", { threadId })).data,
      [],
    );
    finish();
    await until(() => owner.completed.length === 4, "idle message completed");
    assert.equal(owner.completed[3].threadId, threadId);
    assert.equal(owner.completed[3].turn.id, idleTurn.id);
    assert.equal(owner.completed[3].turn.status, "completed");
    const elapsed = Date.now() - startedAt;
    await page.locator(".thread").getByText(idleText).waitFor();
    await until(
      async () => (await read()).history.length >= 8,
      "idle response reaches workbench",
    );
    assert.deepEqual((await read()).history.slice(6), [
      { role: "user", text: idleText },
      assistant,
    ]);
    assert.equal(owner.child.exitCode, null);
    console.log(
      "PASS idle thread automatically completed workbench submission once in",
      elapsed,
      "ms",
    );
  } finally {
    await browser.close();
  }
  assert.equal(
    (
      await request(base + "/message", "POST", {
        session: threadId,
        text: "Follow up",
      })
    ).status,
    403,
  );
  assert.equal((await request(base + "/revoke", "POST")).status, 204);
  assert.equal((await request(base + "/replies")).status, 410);
  assert.equal(
    (
      await request(base + "/message", "POST", {
        session: threadId,
        text: followup,
        queue: true,
      })
    ).status,
    403,
  );
  const last = await start();
  finish();
  await until(
    () => owner.completed.length === 5,
    "owner continues after revocation",
  );
  assert.equal(owner.completed[4].turn.id, last);
  assert.equal(owner.completed[4].turn.status, "completed");
  assert.equal(owner.child.exitCode, null);
  assert.equal(owner.child.pid, pid);
  assert.deepEqual(await loaded(owner), [threadId]);
  assert.deepEqual(await loaded(second), []);
  assert.ok(!existsSync(socket));
  console.log(
    "PASS isolation, read consent, original turn and PID continuity, revocation",
  );
} finally {
  await app.close();
  model.closeAllConnections();
  model.close();
  await Promise.all(
    children.map(async (c) => {
      if (!c.pid || c.exitCode !== null || c.signalCode !== null) return;
      const closed = once(c, "close");
      c.kill();
      const timer = setTimeout(() => c.kill("SIGKILL"), 3000);
      await closed;
      clearTimeout(timer);
    }),
  );
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
