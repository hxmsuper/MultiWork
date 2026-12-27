import { createHmac, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

// Only offered on approved internet walls. The coturn REST secret stays on the manager.
function validTurn(url: string) {
  const match =
    /^turns?:[a-zA-Z0-9.-]{1,253}:(\d{1,5})(\?transport=(udp|tcp))?$/.exec(url);
  return !!match && Number(match[1]) > 0 && Number(match[1]) <= 65535;
}
function internetIce(): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
  const urls = process.env.MULTIWORK_TURN_URLS?.split(",").map((v) => v.trim());
  const secret = process.env.MULTIWORK_TURN_SECRET;
  if (secret && urls?.length && urls.length <= 4 && urls.every(validTurn)) {
    const username =
      String(Math.floor(Date.now() / 1000) + 1800) + ":" + randomUUID();
    servers.push({
      urls,
      username,
      credential: createHmac("sha1", secret).update(username).digest("base64"),
    });
  }
  return servers;
}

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
function hasInput(sdp: string) {
  return /^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel\r?$/m.test(sdp);
}
// Only one video transceiver and an optional SCTP data channel. Descriptions live in the current share, never in snapshots.
function description(direction: "recvonly" | "sendonly") {
  return z
    .string()
    .max(24000)
    .startsWith("v=0")
    .refine(
      (sdp) =>
        (sdp.match(/^m=/gm) ?? []).length === (hasInput(sdp) ? 2 : 1) &&
        /^m=video \d+ UDP\/TLS\/RTP\/SAVPF /m.test(sdp) &&
        sdp.split(/\r?\n/).includes("a=" + direction),
    );
}
const offer = z
  .object({
    id: z.string().uuid(),
    fps: z.union([z.literal(30), z.literal(60)]),
    offer: description("recvonly").optional(),
    live: z.boolean(),
  })
  .strict();
