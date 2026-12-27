import { bundleTunnel } from "./tunnel.mjs";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  existsSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
const rid = process.argv[2],
  mac = rid === "osx-arm64";
if (!mac && rid !== "win-x64") throw Error("Unsupported target");
const root = resolve("artifacts", rid);
const version = "22.24.0";
const prefix = "node-v" + version + "-" + (mac ? "darwin-arm64" : "win-x64");
const file = prefix + (mac ? ".tar.gz" : ".zip");
const archive = resolve("artifacts/deps", file);
const sha = mac
  ? "3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b"
  : "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366";
mkdirSync("artifacts/deps", { recursive: true });
if (!existsSync(archive))
  execFileSync(
    "curl",
    [
      "-fsSL",
      "--retry",
      "4",
      "https://nodejs.org/dist/v" + version + "/" + file,
      "-o",
      archive,
    ],
    { stdio: "inherit" },
  );
if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== sha)
  throw Error("Node.js integrity check failed");
const node = mac ? "node" : "node.exe";
execFileSync("tar", [
  "-xf",
  archive,
  "-C",
  root,
  "--strip-components",
  mac ? "2" : "1",
  prefix + (mac ? "/bin/" : "/") + node,
]);
chmodSync(join(root, node), 0o755);
const licenses = [
  bundleTunnel(root, mac),
  execFileSync("tar", ["-xOf", archive, prefix + "/LICENSE"], {
    maxBuffer: 8 * 1024 * 1024,
    encoding: "utf8",
  }),
];
const common = {
  bundle: true,
  metafile: true,
  minify: true,
  legalComments: "eof",
};
const server = await build({
  ...common,
  entryPoints: ["apps/server/launcher.ts"],
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: join(root, "desktop.cjs"),
});
const web = await build({
  ...common,
  entryPoints: ["apps/web/main.tsx"],
  outdir: join(root, "dist"),
});
mkdirSync(join(root, "apps/web"), { recursive: true });
copyFileSync("apps/web/index.html", join(root, "apps/web/index.html"));
copyFileSync("LICENSE", join(root, "LICENSE"));
const modules = new Set();
for (const input of [
  ...Object.keys(server.metafile.inputs),
  ...Object.keys(web.metafile.inputs),
]) {
  const folder = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1];
  if (folder) modules.add(folder);
}
for (const folder of [...modules].sort()) {
  const manifest = JSON.parse(readFileSync(join(folder, "package.json")));
  const license = readdirSync(folder).find((f) => /^licen[cs]e($|\.)/i.test(f));
  licenses.push(
    manifest.name + " " + manifest.version + " " + manifest.license,
  );
  if (license) licenses.push(readFileSync(join(folder, license), "utf8"));
  else if (manifest.name === "abstract-logging")
    licenses.push(
      "Copyright James Sumners, MIT (http://jsumners.mit-license.org/)",
      readFileSync("node_modules/react/LICENSE", "utf8").replace(
        /Copyright[^\n]+/,
        "Copyright James Sumners",
      ),
    );
  else throw Error("Check license: " + folder);
}
writeFileSync(join(root, "RUNTIME-NOTICES.txt"), licenses.join("\n"));
