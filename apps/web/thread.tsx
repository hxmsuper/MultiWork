import { useState, useEffect } from "react";
export function Thread({
  peer,
  id,
  direct,
  write,
}: {
  peer: string;
  id: string;
  direct?: boolean;
  write: boolean;
}) {
  const [latest, set] = useState<string>();
  const [text, change] = useState("");
  const [busy, wait] = useState(false);
  const [status, show] = useState("");
  const path = "/api/v1/peers/" + peer;
  useEffect(() => {
    let done = false;
    async function read() {
      try {
        const r = await fetch(path + "/replies", {
          signal: AbortSignal.timeout(3500),
        });
        const data = r.ok
          ? (await r.json()).replies.find(
              (row: { id: string }) => row.id === id,
            )?.reply
          : null;
        if (!done) set(data || undefined);
      } catch {
        if (!done) set(undefined);
      }
    }
    void read();
    const timer = setInterval(read, 4000);
    return () => {
      done = true;
      clearInterval(timer);
    };
  }, [peer, id]);
  return (
    <details className="thread">
      <summary>
        {write
          ? direct
            ? "Codex 原线程 · 空闲时发送任务"
            : "内置 HAPI · 发送任务"
          : "只读跟踪 · 最近记录"}{" "}
        · {id.slice(-8)}
      </summary>
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {latest || "等待可用的助手回复，记录时间不代表运行状态。"}
      </p>
      {write && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              !text.trim() ||
              busy ||
              !confirm("将任务发送给该电脑上的原始 Codex 线程？")
            )
              return;
            wait(true);
            show("等待设备确认…");
            try {
              const r = await fetch(path + "/message", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ session: id, text }),
                signal: AbortSignal.timeout(21000),
              });
              if (!r.ok) throw Error();
              change("");
              show(
                direct
                  ? "Codex 已接收，请在原窗口处理审批。"
                  : "HAPI 已接收，请在原窗口处理审批。",
              );
            } catch {
              show("未确认送达，请先检查原窗口，避免重复执行。");
            } finally {
              wait(false);
            }
          }}
        >
          <textarea
            value={text}
            onChange={(e) => change(e.target.value)}
            disabled={busy}
            maxLength={4000}
            aria-label="后续任务"
            placeholder="向原线程发送后续任务"
          />
          <button disabled={busy || !text.trim()}>发送至原线程</button>
          <p role="status">{status}</p>
        </form>
      )}
    </details>
  );
}
