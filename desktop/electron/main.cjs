const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, shell } = require("electron");
const crypto = require("crypto");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const core = require("./core.cjs");
const { isFolder, Library } = require("./library.cjs");

const projectRoot = path.resolve(__dirname, "..", "..");
const distPage = path.join(__dirname, "..", "dist", "index.html");
const devUrl = !app.isPackaged && process.argv.includes("--dev") ? "http://localhost:5173/" : "";
const documents = new Map(); // handover ID -> file, filled only from the engine's own answers
const chosenFolders = new Set();
const chosenFiles = new Set(); // documents picked in a dialog, or used in an earlier handover
const approvals = new core.Approvals();
const library = new Library();
const deletion = new core.Deletion();

const command = core.engineCommand(app.isPackaged, process.resourcesPath);
const engine = args => core.runEngine(args, { command, cwd: app.isPackaged ? os.homedir() : projectRoot });
const engineJson = async args => core.parse(await engine(args));

const ownPage = url => core.trustedPage(url, devUrl, pathToFileURL(distPage).href);

function documentOf(id) {
  const document = documents.get(core.identifier(id));
  if (!document || path.basename(document) !== "HANDOVER.md") throw new Error("Unknown handover. Refresh and try again.");
  return document;
}

async function history() {
  const result = await engineJson(["history", "--limit", "200", "--json"]);
  for (const item of result.handovers) {
    documents.set(item.handover_id, path.resolve(item.document));
    chosenFolders.add(item.workspace);
    for (const file of [item.document, ...(item.documents ?? []).map(document => document.path)]) chosenFiles.add(file);
  }
  return result;
}

function handle(name, action) {
  ipcMain.handle(`bridge:${name}`, (event, request) => {
    if (!event.senderFrame || !ownPage(event.senderFrame.url)) {
      throw new Error("Request refused.");
    }
    return action(request ?? {}, BrowserWindow.fromWebContents(event.sender));
  });
}

handle("bootstrap", async () => {
  const [sessions, activity, capabilities, past] = await Promise.all([
    engineJson(["list", "--limit", "5000", "--json"]), engineJson(["activity", "--json"]),
    engineJson(["apps", "--json"]), history(),
  ]);
  for (const item of sessions.sessions) item.activity = activity.sessions[`${item.provider}:${item.session_id}`];
  // Beside the handovers, so that the installed, portable and development versions share it.
  const file = path.join(path.dirname(past.directory), "library.json");
  return { sessions, capabilities, history: past, library: await library.open(file, sessions.sessions) };
});

handle("activity", async () => engineJson(["activity", "--json"]));

handle("organize", request => {
  if (request.action === "remap" && !chosenFolders.has(request.value)) throw new Error("Choose the folder again.");
  return library.apply(request);
});
handle("undo-organize", () => library.undo());
handle("open-folder", async request => {
  const folder = await library.folder(String(request.key));
  if (!folder || !(await isFolder(folder))) throw new Error("This folder no longer exists."); // also: never open a file
  const problem = await shell.openPath(folder);
  if (problem) throw new Error(problem);
});

// The only two requests that concern native data. The engine uses the owning application's own delete command.
handle("review-delete", async request => deletion.reviewed(await engineJson(deletion.args(request, "--check"))));
handle("delete-session", async request => {
  const result = await engineJson(deletion.args(request, "--confirmed"));
  if (!result.still_listed) await library.forget(`${result.provider}:${result.session_id}`);
  return result;
});

handle("history", history);
handle("workflows", request => library.workflows(request));

handle("choose-documents", async (request, window) => {
  const folder = typeof request.folder === "string" && (chosenFolders.has(request.folder) || (await library.folders()).includes(request.folder)) ? request.folder : undefined;
  const result = await dialog.showOpenDialog(window, { properties: ["openFile", "multiSelections"], defaultPath: folder, filters: [{ name: "Text documents", extensions: core.DOCUMENT_TYPES }] });
  if (result.canceled) return [];
  const found = await Promise.all(result.filePaths.map(core.describeDocument));
  for (const file of found) chosenFiles.add(file.path);
  return found;
});

// Only when the user presses the button. The clipboard is never watched.
handle("read-clipboard", () => {
  const copied = clipboard.readText();
  if (!copied.trim()) throw new Error("The clipboard holds no text.");
  if (copied.length > 1_000_000) throw new Error("The text on the clipboard is too long.");
  return copied;
});

