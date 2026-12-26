import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Empty, Notice, Spinner } from "../components/common";
import { Icon, ProviderIcon, SourceIcon } from "../components/icons";
import { SessionPicker } from "../components/session-picker";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Dialog } from "../components/ui/dialog";
import { Input, Textarea } from "../components/ui/input";
import { Select } from "../components/ui/select";
import { ToggleGroup } from "../components/ui/toggle-group";
import {
  ago, cn, errorText, needsInstructions, plural, projectKey, PROVIDER_NAMES, PROVIDERS, PURPOSES, SECTIONS, surfaceLabel, tokens,
  type Capability, type Check, type Doc, type Handover, type Project, type Provider, type Purpose, type Role, type Session, type Setup, type Stage, type Surface,
} from "../lib";
import { allRoles, BLANK, destinationName, externalName, MODES, ORIGINS, type Start } from "../workflows";

const fileSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024).toLocaleString("en")} KB`;

function Step({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className="space-y-2 border-b px-4 py-3.5">
    <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-medium">{title}</h2>{aside && <span className="text-xs text-muted-foreground">{aside}</span>}</div>
    {children}
  </section>;
}

function Tick({ checked, onChange, disabled, children, help }: { checked: boolean; onChange: (value: boolean) => void; disabled?: boolean; children: ReactNode; help?: string }) {
  return <label className={cn("flex items-start gap-2 text-sm", disabled && "opacity-60")}>
    <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={value => onChange(value === true)} />
    <span>{children}{help && <span className="block text-xs text-muted-foreground">{help}</span>}</span>
  </label>;
}

const CONTINUE: Stage = { ...BLANK, name: "", purpose: "continue", mode: "session", sections: SECTIONS.map(s => s.value) };
const EXPORT_CHARS = 24_000; // recovered history in an export stays short; documents come on top

export function HandoverFlow({ start, existing, session: givenSession, sessions = [], projects = [], roles = [], capabilities, maxChars, onUnsaved, onHistory, onDone, onSaveStage }: {
  start?: Start; existing?: Handover; session?: Session; sessions?: Session[]; projects?: Project[]; roles?: Role[]; capabilities: Capability[]; maxChars: number;
  onUnsaved: (value: boolean) => void; onHistory: () => void; onDone: () => void; onSaveStage?: (stage: Stage) => void;
}) {
  const preset = start?.stage ?? CONTINUE;
  const [session, setSession] = useState(givenSession ?? start?.session);
  const [mode, setMode] = useState(preset.mode);
  const [documents, setDocuments] = useState<Doc[]>(start?.documents ?? []);
  const [role, setRole] = useState(preset.role);
  const [origin, setOrigin] = useState(preset.origin);
  const [outputs, setOutputs] = useState(preset.outputs);
  const [picking, setPicking] = useState(false);
  const usesSession = mode !== "documents";
  const source = existing ? existing.source_provider : usesSession && session ? session.provider : "external";
  const can = useCallback((provider: Provider, kind: Surface) => capabilities.find(c => c.provider === provider && c.surface === kind), [capabilities]);
  const ready = useCallback((provider: Provider) => !!can(provider, "cli")?.destination_available || !!can(provider, "desktop")?.destination_available, [can]);
  const targets = PROVIDERS.filter(p => p !== source);

  // A preferred application is kept even if it is missing or cannot be used: the user decides on a replacement.
  const [target, setTarget] = useState<Provider>(() => preset.provider && preset.provider !== "external" ? preset.provider : targets.find(ready) ?? targets[0]);
  const [surface, setSurface] = useState<Surface>(preset.provider !== "external" && preset.surface === "desktop" ? "desktop" : "cli");
  const [exporting, setExporting] = useState(existing ? existing.kind === "export" : preset.provider === "external");
  const [chat, setChat] = useState<"web" | "desktop" | "other">(preset.provider === "external" && (preset.surface === "desktop" || preset.surface === "other") ? preset.surface : "web");
  const [purpose, setPurpose] = useState<Purpose>(preset.purpose);
  const [instructions, setInstructions] = useState(preset.instructions);
  const [loadedFrom, setLoadedFrom] = useState("");
  const [sections, setSections] = useState(() => preset.sections);
  const [workspace, setWorkspace] = useState<string | null>(start?.workspace ?? (session?.remapped ? session.handover_workspace : null));

  const [handover, setHandover] = useState<Handover | null>(existing ?? null);
  const [preparedWith, setPreparedWith] = useState("");
  const [saved, setSaved] = useState("");
  const [content, setContent] = useState("");
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [approved, setApproved] = useState(false);
  const [forceBusy, setForceBusy] = useState(false);
  const [askSensitive, setAskSensitive] = useState(false);
  const [askReplace, setAskReplace] = useState(false);
  const [working, setWorking] = useState<"" | "prepare" | "read" | "save" | "approve" | "launch">(existing ? "read" : "");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ check: Check; output: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState("");
  const checkNumber = useRef(0);

  const documentChars = documents.reduce((sum, d) => sum + d.characters, 0);
  const from = usesSession ? session : undefined;
  const known = allRoles(roles).find(r => r.name === role);
  const setup: Setup | null = existing ? null : {
    ...(from && { sessionId: from.session_id, provider: from.provider }), purpose, instructions, sections: from ? sections : sections.filter(s => s === "workspace"),
    workspace: workspace ?? (from ? null : session?.handover_workspace ?? null), maxChars: exporting ? Math.min(maxChars, EXPORT_CHARS + Math.ceil(documentChars * 1.1)) : maxChars,
    documents: mode === "session" ? [] : documents.map(d => d.path), instructionSource: origin, exporting, role, roleDescription: known?.description ?? "", expectedOutput: outputs,
    workflow: start?.workflow ?? "", stage: preset.name,
  };
  const fingerprint = JSON.stringify(setup);
  const stale = !existing && !!handover && preparedWith !== fingerprint;
  const edited = !!handover && content !== saved;
  const changedSince = existing && session?.updated_at && existing.source_updated_at && Date.parse(session.updated_at) !== Date.parse(existing.source_updated_at);
  const id = handover?.handover_id;
  const capability = can(target, surface);

  useEffect(() => { onUnsaved(edited); }, [edited, onUnsaved]);
  useEffect(() => () => { if (id) void window.bridge.revoke({ handoverId: id }).catch(() => undefined); }, [id]);

  /** Any change to what is sent, or where, ends the approval, here and in the main process. */
  const unapprove = useCallback(() => {
    setApproved(false); setForceBusy(false); setExported("");
    if (id) void window.bridge.revoke({ handoverId: id }).catch(() => undefined);
  }, [id]);
  useEffect(() => { unapprove(); }, [fingerprint, target, surface, exporting, unapprove]);

  const open = useCallback(async (item: Handover) => {
    const text = await window.bridge.read({ handoverId: item.handover_id });
    setHandover(item); setSaved(text); setContent(text);
  }, []);
  useEffect(() => {
    if (existing) open(existing).catch(e => { setHandover(null); setError(errorText(e)); }).finally(() => setWorking(""));
  }, [existing, open]);

  const runCheck = useCallback(async () => {
    if (!id || exporting) { checkNumber.current++; setCheck(null); setChecking(false); return; }
    const number = ++checkNumber.current;
    setCheck(null); setChecking(true);
    try {
      const answer = await window.bridge.check({ handoverId: id, target, surface });
      if (number === checkNumber.current) setCheck(answer);
    } catch (e) { if (number === checkNumber.current) setError(errorText(e)); }
    finally { if (number === checkNumber.current) setChecking(false); }
  }, [id, target, surface, exporting]);
  useEffect(() => { void runCheck(); }, [runCheck]);

  async function run(kind: Exclude<typeof working, "">, action: () => Promise<void>) {
    setWorking(kind); setError("");
    try { await action(); } catch (e) { setError(errorText(e)); setApproved(false); } finally { setWorking(""); }
  }
  const prepare = () => run("prepare", async () => {
    setAskReplace(false);
    await open(await window.bridge.prepare(setup!));
    setPreparedWith(fingerprint); onHistory();
  });
  const save = () => run("save", async () => { await window.bridge.save({ handoverId: id!, content }); setSaved(content); });
  const approve = (acceptSensitive: boolean) => run("approve", async () => {
    setAskSensitive(false);
    const answer = await window.bridge.approve({ handoverId: id!, content, ...(exporting ? { target: "export" as const } : { target, surface }), acceptSensitive });
    setSaved(content); setApproved(answer.approved);
    if (!answer.approved) setAskSensitive(answer.sensitive);
  });
  const launch = () => run("launch", async () => {
    setApproved(false); // each approval is good for one launch
    const output = await window.bridge.launch({ handoverId: id!, target, surface, forceBusy });
    setCopied(false); setResult({ check: check!, output }); onHistory();
  });
  const take = (action: "copy" | "prompt" | "save") => run("save", async () => {
    const where = await window.bridge.export({ handoverId: id!, action });
    if (where) setExported(action === "save" ? `Saved as ${where}.` : "Copied. Paste it yourself: nothing was sent.");
  });
  const openChat = () => run("read", async () => { await window.bridge.openChat({ where: chat as "web" | "desktop" }); });
  const chooseFile = () => run("read", async () => {
    const file = await window.bridge.chooseInstructions();
    if (file) { setInstructions(file.content); setLoadedFrom(file.name); }
  });
  const paste = () => run("read", async () => { setInstructions(await window.bridge.readClipboard()); setLoadedFrom("Pasted from the clipboard"); });
  const addDocuments = () => run("read", async () => {
    const found = await window.bridge.chooseDocuments({ folder: folder ?? null });
    if (!found.length) return;
    setDocuments(old => [...old, ...found.filter(f => !old.some(o => o.path === f.path))]);
    if (mode === "session") setMode("hybrid");
  });
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !start?.ask) return;
    asked.current = true;
    void { instructions: chooseFile, documents: addDocuments, clipboard: paste }[start.ask]();
  });
  const chooseFolder = () => run("read", async () => { const folder = await window.bridge.chooseWorkspace(); if (folder) setWorkspace(folder); });

  const folder = existing?.workspace ?? workspace ?? session?.workspace;
  const recorded = existing ? existing.source_workspace : from?.workspace;
  const elsewhere = !!recorded && !!folder && projectKey(recorded) !== projectKey(folder);
  const folderMissing = !existing && (workspace ? workspace === session?.handover_workspace && session.handover_exists === false : from ? from.workspace_exists === false : session?.handover_exists === false);
  const same = !existing && !exporting && target === source;
  const missing = usesSession && !session ? "Choose a session, or use only documents." : !folder ? "Choose the project folder first."
    : same ? `Choose another destination: this session is already in ${PROVIDER_NAMES[target]}.`
    : mode !== "session" && !documents.length && (mode === "hybrid" || !instructions.trim()) ? "Add a document, or write instructions and use the other modes." : folderMissing ? "Choose the workspace folder first." : needsInstructions(purpose) && !instructions.trim() ? "This purpose needs instructions."
    : from && !sections.length ? "Select at least one context section." : "";
  const busy = !!working;
  const warnings = useMemo(() => [
    ...(handover?.warnings ?? []),
    ...(handover?.documents ?? []).filter(d => d.shortened).map(d => `${d.name} did not fit and was shortened. Use a larger handover size in Settings, or remove other parts.`),
    ...(changedSince ? ["The session has changed since this handover was made. Prepare a new one from Sessions to include the latest work."] : []),
  ], [handover, changedSince]);
  const masked = Object.values(handover?.redactions ?? {}).reduce((a, b) => a + b, 0);
  const canApprove = (exporting || (!!check && !check.problem)) && !stale && !busy && !!content.trim();
  const destination = exporting ? externalName(chat) : `${PROVIDER_NAMES[target]} ${surfaceLabel(surface)}`;
  const current: Stage = { ...preset, name: preset.name || role || "Handover", role, provider: exporting ? "external" : target, surface: exporting ? chat : surface, purpose, mode, origin, sections, instructions, outputs };
  const chatDesktop = !!can("codex", "desktop")?.installed; // ChatGPT and Codex are one Windows application
  const usable = projects.filter(p => p.key && p.state === "visible" && p.exists !== false);

  return <div className="flex h-full">
    <div className="flex w-[348px] shrink-0 flex-col border-r xl:w-[390px]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {(existing ? existing.workflow : start?.workflow) && <p className="border-b px-4 py-2 text-xs text-muted-foreground"><Icon name="account_tree" className="mr-1.5 align-[-3px] text-[15px]" />{existing ? `${existing.workflow}: ${existing.stage}` : `${start!.workflow}: ${preset.name}`}</p>}
        <Step title="From" aside={from ? `Last active ${ago(from.updated_at).toLowerCase()}` : undefined}>
          {!existing && <>
            <ToggleGroup label="Context mode" value={mode} onChange={value => setMode(value as Stage["mode"])} disabled={busy} options={MODES.map(m => ({ value: m.value, label: m.label }))} />
            <p className="text-xs text-muted-foreground">{MODES.find(m => m.value === mode)!.help}</p>
          </>}
          {existing || from ? <div className="flex items-start gap-2 text-sm"><SourceIcon source={source} className="mt-0.5" /><span className="min-w-0 flex-1 break-words">{session?.title ?? existing?.title ?? "Source session no longer found"}</span>
              {!existing && sessions.length > 0 && <button type="button" className="rounded text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setPicking(true)}>Change</button>}</div>
            : usesSession ? <Button variant="outline" size="sm" disabled={busy} onClick={() => setPicking(true)}><Icon name="forum" className="text-[16px]" />Choose session</Button>
            : usable.length > 0 && <Select label="Project folder" className="w-full" value={usable.find(p => projectKey(p.workspace) === projectKey(folder ?? null))?.key ?? ""} onChange={key => setWorkspace(usable.find(p => p.key === key)!.workspace)}
                placeholder="Choose a project" options={usable.map(p => ({ value: p.key, label: p.name }))} />}
          {elsewhere ? <dl className="space-y-1.5 text-xs text-muted-foreground">
              <div><dt>Handover workspace</dt><dd className="break-all font-mono text-foreground">{folder}</dd></div>
              <div><dt>Original workspace</dt><dd className="break-all font-mono">{recorded}</dd></div>
            </dl> : folder ? <p className="break-all font-mono text-xs text-muted-foreground">{folder}</p> : null}
          {folderMissing && <Notice level="warning">{folder ? "This folder no longer exists. Choose where the project is now." : "This session has no recorded folder. Choose the project folder."}</Notice>}
          {!existing && (from || !usesSession) && <Button variant="outline" size="sm" disabled={busy} onClick={chooseFolder}><Icon name="folder_open" className="text-[16px]" />{folderMissing || !folder ? "Choose folder" : "Use another folder"}</Button>}
        </Step>

        <Step title="To">
          {!existing && <ToggleGroup label="Kind of destination" value={exporting ? "chat" : "agent"} onChange={value => setExporting(value === "chat")} disabled={busy}
            options={[{ value: "agent", label: "Coding agent" }, { value: "chat", label: "Chat application" }]} />}
          {exporting ? <>
            <Select label="Chat application" className="w-full" value={chat} onChange={value => setChat(value as typeof chat)} options={(["web", "desktop", "other"] as const).map(value => ({ value, label: externalName(value) }))} />
            <p className="text-xs text-muted-foreground">Manual: you paste or upload the context and bring the answer back. A chat application cannot read or change this workspace, whatever its role.</p>
          </> : <>
            <ToggleGroup label="Destination" value={target} onChange={value => setTarget(value as Provider)} disabled={busy} className={targets.length > 3 ? "grid-flow-row grid-cols-2" : "auto-cols-auto"}
              options={targets.map(p => ({ value: p, disabled: !ready(p), title: ready(p) ? undefined : `${PROVIDER_NAMES[p]} was not found on this computer`,
                label: <><ProviderIcon provider={p} className="h-3.5 w-3.5" /><span className="truncate">{PROVIDER_NAMES[p]}</span></> }))} />
            <ToggleGroup label="Surface" value={surface} onChange={value => setSurface(value as Surface)} disabled={busy}
              options={(["cli", "desktop"] as const).map(kind => ({ value: kind, label: surfaceLabel(kind) }))} />
            {same ? <Notice level="warning">This session is already in {PROVIDER_NAMES[target]}. Resume it there, choose another destination, or hand over only documents.</Notice>
              : !capability?.destination_available ? <Notice level="warning">{destination} was not found on this computer.</Notice>
              : <p className="text-xs text-muted-foreground">{surface === "cli" ? "Automatic: opens a new terminal window that starts with the handover."
                : "Assisted: opens the application and copies a prompt. Nothing is delivered until you send it there."}</p>}
          </>}
          {preset.alternatives.length > 0 && <p className="text-xs text-muted-foreground">Your alternatives: {preset.alternatives.map(p => destinationName({ provider: p as Provider, surface: "" })).join(", ")}</p>}
        </Step>

        {existing ? <Step title="Purpose">
            <p className="text-sm">{PURPOSES.find(p => p.value === existing.purpose)?.label ?? "Continue"}</p>
            {existing.launches.length > 0 && <ul className="space-y-0.5 text-xs text-muted-foreground">{existing.launches.map((l, i) => <li key={i}>Opened in {PROVIDER_NAMES[l.target]} {surfaceLabel(l.surface ?? "cli")}, {ago(l.started_at).toLowerCase()}</li>)}</ul>}
          </Step>
          : <>
            <Step title="Purpose">
              <ToggleGroup label="Purpose" value={purpose} onChange={value => setPurpose(value as Purpose)} disabled={busy} options={PURPOSES.map(p => ({ value: p.value, label: p.label }))} className="auto-cols-auto" />
              <p className="text-xs text-muted-foreground">{PURPOSES.find(p => p.value === purpose)!.help}</p>
            </Step>
            <Step title="Role" aside="Optional">
              <Select label="Role" className="w-full" value={role || "none"} onChange={value => setRole(value === "none" ? "" : value)}
                options={[{ value: "none", label: "No role" }, ...allRoles(role && !known ? [...roles, { name: role, description: "" }] : roles).map(r => ({ value: r.name, label: r.name }))]} />
              {known?.description && <p className="text-xs text-muted-foreground">{known.description}</p>}
              <Input aria-label="Expected result" placeholder="Expected result, for example an audit report" maxLength={500} disabled={busy} value={outputs} onChange={e => setOutputs(e.target.value)} />
            </Step>
            <Step title="Instructions" aside={instructions ? `About ${tokens(instructions.length)} tokens` : needsInstructions(purpose) ? "Required" : "Optional"}>
              <Textarea aria-label="Instructions" rows={6} disabled={busy} value={instructions} onChange={e => { setInstructions(e.target.value); setLoadedFrom(""); }} placeholder="Write or paste what the next agent should do" />
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={busy} onClick={paste}><Icon name="content_paste" className="text-[16px]" />Paste</Button>
                <Button variant="outline" size="sm" disabled={busy} onClick={chooseFile}><Icon name="upload_file" className="text-[16px]" />Load from file</Button>
                <Select label="Instructions come from" className="ml-auto h-7 w-36" value={origin} onChange={value => setOrigin(value as typeof origin)} options={ORIGINS} />
              </div>
              {loadedFrom && <p className="truncate text-xs text-muted-foreground">{loadedFrom}</p>}
            </Step>
            {mode !== "session" && <Step title="Documents" aside={documents.length ? `About ${tokens(documentChars)} tokens` : undefined}>
              {preset.inputs && <p className="text-xs text-muted-foreground">Expected here: {preset.inputs}</p>}
              {documents.length > 0 && <ul aria-label="Documents" className="divide-y rounded-md border text-sm">{documents.map(d => <li key={d.path} className="flex items-center gap-2 py-0.5 pl-2.5 pr-1">
                <span className="min-w-0 flex-1 truncate" title={d.path}>{d.name}</span>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{fileSize(d.size)} · {tokens(d.characters)} tokens</span>
                <Button variant="ghost" size="icon" disabled={busy} aria-label={`Remove ${d.name}`} onClick={() => setDocuments(documents.filter(o => o !== d))}><Icon name="close" className="text-[15px]" /></Button></li>)}</ul>}
              <Button variant="outline" size="sm" disabled={busy} onClick={addDocuments}><Icon name="note_add" className="text-[16px]" />Add documents</Button>
            </Step>}
            <Step title={from ? "Session context" : "Context"} aside={from && `${sections.length} of ${SECTIONS.length}`}>
              <div className="space-y-2">{SECTIONS.filter(item => from || item.value === "workspace").map(item => <Tick key={item.value} help={item.help} disabled={busy} checked={sections.includes(item.value)}
                onChange={on => setSections(SECTIONS.map(s => s.value).filter(v => v === item.value ? on : sections.includes(v)))}>{item.label}</Tick>)}</div>
              {onSaveStage && <Button variant="ghost" size="sm" className="-ml-2" disabled={busy} onClick={() => onSaveStage(current)}><Icon name="bookmark_add" className="text-[16px]" />Save settings as a workflow</Button>}
            </Step>
          </>}
      </div>
      {!existing && <div className="shrink-0 space-y-1.5 border-t p-3">
        {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
        <Button className="w-full" variant={handover && !stale ? "outline" : "default"} disabled={busy || !!missing} onClick={() => edited ? setAskReplace(true) : prepare()}>
          {working === "prepare" ? <Spinner text="Preparing" /> : handover ? "Prepare again" : "Prepare preview"}</Button>
      </div>}
    </div>

    <section aria-label="Preview" className="flex min-w-0 flex-1 flex-col">
      {error && <Notice level="error" className="m-3 mb-0 max-h-40 overflow-y-auto">{error}</Notice>}
      {!handover ? <Empty icon="preview" title="Nothing prepared yet" text="Prepare a preview to see exactly what the receiver will read. This starts nothing and sends nothing." />
        : working === "read" && !content ? <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground"><Spinner text="Opening handover" /></div>
        : <>
          <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">About {tokens(content.length)} tokens</span>
            <span title="Filtering is best-effort. Check for anything sensitive yourself.">{plural(masked, "value")} masked</span>
            {check?.workspace.exists && <span className="flex min-w-0 items-center gap-1" title={check.workspace.path}><Icon name="account_tree" className="text-[14px]" />
              <span className="truncate">{check.workspace.is_git ? `${check.workspace.branch}, ${plural(check.workspace.changed_files, "changed file")}` : "Not a Git repository"}</span></span>}
            <span className="flex-1" />
            {edited && <><Badge variant="warning">Edited</Badge><Button variant="outline" size="sm" className="h-6" disabled={busy} onClick={save}>{working === "save" ? <Spinner text="Saving" /> : "Save"}</Button></>}
          </div>
          <Textarea aria-label="Handover preview" spellCheck={false} disabled={busy} value={content} onChange={e => { setContent(e.target.value); unapprove(); }}
            className="min-h-0 flex-1 rounded-none border-0 bg-background px-4 py-3 font-mono text-xs leading-[1.6] focus-visible:ring-inset disabled:opacity-100" />
          <div className="max-h-[34%] shrink-0 space-y-2 overflow-y-auto border-t p-3 empty:hidden">
            {stale && <Notice level="warning">You changed the settings on the left. Prepare again so that the preview matches them.</Notice>}
            {warnings.map(text => <Notice key={text} level="warning">{text}</Notice>)}
            {handover.sizes && <p className="text-xs text-muted-foreground">As prepared, in tokens: instructions {tokens(handover.sizes.instructions)}, documents {tokens(handover.sizes.documents)}, history and workspace {tokens(handover.sizes.history)}, notes {tokens(handover.sizes.other)}.</p>}
            {handover.omissions?.filter(o => !o.startsWith("The document ")).map(o => <p key={o} className="text-xs text-muted-foreground">{o}</p>)}
            {exporting && handover.prompt && <p className="text-xs text-muted-foreground"><b className="font-medium text-foreground">Prompt placed before it with "Copy with prompt":</b> <span className="select-text">{handover.prompt}</span></p>}
            {checking && <p className="text-sm text-muted-foreground"><Spinner text={`Checking the workspace and ${destination}`} /></p>}
            {check?.problem && <Notice level="error">{check.problem}</Notice>}
            {check?.notices.filter(n => n.level !== "note").map(n => <Notice key={n.text} level={n.level}>{n.text}</Notice>)}
            {check && !check.problem && <>
              <ul className="space-y-1 text-xs text-muted-foreground">
                <li><b className="font-medium text-foreground">Sent to:</b> {check.recipient}, through {check.destination}.</li>
                {check.limitation && <li><b className="font-medium text-foreground">Assisted:</b> {check.limitation}</li>}
                <li><b className="font-medium text-foreground">Permissions:</b> {check.permissions}</li>
                <li><b className="font-medium text-foreground">Not in this preview:</b> {check.added_context}</li>
                {check.notices.filter(n => n.level === "note").map(n => <li key={n.text}><b className="font-medium text-foreground">Other sessions:</b> {n.text} <button type="button" className="rounded underline underline-offset-2 hover:text-foreground" onClick={runCheck}>Check again</button></li>)}
              </ul>
            </>}
          </div>
          {exporting && <div className="shrink-0 space-y-2 border-t p-3">
            <Tick checked={approved} disabled={!canApprove} onChange={on => on ? approve(false) : unapprove()} help={`AI Bridge sends nothing. What you paste goes to the company behind ${chat === "other" ? "that application" : "ChatGPT, OpenAI"}.`}>
              {working === "approve" ? <Spinner text="Saving and checking" /> : <>I reviewed this text and approve taking it out of AI Bridge</>}</Tick>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span role="status" className="mr-auto min-w-0 break-all text-xs text-muted-foreground">{exported}</span>
              <Button variant="outline" disabled={!approved || busy} onClick={() => take("save")}><Icon name="save" className="text-[16px]" />Save file</Button>
              <Button variant={preset.format === "markdown" ? "default" : "outline"} disabled={!approved || busy} onClick={() => take("copy")}><Icon name="content_copy" className="text-[16px]" />Copy as Markdown</Button>
              <Button variant={preset.format === "markdown" ? "outline" : "default"} disabled={!approved || busy} onClick={() => take("prompt")}><Icon name="content_copy" className="text-[16px]" />Copy with prompt</Button>
              {chat !== "other" && <Button variant="outline" disabled={busy || (chat === "desktop" && !chatDesktop)} title={chat === "desktop" && !chatDesktop ? "ChatGPT Desktop was not found on this computer" : "Opens it and nothing more"} onClick={openChat}>Open {destination}<Icon name="open_in_new" className="text-[16px]" /></Button>}
            </div>
          </div>}
          {check && !check.problem && !exporting && <div className="shrink-0 space-y-2 border-t p-3">
              {check.busy && <Tick checked={forceBusy} disabled={busy} onChange={setForceBusy}>Open anyway, although another session may be working in this folder</Tick>}
              <div className="flex items-end justify-between gap-3 pt-1">
                <Tick checked={approved} disabled={!canApprove} onChange={on => on ? approve(false) : unapprove()} help="Editing the text or changing the destination cancels this.">
                  {working === "approve" ? <Spinner text="Saving and checking" /> : <>I reviewed this text and approve it for {destination}</>}</Tick>
                <Button disabled={!approved || busy || (check.busy && !forceBusy)} onClick={launch}>{working === "launch" ? <Spinner text="Opening" />
                  : <>{surface === "cli" ? "Start" : "Open"} {destination}<Icon name={surface === "cli" ? "terminal" : "open_in_new"} className="text-[16px]" /></>}</Button>
              </div>
          </div>}
        </>}
    </section>

    <SessionPicker open={picking} sessions={sessions} onClose={() => setPicking(false)} onPick={next => {
      setPicking(false); setSession(next); setWorkspace(next.remapped ? next.handover_workspace : null);
    }} />
    <Dialog open={askReplace} onClose={() => setAskReplace(false)} title="Replace your edits?" description="Preparing again creates a new handover. The edits you made to this one and did not save are lost."
      footer={<><Button variant="outline" onClick={() => setAskReplace(false)}>Keep editing</Button><Button onClick={prepare}>Prepare again</Button></>} />
    <Dialog open={askSensitive} onClose={() => setAskSensitive(false)} title="This may contain a credential" description={`Part of the text looks like a password, key or token that is not masked. Cancel to remove it, or approve it if it is safe to send to ${exporting ? destination : check?.recipient ?? "the destination"}.`}
      footer={<><Button variant="outline" onClick={() => setAskSensitive(false)}>Cancel</Button><Button onClick={() => approve(true)}>Approve anyway</Button></>} />
    <Dialog open={!!result} onClose={() => setResult(null)} title={surface === "cli" ? `${destination} started` : `Finish in ${destination}`}
      description={surface === "cli" ? "It opened in a new window. If it asks whether you trust the folder or may read the handover, answer there. Check that its first reply describes the work: AI Bridge cannot see whether it read the handover."
        : "Windows was asked to open the application. The handover has not been delivered yet."}
      footer={<><Button variant="outline" onClick={() => setResult(null)}>Close</Button><Button onClick={onDone}>View handovers</Button></>}>
      {result && surface === "desktop" && <div className="space-y-3 text-sm">
        <p className="break-all font-mono text-xs text-muted-foreground">Workspace: {result.check.workspace.path}</p>
        <p>{result.check.steps}</p>
        <div className="rounded-md border">
          <div className="flex items-center justify-between border-b px-2.5 py-1"><span className="text-xs text-muted-foreground">{/clipboard was not available/i.test(result.output) ? "Copy this prompt" : "Prompt, already on your clipboard"}</span>
            <Button variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText(result.check.prompt).then(() => setCopied(true), () => setCopied(false))}><Icon name={copied ? "check" : "content_copy"} className="text-[15px]" />{copied ? "Copied" : "Copy"}</Button></div>
          <p className="select-text break-words p-2.5 font-mono text-xs">{result.check.prompt}</p>
        </div>
      </div>}
    </Dialog>
  </div>;
}
