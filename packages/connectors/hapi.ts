import { z } from "zod";
import type { Device } from "../contracts/index.ts";
const machines = z.object({
  machines: z.array(
    z.object({
      id: z.string(),
      metadata: z
        .object({
          host: z.string().optional(),
          platform: z.string().optional(),
        })
        .nullish(),
    }),
  ),
});
const sessions = z.object({
  sessions: z.array(
    z.object({
      id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
      active: z.boolean(),
      thinking: z.boolean().optional(),
      pendingRequestsCount: z.number().int().nonnegative().optional(),
      metadata: z
        .object({
          machineId: z.string().optional(),
          path: z.string().optional(),
          flavor: z.string().nullish(),
        })
        .nullish(),
    }),
  ),
});
export function origin(raw: string) {
  const u = new URL(raw);
  if (
    (u.protocol !== "https:" &&
      !(
        u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
      )) ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    throw Error("仅允许 HTTPS 或本机 HTTP 源地址");
  return u.origin;
}
export function normalize(raw: unknown, hosts: unknown, web: string): Device[] {
  const machinesById = new Map(
    machines.parse(hosts).machines.map((m) => [m.id, m.metadata]),
  );
  const records = sessions.parse(raw).sessions;
  const seen = new Set<string>();
  const rows: Device[] = records.flatMap((item): Device[] => {
    const meta = item.metadata;
    if (meta?.flavor !== "codex") return [];
    const machineId = meta.machineId;
    const m = machineId ? machinesById.get(machineId) : undefined;
    if (machineId) seen.add(machineId);
    const project =
      meta.path?.split(/[\\/]/).filter(Boolean).pop() || "未知项目";
    const requests = item.pendingRequestsCount;
    const status = !item.active
      ? "inactive"
      : requests
        ? "waiting"
        : item.thinking
          ? "running"
          : "connected";
    return [
      {
        id: item.id,
        machineId,
        name: m?.host || "主机 " + (machineId?.slice(-6) || "未关联"),
        os: m?.platform || "平台未知",
        project,
        agent: "Codex",
        status,
        requests,
        task: project + " · " + item.id.slice(-6),
        sessionUrl: web + "/sessions/" + encodeURIComponent(item.id),
      },
    ];
  });
  for (const [id, m] of machinesById)
    if (!seen.has(id))
      rows.push({
        id: "machine:" + id,
        machineId: id,
        name: m?.host || id.slice(-6),
        os: m?.platform || "平台未知",
        task: "未观测到 Codex 会话",
        project: "—",
        status: "unknown",
        agent: "—",
      });
  return rows;
}
export function hapi(api: string, token: string, publicUrl = api) {
  const base = origin(api),
    web = origin(publicUrl);
  let jwt = "";
  async function get(path: string, auth = false) {
    const r = await fetch(base + "/api/" + path, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      ...(auth
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ accessToken: token }),
          }
        : { headers: { authorization: "Bearer " + jwt } }),
    });
    if (r.status === 401 || r.status === 403) {
      jwt = "";
      throw Error("auth");
    }
    if (!r.ok) throw Error("hub");
    return r.json();
  }
  async function read() {
    if (!jwt)
      jwt = z
        .object({ token: z.string().min(1) })
        .parse(await get("auth", true)).token;
    const [items, hosts] = await Promise.all([
      get("sessions"),
      get("machines"),
    ]);
    return normalize(items, hosts, web);
  }
  // Treat upstream SSE as invalidation only. Never relay its raw payloads.
  async function events(signal: AbortSignal, wake: () => void) {
    if (!jwt) return;
    const stream = await fetch(
      base + "/api/events?all=true&visibility=hidden",
      {
        headers: {
          authorization: "Bearer " + jwt,
          accept: "text/event-stream",
        },
        redirect: "error",
        signal,
      },
    );
    if (
      !stream.ok ||
      !stream.body ||
      !stream.headers.get("content-type")?.includes("text/event-stream")
    ) {
      await stream.body?.cancel();
      return;
    }
    const reader = stream.body.getReader();
    try {
      while (!signal.aborted) {
        const result = await reader.read();
        if (result.done) break;
        wake();
      }
    } finally {
      reader.releaseLock();
    }
  }
  return Object.assign(read, { events });
}
