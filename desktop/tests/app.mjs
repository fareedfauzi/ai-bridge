// Drives the real application in development mode on synthetic sessions. Every way to reach a real agent, desktop
// application or the clipboard is replaced (see engine_stub), so nothing is sent anywhere.
// Usage: npm run test:app [-- <folder for screenshots>]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const shots = process.argv[2];
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-bridge-gui-"));
const { env, tracker, notes } = JSON.parse(execFileSync(process.env.AI_BRIDGE_PYTHON || (process.platform === "win32" ? "python" : "python3"), ["-B", path.join(here, "fixture.py"), temp], { encoding: "utf8" }));
const outside = () => fs.existsSync(path.join(temp, "outside.jsonl"))
  ? fs.readFileSync(path.join(temp, "outside.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];

try { await fetch("http://localhost:5173"); throw new Error("Port 5173 is in use. Close the running development app first."); }
catch (error) { if (error.message.startsWith("Port")) throw error; }
const vite = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js")], { cwd: root, stdio: "ignore" });
for (let i = 0; ; i++) {
  try { await fetch("http://localhost:5173"); break; } catch { assert(i < 100, "Vite did not start"); await new Promise(r => setTimeout(r, 200)); }
}

let app, page, passed = 0, before;
const problems = [];
const shot = name => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
const button = (name, scope = page) => scope.getByRole("button", { name, exact: typeof name === "string" });
const goTo = name => button(name, page.getByRole("navigation", { name: "Main" })).click();
const step = async (name, action) => { await action(); passed++; console.log(`ok  ${name}`); };
const choose = async (label, option) => { await page.getByRole("combobox", { name: label }).click(); await page.getByRole("option", { name: option, exact: true }).click(); };
const status = () => page.locator("main > div p[role=status]").last().innerText();
const approval = () => page.getByRole("checkbox", { name: /^I reviewed this text/ });
const preview = () => page.getByRole("textbox", { name: "Handover preview" });
const menu = async (name, item) => { await button(`Actions for ${name}`).first().click(); await page.getByRole("menuitem", { name: item, exact: true }).click(); };
const show = name => page.getByRole("radio", { name: new RegExp(`^${name} \\d`) }).click();
const counts = async () => (await page.getByLabel("Show", { exact: true }).innerText()).match(/\d+/g).map(Number);
const select = (name, options) => page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).click(options);
const message = text => page.getByLabel("Message", { exact: true }).getByText(text).waitFor();
// Every file of every provider, and every project file. SQLite's own -shm and -wal files belong to any reader.
const native = () => Object.fromEntries(["gemini", "codex", "claude", "data", "projects"].flatMap(folder => fs.readdirSync(path.join(temp, folder), { recursive: true }).map(f => path.join(temp, folder, f)))
  .filter(f => !/-(shm|wal)$/.test(f) && fs.statSync(f).isFile()).map(f => [f, createHash("sha256").update(fs.readFileSync(f)).digest("hex")]));
const toFlow = async title => { await goTo("Sessions"); await show("Visible"); await page.getByRole("searchbox").fill(title); await button(`Hand over ${title}`).click(); };

try {
  app = await _electron.launch({ executablePath: require("electron"), args: [root, "--dev"], cwd: root, env });
  page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on("console", message => { if (["error", "warning"].includes(message.type())) problems.push(message.text()); });
  page.on("pageerror", error => problems.push(String(error)));

  await step("sessions load as the default page", async () => {
    await page.getByText("Build the expense tracker").waitFor();
    assert.match(await status(), /^158 of 158 sessions/);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByText("Build the expense tracker").click();
    await page.getByText("No recent activity").first().waitFor(); // the badge names the state, it is not only a dot
    await shot("01-sessions-dark");
  });
  await step("hostile session titles are shown as text", async () => {
    assert(await page.getByText("<img src=x onerror=").first().isVisible());
    assert.equal(await page.title(), "AI Bridge");
    assert.equal(await page.locator("img, main script").count(), 0);
  });
  await step("search, provider, surface and project filters", async () => {
    await page.getByRole("searchbox").fill("parcel validation");
    assert.match(await status(), /^1 of 158/);
    await button("Clear").click();
    await choose("Provider", "Claude Code");
    assert.match(await status(), /^2 of/);
    await choose("Surface", "Desktop");
    assert.match(await status(), /^1 of/);
    await button("Clear").click();
    await choose("Project", "expense-tracker");
    assert.match(await status(), /^3 of/);
    await page.getByRole("searchbox").fill("nothing like this");
    await page.getByText("No matching sessions").waitFor();
    await shot("02-no-matches");
    await button("Clear filters").click();
  });
  await step("the list scrolls and shows more", async () => {
    const more = button(/^Show \d+ more$/);
    await more.scrollIntoViewIfNeeded();
    await more.click();
    await page.getByText("Archived task 150").scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight), false);
  });
  await step("projects group sessions and open them", async () => {
    await goTo("Projects");
    await page.getByText("deleted-project", { exact: true }).waitFor();
    assert.match(await status(), /^4 of 4 projects/);
    assert.equal(await page.getByText("Folder not found").count(), 1);
    await page.getByRole("radio", { name: /^Missing 1$/ }).click();
    assert.match(await status(), /^1 of 4/);
    await page.getByRole("radio", { name: /^Available 3$/ }).click();
    assert.match(await status(), /^3 of 4/);
    await page.getByRole("radio", { name: /^All visible/ }).click();
    await shot("03-projects");
    await page.getByRole("button", { name: /^(?!Actions).*parcel & co's/ }).click();
    assert.match(await status(), /^2 of 158/);
    await button("Clear").click();
  });
  await step("providers show all eight applications", async () => {
    await goTo("Providers");
    assert.equal(await page.locator("tbody th[scope=row]").count(), 8);
    assert.equal(await page.getByText("Automatic", { exact: true }).count(), 4);
    assert.equal(await page.getByText("Assisted", { exact: true }).count(), 3);
    await shot("04-providers");
  });
  await step("the empty handover list", async () => {
    await goTo("Handovers");
    await page.getByText("No handovers yet").waitFor();
  });
  await step("light and dark themes, kept after a reload", async () => {
    await goTo("Settings");
    await page.getByRole("radio", { name: "Light" }).click();
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
    await shot("05-settings-light");
    await page.reload();
    await page.getByText("Build the expense tracker").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
    await page.getByText("Review the CSV export").click();
    await shot("06-sessions-light");
    await button("Use the dark theme").click();
  });
  await step("the sidebar collapses", async () => {
    await button("Collapse sidebar").click();
    await page.waitForTimeout(300);
    assert.equal((await page.locator("aside").first().boundingBox()).width, 52);
    await shot("07-collapsed");
    await button("Expand sidebar").click();
  });

  await step("prepare a preview with instructions", async () => {
    await toFlow("Build the expense tracker");
    await shot("08-new-handover");
    await page.getByRole("radio", { name: "Next task" }).click();
    assert(await button("Prepare preview").isDisabled());
    await page.getByRole("textbox", { name: "Instructions" }).fill("Implement the CSV export.\n\nErrors must read 'Nothing to export'. Größe: ü");
    await page.getByRole("checkbox", { name: /^Checkpoint/ }).click();
    await button("Prepare preview").click();
    await approval().waitFor();
    const text = await preview().inputValue();
    assert.match(text, /Größe: ü/);
    assert.match(text, /Add expenses/);
    await page.getByText("main, 2 changed files").waitFor();
    await shot("09-preview");
  });
  await step("edits, destination and settings each cancel approval", async () => {
    const start = () => button(/^(Start|Open) .*(CLI|Desktop)$/);
    const approve = async () => { await approval().click(); await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => /^(Start|Open) /.test(b.textContent) && !b.disabled)); };
    assert(await start().isDisabled());
    await approve();
    await preview().press("End"); await preview().pressSequentially(" ");
    assert(await start().isDisabled()); assert.equal(await approval().getAttribute("aria-checked"), "false");
    await approve();
    await page.getByRole("radio", { name: "Claude Code" }).click();
    await approval().waitFor();
    assert(await start().isDisabled());
    await approve();
    await page.getByRole("radio", { name: "Review", exact: true }).click();
    await page.getByText("You changed the settings on the left").waitFor();
    assert(await approval().isDisabled()); assert(await start().isDisabled());
    await page.getByRole("radio", { name: "Next task" }).click();
    await page.getByRole("radio", { name: "Codex" }).click();
    await approval().waitFor();
  });
  await step("the main process refuses launches without a matching approval", async () => {
    const attempt = request => page.evaluate(r => window.bridge.launch(r).then(() => "started", e => e.message), request);
    const [folder] = fs.readdirSync(path.join(temp, "bridge/handovers"));
    const base = { handoverId: folder, target: "codex", surface: "cli", forceBusy: false };
    assert.match(await attempt(base), /approve this handover/);
    await page.evaluate(async r => window.bridge.approve({ ...r, content: await window.bridge.read(r), acceptSensitive: false }), base);
    assert.match(await attempt({ ...base, target: "claude" }), /approve this handover/);
    assert.match(await attempt(base), /approve this handover/); // the failed attempt used up the approval
    assert.match(await attempt({ ...base, handoverId: "--help" }), /Invalid identifier/);
    assert.deepEqual(outside(), []);
  });
  await step("start a CLI destination in its own window", async () => {
    await approval().click();
    const start = button("Start Codex CLI");
    await start.click();
    await page.getByRole("dialog").getByText("Codex CLI started").waitFor();
    await shot("10-started");
    const [agent] = outside();
    assert.equal(agent.kind, "agent");
    assert.equal(agent.cwd.toLowerCase(), tracker.toLowerCase());
    assert.deepEqual(agent.argv.slice(1, 4), ["-C", tracker, "--"]);
    assert.match(agent.argv[4], /HANDOVER\.md/);
    await button("View handovers").click();
    await page.getByText("Opened in Codex CLI").waitFor();
  });
  await step("an assisted desktop handover never claims delivery", async () => {
    await toFlow("Build the expense tracker");
    await page.getByRole("radio", { name: "Desktop" }).click();
    await button("Prepare preview").click();
    await approval().click();
    await shot("11-assisted-approved");
    await button("Open Codex Desktop").click();
    await page.getByText("The handover has not been delivered yet").waitFor();
    await shot("12-assisted-result");
    assert.deepEqual(outside().slice(1).map(o => o.kind), ["clipboard", "desktop"]);
    await button("Close").click();
  });
  await step("a busy session blocks the launch until overridden", async () => {
    fs.writeFileSync(path.join(temp, "claude-open.json"), JSON.stringify([{ cwd: tracker, status: "busy", pid: 4242 }]));
    await page.getByRole("radio", { name: "CLI" }).click();
    await page.getByText(/pid 4242/).waitFor();
    await approval().click();
    await page.waitForFunction(() => document.querySelector('[role=checkbox][aria-checked=true]'));
    assert(await button("Start Codex CLI").isDisabled());
    await shot("13-busy-session");
    fs.rmSync(path.join(temp, "claude-open.json"));
  });
  await step("a possible credential needs separate confirmation", async () => {
    await toFlow("Add parcel validation");
    await button("Prepare preview").click();
    await approval().waitFor();
    await preview().press("Control+End"); await preview().pressSequentially("\npassword = hunter2hunter2\n");
    await approval().click();
    await page.getByText("This may contain a credential").waitFor();
    await shot("14-credential");
    await button("Cancel").click();
    assert.equal(await approval().getAttribute("aria-checked"), "false");
  });
  await step("leaving unsaved edits asks first", async () => {
    await preview().press("Control+End"); await preview().pressSequentially("more");
    await goTo("Projects");
    await page.getByText("Discard your edits?").waitFor();
    await button("Keep editing").click();
    assert.match(await preview().inputValue(), /more$/);
    await goTo("Projects"); await button("Discard edits").click();
    await page.getByText("deleted-project", { exact: true }).waitFor();
  });
  await step("a deleted workspace must be replaced first", async () => {
    await toFlow("Work in a folder that no longer exists");
    assert(await button("Prepare preview").isDisabled());
    await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, notes);
    await button("Choose folder").click();
    await button("Prepare preview").click();
    await page.getByText("Not a Git repository").waitFor();
  });
  await step("an earlier handover can be reopened", async () => {
    await goTo("Handovers");
    await shot("15-handovers");
    await page.getByRole("button", { name: /Opened in Codex CLI/ }).click();
    await approval().waitFor();
    assert.match(await preview().inputValue(), /CSV export/);
    await shot("16-reopened");
  });
  await step("rename a session, with the original kept", async () => {
    before = native();
    await goTo("Sessions"); await button(/^Clear/).click();
    await menu("Add parcel validation", "Rename");
    await page.getByRole("textbox", { name: "Name" }).fill("Parcels: weight check");
    await shot("20-rename");
    await button("Rename").click();
    await page.getByRole("button", { name: /^Codex Parcels: weight check/ }).click();
    await page.getByText("Original title").waitFor();
    await page.getByRole("searchbox").fill("add parcel validation"); // the original title still finds it
    assert.match(await status(), /^1 of/);
    await button(/^Clear/).click();
    await menu("Parcels: weight check", "Use original title");
    await page.getByRole("button", { name: /^Codex Add parcel validation/ }).waitFor();
  });
  await step("hide, undo, archive and restore one session", async () => {
    assert.deepEqual(await counts(), [158, 0, 0]);
    await menu("Review the CSV export", "Hide");
    await message("Session hidden");
    assert.deepEqual(await counts(), [157, 1, 0]);
    await button("Undo").click(); await message("Undone");
    assert.deepEqual(await counts(), [158, 0, 0]);
    await page.getByRole("button", { name: /^Claude Code Review the CSV export/ }).click({ button: "right" });
    await shot("21-context-menu");
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await message("Session archived");
    await show("Archived"); assert.match(await status(), /^1 of 158/);
    await shot("22-archived");
    await menu("Review the CSV export", "Restore"); await page.getByText("No archived sessions").waitFor();
    await show("Visible");
  });
  await step("select a range with shift-click, only within the filter", async () => {
    await page.getByRole("searchbox").fill("archived task");
    await select("Archived task 002"); await select("Archived task 006", { modifiers: ["Shift"] });
    await page.getByText("5 of 150 selected").waitFor();
    await select("Archived task 004"); await page.getByText("4 of 150 selected").waitFor();
    await shot("23-selected");
    await page.getByRole("searchbox").fill("archived task 150"); // another filter, so the selection is dropped
    await page.getByText("Select all 1 filtered session").waitFor();
    await page.getByRole("searchbox").fill("archived task");
    await page.getByText("Select all 150 filtered sessions").waitFor();
  });
  await step("bulk hide asks first and takes only the filtered results", async () => {
    await page.getByRole("checkbox", { name: "Select all 150 filtered sessions" }).click();
    await page.getByText("150 of 150 selected").waitFor(); // including rows that are not drawn yet
    await button("Hide").click();
    await page.getByText("Hide 150 sessions?").waitFor();
    await shot("24-bulk-confirm");
    await button("Cancel").click(); assert.deepEqual(await counts(), [150, 0, 0]);
    await button("Hide").click(); await button("Hide 150 sessions").click(); await message("150 sessions hidden");
    await button(/^Clear$/).click();
    assert.deepEqual(await counts(), [8, 150, 0]);
    await button("Undo").click(); await message("Undone"); assert.deepEqual(await counts(), [158, 0, 0]);
  });
  await step("projects hide and archive their sessions, and keep individual choices", async () => {
    await menu("Rotate the test key", "Archive"); await message("Session archived");
    await goTo("Projects");
    await menu("expense-tracker", "Hide"); await message(/expense-tracker.*hidden/);
    await goTo("Sessions"); assert.deepEqual(await counts(), [155, 2, 1]);
    await show("Hidden"); await menu("Build the expense tracker", "Restore"); await message(/Its project stays hidden/);
    assert.deepEqual(await counts(), [156, 1, 1]);
    await goTo("Projects"); await show("Hidden"); await shot("25-hidden-project");
    await menu("expense-tracker", "Restore"); await message(/shown again/);
    await goTo("Sessions"); assert.deepEqual(await counts(), [157, 0, 1]);
  });
  await step("bulk archive and restore projects", async () => {
    await goTo("Projects");
    await select("notes-site"); await select("deleted-project");
    await shot("26-projects-selected");
    await button("Archive").click(); await page.getByText(/leave the normal view/).waitFor(); await button("Archive 2 projects").click();
    await message("2 projects archived"); await show("Archived");
    await page.getByRole("checkbox", { name: "Select all 2 projects" }).click();
    await button("Restore").click(); await button("Restore 2 projects").click(); await message("2 projects shown again");
    await show("All visible");
  });
  await step("rename, remap and open a project", async () => {
    await menu("deleted-project", "Rename"); await page.getByRole("textbox", { name: "Name" }).fill("Moved shop"); await button("Rename").click();
    await message("Renamed in AI Bridge");
    await app.evaluate(({ dialog, shell }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      shell.openPath = async opened => { globalThis.opened = opened; return ""; };
    }, notes);
    await menu("Moved shop", "Remap workspace"); await message(/now use/);
    await page.getByText("Remapped", { exact: true }).waitFor(); await page.getByText(/^Original: .*deleted-project$/).waitFor();
    await shot("27-remapped");
    await menu("Moved shop", "Open folder"); await page.waitForTimeout(300);
    assert.equal(await app.evaluate(() => globalThis.opened), notes);
    await toFlow("Work in a folder that no longer exists");
    await page.getByText("Handover workspace").waitFor(); await page.getByText("Original workspace").waitFor();
    await button("Prepare preview").click(); await approval().waitFor();
    assert.equal(await page.getByLabel("Message", { exact: true }).count(), 0); // an earlier message must not cover the approval
    assert.match(await preview().inputValue(), /selected by the user; the session recorded `[^`]*deleted-project`/);
    await shot("28-remapped-handover");
  });
  await step("the main process refuses folders and items it does not know", async () => {
    const attempt = request => page.evaluate(r => window.bridge.organize(r).then(() => "done", e => e.message), request);
    assert.match(await attempt({ kind: "project", action: "remap", keys: ["x"], value: "C:\\Windows" }), /Choose the folder again/);
    assert.match(await attempt({ kind: "session", action: "delete", keys: ["codex:1"] }), /Invalid action/);
    assert.match(await attempt({ kind: "session", action: "hide", keys: ["codex:none"] }), /no longer listed/);
    assert.match(await page.evaluate(() => window.bridge.openFolder({ key: "c:\\windows" }).then(() => "opened", e => e.message)), /no longer exists/);
  });
  await step("everything persists after refresh and reload, and handovers stay available", async () => {
    await goTo("Projects"); await menu("expense-tracker", "Archive"); await message(/archived/);
    await button("Refresh").click(); await page.waitForTimeout(1500);
    await page.reload(); await page.getByRole("radio", { name: /^Archived 3$/ }).waitFor(); // two through the project, one on its own
    await goTo("Projects"); await page.getByText("Moved shop").waitFor(); await show("Archived"); await page.getByText("expense-tracker", { exact: true }).waitFor();
    await goTo("Handovers"); assert.equal(await page.getByText("Session archived", { exact: true }).count(), 2);
    await shot("29-handovers-archived");
    await page.getByRole("button", { name: /Opened in Codex CLI/ }).click(); await approval().waitFor();
    assert.match(await preview().inputValue(), /CSV export/);
  });
  await step("no provider history and no project file changed", () => assert.deepEqual(native(), before));
  await step("the smallest window still works", async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(940, 600));
    await page.waitForTimeout(300);
    await shot("17-small-flow");
    const launchBox = await button("Start Codex CLI").boundingBox();
    assert(launchBox.y + launchBox.height <= await page.evaluate(() => innerHeight), "the launch button must stay visible");
    await goTo("Sessions");
    await shot("18-small-sessions");
    assert((await page.getByText("Write the about page", { exact: true }).first().boundingBox()).width > 80, "titles must stay readable");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  });
  await step("delete one session, only after typing the word", async () => {
    const id = "20000002-aaaa-7bbb-8ccc-dddddddddddd", kept = native();
    await goTo("Sessions"); await show("Visible");
    await show("Archived"); await menu("Rotate the test key", "Delete permanently…");
    await page.getByText(/no command that deletes a single session/).waitFor();
    assert.equal(await button("Delete permanently").count(), 0);
    await shot("30-delete-unsupported");
    await button("Close").click(); await show("Visible");
    await menu("Fix the label printer queue", "Delete permanently…");
    await page.getByText(/share their sessions/).waitFor();
    const confirm = page.getByRole("textbox", { name: "Type delete to confirm" });
    assert(await button("Delete permanently").isDisabled());
    await confirm.fill("yes"); assert(await button("Delete permanently").isDisabled());
    await button("Cancel").click(); assert.deepEqual(native(), kept);
    // A page that skips the dialog, or its word, gets nothing.
    const direct = request => page.evaluate(r => window.bridge.deleteSession(r).then(() => "deleted", e => e.message), request);
    await page.waitForTimeout(200);
    assert.match(await direct({ provider: "codex", sessionId: id, confirm: "yes" }), /not confirmed/);
    assert.match(await direct({ provider: "codex", sessionId: id, confirm: "delete" }), /not confirmed/);
    assert.deepEqual(native(), kept);
    await menu("Fix the label printer queue", "Delete permanently…"); await confirm.fill("delete");
    await shot("31-delete-confirm");
    await button("Delete permanently").click(); await message(/Session deleted in Codex/);
    await page.getByText("Fix the label printer queue").waitFor({ state: "detached" });
    const calls = outside().filter(c => c.kind === "delete");
    assert.deepEqual(calls.map(c => c.argv), [["delete", "--force", id]]);
    const now = native();
    assert.deepEqual(Object.keys(kept).filter(f => kept[f] !== now[f]).map(f => path.basename(f)).filter(f => !f.includes(id)), ["state_5.sqlite"]);
    await select("Add parcel validation"); // never offered for a selection
    assert.equal(await page.getByRole("toolbar", { name: "Selection" }).getByText(/delete/i).count(), 0);
    await page.getByRole("checkbox", { name: "Unselect all" }).click();
  });
  const docs = path.join(temp, "documents");
  const write = (name, content) => { fs.mkdirSync(docs, { recursive: true }); fs.writeFileSync(path.join(docs, name), content); return path.join(docs, name); };
  const outsideTools = (clip, files) => app.evaluate(({ clipboard, dialog }, given) => {
    clipboard.readText = () => given.clip; clipboard.writeText = copied => { globalThis.copied = copied; };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: given.files }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: given.saved });
  }, { clip, files, saved: path.join(temp, "export.md") });
  const instructions = () => page.getByRole("textbox", { name: "Instructions", exact: true });
  const send = async name => { await approval().click(); await button(name).click(); await button("View handovers").click(); };
  const pickProject = async name => { await page.getByRole("combobox", { name: "Project folder" }).click(); await page.getByRole("option", { name, exact: true }).click(); };

  await step("workflow 1 and 2: outside instructions and documents become a task, without a session", async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 860));
    await goTo("Projects"); await show("Archived"); await menu("expense-tracker", "Restore"); await message(/shown again/);
    await outsideTools("# Implement the CSV export\n\nUse the csv module.", [write("architecture.md", "One module per command."), write("acceptance.md", "- Export opens in a spreadsheet")]);
    await goTo("Workflows"); await shot("40-workflows");
    await button("My development workflow", page).or(page.getByRole("button", { name: /^My development workflow/ })).first().click();
    await shot("41-workflow-stages");
    await button("Import external instructions").click();
    await page.waitForFunction(() => document.querySelector("textarea[aria-label=Instructions]")?.value.includes("CSV export"));
    await pickProject("expense-tracker"); await button("Add documents").click(); await page.getByText("architecture.md").waitFor();
    await page.getByRole("radio", { name: "Claude Code" }).click(); await choose("Role", "Programmer");
    await button("Prepare preview").click(); await approval().waitFor();
    const text = await preview().inputValue();
    assert.match(text, /prepared in ChatGPT Web/); assert.match(text, /Your role: \*\*Programmer/); assert.match(text, /### Document 2: `acceptance.md`/);
    assert.match(text, /- Session: none/);
    await page.getByText(/As prepared, in tokens/).waitFor();
    await shot("42-import-and-documents");
    const agents = outside().filter(c => c.kind === "agent").length;
    await send("Start Claude Code CLI");
    await page.getByText("Implement the CSV export").waitFor();
    assert.equal(outside().filter(c => c.kind === "agent").length, agents + 1);
  });
  await step("workflow 3: an implementation session goes to an auditor", async () => {
    await goTo("Sessions"); await show("Visible"); await menu("Review the CSV export", "Send for independent review");
    await page.getByRole("radio", { name: "Antigravity" }).click();
    await button("Prepare preview").click(); await approval().waitFor();
    const text = await preview().inputValue();
    assert.match(text, /Your role: \*\*Auditor/); assert.match(text, /Do not modify project files/); assert.match(text, /## Final message of the source agent/);
    assert.doesNotMatch(text, /## Recent conversation/);
    await shot("43-audit"); await send("Start Antigravity CLI");
  });
  await step("workflow 4: findings leave only by the user's own hand", async () => {
    await outsideTools("", [write("audit-report.md", "FINDING-1: totals ignore refunds. Severity: high.")]);
    await goTo("Sessions"); await menu("Build the expense tracker", "Export context");
    await page.getByRole("radio", { name: "Both" }).click(); await button("Add documents").click(); await page.getByText("audit-report.md").waitFor();
    await choose("Role", "Reviewer");
    await button("Prepare preview").click(); await approval().waitFor();
    assert(await button("Copy with prompt").isDisabled());
    const id = (await page.evaluate(() => window.bridge.history())).handovers[0].handover_id;
    const refused = action => page.evaluate(r => window.bridge.export(r).then(() => "done", e => e.message), { handoverId: id, action });
    assert.match(await refused("copy"), /approve this export/);
    await approval().click(); await button("Copy with prompt").click(); await page.getByText(/nothing was sent/).waitFor();
    const copied = await app.evaluate(() => globalThis.copied);
    assert.match(copied, /^Act as my Reviewer/); assert.match(copied, /FINDING-1/); assert.match(copied, /## Request/);
    await button("Save file").click(); await page.getByText(/^Saved as/).waitFor();
    assert.match(fs.readFileSync(path.join(temp, "export.md"), "utf8"), /^# Development context/);
    await shot("44-export");
    await button("Open ChatGPT Web").click(); await page.waitForTimeout(700);
    assert.deepEqual(outside().at(-1), { kind: "blocked", args: ["https://chatgpt.com/"] });
    fs.appendFileSync((await page.evaluate(() => window.bridge.history())).handovers[0].document, "changed"); // outside AI Bridge
    assert.match(await refused("copy"), /changed after approval/);
  });
  await step("workflow 5: the corrective prompt takes the findings along", async () => {
    await outsideTools("Fix FINDING-1 and add a test.", []);
    await goTo("Handovers"); await button(/^Actions for handover Build the expense tracker/).first().click(); await page.getByRole("menuitem", { name: "Create corrective handover" }).click();
    await page.getByText("Exported context (HANDOVER.md)").waitFor();
    await button("Paste").click(); await page.waitForFunction(() => document.querySelector("textarea[aria-label=Instructions]").value.includes("FINDING-1"));
    await page.getByRole("radio", { name: "Claude Code" }).click();
    await button("Prepare preview").click(); await approval().waitFor();
    assert.match(await preview().inputValue(), /> Fix FINDING-1[\s\S]*totals ignore refunds/);
    await send("Start Claude Code CLI");
  });
  await step("workflows can be edited, reordered, given own roles, reset and kept", async () => {
    await goTo("Workflows"); await button("Custom roles").click(); await button("Add role").click();
    await page.getByRole("textbox", { name: "Role name" }).fill("Release captain"); await page.getByRole("textbox", { name: "Role description" }).fill("Decides when to ship");
    await button("Save roles").click(); await page.getByRole("dialog").waitFor({ state: "detached" });
    await menu("My development workflow", "Edit");
    await button("Move Audit up").click(); await button("2. Audit", page.getByRole("dialog")).or(page.getByRole("button", { name: /^2\. Audit/ })).first().click();
    await choose("Stage role", "Release captain"); await choose("Preferred application", "OpenCode"); await shot("45-workflow-editor");
    await button("Save workflow").click(); await page.getByText("Changed by you").waitFor();
    await page.reload(); await page.getByText("Write the about page").first().waitFor(); await goTo("Workflows");
    await page.getByRole("button", { name: /^My development workflow/ }).first().click();
    const names = await page.getByRole("list", { name: "Stages of My development workflow" }).innerText();
    assert.match(names, /Plan[\s\S]*Audit · Release captain[\s\S]*OpenCode[\s\S]*Implement/);
    await button("Start Audit").click(); await page.getByText("My development workflow: Audit").first().waitFor();
    assert.equal(await page.getByRole("radio", { name: "OpenCode" }).getAttribute("aria-checked"), "true");
    await goTo("Workflows"); await menu("My development workflow", "Reset to default"); await button("Reset").click(); await page.getByText("Changed by you").waitFor({ state: "detached" });
  });
  await step("the main process refuses files and settings it does not know", async () => {
    const attempt = values => page.evaluate(r => window.bridge.prepare(r).then(() => "done", e => e.message), { purpose: "custom", instructions: "x", sections: [], maxChars: 50000, workspace: tracker, documents: [], instructionSource: "manual", exporting: false, ...values });
    assert.match(await attempt({ documents: [path.join(temp, "export.md")] }), /Choose the documents again/);
    assert.match(await attempt({ workspace: "C:\\Windows" }), /Choose the workspace folder again/);
    assert.equal(await attempt({}), "done");
    await page.evaluate(() => window.bridge.openChat({ where: "https://example.invalid" }).then(() => { throw new Error("opened"); }, () => undefined));
  });
  await step("renderer isolation", async () => {
    const seen = await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, bridge: Object.keys(window.bridge).length, popup: window.open("https://example.invalid") === null }));
    assert.deepEqual(seen, { require: "undefined", process: "undefined", bridge: 23, popup: true });
    const web = await app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return [p.contextIsolation, p.sandbox, p.nodeIntegration, p.webSecurity]; });
    assert.deepEqual(web, [true, true, false, true]);
    await page.evaluate(() => { location.href = "https://example.invalid/"; });
    await page.waitForTimeout(300);
    assert.match(page.url(), /^http:\/\/localhost:5173\//);
  });
  // Only the ChatGPT button in workflow 4 may try to open something, once; the stub records it instead.
  assert.deepEqual(outside().filter(o => o.kind === "blocked").map(o => o.args), [["https://chatgpt.com/"]]);
  assert.deepEqual(problems, []);
  console.log(`\n${passed} steps passed.`);
} catch (error) {
  await shot("failed")?.catch(() => undefined);
  console.error(`\nFAILED after ${passed} steps:`, error, problems);
  process.exitCode = 1;
} finally {
  await app?.close();
  vite.kill();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
