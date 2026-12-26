// Everything the main process decides on its own: which requests are valid, what is approved, and how the engine runs.
// No Electron imports, so it can be tested directly.
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const { fileURLToPath } = require("url");

const PROVIDERS = ["antigravity", "codex", "claude", "opencode"];
const SURFACES = ["cli", "desktop"];
const PURPOSES = ["continue", "next-task", "review", "custom"];
const SECTIONS = ["workspace", "requests", "tasks", "files", "activity", "checkpoint", "summary", "conversation"];
const ORIGINS = ["manual", "chatgpt-web", "chatgpt-desktop", "other-ai"];
// Must match SUFFIXES in ai_bridge/documents.py, which decides in the end.
const DOCUMENT_TYPES = ["md", "markdown", "txt", "rst", "adoc", "log", "json", "yaml", "yml", "toml", "csv", "tsv", "xml", "diff", "patch"];
const MAX_TEXT = 5_000_000;

function oneOf(value, allowed, what) {
  if (!allowed.includes(value)) throw new Error(`Invalid ${what}.`);
  return value;
}

/** IDs become command-line arguments, so they may never look like an option. */
function identifier(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) throw new Error("Invalid identifier.");
  return value;
}

function text(value, what) {
  if (typeof value !== "string" || value.length > MAX_TEXT) throw new Error(`${what} is missing or too long.`);
  return value;
}

/** Short text for one line of the handover. Passed as --name=value, so it can never become an option of its own. */
function label(value, what, limit) {
  const line = value === undefined ? "" : text(value, what).replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (line.length > limit) throw new Error(`${what} is too long.`);
  return line;
}

/** `folders` and `files` are the ones the user picked in a dialog, or that the engine itself reported. */
function prepareArgs(request, folders, files = new Set()) {
  const session = request.sessionId !== undefined;
  if (!Array.isArray(request.sections) || (session && !request.sections.length)) throw new Error("Select at least one context section.");
  const sections = request.sections.map(name => oneOf(name, SECTIONS, "context section"));
  const instructions = text(request.instructions, "The instructions");
  const limit = request.maxChars;
  if (!Number.isInteger(limit) || limit < 10_000 || limit > 1_000_000) throw new Error("Invalid size limit.");
  // Instructions are quoted line by line and never shortened, so the limit grows with them.
  const needed = instructions.length + 3 * instructions.split("\n").length + 14_000;
  const args = ["prepare"];
  if (session) args.push(identifier(request.sessionId), "--provider", oneOf(request.provider, PROVIDERS, "provider"));
  args.push("--purpose", oneOf(request.purpose, PURPOSES, "purpose"), `--sections=${sections.join(",")}`, "--json", "--max-chars", String(Math.max(limit, needed)));
  if (!session && !request.workspace) throw new Error("Choose the project folder.");
  if (request.workspace) {
    if (!folders.has(request.workspace)) throw new Error("Choose the workspace folder again.");
    args.push("--workspace", request.workspace);
  }
  const documents = request.documents ?? [];
  if (!Array.isArray(documents) || documents.length > 20) throw new Error("Choose at most 20 documents.");
  for (const file of documents) {
    if (!files.has(file)) throw new Error("Choose the documents again.");
    args.push("--document", file);
  }
  args.push("--instructions-from", oneOf(request.instructionSource ?? "manual", ORIGINS, "instruction source"));
  if (request.exporting === true) args.push("--export");
  for (const [name, value, limit] of [["role", request.role, 60], ["role-description", request.roleDescription, 300],
    ["expected-output", request.expectedOutput, 500], ["workflow", request.workflow, 100], ["stage", request.stage, 100]]) {
    const line = label(value, `The ${name.replace("-", " ")}`, limit);
    if (line) args.push(`--${name}=${line}`);
  }
  return args;
}

function destination(request) {
  return { target: oneOf(request.target, PROVIDERS, "destination"), surface: oneOf(request.surface, SURFACES, "surface") };
}

