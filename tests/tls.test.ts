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

import { tailnet } from "../apps/server/tailnet.ts";
test("Tailscale 仅为本机私网域名取证，拒绝地址和证书错配", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mw-tail-"));
  try {
    const name = "laptop.work-test.ts.net";
    const key = join(dir, "test.key"),
      cert = join(dir, "test.pem");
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
        "-subj",
        "/CN=" + name,
        "-addext",
        "subjectAltName=DNS:" + name,
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    const pem = readFileSync(cert, "utf8") + readFileSync(key, "utf8");
    const calls: string[][] = [];
    const mock = (dns = name, ip = "100.65.0.1") =>
      tailnet(async (args) => {
        calls.push(args);
        return args[0] === "status"
          ? JSON.stringify({
              BackendState: "Running",
              Self: { DNSName: dns + ".", TailscaleIPs: [ip] },
            })
          : pem;
      });
    const result = await mock();
    assert.equal(result.dns, name);
    assert.equal(result.host, "100.65.0.1");
    assert.deepEqual(calls[1], [
      "cert",
      "--cert-file",
      "-",
      "--key-file",
      "-",
      name,
    ]);
    await assert.rejects(mock("invalid.example"));
    await assert.rejects(mock(name, "100.128.0.1"));
    assert.equal(calls.length, 4);
    await assert.rejects(mock("other.work-test.ts.net"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
