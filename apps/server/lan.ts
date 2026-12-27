import { networkInterfaces } from "node:os";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";

export function addresses() {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter(
      (x) =>
        x.family === "IPv4" &&
        !x.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(x.address),
    )
    .map((x) => x.address);
}
// The secondary listener never registers the dashboard, login, or admin routes.
export async function gateway(
  app: FastifyInstance,
  host: string,
  folder: string,
  port = 4181,
) {
  if (host !== "127.0.0.1" && !addresses().includes(host))
    throw Error("Private address required");
  const { cert, key, fingerprint } = certificate(host, folder);
  const listener = Fastify({
    https: { cert, key },
    bodyLimit: 500000,
    requestTimeout: 10000,
  });
  registerGateway(listener, app);
  const origin = await listener.listen({ host, port });
  return { origin, fingerprint, close: () => listener.close() };
}
export function certificate(host: string, folder: string) {
  if (host !== "127.0.0.1" && !addresses().includes(host))
    throw Error("Private address required");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const keyFile = folder + "/" + host + ".key",
    certFile = folder + "/" + host + ".pem";
  if (!existsSync(certFile) && process.env.MW_COMPANION_EXE) {
    const pair = JSON.parse(
      execFileSync(process.env.MW_COMPANION_EXE, ["--lan-cert", host], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
      }),
    );
    writeFileSync(keyFile, pair.key, { mode: 0o600 });
    writeFileSync(certFile, pair.cert, { mode: 0o600 });
  } else if (!existsSync(certFile))
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "180",
        "-keyout",
        keyFile,
        "-out",
        certFile,
        "-subj",
        "/CN=" + host,
        "-addext",
        "extendedKeyUsage=serverAuth",
        "-addext",
        "basicConstraints=critical,CA:FALSE",
        "-addext",
        "subjectAltName=IP:" + host,
      ],
      { stdio: "ignore" },
    );
  const cert = readFileSync(certFile);
  const fingerprint = new X509Certificate(cert).fingerprint256.replaceAll(
    ":",
    "",
  );
  return { cert, key: readFileSync(keyFile), fingerprint };
}
function registerGateway(listener: FastifyInstance, app: FastifyInstance) {
  for (const url of ["/agent/enroll", "/agent/heartbeat", "/agent/share"]) {
    listener.post(url, async (req, res) => {
      if (req.headers.origin) return res.code(403).send();
      const r = await app.inject({
        method: "POST",
        url,
        headers: {
          host: "localhost",
          authorization: req.headers.authorization ?? "",
          "content-type": "application/json",
        },
        payload: JSON.stringify(req.body),
      });
      return res
        .header("Cache-Control", "no-store")
        .type("application/json")
        .code(r.statusCode)
        .send(r.body);
    });
  }
}
