import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { initial, transition } from "../../packages/connectors/mock.ts";
import type { Action } from "../../packages/contracts/index.ts";
export function createDemo() {
  const app = Fastify();
  let state = initial();
  const listeners = new Set<() => void>();
  app.addHook("onRequest", async (req, res) => {
    res
      .header("Cache-Control", "no-store")
      .header(
        "Content-Security-Policy",
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      );
    if (!/^127\.0\.0\.1(:\d+)?$|^localhost(:\d+)?$/.test(req.host))
      return res.code(403).send();
    if (req.method === "POST" && req.headers.origin !== "http://" + req.host)
      return res.code(403).send();
  });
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
