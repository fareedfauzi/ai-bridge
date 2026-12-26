// Runs the real installer and portable executable from release/ on synthetic sessions, without Python or Node.js on PATH.
// It installs AI Bridge for the current user and removes it again, and refuses to start if a copy is already installed.
// Usage: npm run test:package [-- <folder for screenshots>]
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const release = path.join(here, "..", "release");
const shots = process.argv[2];
const { version: current } = JSON.parse(fs.readFileSync(path.join(here, "../package.json"), "utf8"));
const setupName = `AI-Bridge-${current}-Setup-x64.exe`, portableName = `AI-Bridge-${current}-Portable-x64.exe`;
const windows = process.env.SystemRoot;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-bridge-package-"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, test, seconds = 60) => {
  for (const end = Date.now() + seconds * 1000; ;) { try { const value = await test(); if (value) return value; } catch { /* not yet */ } assert(Date.now() < end, `Timed out: ${what}`); await sleep(250); }
};
const running = new Set();
const ok = text => console.log(`ok  ${text}`);
const processes = folder => JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command",
  "ConvertTo-Json @(Get-CimInstance Win32_Process -Filter \"Name='AI Bridge.exe' or Name='ai-bridge-engine.exe'\" | ForEach-Object { [string]$_.ExecutablePath })"], { encoding: "utf8" }))
  .filter(file => file.toLowerCase().includes(folder.toLowerCase()));

const startMenu = path.join(process.env.APPDATA, "Microsoft/Windows/Start Menu/Programs/AI Bridge.lnk");
const registered = () => /AI Bridge/.test(spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "/s", "/f", "AI Bridge", "/d"], { encoding: "utf8" }).stdout);
if (registered() || fs.existsSync(startMenu)) throw new Error("AI Bridge is already installed for this user. Uninstall it before running this test.");

const fake = path.join(temp, "agent.exe");
execFileSync(path.join(windows, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), ["/nologo", `/out:${fake}`, path.join(here, "fake_agent.cs")]);
const git = path.dirname(execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0]);

function home(name) {
  const root = path.join(temp, name);
  fs.mkdirSync(root);
  const made = JSON.parse(execFileSync(process.env.AI_BRIDGE_PYTHON || "python", ["-B", path.join(here, "fixture.py"), root], { encoding: "utf8" }));
  const env = Object.fromEntries(Object.entries(made.env).filter(([key]) => !/^(PYTHON|AI_BRIDGE_GUI|PATH$|NODE|npm_)/i.test(key)));
  Object.assign(env, { PATH: [path.join(windows, "System32"), windows, git].join(";"), AIB_TEST_LOG: path.join(root, "agent.jsonl"),
    AI_BRIDGE_PYTHON: path.join(root, "no-python.exe") });
  for (const provider of ["ANTIGRAVITY", "CODEX", "CLAUDE", "OPENCODE"]) env[`AI_BRIDGE_${provider}_EXE`] = fake;
  delete env.AI_BRIDGE_HOME; // use the application's own default location, inside the synthetic profile
  for (const program of ["python", "node"]) assert.notEqual(spawnSync(path.join(windows, "System32/where.exe"), [program], { env }).status, 0, `${program} is still on PATH`);
  return { ...made, root, env, store: path.join(env.LOCALAPPDATA, "AI Bridge/handovers") };
}

async function session(executable, { env }, port, work) {
  const started = Date.now();
  const child = spawn(executable, [`--remote-debugging-port=${port}`], { env, cwd: temp, stdio: "ignore" });
  running.add(child);
  const exit = new Promise(r => child.on("exit", code => { running.delete(child); r(code); }));
  const browser = await until("the application to start", () => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 90);
  const page = await until("the window", () => browser.contexts()[0].pages()[0]);
  page.setDefaultTimeout(30_000);
  try { await page.getByText("158 of 158 sessions").or(page.getByText("157 of 158 sessions")).first().waitFor({ timeout: 120_000 }); }
  catch (error) { console.error(`The window shows:\n${await page.locator("body").innerText()}`); throw error; }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  await work(page);
  await page.close(); // the last window closes, so the application must quit by itself
  assert.equal(await Promise.race([exit, sleep(30_000).then(() => "still running")]), 0);
  await browser.close().catch(() => undefined);
  return seconds;
}

