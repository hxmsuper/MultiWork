import { useEffect, useRef, useState } from "react";
export function Desktop({
  peer,
  threads = [],
  review,
}: {
  peer: string;
  threads?: string[];
  review?: string;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (review) panel.current?.scrollIntoView({ block: "start" });
  }, [review]);
  const [screen, display] = useState(0),
    [count, total] = useState(1);
  const start = useRef<{
    x: number;
    y: number;
    screen: number;
    id: number;
  } | null>(null);
  const change = useRef((n: number) => {});
  const wheel = useRef(0);
  function point(e: {
    currentTarget: HTMLImageElement;
    clientX: number;
    clientY: number;
  }) {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return {
      x: clamp((e.clientX - r.left) / r.width),
      y: clamp((e.clientY - r.top) / r.height),
    };
  }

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
      slot = 0,
      timer: number | undefined;
    async function signal(action: string, event?: object, target = slot) {
      const r = await fetch("/api/v1/desktop/" + peer, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          viewer,
          revision,
          event,
          screen: target,
        }),
        signal: AbortSignal.timeout(5500),
        keepalive: action === "stop",
      });
      if (!r.ok) throw Error(String(r.status));
      return r.json();
    }
    change.current = (n) => {
      start.current = null;
      void signal("switch", undefined, n).catch(() =>
        notice("切换未完成，请重试"),
      );
    };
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
        total(result.count ?? 1);
        if (!result.control || result.screen !== slot) start.current = null;
        slot = result.screen ?? 0;
        display(slot);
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
    <section ref={panel} className="screen">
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
      {review && (
        <p>
          核对会话 · {review.slice(-8)}。
          {control
            ? "请在画面中确认项目、命令和权限，再点击原窗口中的批准或拒绝。"
            : "请在原机共享页核对显示器并允许控制。打开画面不会批准请求。"}
        </p>
      )}
      {review && frame && control && threads.includes(review) && (
        <button
          onClick={() => void send.current({ kind: "thread", id: review })}
        >
          定位 Codex · {review.slice(-8)}
        </button>
      )}
      {frame && count > 1 && (
        <div className="actions">
          {Array.from({ length: count }, (_, i) => (
            <button
              key={i}
              disabled={i === screen}
              aria-pressed={i === screen}
              onClick={() => change.current(i)}
            >
              画面 {i + 1}
            </button>
          ))}
        </div>
      )}
      {frame && (
        <img
          alt="远程共享画面"
          src={frame}
          style={{
            touchAction: control ? "none" : "auto",
            maxHeight: control ? "none" : undefined,
            cursor: control ? "crosshair" : "zoom-in",
          }}
          draggable={false}
          onClick={(e) => {
            if (!control) void e.currentTarget.requestFullscreen?.();
          }}
          onPointerDown={(e) => {
            if (!control || !e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { ...point(e), screen, id: e.pointerId };
          }}
          onPointerCancel={() => (start.current = null)}
          onPointerUp={(e) => {
            const a = start.current;
            if (!control || !a || a.id !== e.pointerId || screen !== a.screen)
              return;
            start.current = null;
            const b = point(e);
            void send.current(
              Math.hypot(b.x - a.x, b.y - a.y) < 0.009
                ? { kind: "tap", x: a.x, y: a.y }
                : { kind: "drag", x: a.x, y: a.y, toX: b.x, toY: b.y },
            );
          }}
          onWheel={(e) => {
            if (
              !control ||
              !e.deltaY ||
              performance.now() - wheel.current < 350
            )
              return;
            wheel.current = performance.now();
            void send.current({
              kind: "wheel",
              ...point(e),
              steps: e.deltaY > 0 ? -3 : 3,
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
          {[3, -3].map((steps) => (
            <button
              key={steps}
              onClick={() =>
                void send.current({ kind: "wheel", steps, x: 0.5, y: 0.5 })
              }
            >
              {steps > 0 ? "上滚" : "下滚"}
            </button>
          ))}
          <select
            aria-label="快捷键"
            value=""
            onChange={(e) => {
              if (e.target.value)
                void send.current({ kind: "shortcut", key: e.target.value });
            }}
          >
            <option value="">发送快捷键…</option>
            {Object.entries({
              copy: "复制",
              paste: "粘贴",
              select: "全选",
              undo: "撤销",
              redo: "重做",
              save: "保存",
              find: "查找",
              tab: "Tab",
              backtab: "Shift+Tab",
              next: "Ctrl+Tab",
              previous: "Ctrl+Shift+Tab",
            }).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          {!review &&
            threads.map((id) => (
              <button
                key={id}
                onClick={() => void send.current({ kind: "thread", id })}
              >
                定位 Codex · {id.slice(-8)}
              </button>
            ))}
          <span role="status">{note}</span>
        </div>
      )}
    </section>
  );
}
