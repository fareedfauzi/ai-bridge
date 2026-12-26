import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityBadge, Empty, Field, Notice } from "../components/common";
import { Icon, ProviderIcon } from "../components/icons";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { MenuArea, MenuButton } from "../components/ui/menu";
import { Select } from "../components/ui/select";
import { ToggleGroup } from "../components/ui/toggle-group";
import {
  ago, cn, countBy, fullDate, matchSessions, NO_FILTERS, period, plural, PROVIDER_NAMES, PROVIDERS, statusLabel, surfaceLabel, uniqueNames,
  type Filters, type Project, type Session, type State,
} from "../lib";
import type { Manager } from "../manage";
import { RowCheckbox, SelectionBar, useSelection } from "../selection";

const STEP = 100;
const STATES = [["visible", "Visible"], ["hidden", "Hidden"], ["archived", "Archived"]] as const;

export function Sessions({ sessions, problems, projects, manager, filters, onFilters, selected, onSelect, onHandover }: {
  sessions: Session[]; problems: string[]; projects: Project[]; manager: Manager; filters: Filters; onFilters: (filters: Filters) => void;
  selected: string | null; onSelect: (key: string) => void; onHandover: (session: Session) => void;
}) {
  const [limit, setLimit] = useState(STEP);
  const list = useRef<HTMLDivElement>(null);
  const matching = useMemo(() => matchSessions(sessions, filters), [sessions, filters]);
  const found = useMemo(() => matching.filter(s => s.state === filters.state), [matching, filters.state]);
  const counts = useMemo(() => countBy(matching, STATES.map(([state]) => state), (s, state) => s.state === state), [matching]);
  const names = useMemo(() => uniqueNames(projects), [projects]);
  const { state, ...narrowing } = filters;
  const filtered = Object.entries(narrowing).some(([name, value]) => value !== NO_FILTERS[name as keyof Filters]);
  const set = (values: Partial<Filters>) => onFilters({ ...filters, ...values });
  const reset = () => onFilters({ ...NO_FILTERS, state });
  const filterKey = JSON.stringify(filters);
  const selection = useSelection(useMemo(() => found.map(s => s.key), [found]), filterKey);
  useEffect(() => { setLimit(STEP); list.current?.scrollTo?.(0, 0); }, [filterKey]);

  const current = found.find(s => s.key === selected) ?? null;
  const shown = found.slice(0, limit);
  const options = projects.filter(p => p.key && (p.key === filters.project || p.sessions.some(s => s.state === state)));

  return <div className="flex h-full">
    <section aria-label="Session list" className="flex min-w-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2 border-b px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1 basis-full lg:basis-0">
            <Icon name="search" className="pointer-events-none absolute left-2 top-[7px] text-muted-foreground" />
            <Input type="search" aria-label="Search sessions" placeholder="Search title, folder or ID" className="pl-8" value={filters.search} onChange={e => set({ search: e.target.value })} />
          </div>
          <Select label="Provider" className="w-0 flex-1 lg:w-36 lg:flex-none" value={filters.provider} onChange={provider => set({ provider })}
            options={[{ value: "all", label: "All providers" }, ...PROVIDERS.map(p => ({ value: p, label: PROVIDER_NAMES[p], icon: <ProviderIcon provider={p} /> }))]} />
          <Select label="Surface" className="w-0 flex-1 lg:w-32 lg:flex-none" value={filters.surface} onChange={surface => set({ surface })}
            options={[{ value: "all", label: "Any surface" }, { value: "desktop", label: "Desktop" }, { value: "cli", label: "CLI" }]} />
          <Select label="Project" className="w-0 flex-1 lg:w-40 lg:flex-none" value={filters.project} onChange={project => set({ project })}
            options={[{ value: "all", label: "All projects" }, ...options.map(p => ({ value: p.key, label: names.get(p.key)! }))]} />
          {filtered && <Button variant="ghost" size="sm" onClick={reset}>Clear</Button>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <SelectionBar selection={selection} total={found.length} noun="session" filtered={filtered} view={state}
            onAction={action => manager.confirm({ kind: "session", action, keys: selection.selected, sessions: selection.selected.length, onDone: selection.clear })} />
          <ToggleGroup label="Show" value={state} onChange={value => set({ state: value as State })} className="auto-cols-auto [&>button]:h-6 [&>button]:text-xs"
            options={STATES.map(([value, label]) => ({ value, label: `${label} ${counts[value].toLocaleString("en")}` }))} />
        </div>
      </div>
      {problems.length > 0 && <Notice level="warning" className="mx-4 mt-2">{problems.join("\n")}</Notice>}
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!found.length ? <Empty icon={filtered ? "search_off" : state === "archived" ? "archive" : state === "hidden" ? "visibility_off" : "forum"}
            title={filtered ? "No matching sessions" : state === "visible" ? "No sessions here" : `No ${state} sessions`}
            text={filtered ? "Try other words or fewer filters, or look under Hidden and Archived."
              : state !== "visible" ? `Sessions you ${state === "hidden" ? "hide" : "archive"} are listed here. Their applications still have them.`
              : sessions.length ? "Every session is hidden or archived." : "Sessions appear here once you have used Antigravity, Codex, Claude Code or OpenCode on this computer."}
            action={filtered && <Button variant="outline" onClick={reset}>Clear filters</Button>} />
          : <ul aria-label="Sessions">
            {shown.map((session, index) => {
              const heading = period(session.updated_at);
              const active = session.key === current?.key;
              const items = manager.sessionMenu(session, () => onHandover(session));
              return <li key={session.key}>
                {(!index || heading !== period(shown[index - 1].updated_at)) && <h2 className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground">{heading}</h2>}
                <MenuArea items={items}>
                  <div className={cn("group flex select-none items-center rounded-md pl-2 pr-1 hover:bg-accent/60", (active || selection.has(session.key)) && "bg-accent hover:bg-accent")}>
                    <RowCheckbox selection={selection} id={session.key} label={session.title} />
                    <button type="button" aria-pressed={active} onDoubleClick={event => { if (!event.shiftKey) onHandover(session); }}
                      onClick={event => event.shiftKey ? selection.toggle(session.key, true) : onSelect(session.key)}
                      className="grid h-8 min-w-0 flex-1 grid-cols-[16px_minmax(0,1fr)_72px] items-center gap-3 rounded-md px-2.5 text-left text-sm lg:grid-cols-[16px_minmax(0,1fr)_minmax(0,140px)_88px_76px]">
                      <ProviderIcon provider={session.provider} label />
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate" title={session.renamed ? `Original title: ${session.original_title}` : undefined}>{session.title}</span>
                        <ActivityBadge activity={session} className="hidden xl:inline-flex" />
                      </span>
                      <span className={cn("hidden truncate text-xs text-muted-foreground lg:block", session.handover_exists === false && "line-through")}>{names.get(session.project_key) ?? "No workspace"}</span>
                      <span className="hidden truncate text-xs text-muted-foreground lg:block">{surfaceLabel(session.surface)}</span>
                      <span className="text-right text-xs tabular-nums text-muted-foreground">{ago(session.updated_at)}</span>
                    </button>
                    <Button variant="ghost" size="icon" className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100" aria-label={`Hand over ${session.title}`} title="Hand over" onClick={() => onHandover(session)}><Icon name="arrow_forward" /></Button>
                    <MenuButton label={`Actions for ${session.title}`} items={items} />
                  </div>
                </MenuArea>
              </li>;
            })}
          </ul>}
        {found.length > limit && <div className="pt-2 text-center"><Button variant="outline" size="sm" onClick={() => setLimit(limit + STEP)}>Show {Math.min(STEP, found.length - limit)} more</Button></div>}
      </div>
      <p role="status" className="shrink-0 border-t px-4 py-1.5 text-xs text-muted-foreground">
        {found.length.toLocaleString("en")} of {plural(sessions.length, "session")}
      </p>
    </section>

    <aside aria-label="Session details" className="flex w-64 shrink-0 flex-col border-l lg:w-72 xl:w-80">
      {!current ? <Empty icon="touch_app" title="Select a session" text="Its details appear here. Finished sessions can be handed over too." />
        : <>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <h2 className="break-words font-medium">{current.title}</h2>
            <dl className="space-y-3">
              {current.renamed && <Field label="Original title">{current.original_title}</Field>}
              {current.state !== "visible" && <Field label="In AI Bridge"><Badge>{current.state === "hidden" ? "Hidden" : "Archived"}{current.inherited && " with its project"}</Badge></Field>}
              <Field label="Application"><span className="inline-flex items-center gap-1.5"><ProviderIcon provider={current.provider} />{PROVIDER_NAMES[current.provider]}, {surfaceLabel(current.surface)}</span></Field>
              <Field label="Last activity">{fullDate(current.updated_at)}</Field>
              <Field label="Current activity"><ActivityBadge activity={current} /></Field>
              {current.remapped && <Field label="Handover workspace">
                <span className="break-all font-mono text-xs">{current.handover_workspace}</span>
                {current.handover_exists === false && <Badge variant="warning" className="mt-1.5">Folder not found</Badge>}
              </Field>}
              <Field label={current.remapped ? "Original workspace" : "Workspace"}>
                <span className="break-all font-mono text-xs">{current.workspace ?? "None recorded"}</span>
                {current.workspace && current.workspace_exists === false && <Badge variant={current.remapped ? "default" : "warning"} className="mt-1.5">Folder not found</Badge>}
              </Field>
              <Field label="Recorded status">{statusLabel(current.status)}</Field>
              <Field label="Transcript">{{ full: "Complete", none: "Missing" }[current.transcript] ?? "Shortened by the application"}</Field>
              <Field label="Session ID"><span className="break-all font-mono text-xs">{current.session_id}</span></Field>
            </dl>
          </div>
          <div className="border-t p-3"><Button className="w-full" onClick={() => onHandover(current)}>Hand over<Icon name="arrow_forward" /></Button></div>
        </>}
    </aside>
  </div>;
}
