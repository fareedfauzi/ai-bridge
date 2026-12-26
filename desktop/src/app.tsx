import { useCallback, useEffect, useMemo, useState } from "react";
import { Empty, Spinner } from "./components/common";
import { Icon } from "./components/icons";
import { Button } from "./components/ui/button";
import { Dialog } from "./components/ui/dialog";
import { Tooltip, TooltipProvider } from "./components/ui/tooltip";
import { cn, errorText, groupProjects, NO_FILTERS, organize, type Data, type Filters, type Handover, type Library, type Session, type Stage } from "./lib";
import { useManager } from "./manage";
import { HandoverFlow } from "./pages/flow";
import { Handovers, type HandoverActions } from "./pages/handovers";
import { Projects } from "./pages/projects";
import { Providers } from "./pages/providers";
import { Sessions } from "./pages/sessions";
import { Settings } from "./pages/settings";
import { WorkflowEditor } from "./pages/workflow-editor";
import { exportStage, Workflows, type Editing } from "./pages/workflows";
import { BUILTIN, firstStage, newId, stageOf, type Start } from "./workflows";

type Page = "sessions" | "projects" | "workflows" | "handovers" | "providers" | "settings";
type Flow = { key: string; session?: Session; existing?: Handover; start?: Start };

const NAVIGATION: { page: Page; label: string; icon: string }[] = [
  { page: "sessions", label: "Sessions", icon: "forum" }, { page: "projects", label: "Projects", icon: "folder" },
  { page: "workflows", label: "Workflows", icon: "account_tree" }, { page: "handovers", label: "Handovers", icon: "swap_horiz" }, { page: "providers", label: "Providers", icon: "apps" },
  { page: "settings", label: "Settings", icon: "settings" },
];

export interface Preferences { theme: "system" | "light" | "dark"; collapsed: boolean; maxChars: number }
const DEFAULTS: Preferences = { theme: "system", collapsed: false, maxChars: 50_000 };

function storedPreferences(): Preferences {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("preferences") ?? "{}") }; } catch { return DEFAULTS; }
}

function useDark(theme: Preferences["theme"]) {
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return theme === "system" ? systemDark : theme === "dark";
}

