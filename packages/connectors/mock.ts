import type { Action, Snapshot } from "../contracts/index.ts";
export function initial(): Snapshot {
  return {
    revision: 1,
    online: true,
    observedAt: Date.now(),
    devices: [
      {
        id: "01",
        name: "Studio Pro",
        os: "macOS",
        project: "Atlas",
        task: "确认新依赖的安装请求",
        status: "waiting",
        agent: "Codex",
      },
      {
        id: "02",
        name: "Render PC",
        os: "Windows",
        project: "Atlas",
        task: "运行图形回归测试",
        status: "running",
        agent: "Codex",
      },
      {
        id: "03",
        name: "Dev Mini",
        os: "Linux",
        project: "—",
        task: "尚未观测到任务",
        status: "unknown",
        agent: "—",
      },
    ],
  };
}
export function transition(s: Snapshot, action: Action): Snapshot | null {
  const revision = s.revision + 1;
  if (action === "reset") return { ...initial(), revision };
  if (action === "disconnect" && s.online)
    return { ...s, online: false, revision };
  if (action === "connect" && !s.online)
    return { ...s, online: true, observedAt: Date.now(), revision };
  if (
    action === "resolve" &&
    s.online &&
    s.devices.some((d) => d.status === "waiting")
  )
    return {
      ...s,
      revision,
      observedAt: Date.now(),
      devices: s.devices.map((d) =>
        d.status === "waiting"
          ? { ...d, status: "running", task: "验证依赖与构建配置" }
          : d,
      ),
    };
  return null;
}
