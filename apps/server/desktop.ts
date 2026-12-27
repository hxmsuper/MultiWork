import type { FastifyInstance } from "fastify";
import { z } from "zod";

// Volatile read-only preview. No recording, arbitrary operations or input channel.
type Share = {
  id: string;
  sourceAt: number;
  viewerAt?: number;
  viewer?: string;
  frame?: string;
  revision: number;
};
const request = z.object({
  action: z.enum(["start", "update", "stop"]),
  id: z.string().uuid(),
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
    return { viewing: !!s.viewer };
  });
  const viewer = z.object({
    action: z.enum(["read", "stop"]),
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
      if (m.action === "stop") {
        if (!s.viewer) return res.code(403).send();
        close(peer);
        return { ok: true };
      }
      s.viewer = m.viewer;
      s.viewerAt = Date.now();
      return {
        revision: s.revision,
        frame: m.revision === s.revision ? undefined : s.frame,
      };
    },
  );
  return { available: (id: string) => shares.has(id), close };
}
