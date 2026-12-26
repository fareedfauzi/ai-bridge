import { useMemo, useState } from "react";
import { ActivityBadge, Empty } from "../components/common";
import { Icon, ProviderIcon } from "../components/icons";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { MenuArea, MenuButton } from "../components/ui/menu";
import { ToggleGroup } from "../components/ui/toggle-group";
import { ago, cn, countBy, inProjectView, matchProjects, plural, projectActivity, PROVIDERS, type Project, type ProjectView } from "../lib";
import type { Manager } from "../manage";
import { RowCheckbox, SelectionBar, useSelection } from "../selection";

const VIEWS: [ProjectView, string, string][] = [
  ["visible", "All visible", "Every project that is not hidden or archived"], ["available", "Available", "Visible projects whose folder exists"],
  ["missing", "Missing", "Visible projects whose folder was moved or deleted"], ["hidden", "Hidden", "Projects you hid"], ["archived", "Archived", "Projects you archived"],
];

export function Projects({ projects, manager, onOpen }: { projects: Project[]; manager: Manager; onOpen: (project: Project) => void }) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<ProjectView>("visible");
  const all = projects.filter(p => p.key);
  const matching = useMemo(() => matchProjects(projects, search), [projects, search]);
  const counts = useMemo(() => countBy(matching, VIEWS.map(([name]) => name), (p, name) => inProjectView(p, name as ProjectView)), [matching]);
  const found = useMemo(() => matching.filter(p => inProjectView(p, view)), [matching, view]);
  const selection = useSelection(useMemo(() => found.map(p => p.key), [found]), JSON.stringify([search, view]));
  const chosen = found.filter(p => selection.has(p.key));

  return <div className="flex h-full flex-col">
    <div className="shrink-0 space-y-2 border-b px-4 py-2">
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-2 top-[7px] text-muted-foreground" />
        <Input type="search" aria-label="Search projects" placeholder="Search name or folder" className="pl-8" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <SelectionBar selection={selection} total={found.length} noun="project" filtered={!!search.trim() || view === "available" || view === "missing"}
          view={view === "hidden" || view === "archived" ? view : "visible"}
          onAction={action => manager.confirm({ kind: "project", action, keys: selection.selected, onDone: selection.clear,
            sessions: chosen.reduce((sum, p) => sum + p.sessions.filter(s => s.state === "visible").length, 0) })} />
        <ToggleGroup label="Show" value={view} onChange={value => setView(value as ProjectView)} className="auto-cols-auto [&>button]:h-6 [&>button]:text-xs"
          options={VIEWS.map(([value, label, title]) => ({ value, title, label: `${label} ${counts[value].toLocaleString("en")}` }))} />
      </div>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      {!found.length ? <Empty icon="folder_off" title={!all.length ? "No projects yet" : search.trim() ? "No matching projects" : "No projects here"}
          text={all.length ? "Try other words, or another choice at the top right." : "Sessions are grouped by the folder they worked in."} />
        : <ul aria-label="Projects">{found.map(project => {
          const items = manager.projectMenu(project, () => onOpen(project));
          const kept = project.state === "visible" ? project.sessions.filter(s => s.state !== "visible").length : 0;
          return <li key={project.key}>
            <MenuArea items={items}>
              <div className={cn("flex select-none items-center rounded-md pl-2 pr-1 hover:bg-accent/60", selection.has(project.key) && "bg-accent hover:bg-accent")}>
                <RowCheckbox selection={selection} id={project.key} label={project.name} />
                <button type="button" onClick={event => event.shiftKey ? selection.toggle(project.key, true) : onOpen(project)}
                  className="grid min-w-0 flex-1 grid-cols-[18px_minmax(0,1fr)_76px_128px_84px] items-center gap-3 rounded-md px-2.5 py-1.5 text-left">
                  <Icon name="folder" className="text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-sm">
                      <span className="truncate">{project.name}</span>
                      <ActivityBadge activity={projectActivity(project)} />
                      {project.renamed && <span className="truncate text-xs text-muted-foreground">was {project.original_name}</span>}
                      {project.exists === false && <Badge variant="warning">Folder not found</Badge>}
                      {project.remapped && <Badge>Remapped</Badge>}
                    </span>
                    {project.remapped && <span className="block truncate font-mono text-xs" title="Handovers use this folder">{project.workspace}</span>}
                    <span className="block truncate font-mono text-xs text-muted-foreground">{project.remapped && "Original: "}{project.path}</span>
                  </span>
                  <span className="flex gap-1.5">{PROVIDERS.filter(p => project.sessions.some(s => s.provider === p)).map(p => <ProviderIcon key={p} provider={p} label className="h-3.5 w-3.5" />)}</span>
                  <span className="text-right text-xs text-muted-foreground">{plural(project.sessions.length - kept, "session")}{kept > 0 && <span className="block">{kept} not shown</span>}</span>
                  <span className="text-right text-xs text-muted-foreground">{ago(project.updated_at)}</span>
                </button>
                <MenuButton label={`Actions for ${project.name}`} items={items} />
              </div>
            </MenuArea>
          </li>;
        })}</ul>}
    </div>
    <p role="status" className="shrink-0 border-t px-4 py-1.5 text-xs text-muted-foreground">{found.length.toLocaleString("en")} of {plural(all.length, "project")}</p>
  </div>;
}
