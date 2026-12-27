import { createApp } from "./app.ts";
import { hapi } from "../../packages/connectors/hapi.ts";
import { mesh } from "../../packages/connectors/mesh.ts";
import { readFileSync } from "node:fs";
import { z } from "zod";
const config = z.object({
  tls: z
    .object({ host: z.ipv4(), certFile: z.string(), keyFile: z.string() })
    .optional(),
  key: z.string(),
  publicOrigin: z.string().optional(),
  hapi: z
    .object({
      api: z.string(),
      web: z.string().optional(),
      token: z.string().min(1),
    })
    .optional(),
  mesh: z
    .object({
      api: z.string(),
      web: z.string().optional(),
      invite: z.string().optional(),
      user: z.string(),
      password: z.string(),
      bindings: z.record(z.string(), z.string()).default({}),
    })
    .optional(),
});
const file = process.env.MULTIWORK_CONFIG;
const c = file ? config.parse(JSON.parse(readFileSync(file, "utf8"))) : null;
const tls = c?.tls;
if (
  tls &&
  (!c?.publicOrigin ||
    !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.)/.test(
      tls.host,
    ))
)
  throw Error("Require private IPv4 bind and publicOrigin");
if (c?.mesh?.invite) {
  const invite = new URL(c.mesh.invite);
  if (
    invite.protocol !== "https:" ||
    invite.username ||
    invite.password ||
    invite.origin !== new URL(c.mesh.web ?? c.mesh.api).origin
  )
    throw Error("Require same-origin MeshCentral HTTPS invitation");
}
const app = createApp(
  c
    ? {
        tls: tls
          ? { cert: readFileSync(tls.certFile), key: readFileSync(tls.keyFile) }
          : undefined,
        key: c.key,
        meshInvite: c.mesh?.invite,
        peersFile: file + ".devices.local.json",
        publicOrigin: c.publicOrigin,
        read: c.hapi
          ? hapi(c.hapi.api, c.hapi.token, c.hapi.web)
          : async () => [],
        readMesh: c.mesh
          ? mesh(
              c.mesh.api,
              c.mesh.user,
              c.mesh.password,
              c.mesh.bindings,
              c.mesh.web,
            )
          : undefined,
      }
    : undefined,
);
console.log(
  await app.listen({
    host: tls?.host ?? "127.0.0.1",
    port: tls ? Number(new URL(c!.publicOrigin!).port || 443) : c ? 4179 : 4178,
  }),
);
