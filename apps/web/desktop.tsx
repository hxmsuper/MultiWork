import { useEffect, useRef, useState } from "react";
export function Desktop({ peer }: { peer: string }) {
  const [status, set] = useState("等待画面…");
  const [frame, image] = useState("");
  const [control, enable] = useState(false);
  const [text, edit] = useState("");
  const [note, notice] = useState("");
  const send = useRef(async (event: object) => false);
  const exit = useRef(() => {});
  useEffect(() => {
    const viewer = crypto.randomUUID();
    let closed = false,
      revision = 0,
      timer: number | undefined;
    async function signal(action: string, event?: object) {
      const r = await fetch("/api/v1/desktop/" + peer, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, viewer, revision, event }),
        signal: AbortSignal.timeout(5500),
        keepalive: action === "stop",
      });
      if (!r.ok) throw Error(String(r.status));
      return r.json();
    }
    send.current = async (event) => {
      if (closed) return false;
      try {
        await signal("input", event);
        notice("已排队，请核对画面");
        return true;
      } catch {
        notice("未确认输入，请核对画面与授权");
        return false;
      }
    };
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      void signal("stop").catch(() => {});
      enable(false);
      edit("");
      notice("");
      image("");
      set("共享已结束");
    }
    exit.current = close;
    async function read() {
      try {
        const result = await signal("read");
        if (closed) return;
        enable(!!result.control);
        set(result.control ? "已授权控制 · 点击画面定位" : "实时预览 · 只读");
        if (!result.control) {
          edit("");
          notice("");
        }
        if (result.frame) {
          image("data:image/jpeg;base64," + result.frame);

          revision = result.revision;
        }
        timer = window.setTimeout(read, 300);
      } catch (err) {
        close();
        if (err instanceof Error && err.message === "409")
          set("已有其他窗口正在查看");
      }
    }
    void read();
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      close();
    };
  }, [peer]);
  return (
    <section className="screen">
      <div className="bar">
        <b>{status}</b>
        <button
          onClick={() => {
            exit.current();
          }}
        >
          结束查看
        </button>
      </div>
      {frame && (
        <img
          alt="远程共享画面"
          src={frame}
          style={{
            maxHeight: control ? "none" : undefined,
            cursor: control ? "crosshair" : "zoom-in",
          }}
          draggable={false}
          onClick={(e) => {
            if (!control) {
              void e.currentTarget.requestFullscreen?.();
              return;
            }
            const r = e.currentTarget.getBoundingClientRect();
            void send.current({
              kind: "tap",
              x: (e.clientX - r.left) / r.width,
              y: (e.clientY - r.top) / r.height,
            });
          }}
        />
      )}
      {control && frame && (
        <div className="actions">
          <input
            aria-label="远程文字"
            value={text}
            autoComplete="off"
            placeholder="先点击远程输入框"
            maxLength={160}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            disabled={!text}
            onClick={async () => {
              if (await send.current({ kind: "text", text })) edit("");
            }}
          >
            输入文字
          </button>
          <button onClick={() => void send.current({ kind: "backspace" })}>
            退格
          </button>
          <button onClick={() => void send.current({ kind: "enter" })}>
            回车
          </button>
          <span role="status">{note}</span>
        </div>
      )}
    </section>
  );
}
