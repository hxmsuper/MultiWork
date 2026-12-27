import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Device, Snapshot } from "../../packages/contracts/index.ts";
import { origin } from "../../packages/connectors/hapi.ts";
export type Live = {
  desktopLogin?: (key: string) => boolean;
  peersFile?: string;
  meshInvite?: string;
  tls?: { cert: Buffer; key: Buffer };
  key: string;
  publicOrigin?: string;
  read: (() => Promise<Device[]>) & {
    events?: (signal: AbortSignal, wake: () => void) => Promise<void>;
  };
  readMesh?: () => Promise<NonNullable<Snapshot["mesh"]>["nodes"]>;
  interval?: number;
};
export function protect(app: FastifyInstance, config: Live) {
  if (config.key.length < 32)
    throw Error("Require a random key of at least 32 characters");
  const remote = config.publicOrigin ? origin(config.publicOrigin) : null;
  if (config.tls && !remote) throw Error("TLS requires publicOrigin");
  if (remote && !remote.startsWith("https://")) throw Error("Require HTTPS");
  const name = config.desktopLogin
    ? "mw_" + randomBytes(8).toString("hex")
    : remote
      ? "__Host-mw"
      : "mw";
  const sessions = new Map<
    string,
    { expires: number; close: Set<() => void> }
  >();
  function revoke(id: string) {
    sessions.get(id)?.close.forEach((fn) => fn());
    sessions.delete(id);
  }
  const prune = setInterval(() => {
    for (const [id, s] of sessions) if (s.expires <= Date.now()) revoke(id);
  }, 10000);
  app.addHook("onClose", async () => clearInterval(prune));
  const cookie = (v: string) =>
    name +
    "=" +
    v +
    "; Path=/; HttpOnly; SameSite=Strict" +
    (remote ? "; Secure" : "");
  let attempts = 0,
    until = 0;
  app.addHook("onRequest", async (req, res) => {
    const here = remote ?? "http://" + req.host;
    if (
      (remote && new URL(remote).host !== req.host) ||
      (!remote && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.host))
    )
      return res.code(403).send();
    if (
      req.method === "POST" &&
      !req.headers.origin &&
      ["/agent/enroll", "/agent/heartbeat", "/agent/share"].includes(req.url)
    )
      return;
    if (
      (req.method === "POST" || req.headers.origin) &&
      req.headers.origin !== here
    )
      return res.code(403).send();
    const path = req.url.split("?")[0];
    if (config.desktopLogin && path === "/instance" && req.method === "GET")
      return;
    if (["/", "/main.js", "/main.css", "/login"].includes(path)) return;
    const id =
      req.headers.cookie
        ?.split(/; */)
        .find((x) => x.startsWith(name + "="))
        ?.slice(name.length + 1) ?? "";
    const session = sessions.get(id);
    if (!session || session.expires <= Date.now()) return res.code(401).send();
    if (path === "/logout" && req.method === "POST") {
      revoke(id);
      return res
        .header("Set-Cookie", cookie("") + "; Max-Age=0")
        .code(204)
        .send();
    }
    if (path === "/api/v1/events") {
      const close = () => res.raw.end();
      session.close.add(close);
      res.raw.on("close", () => session.close.delete(close));
    }
  });
  app.post<{ Body: { key: string } }>("/login", async (req, res) => {
    if (Date.now() > until) {
      attempts = 0;
      until = Date.now() + 60000;
    }
    if (++attempts > 15) return res.code(429).send();
    const input = Buffer.from(
      typeof req.body?.key === "string" ? req.body.key : "",
    );
    const key = Buffer.from(config.key);
    if (
      config.desktopLogin
        ? !config.desktopLogin(input.toString())
        : input.length !== key.length || !timingSafeEqual(input, key)
    )
      return res.code(401).send();
    const id = randomBytes(32).toString("hex");
    sessions.set(id, { expires: Date.now() + 8 * 3600000, close: new Set() });
    return res.header("Set-Cookie", cookie(id)).code(204).send();
  });
  app.post("/logout", async () => {});
}
export function watch(
  app: FastifyInstance,
  config: Live,
  update: (patch: Partial<Snapshot>) => void,
) {
  const stop = new AbortController();
  const signal = stop.signal;
  const timers = new Set<NodeJS.Timeout>();
  function later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      timers.delete(t);
      if (!signal.aborted) fn();
    }, ms);
    timers.add(t);
    return t;
  }
  let timer: NodeJS.Timeout | undefined;
  let queued = false,
    refreshing = false,
    dirty = false,
    streaming = false;
  function wake() {
    if (signal.aborted) return;
    dirty = true;
    if (refreshing || queued) return;
    queued = true;
    if (timer) {
      clearTimeout(timer);
      timers.delete(timer);
    }
    timer = later(refresh, 200);
  }
  function subscribe() {
    if (streaming || !config.read.events || signal.aborted) return;
    streaming = true;
    config.read
      .events(signal, wake)
      .catch(() => {})
      .finally(() => {
        if (!signal.aborted)
          later(() => {
            streaming = false;
            subscribe();
          }, 10000);
      });
  }
  async function refresh() {
    if (refreshing || signal.aborted) return;
    queued = false;
    refreshing = true;
    dirty = false;
    try {
      const devices = await config.read();
      if (!signal.aborted) {
        update({
          devices,
          observedAt: Date.now(),
          online: true,
          issue: undefined,
        });
        subscribe();
      }
    } catch (err) {
      if (!signal.aborted)
        update({
          online: false,
          issue:
            err instanceof Error && err.message === "auth"
              ? "HAPI 认证失败"
              : "HAPI 暂不可用",
        });
    } finally {
      refreshing = false;
      if (!signal.aborted)
        timer = later(refresh, dirty ? 200 : (config.interval ?? 3000));
    }
  }
  async function loadMesh() {
    if (!config.readMesh) return;
    try {
      const nodes = await config.readMesh();
      if (!signal.aborted) update({ mesh: { online: true, nodes } });
    } catch {
      if (!signal.aborted) update({ mesh: { online: false, nodes: [] } });
    }
    if (!signal.aborted) later(loadMesh, 30000);
  }
  app.addHook("onClose", async () => {
    stop.abort();
    timers.forEach((t) => clearTimeout(t));
  });
  void refresh();
  void loadMesh();
}
