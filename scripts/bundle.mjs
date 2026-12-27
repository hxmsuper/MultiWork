import { execFileSync as run } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  copyFileSync,
  chmodSync,
  appendFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
const rid = process.argv[2],
  mac = rid === "osx-arm64";
if (!mac && rid !== "win-x64") throw Error("Unsupported package");
const out = resolve("artifacts", rid),
  cache = resolve("artifacts/deps");
mkdirSync(cache, { recursive: true });
const platform = mac ? "darwin-arm64" : "win32-x64";
const archive = cache + "/" + platform + ".tgz";
const digest = mac
  ? "XG3MSKvNYwlE+58FITLuqd+F0kChTZoORTZQhkJ16Qw9rKJZc+0AcTSYrwiFpG0RLFb2VwR6HlbITpHxUE0Tvg=="
  : "jhygw2Vn44PTio/8FFq9X8h+FCoV3RoO4qYtAb6u5aSe9ZGczI+sqeAI6Tc6fNOWeMDzwWPZ+7F0WHthWLiutQ==";
function verified(path, url, hash, alg = "sha256") {
  const valid = () =>
    existsSync(path) &&
    createHash(alg)
      .update(readFileSync(path))
      .digest(alg === "sha512" ? "base64" : "hex") === hash;
  if (!valid())
    run("curl", ["-fLsS", "--retry", "4", url, "-o", path], {
      stdio: "inherit",
    });
  if (!valid()) throw Error("Integrity failure " + path);
}
verified(
  archive,
  "https://registry.npmjs.org/@twsxtd/hapi-" +
    platform +
    "/-/hapi-" +
    platform +
    "-0.37.4.tgz",
  digest,
  "sha512",
);
const bin = mac ? "hapi" : "hapi.exe";
run("tar", [
  "-xzf",
  archive,
  "-C",
  out,
  "--strip-components",
  "2",
  "package/bin/" + bin,
]);
chmodSync(out + "/" + bin, 0o755);
const url =
  "https://github.com/rustdesk/rustdesk/releases/download/1.5.5/rustdesk-1.5.5-";
if (mac) {
  const mount = cache + "/volume";
  verified(
    cache + "/RustDesk.dmg",
    url + "aarch64.dmg",
    "9ba7e31579d205f8e45aa2701f476f0bd42800f816a98167adec51202c98eb0a",
  );
  run("hdiutil", [
    "attach",
    "-nobrowse",
    "-readonly",
    "-mountpoint",
    mount,
    cache + "/RustDesk.dmg",
  ]);
  try {
    run("ditto", [mount + "/RustDesk.app", process.argv[3] + "/RustDesk.app"]);
  } finally {
    run("hdiutil", ["detach", mount]);
  }
} else {
  verified(
    cache + "/RustDesk.exe",
    url + "x86_64.exe",
    "24102101febd3cecd44a31b015c36221bb21bd5369a580435252b43353888cd9",
  );
  copyFileSync(cache + "/RustDesk.exe", out + "/RustDesk.exe");
}
appendFileSync(
  out + "/NOTICES.txt",
  "\nBundled independent upstream distributions (GNU AGPL v3, see LICENSE). Corresponding sources and build instructions:\nHAPI 0.37.4 - https://github.com/tiann/hapi/tree/v0.37.4\nRustDesk 1.5.5 - https://github.com/rustdesk/rustdesk/tree/1.5.5 (including linked submodules)\n",
);
