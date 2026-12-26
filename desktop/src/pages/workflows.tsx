import { useState } from "react";
import { Icon, ProviderIcon } from "../components/icons";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import { MenuArea, MenuButton, type MenuItem } from "../components/ui/menu";
import { MODES, BLANK, capabilityOf, destinationName, listWorkflows, newId, type Entry, type Start } from "../workflows";
import { cn, errorText, plural, PURPOSES, type Capability, type Handover, type Library, type Role, type Session, type Stage, type Workflow } from "../lib";
import { HandoverRows, type HandoverActions } from "./handovers";
import { RolesDialog, WorkflowEditor } from "./workflow-editor";

export interface Editing { id: string; title: string; workflow: Workflow }

export function Workflows({ library, capabilities, handovers, sessions, actions, onStart, onLibrary, onEdit }: {
  library: Library; capabilities: Capability[]; handovers: Handover[]; sessions: Session[]; actions: HandoverActions;
  onStart: (start: Start) => void; onLibrary: (library: Library) => void; onEdit: (editing: Editing) => void;
}) {
  const [open, setOpen] = useState("");
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [roles, setRoles] = useState(false);
  const [error, setError] = useState("");
  const entries = listWorkflows(library);
  const send = (request: Parameters<typeof window.bridge.workflows>[0]) => window.bridge.workflows(request).then(onLibrary);
  const quick = (request: Parameters<typeof window.bridge.workflows>[0]) => { setError(""); send(request).catch(e => setError(errorText(e))); };
  const recent = handovers.filter(h => h.workflow || h.kind === "export" || h.source_provider === "external").slice(0, 8);
  const begin = (entry: Entry, stage: Stage) => onStart({ stage, workflow: entry.workflow.name });

  const menu = (entry: Entry): MenuItem[] => [
    { label: "Edit", icon: "edit", onSelect: () => onEdit({ id: entry.id, title: "Edit workflow", workflow: entry.workflow }) },
    { label: "Duplicate", icon: "content_copy", onSelect: () => onEdit({ id: newId(), title: "Duplicate workflow", workflow: { ...entry.workflow, name: `${entry.workflow.name} (copy)` } }) },
    ...(entry.changed ? [{ label: "Reset to default", icon: "undo", onSelect: () => setRemoving(entry) }] : []),
    ...(!entry.builtin ? ["separator" as const, { label: "Remove", icon: "delete", danger: true, onSelect: () => setRemoving(entry) }] : []),
  ];

  const section = (title: string, items: Entry[]) => items.length > 0 && <section aria-label={title}>
    <h2 className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground">{title}</h2>
    <ul>{items.map(entry => {
      const { workflow } = entry, single = workflow.stages.length === 1, expanded = open === entry.id;
      return <li key={entry.id}>
        <MenuArea items={menu(entry)}><div className="flex items-center rounded-md pr-1 hover:bg-accent/60">
          <button type="button" aria-expanded={single ? undefined : expanded} onClick={() => single ? begin(entry, workflow.stages[0]) : setOpen(expanded ? "" : entry.id)}
            className="grid min-w-0 flex-1 grid-cols-[18px_minmax(0,1fr)_minmax(0,220px)] items-center gap-3 rounded-md px-2 py-1.5 text-left">
            <Icon name={single ? "bookmark" : expanded ? "expand_more" : "chevron_right"} className="text-muted-foreground" />
            <span className="min-w-0"><span className="flex items-center gap-2 text-sm"><span className="truncate">{workflow.name}</span>{entry.changed && <Badge>Changed by you</Badge>}</span>
              <span className="block truncate text-xs text-muted-foreground">{workflow.description}</span></span>
            <span className="truncate text-right text-xs text-muted-foreground">{single ? <StageSummary stage={workflow.stages[0]} capabilities={capabilities} /> : plural(workflow.stages.length, "stage")}</span>
          </button>
          <MenuButton label={`Actions for ${workflow.name}`} items={menu(entry)} />
        </div></MenuArea>
        {expanded && !single && <ol aria-label={`Stages of ${workflow.name}`} className="mb-2 ml-[19px] border-l pl-3">{workflow.stages.map((stage, index) => <li key={index} className="flex items-center gap-3 rounded-md py-1 pl-2 pr-1 hover:bg-accent/60">
          <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
          <span className="min-w-0 flex-1"><span className="block truncate text-sm">{stage.name}{stage.role && stage.role !== stage.name && <span className="text-muted-foreground"> · {stage.role}</span>}</span>
            <span className="block truncate text-xs text-muted-foreground">{PURPOSES.find(p => p.value === stage.purpose)!.label} · {MODES.find(m => m.value === stage.mode)!.label}{stage.outputs && ` · Result: ${stage.outputs}`}</span></span>
          <span className="shrink-0 text-xs text-muted-foreground"><StageSummary stage={stage} capabilities={capabilities} /></span>
          <Button variant="outline" size="sm" className="h-6 text-xs" aria-label={`Start ${stage.name}`} onClick={() => begin(entry, stage)}>Start</Button>
        </li>)}</ol>}
      </li>;
    })}</ul>
  </section>;

  return <div className="flex h-full flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
      <Button onClick={() => onStart({ stage: { ...BLANK, name: "" } })}><Icon name="add" className="text-[16px]" />New handover</Button>
      <Button variant="outline" onClick={() => onStart({ stage: { ...BLANK, name: "", origin: "chatgpt-web" }, ask: "clipboard" })}><Icon name="content_paste" className="text-[16px]" />Import external instructions</Button>
      <Button variant="outline" onClick={() => onStart({ stage: exportStage("hybrid") })}><Icon name="ios_share" className="text-[16px]" />Export context</Button>
      <span className="flex-1" />
      <Button variant="ghost" onClick={() => setRoles(true)}>Custom roles</Button>
      <Button variant="ghost" onClick={() => onEdit({ id: newId(), title: "New workflow", workflow: { name: "", description: "", stages: [{ ...BLANK, name: "First stage" }] } })}>New workflow</Button>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {error && <p role="alert" className="px-2 pt-2 text-sm text-destructive">{error}</p>}
      {section("Default workflows", entries.filter(e => e.builtin))}
      {section("Your workflows", entries.filter(e => !e.builtin))}
      <section aria-label="Recent workflow handovers"><h2 className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground">Recent workflow handovers</h2>
        {recent.length ? <HandoverRows items={recent} sessions={sessions} actions={actions} /> : <p className="px-2 text-sm text-muted-foreground">Handovers from workflows, imports and exports appear here.</p>}</section>
    </div>
    <p className="shrink-0 border-t px-4 py-1.5 text-xs text-muted-foreground">You start every stage yourself. AI Bridge never runs a workflow on its own.</p>
    <Dialog open={!!removing} onClose={() => setRemoving(null)} title={removing?.builtin ? "Reset to the default?" : "Remove this workflow?"} description={`Your ${removing?.builtin ? "changes to" : "workflow"} "${removing?.workflow.name}" will be lost. Handovers made with it stay.`}
      footer={<><Button variant="outline" onClick={() => setRemoving(null)}>Cancel</Button><Button onClick={() => { quick({ action: "remove", id: removing!.id }); setRemoving(null); }}>{removing?.builtin ? "Reset" : "Remove"}</Button></>} />
    {roles && <RolesDialog roles={library.roles} onClose={() => setRoles(false)} onSave={async (next: Role[]) => { await send({ action: "roles", roles: next }); setRoles(false); }} />}
  </div>;
}

export const exportStage = (mode: Stage["mode"]): Stage => ({ ...BLANK, name: "", provider: "external", surface: "web", purpose: "review", mode, sections: ["workspace", "requests", "tasks", "activity", "summary"] });

function StageSummary({ stage, capabilities }: { stage: Stage; capabilities: Capability[] }) {
  const ability = capabilityOf(stage, capabilities);
  return <span className="inline-flex items-center gap-1.5">
    {stage.provider && stage.provider !== "external" && <ProviderIcon provider={stage.provider} className="h-3.5 w-3.5" />}{destinationName(stage)}
    {ability && <span className={cn(["Not found", "Unsupported", "Not verified"].includes(ability) && "text-warning")}>· {ability}</span>}
  </span>;
}
