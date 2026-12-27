import { Thread } from "./thread.tsx";
import { ScreenWall, useWall } from "./wall.tsx";
import { MobileAccess } from "./mobile.tsx";
import { useState, useEffect } from "react";
import type { Snapshot } from "../../packages/contracts/index.ts";
export function Pair({
  peers = [],
  devices,
  mesh,
  desktop,
}: {
  desktop?: boolean;
  peers: Snapshot["peers"];
  devices: Snapshot["devices"];
  mesh?: Snapshot["mesh"];
}) {
  const [invite, set] = useState<{
    code: string;
    local: boolean;
    expires: number;
  }>();
  const [lan, info] = useState<{ addresses: string[]; active?: string }>({
    addresses: [],
  });
  const wall = useWall(peers);
  async function refresh() {
    try {
      const r = await fetch("/api/v1/lan");
      if (r.ok) info(await r.json());
    } catch {}
  }
  useEffect(() => {
    void refresh();
  }, []);

  const [error, show] = useState("");
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 2000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    set(undefined);
  }, [peers.length]);
  async function post(path: string, host?: string) {
    show("");
    try {
      const r = await fetch("/api/v1/" + path, {
        method: "POST",
        ...(host
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ host }),
            }
          : {}),
      });
      if (!r.ok) throw Error();
      if (path === "pairing") set(await r.json());
      else set(undefined);
      void refresh();
    } catch {
      show(
        host
          ? "局域网入口未开启，请检查地址是否有效，以及端口 4181 是否被占用。"
          : "操作失败，请检查工作台登录状态",
      );
    }
  }
  return (
    <>
      <ScreenWall wall={wall} devices={devices} />
      <aside className="pair">
        {desktop && <MobileAccess />}
        <div className="bar">
          <h2>已配对电脑 · {peers.length}</h2>
          <button onClick={() => post("pairing")}>
            {desktop && !lan.active ? "生成本机测试码" : "添加电脑"}
          </button>
        </div>
        {desktop && !lan.active && !lan.addresses.length && (
          <p>未检测到局域网地址。请先连接可信 Wi-Fi 或有线网络，再刷新页面。</p>
        )}
        {lan.active ? (
          <p>
            {lan.active}{" "}
            <button onClick={() => post("lan/stop")}>关闭局域网上报</button>
          </p>
        ) : (
          lan.addresses.map((ip) => (
            <button
              key={ip}
              onClick={() => {
                if (
                  confirm(
                    "仅在可信网络开启 " +
                      ip +
                      ":4181 的设备配对与心跳接口，管理页面不对外开放。",
                  )
                )
                  void post("pairing", ip);
              }}
            >
              局域网配对 · {ip}
            </button>
          ))
        )}
        {error && <p role="alert">{error}</p>}
        {invite && invite.expires > now && (
          <div>
            <p>
              {invite.local
                ? "本机测试码。跨电脑请选局域网配对或配置私网 HTTPS。"
                : "在另一台电脑的 MultiWork 连接助手中粘贴。"}
            </p>
            <input
              aria-label="配对码"
              readOnly
              value={invite.code}
              onFocus={(e) => e.target.select()}
            />
            <button
              onClick={() =>
                navigator.clipboard
                  .writeText(invite.code)
                  .catch(() => show("请手动复制"))
              }
            >
              复制配对码
            </button>
            <p>
              仅限一次，{Math.ceil((invite.expires - now) / 1000)}{" "}
              秒后过期。重新生成会使旧码失效。
            </p>
          </div>
        )}
        {peers.map((p) => {
          const cap = p.capabilities;
          const online = !!p.seen && now - p.seen < 65000;
          const sessions = devices.filter(
            (d) =>
              d.sessionUrl &&
              d.status !== "inactive" &&
              ((cap?.machineId && cap.machineId === d.machineId) ||
                cap?.attached?.includes(d.id)),
          );
          const node = mesh?.nodes.find((n) => n.id === p.meshId);
          const canOpen = (url: string) =>
            ["localhost", "127.0.0.1"].includes(location.hostname) ||
            !["localhost", "127.0.0.1", "[::1]"].includes(
              new URL(url).hostname,
            );
          return (
            <div key={p.id} className="peer">
              <div className="row">
                <div>
                  <b>
                    {p.name} · {p.os}
                  </b>
                  <p>
                    {!p.seen
                      ? "等待首次连接"
                      : now - p.seen < 65000
                        ? "在线"
                        : "未收到心跳"}{" "}
                    · {p.id.slice(-6)}
                  </p>
                  {p.recent && (
                    <details>
                      <summary>Codex 记录变动 · {p.recent.length}</summary>
                      <p>文件更新时间不能证明会话正在运行。</p>
                      {p.recent.map((r) => (
                        <p key={r.label}>
                          {r.label} · {new Date(r.time).toLocaleString()}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
                <button
                  onClick={() => {
                    if (
                      confirm(
                        "移除设备并终止画面共享？已建立的第三方远控需在原应用中断开。",
                      )
                    )
                      void post("peers/" + p.id + "/revoke");
                  }}
                >
                  移除
                </button>
              </div>
              {online && cap && (
                <>
                  {!cap.embedded && cap.codex && cap.codex !== "off" && (
                    <p>
                      Codex ·{" "}
                      {sessions.length
                        ? sessions.length + " 个已关联会话"
                        : ((
                            {
                              notLoaded: "当前没有可附加的线程",
                              noEndpoint: cap.queued?.length
                                ? "可排队发送，审批可通过浏览器远控处理"
                                : "原窗口未开放共享接口，可通过远程桌面操作",
                              notConfigured:
                                "本机未配置 HAPI，可通过远程桌面操作",
                              failed: "附加未完成，原窗口保持运行",
                            } as Record<string, string>
                          )[cap.codex] ?? "等待同一 Hub 确认会话")}
                    </p>
                  )}
                  {now - p.seen < 20000 &&
                    [
                      ...new Set([
                        ...(cap.embedded ? (cap.attached ?? []) : []),
                        ...(cap.following ?? []),
                      ]),
                    ].map((id) => (
                      <Thread
                        key={id}
                        peer={p.id}
                        id={id}
                        openApproval={
                          !cap.embedded && p.sharing
                            ? () => wall.open(p.id, id)
                            : undefined
                        }
                        queue={!cap.embedded && cap.queued?.includes(id)}
                        direct={cap.direct}
                        write={!!cap.embedded && !!cap.attached?.includes(id)}
                      />
                    ))}
                  <div className="actions">
                    {cap.rustdesk && (
                      <a href={"rustdesk://" + cap.rustdesk}>
                        RustDesk 连接 {cap.rustdesk} ↗
                      </a>
                    )}
                    {sessions.map((d) =>
                      canOpen(d.sessionUrl!) ? (
                        <a
                          key={d.id}
                          href={d.sessionUrl}
                          rel="noreferrer"
                          target="_blank"
                        >
                          管理 {d.task} ↗
                        </a>
                      ) : (
                        <p key={d.id}>请配置可访问的 HAPI Web 地址</p>
                      ),
                    )}
                    {p.sharing && (
                      <button
                        onClick={() =>
                          wall.slots.some((s) => s.peer === p.id)
                            ? wall.remove(p.id)
                            : wall.open(p.id)
                        }
                      >
                        {wall.slots.some((s) => s.peer === p.id)
                          ? "关闭画面"
                          : "查看共享屏幕"}
                      </button>
                    )}
                    {cap.anydesk && (
                      <a href={"anydesk:" + cap.anydesk}>
                        AnyDesk 连接 {cap.anydesk} ↗
                      </a>
                    )}
                    {cap.mesh && node?.connected && canOpen(node.url) && (
                      <a href={node.url} rel="noreferrer" target="_blank">
                        控制 {node.name} ↗
                      </a>
                    )}
                  </div>
                  {cap.mesh && (
                    <div className="actions">
                      {mesh?.online ? (
                        <select
                          aria-label={"绑定桌面 " + p.name}
                          value={p.meshId ?? ""}
                          onChange={async (e) => {
                            const value = e.target.value;
                            if (
                              !confirm(
                                "请核实目标电脑与 MeshCentral 节点身份。确认更新绑定？",
                              )
                            )
                              return;
                            try {
                              const r = await fetch(
                                "/api/v1/peers/" + p.id + "/mesh",
                                {
                                  method: "POST",
                                  headers: {
                                    "content-type": "application/json",
                                  },
                                  body: JSON.stringify({ node: value || null }),
                                },
                              );
                              if (!r.ok) throw Error();
                              show("");
                            } catch {
                              show("绑定失败，请检查设备是否已绑定或已离线。");
                            }
                          }}
                        >
                          <option value="">
                            选择已授权的 MeshCentral 设备
                          </option>
                          {mesh.nodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name} · {n.id.slice(-6)} ·{" "}
                              {n.connected ? "在线" : "离线"}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p>等待 MeshCentral 连入</p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </aside>
    </>
  );
}
