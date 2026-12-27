import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";

export const reports = z.object({
  replies: z
    .array(
      z.object({
        id: z.string().uuid(),
        reply: z.string().max(2001).nullable(),
        history: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              text: z.string().max(2000),
            }),
          )
          .max(16)
          .optional(),
        activity: z.string().max(64).nullish(),
        pending: z
          .array(
            z.object({
              ticket: z.string().uuid(),
              decline: z.boolean(),
              command: z.string().min(1).max(3000),
              cwd: z.string().min(1).max(512),
              reason: z.string().max(500),
            }),
          )
          .max(3)
          .optional(),
      }),
    )
    .max(8)
    .optional(),
  ack: z.object({ id: z.string().uuid(), accepted: z.boolean() }).nullish(),
});
type Pending = {
  id: string;
  session: string;
  text?: string;
  queue?: true;
  ticket?: string;
  decision?: "accept" | "decline";
  taken: boolean;
  finish: (code: number) => void;
};
export function threads(
  app: FastifyInstance,
  canSend: (peer: string, session: string, queue?: boolean) => boolean,
) {
  const pending = new Map<string, Pending>();
  const latest = new Map<
    string,
    { at: number; rows: z.infer<typeof reports>["replies"] }
  >();
  function remove(peer: string) {
    latest.delete(peer);
    pending.get(peer)?.finish(410);
  }
  const timer = setInterval(() => {
    for (const [id, item] of latest)
      if (Date.now() - item.at > 20000) remove(id);
  }, 3000);
  app.addHook("onClose", async () => {
    clearInterval(timer);
    for (const p of pending.values()) p.finish(503);
    latest.clear();
  });
  app.get<{ Params: { peer: string } }>(
    "/api/v1/peers/:peer/replies",
    async (req, res) => {
      const item = latest.get(req.params.peer);
      if (!item || Date.now() - item.at > 20000) return res.code(410).send();
      return { replies: item.rows };
    },
  );
  app.post<{ Params: { peer: string } }>(
    "/api/v1/peers/:peer/message",
    async (req, res) => {
      const peer = req.params.peer;
      const session = z.string().uuid();
      const body = z
        .union([
          z
            .object({
              session,
              text: z.string().trim().min(1).max(4000),
              queue: z.literal(true).optional(),
            })
            .strict(),
          z
            .object({
              session,
              ticket: z.string().uuid(),
              decision: z.enum(["accept", "decline"]),
            })
            .strict(),
        ])
        .safeParse(req.body);
      if (!body.success) return res.code(400).send();
      if (
        !canSend(
          peer,
          body.data.session,
          "queue" in body.data && body.data.queue,
        )
      )
        return res.code(403).send();
      if ("ticket" in body.data) {
        const { session, ticket, decision } = body.data;
        const item = latest.get(peer);
        if (
          !item ||
          Date.now() - item.at > 10000 ||
          !item.rows?.some(
            (r) =>
              r.id === session &&
              r.pending?.some(
                (p) =>
                  p.ticket === ticket && (decision === "accept" || p.decline),
              ),
          )
        )
          return res.code(410).send();
      }
      if (pending.has(peer)) return res.code(409).send();
      const code = await new Promise<number>((resolve) => {
        const timeout = setTimeout(() => finish(504), 18000);
        function finish(status: number) {
          clearTimeout(timeout);
          pending.delete(peer);
          resolve(status);
        }
        pending.set(peer, {
          ...body.data,
          id: randomUUID(),
          taken: false,
          finish,
        });
        res.raw.once("close", () => {
          if (pending.get(peer)?.finish === finish) finish(410);
        });
      });
      return res.code(code).send();
    },
  );
  return {
    remove,
    report(peer: string, data: z.infer<typeof reports>) {
      if (data.replies?.length)
        latest.set(peer, { at: Date.now(), rows: data.replies });
      else latest.delete(peer);
      const p = pending.get(peer);
      if (!p) return;
      if (!canSend(peer, p.session, p.queue)) {
        p.finish(410);
        return;
      }
      if (p.taken) {
        if (data.ack?.id === p.id) p.finish(data.ack.accepted ? 204 : 502);
        return;
      }
      if (
        p.ticket &&
        !data.replies?.some(
          (row) =>
            row.id === p.session &&
            row.pending?.some((q) => q.ticket === p.ticket),
        )
      ) {
        p.finish(410);
        return;
      }
      p.taken = true;
      return {
        id: p.id,
        session: p.session,
        text: p.text,
        queue: p.queue,
        ticket: p.ticket,
        decision: p.decision,
      };
    },
  };
}