type Share = {
  fast?: boolean;
  internet?: boolean;
  capable?: boolean;
  direct?: boolean;
  rtc?: z.infer<typeof offer> & { answer?: string; seq?: number };
  wake?: () => void;
  id: string;
  sourceAt: number;
  viewerAt?: number;
  viewer?: string;
  owner?: string;
  frameAt?: number;
  profile?: "preview" | "focus" | "parked";
  frame?: string;
  revision: number;
  delivered?: { revision: number; at: number }[];
  grant?: string;
  screen: number;
  count: number;
  first: number;
  target?: number;
  pending?: { at: number; event: z.infer<typeof input> };
};
const request = z.object({
  action: z.enum(["start", "update", "stop", "wait", "direct"]),
  id: z.string().uuid(),
  capable: z.boolean().optional(),
  direct: z.boolean().optional(),
  event: input.optional(),
  seq: z.number().int().positive().optional(),
  rtc: z
    .object({
      id: z.string().uuid(),
      answer: description("sendonly").optional(),
    })
    .strict()
    .optional(),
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
    shares.get(peer)?.wake?.();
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
    // RTC data arrives at the helper. Check the current viewer and local grant
    // here before returning a validated event once, never queue a second copy.
    if (m.action === "direct") {
      const rtc = s.rtc;
      if (
        !s.internet ||
        !s.direct ||
        !s.viewer ||
        !s.grant ||
        s.grant !== m.grant ||
        !m.event ||
        s.profile !== "focus" ||
        !rtc?.answer ||
        !hasInput(rtc.answer) ||
        !rtc.offer ||
        !hasInput(rtc.offer) ||
        rtc.id !== m.rtc?.id ||
        (m.event.kind === "thread" && !selected(peer, m.event.id))
      )
        return res.code(403).send();
      if (
        s.target !== undefined ||
        s.screen !== m.screen ||
        s.pending ||
        Date.now() - (s.frameAt ?? 0) > 1800 ||
        !m.seq ||
        m.seq <= (rtc.seq ?? 0)
      )
        return res.code(409).send();
      rtc.seq = m.seq;
      return { event: m.event };
    }
    if (m.action === "wait") {
      if (
        !s.grant ||
        m.grant !== s.grant ||
        s.screen !== m.screen ||
        s.profile !== "focus" ||
        s.target !== undefined ||
        s.wake
      )
        return { waiting: false };
      if (!s.pending)
        await new Promise<void>((resolve) => {
          const t = setTimeout(done, 850);
          function done() {
            clearTimeout(t);
            s!.wake = undefined;
            resolve();
          }
          s.wake = done;
        });
      if (current(peer) !== s || s.grant !== m.grant || s.screen !== m.screen)
        return { waiting: false };
      const pending = s.pending;
      s.pending = undefined;
      return {
        waiting: true,
        event:
          pending && Date.now() - pending.at < 500 ? pending.event : undefined,
      };
    }
    s.sourceAt = Date.now();
    s.capable = !!m.capable;
    s.direct = !!m.direct;
    if (!s.capable) s.rtc = undefined;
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
    const rtc = s.rtc;
    const matching = rtc && m.rtc?.id === rtc.id;
    if (rtc && matching && m.rtc?.answer && !rtc.answer)
      rtc.answer = m.rtc.answer;
    const streaming = !!(matching && rtc?.answer && rtc.live);
    if (s.viewer && (m.frame || streaming) && s.profile !== "parked") {
      s.frameAt = Date.now();
      // Repeated screenshots of an unchanged remote desktop refresh liveness
      // without invalidating the displayed image or retransmitting its bytes.
      if (
        m.frame &&
        (!s.internet ||
          s.frame !== m.frame ||
          s.grant !== m.grant ||
          s.first > s.revision)
      ) {
        s.frame = m.frame;
        s.revision++;
      }
    }
    const grant =
      s.viewer && (m.frame || streaming) && s.profile === "focus"
        ? m.grant
        : undefined;
    if (s.grant !== grant) {
      s.wake?.();
      s.pending = undefined;
      s.first = s.revision;
      s.delivered = undefined;
    }
    s.grant = grant;
    const event =
      s.grant && s.pending && Date.now() - s.pending.at < 1400
        ? s.pending.event
        : undefined;
    s.pending = undefined;
    return {
      viewing: !!s.viewer,
      ...(s.fast ? { fast: true } : {}),
      ...(s.internet ? { internet: true } : {}),
      ...(s.grant && s.capable ? { wait: true } : {}),
      rtc: rtc && {
        id: rtc.id,
        fps: rtc.fps,
        offer: matching ? undefined : rtc.offer,
        iceServers: s.internet && !matching ? internetIce() : undefined,
        live: streaming,
        answered: !!rtc.answer,
      },
      event,
      ...(s.profile !== "focus" && s.profile ? { profile: s.profile } : {}),
    };
  });
  const viewer = z.object({
    action: z.enum(["read", "stop", "input", "switch"]),
    profile: z.enum(["focus", "preview", "parked"]).default("focus"),
    fast: z.boolean().optional(),
    rtc: offer.optional(),
    event: input.optional(),
    screen: slot.default(0),
    viewer: z.string().uuid(),
    revision: z.number().int(),
  });
  function register(target: FastifyInstance, owner: string, internet = false) {
    target.post<{ Params: { peer: string } }>(
      "/api/v1/desktop/:peer",
      async (req, res) => {
        const peer = req.params.peer;
        const s = current(peer);
        if (!s) return res.code(410).send();
        const data = viewer.safeParse(req.body);
        if (!data.success) return res.code(400).send();
        const m = data.data;
        if (m.rtc?.offer && hasInput(m.rtc.offer) && (!internet || !s.direct))
          return res.code(400).send();
        if (s.viewer && (m.viewer !== s.viewer || s.owner !== owner))
          return res.code(409).send();
        if (m.action === "switch") {
          if (
            s.profile !== "focus" ||
            !s.viewer ||
            m.screen >= s.count ||
            s.target !== undefined
          )
            return res.code(409).send();
          if (m.screen !== s.screen) {
            s.wake?.();
            s.rtc = undefined;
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
          if (
            s.profile !== "focus" ||
            !s.grant ||
            !s.viewer ||
            !s.frame ||
            !m.event
          )
            return res.code(403).send();
          if (
            m.revision < 1 ||
            m.revision > s.revision ||
            // A cellular round trip can span many fast JPEG captures. Only extend
            // the revision window for a frame actually sent to this viewer recently.
            (s.revision - m.revision > 3 &&
              !(
                internet &&
                s.delivered?.some(
                  (f) => f.revision === m.revision && Date.now() - f.at < 1800,
                )
              )) ||
            Date.now() - (s.frameAt ?? 0) > 1800 ||
            s.pending
          )
            return res.code(409).send();
          if (m.event.kind === "thread" && !selected(peer, m.event.id))
            return res.code(403).send();
          s.pending = { at: Date.now(), event: m.event };
          s.wake?.();
          return { queued: true };
        }
        if (m.action === "stop") {
          if (!s.viewer) return res.code(403).send();
          close(peer);
          return { ok: true };
        }
        if (s.profile !== m.profile) {
          s.pending = undefined;
          s.grant = undefined;
          s.wake?.();
          s.rtc = undefined;
          s.profile = m.profile;
          if (m.profile === "parked") s.frame = undefined;
        }
        if (
          !m.rtc ||
          !s.capable ||
          s.target !== undefined ||
          m.screen !== s.screen ||
          s.profile !== "focus"
        )
          s.rtc = undefined;
        else if (m.rtc.id === s.rtc?.id) s.rtc.live = m.rtc.live;
        else if (m.rtc.offer && s.frame) s.rtc = { ...m.rtc, live: false };
        s.internet = internet;
        s.fast =
          !!m.fast && s.profile === "focus" && !s.rtc && s.target === undefined;
        const skipStill = internet && s.rtc?.live && !!s.rtc.answer;
        if (
          internet &&
          !skipStill &&
          s.grant &&
          s.frame &&
          m.revision !== s.revision
        ) {
          s.delivered = [
            { revision: s.revision, at: s.frameAt ?? 0 },
            ...(s.delivered ?? []).slice(0, 5),
          ];
        } else if (!s.grant) s.delivered = undefined;
        s.owner = owner;
        s.viewer = m.viewer;
        s.viewerAt = Date.now();
        return {
          ...(s.capable && s.target === undefined
            ? {
                capable: true,
                iceServers:
                  internet && !s.rtc && m.profile === "focus"
                    ? internetIce()
                    : undefined,
                direct: internet && s.direct,
                rtc: s.rtc && {
                  id: s.rtc.id,
                  answer: m.rtc?.live ? undefined : s.rtc.answer,
                },
              }
            : {}),
          screen: s.screen,
          count: s.count,
          control: !!s.grant && Date.now() - (s.frameAt ?? 0) < 1800,
          stale: !!s.frame && Date.now() - (s.frameAt ?? 0) > 3500,
          revision: s.revision,
          frame: skipStill || m.revision === s.revision ? undefined : s.frame,
        };
      },
    );
  }
  register(app, "manager");
  function release(owner: string) {
    for (const [peer, s] of shares) if (s.owner === owner) close(peer);
  }
  return {
    available: (id: string) => shares.has(id),
    close,
    register,
    release,
  };
}
