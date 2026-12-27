import { useEffect, useState, type ReactNode } from "react";
import {
  Layers,
  LayoutDashboard,
  Monitor,
  ArrowRight,
  Power,
  ShieldCheck,
  ArrowLeft,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
} from "lucide-react";
import "./gui.css";

type Catalog = {
  origin: string | null;
  name: string;
  queue: boolean;
  sessions: { id: string; changed: string; project?: string }[];
};
type State = {
  mode: "idle" | "connected" | "connecting" | "stopping" | "error";
  online?: boolean;
  origin?: string;
  url?: string;
  grants?: { following: string[]; queued: string[] };
};
async function api(path: string, body?: unknown) {
  const res = await fetch(
    path,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!res.ok) throw Error();
  return res.status === 204 ? null : res.json();
}
async function enter() {
  const key = location.hash.slice(1);
  history.replaceState(null, "", "/?desktop");
  if (key) await api("/login", { key });
}
export function Gui({ children }: { children: ReactNode }) {
  const [page, go] = useState<"home" | "manager" | "helper">("home");
  const [state, update] = useState<State>();
  const [exit, end] = useState("");
  const [message, warn] = useState("");
  useEffect(() => {
    document.title = "MultiWork · 设备中心";
    let timer: number;
    async function refresh() {
      try {
        const data: State = await api("/gui/state");
        update(data);
        timer = window.setTimeout(
          refresh,
          data.mode === "connecting" ? 500 : 3000,
        );
      } catch {
        end("连接已关闭或登录已过期。请重新打开 MultiWork。");
      }
    }
    void enter()
      .then(refresh)
      .catch(() =>
        end("启动链接已失效。请从应用程序或开始菜单重新打开 MultiWork。"),
      );
    const reopen = () => {
      if (location.hash) location.reload();
    };
    window.addEventListener("hashchange", reopen);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", reopen);
    };
  }, []);
  async function action(path: string, input: unknown = {}) {
    warn("");
    try {
      const data = await api("/gui/" + path, input);
      if (path === "quit") {
        end("MultiWork 已退出，可以关闭此页面。");
        return;
      }
      update(data);
    } catch {
      warn("操作失败，请检查连接后重试。");
    }
  }
  if (exit || !state)
    return (
      <main className="setup" role="status">
        <h2>
          <Layers /> MultiWork
        </h2>
        <p>{exit || "正在打开设备中心…"}</p>
      </main>
    );
  const active = state.mode === "connected" || state.mode === "connecting";
  return (
    <>
      <header>
        <nav className="setupNav">
          <strong>
            <Layers />
            MultiWork
          </strong>
          {page !== "home" && (
            <button onClick={() => go("home")}>
              <ArrowLeft size={16} />
              首页
            </button>
          )}
          <button
            onClick={() => {
              if (confirm("退出 MultiWork 并断开本机所有连接与屏幕共享？"))
                void action("quit");
            }}
          >
            <Power size={16} />
            退出应用
          </button>
        </nav>
      </header>
      {message && <main role="alert">{message}</main>}
      {page === "manager" ? (
        children
      ) : (
        <main className="setup">
          {page === "home" ? (
            <>
              <div className="eyebrow">设备中心</div>
              <h1>这台电脑要做什么？</h1>
              <p>两种角色可以同时使用。返回这里即可切换。</p>
              <div className="roles">
                <button onClick={() => go("manager")}>
                  <LayoutDashboard />
                  <b>管理电脑</b>
                  <p>创建一次性配对码，查看会话、发送任务或打开远程桌面。</p>
                  <span>
                    进入工作台 <ArrowRight />
                  </span>
                </button>
                <button onClick={() => go("helper")}>
                  <Monitor />
                  <b>连接这台电脑</b>
                  <p>
                    {active
                      ? "连接助手正在运行，查看本次授权或断开连接。"
                      : "输入管理端的配对码，选择要共享的 Codex 会话和远控权限。"}
                  </p>
                  <span>
                    {active ? "查看连接" : "打开连接助手"} <ArrowRight />
                  </span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="eyebrow">连接助手</div>
              <h1>连接这台电脑</h1>
              {state.mode === "connected" ? (
                <div className="grant">
                  <h2 className={state.online ? "live" : "warn"}>
                    <CheckCircle2 />
                    {state.online ? "已连接" : "连接中断，正在重试"}
                  </h2>
                  <p>{state.origin}</p>
                  <h3>本次会话授权 · {state.grants?.following.length}</h3>
                  {state.grants?.following.map((id) => (
                    <div className="session" key={id}>
                      <code>{id.slice(-8)}</code>
                      <small>
                        {state.grants?.queued.includes(id)
                          ? "查看与排队发送"
                          : "仅查看"}
                      </small>
                    </div>
                  ))}
                  <p>
                    未确认队列支持的会话仅供查看。断开连接不会取消已排队的任务。
                  </p>
                  {state.url && (
                    <>
                      <h3>下一步 · 授权远程桌面</h3>
                      <p>
                        选择整个屏幕。管理端打开画面后，在本机确认允许控制。可随时撤销。
                      </p>
                      <a
                        className="primary"
                        href={state.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        打开屏幕授权 <ExternalLink size={17} />
                      </a>
                    </>
                  )}
                  <button onClick={() => action("stop")}>
                    断开并重新选择权限
                  </button>
                </div>
              ) : state.mode === "connecting" || state.mode === "stopping" ? (
                <div className="grant">
                  <h2 role="status">
                    {state.mode === "connecting"
                      ? "正在连接并核对权限…"
                      : "正在断开…"}
                  </h2>
                  {state.mode === "connecting" && (
                    <button onClick={() => action("stop")}>取消连接</button>
                  )}
                </div>
              ) : (
                <>
                  <p>
                    权限仅在本次连接有效，默认只发送电脑名称、系统和在线状态。
                  </p>
                  {state.mode === "error" && (
                    <p role="alert">
                      连接失败或已被移除。请核对配对码、管理端地址、网络和所选会话。
                    </p>
                  )}
                  <Connect action={action} />
                </>
              )}
            </>
          )}
          <p className="hint">
            <ShieldCheck size={18} />
            请保留此页面。结束使用时点「退出应用」立即断开。
          </p>
        </main>
      )}
    </>
  );
}
function Connect({
  action,
}: {
  action: (path: string, body?: unknown) => Promise<void>;
}) {
  const [catalog, set] = useState<Catalog>();
  const [code, change] = useState("");
  const [name, rename] = useState("");
  const [remote, allow] = useState(false);
  const [selected, select] = useState<Record<string, boolean>>({});
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  async function load(forget = false) {
    wait(true);
    warn("");
    try {
      if (forget) await api("/gui/forget", {});
      const data: Catalog = await api("/gui/catalog");
      set(data);
      if (!catalog || forget || catalog.origin !== data.origin) {
        rename(data.name);
        select({});
        allow(false);
        change("");
      } else {
        select((current) =>
          Object.fromEntries(
            Object.entries(current)
              .filter(([id]) =>
                data.sessions.some((session) => session.id === id),
              )
              .map(([id, send]) => [id, send && data.queue]),
          ),
        );
      }
    } catch {
      warn("读取本机信息失败，请检查本地数据权限。");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const count = Object.keys(selected).length;
  return (
    <div className="grant">
      {error && <p role="alert">{error}</p>}
      {!catalog ? (
        <button disabled={busy} onClick={() => load()}>
          {busy ? "正在检查本机…" : "重新检测"}
        </button>
      ) : (
        <>
          {catalog.origin ? (
            <>
              <h2>已配对的管理端</h2>
              <p>{catalog.origin}</p>
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "删除本机配对信息并改用新的配对码？请在原管理端移除此电脑。",
                    )
                  )
                    void load(true);
                }}
              >
                更换管理端
              </button>
            </>
          ) : (
            <>
              <label>
                配对码
                <input
                  autoComplete="off"
                  placeholder="粘贴管理端生成的完整配对码"
                  maxLength={1024}
                  value={code}
                  onChange={(e) => change(e.target.value.trim())}
                />
              </label>
              {code && (
                <p>连接到 {code.split("#")[0]} · 请确认是你信任的管理端</p>
              )}
              <label>
                电脑名称
                <input
                  maxLength={80}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
            </>
          )}
          <div className="bar">
            <h3>Codex 会话 · {count}/8</h3>
            <button disabled={busy} onClick={() => load()}>
              <RefreshCw size={15} />
              刷新列表
            </button>
          </div>
          <p>
            勾选后共享近期用户和助手文字，可能包含敏感内容。排队发送可能修改文件，断开后任务仍可能执行。
          </p>
          {!catalog.queue && <p>未检测到兼容的 Codex 程序，当前仅支持查看。</p>}
          {!catalog.sessions.length && (
            <p>没有找到会话，仍可连接电脑或共享屏幕。</p>
          )}
          {catalog.sessions.map(({ id, changed, project }) => {
            const checked = id in selected;
            return (
              <div className="session" key={id}>
                <label>
                  <input
                    type="checkbox"
                    disabled={!checked && count >= 8}
                    checked={checked}
                    onChange={(e) => {
                      const next = { ...selected };
                      if (e.target.checked) next[id] = false;
                      else delete next[id];
                      select(next);
                    }}
                  />
                  <span>
                    {project || "Codex"} · {id.slice(-8)}
                    <p>{new Date(changed).toLocaleString()}</p>
                  </span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    aria-label={"允许排队发送 " + id.slice(-8)}
                    disabled={!checked || !catalog.queue}
                    checked={!!selected[id]}
                    onChange={(e) =>
                      select({ ...selected, [id]: e.target.checked })
                    }
                  />
                  允许排队发送
                </label>
              </div>
            );
          })}
          <label className="remote">
            <input
              type="checkbox"
              checked={remote}
              onChange={(e) => allow(e.target.checked)}
            />
            启用浏览器远程控制
          </label>
          <p>
            连接后需在本机选择共享屏幕，并单独确认键鼠控制。审批在原窗口处理。
          </p>
          <button
            className="primary"
            disabled={busy || (!catalog.origin && (!code || !name.trim()))}
            onClick={async () => {
              wait(true);
              await action("start", {
                code,
                name,
                origin: catalog.origin,
                remote,
                sessions: Object.entries(selected).map(([id, send]) => ({
                  id,
                  send,
                })),
              });
              wait(false);
            }}
          >
            确认授权并连接 <ArrowRight size={18} />
          </button>
        </>
      )}
    </div>
  );
}
