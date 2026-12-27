export type Action = "resolve" | "disconnect" | "connect" | "reset";
export type Device = {
  id: string;
  name: string;
  os: string;
  project: string;
  task: string;
  status: "running" | "waiting" | "unknown" | "connected" | "inactive";
  agent: string;
  machineId?: string;
  sessionUrl?: string;
  requests?: number;
};
export type Snapshot = {
  revision: number;
  online: boolean;
  observedAt: number;
  devices: Device[];
  peers?: {
    name: string;
    id: string;
    os: string;
    seen: number;
    sharing?: boolean;
    approvals?: number;
    running?: boolean;
    meshId?: string;
    capabilities?: {
      machineId?: string;
      attached?: string[];
      direct?: boolean;
      embedded?: boolean;
      queued?: string[];
      following?: string[];
      rustdesk?: string;
      codex?: string;
      anydesk?: string;
      mesh?: boolean;
    };
    recent: { label: string; time: number }[] | null;
  }[];
  live?: boolean;
  issue?: string;
  mesh?: {
    online: boolean;
    nodes: {
      id: string;
      name: string;
      connected: boolean;
      url: string;
      machineId?: string;
    }[];
  };
};
