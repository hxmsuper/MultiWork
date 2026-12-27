const nonce = location.hash.slice(1);
history.replaceState(null, "", "/");
const start = document.querySelector("#start"),
  stop = document.querySelector("#stop"),
  statusLabel = document.querySelector("#status"),
  add = document.querySelector("#add"),
  sources = document.querySelector("#sources");
let active;
const allow = document.querySelector("#grant"),
  deny = document.querySelector("#deny");
function monitor(session) {
  return (
    !!session &&
    session.items.every(({ stream }) => {
      const track = stream.getVideoTracks()[0];
      return (
        !!track &&
        track.readyState === "live" &&
        !track.muted &&
        track.getSettings().displaySurface === "monitor"
      );
    })
  );
}
function revoke() {
  if (!active?.ticket) return;
  active.ticket = undefined;
  active.items.forEach((i) => (i.select.disabled = false));
  clearTimeout(active.limit);
  deny.disabled = true;
  void signal("deny", active.id).catch(() => {});
  statusLabel.textContent = "已撤销控制";
}
deny.onclick = revoke;
allow.onclick = async () => {
  const s = active;
  if (
    !s ||
    s.adding ||
    !monitor(s) ||
    s.ticket ||
    !confirm(
      "核对各画面对应的显示器后，允许当前查看者控制电脑及定位已选择的 Codex 会话，最长 10 分钟？",
    )
  )
    return;
  allow.disabled = true;
  try {
    const mapping = s.items.map((i) => Number(i.select.value));
    if (mapping.includes(-1) || new Set(mapping).size !== mapping.length)
      throw Error();
    const { ticket } = await signal("allow", s.id, undefined, undefined, {
      mapping,
      layout: s.layout,
    });
    if (active !== s) return;
    s.ticket = ticket;
    s.items.forEach((i) => (i.select.disabled = true));
    s.limit = setTimeout(revoke, 600000);
    deny.disabled = false;
  } catch {
    alert(
      "请核对每个画面对应的显示器，确认没有重复，并检查系统辅助功能权限。显示布局变化后请重新共享。",
    );
  }
};
async function signal(action, id, frame, event, extra = {}) {
  const r = await fetch("/signal", {
    method: "POST",
    headers: { "X-Local-Share": nonce, "Content-Type": "application/json" },
    body: JSON.stringify({
      action,
      id,
      frame,
      event,
      grant: active?.ticket,
      screen: active?.screen,
      count: active?.items.length,
      ...extra,
    }),
    keepalive: action === "stop",
    signal: AbortSignal.timeout(6500),
  });
  if (!r.ok) throw Error();
  return r.json();
}
function end(message) {
  const session = active;
  revoke();
  allow.disabled = true;
  active = null;
  if (session) {
    disconnect(session);
    session.items.forEach((i) => i.stream.getTracks().forEach((t) => t.stop()));
    session.canvas.width = 0;
    void signal("stop", session.id).catch(() => {});
  }
  add.disabled = true;
  sources.replaceChildren();
  start.disabled = false;
  stop.disabled = true;
  statusLabel.textContent = message;
}
stop.onclick = () => end("共享已停止");
window.addEventListener("pagehide", stop.onclick);
function jpeg(session, previewMode, fast, internet) {
  // Bound relayed payloads independently of direct video and LAN previews.
  const limit = internet ? (previewMode ? 20000 : 72000) : 480000;
  const { stream, preview } = session.items[session.screen];
  const canvas = session.canvas;
  const { videoWidth: w, videoHeight: h } = preview;
  if (!w || !h || stream.getVideoTracks()[0].muted) return;
  let scale = previewMode
    ? Math.min(1, 512 / w, 320 / h)
    : fast
      ? Math.min(1, 1280 / w, 720 / h)
      : Math.min(1, 1600 / w, 1000 / h);
  for (let i = 0; i < (internet ? 7 : 4); i++) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas
      .getContext("2d")
      .drawImage(preview, 0, 0, canvas.width, canvas.height);
    const data = canvas
      .toDataURL("image/jpeg", previewMode ? 0.52 : fast ? 0.65 : 0.78)
      .split(",")[1];
    if (data.length <= limit) return data;
    scale *= 0.7;
  }
  throw Error("Image too large");
}
async function capture(s) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 60, max: 60 } },
    audio: false,
    surfaceSwitching: "exclude",
  });
  try {
    if (active !== s || s.ticket) throw Error();
    if (!s.layout)
      s.layout = await signal("layout", s.id, undefined, undefined, {
        count: 1,
      });
    if (active !== s) throw Error();
    const preview = document.createElement("video");
    preview.muted = true;
    preview.autoplay = true;
    preview.playsInline = true;
    preview.srcObject = stream;
    const select = document.createElement("select");
    select.setAttribute(
      "aria-label",
      "画面 " + (s.items.length + 1) + " 对应显示器",
    );
    if (s.layout.length !== 1)
      select.add(new Option("选择对应的物理显示器", "-1"));
    s.layout.forEach((d, i) =>
      select.add(
        new Option(
          "显示器 " +
            (i + 1) +
            " · " +
            d.width +
            "×" +
            d.height +
            " (" +
            d.x +
            ", " +
            d.y +
            ")",
          String(i),
        ),
      ),
    );
    const label = document.createElement("p");
    label.textContent =
      "画面 " + (s.items.length + 1) + " · " + stream.getVideoTracks()[0].label;
    sources.append(label, select, preview);
    s.items.push({ stream, preview, select });
    stream.getVideoTracks()[0].onended = () => {
      if (active === s) end("共享已停止");
    };
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    throw err;
  }
}
add.onclick = async () => {
  const s = active;
  if (!s || s.ticket || s.items.length >= 8) return;
  add.disabled = true;
  s.adding = true;
  try {
    await capture(s);
  } catch {
  } finally {
    s.adding = false;
  }
};
function disconnect(s) {
  if (!s.video) return;
  clearInterval(s.video.pulse);
  s.video.pc.close();
  s.video.track.stop();
  s.video = undefined;
}
// The viewer never learns the local ticket. A short lived challenge binds
// input to this exact channel, display and grant, even across revoke/regrant.
function acceptInput(s, video, channel) {
  if (channel.label !== "mw-input-v1" || video.channel || s.video !== video)
    return channel.close();
  video.channel = channel;
  const screen = s.screen;
  const leases = new Map();
  const current = (ticket) =>
    active === s &&
    s.video === video &&
    screen === s.screen &&
    channel.readyState === "open" &&
    ticket &&
    ticket === s.ticket &&
    monitor(s);
  video.pulse = setInterval(() => {
    const now = performance.now();
    for (const [key, item] of leases)
      if (now - item.at > 950 || !current(item.ticket)) leases.delete(key);
    if (!current(s.ticket) || channel.bufferedAmount > 1024) return;
    const lease = crypto.randomUUID();
    leases.set(lease, { ticket: s.ticket, at: now });
    channel.send(JSON.stringify({ lease }));
  }, 250);
  channel.onclose = () => clearInterval(video.pulse);
  let busy = false;
  channel.onmessage = async ({ data }) => {
    if (typeof data !== "string" || data.length > 2048 || busy) return;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!m || !Number.isSafeInteger(m.seq) || m.seq <= 0 || screen !== m.screen)
      return;
    const item = leases.get(m.lease);
    if (!item || !current(item.ticket) || performance.now() - item.at > 950)
      return;
    busy = true;
    let ok = false;
    try {
      const result = await signal("direct", s.id, undefined, m.event, {
        rtc: { id: video.id },
        seq: m.seq,
      });
      if (
        result.event &&
        current(item.ticket) &&
        performance.now() - item.at < 950
      ) {
        await signal("input", s.id, undefined, result.event);
        ok = true;
      }
    } catch {
    } finally {
      busy = false;
      if (channel.readyState === "open")
        channel.send(JSON.stringify({ seq: m.seq, ok }));
    }
  };
}
async function answer(s, video, offer) {
  const { pc, track } = video;
  await pc.setRemoteDescription({ type: "offer", sdp: offer });
  if (active !== s || s.video !== video) return;
  const sender = pc.addTrack(track);
  const params = sender.getParameters();
  if (params.encodings?.length) {
    const encoding = params.encodings[0];
    encoding.maxFramerate = video.fps;
    encoding.maxBitrate = video.fps === 60 ? 14000000 : 8000000;
    if (video.internet) {
      // Allow small capture-clock fluctuations around 30 Hz.
      if (video.fps === 30) encoding.maxFramerate = 32;
      params.degradationPreference = "maintain-framerate";
      const { width = 1280, height = 720 } = track.getSettings();
      encoding.scaleResolutionDownBy = Math.max(
        1,
        Math.sqrt((width * height) / (1280 * 720)),
      );
      encoding.maxBitrate = video.fps === 60 ? 6500000 : 4000000;
    }
    await sender.setParameters(params).catch(() => {});
  }
  await pc.setLocalDescription(await pc.createAnswer());
  if (pc.iceGatheringState !== "complete")
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, video.turn ? 3500 : 1800);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") {
          clearTimeout(timeout);
          resolve();
        }
      };
    });
  video.answer = pc.localDescription.sdp;
}
function syncVideo(s, rtc) {
  if (s.video && s.video.id !== rtc?.id) disconnect(s);
  if (!rtc?.offer || s.video || s.failed === rtc.id) return;
  try {
    const pc = new RTCPeerConnection({ iceServers: rtc.iceServers ?? [] });
    const track = s.items[s.screen].stream.getVideoTracks()[0].clone();
    const video = (s.video = {
      id: rtc.id,
      fps: rtc.fps,
      pc,
      track,
      internet: !!rtc.iceServers,
      turn: rtc.iceServers?.length > 1,
    });
    if (video.internet)
      pc.ondatachannel = ({ channel }) => acceptInput(s, video, channel);
    const fail = () => {
      if (s.video === video) {
        s.failed = video.id;
        disconnect(s);
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") fail();
    };
    void answer(s, video, rtc.offer).catch(fail);
  } catch {
    s.failed = rtc.id;
    disconnect(s);
  }
}
// A single outstanding wait lets input arrive between heartbeats.
async function listen(s, ticket, screen) {
  if (s.waiting || !ticket) return;
  s.waiting = true;
  try {
    while (active === s && ticket === s.ticket && screen === s.screen) {
      const at = performance.now();
      const result = await signal("wait", s.id);
      if (!result.waiting) return;
      if (
        result.event &&
        active === s &&
        ticket === s.ticket &&
        screen === s.screen &&
        monitor(s) &&
        performance.now() - at < 1400
      )
        await signal("input", s.id, undefined, result.event);
    }
  } catch {
    // A normal update also delivers input if the wait failed.
  } finally {
    s.waiting = false;
  }
}
start.onclick = async () => {
  start.disabled = true;
  const session = (active = {
    items: [],
    screen: 0,
    id: crypto.randomUUID(),
    canvas: document.createElement("canvas"),
  });
  try {
    await capture(session);
    stop.disabled = false;
    statusLabel.textContent = "正在连接工作台…";
    let state = await signal("start", session.id);
    while (active === session) {
      if (session.ticket && !monitor(session)) revoke();
      if (state.target !== undefined && session.items[state.target])
        session.screen = state.target;
      syncVideo(session, state.rtc);
      if (state.wait) void listen(session, session.ticket, session.screen);
      add.disabled =
        session.adding || !!session.ticket || session.items.length >= 8;
      allow.disabled =
        session.adding ||
        !state.viewing ||
        !monitor(session) ||
        !!session.ticket;
      statusLabel.textContent = session.ticket
        ? "正在允许远程控制 · 随时可撤销"
        : state.viewing
          ? "正在共享画面 · 仅供查看"
          : "等待已登录的工作台查看…";
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          !state.viewing || state.profile === "parked"
            ? 850
            : state.profile === "preview"
              ? 1000
              : state.fast
                ? Math.max(
                    4,
                    (session.interval ?? 34) -
                      (performance.now() - (session.sent ?? 0)),
                  )
                : 240,
        ),
      );
      if (active !== session) return;
      const ticket = session.ticket,
        at = performance.now();
      const v = session.video;
      const live =
        state.rtc?.live &&
        v?.pc.connectionState === "connected" &&
        !v.track.muted;
      // Keep a fresh still for immediate fallback and geometry changes.
      const snapshot = !live || at - (session.lastImage ?? 0) > 1000;
      if (snapshot) session.lastImage = at;
      session.sent = at;
      const frame =
        snapshot && state.viewing && state.profile !== "parked"
          ? jpeg(
              session,
              state.profile === "preview",
              state.fast,
              state.internet,
            )
          : undefined;
      // Limit fast fallback to ~6 Mbit/s including base64 and one request in flight.
      if (frame)
        session.interval = Math.max(34, Math.min(650, frame.length / 750));
      state = await signal("update", session.id, frame, undefined, {
        direct: true,
        capable: typeof RTCPeerConnection === "function",
        rtc: v && {
          id: v.id,
          answer: state.rtc?.answered ? undefined : v.answer,
        },
      });
      if (
        state.event &&
        active === session &&
        monitor(session) &&
        ticket &&
        ticket === session.ticket &&
        performance.now() - at < 1400
      )
        await signal("input", session.id, undefined, state.event);
    }
  } catch {
    if (!session || active === session) end("未授权或连接已结束，请重试。");
  }
};
