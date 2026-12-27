import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const dir = ".multiwork";
mkdirSync(dir, { recursive: true, mode: 0o700 });
const home = process.env.HAPI_HOME || join(homedir(), ".hapi");
const path = join(home, "settings.json");
const settings = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
const token = process.env.CLI_API_TOKEN || settings.cliApiToken;

const api =
  process.env.HAPI_API_URL || settings.apiUrl || "http://127.0.0.1:3006";
const key = randomBytes(32).toString("hex");
writeFileSync(
  join(dir, "live.json"),
  JSON.stringify({ key, hapi: token ? { api, token } : undefined }, null, 2),
  { mode: 0o600, flag: "wx" },
);
writeFileSync(join(dir, "access.txt"), key, { mode: 0o600, flag: "wx" });
console.log("Created private .multiwork/live.json and .multiwork/access.txt");
