import type { FastifyInstance } from "fastify";
import { z } from "zod";

// Volatile, single viewer. Each grant belongs to the current local sharing page.
const input = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("tap"),
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal("text"),
      text: z
        .string()
        .min(1)
        .max(160)
        .regex(/^[^\p{Cc}]+$/u),
    })
    .strict(),
  z.object({ kind: z.literal("enter") }).strict(),
  z.object({ kind: z.literal("backspace") }).strict(),
]);
type Share = {
  id: string;
  sourceAt: number;
  viewerAt?: number;
  viewer?: string;
  frame?: string;
  revision: number;
  grant?: string;
  pending?: { at: number; event: z.infer<typeof input> };
};
const request = z.object({
  action: z.enum(["start", "update", "stop"]),
  id: z.string().uuid(),
  grant: z.string().uuid().optional(),
  frame: z
    .string()
    .max(480000)
    .regex(/^\/9j\/[a-zA-Z0-9+/]*={0,2}$/)
    .optional(),
});
export function desktop(
  app: FastifyInstance,
  authenticate: (authorization?: string) => string | undefined,
  notify: () => void,
) {
  const shares = new Map<string, Share>();
  function close(peer: string) {
    if (shares.delete(peer)) notify();
  }
  function current(peer: string) {
    const s = shares.get(peer);
    if (
      s &&
      (Date.now() - s.sourceAt > 10000 ||
        (s.viewerAt && Date.now() - s.viewerAt > 10000))
    ) {
      close(peer);
      return;
    }
    return s;
  }
  const timer = setInterval(() => {
    for (const peer of shares.keys()) current(peer);
  }, 2000);
  app.addHook("onClose", async () => {
    clearInterval(timer);
    shares.clear();
  });
  app.post("/agent/share", { bodyLimit: 500000 }, async (req, res) => {
    const peer = authenticate(req.headers.authorization);
    if (!peer) return res.code(401).send();
    const data = request.safeParse(req.body);
    if (!data.success) return res.code(400).send();
    const m = data.data;
    const s = current(peer);
    if (m.action === "start") {
      if (s) return res.code(409).send();
      shares.set(peer, { id: m.id, sourceAt: Date.now(), revision: 0 });
      notify();
      return { viewing: false };
    }
    if (!s || s.id !== m.id) return res.code(410).send();
    if (m.action === "stop") {
      close(peer);
      return { ok: true };
    }
    s.sourceAt = Date.now();
    if (s.viewer && m.frame) {
      s.frame = m.frame;
      s.revision++;
    }
    if (s.grant !== m.grant) s.pending = undefined;
    s.grant = s.viewer && m.frame ? m.grant : undefined;
    const event =
      s.grant && s.pending && Date.now() - s.pending.at < 1400
        ? s.pending.event
        : undefined;
    s.pending = undefined;
    return { viewing: !!s.viewer, event };
  });
  const viewer = z.object({
    action: z.enum(["read", "stop", "input"]),
    event: input.optional(),
    viewer: z.string().uuid(),
    revision: z.number().int(),
  });
  app.post<{ Params: { peer: string } }>(
    "/api/v1/desktop/:peer",
    async (req, res) => {
      const peer = req.params.peer;
      const s = current(peer);
      if (!s) return res.code(410).send();
      const data = viewer.safeParse(req.body);
      if (!data.success) return res.code(400).send();
      const m = data.data;
      if (s.viewer && m.viewer !== s.viewer) return res.code(409).send();
      if (m.action === "input") {
        if (!s.grant || !s.viewer || !s.frame || !m.event)
          return res.code(403).send();
        if (
          m.revision < 1 ||
          m.revision > s.revision ||
          s.revision - m.revision > 3 ||
          Date.now() - s.sourceAt > 1800 ||
          s.pending
        )
          return res.code(409).send();
        s.pending = { at: Date.now(), event: m.event };
        return { queued: true };
      }
      if (m.action === "stop") {
        if (!s.viewer) return res.code(403).send();
        close(peer);
        return { ok: true };
      }
      s.viewer = m.viewer;
      s.viewerAt = Date.now();
      return {
        control: !!s.grant,
        revision: s.revision,
        frame: m.revision === s.revision ? undefined : s.frame,
      };
    },
  );
  return { available: (id: string) => shares.has(id), close };
}
