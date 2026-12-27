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

const labels = { waiting: "等待确认", running: "执行中", unknown: "暂无信号" };
function App() {
  const [s, set] = useState<Snapshot>();
  const [connected, link] = useState(false);
  const [selected, select] = useState("01");
  const [filter, filterBy] = useState("全部");
  const [error, report] = useState("");
  useEffect(() => {
    const stream = new EventSource("/api/v1/events");
    stream.onmessage = (e) => {
      set(JSON.parse(e.data));
      link(true);
      report("");
    };
    stream.onerror = () => link(false);
    return () => stream.close();
  }, []);
  if (!s) return <main role="status">正在连接演示服务…</main>;
  const stale = !connected || !s.online;
  const pending = s.devices.find((d) => d.status === "waiting");
  const device = s.devices.find((d) => d.id === selected)!;
  const visible = s.devices.filter(
    (d) => filter === "全部" || labels[d.status] === filter,
  );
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
          <small>模拟环境</small>
          <span className={stale ? "warn" : "live"}>
            <Radio size={17} />
            {stale ? "数据已过期" : "实时同步"}
          </span>
        </nav>
      </header>
      <main>
        <section className="intro">
          <div>
            <h1>工作总览</h1>
            <p>
              最近观测 · {new Date(s.observedAt).toLocaleTimeString("zh-CN")}
              　/　快照 #{s.revision}
            </p>
          </div>
          <div className="tools">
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
          </div>
        </section>
        {error && <p role="alert">{error}</p>}
        <section className="hero" aria-live="polite">
          <div className="message">
            <Inbox />
            <div>
              <b>
                {stale
                  ? "连接中断，以下为上次快照"
                  : pending
                    ? "1 项待处理 · " + pending.name
                    : "待办已清空"}
              </b>
              <p>
                {stale
                  ? "恢复同步后再处理请求。"
                  : (pending?.task ?? "所有已知请求均已处理。")}
              </p>
            </div>
          </div>
          {pending && !stale && (
            <button
              onClick={() => {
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
        <div className="layout">
          <section>
            <div className="bar">
              <h2>开发设备 · {visible.length}</h2>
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
            {visible.map((d) => (
              <button
                key={d.id}
                className="device"
                aria-pressed={selected === d.id}
                onClick={() => select(d.id)}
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
            {!visible.length && <p>暂无匹配设备</p>}
          </section>
          <aside>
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
            {device.status === "waiting" && (
              <button disabled={stale} onClick={() => act("resolve")}>
                <Check />
                模拟处理完成
              </button>
            )}
          </aside>
        </div>
        <footer>
          仅展示模拟数据，操作不会影响真实电脑。
          <a href="https://github.com/hxmsuper/MultiWork">查看源码 ↗</a>
        </footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
