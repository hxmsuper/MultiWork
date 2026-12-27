import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import {
  PanelsTopLeft,
  Maximize2,
  Minimize2,
  ExternalLink,
  Monitor,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type { Snapshot } from "../../packages/contracts/index.ts";
import { Desktop } from "./desktop.tsx";
import "./wall.css";
type Peer = NonNullable<Snapshot["peers"]>[number];
type Slot = { peer: string; thread?: string };
export function useWall(peers: Peer[]) {
  const [slots, set] = useState<Slot[]>([]);
  const [focus, activate] = useState("");
  const [zoom, enlarge] = useState("");
  const [layout, resize] = useState(0);
  const [page, show] = useState(0);
  const anchor = useRef<HTMLDivElement>(null);
  const size = layout || ([2, 4, 6, 9].find((n) => n >= slots.length) ?? 9);
  const single = slots.length === 1;
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(slots.length / size) - 1),
  );
  const list = slots.slice(current * size, (current + 1) * size);
  const shared = peers.filter((p) => p.sharing);
  useEffect(() => {
    if (slots.some((s) => !shared.some((p) => p.id === s.peer)))
      set(slots.filter((s) => shared.some((p) => p.id === s.peer)));
    if (focus && !slots.some((s) => s.peer === focus)) activate("");
    if (zoom && !slots.some((s) => s.peer === zoom)) enlarge("");
  }, [peers, slots, focus, zoom]);
  function choose(id: string) {
    const index = slots.findIndex((s) => s.peer === id);
    if (index >= 0) show(Math.floor(index / size));
    activate(id);
    if (zoom && zoom !== id) enlarge("");
  }
  function open(peer: string, thread?: string) {
    const i = slots.findIndex((s) => s.peer === peer);
    const next =
      i < 0
        ? [...slots, { peer, thread }]
        : slots.map((s) => (s.peer === peer ? { peer, thread } : s));
    set(next);
    activate(peer);
    enlarge("");
    show(Math.floor((i < 0 ? slots.length : i) / (layout || 9)));
    requestAnimationFrame(() =>
      anchor.current?.scrollIntoView({ block: "start" }),
    );
  }
  function remove(id: string) {
    set((old) => old.filter((s) => s.peer !== id));
  }
  function all() {
    set(
      shared.map((p) => slots.find((s) => s.peer === p.id) ?? { peer: p.id }),
    );
    show(0);
    activate("");
    enlarge("");
    resize(0);
  }
  return {
    focus,
    zoom,
    layout,
    size,
    current,
    list,
    slots,
    single,
    anchor,
    choose,
    open,
    remove,
    all,
    shared,
    go: (n: number) => {
      show(n);
      activate("");
      enlarge("");
    },
    columns: (n: number) => {
      resize(n);
      show(0);
      activate("");
      enlarge("");
    },
    expand: (id: string) => {
      choose(id);
      enlarge(zoom === id ? "" : id);
    },
    restore: () => enlarge(""),
    clear: () => {
      set([]);
      activate("");
      enlarge("");
      show(0);
    },
  };
}
type Wall = ReturnType<typeof useWall>;
function ai(p: Peer, devices: Snapshot["devices"], now: number) {
  const cap = p.capabilities;
  const related = devices.filter(
    (d) =>
      (cap?.machineId && d.machineId === cap.machineId) ||
      cap?.attached?.includes(d.id) ||
      cap?.following?.includes(d.id),
  );
  const fresh = now - p.seen < 10000;
  const waiting =
    (fresh && !!p.approvals) ||
    related.some((d) => d.status === "waiting" || !!d.requests);
  const busy =
    (fresh && p.running) || related.some((d) => d.status === "running");
  return waiting
    ? "等待审批"
    : busy
      ? "执行中"
      : fresh && cap?.following?.length
        ? "会话已连接"
        : "屏幕共享";
}
function Tile({
  peer: p,
  wall: w,
  slot,
  state,
}: {
  peer: Peer;
  wall: Wall;
  slot: Slot;
  state: string;
}) {
  const [mount] = useState(() => document.createElement("div"));
  const home = useRef<HTMLDivElement>(null);
  const popup = useRef<Window | null>(null);
  const choose = useRef(w.choose);
  useLayoutEffect(() => {
    choose.current = w.choose;
  });
  const [floating, detach] = useState(false);
  const [error, report] = useState("");
  const active = w.focus === p.id,
    big = w.zoom === p.id;
  const visible = floating || big || (!w.zoom && w.list.includes(slot));
  const profile = !visible ? "parked" : active ? "focus" : "preview";
  const cap = p.capabilities;
  useLayoutEffect(() => {
    home.current!.append(mount);
    const close = () => popup.current?.close();
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      mount.remove();
      popup.current?.close();
    };
  }, [mount]);
  function dock() {
    const target = popup.current;
    popup.current = null;
    if (home.current) home.current.append(mount);
    detach(false);
    if (target && !target.closed) target.close();
  }
  function pop() {
    if (floating) {
      dock();
      return;
    }
    const win = window.open("", "_blank", "popup,width=1040,height=760");
    if (!win) {
      report("浏览器未允许弹出窗口，请允许后重试。");
      return;
    }
    report("");
    popup.current = win;
    win.document.title = p.name + " · MultiWork";
    win.document.documentElement.lang = "zh-CN";
    const link = win.document.createElement("link");
    link.rel = "stylesheet";
    link.href = location.origin + "/main.css";
    win.document.head.append(link);
    win.document.body.className = "popout";
    win.document.body.append(mount);
    win.addEventListener(
      "pagehide",
      () => {
        if (popup.current === win) {
          popup.current = null;
          home.current?.append(mount);
          detach(false);
        }
      },
      { once: true },
    );
    win.addEventListener("focus", () => {
      if (popup.current === win) choose.current(p.id);
    });
    detach(true);
    w.restore();
    w.choose(p.id);
  }
  const pick = () => w.choose(p.id);
  const toggle = () => {
    if (floating) {
      dock();
      w.expand(p.id);
    } else w.expand(p.id);
  };
  return (
    <div className="bay" hidden={!visible && !floating}>
      {floating && (
        <button className="bring" onClick={dock}>
          <PanelsTopLeft />
          {p.name} · 收回窗口
        </button>
      )}
      <div ref={home} />
      {createPortal(
        <article
          data-device={p.id}
          data-profile={profile}
          className={
            "tile" +
            (active ? " picked" : "") +
            (big && !floating ? " expanded" : "") +
            (state === "等待审批" ? " alerting" : "")
          }
        >
          <div className="tileHead">
            <button
              className="pick"
              aria-label={"选中 " + p.name}
              aria-pressed={active}
              onClick={pick}
            >
              <Monitor />
              <span>{p.name}</span>
            </button>
            <span className="aiLabel">{state}</span>
            <button
              title={floating ? "收回窗口" : "独立窗口"}
              aria-label={floating ? "收回窗口" : "独立窗口"}
              onClick={pop}
            >
              <ExternalLink />
            </button>
            {!floating && (
              <button
                title={big ? "返回同屏" : "放大画面"}
                aria-label={big ? "返回同屏" : "放大画面"}
                onClick={toggle}
              >
                {big ? <Minimize2 /> : <Maximize2 />}
              </button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          <Desktop
            peer={p.id}
            profile={profile}
            select={pick}
            zoom={toggle}
            leave={() => w.remove(p.id)}
            review={
              slot.thread && cap?.following?.includes(slot.thread)
                ? slot.thread
                : undefined
            }
            threads={
              p.os === "Windows" && !cap?.embedded ? cap?.following : undefined
            }
          />
        </article>,
        mount,
      )}
    </div>
  );
}
export function ScreenWall({
  wall: w,
  devices = [],
}: {
  wall: Wall;
  devices?: Snapshot["devices"];
}) {
  const [now, tick] = useState(Date.now);
  const full = useRef<HTMLDivElement>(null);
  const [max, setMax] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 2000);
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        w.restore();
        setMax(false);
      }
    }
    const exit = () => {
      if (!document.fullscreenElement) setMax(false);
    };
    document.addEventListener("fullscreenchange", exit);
    document.addEventListener("keydown", key);
    return () => {
      clearInterval(timer);
      document.removeEventListener("fullscreenchange", exit);
      document.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (!w.slots.length) {
      if (
        document.fullscreenElement &&
        document.fullscreenElement === full.current
      )
        void document.exitFullscreen().catch(() => {});
      setMax(false);
    }
  }, [w.slots.length]);
  if (!w.shared.length) return null;
  const pages = Math.ceil(w.slots.length / w.size);
  return (
    <div className="wallAnchor" ref={w.anchor}>
      <div
        ref={full}
        className={
          "remoteWall" + (max ? " maximized" : "") + (w.zoom ? " zooming" : "")
        }
      >
        <div className="wallTop">
          <h2>
            <PanelsTopLeft />
            远程同屏{" "}
            <small>
              {w.slots.length} / {w.shared.length}
            </small>
          </h2>
          <button onClick={w.all}>全部同屏</button>
          {!!w.slots.length && (
            <>
              <select
                aria-label="同屏布局"
                value={w.layout}
                onChange={(e) => w.columns(Number(e.target.value))}
              >
                <option value={0}>自动布局</option>
                {[2, 4, 6, 9].map((n) => (
                  <option key={n} value={n}>
                    {n} 宫格
                  </option>
                ))}
              </select>
              {pages > 1 && (
                <>
                  <button
                    aria-label="上一组"
                    disabled={w.current === 0}
                    onClick={() => w.go(w.current - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  <span>
                    {w.current + 1}/{pages}
                  </span>
                  <button
                    aria-label="下一组"
                    disabled={w.current + 1 === pages}
                    onClick={() => w.go(w.current + 1)}
                  >
                    <ChevronRight />
                  </button>
                </>
              )}
              <button
                onClick={() => {
                  if (max) {
                    if (document.fullscreenElement)
                      void document.exitFullscreen().catch(() => {});
                    setMax(false);
                  } else {
                    setMax(true);
                    void full.current?.requestFullscreen?.().catch(() => {});
                  }
                }}
              >
                {max ? "退出全屏" : "全屏"}
              </button>
              <button
                onClick={() => {
                  if (confirm("结束所有已打开画面？对应电脑需要重新共享。"))
                    w.clear();
                }}
              >
                全部结束
              </button>
            </>
          )}
        </div>
        <p className="wallHint">
          单击选中，再次点击操作已授权电脑。双击画面放大或还原。结束查看后需在原机重新共享。
        </p>
        <div className="mosaic" data-layout={w.single ? 1 : w.size}>
          {w.slots.map((slot) => {
            const p = w.shared.find((x) => x.id === slot.peer);
            return (
              p && (
                <Tile
                  key={p.id}
                  peer={p}
                  slot={slot}
                  wall={w}
                  state={ai(p, devices, now)}
                />
              )
            );
          })}
        </div>
      </div>
    </div>
  );
}
