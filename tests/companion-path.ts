import { resolve } from "node:path";

export const companionPath = resolve(
  process.env.MW_TEST_ARTIFACTS ?? "artifacts",
  process.platform === "win32"
    ? "win-x64/MultiWork.exe"
    : "osx-arm64/MultiWork",
);
