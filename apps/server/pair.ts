import { mobileAccess } from "./mobile.ts";
import { threads, reports } from "./thread.ts";
import { desktop } from "./desktop.ts";
import { addresses, gateway } from "./lan.ts";
import type { FastifyInstance } from "fastify";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { z } from "zod";
import type { Snapshot } from "../../packages/contracts/index.ts";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const device = z.object({
  name: z.string().trim().min(1).max(80),
  os: z.enum(["Windows", "macOS", "Linux"]),
});
const stored = device.extend({
  id: z.string().uuid(),
  hash: z.string(),
  meshId: z.string().optional(),
});
type Entry = z.infer<typeof stored>;
const capabilities = z.object({
  machineId: z
    .string()
    .uuid()
    .nullish()
    .transform((x) => x ?? undefined),
  rustdesk: z
    .string()
    .regex(/^[0-9]{6,12}$/)
    .nullish()
    .transform((x) => x ?? undefined),
  direct: z.boolean().optional(),
  embedded: z.boolean().optional(),
  queued: z.array(z.string().uuid()).max(8).optional(),
  following: z.array(z.string().uuid()).max(8).optional(),
  attached: z.array(z.string().uuid()).max(8).optional(),
  codex: z
    .enum([
      "off",
      "noEndpoint",
      "notConfigured",
      "notLoaded",
      "linked",
      "failed",
      "hub",
    ])
    .optional(),
  anydesk: z
    .string()
    .regex(/^[0-9]{6,12}$/)
    .nullish()
    .transform((x) => x ?? undefined),
  mesh: z.boolean().optional(),
});
const activity = reports.extend({
  capabilities: capabilities.optional(),
  recent: z
    .array(
      z.object({
        label: z.string().regex(/^[a-f0-9]{12}$/),
        time: z.number().int().nonnegative(),
      }),
    )
    .max(8)
    .nullable(),
});
export function pairing(
  app: FastifyInstance,
  file: string | undefined,
  publicOrigin: string | undefined,
  update: (patch: Partial<Snapshot>) => void,
  meshInvite?: string,
  nodes: () => string[] = () => [],
  installed = false,
) {
  let records: Entry[] =
    file && existsSync(file)
      ? z.array(stored).parse(JSON.parse(readFileSync(file, "utf8")))
      : [];
  const heartbeats = new Map<
    string,
    { seen: number; approvals: number; running: boolean } & z.infer<
      typeof activity
    >
  >();
  const thread = threads(app, (peer, session, queue) => {
    const beat = heartbeats.get(peer);
    return (
      !!beat &&
      Date.now() - beat.seen < 20000 &&
      (queue
        ? !beat.capabilities?.embedded &&
          !!beat.capabilities?.queued?.includes(session) &&
          !!beat.capabilities?.following?.includes(session)
        : !!beat.capabilities?.embedded &&
          !!beat.capabilities.attached?.includes(session))
    );
  });
  let invite: { hash: string; expires: number } | undefined;
  const shares = desktop(
    app,
    (token) => records.find((r) => r.hash === digest(token ?? ""))?.id,
    publish,
    (peer, id) => {
      const beat = heartbeats.get(peer);
      return (
        records.some((x) => x.id === peer && x.os === "Windows") &&
        !!beat &&
        Date.now() - beat.seen < 20000 &&
        !beat.capabilities?.embedded &&
        !!beat.capabilities?.following?.includes(id)
      );
    },
  );
  function snapshot() {
    return records.map(({ id, name, os, meshId }) => {
      const data = heartbeats.get(id);
      return {
        id,
        name,
        os,
        seen: data?.seen ?? 0,
        approvals: data?.approvals,
        running: data?.running,
        recent: data?.recent ?? null,
        sharing: shares.available(id),
        meshId,
        capabilities: data?.capabilities,
      };
    });
  }
  function publish() {
    update({ peers: snapshot() });
  }
  if (installed && file && !publicOrigin)
    mobileAccess(app, shares, snapshot, file + ".tls");
  function save(next: Entry[]) {
    if (file) {
      writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
      renameSync(file + ".tmp", file);
    }
    records = next;
    publish();
  }
  publish();
  let lan: Awaited<ReturnType<typeof gateway>> | undefined;
  let opening = false;
  app.addHook("onClose", async () => {
    await lan?.close();
  });
  app.get("/api/v1/lan", async () => ({
    addresses: file && !publicOrigin ? addresses() : [],
    active: lan?.origin,
  }));
  app.post("/api/v1/lan/stop", async () => {
    invite = undefined;
    await lan?.close();
    lan = undefined;
    return { ok: true };
  });
  app.post<{ Body: { host?: string } }>("/api/v1/pairing", async (req, res) => {
    const host = req.body?.host;
    if (host) {
      if (!file || publicOrigin || opening || !addresses().includes(host))
        return res.code(400).send();
      if (lan && lan.origin !== "https://" + host + ":4181")
        return res.code(409).send();
      if (!lan) {
        opening = true;
        try {
          lan = await gateway(app, host, file + ".tls");
        } catch {
          return res.code(503).send();
        } finally {
          opening = false;
        }
      }
    }

    const code = randomBytes(18).toString("base64url");
    const expires = Date.now() + 300000;
    invite = { hash: digest(code), expires };
    return {
      code:
        (lan?.origin ?? publicOrigin ?? "http://" + req.host) +
        "#" +
        code +
        (lan ? "#" + lan.fingerprint : ""),
      expires,
      local: !publicOrigin && !lan,
    };
  });
  app.post("/agent/enroll", async (req, res) => {
    const data = device
      .extend({ code: z.string().max(64) })
      .safeParse(req.body);
    if (
      !data.success ||
      !invite ||
      invite.expires <= Date.now() ||
      digest(data.data.code) !== invite.hash
    )
      return res.code(403).send();
    invite = undefined;
    const { name, os } = data.data;
    const id = randomUUID(),
      token = randomBytes(32).toString("base64url");
    save([...records, { id, name, os, hash: digest(token) }]);
    return { id, token, invite: meshInvite };
  });
  app.post("/agent/heartbeat", async (req, res) => {
    const hash = digest(req.headers.authorization ?? "");
    const peer = records.find((x) => x.hash === hash);
    if (!peer) return res.code(401).send();
    const data = activity.safeParse(req.body);
    if (!data.success) return res.code(400).send();
    const { replies, ack, ...state } = data.data;
    const authorized =
      replies?.filter((x) => state.capabilities?.following?.includes(x.id)) ??
      [];
    const approvals = authorized.reduce(
      (n, row) =>
        n +
        (row.pending?.length || (row.activity === "waitingOnApproval" ? 1 : 0)),
      0,
    );
    const running = authorized.some((row) => row.activity === "active");
    heartbeats.set(peer.id, { ...state, seen: Date.now(), approvals, running });
    const message = thread.report(peer.id, {
      replies: authorized,
      ack,
    });
    publish();
    if (message) return message;
    return res.code(204).send();
  });
  app.post<{ Params: { id: string } }>(
    "/api/v1/peers/:id/mesh",
    async (req, res) => {
      const { id } = req.params;
      const body = z
        .object({ node: z.string().nullable() })
        .safeParse(req.body);
      if (!body.success || !records.some((x) => x.id === id))
        return res.code(400).send();
      const node = body.data.node;
      if (
        node !== null &&
        (!nodes().includes(node) ||
          !heartbeats.get(id)?.capabilities?.mesh ||
          records.some((x) => x.meshId === node && x.id !== id))
      )
        return res.code(409).send();
      save(
        records.map((x) =>
          x.id === id ? { ...x, meshId: node ?? undefined } : x,
        ),
      );
      return { ok: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/peers/:id/revoke",
    async (req, res) => {
      const id = req.params.id;
      save(records.filter((x) => x.id !== id));
      heartbeats.delete(id);
      thread.remove(id);
      shares.close(id);
      return res.code(204).send();
    },
  );
}