const organized = async page => {
  await page.getByRole("radio", { name: /^Archived 1$/ }).waitFor();
  assert.deepEqual((await page.evaluate(() => window.bridge.bootstrap())).library.workflows["custom:kept"]?.stages.map(s => s.role), ["Release captain"]);
};

async function use(name, executable, place, port) {
  const button = (page, label) => page.getByRole("button", { name: label, exact: true });
  const seconds = await session(executable, place, port, async page => {
    assert.match(page.url(), /^file:.*app\.asar\/dist\/index\.html$/);
    ok(`${name}: starts and lists sessions from the bundled engine`);
    if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
    await button(page, "Providers").click();
    assert.equal(await page.locator("tbody th[scope=row]").count(), 8);
    await button(page, "Settings").click();
    assert.match(await page.getByText(/handovers$/).last().innerText(), /home\\AppData\\Local\\AI Bridge\\handovers$/);
    await page.getByRole("radio", { name: "Light" }).click();
    ok(`${name}: provider discovery and the usual handover location`);

    await button(page, "Sessions").click();
    await page.getByRole("searchbox").fill("parcel validation");
    await button(page, "Hand over Add parcel validation").click();
    await page.getByRole("radio", { name: "Claude Code" }).click();
    await page.getByRole("textbox", { name: "Instructions" }).fill("Finish it. Größe: ü ✓");
    await button(page, "Prepare preview").click();
    const approval = page.getByRole("checkbox", { name: /^I reviewed this text/ });
    await approval.waitFor();
    assert.match(await page.getByRole("textbox", { name: "Handover preview" }).inputValue(), /Größe: ü ✓[\s\S]*Weight missing/);
    await page.getByText("main, 2 changed files").waitFor();
    ok(`${name}: prepares a preview, with Unicode and a workspace of special characters`);
    await approval.click();
    await page.waitForFunction(() => document.querySelector('[role=checkbox][aria-checked=true]:not([disabled])'));
    await button(page, "Start Claude Code CLI").click();
    await page.getByRole("dialog").waitFor();
    const agent = JSON.parse(fs.readFileSync(place.env.AIB_TEST_LOG, "utf8").trim());
    assert.equal(agent.cwd.toLowerCase(), place.parcel.toLowerCase());
    assert.equal(agent.argv[0], "--add-dir"); assert.equal(agent.argv[2], "--"); assert.equal(agent.argv.length, 4);
    assert.deepEqual([agent.dll, agent.python], ["", ""], "the agent inherited the engine's private Python settings");
    ok(`${name}: starts a mocked destination with a clean environment`);
    await button(page, "View handovers").click();
    await button(page, "Sessions").click();
    await button(page, "Clear").click();
    await button(page, "Actions for Review the CSV export").click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await page.getByText("Session archived").waitFor();
    const made = await page.evaluate(async folder => {
      const stage = { name: "Ship", role: "Release captain", provider: "", surface: "", alternatives: [], purpose: "review", mode: "documents", origin: "manual", format: "prompt", sections: [], instructions: "", inputs: "", outputs: "" };
      await window.bridge.workflows({ action: "save", id: "custom:kept", workflow: { name: "Kept", description: "", stages: [stage] } });
      return window.bridge.prepare({ purpose: "next-task", instructions: "Plan: ü ✓", sections: ["workspace"], maxChars: 50000, workspace: folder, documents: [], instructionSource: "chatgpt-web", exporting: true, role: "Planner" });
    }, place.parcel);
    assert.equal(made.kind, "export"); assert.match(made.prompt, /^Act as my Planner/);
    ok(`${name}: exports context without a session, and saves a workflow`);
  });
  await session(executable, place, port, async page => {
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
    await organized(page);
    await button(page, "Handovers").click();
    await page.getByText("Opened in Claude Code CLI").waitFor();
  });
  ok(`${name}: settings, handovers, archived sessions and workflows survive a restart, clean shutdown (first start ${seconds} s)`);
}

