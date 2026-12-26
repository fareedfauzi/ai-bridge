// @vitest-environment node
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as lib from "../src/lib";

const { change, empty, Library, parse, projectKey } = createRequire(import.meta.url)("../electron/library.cjs");
const known = { sessions: new Map([["codex:1", "c:\\a"], ["claude:1", "c:\\a"], ["codex:2", "c:\\b"], ["codex:3", ""]]), projects: new Map([["c:\\a", "C:\\A"], ["c:\\b", "C:\\B"]]) };
const run = (library: object, kind: string, action: string, keys: string[], value?: unknown) => change(library, { kind, action, keys, value }, known);

it("normalises project folders exactly as the interface does", () => {
  for (const folder of ["C:\\A", "c:/a/", "C:\\A\\\\", "\\\\srv\\Share\\x", "", null]) expect(projectKey(folder)).toBe(lib.projectKey(folder));
});

describe("changes", () => {
  it("rename and reset one item, and keep nothing afterwards", () => {
    const named = run(empty(), "session", "rename", ["codex:1"], "  New\n name\u202e ");
    expect(named.sessions).toEqual({ "codex:1": { title: "New name" } });
    expect(run(named, "session", "reset", ["codex:1"])).toEqual(empty());
    for (const bad of ["", " \n", "x".repeat(201), 5]) expect(() => run(empty(), "session", "rename", ["codex:1"], bad)).toThrow(/name/);
    expect(() => run(empty(), "session", "rename", ["codex:1", "codex:2"], "x")).toThrow(/one item/);
  });
  it("keep the same ID in two applications apart", () => {
    expect(run(empty(), "session", "hide", ["codex:1"]).sessions).toEqual({ "codex:1": { state: "hidden" } });
  });
  it("restoring a project keeps individually hidden sessions hidden", () => {
    let library = run(empty(), "session", "archive", ["codex:1"]);
    library = run(library, "project", "hide", ["c:\\a"]);
    expect(library.projects["c:\\a"]).toEqual({ path: "C:\\A", state: "hidden" });
    library = run(library, "project", "restore", ["c:\\a"]);
    expect(library).toEqual({ ...empty(), sessions: { "codex:1": { state: "archived" } } });
  });
  it("a session can be shown while its project is hidden, until the project is hidden again", () => {
    let library = run(run(empty(), "project", "hide", ["c:\\a"]), "session", "restore", ["codex:1"]);
    expect(library.sessions).toEqual({ "codex:1": { state: "visible", project: "c:\\a" } });
    library = run(library, "project", "archive", ["c:\\a"]);
    expect(library.sessions).toEqual({});
  });
  it("refuse unknown items, actions and prototypes", () => {
    for (const key of ["codex:9", "__proto__", "constructor", ""]) expect(() => run(empty(), "session", "hide", [key])).toThrow();
    expect(() => run(empty(), "session", "delete", ["codex:1"])).toThrow(/Invalid action/);
    expect(() => run(empty(), "session", "remap", ["codex:1"], "C:\\x")).toThrow();
    expect(() => run(empty(), "project", "hide", [])).toThrow(/Nothing/);
  });
  it("still manage items that their application no longer lists", () => {
    const library = { ...empty(), sessions: { "codex:gone": { state: "hidden" } } };
    expect(run(library, "session", "restore", ["codex:gone"]).sessions).toEqual({});
  });
});

it("reads only known fields", () => {
  const read = parse('{"version":1,"projects":{"c:\\\\a":{"path":"C:\\\\A","state":"deleted","x":1},"__proto__":{"name":"x"}},"sessions":{"codex:1":{"title":"T","state":"hidden","native":"y"},"codex:2":5}}');
  expect(read).toEqual({ ...empty(), sessions: { "codex:1": { title: "T", state: "hidden" } } });
});

