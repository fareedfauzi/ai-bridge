import { useState, type ReactNode } from "react";
import { Notice } from "../components/common";
import { Icon } from "../components/icons";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Dialog } from "../components/ui/dialog";
import { Input, Textarea } from "../components/ui/input";
import { Select } from "../components/ui/select";
import { cn, errorText, PROVIDER_NAMES, PROVIDERS, PURPOSES, SECTIONS, type Role, type Stage, type Workflow } from "../lib";
import { allRoles, BLANK, destinationName, externalName, MODES, move, ORIGINS } from "../workflows";

const Labelled = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) =>
  <label className={cn("min-w-0 space-y-1", className)}><span className="text-xs text-muted-foreground">{label}</span>{children}</label>;

export function WorkflowEditor({ initial, title, roles, onSave, onClose }: {
  initial: Workflow; title: string; roles: Role[]; onSave: (workflow: Workflow) => Promise<void>; onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [open, setOpen] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const change = (index: number, values: Partial<Stage>) => setDraft(old => ({ ...old, stages: old.stages.map((s, i) => i === index ? { ...s, ...values } : s) }));
  const reorder = (from: number, to: number) => { setDraft(old => ({ ...old, stages: move(old.stages, from, to) })); setOpen(open === from ? to : open === to ? from : open); };
  const save = async () => {
    setSaving(true); setError("");
    try { await onSave(draft); } catch (e) { setError(errorText(e)); setSaving(false); }
  };
  const complete = draft.name.trim() && draft.stages.every(s => s.name.trim());

  return <Dialog wide open onClose={onClose} title={title} description="These are defaults for handovers that you start yourself, one stage at a time. You can change every setting again before preparing."
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!complete || saving} onClick={save}>Save workflow</Button></>}>
    {error && <Notice level="error">{error}</Notice>}
    <div className="grid grid-cols-[2fr_3fr] gap-3">
      <Labelled label="Workflow name"><Input maxLength={200} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Labelled>
      <Labelled label="Description"><Input maxLength={300} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></Labelled>
    </div>
    <ol aria-label="Stages" className="divide-y rounded-md border">{draft.stages.map((stage, index) => <li key={index}>
      <div className="flex items-center gap-1 pr-1.5">
        <button type="button" aria-expanded={open === index} onClick={() => setOpen(open === index ? -1 : index)} className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-left text-sm">
          <Icon name={open === index ? "expand_more" : "chevron_right"} className="text-[16px] text-muted-foreground" />
          <span className="truncate">{index + 1}. {stage.name || "Unnamed stage"}</span>
          <span className="truncate text-xs text-muted-foreground">{[stage.role, destinationName(stage)].filter(Boolean).join(" · ")}</span>
        </button>
        <Button variant="ghost" size="icon" aria-label={`Move ${stage.name} up`} disabled={!index} onClick={() => reorder(index, index - 1)}><Icon name="arrow_upward" className="text-[16px]" /></Button>
        <Button variant="ghost" size="icon" aria-label={`Move ${stage.name} down`} disabled={index === draft.stages.length - 1} onClick={() => reorder(index, index + 1)}><Icon name="arrow_downward" className="text-[16px]" /></Button>
        <Button variant="ghost" size="icon" aria-label={`Remove ${stage.name}`} disabled={draft.stages.length === 1} onClick={() => { setDraft({ ...draft, stages: draft.stages.filter((_, i) => i !== index) }); setOpen(-1); }}><Icon name="close" className="text-[16px]" /></Button>
      </div>
      {open === index && <StageFields stage={stage} roles={roles} onChange={values => change(index, values)} />}
    </li>)}</ol>
    <div><Button variant="outline" size="sm" disabled={draft.stages.length >= 20} onClick={() => { setOpen(draft.stages.length); setDraft({ ...draft, stages: [...draft.stages, BLANK] }); }}><Icon name="add" className="text-[16px]" />Add stage</Button></div>
  </Dialog>;
}