async function installed() {
  const place = home("installed");
  const folder = path.join(temp, "Apps~1 (ü) & co's", "AI Bridge");
  const latest = path.join(release, setupName);
  const setup = (file = latest) => {
    const done = spawnSync(file, ["/S", "/currentuser", `/D=${folder}`], { windowsVerbatimArguments: true, timeout: 120_000 });
    assert.equal(done.status, 0);
  };
  const executable = path.join(folder, "AI Bridge.exe");
  try {
    if (process.env.PREVIOUS_SETUP) { // an earlier release to update from
      setup(process.env.PREVIOUS_SETUP);
      console.log(`    updating from ${version(executable)}`);
    }
    setup();
    assert.equal(version(executable), current);
    assert(fs.existsSync(executable)); assert(fs.existsSync(startMenu)); assert(registered());
    ok("installer: installs without administrator rights, with a Start Menu entry");
    contents(folder);
    await use("installed", executable, place, 9411);
    const before = fs.readdirSync(place.store);
    setup();
    await session(executable, place, 9411, async page => {
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
      await organized(page);
    });
    assert.deepEqual(fs.readdirSync(place.store), before);
    ok("installer: installing over an existing copy keeps settings, handovers, archived sessions and workflows");
    await until("processes to end", () => !processes(folder).length, 15);
  } finally {
    const remove = path.join(folder, "Uninstall AI Bridge.exe");
    if (fs.existsSync(remove)) spawnSync(remove, ["/S", "/currentuser"], { timeout: 60_000 });
  }
  await until("the uninstaller", () => !fs.existsSync(executable) && !fs.existsSync(startMenu) && !registered(), 60);
  assert(fs.readdirSync(place.store).length > 0);
  ok("installer: uninstalls cleanly and leaves handovers in place");
}

const version = file => execFileSync("powershell", ["-NoProfile", "-Command", "(Get-Item -LiteralPath $env:AIB_FILE).VersionInfo.ProductVersion"], { encoding: "utf8", env: { ...process.env, AIB_FILE: file } }).trim().replace(/^(\d+\.\d+\.\d+)\.0$/, "$1");

function contents(folder) {
  const resources = path.join(folder, "resources");
  const inside = require("@electron/asar").listPackage(path.join(resources, "app.asar"), {}).map(f => f.replace(/\\/g, "/"));
  assert.deepEqual([...new Set(inside.map(f => f.split("/")[1]))].sort(), ["dist", "electron", "package.json"]);
  const personal = [os.userInfo().username, "gui_fixture", ...(process.env.AI_BRIDGE_PRIVATE_WORDS ?? "").split(",").filter(Boolean)].map(text => text.toLowerCase());
  const files = [path.join(resources, "app.asar"), ...fs.readdirSync(path.join(resources, "engine"), { recursive: true }).map(f => path.join(resources, "engine", f))].filter(f => fs.statSync(f).isFile());
  for (const file of files) {
    const text = fs.readFileSync(file).toString("latin1").toLowerCase();
    for (const word of personal) assert(!text.includes(word) && !text.includes([...word].join("\0")), `${path.basename(file)} contains "${word}"`);
  }
  ok("contents: only application files, and no personal names or paths");
}

async function portable() {
  const place = home("portable");
  const folder = path.join(temp, "USB~1 (ü) & co's");
  fs.mkdirSync(folder);
  const executable = path.join(folder, portableName);
  fs.copyFileSync(path.join(release, portableName), executable);
  await use("portable", executable, place, 9412);
  assert.deepEqual(fs.readdirSync(folder), [portableName]);
}

const results = await Promise.allSettled([installed(), portable()]);
for (const result of results) if (result.status === "rejected") { console.error("\nFAILED:", result.reason); process.exitCode = 1; }
if (!process.exitCode) console.log("\nAll packaging checks passed.");
for (const child of running) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]); // only what this test started and a failure left open
await sleep(1500);
try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (error) { console.log(`Left behind: ${temp} (${error.code})`); }
