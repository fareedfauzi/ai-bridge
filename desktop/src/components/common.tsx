import type { ReactNode } from "react";
import { ACTIVITY_LABELS, activityOf, cn, type Activity, type NativeSession } from "../lib";
import { Icon } from "./icons";
import { Badge } from "./ui/badge";

export function Empty({ icon, title, text, action }: { icon: string; title: string; text: string; action?: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-1.5 p-8 text-center">
    <Icon name={icon} className="mb-1 text-[26px] text-muted-foreground" />
    <p className="font-medium">{title}</p>
    <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
    {action && <div className="mt-2">{action}</div>}
  </div>;
}

const NOTICE = {
  error: ["error", "border-destructive/40 text-destructive"], warning: ["warning", "border-warning/40 text-warning"],
  possible: ["help", "border-border text-muted-foreground"], note: ["info", "border-border text-muted-foreground"],
} as const;

export function Notice({ level, children, className }: { level: keyof typeof NOTICE; children: ReactNode; className?: string }) {
  const [icon, style] = NOTICE[level];
  return <div role={level === "error" ? "alert" : undefined} className={cn("flex gap-2 rounded-md border px-2.5 py-2 text-sm", style, className)}>
    <Icon name={icon} className="mt-px text-[17px]" /><div className="min-w-0 whitespace-pre-wrap break-words text-foreground">{children}</div>
  </div>;
}

export function Spinner({ text }: { text?: string }) {
  return <span role="status" className="inline-flex items-center gap-1.5"><Icon name="progress_activity" className="animate-spin text-[16px]" />{text ?? <span className="sr-only">Loading</span>}</span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-sm">{children}</dd></div>;
}

export function ActivityBadge({ activity, className }: { activity: Activity | Pick<NativeSession, "activity">; className?: string }) {
  const item = "confidence" in activity ? activity : activityOf(activity); // sessions have a "state" of their own
  const variant = item.state === "open_idle" ? "success" : item.state === "working" || item.state === "possibly_active" ? "warning" : "default";
  return <Badge variant={variant} className={className} title={item.detail}>
    <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full bg-current", item.state === "working" && "animate-pulse")} />
    {ACTIVITY_LABELS[item.state]}
  </Badge>;
}
