import { relay } from "./relay.ts";
import { internetAvailable, connect, type Connector } from "./tunnel.ts";
import { internetWall } from "./internet.ts";
import { installed, tailnet } from "./tailnet.ts";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { addresses, certificate } from "./lan.ts";
import type { desktop } from "./desktop.ts";
import type { Snapshot } from "../../packages/contracts/index.ts";
type Shares = Pick<ReturnType<typeof desktop>, "register" | "release">;
type Peers = () => NonNullable<Snapshot["peers"]>;
const digits = (n: number) =>
  randomInt(10 ** n)
    .toString()
    .padStart(n, "0");

// Dedicated temporary origin. No dashboard, assistant controls, conversations or agent endpoints.
export async function openWall(
  shares: Shares,
  peers: Peers,
  host: string,
  folder: string,
  port = 4182,
  trusted?: Awaited<ReturnType<typeof tailnet>>,
  connector?: Connector,
) {
  const tls = connector ? undefined : (trusted ?? certificate(host, folder));
  const controller = new AbortController();
  const app = Fastify({
    ...(tls ? { https: { cert: tls.cert, key: tls.key } } : {}),
    bodyLimit: 49152,
    requestTimeout: 8000,
  });
  const owner = randomUUID(),
    cookie = "__Host-mww=" + randomBytes(32).toString("hex");
  let origin = "",
    token = randomBytes(32).toString("base64url"),
    code = digits(8),
    challenge = "",
    attempts = 0,
    approved = false,
    expires = Date.now() + 300000;
  let timer: NodeJS.Timeout,
    closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    controller.abort();
    clearTimeout(timer);
    shares.release(owner);
    await app.close();
  }
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void close(), Math.max(0, expires - Date.now()));
  };
  app.addHook("onRequest", async (req, res) => {
    res
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .header(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
      );
    if (closed || Date.now() >= expires) return res.code(410).send();
    if (
      "https://" + req.host !== origin ||
      ((req.method === "POST" || req.headers.origin) &&
        req.headers.origin !== origin)
    )
      return res.code(403).send();
    const path = req.url.split("?")[0];
    if (["/", "/main.js", "/main.css", "/mobile/join"].includes(path)) return;
    if (!req.headers.cookie?.split(/; */).includes(cookie))
      return res.code(401).send();
    if (!approved && path !== "/mobile/status" && path !== "/mobile/leave")
      return res.code(403).send();
  });
  app.get("/", async (_, res) =>
    res
      .type("text/html; charset=utf-8")
      .send(
        (await readFile("apps/web/index.html", "utf8")).replace(
          "<html ",
          connector
            ? '<html data-wall="true" data-internet="true" '
            : '<html data-wall="true" ',
        ),
      ),
  );
  for (const [path, type] of [
    ["/main.js", "text/javascript"],
    ["/main.css", "text/css"],
  ])
    app.get(path, async (_, res) =>
      res.type(type + "; charset=utf-8").send(await readFile("dist" + path)),
    );
  app.post<{ Body: { code?: string; token?: string } }>(
    "/mobile/join",
    async (req, res) => {
      if (!code || ++attempts > 5) return res.code(429).send();
      if (req.body?.code !== code && req.body?.token !== token)
        return res.code(403).send();
      code = token = "";
      challenge = digits(6);
      expires = Date.now() + 90000;
      schedule();
      return res
        .header(
          "Set-Cookie",
          cookie + "; Path=/; Secure; HttpOnly; SameSite=Strict",
        )
        .send({ challenge });
    },
  );
  app.get("/mobile/status", async () =>
    approved
      ? {
          approved,
          expires,
          peers: peers().map(
            ({ id, os, name, seen, sharing, approvals, running }) => ({
              id,
              os,
              name,
              seen,
              sharing,
              approvals,
              running,
            }),
          ),
        }
      : { challenge },
  );
  app.post("/mobile/leave", async (_, res) => {
    res.header(
      "Set-Cookie",
      "__Host-mww=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
    );
    setTimeout(() => void close(), 50);
    return { ok: true };
  });
  shares.register(app, owner, !!connector);
  if (connector) {
    try {
      origin = await internetWall(
        app,
        token,
        connector,
        () => void close(),
        controller.signal,
      );
      expires = Date.now() + 300000;
    } catch (err) {
      await close();
      throw err;
    }
  } else origin = await app.listen({ host, port });
  if (trusted) origin = "https://" + trusted.dns + ":" + new URL(origin).port;
  schedule();
  return {
    close,
    info: () =>
      closed
        ? undefined
        : {
            origin,
            tailnet: !!trusted,
            internet: !!connector,
            provider:
              connector === relay
                ? "Tunnelmole"
                : connector
                  ? "Cloudflare"
                  : undefined,
            fingerprint: tls?.fingerprint,
            expires,
            approved,
            qr: token && attempts <= 5 ? origin + "/#join=" + token : undefined,
            code: connector ? "" : code,
            challenge,
            locked: attempts > 5 && !challenge && !approved,
          },
    approve: (value: string) => {
      if (closed || !challenge || challenge !== value || Date.now() >= expires)
        return false;
      approved = true;
      challenge = "";
      expires = Date.now() + 30 * 60000;
      schedule();
      return true;
    },
  };
}
export function mobileAccess(
  app: FastifyInstance,
  shares: Shares,
  peers: Peers,
  folder: string,
) {
  let viewer: Awaited<ReturnType<typeof openWall>> | undefined,
    busy = false;
  const info = () => ({
    tailnet: installed,
    internet: true,
    cloudflare: internetAvailable(),
    addresses: addresses(),
    viewer: viewer?.info(),
  });
  app.get("/gui/mobile", async () => info());
  app.post<{
    Body: {
      host?: string;
      challenge?: string;
      action: string;
      consent?: boolean;
      provider?: string;
    };
  }>("/gui/mobile", async (req, res) => {
    if (busy) return res.code(409).send();
    busy = true;
    try {
      const { host, action, challenge } = req.body ?? {};
      if (action === "stop") {
        await viewer?.close();
        viewer = undefined;
      } else if (action === "allow" && challenge) {
        if (!viewer?.approve(challenge)) return res.code(409).send();
      } else if (
        action === "internet" &&
        req.body.consent === true &&
        (req.body.provider === "Tunnelmole" ||
          (req.body.provider === "Cloudflare" && internetAvailable())) &&
        !viewer?.info()
      ) {
        viewer = await openWall(
          shares,
          peers,
          "127.0.0.1",
          folder,
          0,
          undefined,
          req.body.provider === "Tunnelmole" ? relay : connect,
        );
      } else if (action === "tailnet" && installed && !viewer?.info()) {
        const tls = await tailnet();
        viewer = await openWall(shares, peers, tls.host, folder, 4182, tls);
      } else if (
        action === "start" &&
        host &&
        addresses().includes(host) &&
        !viewer?.info()
      )
        viewer = await openWall(shares, peers, host, folder);
      else return res.code(400).send();
      return info();
    } catch {
      return res.code(503).send();
    } finally {
      busy = false;
    }
  });
  app.addHook("onClose", async () => {
    await viewer?.close();
  });
}
