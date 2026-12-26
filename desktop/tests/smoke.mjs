// Starts a packaged Linux or macOS application on synthetic sessions and hands one over to a mocked CLI in a terminal.
// Usage: node tests/smoke.mjs <executable>. For Windows use package.mjs, which also tests the installer.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const mac = process.platform === "darwin";
assert(process.platform !== "win32" && process.argv[2], "Usage, on Linux or macOS: node tests/smoke.mjs <executable>");
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ai-bridge-smoke-")));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, test, seconds) => {
  for (const end = Date.now() + seconds * 1000; ;) { try { const value = await test(); if (value) return value; } catch { /* not yet */ } assert(Date.now() < end, `Timed out: ${what}`); await sleep(250); }
};
const ok = text => console.log(`ok  ${text}`);

const made = JSON.parse(execFileSync(process.env.AI_BRIDGE_PYTHON || "python3", ["-B", path.join(here, "fixture.py"), temp], { encoding: "utf8" }));
const env = Object.fromEntries(Object.entries(made.env).filter(([key]) => !/^(PYTHON|AI_BRIDGE_|NODE|npm_)/i.test(key)));
const tools = path.join(temp, "tools"), log = path.join(temp, "agent.txt"), agent = path.join(tools, "claude");
fs.mkdirSync(tools);
const program = (file, text) => fs.writeFileSync(file, text, { mode: 0o755 });
// Reports where and how it was started. "agents" is the question whether other sessions are open.
program(agent, `#!/bin/sh\n[ "$1" = agents ] && { echo '[]'; exit 0; }\n{ pwd; for a in "$@"; do printf '%s\\n' "$a"; done; echo END; } > '${log}'\n`);
if (!mac) program(path.join(tools, "xterm"), '#!/bin/sh\nshift\nexec "$@"\n'); // stands in for a terminal window
Object.assign(env, { PATH: `${tools}:/usr/bin:/bin`, AI_BRIDGE_CLAUDE_EXE: agent });

const child = spawn(path.resolve(process.argv[2]), ["--remote-debugging-port=9413", `--user-data-dir=${path.join(temp, "profile")}`], { env, cwd: temp, stdio: "inherit" });
const exit = new Promise(r => { child.on("exit", code => r(code)); child.on("error", error => r(String(error))); });
try {
  const browser = await until("the application to start", () => chromium.connectOverCDP("http://127.0.0.1:9413"), 60);
  const page = await until("the window", () => browser.contexts()[0].pages()[0], 20);
  page.setDefaultTimeout(30_000);
  await page.getByText("158 of 158 sessions").first().waitFor();
  assert.match(page.url(), /app\.asar\/dist\/index\.html$/);
  ok("the packaged application starts and lists synthetic sessions from its bundled engine");
  const button = label => page.getByRole("button", { name: label, exact: true });
  await button("Providers").click();
  assert.equal(await page.locator("tbody th[scope=row]").count(), 8);
  ok("provider discovery");
  await button("Sessions").click();
  await page.getByRole("searchbox").fill("parcel validation");
  await button("Hand over Add parcel validation").click();
  await page.getByRole("radio", { name: "Claude Code" }).click();
  await page.getByRole("textbox", { name: "Instructions" }).fill("Finish it. Größe: ü ✓");
  await button("Prepare preview").click();
  await page.getByRole("checkbox", { name: /^I reviewed this text/ }).click();
  await page.waitForFunction(() => document.querySelector("[role=checkbox][aria-checked=true]:not([disabled])"));
  ok("prepares and approves a handover");
  await button("Start Claude Code CLI").click();
  const lines = await until("the mocked CLI", () => { const text = fs.readFileSync(log, "utf8"); return text.endsWith("END\n") && text.split("\n"); }, 45);
  assert.equal(lines[0], made.parcel); assert.equal(lines[1], "--add-dir"); assert.equal(lines[3], "--");
  assert.match(lines[4], /^Read the AI Bridge handover file at .*HANDOVER\.md/);
  ok(`starts a mocked CLI in ${mac ? "Terminal" : "a stand-in terminal"} with the right folder and arguments`);
  if (!mac) { // on macOS an application stays open without windows
    await page.close();
    assert.equal(await Promise.race([exit, sleep(20_000).then(() => "still running")]), 0);
    ok("quits with its window");
  }
} finally {
  child.kill();
  await Promise.race([exit, sleep(5000)]);
  try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { console.log(`Left behind: ${temp}`); }
}
process.exit(0);
