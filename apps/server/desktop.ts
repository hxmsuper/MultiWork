import type { FastifyInstance } from "fastify";
import { z } from "zod";

// Volatile, single viewer. Each grant belongs to the current local sharing page.
const slot = z.number().int().min(0).max(7);
const coord = z.number().min(0).max(1);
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
  z
    .object({
      kind: z.literal("drag"),
      x: coord,
      y: coord,
      toX: coord,
      toY: coord,
    })
    .strict(),
  z
    .object({
      kind: z.literal("wheel"),
      x: coord,
      y: coord,
      steps: z
        .number()
        .int()
        .min(-8)
        .max(8)
        .refine((v) => v !== 0),
    })
    .strict(),
  z
    .object({
      kind: z.literal("shortcut"),
      key: z.enum([
        "copy",
        "paste",
        "select",
        "undo",
        "redo",
        "find",
        "save",
        "tab",
        "backtab",
        "next",
        "previous",
      ]),
    })
    .strict(),
  z.object({ kind: z.literal("thread"), id: z.string().uuid() }).strict(),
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
  screen: number;
  count: number;
  first: number;
  target?: number;
  pending?: { at: number; event: z.infer<typeof input> };
};
const request = z.object({
  action: z.enum(["start", "update", "stop"]),
  id: z.string().uuid(),
  grant: z.string().uuid().optional(),
  screen: slot.default(0),
  count: z.number().int().min(1).max(8).default(1),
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
  selected: (peer: string, id: string) => boolean,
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
      shares.set(peer, {
        id: m.id,
        sourceAt: Date.now(),
        revision: 0,
        screen: 0,
        count: 1,
        first: 1,
      });
      notify();
      return { viewing: false };
    }
    if (!s || s.id !== m.id) return res.code(410).send();
    if (m.action === "stop") {
      close(peer);
      return { ok: true };
    }
    if (m.screen >= m.count) return res.code(400).send();
    s.sourceAt = Date.now();
    s.count = m.count;
    if (s.target !== undefined && m.screen !== s.target)
      return { viewing: true, target: s.target };
    if (s.target !== undefined && !m.frame)
      return { viewing: true, target: s.target };
    if (m.screen !== s.screen) {
      if (!m.frame || m.screen !== s.target) return res.code(409).send();
      s.first = s.revision + 1;
      s.screen = m.screen;
      s.target = undefined;
      s.pending = undefined;
    }
    if (s.viewer && m.frame) {
      s.frame = m.frame;
      s.revision++;
    }
    if (s.grant !== m.grant) {
      s.pending = undefined;
      s.first = s.revision;
    }
    s.grant = s.viewer && m.frame ? m.grant : undefined;
    const event =
      s.grant && s.pending && Date.now() - s.pending.at < 1400
        ? s.pending.event
        : undefined;
    s.pending = undefined;
    return { viewing: !!s.viewer, event };
  });
  const viewer = z.object({
    action: z.enum(["read", "stop", "input", "switch"]),
    event: input.optional(),
    screen: slot.default(0),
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
      if (m.action === "switch") {
        if (!s.viewer || m.screen >= s.count || s.target !== undefined)
          return res.code(409).send();
        if (m.screen !== s.screen) {
          s.target = m.screen;
          s.pending = undefined;
          s.grant = undefined;
        }
        return { ok: true };
      }
      if (m.action === "input") {
        if (
          s.target !== undefined ||
          m.screen !== s.screen ||
          m.revision < s.first
        )
          return res.code(409).send();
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
        if (m.event.kind === "thread" && !selected(peer, m.event.id))
          return res.code(403).send();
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
        screen: s.screen,
        count: s.count,
        control: !!s.grant,
        revision: s.revision,
        frame: m.revision === s.revision ? undefined : s.frame,
      };
    },
  );
  return { available: (id: string) => shares.has(id), close };
}
