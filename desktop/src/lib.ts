import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export type Provider = "antigravity" | "codex" | "claude" | "opencode";
export type Surface = "cli" | "desktop";
export type Origin = "manual" | "chatgpt-web" | "chatgpt-desktop" | "other-ai";
export type Purpose = "continue" | "next-task" | "review" | "custom";

export type State = "visible" | "hidden" | "archived";
export type Action = "hide" | "archive" | "restore" | "rename" | "reset" | "remap" | "unmap";
export type ActivityState = "working" | "open_idle" | "possibly_active" | "inactive" | "unavailable";
export interface Activity { state: ActivityState; confidence: "confirmed" | "estimated" | "unavailable"; detail: string }

/** A session as its application recorded it. */
export interface NativeSession {
  provider: Provider; session_id: string; title: string; surface: string; status: string; updated_at: string | null;
  workspace: string | null; workspace_exists: boolean | null; transcript: string; activity?: Activity;
}
export interface Role { name: string; description: string }
/** Settings for one handover. Provider "" leaves the choice open; "external" is a chat application the user serves by hand. */
export interface Stage {
  name: string; role: string; provider: "" | Provider | "external"; surface: "" | "cli" | "desktop" | "web" | "other"; alternatives: string[];
  purpose: Purpose; mode: "session" | "documents" | "hybrid"; origin: Origin; format: "prompt" | "markdown";
  sections: string[]; instructions: string; inputs: string; outputs: string;
}
/** Ordered stages that the user starts one by one. A template is a workflow with a single stage. */
export interface Workflow { name: string; description: string; stages: Stage[] }
export interface Doc { path: string; name: string; size: number; characters: number; shortened?: boolean }
/** The same session with the user's own additions, which exist only in AI Bridge. */
export interface Session extends NativeSession {
  key: string; original_title: string; renamed: boolean; state: State; inherited: boolean;
  project_key: string; project_state: State; remapped: boolean; handover_workspace: string | null; handover_exists: boolean | null;
}
export interface Library {
  projects: Record<string, { path?: string; name?: string; state?: "hidden" | "archived"; workspace?: string }>;
  sessions: Record<string, { title?: string; state?: State; project?: string }>;
  workflows: Record<string, Workflow>; roles: Role[];
  exists: Record<string, boolean | null>; problem: string;
}
export interface DeletionReview { supported: boolean; problem: string; notes: string[] }
export interface OrganizeRequest { kind: "project" | "session"; action: Action; keys: string[]; value?: string }
export interface Capability {
  provider: Provider; surface: Surface; name: string; installed: boolean; version: string | null;
  source_available: boolean; sessions: number; destination_available: boolean; handover: string; limitation: string;
}
export interface Launch { target: Provider; surface?: Surface; started_at?: string; delivery?: string }
export interface Handover {
  handover_id: string; created_at?: string; source_provider: Provider | "external"; source_session?: string | null; source_updated_at?: string | null;
  workspace: string; source_workspace?: string | null; purpose?: Purpose; context_sections?: string[]; estimated_tokens?: number;
  redactions?: Record<string, number>; launches: Launch[]; warnings?: string[]; notes?: string[];
  kind?: "handover" | "export"; title?: string; document?: string; prompt?: string; role?: string; workflow?: string; stage?: string;
  instruction_source?: Origin; documents?: Doc[]; omissions?: string[]; sizes?: { instructions: number; documents: number; history: number; other: number };
}
export interface Check {
  destination: string; problem: string; delivery: string; recipient: string; busy: boolean;
  workspace: { path: string; exists: boolean; is_git: boolean; branch: string; changed_files: number };
  notices: { level: "warning" | "possible" | "note"; text: string }[];
  permissions: string; added_context: string; limitation: string; steps: string; prompt: string;
}
export interface Data {
  sessions: { sessions: NativeSession[]; total: number; problems: string[] };
  capabilities: Capability[];
  history: { directory: string; handovers: Handover[] };
  library: Library;
}
export interface Setup {
  sessionId?: string; provider?: Provider; purpose: Purpose; instructions: string; sections: string[]; workspace: string | null; maxChars: number;
  documents: string[]; instructionSource: Origin; exporting: boolean; role: string; roleDescription: string; expectedOutput: string; workflow: string; stage: string;
}
export interface Where { handoverId: string; target: Provider; surface: Surface }
export interface Bridge {
  bootstrap(): Promise<Data>;
  activity(): Promise<{ checked_at: string; sessions: Record<string, Activity> }>;
  history(): Promise<Data["history"]>;
  organize(request: OrganizeRequest): Promise<Library>;
  undoOrganize(): Promise<Library>;
  openFolder(request: { key: string }): Promise<void>;
  reviewDelete(request: { provider: Provider; sessionId: string }): Promise<DeletionReview>;
  deleteSession(request: { provider: Provider; sessionId: string; confirm: string }): Promise<{ still_listed: boolean }>;
  chooseInstructions(): Promise<{ name: string; content: string } | null>;
  chooseWorkspace(): Promise<string | null>;
  prepare(request: Setup): Promise<Handover>;
  read(request: { handoverId: string }): Promise<string>;
  check(request: Where): Promise<Check>;
  save(request: { handoverId: string; content: string }): Promise<void>;
  chooseDocuments(request: { folder: string | null }): Promise<Doc[]>;
  readClipboard(): Promise<string>;
  export(request: { handoverId: string; action: "copy" | "prompt" | "save" }): Promise<string>;
  openChat(request: { where: "web" | "desktop" }): Promise<string>;
  workflows(request: { action: "save"; id: string; workflow: Workflow } | { action: "remove"; id: string } | { action: "roles"; roles: Role[] }): Promise<Library>;
  approve(request: { handoverId: string; target: Provider | "export"; surface?: Surface } & { content: string; acceptSensitive: boolean }): Promise<{ approved: boolean; sensitive: boolean }>;
  revoke(request: { handoverId: string }): Promise<void>;
  launch(request: Where & { forceBusy: boolean }): Promise<string>;
  setTheme(request: { theme: string }): Promise<void>;
}

