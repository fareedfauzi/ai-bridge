import { PROVIDER_NAMES, SECTIONS, type Capability, type Handover, type Library, type Origin, type Provider, type Role, type Session, type Stage, type Workflow } from "./lib";

/** Suggestions only. A role says what is wanted; every role is allowed for every application. */
export const ROLES: Role[] = [
  { name: "Architect", description: "Decides structure, interfaces and technical trade-offs" },
  { name: "Planner", description: "Breaks work into phases, tasks and acceptance criteria" },
  { name: "Prompt engineer", description: "Writes precise instructions for coding agents" },
  { name: "Programmer", description: "Implements and tests changes" },
  { name: "Auditor", description: "Inspects work independently and reports findings with evidence" },
  { name: "Reviewer", description: "Judges work or findings and recommends corrections" },
  { name: "Tester", description: "Designs and runs tests and reports failures" },
  { name: "Researcher", description: "Collects and compares facts and options" },
  { name: "Documentation writer", description: "Writes and updates documentation" },
];
export const allRoles = (custom: Role[]) => [...ROLES, ...custom.filter(c => !ROLES.some(r => r.name.toLowerCase() === c.name.toLowerCase()))];

export const ORIGINS: { value: Origin; label: string }[] = [
  { value: "manual", label: "Written by me" }, { value: "chatgpt-web", label: "ChatGPT Web" },
  { value: "chatgpt-desktop", label: "ChatGPT Desktop" }, { value: "other-ai", label: "Other AI chat" },
];
export const MODES: { value: Stage["mode"]; label: string; help: string }[] = [
  { value: "session", label: "Session", help: "Recovered history. Best for interrupted work." },
  { value: "documents", label: "Documents", help: "Chosen files and your instructions. Usually the smallest." },
  { value: "hybrid", label: "Both", help: "Parts of a session together with chosen files." },
];

const ALL = SECTIONS.map(section => section.value);
const EVIDENCE = ["workspace", "requests", "tasks", "files", "activity", "summary"];
export const BLANK: Stage = { name: "New stage", role: "", provider: "", surface: "", alternatives: [], purpose: "next-task", mode: "documents", origin: "manual",
  format: "prompt", sections: ["workspace"], instructions: "", inputs: "", outputs: "" };

const implement: Stage = { ...BLANK, name: "Implement", role: "Programmer", inputs: "Implementation prompt, requirements, architecture, acceptance criteria", outputs: "Working changes, passing tests and a completion summary" };
const audit: Stage = { ...BLANK, name: "Audit", role: "Auditor", purpose: "review", mode: "session", sections: EVIDENCE, inputs: "The implementation session, or its requirements and test report",
  outputs: "An audit report: findings with evidence, affected files, severity and recommended corrections",
  instructions: "Check the implementation against the original requirements. Report findings with evidence, affected files, severity and a recommended correction. Do not modify project files." };
const review: Stage = { ...BLANK, name: "Review findings", role: "Reviewer", purpose: "review", mode: "hybrid", sections: ["requests", "summary"], inputs: "The audit session and its report",
  outputs: "Accepted and rejected findings, and one corrective prompt for a coding agent",
  instructions: "Evaluate each finding against its evidence. Say which to accept, reject or postpone, set priorities, and write one corrective implementation prompt." };
const correct: Stage = { ...BLANK, name: "Correct", role: "Programmer", inputs: "The approved corrective prompt and the audit report", outputs: "Corrected code and passing tests" };
const proceed: Stage = { ...BLANK, name: "Continue", role: "", purpose: "continue", mode: "session", sections: ALL, inputs: "The interrupted session" };

