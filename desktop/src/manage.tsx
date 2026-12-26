import { useCallback, useEffect, useState } from "react";
import { Notice, Spinner } from "./components/common";
import { Icon } from "./components/icons";
import { Button } from "./components/ui/button";
import { Dialog } from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import type { MenuItem } from "./components/ui/menu";
import type { Start } from "./workflows";
import { cn, errorText, fullDate, plural, PROVIDER_NAMES, type Action, type DeletionReview, type Library, type OrganizeRequest, type Project, type Session } from "./lib";

type Item = { kind: "project"; item: Project } | { kind: "session"; item: Session };
interface Bulk { kind: "project" | "session"; action: Action; keys: string[]; sessions: number; onDone: () => void }

const DONE: Partial<Record<Action, string>> = { hide: "hidden", archive: "archived", restore: "shown again" };
const VERB: Partial<Record<Action, string>> = { hide: "Hide", archive: "Archive", restore: "Restore" };
const NATIVE = "This changes AI Bridge only. Nothing is deleted, and Claude Code, Codex, Antigravity and OpenCode still show and resume these sessions as before.";

export const LOCAL = "Only in AI Bridge. Nothing is deleted, and the original application still has it.";

/** Everything that organises projects and sessions, with its dialogs and the undo message. */
export function useManager(onLibrary: (library: Library) => void, onDeleted: () => Promise<void>, onStart: (kind: "review" | "export" | "task", start: Start) => void) {
  const [toast, setToast] = useState<{ text: string; undo?: boolean; error?: boolean } | null>(null);
  const [renaming, setRenaming] = useState<Item | null>(null);
  const [name, setName] = useState("");
  const [bulk, setBulk] = useState<Bulk | null>(null);

  const [deleting, setDeleting] = useState<{ session: Session; review?: DeletionReview; error?: string; busy?: boolean } | null>(null);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 12_000);
    return () => clearTimeout(timer);
  }, [toast]);

  const attempt = useCallback(async (action: () => Promise<void>) => {
    try { await action(); } catch (e) { setToast({ text: errorText(e), error: true }); }
  }, []);
  const send = (request: OrganizeRequest, text: string) => attempt(async () => { onLibrary(await window.bridge.organize(request)); setToast({ text, undo: true }); });
  const undo = () => attempt(async () => { onLibrary(await window.bridge.undoOrganize()); setToast({ text: "Undone" }); });

  const setState = (target: Item, action: Action) => send({ kind: target.kind, action, keys: [target.item.key] },
    `${target.kind === "project" ? `"${target.item.name}"` : "Session"} ${DONE[action]}${action === "restore" ? "" : " in AI Bridge only"}${target.kind === "session" && action === "restore" && target.item.project_state !== "visible" ? `. Its project stays ${target.item.project_state}` : ""}`);
  const startRename = (target: Item) => { setName(target.kind === "project" ? target.item.name : target.item.title); setRenaming(target); };
  const rename = () => {
    const { kind, item } = renaming!;
    const original = kind === "project" ? item.original_name : item.original_title;
    const same = name.trim() === original.trim();
    setRenaming(null);
    if (same && item.renamed) void send({ kind, action: "reset", keys: [item.key] }, "Original name restored");
    else if (!same) void send({ kind, action: "rename", keys: [item.key], value: name }, "Renamed in AI Bridge");
  };
  const remap = (project: Project) => attempt(async () => {
    const folder = await window.bridge.chooseWorkspace();
    if (folder) { onLibrary(await window.bridge.organize({ kind: "project", action: "remap", keys: [project.key], value: folder })); setToast({ text: `Handovers from "${project.name}" now use ${folder}`, undo: true }); }
  });

  const startDelete = async (session: Session) => {
    const only = (next: Partial<NonNullable<typeof deleting>>) => setDeleting(old => old?.session === session ? { ...old, ...next } : old);
    setTyped(""); setDeleting({ session });
    try { only({ review: await window.bridge.reviewDelete({ provider: session.provider, sessionId: session.session_id }) }); }
    catch (e) { only({ error: errorText(e) }); }
  };
  const confirmDelete = async () => {
    const { session } = deleting!;
    setDeleting({ ...deleting!, busy: true });
    try {
      const { still_listed } = await window.bridge.deleteSession({ provider: session.provider, sessionId: session.session_id, confirm: typed });
      setToast({ text: `Session deleted in ${PROVIDER_NAMES[session.provider]}${still_listed ? ". An older copy remains and is still listed" : ""}` });
    } catch (e) { setToast({ text: errorText(e), error: true }); }
    setDeleting(null);
    await onDeleted(); // also after an error, to show what is really there
  };

  const stateItems = (target: Item): MenuItem[] => {
    const state = target.item.state;
    return [
      ...(state !== "visible" ? [{ label: "Restore", icon: "visibility", onSelect: () => void setState(target, "restore") }] : []),
      ...(state !== "hidden" ? [{ label: "Hide", icon: "visibility_off", hint: LOCAL, onSelect: () => void setState(target, "hide") }] : []),
      ...(state !== "archived" ? [{ label: "Archive", icon: "archive", hint: LOCAL, onSelect: () => void setState(target, "archive") }] : []),
    ];
  };
  const reset = (target: Item, label: string): MenuItem[] => target.item.renamed
    ? [{ label, icon: "undo", onSelect: () => void send({ kind: target.kind, action: "reset", keys: [target.item.key] }, "Original name restored") }] : [];

  const sessionMenu = (item: Session, onHandover: () => void): MenuItem[] => [
    { label: "Continue with another application", icon: "arrow_forward", onSelect: onHandover },
    { label: "Send for independent review", icon: "fact_check", onSelect: () => onStart("review", { session: item }) },
    { label: "Export context", icon: "ios_share", onSelect: () => onStart("export", { session: item }) }, "separator",
    { label: "Rename", icon: "edit", onSelect: () => startRename({ kind: "session", item }) }, ...reset({ kind: "session", item }, "Use original title"),
    "separator", ...stateItems({ kind: "session", item }),
    "separator", { label: "Delete permanently…", icon: "delete_forever", danger: true, hint: "Deletes it in the original application too", onSelect: () => void startDelete(item) },
  ];
  const projectMenu = (item: Project, onOpen: () => void): MenuItem[] => [
    { label: "Show sessions", icon: "forum", onSelect: onOpen },
    ...(item.exists !== false ? [{ label: "Open folder", icon: "folder_open", onSelect: () => void attempt(() => window.bridge.openFolder({ key: item.key })) }] : []), "separator",
    { label: "Start new task", icon: "add", onSelect: () => onStart("task", { workspace: item.workspace }) },
    { label: "Import external instructions", icon: "upload_file", onSelect: () => onStart("task", { workspace: item.workspace, ask: "instructions" }) },
    { label: "Hand over documents", icon: "note_add", onSelect: () => onStart("task", { workspace: item.workspace, ask: "documents" }) },
    { label: "Export context", icon: "ios_share", onSelect: () => onStart("export", { workspace: item.workspace }) }, "separator",
    { label: "Rename", icon: "edit", onSelect: () => startRename({ kind: "project", item }) }, ...reset({ kind: "project", item }, "Use original name"),
    { label: "Remap workspace", icon: "drive_file_move", onSelect: () => void remap(item) },
    ...(item.remapped ? [{ label: "Use original workspace", icon: "undo", onSelect: () => void send({ kind: "project", action: "unmap", keys: [item.key] }, "Handovers use the original workspace again") }] : []),
    "separator", ...stateItems({ kind: "project", item }),
  ];

  const kind = renaming?.kind;
  const what = bulk && plural(bulk.keys.length, bulk.kind);
  const ui = <>
    <Dialog open={!!renaming} onClose={() => setRenaming(null)} title={kind === "project" ? "Rename project" : "Rename session"}
      description={kind === "project" ? "Only the name in AI Bridge changes. The folder on disk keeps its name." : `Only the title in AI Bridge changes. ${renaming?.kind === "session" ? PROVIDER_NAMES[renaming.item.provider] : ""} keeps the original title.`}
      footer={<><Button variant="outline" onClick={() => setRenaming(null)}>Cancel</Button><Button disabled={!name.trim()} onClick={rename}>Rename</Button></>}>
      <Input aria-label="Name" maxLength={200} value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && name.trim()) rename(); }} />
      {renaming && <p className="break-words text-xs text-muted-foreground">Original: {renaming.kind === "project" ? renaming.item.original_name : renaming.item.original_title}</p>}
    </Dialog>
    <Dialog open={!!bulk} onClose={() => setBulk(null)} title={bulk ? `${VERB[bulk.action]} ${what}?` : ""}
      description={!bulk ? "" : `${bulk.kind === "project" ? (bulk.action === "restore" ? "Their sessions are shown again, except those you hid or archived yourself. " : `Their ${plural(bulk.sessions, "session")} leave the normal view too. `) : ""}${bulk.action === "restore" ? "" : `You can find ${bulk.keys.length === 1 ? "it" : "them"} under ${bulk.action === "hide" ? "Hidden" : "Archived"} and restore ${bulk.keys.length === 1 ? "it" : "them"} at any time. `}${NATIVE}`}
      footer={<><Button variant="outline" onClick={() => setBulk(null)}>Cancel</Button><Button onClick={() => {
        const { kind, action, keys, onDone } = bulk!;
        setBulk(null); onDone();
        void send({ kind, action, keys }, `${plural(keys.length, kind)} ${DONE[action]}`);
      }}>{bulk && VERB[bulk.action]} {what}</Button></>} />
    <Dialog open={!!deleting} onClose={() => { if (!deleting?.busy) setDeleting(null); }} title={deleting?.review?.problem ? "This session cannot be deleted here" : "Delete this session permanently?"}
      description={!deleting ? "" : deleting.review?.problem ? deleting.review.problem : `This deletes it in ${PROVIDER_NAMES[deleting.session.provider]} itself, with its own delete command. You cannot open or resume it there any more, and this cannot be undone.`}
      footer={<>
        <Button variant="outline" disabled={deleting?.busy} onClick={() => setDeleting(null)}>{deleting?.review?.problem ? "Close" : "Cancel"}</Button>
        {deleting && deleting.session.state === "visible" && !deleting.busy && <Button variant="outline" onClick={() => { const item = deleting.session; setDeleting(null); void setState({ kind: "session", item }, "hide"); }}>Hide instead</Button>}
        {!deleting?.review?.problem && <Button variant="destructive" disabled={!deleting?.review || deleting.busy || typed !== "delete"} onClick={confirmDelete}>{deleting?.busy ? <Spinner text="Deleting" /> : "Delete permanently"}</Button>}
      </>}>
      {deleting && <>
        <div className="rounded-md border px-3 py-2 text-sm">
          <p className="break-words font-medium">{deleting.session.title}</p>
          {deleting.session.renamed && <p className="break-words text-xs text-muted-foreground">Original title: {deleting.session.original_title}</p>}
          <p className="break-all text-xs text-muted-foreground">{fullDate(deleting.session.updated_at)} · {deleting.session.workspace ?? "No workspace"}</p>
          <p className="break-all font-mono text-xs text-muted-foreground">{deleting.session.session_id}</p>
        </div>
        {deleting.error ? <Notice level="error">{deleting.error}</Notice> : !deleting.review ? <Spinner text="Checking whether it can be deleted" />
          : !deleting.review.problem && <>
            {deleting.review.notes.length > 0 && <ul className="list-disc space-y-1 pl-4 text-sm">{deleting.review.notes.map(note => <li key={note}>{note}</li>)}</ul>}
            <label className="space-y-1.5 text-sm"><span>Type <b>delete</b> to confirm</span>
              <Input aria-label="Type delete to confirm" autoComplete="off" value={typed} disabled={deleting.busy} onChange={e => setTyped(e.target.value)} /></label>
          </>}
      </>}
    </Dialog>
    {toast && <div role={toast.error ? "alert" : "status"} aria-label="Message" className={cn("fixed bottom-10 left-1/2 z-50 flex max-w-xl -translate-x-1/2 items-center gap-2 rounded-md border bg-popover py-1.5 pl-3 pr-1.5 text-sm shadow-lg", toast.error && "border-destructive/50")}>
      <span className="min-w-0 break-words">{toast.text}</span>
      {toast.undo && <Button variant="outline" size="sm" onClick={undo}>Undo</Button>}
      <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setToast(null)}><Icon name="close" className="text-[16px]" /></Button>
    </div>}
  </>;
  return { sessionMenu, projectMenu, confirm: setBulk, dismiss: () => setToast(null), ui };
}
export type Manager = ReturnType<typeof useManager>;
