// Builds everything for the computer it runs on. Usage: node build/package.mjs win|linux|mac [x64|arm64] [target]
// PyInstaller cannot build for another system or processor, so neither can this.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const [system, arch = process.arch, target] = process.argv.slice(2);
const host = { win32: "win", linux: "linux", darwin: "mac" }[process.platform];
if (system !== host || arch !== process.arch) {
  console.error(`error: ${system} ${arch} packages must be built on ${system} ${arch}. This is ${host} ${process.arch}.`);
  process.exit(1);
}
const run = (script, ...args) => execFileSync(process.execPath, [path.join(root, script), ...args], { cwd: root, stdio: "inherit" });
run("node_modules/typescript/bin/tsc", "--noEmit");
run("build/engine.mjs");
run("node_modules/vite/bin/vite.js", "build");
run("node_modules/electron-builder/cli.js", `--${system}`, ...(target ? [target] : []), `--${arch}`, "--publish", "never");
run("build/checksums.mjs");