handle("export", async (request, window) => {
  const document = documentOf(request.handoverId), sha256 = approvals.exported(request.handoverId);
  const content = await fs.readFile(document, "utf8");
  if (crypto.createHash("sha256").update(content, "utf8").digest("hex") !== sha256) throw new Error("The export changed after approval. Review it again.");
  if (request.action === "save") {
    const result = await dialog.showSaveDialog(window, { defaultPath: `ai-bridge-context-${request.handoverId}.md`, filters: [{ name: "Markdown", extensions: ["md"] }] });
    if (result.canceled) return "";
    await fs.writeFile(result.filePath, content, "utf8");
    return result.filePath;
  }
  if (!["copy", "prompt"].includes(request.action)) throw new Error("Invalid action.");
  const { prompt } = JSON.parse(await fs.readFile(path.join(path.dirname(document), "meta.json"), "utf8"));
  clipboard.writeText(request.action === "prompt" ? `${prompt}\n\n${content}` : content);
  return "clipboard";
});
handle("open-chat", request => {
  if (!["web", "desktop"].includes(request.where)) throw new Error("Invalid action.");
  return engine(["open-chat", request.where]);
});

handle("choose-instructions", async (_request, window) => {
  const result = await dialog.showOpenDialog(window, { properties: ["openFile"], filters: [{ name: "Instructions", extensions: ["md", "markdown", "txt"] }] });
  if (result.canceled) return null;
  const file = result.filePaths[0];
  if ((await fs.stat(file)).size > 1_000_000) throw new Error("That file is larger than 1 MB.");
  try { return { name: path.basename(file), content: new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(file)) }; }
  catch { throw new Error("That file is not UTF-8 text."); }
});

handle("choose-workspace", async (_request, window) => {
  const result = await dialog.showOpenDialog(window, { properties: ["openDirectory"] });
  if (result.canceled) return null;
  chosenFolders.add(result.filePaths[0]);
  return result.filePaths[0];
});

handle("prepare", async request => {
  const args = core.prepareArgs(request, new Set([...chosenFolders, ...await library.folders()]), chosenFiles);
  const temporary = request.instructions ? path.join(os.tmpdir(), `ai-bridge-${crypto.randomUUID()}.txt`) : null;
  try {
    if (temporary) {
      await fs.writeFile(temporary, request.instructions, { encoding: "utf8", flag: "wx" });
      args.push("--instructions-file", temporary);
    }
    const prepared = await engineJson(args);
    documents.set(prepared.handover_id, path.resolve(prepared.document));
    return prepared;
  } finally {
    if (temporary) await fs.rm(temporary, { force: true });
  }
});

handle("read", request => fs.readFile(documentOf(request.handoverId), "utf8"));

handle("check", request => {
  const { target, surface } = core.destination(request);
  documentOf(request.handoverId);
  return engineJson(["check", request.handoverId, "--target", target, "--surface", surface]);
});

handle("save", async request => {
  const document = documentOf(request.handoverId);
  approvals.revoke(request.handoverId);
  await core.saveDocument(document, request.content);
});

handle("approve", async request => {
  const document = documentOf(request.handoverId);
  const where = request.target === "export" ? { target: "export" } : core.destination(request);
  approvals.revoke(request.handoverId);
  const sha256 = await core.saveDocument(document, request.content);
  const inspection = await engineJson(["inspect", request.handoverId]);
  if (inspection.sha256 !== sha256) throw new Error("The handover file changed on disk. Open it again.");
  const sensitive = inspection.sensitive_unmasked;
  if (sensitive && request.acceptSensitive !== true) return { approved: false, sensitive };
  approvals.grant(request.handoverId, { ...where, sha256, acceptedSensitive: sensitive });
  return { approved: true, sensitive };
});

handle("revoke", request => approvals.revoke(core.identifier(request.handoverId)));
handle("launch", request => engine(approvals.launchArgs(request)));
handle("set-theme", request => {
  if (["system", "light", "dark"].includes(request.theme)) nativeTheme.themeSource = request.theme;
});

async function createWindow() {
  const window = new BrowserWindow({
    width: 1360, height: 860, minWidth: 940, minHeight: 600, title: "AI Bridge",
    icon: app.isPackaged ? undefined : path.join(__dirname, "..", "build", "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#171717" : "#ffffff",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (devUrl) await window.loadURL(devUrl);
  else await window.loadFile(distPage);
}

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-navigate", event => { if (!ownPage(event.url)) event.preventDefault(); }); // reloading is fine
  contents.on("will-attach-webview", event => event.preventDefault());
});

// One window per user profile: a second start brings the first one forward.
const first = app.requestSingleInstanceLock();
if (!first) app.quit();
app.on("second-instance", () => {
  const [window] = BrowserWindow.getAllWindows();
  if (window?.isMinimized()) window.restore();
  window?.focus();
});
app.setAppUserModelId("com.aibridge.desktop");

if (first) app.whenReady().then(() => {
  const allowed = permission => permission === "clipboard-sanitized-write"; // the "Copy" buttons
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) => answer(allowed(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));
  // macOS takes Quit, Copy and Paste from the menu, so it keeps a small one.
  if (process.platform === "darwin") Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]));
  else if (!devUrl) Menu.setApplicationMenu(null);
  return createWindow();
});
app.on("browser-window-created", (_event, window) => window.setMenuBarVisibility(false));
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
