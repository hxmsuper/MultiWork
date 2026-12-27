import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
export type Connector = (
  edge: FastifyInstance,
  signal: AbortSignal,
  onLost: () => void,
) => Promise<string>;

// Restricted adapter for the open Tunnelmole HTTP protocol. It dispatches only
// four viewer routes in memory. It has no destination address or port option.
const incoming = z.object({
  requestId: z.string().min(1).max(200),
  url: z.string().max(2048),
  method: z.string(),
  headers: z.record(z.string(), z.unknown()),
  body: z.string().max(95000).optional(),
});

export const relay: Connector = async (edge, signal, onLost) => {
  if (signal.aborted) throw Error("Unavailable");
  const socket = new WebSocket("wss://service.tunnelmole.com:8083", {
    handshakeTimeout: 15000,
    maxPayload: 128000,
    perMessageDeflate: false,
  });
  return new Promise<string>((resolve, reject) => {
    let host = "",
      active = 0;
    const quit = () => socket.terminate();
    const timer = setTimeout(quit, 22000);
    let alive = true;
    const heartbeat = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (!alive) return quit();
      alive = false;
      socket.ping();
    }, 20000);
    socket.on("pong", () => {
      alive = true;
    });
    signal.addEventListener("abort", quit, { once: true });
    socket.once("error", quit);
    socket.once("close", () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      signal.removeEventListener("abort", quit);
      if (!host) reject(Error("Relay unavailable"));
      else if (!signal.aborted) onLost();
    });
    socket.once("open", () =>
      socket.send(
        JSON.stringify({
          type: "initialise",
          clientId: randomBytes(16).toString("base64url"),
          connectionInfo: {
            nodeVersion: process.version,
            isCli: false,
            isNpm: false,
          },
        }),
      ),
    );
    async function respond(message: unknown) {
      const { requestId, url, method, headers, body } = incoming.parse(message);
      const send = (
        statusCode: number,
        headers: object = {},
        data: Buffer = Buffer.alloc(0),
      ) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount > 4000000) return quit();
        socket.send(
          JSON.stringify({
            type: "forwardedResponse",
            requestId,
            url,
            statusCode,
            headers,
            body: data.toString("base64"),
          }),
        );
      };
      const get =
        method === "GET" && ["/", "/main.js", "/main.css"].includes(url);
      const post = method === "POST" && url === "/mobile/link";
      if (!get && !post) return send(404);
      const h: Record<string, string> = {};
      for (const [key, value] of Object.entries(headers)) {
        const name = key.toLowerCase();
        if (
          [
            "cookie",
            "accept-encoding",
            "origin",
            "x-forwarded-proto",
            "host",
          ].includes(name) &&
          typeof value === "string"
        )
          h[name] = value;
      }
      if (h.host !== host || h["x-forwarded-proto"] !== "https")
        return send(403);
      const reply = await edge.inject({
        method: get ? "GET" : "POST",
        url,
        headers: { ...h, "content-type": "text/plain" },
        payload: post ? Buffer.from(body ?? "", "base64") : undefined,
      });
      const { connection, "keep-alive": keep, ...out } = reply.headers;
      send(reply.statusCode, out, reply.rawPayload);
    }
    socket.on("message", (raw) => {
      if (signal.aborted) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "hostnameAssigned") {
          if (
            host ||
            typeof msg.hostname !== "string" ||
            !/^[a-z0-9-]{1,63}\.tunnelmole\.(net|com)$/.test(msg.hostname)
          )
            return quit();
          host = msg.hostname;
          clearTimeout(timer);
          resolve("https://" + host);
        } else if (msg.type === "forwardedRequest" && host) {
          if (active >= 24) return quit();
          active++;
          void respond(msg)
            .catch(quit)
            .finally(() => {
              active--;
            });
        } else if (msg.type === "clientDisconnect") quit();
      } catch {
        quit();
      }
    });
  });
};
