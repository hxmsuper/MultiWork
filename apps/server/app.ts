import { pairing } from "./pair.ts";
import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { initial, transition } from "../../packages/connectors/mock.ts";
import type { Action } from "../../packages/contracts/index.ts";
import { protect, watch, type Live } from "./live.ts";
import type { Snapshot } from "../../packages/contracts/index.ts";
export const createDemo = () => createApp();
export function createApp(config?: Live) {
  const app = Fastify({
    logger: false,
    ...(config?.tls ? { https: config.tls } : {}),
  });
  let state: Snapshot = config
    ? { live: true, revision: 0, online: false, observedAt: 0, devices: [] }
    : initial();
  const listeners = new Set<() => void>();
  app.addHook("onRequest", async (req, res) => {
    res
      .header("Cache-Control", "no-store")
      .header(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
      );
    if (config) return;
    if (!/^127\.0\.0\.1(:\d+)?$|^localhost(:\d+)?$/.test(req.host))
      return res.code(403).send();
    if (req.method === "POST" && req.headers.origin !== "http://" + req.host)
      return res.code(403).send();
  });
  if (config) {
    protect(app, config);
    const publish = (patch: Partial<Snapshot>) => {
      state = { ...state, ...patch, revision: state.revision + 1 };
      listeners.forEach((fn) => fn());
    };
    pairing(
      app,
      config.peersFile,
      config.publicOrigin,
      publish,
      config.meshInvite,
      () => state.mesh?.nodes.map((n) => n.id) ?? [],
      !!config.desktopLogin,
    );
    watch(app, config, publish);
  }
  for (const [url, path, type] of [
    ["/", "apps/web/index.html", "text/html"],
    ["/main.js", "dist/main.js", "text/javascript"],
    ["/main.css", "dist/main.css", "text/css"],
  ]) {
    app.get(url, async (_, res) =>
      res.type(type + "; charset=utf-8").send(await readFile(path)),
    );
  }
  app.get("/api/v1/snapshot", async () => state);
  app.get("/api/v1/events", (req, res) => {
    res.hijack();
    const stream = res.raw;
    stream.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    // Small demo snapshots replace the whole view on every connection and change.
    const emit = () =>
      stream.write(
        "id: " + state.revision + "\ndata: " + JSON.stringify(state) + "\n\n",
      );
    listeners.add(emit);
    emit();
    const timer = setInterval(() => stream.write(": alive\n\n"), 15000);
    stream.on("close", () => {
      clearInterval(timer);
      listeners.delete(emit);
    });
  });
  if (!config)
    app.post<{ Body: { action: Action; revision: number } }>(
      "/demo/action",
      async (req, res) => {
        const next =
          req.body?.revision === state.revision &&
          transition(state, req.body.action);
        if (!next) return res.code(409).send({ error: "状态已变化，请刷新" });
        state = next;
        listeners.forEach((send) => send());
        return state;
      },
    );
  return app;
}
