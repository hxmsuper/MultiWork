const nonce = location.hash.slice(1);
history.replaceState(null, "", "/");
const start = document.querySelector("#start"),
  stop = document.querySelector("#stop"),
  statusLabel = document.querySelector("#status"),
  preview = document.querySelector("video");
let active;
const allow = document.querySelector("#grant"),
  deny = document.querySelector("#deny");
function monitor(session) {
  const track = session?.stream.getVideoTracks()[0];
  return (
    !!track &&
    track.readyState === "live" &&
    !track.muted &&
    track.getSettings().displaySurface === "monitor"
  );
}
function revoke() {
  if (!active?.ticket) return;
  active.ticket = undefined;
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
    !monitor(s) ||
    s.ticket ||
    !confirm("允许当前查看者在整台电脑点击和输入文字，最长 10 分钟？")
  )
    return;
  allow.disabled = true;
  try {
    const { ticket } = await signal("allow", s.id);
    if (active !== s) return;
    s.ticket = ticket;
    s.limit = setTimeout(revoke, 600000);
    deny.disabled = false;
  } catch {
    alert("仅支持单显示器，请检查系统辅助功能权限。");
  }
};
async function signal(action, id, frame, event) {
  const r = await fetch("/signal", {
    method: "POST",
    headers: { "X-Local-Share": nonce, "Content-Type": "application/json" },
    body: JSON.stringify({ action, id, frame, event, grant: active?.ticket }),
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
    session.stream.getTracks().forEach((t) => t.stop());
    session.canvas.width = 0;
    void signal("stop", session.id).catch(() => {});
  }
  preview.srcObject = null;
  start.disabled = false;
  stop.disabled = true;
  statusLabel.textContent = message;
}
stop.onclick = () => end("共享已停止");
window.addEventListener("pagehide", stop.onclick);
function jpeg(session) {
  const canvas = session.canvas;
  const { videoWidth: w, videoHeight: h } = preview;
  if (!w || !h || session.stream.getVideoTracks()[0].muted) return;
  let scale = Math.min(1, 1600 / w, 1000 / h);
  for (let i = 0; i < 4; i++) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas
      .getContext("2d")
      .drawImage(preview, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.78).split(",")[1];
    if (data.length <= 480000) return data;
    scale *= 0.7;
  }
  throw Error("Image too large");
}
start.onclick = async () => {
  start.disabled = true;
  let session;
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });
    session = active = {
      stream,
      id: crypto.randomUUID(),
      canvas: document.createElement("canvas"),
    };
    stream.getVideoTracks()[0].onended = () => {
      if (active === session) end("共享已停止");
    };
    preview.srcObject = stream;
    stop.disabled = false;
    statusLabel.textContent = "正在连接工作台…";
    let state = await signal("start", session.id);
    while (active === session) {
      if (session.ticket && !monitor(session)) revoke();
      allow.disabled = !state.viewing || !monitor(session) || !!session.ticket;
      statusLabel.textContent = session.ticket
        ? "正在允许远程控制 · 随时可撤销"
        : state.viewing
          ? "正在共享画面 · 仅供查看"
          : "等待已登录的工作台查看…";
      await new Promise((resolve) =>
        setTimeout(resolve, state.viewing ? 320 : 850),
      );
      if (active !== session) return;
      const ticket = session.ticket,
        at = performance.now();
      state = await signal(
        "update",
        session.id,
        state.viewing ? jpeg(session) : undefined,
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
