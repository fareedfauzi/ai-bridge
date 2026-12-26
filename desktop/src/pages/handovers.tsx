import { Empty } from "../components/common";
import { Icon, ProviderIcon, SourceIcon } from "../components/icons";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { MenuArea, MenuButton, type MenuItem } from "../components/ui/menu";
import { ago, fullDate, plural, projectName, PROVIDER_NAMES, PURPOSES, surfaceLabel, type Handover, type Session } from "../lib";

export interface HandoverActions {
  open: (item: Handover) => void; reuse: (item: Handover) => void; correct: (item: Handover) => void; exportContext: (item: Handover) => void; save: (item: Handover) => void;
}

export function HandoverRows({ items, sessions, actions }: { items: Handover[]; sessions: Session[]; actions: HandoverActions }) {
  const sources = new Map(sessions.map(s => [s.key, s]));
  return <ul aria-label="Handovers">{items.map(item => {
    const source = sources.get(`${item.source_provider}:${item.source_session}`);
    const last = item.launches[item.launches.length - 1];
    const title = source?.title ?? item.title ?? "Source session no longer found";
    const menu: MenuItem[] = [
      { label: "Review", icon: "preview", onSelect: () => actions.open(item) }, "separator",
      { label: "Reuse as next task", icon: "redo", onSelect: () => actions.reuse(item) },
      { label: "Create corrective handover", icon: "build", onSelect: () => actions.correct(item) },
      { label: "Export context", icon: "ios_share", onSelect: () => actions.exportContext(item) }, "separator",
      { label: "Save settings as a workflow", icon: "bookmark_add", onSelect: () => actions.save(item) },
    ];
    return <li key={item.handover_id}><MenuArea items={menu}><div className="flex items-center rounded-md pr-1 hover:bg-accent/60">
      <button type="button" onClick={() => actions.open(item)} title={fullDate(item.created_at)}
        className="grid min-w-0 flex-1 grid-cols-[16px_minmax(0,1fr)_minmax(0,210px)_84px] items-center gap-3 rounded-md px-2 py-1.5 text-left">
        <SourceIcon source={item.source_provider} label />
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-sm"><span className="truncate">{title}</span>{source && source.state !== "visible" && <Badge>Session {source.state}</Badge>}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[item.workflow && `${item.workflow}: ${item.stage}`, item.role, PURPOSES.find(p => p.value === item.purpose)?.label ?? "Continue", projectName(item.workspace),
              item.documents?.length && plural(item.documents.length, "document"), item.estimated_tokens && `about ${item.estimated_tokens.toLocaleString("en")} tokens`].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {last ? <><Icon name="arrow_forward" className="text-[14px]" /><ProviderIcon provider={last.target} className="h-3.5 w-3.5" />
            <span className="truncate">Opened in {PROVIDER_NAMES[last.target]} {surfaceLabel(last.surface ?? "cli")}{item.launches.length > 1 ? ` (+${item.launches.length - 1})` : ""}</span></> : item.kind === "export" ? "Export" : "Not sent"}
        </span>
        <span className="text-right text-xs text-muted-foreground">{ago(item.created_at)}</span>
      </button>
      <MenuButton label={`Actions for handover ${title}`} items={menu} />
    </div></MenuArea></li>;
  })}</ul>;
}

export function Handovers({ handovers: items, sessions, actions, onSessions }: { handovers: Handover[]; sessions: Session[]; actions: HandoverActions; onSessions: () => void }) {
  if (!items.length) return <Empty icon="swap_horiz" title="No handovers yet" text="Prepared handovers are kept here so that you can review or send them later."
    action={<Button variant="outline" onClick={onSessions}>Choose a session</Button>} />;
  return <div className="flex h-full flex-col">
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2"><HandoverRows items={items} sessions={sessions} actions={actions} /></div>
    <p role="status" className="shrink-0 border-t px-4 py-1.5 text-xs text-muted-foreground">
      {plural(items.length, "handover")}{items.length === 200 ? ", newest 200 only" : ""}. "Opened" means the application was started, not that it finished the work.
    </p>
  </div>;
}