/** One approval per handover, for exact content and one destination. Using it, or changing anything, removes it. */
class Approvals {
  #items = new Map();
  grant(id, approval) { this.#items.set(id, approval); }
  revoke(id) { this.#items.delete(id); }
  /** The digest an export was approved with. It stays valid until something changes, so it can be copied and saved. */
  exported(id) {
    const approval = this.#items.get(identifier(id));
    if (approval?.target !== "export") throw new Error("Review and approve this export first.");
    return approval.sha256;
  }
  launchArgs(request) {
    const id = identifier(request.handoverId);
    const { target, surface } = destination(request);
    const approval = this.#items.get(id);
    this.#items.delete(id);
    if (!approval || approval.target !== target || approval.surface !== surface) {
      throw new Error("Review and approve this handover for this destination first.");
    }
    const args = ["launch", id, "--target", target, "--surface", surface, "--approved-sha256", approval.sha256];
    if (approval.acceptedSensitive) args.push("--approved-sensitive");
    if (request.forceBusy === true) args.push("--force-busy");
    return args;
  }
}

/** The packaged application only ever runs the engine it was shipped with. UTF-8 is an option, not an environment
    variable, because launched agents inherit the environment. */
function engineCommand(packaged, resources, env = process.env) {
  return packaged ? [path.join(resources, "engine", process.platform === "win32" ? "ai-bridge-engine.exe" : "ai-bridge-engine")] : [env.AI_BRIDGE_PYTHON || (process.platform === "win32" ? "python" : "python3"), "-X", "utf8", "-m", "ai_bridge"];
}

function runEngine(args, { cwd, env = process.env, timeout = 180_000, command = engineCommand(false, "", env) }) {
  return new Promise((resolve, reject) => {
    // stdin is closed: the engine must never wait for an answer that nobody can give.
    const child = spawn(command[0], [...command.slice(1), ...args], {
      cwd, windowsHide: true, shell: false, timeout, stdio: ["ignore", "pipe", "pipe"], env,
    });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", part => { stdout += part; });
    child.stderr.setEncoding("utf8").on("data", part => { stderr += part; });
    child.on("error", error => reject(new Error(error.code !== "ENOENT" ? error.message
      : command.length > 1 ? "Python was not found. Install Python 3.11, or set AI_BRIDGE_PYTHON to its full path."
      : "Part of AI Bridge is missing. Install it again.")));
    child.on("close", (code, signal) => {
      if (code === 0) resolve(stdout);
      else if (signal) reject(new Error("The local engine took too long and was stopped."));
      else reject(new Error((stderr || stdout).trim().replace(/^error: /, "") || `The local engine stopped with code ${code}.`));
    });
  });
}

function parse(output) {
  try { return JSON.parse(output); } catch { throw new Error("The local engine returned an unreadable answer."); }
}

async function replaceFile(file, content) {
  await fs.writeFile(`${file}.tmp`, content, "utf8");
  await fs.rename(`${file}.tmp`, file);
}

async function saveDocument(document, content) {
  await replaceFile(document, text(content, "The handover"));
  const sha256 = crypto.createHash("sha256").update(content, "utf8").digest("hex");
  const metaPath = path.join(path.dirname(document), "meta.json");
  const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  Object.assign(meta, { characters: content.length, estimated_tokens: Math.ceil(content.length / 4), sha256_current: sha256 });
  await replaceFile(metaPath, JSON.stringify(meta, null, 2));
  return sha256;
}

/** The size of a chosen document, or why it cannot be used. */
async function describeDocument(file) {
  const name = path.basename(file), size = (await fs.stat(file)).size;
  if (!DOCUMENT_TYPES.includes(path.extname(file).slice(1).toLowerCase())) throw new Error(`${name} is not a supported text document.`);
  if (size > 1_000_000) throw new Error(`${name} is larger than 1 MB.`);
  try { return { path: file, name, size, characters: new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(file)).length }; }
  catch { throw new Error(`${name} is not UTF-8 text.`); }
}

/** Only our own page may use the bridge. */
function trustedPage(url, devUrl, distUrl) {
  if (devUrl) return new URL(url).origin === new URL(devUrl).origin;
  // Compare paths, not text: Node writes "~" as %7E and Chromium does not, and Windows short folder names contain it.
  try { return new URL(url).protocol === "file:" && fileURLToPath(url).toLowerCase() === fileURLToPath(distUrl).toLowerCase(); }
  catch { return false; }
}

/** Permission to delete one session: given by a review, used once, and gone when another session is reviewed. */
class Deletion {
  #key = "";
  args(request, mode) {
    const provider = oneOf(request?.provider, PROVIDERS, "provider"), id = identifier(request?.sessionId), key = `${provider}:${id}`;
    const allowed = this.#key === key && request.confirm === "delete";
    this.#key = "";
    if (mode === "--confirmed" && !allowed) throw new Error("This deletion was not confirmed. Nothing was deleted.");
    return ["delete", id, "--provider", provider, mode];
  }
  reviewed(review) { this.#key = review.problem ? "" : `${review.provider}:${review.session_id}`; return review; }
}

module.exports = { Approvals, Deletion, describeDocument, destination, DOCUMENT_TYPES, engineCommand, identifier, parse, prepareArgs, runEngine, saveDocument, text, trustedPage };
