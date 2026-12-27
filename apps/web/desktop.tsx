import { useEffect, useRef, useState } from "react";
export function Desktop({ peer }: { peer: string }) {
  const [status, set] = useState("等待画面…");
  const [frame, image] = useState("");
  const exit = useRef(() => {});
  useEffect(() => {
    const viewer = crypto.randomUUID();
    let closed = false,
      revision = 0,
      timer: number | undefined;
    async function signal(action: string) {
      const r = await fetch("/api/v1/desktop/" + peer, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, viewer, revision }),
        signal: AbortSignal.timeout(5500),
        keepalive: action === "stop",
      });
      if (!r.ok) throw Error(String(r.status));
      return r.json();
    }
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      void signal("stop").catch(() => {});
      image("");
      set("共享已结束");
    }
    exit.current = close;
    async function read() {
      try {
        const result = await signal("read");
        if (closed) return;
        if (result.frame) {
          image("data:image/jpeg;base64," + result.frame);
          set("实时预览 · 只读");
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
          onClick={(e) => void e.currentTarget.requestFullscreen?.()}
        />
      )}
    </section>
  );
}