export function App() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<Page>("sessions");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [selected, setSelected] = useState<string | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [preferences, setPreferences] = useState(storedPreferences);
  const dark = useDark(preferences.theme);

  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);
  useEffect(() => { window.bridge.setTheme({ theme: preferences.theme }).catch(() => undefined); }, [preferences.theme]);
  useEffect(() => { localStorage.setItem("preferences", JSON.stringify(preferences)); }, [preferences]);

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try { setData(await window.bridge.bootstrap()); } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let checking = false;
    const update = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      try {
        const activity = await window.bridge.activity();
        setData(old => old && { ...old, sessions: { ...old.sessions, sessions: old.sessions.sessions.map(session => ({
          ...session, activity: activity.sessions[`${session.provider}:${session.session_id}`] ?? session.activity,
        })) } });
      } catch { /* Full refresh reports persistent engine errors; keep the last known status meanwhile. */ }
      finally { checking = false; }
    };
    const timer = window.setInterval(() => void update(), 15_000);
    const visible = () => { if (document.visibilityState === "visible") void update(); };
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, []);
  const refreshHistory = useCallback(async () => {
    try { const history = await window.bridge.history(); setData(old => old && { ...old, history }); } catch { /* the next refresh reports it */ }
  }, []);

  const native = data?.sessions.sessions, library = data?.library;
  const sessions = useMemo(() => native && library ? organize(native, library) : [], [native, library]);
  const projects = useMemo(() => library ? groupProjects(sessions, library) : [], [sessions, library]);
  const setLibrary = useCallback((next: Library) => setData(old => old && { ...old, library: next }), []);
  const manager = useManager(setLibrary, refresh, (kind, given) => begin({
    ...given, stage: kind === "review" ? firstStage(library!, "builtin:audit") : kind === "task" ? firstStage(library!, "builtin:implement") : exportStage(given.session ? "session" : "documents"),
    workflow: kind === "export" ? undefined : (library!.workflows[kind === "review" ? "builtin:audit" : "builtin:implement"] ?? BUILTIN[kind === "review" ? "builtin:audit" : "builtin:implement"]).name,
  }));
  const change = (values: Partial<Preferences>) => setPreferences(old => ({ ...old, ...values }));

  /** Edits to a handover are only in memory until saved or approved, so ask before leaving them. */
  const leave = (action: () => void) => unsaved ? setLeaving(() => action) : action();
  const go = (next: Page) => leave(() => { manager.dismiss(); setFlow(null); setUnsaved(false); setPage(next); });
  const show = (next: Omit<Flow, "key">) => { manager.dismiss(); setFlow({ ...next, key: crypto.randomUUID() }); setUnsaved(false); };
  const begin = (start: Start) => show({ start });
  const saveStage = (stage: Stage) => setEditing({ id: newId(), title: "Save as a workflow", workflow: { name: "", description: "", stages: [stage] } });
  /** What an earlier handover used: its session if it still exists, its documents and its folder. */
  const again = (item: Handover): Start => ({ session: sessions.find(s => s.key === `${item.source_provider}:${item.source_session}`), documents: item.documents, workspace: item.workspace });
  const actions: HandoverActions = {
    open: existing => show({ existing, session: again(existing).session }),
    reuse: item => begin({ ...again(item), stage: { ...stageOf(item), name: "", purpose: "next-task", ...(again(item).session ? {} : { mode: "documents" }) } }),
    correct: item => begin({ ...again(item), stage: firstStage(library!, "builtin:correct"), workflow: (library!.workflows["builtin:correct"] ?? BUILTIN["builtin:correct"]).name,
      documents: [...(item.documents ?? []), ...(item.kind === "export" && item.document ? [{ path: item.document, name: "Exported context (HANDOVER.md)", size: (item.estimated_tokens ?? 0) * 4, characters: (item.estimated_tokens ?? 0) * 4 }] : [])] }),
    exportContext: item => begin({ ...again(item), stage: { ...exportStage("session"), mode: again(item).session ? item.documents?.length ? "hybrid" : "session" : "documents" } }),
    save: item => saveStage(stageOf(item)),
  };

  const current = NAVIGATION.find(item => item.page === page)!;
  const { collapsed } = preferences;

  return <TooltipProvider delayDuration={400}>
    <div className="flex h-full">
      <aside className={cn("flex shrink-0 flex-col border-r bg-sidebar transition-[width]", collapsed ? "w-[52px]" : "w-52")}>
        <div className={cn("flex h-11 items-center gap-2 px-2.5", collapsed && "justify-center px-0")}>
          {!collapsed && <span className="flex-1 truncate pl-1.5 font-semibold">AI Bridge</span>}
          <Tooltip text={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="right">
            <Button variant="ghost" size="icon" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}
              onClick={() => change({ collapsed: !collapsed })}><Icon name={collapsed ? "left_panel_open" : "left_panel_close"} /></Button>
          </Tooltip>
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 px-2 pt-1">
          {NAVIGATION.map(({ page: target, label, icon }) => {
            const active = page === target;
            const button = <button key={target} type="button" aria-current={active ? "page" : undefined} aria-label={label} onClick={() => go(target)}
              className={cn("flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                active && "bg-accent font-medium text-foreground", collapsed && "justify-center px-0", target === "settings" && "mb-2 mt-auto")}>
              <Icon name={icon} />{!collapsed && label}
            </button>;
            return collapsed ? <Tooltip key={target} text={label} side="right">{button}</Tooltip> : button;
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="flex items-center gap-1 text-sm">
              <li>{flow ? <button type="button" className="rounded text-muted-foreground hover:text-foreground" onClick={() => go(page)}>{current.label}</button>
                : <h1 className="font-medium" aria-current="page">{current.label}</h1>}</li>
              {flow && <><li aria-hidden className="flex"><Icon name="chevron_right" className="text-[16px] text-muted-foreground" /></li>
                <li className="min-w-0"><h1 aria-current="page" className="truncate font-medium">{flow.existing ? (flow.existing.kind === "export" ? "Review export" : "Review handover") : "New handover"}{flow.session || flow.start?.session || flow.existing ? `: ${(flow.session ?? flow.start?.session)?.title ?? flow.existing?.title ?? flow.existing?.handover_id}` : flow.start?.workflow ? `: ${flow.start.workflow}` : ""}</h1></li></>}
            </ol>
          </nav>
          {loading && data && <span className="text-xs text-muted-foreground"><Spinner text="Refreshing" /></span>}
          {!flow && <Tooltip text="Read the local sessions again"><Button variant="ghost" size="icon" aria-label="Refresh" disabled={loading} onClick={refresh}><Icon name="refresh" /></Button></Tooltip>}
          <Tooltip text={dark ? "Use the light theme" : "Use the dark theme"} side="left">
            <Button variant="ghost" size="icon" aria-label={dark ? "Use the light theme" : "Use the dark theme"} onClick={() => change({ theme: dark ? "light" : "dark" })}><Icon name={dark ? "light_mode" : "dark_mode"} /></Button>
          </Tooltip>
        </header>

        <main className="min-h-0 flex-1">
          {error ? <Empty icon="error" title="The local sessions could not be read" text={error} action={<Button variant="outline" onClick={refresh}>Try again</Button>} />
            : !data ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground"><Spinner text="Reading local sessions" /></div>
            : flow ? <HandoverFlow key={flow.key} start={flow.start} existing={flow.existing} session={flow.session} sessions={sessions} projects={projects} roles={data.library.roles} onSaveStage={saveStage} capabilities={data.capabilities} maxChars={preferences.maxChars}
                onUnsaved={setUnsaved} onHistory={refreshHistory} onDone={() => { setUnsaved(false); setFlow(null); setPage("handovers"); }} />
            : page === "sessions" ? <Sessions sessions={sessions} problems={[...data.sessions.problems, ...(data.library.problem ? [data.library.problem] : [])]} manager={manager} projects={projects} filters={filters} onFilters={setFilters} selected={selected} onSelect={setSelected} onHandover={session => show({ session })} />
            : page === "projects" ? <Projects projects={projects} manager={manager} onOpen={project => { setFilters({ ...NO_FILTERS, project: project.key, state: project.state }); setPage("sessions"); }} />
            : page === "workflows" ? <Workflows library={data.library} capabilities={data.capabilities} handovers={data.history.handovers} sessions={sessions} actions={actions} onStart={begin} onLibrary={setLibrary} onEdit={setEditing} />
            : page === "handovers" ? <Handovers handovers={data.history.handovers} sessions={sessions} actions={actions} onSessions={() => setPage("sessions")} />
            : page === "providers" ? <Providers capabilities={data.capabilities} />
            : <Settings preferences={preferences} onChange={change} directory={data.history.directory} />}
        </main>
      </div>
    </div>
    {manager.ui}
    {editing && data && <WorkflowEditor initial={editing.workflow} title={editing.title} roles={data.library.roles} onClose={() => setEditing(null)}
      onSave={async workflow => { setLibrary(await window.bridge.workflows({ action: "save", id: editing.id, workflow })); setEditing(null); }} />}
    <Dialog open={!!leaving} onClose={() => setLeaving(null)} title="Discard your edits?" description="You changed this handover without saving or approving it. The saved version stays in Handovers."
      footer={<><Button variant="outline" onClick={() => setLeaving(null)}>Keep editing</Button><Button onClick={() => { leaving?.(); setLeaving(null); }}>Discard edits</Button></>} />
  </TooltipProvider>;
}