const one = (name: string, description: string, stage: Stage): Workflow => ({ name, description, stages: [stage] });
/** Defaults that the user can edit; an edited copy is saved under the same ID, and resetting removes it. None names a provider except the example. */
export const BUILTIN: Record<string, Workflow> = {
  "builtin:implement": one("Plan and implement", "Give a plan or prompt from any planner to any programmer", implement),
  "builtin:audit": one("Independent audit", "Have finished work inspected without changing files", audit),
  "builtin:review": one("Review findings", "Have audit findings judged and turned into a corrective prompt", review),
  "builtin:correct": one("Corrective implementation", "Carry out an approved corrective prompt with the audit report", correct),
  "builtin:continue": one("Continue interrupted work", "Move unfinished work to another application", proceed),
  "builtin:example": { name: "My development workflow", description: "An example to adapt: plan in ChatGPT, build with Claude Code, audit with Antigravity", stages: [
    { ...BLANK, name: "Plan", role: "Planner", provider: "external", surface: "web", mode: "documents", inputs: "Requirements, roadmap and open questions", outputs: "One implementation prompt with requirements and acceptance criteria" },
    { ...implement, provider: "claude", surface: "cli", origin: "chatgpt-web", alternatives: ["codex", "opencode"] },
    { ...audit, provider: "antigravity", surface: "cli" },
    { ...review, provider: "external", surface: "web" },
    { ...correct, provider: "claude", surface: "cli", origin: "chatgpt-web", alternatives: ["codex", "opencode"] },
  ] },
};

export interface Entry { id: string; workflow: Workflow; builtin: boolean; changed: boolean }
export function listWorkflows(library: Library): Entry[] {
  const builtin = Object.keys(BUILTIN).map(id => ({ id, workflow: library.workflows[id] ?? BUILTIN[id], builtin: true, changed: id in library.workflows }));
  const custom = Object.entries(library.workflows).filter(([id]) => id.startsWith("custom:")).map(([id, workflow]) => ({ id, workflow, builtin: false, changed: false }));
  return [...builtin, ...custom.sort((a, b) => a.workflow.name.localeCompare(b.workflow.name))];
}
export const newId = () => `custom:${crypto.randomUUID()}`;
export const firstStage = (library: Library, id: string) => (library.workflows[id] ?? BUILTIN[id]).stages[0];

export function move<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function externalName(surface: string) { return surface === "web" ? "ChatGPT Web" : surface === "desktop" ? "ChatGPT Desktop" : "Another AI chat"; }
export function destinationName(stage: Pick<Stage, "provider" | "surface">) {
  if (!stage.provider) return "Any application";
  if (stage.provider === "external") return externalName(stage.surface);
  return `${PROVIDER_NAMES[stage.provider]}${stage.surface ? ` ${stage.surface === "cli" ? "CLI" : "Desktop"}` : ""}`;
}

/** What AI Bridge can really do with a destination. It does not depend on the role. */
export function capabilityOf(stage: Pick<Stage, "provider" | "surface">, capabilities: Capability[]): "" | "Automatic" | "Assisted" | "Manual" | "Unsupported" | "Not verified" | "Not found" {
  if (!stage.provider) return "";
  if (stage.provider === "external") return "Manual";
  const found = capabilities.find(c => c.provider === stage.provider && c.surface === (stage.surface || "cli"));
  if (!found?.destination_available) return found && /unsupported/i.test(found.handover) ? "Unsupported" : "Not found";
  return /automated/i.test(found.handover) ? "Automatic" : /assisted/i.test(found.handover) ? "Assisted" : /unsupported/i.test(found.handover) ? "Unsupported" : "Not verified";
}

/** How a handover begins. Everything in it can be changed before it is prepared. */
export interface Start {
  session?: Session; workspace?: string | null; documents?: Handover["documents"]; stage?: Stage; workflow?: string; ask?: "instructions" | "documents" | "clipboard";
}
/** The settings of an earlier handover, as a stage. */
export function stageOf(item: Handover): Stage {
  const last = item.launches[item.launches.length - 1], external = item.kind === "export", documents = !!item.documents?.length;
  return { ...BLANK, name: item.stage || item.role || "Handover", role: item.role ?? "", purpose: item.purpose ?? "continue", sections: item.context_sections ?? ALL,
    provider: external ? "external" : last?.target ?? "", surface: external ? "web" : last?.surface ?? (last ? "cli" : ""), origin: item.instruction_source ?? "manual",
    mode: item.source_provider === "external" ? "documents" : documents ? "hybrid" : "session" };
}
export const readySurface = (provider: Provider, capabilities: Capability[]) => capabilities.some(c => c.provider === provider && c.destination_available);
