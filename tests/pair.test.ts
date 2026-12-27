import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../apps/server/app.ts";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
test("配对码轮换、单次使用、持久化、上报权限隔离、撤销", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mw-pair-"));
  const key = "k".repeat(48);
  const peersFile = join(dir, "peers.json");
  const start = () => createApp({ key, peersFile, read: async () => [] });
  let app = start();
  const admin = async () => {
    const headers = { host: "localhost", origin: "http://localhost" };
    const r = await app.inject({
      method: "POST",
      url: "/login",
      headers,
      payload: { key },
    });
    return {
      ...headers,
      cookie: String(r.headers["set-cookie"]).split(";")[0],
    };
  };
  try {
    const headers = await admin();
    const mint = async () =>
      (await app.inject({ method: "POST", url: "/api/v1/pairing", headers }))
        .json()
        .code.split("#")[1];
    const enroll = (code: string) =>
      app.inject({
        method: "POST",
        url: "/agent/enroll",
        payload: { code, name: "Desk", os: "Windows" },
      });
    const old = await mint(),
      code = await mint();
    assert.equal((await enroll(old)).statusCode, 403);
    const { id, token } = (await enroll(code)).json();
    assert.ok(token);
    assert.equal((await enroll(code)).statusCode, 403);
    assert.ok(!readFileSync(peersFile, "utf8").includes(token));
    await app.close();
    app = start();
    const beat = () =>
      app.inject({
        method: "POST",
        url: "/agent/heartbeat",
        headers: { authorization: token },
        payload: { recent: null },
      });
    assert.equal((await beat()).statusCode, 204);
    assert.equal(
      (
        await app.inject({
          url: "/api/v1/snapshot",
          headers: { authorization: token },
        })
      ).statusCode,
      401,
    );
    const fresh = await admin();
    const status = (
      await app.inject({ url: "/api/v1/snapshot", headers: fresh })
    ).json();
    assert.equal(status.peers[0].name, "Desk");
    assert.ok(status.peers[0].seen > 0);
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/peers/" + id + "/revoke",
          headers: fresh,
        })
      ).statusCode,
      204,
    );
    assert.equal((await beat()).statusCode, 401);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
