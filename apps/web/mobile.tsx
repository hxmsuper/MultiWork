import { QRCodeSVG } from "qrcode.react";
import { useState, useEffect } from "react";
import { Smartphone, PanelsTopLeft } from "lucide-react";
import type { Snapshot } from "../../packages/contracts/index.ts";
import { ScreenWall, useWall } from "./wall.tsx";
type Info = {
  addresses: string[];
  tailnet: boolean;
  viewer?: {
    tailnet: boolean;
    qr?: string;
    origin: string;
    expires: number;
    code: string;
    challenge: string;
    approved: boolean;
    fingerprint: string;
    locked: boolean;
  };
};
async function request(path: string, body?: unknown) {
  const r = await fetch(
    path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { signal: AbortSignal.timeout(5000) },
  );
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
export function MobileAccess() {
  const [info, set] = useState<Info>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  async function update(data?: object) {
    if (data) {
      wait(true);
      warn("");
    }
    try {
      set(await request("/gui/mobile", data));
    } catch {
      warn(
        data && "action" in data && data.action === "tailnet"
          ? "请检查 Tailscale 登录状态、MagicDNS、HTTPS 证书权限和端口 4182。"
          : "无法开启或更新入口，请检查网络、端口 4182 和确认码。",
      );
    } finally {
      if (data) wait(false);
    }
  }
  useEffect(() => {
    void update();
    const t = setInterval(() => void update(), 3000);
    return () => clearInterval(t);
  }, []);
  const v = info?.viewer;
  return (
    <details open={!!v} className="mobileAccess">
      <summary>
        <Smartphone size={17} />
        手机、平板或其他电脑访问同屏{" "}
        {v?.approved ? " · 已连接" : v ? " · 等待确认" : ""}
      </summary>
      {error && <p role="alert">{error}</p>}
      {v ? (
        <>
          <p>
            访问地址 <b>{v.origin}</b> ·{" "}
            {new Date(v.expires).toLocaleTimeString()} 前有效
          </p>
          {v.approved ? (
            <p>
              已授权一个浏览器查看设备列表和已共享画面，并操作允许控制的电脑。关闭入口会结束该浏览器正在查看的共享。
            </p>
          ) : (
            <>
              {v.tailnet ? (
                <p>
                  两端连接同一 Tailscale
                  网络，浏览器自动核验证书。遇到证书警告请停止连接。
                </p>
              ) : (
                <>
                  <p>
                    只在可信网络使用。请先在访问设备核验受信 HTTPS
                    证书，无法确认时请停止连接。证书 SHA-256
                  </p>
                  <code>{v.fingerprint}</code>
                </>
              )}
              {v.locked ? (
                <p>尝试次数过多，请关闭并重新开启入口。</p>
              ) : v.code ? (
                <p>
                  {v.qr && (
                    <>
                      <QRCodeSVG
                        className="mobileQR"
                        title="扫码申请同屏访问"
                        value={v.qr}
                        size={240}
                        level="M"
                        marginSize={4}
                      />
                      用系统相机扫码，核对地址后在浏览器打开。二维码仅限本人使用，请勿转发。
                      <br />
                    </>
                  )}
                  或手动输入一次性访问码 <b>{v.code}</b>
                </p>
              ) : (
                <>
                  <p>
                    请对照两台设备的确认码 <b>{v.challenge}</b>
                    。确认是本人的浏览器后再授权。
                  </p>
                  <button
                    disabled={busy}
                    onClick={() =>
                      update({ action: "allow", challenge: v.challenge })
                    }
                  >
                    确认一致，允许同屏 30 分钟
                  </button>
                </>
              )}
            </>
          )}
          <button disabled={busy} onClick={() => update({ action: "stop" })}>
            关闭访问入口
          </button>
        </>
      ) : (
        <>
          <p>
            开启独立 HTTPS
            入口，仅供一个浏览器扫码访问。原机仍需分别同意屏幕共享和控制。
          </p>
          {info?.tailnet && (
            <>
              <p>
                同一 Tailscale 网络可自动申请受信证书，需开启 MagicDNS 和
                HTTPS。签发会将本机域名写入公开证书透明度日志。
              </p>
              <button
                disabled={busy}
                onClick={() => update({ action: "tailnet" })}
              >
                使用 Tailscale 自动证书
              </button>
            </>
          )}
          <p>普通局域网需要访问设备预先信任本机证书。</p>
          {info?.addresses.map((host) => (
            <button
              key={host}
              disabled={busy}
              onClick={() => update({ action: "start", host })}
            >
              开启同屏访问 · {host}
            </button>
          ))}
          {!info?.addresses.length && <p>请连接可信局域网。</p>}
        </>
      )}
    </details>
  );
}
export function MobileWall() {
  const [data, set] = useState<{
    approved?: boolean;
    challenge?: string;
    expires: number;
    peers?: Snapshot["peers"];
  }>();
  const [code, change] = useState("");
  const [error, warn] = useState("");
  const [closed, end] = useState(false);
  const wall = useWall(data?.peers ?? []);
  useEffect(() => {
    if (closed) return;
    let alive = true,
      timer: number;
    async function refresh() {
      try {
        const info = await request("/mobile/status");
        if (alive) {
          set(info);
          warn("");
        }
      } catch (e) {
        if (alive && String(e) !== "Error: 401") {
          end(true);
          return;
        }
      }
      if (alive) timer = window.setTimeout(refresh, 1800);
    }
    const token = new URLSearchParams(location.hash.slice(1)).get("join");
    if (location.hash) history.replaceState(null, "", "/");
    if (token) {
      void request("/mobile/join", { token })
        .then((info) => {
          if (alive) set(info);
        })
        .catch(() => {
          if (alive) warn("二维码无效、已使用或过期，请重新生成。");
        })
        .finally(() => {
          if (alive) timer = window.setTimeout(refresh, 1200);
        });
    } else void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [closed]);
  if (closed)
    return (
      <main className="setup">同屏访问已结束。请联系管理电脑重新开启。</main>
    );
  return (
    <main className="mobileWall">
      <div className="intro">
        <h2>
          <PanelsTopLeft />
          MultiWork · 远程同屏
        </h2>
        {data && (
          <button
            onClick={() => {
              end(true);
              void request("/mobile/leave", {}).catch(() => {});
            }}
          >
            断开访问
          </button>
        )}
      </div>
      {data?.approved ? (
        <>
          <p>
            本次访问至 {new Date(data.expires).toLocaleTimeString()}
            。每台电脑同一时间仅限一个查看窗口。
          </p>
          <ScreenWall wall={wall} />
          {!wall.shared.length && (
            <p>暂无共享画面。请在目标电脑选择共享屏幕。</p>
          )}
          {data.peers?.map((p) => (
            <div className="row" key={p.id}>
              <b>
                {p.name} · {p.os}
              </b>
              {p.sharing ? (
                <button onClick={() => wall.open(p.id)}>查看共享屏幕</button>
              ) : (
                <span>未共享</span>
              )}
            </div>
          ))}
        </>
      ) : data?.challenge ? (
        <section className="grant">
          <h2>确认码 {data.challenge}</h2>
          <p>请在管理电脑核对上述确认码并允许访问。</p>
        </section>
      ) : (
        <form
          className="grant"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              set(await request("/mobile/join", { code }));
              change("");
              warn("");
            } catch {
              warn("访问码无效、过期或入口已被使用。请在管理电脑核实。");
            }
          }}
        >
          <label>
            一次性访问码
            <input
              inputMode="numeric"
              maxLength={8}
              autoComplete="off"
              value={code}
              onChange={(e) => change(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          <p>管理电脑打开「手机、平板或其他电脑访问同屏」生成访问码。</p>
          {error && <p role="alert">{error}</p>}
          <button disabled={code.length !== 8} className="primary">
            申请访问
          </button>
        </form>
      )}
    </main>
  );
}
