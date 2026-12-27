import { internet, wallFetch } from "./connection.ts";
import { receiveVideo } from "./stream.ts";
import { useEffect, useRef, useState, useLayoutEffect } from "react";
export function Desktop({
  peer,
  threads = [],
  review,
  profile,
  select,
  zoom,
  leave,
}: {
  profile: "preview" | "focus" | "parked";
  select: () => void;
  zoom: () => void;
  leave: () => void;
  peer: string;
  threads?: string[];
  review?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [speed, choose] = useState<0 | 30 | 60>(30);
  const [instant, toggle] = useState(false);
  const [link, report] = useState("");
  const desired = useRef(speed);
  const reset = useRef(() => {});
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
    allowed: boolean;
  } | null>(null);
  const change = useRef((n: number) => {});
  const wheel = useRef(0);
  const wake = useRef(() => {});
  const mode = useRef(profile);
  const ready = useRef(false);
  const lastTap = useRef<{ at: number; x: number; y: number } | undefined>(
    undefined,
  );
  const pending = useRef<number | undefined>(undefined);
  const cancel = () => {
    clearTimeout(pending.current);
    start.current = null;
    lastTap.current = undefined;
  };
  useLayoutEffect(() => {
    mode.current = profile;
    reset.current();
    toggle(false);
    wake.current();
    ready.current = false;
    enable(false);
    edit("");
    notice("");
    if (profile === "parked") image("");
    set(profile === "focus" ? "正在切换画质…" : "预览 · 点击选中");
    return () => {
      clearTimeout(pending.current);
      start.current = null;
    };
  }, [profile]);
  function tap(
    at: { x: number; y: number },
    target: { x: number; y: number },
    sendTap: boolean,
  ) {
    const prev = lastTap.current;
    const now = performance.now();
    clearTimeout(pending.current);
    if (
      !(instant && sendTap) &&
      prev &&
      now - prev.at < 340 &&
      Math.hypot(at.x - prev.x, at.y - prev.y) < 0.06
    ) {
      cancel();
      zoom();
      return;
    }
    lastTap.current = { at: now, ...at };
    if (!sendTap) {
      select();
      return;
    }
    if (Math.hypot(at.x - target.x, at.y - target.y) >= 0.009) {
      cancel();
      void send.current({
        kind: "drag",
        x: at.x,
        y: at.y,
        toX: target.x,
        toY: target.y,
      });
    } else {
      if (instant) {
        cancel();
        void send.current({ kind: "tap", x: at.x, y: at.y });
        return;
      }
      pending.current = window.setTimeout(() => {
        if (ready.current && mode.current === "focus")
          void send.current({ kind: "tap", x: at.x, y: at.y });
      }, 350);
    }
  }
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
    let stream: ReturnType<typeof receiveVideo> | undefined,
      fallback = false;
    reset.current = () => {
      stream?.close();
      stream = undefined;
      fallback = false;
      report("");
    };
    function failed() {
      // The last still may predate the live video. Wait for a new read before accepting clicks.
      if (internet) {
        cancel();
        ready.current = false;
        enable(false);
        revision = 0;
      }
      fallback = true;
      stream = undefined;
      report("已回退 JPEG");
    }
    let closed = false,
      revision = 0,
      slot = 0,
      timer: number | undefined;
    async function signal(action: string, event?: object, target = slot) {
      const r = await wallFetch("/api/v1/desktop/" + peer, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          profile: mode.current,
          viewer,
          fast: action === "read" && mode.current === "focus" && fallback,
          rtc:
            action === "read" && mode.current === "focus"
              ? stream?.request()
              : undefined,
          revision,
          event,
          screen: target,
        }),
        signal: AbortSignal.timeout(internet ? 8500 : 5500),
        keepalive: action === "stop",
      });
      if (!r.ok) throw Error(String(r.status));
      return r.json();
    }
    change.current = (n) => {
      reset.current();
      cancel();
      ready.current = false;
      enable(false);
      edit("");
      void signal("switch", undefined, n).catch(() =>
        notice("切换未完成，请重试"),
      );
    };
    send.current = async (event) => {
      if (closed || !ready.current || mode.current !== "focus") return false;
      try {
        const sent = stream?.input(event, slot);
        if (sent) {
          if (!(await sent)) throw Error("unconfirmed");
          notice("原机已接收");
          return true;
        }
        await signal("input", event);
        notice("已排队，请核对画面");
        return true;
      } catch (e) {
        notice(
          e instanceof Error && e.message === "409"
            ? "操作已拒绝，请等画面更新后再操作"
            : "未确认输入，请核对画面与授权",
        );
        return false;
      }
    };
    function close() {
      if (closed) return;
      closed = true;
      reset.current();
      ready.current = false;
      cancel();
      clearTimeout(timer);
      void signal("stop").catch(() => {});
      enable(false);
      edit("");
      notice("");
      image("");
      set("共享已结束");
    }
    exit.current = close;
    let reading = false;
    wake.current = () => {
      if (!closed && !reading) {
        clearTimeout(timer);
        void read();
      }
    };
    async function read() {
      reading = true;
      try {
        const requested = mode.current;
        const before = stream;
        const result = await signal("read");
        if (internet && before && before !== stream && !closed) {
          timer = window.setTimeout(read, 0);
          return;
        }
        if (closed) return;
        if (requested !== mode.current) {
          timer = window.setTimeout(read, 0);
          return;
        }
        if (requested === "parked") {
          revision = 0;
          timer = window.setTimeout(read, 1500);
          return;
        }
        total(result.count ?? 1);
        if ((!result.control && ready.current) || result.screen !== slot) {
          start.current = null;
          clearTimeout(pending.current);
        }
        if (result.screen !== slot || !result.capable || result.stale)
          reset.current();
        slot = result.screen ?? 0;
        display(slot);
        if (
          internet &&
          result.direct &&
          result.control &&
          !ready.current &&
          requested === "focus"
        )
          toggle(true);
        ready.current = result.control && requested === "focus";
        enable(ready.current);
        set(
          result.stale
            ? "画面过期 · 已暂停输入"
            : requested === "preview"
              ? "预览 · 点击选中"
              : result.control
                ? "已授权控制 · 点击画面定位"
                : "实时预览 · 只读",
        );
        if (!result.control) {
          toggle(false);
          edit("");
          notice("");
        }
        if (result.frame) {
          image("data:image/jpeg;base64," + result.frame);

          revision = result.revision;
        }
        if (requested === "focus") {
          if (!desired.current || !result.capable || result.stale)
            report("JPEG");
          else if (!fallback && video.current && (internet || revision)) {
            if (!stream) {
              report("连接视频中…");
              try {
                stream = receiveVideo(
                  video.current,
                  desired.current,
                  report,
                  failed,
                  result.iceServers,
                  result.direct,
                );
              } catch {
                failed();
              }
            }
            stream?.update(result.rtc);
          }
        }
        timer = window.setTimeout(
          read,
          requested === "focus" ? (fallback ? 27 : 240) : 900,
        );
      } catch (err) {
        close();
        if (err instanceof Error && err.message === "409")
          set("已有其他窗口正在查看");
      } finally {
        reading = false;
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
            leave();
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
      {profile === "focus" && frame && count > 1 && (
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
      {!frame && <div className="placeholder">等待共享画面…</div>}
      {profile === "focus" && frame && (
        <div className="streamOptions">
          <select
            aria-label="视频目标帧率"
            value={speed}
            onChange={(e) => {
              const fps = Number(e.target.value) as 0 | 30 | 60;
              reset.current();
              desired.current = fps;
              choose(fps);
              wake.current();
            }}
          >
            <option value={30}>流畅 · 30 帧</option>
            <option value={60}>高帧 · 60 帧</option>
            <option value={0}>兼容 · JPEG</option>
          </select>
          <span>{link}</span>
          {link === "已回退 JPEG" && (
            <button
              onClick={() => {
                reset.current();
                wake.current();
              }}
            >
              重试直连
            </button>
          )}
          {control && (
            <label>
              <input
                type="checkbox"
                checked={instant}
                onChange={(e) => {
                  cancel();
                  toggle(e.target.checked);
                }}
              />
              即时点击（关闭双击放大）
            </label>
          )}
        </div>
      )}
      <div className="videoSurface" hidden={!frame}>
        {frame && (
          <img
            alt="远程共享画面"
            src={frame}
            className={control ? "interactive" : "observe"}
            draggable={false}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = {
                ...point(e),
                screen,
                id: e.pointerId,
                allowed: control && ready.current,
              };
            }}
            onPointerCancel={cancel}
            onPointerUp={(e) => {
              const a = start.current;
              if (!a || a.id !== e.pointerId || a.screen !== screen) return;
              start.current = null;
              tap(a, point(e), a.allowed && control && ready.current);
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
        <video
          hidden
          ref={video}
          muted
          autoPlay
          playsInline
          aria-hidden="true"
        />
      </div>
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
