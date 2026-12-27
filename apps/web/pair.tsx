import { useState, useEffect } from "react";
import type { Snapshot } from "../../packages/contracts/index.ts";
export function Pair({ peers = [] }: { peers: Snapshot["peers"] }) {
  const [invite, set] = useState<{
    code: string;
    local: boolean;
    expires: number;
  }>();
  const [lan, info] = useState<{ addresses: string[]; active?: string }>({
    addresses: [],
  });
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
      show("操作失败，请检查工作台登录状态");
    }
  }
  return (
    <aside className="pair">
      <div className="bar">
        <h2>已配对电脑 · {peers.length}</h2>
        <button onClick={() => post("pairing")}>添加电脑</button>
      </div>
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
      {peers.map((p) => (
        <div key={p.id} className="row">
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
                confirm("撤销此电脑的上报权限？不会关闭其他远控或 HAPI 服务。")
              )
                void post("peers/" + p.id + "/revoke");
            }}
          >
            移除
          </button>
        </div>
      ))}
    </aside>
  );
}
