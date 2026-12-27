import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { request } from "node:https";
import { createApp } from "../apps/server/app.ts";

test("本机真实 HTTPS 握手、登录、读快照和来源校验", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mw-tls-"));
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        "key",
        "-out",
        "cert",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=IP:127.0.0.1,DNS:mw.example",
      ],
      { cwd: dir, stdio: "ignore" },
    );
    const cert = readFileSync(join(dir, "cert"));
    const key = "test".repeat(12);
    const publicOrigin = "https://mw.example:8443";
    const app = createApp({
      tls: { cert, key: readFileSync(join(dir, "key")) },
      key,
      publicOrigin,
      read: async () => [],
    });
    try {
      const url = await app.listen({ host: "127.0.0.1", port: 0 });
      assert.match(url, /^https:/);
      function call(path: string, cookie = "", origin = publicOrigin) {
        return new Promise<{ code: number; cookie: string; body: string }>(
          (resolve, reject) => {
            const req = request(
              url + path,
              {
                ca: cert,
                method: path === "/login" ? "POST" : "GET",
                headers: {
                  host: "mw.example:8443",
                  origin,
                  cookie,
                  "content-type": "application/json",
                },
              },
              (res) => {
                let body = "";
                res.on("data", (chunk) => (body += chunk));
                res.on("end", () =>
                  resolve({
                    code: res.statusCode!,
                    cookie: res.headers["set-cookie"]?.[0] ?? "",
                    body,
                  }),
                );
              },
            );
            req.on("error", reject);
            req.end(path === "/login" ? JSON.stringify({ key }) : undefined);
          },
        );
      }
      assert.equal(
        (await call("/login", "", "https://other.example")).code,
        403,
      );
      const login = await call("/login");
      assert.equal(login.code, 204);
      assert.match(login.cookie, /; Secure/);
      const data = await call("/api/v1/snapshot", login.cookie.split(";")[0]);
      assert.equal(data.code, 200);
      assert.equal(JSON.parse(data.body).live, true);
    } finally {
      await app.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
