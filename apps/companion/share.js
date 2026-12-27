const nonce = location.hash.slice(1);
history.replaceState(null, "", "/");
const start = document.querySelector("#start"),
  stop = document.querySelector("#stop"),
  statusLabel = document.querySelector("#status"),
  preview = document.querySelector("video");
let active;
async function signal(action, id, frame) {
  const r = await fetch("/signal", {
    method: "POST",
    headers: { "X-Local-Share": nonce, "Content-Type": "application/json" },
    body: JSON.stringify({ action, id, frame }),
    keepalive: action === "stop",
    signal: AbortSignal.timeout(6500),
  });
  if (!r.ok) throw Error();
  return r.json();
}
function end(message) {
  const session = active;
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
      statusLabel.textContent = state.viewing
        ? "正在共享画面 · 仅供查看"
        : "等待已登录的工作台查看…";
      await new Promise((resolve) =>
        setTimeout(resolve, state.viewing ? 320 : 850),
      );
      if (active !== session) return;
      state = await signal(
        "update",
        session.id,
        state.viewing ? jpeg(session) : undefined,
      );
    }
  } catch {
    if (!session || active === session) end("未授权或连接已结束，请重试。");
  }
};
