import { useState, useEffect } from "react";
type Approval = {
  decline: boolean;
  ticket: string;
  command: string;
  cwd: string;
  reason: string;
};
type Detail = {
  reply?: string;
  history?: { role: "assistant" | "user"; text: string }[];
  pending?: Approval[];
  activity?: string;
};
export function Thread({
  peer,
  id,
  direct,
  queue,
  openApproval,
  write,
}: {
  peer: string;
  id: string;
  direct?: boolean;
  queue?: boolean;
  openApproval?: () => void;
  write: boolean;
}) {
  const [detail, set] = useState<Detail>();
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
            )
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
  async function decide(item: Approval, decision: "accept" | "decline") {
    if (
      busy ||
      !confirm(
        (decision === "accept" ? "仅允许执行这一次？" : "拒绝执行这条命令？") +
          "\n" +
          item.cwd +
          "\n" +
          item.command,
      )
    )
      return;
    wait(true);
    try {
      const r = await fetch(path + "/message", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: id, ticket: item.ticket, decision }),
        signal: AbortSignal.timeout(21000),
      });
      if (!r.ok) throw Error();
      show("已向原进程发送决定，请核对任务状态。");
    } catch {
      show("请求已失效或未能确认，请核对原会话。");
    } finally {
      wait(false);
    }
  }
  return (
    <details className="thread">
      <summary>
        {queue
          ? "Codex 原线程 · 排队发送"
          : write
            ? direct
              ? "Codex 原线程 · 空闲时发送任务"
              : "内置 HAPI · 发送任务"
            : "只读跟踪 · 最近记录"}{" "}
        · {id.slice(-8)}
      </summary>
      {detail?.history?.length ? (
        <div
          style={{
            maxHeight: "45vh",
            overflow: "auto",
            overflowWrap: "anywhere",
          }}
        >
          {detail.history.map((m, i) => (
            <p key={i} style={{ whiteSpace: "pre-wrap" }}>
              <b>{m.role === "user" ? "你" : "Codex"}</b>
              <br />
              {m.text}
            </p>
          ))}
        </div>
      ) : (
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {detail?.reply || "等待可用的助手回复，记录时间不代表运行状态。"}
        </p>
      )}
      {write &&
        direct &&
        detail?.pending?.map((a) => (
          <fieldset key={a.ticket}>
            <legend>命令审批 · 仅本次</legend>
            <p>{a.reason}</p>
            <p>工作目录 {a.cwd}</p>
            <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {a.command}
            </pre>
            {a.decline ? (
              <button disabled={busy} onClick={() => void decide(a, "decline")}>
                拒绝执行
              </button>
            ) : (
              <p>原进程未提供单独拒绝。可保留待处理。</p>
            )}
            <button disabled={busy} onClick={() => void decide(a, "accept")}>
              仅允许一次
            </button>
          </fieldset>
        ))}
      {!write &&
        (openApproval ? (
          <button type="button" onClick={openApproval}>
            远控处理审批
          </button>
        ) : (
          <p>
            如需远控审批，请在原机连接助手第 ③
            步共享整个屏幕，再从这里打开画面。
          </p>
        ))}
      {queue && (
        <p>
          运行中的任务会先完成。已加载的空闲线程通常每 10
          秒检查队列。断开连接不会取消已排队任务。审批仍在原窗口。
        </p>
      )}
      {(write || queue) && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              !text.trim() ||
              busy ||
              !confirm(
                queue
                  ? "将任务加入原线程队列？可能稍后执行并修改文件，断开连接不会取消。"
                  : "将任务发送给该电脑上的原始 Codex 线程？",
              )
            )
              return;
            wait(true);
            show("等待设备确认…");
            try {
              const r = await fetch(path + "/message", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  session: id,
                  text,
                  queue: queue || undefined,
                }),
                signal: AbortSignal.timeout(21000),
              });
              if (!r.ok) throw Error();
              change("");
              show(
                queue
                  ? "Codex 已确认入队，尚未确认执行。"
                  : direct
                    ? "Codex 已接收。未同步的审批仍需在原窗口处理。"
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
          <button
            disabled={
              busy ||
              !text.trim() ||
              (!!detail?.activity && detail.activity !== "idle")
            }
          >
            {queue ? "加入原线程队列" : "发送至原线程"}
          </button>
          <p role="status">{status}</p>
        </form>
      )}
    </details>
  );
}