export const PROVIDERS: Provider[] = ["antigravity", "codex", "claude", "opencode"];
export const PROVIDER_NAMES: Record<Provider, string> = {
  antigravity: "Antigravity", codex: "Codex", claude: "Claude Code", opencode: "OpenCode",
};
export const PURPOSES: { value: Purpose; label: string; help: string }[] = [
  { value: "continue", label: "Continue", help: "Resume unfinished work." },
  { value: "next-task", label: "Next task", help: "Start something new. Needs instructions." },
  { value: "review", label: "Review", help: "Inspect the work and report. Files stay unchanged unless you ask." },
  { value: "custom", label: "Custom", help: "Follow only the instructions you write. Needs instructions." },
];
export const SECTIONS: { value: string; label: string; help: string }[] = [
  { value: "workspace", label: "Workspace state", help: "Git branch and every changed file" },
  { value: "requests", label: "User requests", help: "What was originally asked" },
  { value: "tasks", label: "Task list", help: "Completed and pending work" },
  { value: "files", label: "Files", help: "Files the agent read or edited" },
  { value: "activity", label: "Commands, tests and errors", help: "What was run, test results and failures" },
  { value: "checkpoint", label: "Checkpoint", help: "Notes the agent recorded" },
  { value: "summary", label: "Final message", help: "The last answer: a completion summary or audit findings" },
  { value: "conversation", label: "Conversation", help: "Recent messages, including the final one. The largest part" },
];
export const needsInstructions = (purpose: Purpose) => purpose === "next-task" || purpose === "custom";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
export const tokens = (characters: number) => Math.ceil(characters / 4).toLocaleString("en");
export const plural = (count: number, word: string) => `${count.toLocaleString("en")} ${word}${count === 1 ? "" : "s"}`;

export function surfaceLabel(surface: string) {
  return { app: "Desktop", desktop: "Desktop", cli: "CLI", ide: "IDE", "app/cli": "Desktop or CLI" }[surface] ?? surface;
}

export function statusLabel(status: string) {
  const name = status.replace(/^CASCADE_RUN_STATUS_/, "").replace(/_/g, " ").toLowerCase();
  return !name || name === "unknown" ? "Not recorded" : name[0].toUpperCase() + name.slice(1);
}

export const ACTIVITY_LABELS: Record<ActivityState, string> = {
  working: "Working now", open_idle: "Open, idle", possibly_active: "Possibly active",
  inactive: "No recent activity", unavailable: "Status unavailable",
};

export const activityOf = (session: Pick<NativeSession, "activity">): Activity => session.activity ?? {
  state: "unavailable", confidence: "unavailable", detail: "Live status has not been checked yet.",
};

const ACTIVITY_ORDER: ActivityState[] = ["working", "open_idle", "possibly_active", "inactive", "unavailable"];
export function projectActivity(project: Pick<Project, "sessions">): Activity {
  const sessions = project.sessions.map(activityOf);
  return sessions.reduce((best, item) => ACTIVITY_ORDER.indexOf(item.state) < ACTIVITY_ORDER.indexOf(best.state) ? item : best,
    { state: "unavailable", confidence: "unavailable", detail: "No session status is available." });
}

export function ago(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "Unknown";
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / 1440)}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export const fullDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "Unknown";

