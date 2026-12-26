import { useMemo, useState } from "react";
import { ago, matchSessions, NO_FILTERS, projectName, type Session } from "../lib";
import { ProviderIcon } from "./icons";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Input } from "./ui/input";

export function SessionPicker({ open, sessions, onPick, onClose }: { open: boolean; sessions: Session[]; onPick: (session: Session) => void; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const found = useMemo(() => matchSessions(sessions.filter(s => s.state === "visible"), { ...NO_FILTERS, search }), [sessions, search]);
  return <Dialog open={open} onClose={onClose} title="Choose a session" description="Any session can be used, finished or not. Hidden and archived ones are not listed."
    footer={<Button variant="outline" onClick={onClose}>Cancel</Button>}>
    <Input type="search" aria-label="Search for a session" placeholder="Search title, folder or ID" value={search} onChange={e => setSearch(e.target.value)} />
    <ul aria-label="Sessions to choose from" className="h-72 overflow-y-auto rounded-md border p-1">
      {found.slice(0, 50).map(session => <li key={session.key}><button type="button" onClick={() => onPick(session)}
        className="grid h-8 w-full grid-cols-[16px_minmax(0,1fr)_minmax(0,120px)_76px] items-center gap-2.5 rounded px-2 text-left text-sm hover:bg-accent">
        <ProviderIcon provider={session.provider} label /><span className="truncate">{session.title}</span>
        <span className="truncate text-xs text-muted-foreground">{projectName(session.workspace)}</span><span className="text-right text-xs text-muted-foreground">{ago(session.updated_at)}</span>
      </button></li>)}
      {found.length > 50 && <li className="px-2 py-1.5 text-xs text-muted-foreground">{found.length - 50} more. Search to narrow the list.</li>}
      {!found.length && <li className="px-2 py-1.5 text-sm text-muted-foreground">No matching sessions</li>}
    </ul>
  </Dialog>;
}
