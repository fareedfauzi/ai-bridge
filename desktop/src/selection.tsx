import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Icon } from "./components/icons";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";
import { Tooltip } from "./components/ui/tooltip";
import type { Action, State } from "./lib";
import { LOCAL } from "./manage";

/**
 * Selection over the current results only. `order` is every result of the current filter, in display order. A changed
 * filter starts an empty selection, and a record that leaves the results is never part of it.
 */
export function useSelection(order: string[], filter: string) {
  const [stored, setStored] = useState<{ filter: string; keys: ReadonlySet<string> }>({ filter, keys: new Set() });
  const anchor = useRef<string | null>(null);
  // Forget it for good, so that returning to an earlier filter does not bring an old selection back.
  useEffect(() => { anchor.current = null; setStored({ filter, keys: new Set() }); }, [filter]);
  const picked = stored.filter === filter ? stored.keys : new Set<string>();
  const selected = order.filter(key => picked.has(key));
  const store = (keys: Iterable<string>) => setStored({ filter, keys: new Set(keys) });

  function toggle(key: string, range = false) {
    const next = new Set(selected);
    const on = !next.has(key);
    const from = range && anchor.current && stored.filter === filter ? order.indexOf(anchor.current) : -1;
    const to = order.indexOf(key);
    const span = from < 0 ? [key] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
    // A range always selects, as in a file manager. Only a single click can unselect.
    for (const item of span) if (from >= 0 || on) next.add(item); else next.delete(item);
    anchor.current = key;
    store(next);
  }
  const clear = () => { anchor.current = null; store([]); };
  return { selected, has: (key: string) => picked.has(key), toggle, clear, all: () => store(order),
    state: selected.length === 0 ? false : selected.length === order.length ? true : "indeterminate" as const };
}
export type Selection = ReturnType<typeof useSelection>;

export function RowCheckbox({ selection, id, label }: { selection: Selection; id: string; label: string }) {
  const click = (event: MouseEvent) => { event.stopPropagation(); selection.toggle(id, event.shiftKey); };
  return <Checkbox aria-label={`Select ${label}`} checked={selection.has(id)} onClick={click} />;
}

const BUTTONS: { action: Action; label: string; icon: string; hides: State }[] = [
  { action: "hide", label: "Hide", icon: "visibility_off", hides: "hidden" },
  { action: "archive", label: "Archive", icon: "archive", hides: "archived" },
  { action: "restore", label: "Restore", icon: "visibility", hides: "visible" },
];

/** The header checkbox, which turns into the bulk actions once something is selected. */
export function SelectionBar({ selection, total, noun, filtered, view, onAction }: {
  selection: Selection; total: number; noun: string; filtered: boolean; view: State; onAction: (action: Action) => void;
}) {
  const count = selection.selected.length;
  const what = `${total.toLocaleString("en")} ${filtered ? "filtered " : ""}${noun}${total === 1 ? "" : "s"}`;
  return <div role="toolbar" aria-label="Selection" className="flex h-7 min-w-0 items-center gap-1.5">
    <Tooltip text={`Selects the ${what} in this view, including rows further down. Nothing outside the current filter is included.`}>
      <span className="flex"><Checkbox aria-label={count ? "Unselect all" : `Select all ${what}`} disabled={!total} checked={selection.state} onClick={() => count ? selection.clear() : selection.all()} /></span>
    </Tooltip>
    {!count ? <span className="ml-1 truncate text-xs text-muted-foreground">Select all {what}</span> : <>
      <span className="ml-1 whitespace-nowrap text-xs font-medium">{count.toLocaleString("en")} of {total.toLocaleString("en")} selected</span>
      {BUTTONS.filter(b => b.hides !== view).map(b => <Button key={b.action} variant="ghost" size="sm" className="px-1.5 text-xs" title={b.action === "restore" ? undefined : LOCAL} onClick={() => onAction(b.action)}>
        <Icon name={b.icon} className="text-[16px]" />{b.label}</Button>)}
      {count < total && <Button variant="ghost" size="sm" className="hidden px-1.5 text-xs lg:inline-flex" onClick={selection.all}>Select all {what}</Button>}
      <Button variant="ghost" size="icon" aria-label="Unselect all" title="Unselect all" onClick={selection.clear}><Icon name="close" className="text-[16px]" /></Button>
    </>}
  </div>;
}
