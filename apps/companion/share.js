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
function jpeg(session, previewMode) {
  const { stream, preview } = session.items[session.screen];
  const canvas = session.canvas;
  const { videoWidth: w, videoHeight: h } = preview;
  if (!w || !h || stream.getVideoTracks()[0].muted) return;
  let scale = previewMode
    ? Math.min(1, 512 / w, 320 / h)
    : Math.min(1, 1600 / w, 1000 / h);
  for (let i = 0; i < 4; i++) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas
      .getContext("2d")
      .drawImage(preview, 0, 0, canvas.width, canvas.height);
    const data = canvas
      .toDataURL("image/jpeg", previewMode ? 0.52 : 0.78)
      .split(",")[1];
    if (data.length <= 480000) return data;
    scale *= 0.7;
  }
  throw Error("Image too large");
}
async function capture(s) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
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
              : 240,
        ),
      );
      if (active !== session) return;
      const ticket = session.ticket,
        at = performance.now();
      state = await signal(
        "update",
        session.id,
        state.viewing && state.profile !== "parked"
          ? jpeg(session, state.profile === "preview")
          : undefined,
      );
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