export function period(iso: string | null, now = new Date()) {
  if (!iso) return "Unknown date";
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = Date.parse(iso);
  if (time >= midnight) return "Today";
  if (time >= midnight - 86_400_000) return "Yesterday";
  return time >= midnight - 7 * 86_400_000 ? "Previous 7 days" : "Older";
}

/** Windows paths are the same folder whatever their case, slashes or trailing slash. */
export const projectKey = (path: string | null) => (path ?? "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
export const projectName = (path: string | null) => path?.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "No workspace";

const parentName = (path: string | null) => projectName((path ?? "").replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, ""));

export interface Project {
  key: string; path: string | null; name: string; original_name: string; renamed: boolean; state: State;
  workspace: string | null; remapped: boolean; exists: boolean | null; sessions: Session[]; updated_at: string | null;
}

/** Add the user's own names, visibility and folders to what the applications recorded. The originals are kept beside them. */
export function organize(sessions: NativeSession[], library: Library): Session[] {
  return sessions.map(session => {
    const key = `${session.provider}:${session.session_id}`;
    const project_key = projectKey(session.workspace);
    const own = library.sessions[key], project = library.projects[project_key];
    const project_state = project?.state ?? "visible";
    return { ...session, key, project_key, project_state, original_title: session.title, title: own?.title ?? session.title, renamed: !!own?.title,
      state: own?.state ?? project_state, inherited: !own?.state && project_state !== "visible", remapped: !!project?.workspace,
      handover_workspace: project?.workspace ?? session.workspace,
      handover_exists: project?.workspace ? library.exists[project_key] ?? null : session.workspace_exists };
  });
}

export function groupProjects(sessions: Session[], library: Library): Project[] {
  const groups = new Map<string, Project>();
  for (const session of sessions) {
    const key = session.project_key, own = library.projects[key];
    const group = groups.get(key);
    if (!group) {
      const original_name = projectName(session.workspace);
      groups.set(key, { key, path: session.workspace, name: own?.name ?? original_name, original_name, renamed: !!own?.name, state: session.project_state,
        workspace: session.handover_workspace, remapped: session.remapped, exists: session.handover_exists, sessions: [session], updated_at: session.updated_at });
    } else {
      group.sessions.push(session);
      if ((session.updated_at ?? "") > (group.updated_at ?? "")) group.updated_at = session.updated_at;
    }
  }
  return [...groups.values()].sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
}

/** Names for a list without paths: the same name twice also shows the parent folder. */
export function uniqueNames(projects: Project[]): Map<string, string> {
  const seen = new Map<string, number>();
  for (const { name } of projects) seen.set(name.toLowerCase(), (seen.get(name.toLowerCase()) ?? 0) + 1);
  return new Map(projects.map(p => [p.key, seen.get(p.name.toLowerCase())! > 1 ? `${p.name} (in ${parentName(p.path)})` : p.name]));
}

export interface Filters { search: string; provider: string; surface: string; project: string; state: State }
export const NO_FILTERS: Filters = { search: "", provider: "all", surface: "all", project: "all", state: "visible" };

const matches = (search: string, ...fields: (string | null)[]) => {
  const haystack = fields.join(" ").toLowerCase();
  return search.toLowerCase().split(/\s+/).every(word => haystack.includes(word));
};

/** Everything that matches apart from its state, so that each state can be counted. */
export function matchSessions(sessions: Session[], filters: Filters) {
  const surface = filters.surface === "desktop" ? "app" : filters.surface;
  return sessions.filter(s => (filters.provider === "all" || s.provider === filters.provider)
    && (surface === "all" || s.surface.split("/").includes(surface))
    && (filters.project === "all" || s.project_key === filters.project)
    && matches(filters.search, s.title, s.original_title, s.workspace, s.session_id, PROVIDER_NAMES[s.provider]));
}
export const filterSessions = (sessions: Session[], filters: Filters) => matchSessions(sessions, filters).filter(s => s.state === filters.state);

export type ProjectView = "visible" | "available" | "missing" | "hidden" | "archived";
export const inProjectView = (project: Project, view: ProjectView) => view === "available" ? project.state === "visible" && project.exists !== false
  : view === "missing" ? project.state === "visible" && project.exists === false : project.state === view;
export const matchProjects = (projects: Project[], search: string) =>
  projects.filter(p => p.key && matches(search, p.name, p.path, p.remapped ? p.workspace : ""));

export const countBy = <T,>(items: T[], names: readonly string[], test: (item: T, name: string) => boolean): Record<string, number> =>
  Object.fromEntries(names.map(name => [name, items.filter(item => test(item, name)).length]));

/** Electron wraps errors from the main process in its own wording. */
export const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
