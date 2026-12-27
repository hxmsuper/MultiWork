import { gzipSync } from "node:zlib";
import { relay } from "./relay.ts";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { seal, unseal } from "../../packages/contracts/mobile.ts";
import type { Connector } from "./tunnel.ts";

const message = z
  .object({
    id: z.string().uuid(),
    path: z
      .string()
      .regex(
        /^\/(?:mobile\/(?:join|status|leave)|api\/v1\/desktop\/[a-zA-Z0-9-]{1,80})$/,
      ),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

// The public HTTP adapter has no connection to the manager's listener.
// Only static viewer assets and one authenticated, replay-checked RPC are reachable.
export async function internetWall(
  target: FastifyInstance,
  token: string,
  connector: Connector,
  stop: () => void,
  signal: AbortSignal,
) {
  const key = Buffer.from(token, "base64url");
  const edge = Fastify({
    bodyLimit: 70000,
    requestTimeout: 8000,
    connectionTimeout: 12000,
    forceCloseConnections: true,
  });
  const seen = new Set<string>();
  const assets = new Map<string, Buffer>();
  let origin = "",
    budget = 0,
    until = 0;
  const shutdown = () => {
    origin = "";
    void edge.close();
  };
  signal.addEventListener("abort", shutdown, { once: true });
  edge.addHook("onRequest", async (req, res) => {
    res
      .header("Cache-Control", "private, no-store")
      .header("Referrer-Policy", "no-referrer")
      .header("X-Content-Type-Options", "nosniff")
      .header("Strict-Transport-Security", "max-age=3600");
    if (
      !origin ||
      signal.aborted ||
      "https://" + req.host !== origin ||
      req.headers["x-forwarded-proto"] !== "https" ||
      (req.method === "POST" && req.headers.origin !== origin)
    )
      return res.code(403).send();
    if (Date.now() > until) {
      until = Date.now() + 1000;
      budget = 0;
    }
    if (++budget > 140) return res.code(429).send();
  });
  for (const url of ["/", "/main.js", "/main.css"])
    edge.get(url, async (req, res) => {
      const result = await target.inject({
        method: "GET",
        url,
        headers: { host: new URL(origin).host },
      });
      if (result.statusCode !== 200) return res.code(410).send();
      res.type(String(result.headers["content-type"]));
      res.header(
        "Content-Security-Policy",
        String(result.headers["content-security-policy"]),
      );
      if (url !== "/" && req.headers["accept-encoding"]?.includes("gzip")) {
        if (!assets.has(url)) assets.set(url, gzipSync(result.rawPayload));
        return res
          .header("Content-Encoding", "gzip")
          .header("Vary", "Accept-Encoding")
          .send(assets.get(url));
      }
      return result.rawPayload;
    });
  edge.post("/mobile/link", async (req, res) => {
    if (typeof req.body !== "string") return res.code(400).send();
    let body;
    try {
      body = message.parse(await unseal(key, req.body));
    } catch {
      return res.code(403).send();
    }
    if (signal.aborted || !origin) return res.code(410).send();
    if (seen.has(body.id)) return res.code(409).send();
    if (seen.size >= 150000) return res.code(429).send();
    seen.add(body.id);
    const join = body.path === "/mobile/join";
    const status = body.path === "/mobile/status";
    const result = await target.inject({
      method: status ? "GET" : "POST",
      url: body.path,
      headers: {
        host: new URL(origin).host,
        origin,
        cookie: req.headers.cookie ?? "",
      },
      payload: status ? undefined : join ? { token } : (body.data ?? {}),
    });
    const cookie = result.headers["set-cookie"];
    if (cookie) res.header("Set-Cookie", cookie);
    return res.type("text/plain").send(
      await seal(key, {
        reply: body.id,
        status: result.statusCode,
        body: result.body,
      }),
    );
  });
  try {
    const useRelay = connector === relay;
    const port = useRelay
      ? 0
      : Number(new URL(await edge.listen({ host: "127.0.0.1", port: 0 })).port);
    const remote = await connector(port, signal, stop, edge);
    const valid = useRelay
      ? /^https:\/\/[a-z0-9-]{1,63}\.tunnelmole\.(net|com)$/
      : /^https:\/\/[a-z0-9-]{1,63}\.trycloudflare\.com$/;
    if (signal.aborted || !valid.test(remote)) throw Error("No trusted URL");
    origin = remote;
    return origin;
  } catch (err) {
    shutdown();
    throw err;
  }
}