function StageFields({ stage, roles, onChange }: { stage: Stage; roles: Role[]; onChange: (values: Partial<Stage>) => void }) {
  const known = allRoles(roles);
  const roleOptions = stage.role && !known.some(r => r.name === stage.role) ? [...known, { name: stage.role, description: "" }] : known;
  const external = stage.provider === "external";
  const surfaces = external ? (["web", "desktop", "other"] as const).map(value => ({ value, label: externalName(value) }))
    : [{ value: "any", label: "CLI, unless changed" }, { value: "cli", label: "CLI" }, { value: "desktop", label: "Desktop" }];
  return <div className="grid grid-cols-3 gap-3 border-t px-3 py-3">
    <Labelled label="Stage name"><Input maxLength={200} value={stage.name} onChange={e => onChange({ name: e.target.value })} /></Labelled>
    <Labelled label="Role"><Select label="Stage role" className="w-full" value={stage.role || "none"} onChange={role => onChange({ role: role === "none" ? "" : role })}
      options={[{ value: "none", label: "No role" }, ...roleOptions.map(r => ({ value: r.name, label: r.name }))]} /></Labelled>
    <Labelled label="Purpose"><Select label="Stage purpose" className="w-full" value={stage.purpose} onChange={purpose => onChange({ purpose: purpose as Stage["purpose"] })} options={PURPOSES} /></Labelled>
    <Labelled label="Preferred application"><Select label="Preferred application" className="w-full" value={stage.provider || "any"}
      onChange={value => onChange({ provider: value === "any" ? "" : value as Stage["provider"], surface: value === "external" ? "web" : "" })}
      options={[{ value: "any", label: "Choose when starting" }, ...PROVIDERS.map(p => ({ value: p, label: PROVIDER_NAMES[p] })), { value: "external", label: "Chat application" }]} /></Labelled>
    <Labelled label={external ? "Which one" : "Surface"}><Select label="Preferred surface" className="w-full" value={stage.surface || "any"} onChange={value => onChange({ surface: value === "any" ? "" : value as Stage["surface"] })} options={surfaces} /></Labelled>
    <Labelled label="Instructions come from"><Select label="Default instruction source" className="w-full" value={stage.origin} onChange={origin => onChange({ origin: origin as Stage["origin"] })} options={ORIGINS} /></Labelled>
    <Labelled label="Context"><Select label="Default context" className="w-full" value={stage.mode} onChange={mode => onChange({ mode: mode as Stage["mode"] })} options={MODES} /></Labelled>
    <Labelled label="Export format"><Select label="Export format" className="w-full" value={stage.format} onChange={format => onChange({ format: format as Stage["format"] })}
      options={[{ value: "prompt", label: "With prompt" }, { value: "markdown", label: "Markdown only" }]} /></Labelled>
    <fieldset className="col-span-3"><legend className="mb-1 text-xs text-muted-foreground">Session context</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">{SECTIONS.map(s => <Ticked key={s.value} label={s.label} on={stage.sections.includes(s.value)}
        onChange={on => onChange({ sections: SECTIONS.map(x => x.value).filter(v => v === s.value ? on : stage.sections.includes(v)) })} />)}</div></fieldset>
    <fieldset className="col-span-3"><legend className="mb-1 text-xs text-muted-foreground">Alternatives, shown as a reminder and never chosen for you</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">{PROVIDERS.filter(p => p !== stage.provider).map(p => <Ticked key={p} label={PROVIDER_NAMES[p]} on={stage.alternatives.includes(p)}
        onChange={on => onChange({ alternatives: on ? [...stage.alternatives, p] : stage.alternatives.filter(a => a !== p) })} />)}</div></fieldset>
    <Labelled label="Default instructions" className="col-span-3"><Textarea rows={3} maxLength={50_000} value={stage.instructions} onChange={e => onChange({ instructions: e.target.value })} /></Labelled>
    <Labelled label="Expected input, a reminder for you" className="col-span-3"><Input maxLength={500} value={stage.inputs} onChange={e => onChange({ inputs: e.target.value })} /></Labelled>
    <Labelled label="Expected result, included in the handover" className="col-span-3"><Input maxLength={500} value={stage.outputs} onChange={e => onChange({ outputs: e.target.value })} /></Labelled>
  </div>;
}

function Ticked({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return <label className="flex items-center gap-1.5 text-sm"><Checkbox checked={on} onCheckedChange={value => onChange(value === true)} />{label}</label>;
}

export function RolesDialog({ roles, onSave, onClose }: { roles: Role[]; onSave: (roles: Role[]) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(roles);
  const [error, setError] = useState("");
  const change = (index: number, values: Partial<Role>) => setDraft(draft.map((r, i) => i === index ? { ...r, ...values } : r));
  return <Dialog wide open onClose={onClose} title="Custom roles" description="A role tells the receiver what you want from it. It does not limit which application you can choose, and it grants no abilities."
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={draft.some(r => !r.name.trim())} onClick={() => onSave(draft).catch(e => setError(errorText(e)))}>Save roles</Button></>}>
    {error && <Notice level="error">{error}</Notice>}
    <p className="text-xs text-muted-foreground">Already available: {allRoles([]).map(r => r.name.toLowerCase()).join(", ")}.</p>
    {draft.map((role, index) => <div key={index} className="grid grid-cols-[1fr_2fr_28px] items-center gap-2">
      <Input aria-label="Role name" placeholder="Name" maxLength={60} value={role.name} onChange={e => change(index, { name: e.target.value })} />
      <Input aria-label="Role description" placeholder="What it should do" maxLength={300} value={role.description} onChange={e => change(index, { description: e.target.value })} />
      <Button variant="ghost" size="icon" aria-label={`Remove role ${role.name}`} onClick={() => setDraft(draft.filter((_, i) => i !== index))}><Icon name="close" className="text-[16px]" /></Button>
    </div>)}
    <div><Button variant="outline" size="sm" onClick={() => setDraft([...draft, { name: "", description: "" }])}><Icon name="add" className="text-[16px]" />Add role</Button></div>
  </Dialog>;
}
