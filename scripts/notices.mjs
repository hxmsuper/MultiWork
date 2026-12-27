import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const rid = process.argv[2];
const assets = JSON.parse(
  readFileSync("apps/companion/obj/project.assets.json", "utf8"),
);
const version =
  assets.project.frameworks[Object.keys(assets.project.frameworks)[0]]
    .downloadDependencies;
const notices = [
  "MultiWork · https://github.com/hxmsuper/MultiWork · AGPL-3.0-only",
];
for (const prefix of [
  "microsoft.netcore.app.runtime.",
  "microsoft.aspnetcore.app.runtime.",
]) {
  const pack = prefix + rid;
  const entry = version.find((x) => x.name.toLowerCase() === pack);
  if (!entry) throw Error(pack);
  const v = entry.version.match(/\d+\.\d+\.\d+/)[0];
  const folder = Object.keys(assets.packageFolders)
    .map((root) => join(root, pack, v))
    .find((x) => existsSync(x));
  if (!folder) throw Error(pack);
  notices.push(pack + " " + v);
  for (const f of ["LICENSE.TXT", "THIRD-PARTY-NOTICES.TXT"]) {
    if (f === "LICENSE.TXT" && !existsSync(join(folder, f))) continue;
    notices.push(readFileSync(join(folder, f), "utf8"));
  }
}
writeFileSync("artifacts/" + rid + "/NOTICES.txt", notices.join("\n"));
