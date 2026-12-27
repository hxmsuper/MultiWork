import WebSocket from "ws";
import { z } from "zod";
import { origin } from "./hapi.ts";
const groups = z.record(
  z.string(),
  z.array(
    z.object({
      _id: z.string(),
      name: z.string(),
      conn: z.number().int().nullish(),
    }),
  ),
);
export function nodes(
  raw: unknown,
  web: string,
  bindings: Record<string, string>,
) {
  const ids = new Set<string>();
  return Object.values(groups.parse(raw))
    .flat()
    .map((n) => {
      const id = n._id.split("/").at(-1)!;
      if (!/^[a-zA-Z0-9@$._-]+$/.test(id) || ids.has(id))
        throw Error("invalid node");
      ids.add(id);
      const url = new URL(origin(web));
      url.searchParams.set("node", id);
      url.searchParams.set("viewmode", "11");
      return {
        id,
        name: n.name,
        connected: Boolean((n.conn ?? 0) & 1),
        url: url.href,
        machineId: Object.hasOwn(bindings, id) ? bindings[id] : undefined,
      };
    });
}
export function mesh(
  api: string,
  user: string,
  password: string,
  bindings: Record<string, string>,
  web = api,
) {
  const url = origin(api).replace(/^http/, "ws") + "/control.ashx";
  const auth = [user, password]
    .map((x) => Buffer.from(x).toString("base64"))
    .join(",");
  return () =>
    new Promise<ReturnType<typeof nodes>>((resolve, reject) => {
      const ws = new WebSocket(url, {
        headers: { "x-meshauth": auth },
        handshakeTimeout: 4000,
        maxPayload: 4194304,
      });
      const timer = setTimeout(() => ws.terminate(), 6000);
      ws.on("error", reject);
      ws.on("close", () => {
        clearTimeout(timer);
        reject(Error("closed"));
      });
      ws.on("open", () =>
        ws.send(JSON.stringify({ action: "nodes", responseid: "multiwork" })),
      );
      ws.on("message", (raw) => {
        try {
          const packet = JSON.parse(raw.toString());
          if (packet.action === "nodes" && packet.responseid === "multiwork") {
            resolve(nodes(packet.nodes, web, bindings));
            ws.close();
          }
        } catch (e) {
          reject(e);
          ws.terminate();
        }
      });
    });
}
