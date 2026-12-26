// The user's own names, visibility and folder mappings for projects and sessions. They exist only here: nothing in this
// file touches a provider's history or a project folder. No Electron imports, so it can be tested directly.
const fs = require("fs/promises");
const path = require("path");

const VERSION = 2; // 2 added workflows and roles
const ACTIONS = ["hide", "archive", "restore", "rename", "reset", "remap", "unmap"];
const STATES = { hide: "hidden", archive: "archived" };

/** Must match projectKey in src/lib.ts. */
const projectKey = folder => (folder ?? "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
const sessionKey = session => `${session.provider}:${session.session_id}`;
const empty = () => ({ version: VERSION, projects: {}, sessions: {}, workflows: {}, roles: [] });
const text = value => typeof value === "string" && value.length > 0 && value.length <= 2000 ? value : undefined;

/** Keep only fields this version knows, so a hand-edited file cannot cause surprises. */
function parse(source) {
  const data = JSON.parse(source);
  if (Number.isInteger(data?.version) && data.version > VERSION) throw Object.assign(new Error("newer"), { code: "NEWER" });
  if (![1, VERSION].includes(data?.version) || typeof data.projects !== "object" || typeof data.sessions !== "object" || !data.projects || !data.sessions) throw new Error("Not an AI Bridge library.");
  const pick = (items, allowed, fields) => Object.fromEntries(Object.entries(items).flatMap(([key, item]) => {
    if (key === "__proto__" || typeof item !== "object" || !item) return [];
    const kept = Object.fromEntries(fields.map(field => [field, text(item[field])]).filter(([, value]) => value));
    if (allowed.includes(item.state)) kept.state = item.state;
    return Object.keys(kept).some(field => field !== "path" && field !== "project") ? [[key, kept]] : [];
  }));
  return { version: VERSION, projects: pick(data.projects, ["hidden", "archived"], ["path", "name", "workspace"]),
    sessions: pick(data.sessions, ["hidden", "archived", "visible"], ["title", "project"]),
    workflows: Object.fromEntries(Object.entries(data.workflows ?? {}).flatMap(([id, item]) => { try { return [[workflowId(id), cleanWorkflow(item)]]; } catch { return []; } })),
    roles: (Array.isArray(data.roles) ? data.roles : []).flatMap(role => { try { return [cleanRole(role)]; } catch { return []; } }) };
}

// --- Workflows: settings for handovers the user prepares one by one. Nothing here runs anything. ---

const STAGE = {
  provider: ["", "antigravity", "codex", "claude", "opencode", "external"], surface: ["", "cli", "desktop", "web", "other"],
  purpose: ["continue", "next-task", "review", "custom"], mode: ["session", "documents", "hybrid"],
  origin: ["manual", "chatgpt-web", "chatgpt-desktop", "other-ai"], format: ["prompt", "markdown"],
};
const SECTIONS = ["workspace", "requests", "tasks", "files", "activity", "checkpoint", "summary", "conversation"];

function workflowId(id) {
  if (typeof id !== "string" || !/^(builtin|custom):[a-z0-9-]{1,60}$/.test(id)) throw new Error("Invalid workflow.");
  return id;
}

function limited(value, what, limit, lines = false) {
  if (typeof value !== "string" || value.length > limit) throw new Error(`${what} is missing or too long.`);
  return lines ? value.replace(/\0/g, "") : value.replace(/[\s\p{Cc}]+/gu, " ").trim();
}

function cleanRole(role) {
  return { name: cleanName(limited(role?.name, "The role name", 60)), description: limited(role?.description, "The role description", 300) };
}

/** Every combination of role, provider and surface is allowed. Whether an application is available is checked when it is used. */
function cleanWorkflow(value) {
  if (!Array.isArray(value?.stages) || !value.stages.length || value.stages.length > 20) throw new Error("A workflow needs 1 to 20 stages.");
  return { name: cleanName(value.name), description: limited(value.description, "The description", 300), stages: value.stages.map(stage => {
    const clean = { name: cleanName(stage?.name), role: limited(stage.role, "The role", 60) };
    for (const [field, allowed] of Object.entries(STAGE)) {
      if (!allowed.includes(stage[field])) throw new Error(`Invalid stage setting: ${field}.`);
      clean[field] = stage[field];
    }
    const external = clean.provider === "external";
    if (clean.surface && external !== ["web", "other"].includes(clean.surface) && clean.surface !== "desktop") throw new Error("That application has no such surface.");
    if (!Array.isArray(stage.sections) || stage.sections.some(name => !SECTIONS.includes(name))) throw new Error("Invalid stage setting: sections.");
    if (!Array.isArray(stage.alternatives) || stage.alternatives.some(name => !name || !STAGE.provider.includes(name))) throw new Error("Invalid stage setting: alternatives.");
    return { ...clean, sections: SECTIONS.filter(name => stage.sections.includes(name)), alternatives: [...new Set(stage.alternatives)],
      instructions: limited(stage.instructions, "The instructions", 50_000, true), inputs: limited(stage.inputs, "The expected input", 500), outputs: limited(stage.outputs, "The expected output", 500) };
  }) };
}

function cleanName(value) {
  const name = typeof value === "string" ? value.replace(/[\s\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069]+/gu, " ").trim() : "";
  if (!name || name.length > 200) throw new Error("Enter a name of 1 to 200 characters.");
  return name;
}

/**
 * Returns a changed copy. `known` holds what the providers currently report: sessions (key -> project key) and
 * projects (key -> folder). Records that are no longer reported can still be managed if they are in the library.
 */
function change(library, request, known) {
  const { kind, action, keys, value } = request ?? {};
  if (!["project", "session"].includes(kind) || !ACTIONS.includes(action)) throw new Error("Invalid action.");
  if (kind === "session" && ["remap", "unmap"].includes(action)) throw new Error("Only projects can be remapped.");
  if (!Array.isArray(keys) || !keys.length || keys.length > 20_000) throw new Error("Nothing is selected.");
  if (["rename", "reset", "remap", "unmap"].includes(action) && keys.length !== 1) throw new Error("Choose one item.");
  const next = structuredClone(library);
  const items = next[`${kind}s`], source = known[`${kind}s`];
  for (const key of new Set(keys)) {
    if (typeof key !== "string" || !key || (!source.has(key) && !Object.hasOwn(items, key))) throw new Error("An item is no longer listed. Refresh and try again.");
    const item = items[key] ?? {};
    if (action === "rename") item[kind === "project" ? "name" : "title"] = cleanName(value);
    if (action === "reset") delete item[kind === "project" ? "name" : "title"];
    if (action === "remap") item.workspace = value;
    if (action === "unmap") delete item.workspace;
    if (kind === "project") {
      item.path ??= source.get(key);
      if (["hide", "archive", "restore"].includes(action)) {
        if (action === "restore") delete item.state; else item.state = STATES[action];
        // A session shown in spite of its project was an exception to the earlier state, not to this one.
        for (const [id, session] of Object.entries(next.sessions)) if (session.state === "visible" && session.project === key) { delete session.state; delete session.project; prune(next.sessions, id); }
      }
    } else if (["hide", "archive", "restore"].includes(action)) {
      delete item.state; delete item.project;
      const project = source.get(key);
      if (action !== "restore") item.state = STATES[action];
      else if (project && next.projects[project]?.state) { item.state = "visible"; item.project = project; }
    }
    items[key] = item;
    prune(items, key);
  }
  return next;
}

function prune(items, key) {
  if (!Object.keys(items[key]).some(field => field !== "path" && field !== "project")) delete items[key];
}

class Library {
  #file; #known = { sessions: new Map(), projects: new Map() }; #undo = null; #queue = Promise.resolve();

  /** Remember what is listed, and return the library with whether each mapped folder exists. */
  open(file, sessions) {
    this.#file = file;
    this.#known = { sessions: new Map(sessions.map(s => [sessionKey(s), projectKey(s.workspace)])),
      projects: new Map(sessions.filter(s => s.workspace).map(s => [projectKey(s.workspace), s.workspace])) };
    return this.#run(async () => this.#view(await this.#read()));
  }

  apply(request) {
    return this.#run(async () => {
      const before = await this.#read();
      if (before.problem) throw new Error(before.problem);
      if (request?.action === "remap") {
        const folder = request.value;
        if (typeof folder !== "string" || !path.isAbsolute(folder) || !(await isFolder(folder))) throw new Error("Choose an existing folder.");
        if (projectKey(folder) === request.keys?.[0]) throw new Error("That is the original folder already.");
      }
      const library = change(before.library, request, this.#known);
      const written = await this.#write(library);
      this.#undo = { before: before.library, written };
      return this.#view({ library });
    });
  }

  /** Take back the last change, unless something else was saved since. */
  undo() {
    return this.#run(async () => {
      const current = await this.#read();
      if (!this.#undo || current.source !== this.#undo.written) throw new Error("There is nothing to undo any more.");
      const library = this.#undo.before;
      this.#undo = null;
      await this.#write(library);
      return this.#view({ library });
    });
  }

  /** Save or remove one workflow, or replace the list of custom roles. */
  workflows(request) {
    return this.#run(async () => {
      const { library, problem } = await this.#read();
      if (problem) throw new Error(problem);
      if (request?.action === "save") {
        const id = workflowId(request.id);
        if (!Object.hasOwn(library.workflows, id) && Object.keys(library.workflows).length >= 200) throw new Error("There are too many workflows.");
        library.workflows[id] = cleanWorkflow(request.workflow);
      } else if (request?.action === "remove") delete library.workflows[workflowId(request.id)];
      else if (request?.action === "roles") {
        if (!Array.isArray(request.roles) || request.roles.length > 50) throw new Error("There are too many roles.");
        library.roles = request.roles.map(cleanRole);
        if (new Set(library.roles.map(role => role.name.toLowerCase())).size !== library.roles.length) throw new Error("There is already a role with this name.");
      } else throw new Error("Invalid action.");
      await this.#write(library);
      return this.#view({ library });
    });
  }

  /** Drop what was saved about a session that no longer exists anywhere. */
  forget(key) {
    return this.#run(async () => {
      const { library, problem } = await this.#read();
      if (problem || !Object.hasOwn(library.sessions, key)) return;
      delete library.sessions[key];
      await this.#write(library);
    });
  }

  /** The folder a project uses for handovers: the mapped one, or else the one its sessions recorded. */
  async folder(key) {
    const { library } = await this.#run(() => this.#read());
    return library.projects[key]?.workspace ?? this.#known.projects.get(key);
  }

  /** Folders that may be used for a handover without asking again: recorded by a session, or mapped by the user. */
  async folders() {
    const { library } = await this.#run(() => this.#read());
    return [...this.#known.projects.values(), ...Object.values(library.projects).flatMap(project => project.workspace ?? [])];
  }

  #run(action) { const result = this.#queue.then(action); this.#queue = result.catch(() => undefined); return result; }

  async #read() {
    let source;
    try { source = await fs.readFile(this.#file, "utf8"); } catch (error) {
      return error.code === "ENOENT" ? { library: empty() } : { library: empty(), problem: `Your names and hidden items could not be read (${error.code}). They cannot be changed now.` };
    }
    try { return { library: parse(source), source }; } catch (error) {
      if (error.code === "NEWER") return { library: empty(), problem: "Your names and hidden items were saved by a newer version of AI Bridge. Update this copy to see or change them." };
      const copy = this.#file.replace(/\.json$/, `.damaged-${Date.now()}.json`);
      await fs.rename(this.#file, copy);
      return { library: empty(), warning: `Your names and hidden items could not be read, so everything is shown again. The damaged file was kept as ${copy}.` };
    }
  }

  async #write(library) {
    const source = `${JSON.stringify(library, null, 2)}\n`;
    await fs.mkdir(path.dirname(this.#file), { recursive: true });
    const temporary = `${this.#file}.${process.pid}.tmp`;
    const handle = await fs.open(temporary, "w");
    try { await handle.writeFile(source, "utf8"); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temporary, this.#file); // a crash leaves either the old file or the new one, never half of one
    return source;
  }

  async #view({ library, problem, warning }) {
    const mapped = Object.entries(library.projects).filter(([, project]) => project.workspace);
    const exists = Object.fromEntries(await Promise.all(mapped.map(async ([key, project]) =>
      [key, project.workspace.startsWith("\\\\") ? null : await isFolder(project.workspace)])));
    return { projects: library.projects, sessions: library.sessions, workflows: library.workflows, roles: library.roles, exists, problem: problem ?? warning ?? "" };
  }
}

const isFolder = folder => fs.stat(folder).then(found => found.isDirectory(), () => false);

module.exports = { Library, change, cleanWorkflow, empty, isFolder, parse, projectKey, sessionKey };
