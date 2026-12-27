import { MobileWall } from "./mobile.tsx";
import { Pair } from "./pair.tsx";
import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Layers,
  Monitor,
  RotateCcw,
  Radio,
  ArrowRight,
  Inbox,
  Activity,
  Server,
  Check,
  Unplug,
} from "lucide-react";
import type { Action, Snapshot } from "../../packages/contracts/index.ts";
import "./style.css";

import { Login } from "./access.tsx";
const pin = new URLSearchParams(location.search).get("panel");
const labels = {
  connected: "会话在线",
  inactive: "会话未连接",
  waiting: "等待确认",
  running: "执行中",
  unknown: "暂无信号",
};
import { Gui } from "./gui.tsx";
const desktop = new URLSearchParams(location.search).has("desktop");
function App() {
  const [s, set] = useState<Snapshot>();
  const [connected, link] = useState(false);
  const [selected, select] = useState("01");
  const [filter, filterBy] = useState("全部");
  const [query, search] = useState("");
  const [error, report] = useState("");
  const [login, ask] = useState(false);
  const [grid, layout] = useState(
    !pin && localStorage.getItem("view") === "grid",
  );
  useEffect(() => {
    let mounted = true;
    const check = async () => {
      try {
        const r = await fetch("/api/v1/snapshot");
        if (mounted && r.status === 401) {
          stream.close();
          set(undefined);
          ask(true);
        }
      } catch {
        link(false);
      }
    };
    const stream = new EventSource("/api/v1/events");
    stream.onmessage = (e) => {
      set(JSON.parse(e.data));
      link(true);
      report("");
    };
    stream.onerror = () => {
      link(false);
      void check();
    };
    return () => {
      mounted = false;
      stream.close();
    };
  }, []);
  if (desktop)
    return (
      <main>
        <div className="intro">
          <div>
            <h1>管理电脑</h1>
            <p>
              跨电脑连接时，选择与对方同一网络的局域网地址，复制配对码到连接助手。
            </p>
          </div>
          <small className={connected ? "live" : "warn"}>
            {connected ? "实时同步" : "连接中…"}
          </small>
        </div>
        {s && <Pair peers={s.peers} devices={s.devices} desktop />}
        <p>
          管理页面只在本机开放。跨设备同屏需单独开启访问。重启后请重新开启原局域网地址。
        </p>
      </main>
    );
  if (login) return <Login />;
  if (!s) return <main role="status">正在连接工作台…</main>;
  const stale = !connected || !s.online;
  const waiting = s.devices.filter((d) => d.status === "waiting");
  const pending = waiting[0];

  const unknown =
    s.live && s.devices.some((d) => d.sessionUrl && d.requests === undefined);
  const count = waiting.reduce((n, d) => n + (d.requests ?? 1), 0);

  const visible = s.devices.filter(
    (d) =>
      (filter === "全部" || labels[d.status] === filter) &&
      [d.name, d.project, d.task, d.machineId]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const device = pin
    ? s.devices.find((d) => d.id === pin)
    : (visible.find((d) => d.id === selected) ?? visible[0]);
  const remote = device?.machineId
    ? s.mesh?.nodes.find((n) => n.machineId === device.machineId)
    : undefined;
  const allows = (url: string) =>
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  async function act(action: Action) {
    try {
      const res = await fetch("/demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, revision: s?.revision }),
      });
      if (!res.ok) throw Error();
    } catch {
      report("未执行操作，请刷新确认当前状态。");
    }
  }
  return (
    <>
      <header>
        <nav>
          <strong>
            <Layers /> MultiWork
          </strong>
          <small>{s.live ? "HAPI" : "模拟环境"}</small>
          {s.live && (
            <button
              onClick={async () => {
                const r = await fetch("/logout", { method: "POST" });
                if (r.ok || r.status === 401) location.reload();
                else report("退出失败");
              }}
            >
              退出
            </button>
          )}
          <span className={stale ? "warn" : "live"}>
            <Radio size={17} />
            {stale ? "数据已过期" : "实时同步"}
          </span>
        </nav>
      </header>
      <main>
        {s.live && !pin && (
          <Pair
            peers={s.peers}
            devices={stale ? [] : s.devices}
            mesh={connected ? s.mesh : undefined}
          />
        )}
        <section className="intro">
          <div>
            <h1>工作总览</h1>
            <p>
              最近观测 ·{" "}
              {s.observedAt
                ? new Date(s.observedAt).toLocaleTimeString("zh-CN")
                : "暂无"}
              　/　快照 #{s.revision}
            </p>
          </div>
          <div className="tools">
            {pin ? (
              <a href="/">返回总览</a>
            ) : (
              <button
                onClick={() => {
                  layout(!grid);
                  localStorage.setItem("view", grid ? "list" : "grid");
                }}
              >
                {grid ? "列表模式" : "多屏模式"}
              </button>
            )}
            {!s.live && (
              <>
                <button
                  disabled={!connected}
                  onClick={() => act(s.online ? "disconnect" : "connect")}
                >
                  <Unplug />
                  {s.online ? "模拟断线" : "恢复连接"}
                </button>
                <button disabled={!connected} onClick={() => act("reset")}>
                  <RotateCcw />
                  重置演示
                </button>
              </>
            )}{" "}
          </div>
        </section>
        {error && <p role="alert">{error}</p>}
        {!pin && (
          <section className="hero" aria-live="polite">
            <div className="message">
              <Inbox />
              <div>
                <b>
                  {stale
                    ? (s.issue ??
                      (s.observedAt
                        ? "连接中断，以下为上次快照"
                        : "等待首次同步"))
                    : pending
                      ? count + " 项待处理 · " + pending.name
                      : unknown
                        ? "请求状态未知"
                        : s.live
                          ? "暂无已知待办"
                          : "待办已清空"}
                </b>
                <p>
                  {stale
                    ? "恢复同步后再处理请求。"
                    : (pending?.task ??
                      (s.live
                        ? "仅显示已接入 HAPI 的 Codex 会话"
                        : "所有已知请求均已处理。"))}
                </p>
              </div>
            </div>
            {pending && !stale && (
              <button
                onClick={() => {
                  search("");
                  filterBy("全部");
                  select(pending.id);
                  document
                    .querySelector("aside")
                    ?.scrollIntoView({ behavior: "smooth" });
                }}
              >
                查看待办 <ArrowRight />
              </button>
            )}
          </section>
        )}
        <div className={pin ? "focus" : grid ? "wall" : "layout"}>
          {!pin && (
            <section>
              <div className="bar">
                <h2>
                  {s.live ? "会话与设备" : "开发设备"} · {visible.length}
                </h2>
                <select
                  aria-label="筛选状态"
                  value={filter}
                  onChange={(e) => filterBy(e.target.value)}
                >
                  {["全部", ...Object.values(labels)].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
              {s.live && (
                <input
                  type="search"
                  placeholder="搜索设备、项目或会话"
                  aria-label="搜索设备、项目或会话"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              )}
              <div className="cards">
                {visible.map((d) => (
                  <button
                    key={d.id}
                    className="device"
                    aria-pressed={device?.id === d.id}
                    onClick={() => {
                      select(d.id);
                      if (grid || innerWidth < 721)
                        document.querySelector("aside")?.scrollIntoView();
                    }}
                  >
                    <i>{d.os === "Linux" ? <Server /> : <Monitor />}</i>
                    <div>
                      <b>{d.name}</b>
                      <p>
                        {d.os} · {d.task}
                      </p>
                    </div>
                    <em className={stale ? "unknown" : d.status}>
                      {stale ? "已过期" : labels[d.status]}
                    </em>
                  </button>
                ))}
              </div>
              {!visible.length && <p>暂无匹配设备</p>}
            </section>
          )}
          <aside>
            {device ? (
              <>
                <h2>
                  <Activity />
                  任务详情
                </h2>
                <h3>{device.task}</h3>
                {Object.entries({
                  设备: device.name,
                  项目: device.project,
                  执行工具: device.agent,
                  状态: stale ? "已过期" : labels[device.status],
                }).map(([k, v]) => (
                  <div className="row" key={k}>
                    {k}
                    <b>{v}</b>
                  </div>
                ))}
                {device.status === "waiting" && device.requests && (
                  <p>待处理请求 · {device.requests}</p>
                )}
                {device.machineId && <p>主机 ID · {device.machineId}</p>}
                <div className="actions">
                  {!pin && (
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={"?panel=" + encodeURIComponent(device.id)}
                    >
                      独立窗口 ↗
                    </a>
                  )}
                  {device.sessionUrl &&
                    !stale &&
                    (allows(device.sessionUrl) ? (
                      <a
                        target="_blank"
                        rel="noreferrer"
                        href={device.sessionUrl}
                      >
                        在 HAPI 打开 ↗
                      </a>
                    ) : (
                      <p>请配置远端 HAPI 地址</p>
                    ))}
                  {connected && remote?.connected && allows(remote.url) && (
                    <a target="_blank" rel="noreferrer" href={remote.url}>
                      远程桌面 ↗
                    </a>
                  )}
                </div>
                {!s.live && device.status === "waiting" && (
                  <button disabled={stale} onClick={() => act("resolve")}>
                    <Check />
                    模拟处理完成
                  </button>
                )}
              </>
            ) : (
              <p>{pin ? "指定会话不可用" : "等待会话接入"}</p>
            )}
          </aside>
        </div>
        {!pin && s.mesh && (
          <aside>
            <h2>远程桌面</h2>
            {!connected || !s.mesh.online ? (
              <p>MeshCentral 连接中断</p>
            ) : !s.mesh.nodes.length ? (
              <p>没有可见设备</p>
            ) : (
              s.mesh.nodes.map((n) => (
                <div key={n.id} className="row">
                  {n.name} · {n.id.slice(-6)}
                  {n.connected ? (
                    allows(n.url) ? (
                      <a href={n.url} target="_blank" rel="noreferrer">
                        打开桌面 ↗
                      </a>
                    ) : (
                      "需配置远端地址"
                    )
                  ) : (
                    "远控离线"
                  )}
                </div>
              ))
            )}
          </aside>
        )}
        <footer>
          {s.live
            ? "只读同步 · 审批和远控由来源站点授权"
            : "仅展示模拟数据，操作不会影响真实电脑。"}
          <a href="https://github.com/hxmsuper/MultiWork">查看源码 ↗</a>
        </footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  document.documentElement.dataset.wall ? (
    <MobileWall />
  ) : desktop ? (
    <Gui>
      <App />
    </Gui>
  ) : (
    <App />
  ),
);