describe("file", () => {
  let folder: string, file: string;
  const sessions = [{ provider: "codex", session_id: "1", workspace: "C:\\Old" }, { provider: "opencode", session_id: "s", workspace: null }];
  const open = async (list = sessions) => { const library = new Library(); return { library, view: await library.open(file, list) }; };
  beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-bridge-library-")); file = path.join(folder, "new", "library.json"); });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("survives a restart and sessions that disappear for a while", async () => {
    await (await open()).library.apply({ kind: "session", action: "hide", keys: ["codex:1"] });
    expect((await open([])).view.sessions).toEqual({ "codex:1": { state: "hidden" } });
    expect((await open()).view.sessions).toEqual({ "codex:1": { state: "hidden" } });
    expect(fs.readdirSync(path.dirname(file))).toEqual(["library.json"]);
  });
  it("does not lose changes made at the same time", async () => {
    const { library } = await open();
    await Promise.all([library.apply({ kind: "session", action: "hide", keys: ["codex:1"] }), library.apply({ kind: "session", action: "rename", keys: ["opencode:s"], value: "A" }),
      library.apply({ kind: "project", action: "rename", keys: ["c:\\old"], value: "B" })]);
    const { view } = await open();
    expect([Object.keys(view.sessions).length, view.projects["c:\\old"].name]).toEqual([2, "B"]);
  });
  it("undoes the last change once, and not over a newer one", async () => {
    const { library } = await open();
    await library.apply({ kind: "session", action: "hide", keys: ["codex:1", "opencode:s"] });
    expect((await library.undo()).sessions).toEqual({});
    await expect(library.undo()).rejects.toThrow(/nothing to undo/);
    await library.apply({ kind: "session", action: "hide", keys: ["codex:1"] });
    await (await open()).library.apply({ kind: "session", action: "archive", keys: ["opencode:s"] });
    await expect(library.undo()).rejects.toThrow(/nothing to undo/);
  });
  it("maps a project only to another folder that exists", async () => {
    const { library } = await open();
    const remap = (value: unknown) => library.apply({ kind: "project", action: "remap", keys: ["c:\\old"], value });
    fs.writeFileSync(path.join(folder, "file.txt"), "");
    for (const bad of [path.join(folder, "missing"), path.join(folder, "file.txt"), "relative", null]) await expect(remap(bad)).rejects.toThrow(/existing folder/);
    const view = await remap(folder);
    expect(view.projects["c:\\old"]).toEqual({ path: "C:\\Old", workspace: folder });
    expect(view.exists).toEqual({ "c:\\old": true });
    expect(await library.folder("c:\\old")).toBe(folder);
    expect(await library.folders()).toEqual(["C:\\Old", folder]);
  });
  it("keeps a damaged file and never overwrites a newer one", async () => {
    fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, "{ half");
    expect((await open()).view.problem).toMatch(/damaged/);
    expect(fs.readFileSync(path.join(path.dirname(file), fs.readdirSync(path.dirname(file))[0]), "utf8")).toBe("{ half");
    fs.writeFileSync(file, '{"version":3}');
    const { library, view } = await open();
    expect(view.problem).toMatch(/newer version/);
    await expect(library.apply({ kind: "session", action: "hide", keys: ["codex:1"] })).rejects.toThrow(/newer version/);
    expect(fs.readFileSync(file, "utf8")).toBe('{"version":3}');
  });
  it("keeps workflows and roles with everything else, and resets by removing", async () => {
    const { library } = await open();
    const stage = { name: "Go", role: "Own", provider: "", surface: "", alternatives: [], purpose: "review", mode: "hybrid", origin: "manual", format: "prompt", sections: ["summary"], instructions: "a\nb", inputs: "", outputs: "" };
    await library.apply({ kind: "session", action: "hide", keys: ["codex:1"] });
    await library.workflows({ action: "save", id: "custom:a", workflow: { name: "W", description: "", stages: [stage] } });
    await library.workflows({ action: "roles", roles: [{ name: "Own", description: "Mine" }] });
    const { view, library: again } = await open();
    expect([view.workflows["custom:a"].stages, view.roles, view.sessions]).toEqual([[stage], [{ name: "Own", description: "Mine" }], { "codex:1": { state: "hidden" } }]);
    expect((await again.workflows({ action: "remove", id: "custom:a" })).workflows).toEqual({});
    for (const bad of [{ action: "save", id: "../a", workflow: {} }, { action: "run", id: "custom:a" }, { action: "roles", roles: [{ name: "A", description: "" }, { name: "a", description: "" }] }]) await expect(again.workflows(bad)).rejects.toThrow();
  });
});
