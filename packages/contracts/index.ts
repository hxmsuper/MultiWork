export type Action = "resolve" | "disconnect" | "connect" | "reset";
export type Device = {
  id: string;
  name: string;
  os: string;
  project: string;
  task: string;
  status: "running" | "waiting" | "unknown";
  agent: string;
};
export type Snapshot = {
  revision: number;
  online: boolean;
  observedAt: number;
  devices: Device[];
};
