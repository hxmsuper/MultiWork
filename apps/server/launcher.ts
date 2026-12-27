import { createApp } from "./app.ts";
import { randomBytes, createHash } from "node:crypto";
import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const folder = join(process.env.MULTIWORK_DEVICE_HOME!, "desktop");
const exe = process.env.MW_COMPANION_EXE!;
const instance = join(folder, "instance.json");
const ticket = join(folder, "launch.json");
const random = () => randomBytes(32).toString("hex");
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function open(port: number) {
  const key = random();
  writeFileSync(
    ticket,
    JSON.stringify({ hash: digest(key), expires: Date.now() + 90000 }),
    { mode: 0o600 },
  );
  console.log("http://127.0.0.1:" + port + "/?desktop#" + key);
}
function redeem(key: string) {
  try {
    const login = JSON.parse(readFileSync(ticket, "utf8"));
    if (login.expires < Date.now() || login.hash !== digest(key)) return false;
    unlinkSync(ticket);
    return true;
  } catch {
    return false;
  }
}
const plan = z
  .object({
    name: z.string().trim().min(1).max(80),
    code: z.string().trim().max(1024),
    origin: z.string().nullable(),
    remote: z.boolean(),
    sessions: z
      .array(z.object({ id: z.string().uuid(), send: z.boolean() }).strict())
      .max(8),
  })
  .strict();
const tool = (flag: string) =>
  promisify(execFile)(exe, [flag], {
    windowsHide: true,
    timeout: 15000,
    encoding: "utf8",
  });
let worker: ChildProcessWithoutNullStreams | undefined;
let state: Record<string, unknown> = { mode: "idle" };
function start(input: z.infer<typeof plan>) {
  const child = spawn(exe, ["--gui-agent"], { windowsHide: true });
  worker = child;
  state = { mode: "connecting" };
  child.stdin.on("error", () => {});
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    if (worker !== child || state.mode === "stopping") return;
    if (line.startsWith("@@mw")) {
      try {
        state = {
          ...JSON.parse(line.slice(4)),
          mode: "connected",
          online: true,
        };
      } catch {
        child.kill();
      }
    }
    if (line === "@@retry" || line === "@@online")
      state.online = line === "@@online";
  });
  const ended = () => {
    if (worker === child) {
      state = { mode: state.mode === "stopping" ? "idle" : "error" };
      worker = undefined;
    }
  };
  child.once("close", ended);
  child.once("error", ended);
  child.stdin.write(JSON.stringify(input) + "\n");
}
async function stop() {
  const child = worker;
  if (!child) return;
  state = { mode: "stopping" };
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => child.kill(), 3000);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    if (!child.stdin.writableEnded) child.stdin.end("stop\n");
  });
}
let closing = false;
async function quit() {
  if (closing) return;
  closing = true;
  await stop();
  process.exit(0);
}
async function main() {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  let port = 0;
  if (existsSync(instance)) {
    const previous = JSON.parse(readFileSync(instance, "utf8"));
    port = z.number().int().min(1).max(65535).parse(previous.port);
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/instance", {
        redirect: "error",
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok && (await response.text()) === previous.id)
        return open(port);
      port = 0;
    } catch {}
  }
  const id = random();
  const app = createApp({
    key: random(),
    desktopLogin: redeem,
    read: async () => [],
    peersFile: join(folder, "peers.json"),
  });
  app.get("/instance", async () => id);
  // A browser refresh can resume a running connection. A closed browser releases all grants.
  let lastSeen = Date.now();
  setInterval(() => {
    if (Date.now() - lastSeen > 180000) void quit();
  }, 5000);
  app.get("/gui/state", async () => {
    lastSeen = Date.now();
    return state;
  });
  app.get("/gui/catalog", async () =>
    JSON.parse((await tool("--gui-catalog")).stdout),
  );
  app.post("/gui/start", async (req, res) => {
    if (worker || closing) return res.code(409).send();
    const data = plan.safeParse(req.body);
    if (!data.success) return res.code(400).send();
    start(data.data);
    return state;
  });
  app.post("/gui/stop", async () => {
    await stop();
    return state;
  });
  app.post("/gui/forget", async (_, res) => {
    if (worker) return res.code(409).send();
    await tool("--forget");
    state = { mode: "idle" };
    return state;
  });
  app.post("/gui/quit", async () => {
    setTimeout(() => void quit(), 100);
    return { ok: true };
  });
  process.on("SIGTERM", () => void quit());
  process.on("SIGINT", () => void quit());
  const url = await app.listen({ host: "127.0.0.1", port });
  port = Number(new URL(url).port);
  writeFileSync(instance, JSON.stringify({ id, port }), { mode: 0o600 });
  open(port);
}
main().catch(() => process.exit(1));
