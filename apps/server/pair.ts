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
const stored = device.extend({ id: z.string().uuid(), hash: z.string() });
type Entry = z.infer<typeof stored>;
const activity = z.object({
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
) {
  let records: Entry[] =
    file && existsSync(file)
      ? z.array(stored).parse(JSON.parse(readFileSync(file, "utf8")))
      : [];
  const heartbeats = new Map<
    string,
    { seen: number; recent: z.infer<typeof activity>["recent"] }
  >();
  let invite: { hash: string; expires: number } | undefined;
  function publish() {
    update({
      peers: records.map(({ id, name, os }) => {
        const data = heartbeats.get(id);
        return {
          id,
          name,
          os,
          seen: data?.seen ?? 0,
          recent: data?.recent ?? null,
        };
      }),
    });
  }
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
    heartbeats.set(peer.id, { ...data.data, seen: Date.now() });
    publish();
    return res.code(204).send();
  });
  app.post<{ Params: { id: string } }>(
    "/api/v1/peers/:id/revoke",
    async (req, res) => {
      const id = req.params.id;
      save(records.filter((x) => x.id !== id));
      heartbeats.delete(id);
      return res.code(204).send();
    },
  );
}
