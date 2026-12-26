// @vitest-environment node
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { PROVIDERS, type Capability, type Library, type Stage } from "../src/lib";
import { allRoles, BLANK, BUILTIN, capabilityOf, listWorkflows, move, ROLES } from "../src/workflows";

const { cleanWorkflow, parse } = createRequire(import.meta.url)("../electron/library.cjs");
const none: Library = { projects: {}, sessions: {}, workflows: {}, roles: [], exists: {}, problem: "" };

it("ships valid defaults, and only the example names applications", () => {
  for (const [id, workflow] of Object.entries(BUILTIN)) {
    expect(cleanWorkflow(workflow)).toEqual(workflow);
    if (id !== "builtin:example") expect(workflow.stages.map(s => [s.provider, s.surface, s.alternatives.length])).toEqual([["", "", 0]]);
  }
  expect(BUILTIN["builtin:example"].stages.map(s => [s.role, s.provider])).toEqual([["Planner", "external"], ["Programmer", "claude"], ["Auditor", "antigravity"], ["Reviewer", "external"], ["Programmer", "claude"]]);
});

it("allows every role with every application and surface", () => {
  for (const role of [...ROLES.map(r => r.name), "Release captain", ""]) {
    for (const provider of [...PROVIDERS, ""] as const) for (const surface of ["", "cli", "desktop"] as const) cleanWorkflow({ name: "W", description: "", stages: [{ ...BLANK, role, provider, surface }] });
    for (const surface of ["web", "desktop", "other"] as const) cleanWorkflow({ name: "W", description: "", stages: [{ ...BLANK, role, provider: "external", surface }] });
  }
  const twice = cleanWorkflow({ name: "W", description: "", stages: [{ ...BLANK, role: "Programmer", provider: "codex" }, { ...BLANK, role: "Auditor", provider: "codex" }] });
  expect(twice.stages.map((s: Stage) => s.provider)).toEqual(["codex", "codex"]);
});

it("refuses broken workflows and drops them from a damaged file", () => {
  const stage = { ...BLANK };
  for (const stages of [[], [{ ...stage, provider: "gpt" }], [{ ...stage, name: "" }], [{ ...stage, provider: "codex", surface: "web" }], [{ ...stage, provider: "external", surface: "cli" }],
    [{ ...stage, sections: ["secrets"] }], [{ ...stage, instructions: "x".repeat(50_001) }], [{ ...stage, alternatives: ["x"] }], Array(21).fill(stage)]) expect(() => cleanWorkflow({ name: "W", description: "", stages })).toThrow();
  const read = parse(JSON.stringify({ version: 2, projects: {}, sessions: {}, workflows: { "custom:a": { name: "A", description: "", stages: [stage] }, "custom:b": { name: "B" }, "../x": {} }, roles: [{ name: "R", description: "" }, 5] }));
  expect([Object.keys(read.workflows), read.roles]).toEqual([["custom:a"], [{ name: "R", description: "" }]]);
});

it("reads an earlier library without workflows", () => {
  expect(parse('{"version":1,"projects":{},"sessions":{"codex:1":{"title":"T"}}}')).toMatchObject({ version: 2, sessions: { "codex:1": { title: "T" } }, workflows: {}, roles: [] });
});

it("reorders stages and keeps their settings", () => {
  const stages = BUILTIN["builtin:example"].stages;
  expect(move(stages, 2, 1).map(s => s.name)).toEqual(["Plan", "Audit", "Implement", "Review findings", "Correct"]);
  expect(move(stages, 0, -1)).toBe(stages);
  expect(move(stages, 4, 0)[0]).toBe(stages[4]);
});

it("shows an edited default as changed and lists custom ones", () => {
  const mine = { ...BUILTIN["builtin:audit"], name: "Mine" };
  const list = listWorkflows({ ...none, workflows: { "builtin:audit": mine, "custom:z": mine } });
  expect(list.filter(e => e.changed).map(e => e.id)).toEqual(["builtin:audit"]);
  expect(list.at(-1)).toMatchObject({ id: "custom:z", builtin: false });
  expect(allRoles([{ name: "auditor", description: "" }, { name: "Own", description: "" }])).toHaveLength(ROLES.length + 1);
});

it("reports what an application can do, whatever the role", () => {
  const capabilities = [{ provider: "claude", surface: "cli", destination_available: true, handover: "automated" }, { provider: "claude", surface: "desktop", destination_available: true, handover: "assisted" },
    { provider: "codex", surface: "cli", destination_available: false, handover: "automated" }, { provider: "codex", surface: "desktop", destination_available: false, handover: "unsupported" },
    { provider: "opencode", surface: "cli", destination_available: true, handover: "unknown" }] as Capability[];
  const of = (provider: Stage["provider"], surface: Stage["surface"]) => capabilityOf({ provider, surface }, capabilities);
  expect([of("claude", ""), of("claude", "desktop"), of("codex", "cli"), of("codex", "desktop"), of("opencode", "cli"), of("external", "web"), of("", "")])
    .toEqual(["Automatic", "Assisted", "Not found", "Unsupported", "Not verified", "Manual", ""]);
});
