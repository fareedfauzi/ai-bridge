import { describe, expect, it } from "vitest";
import { ACTIVITY_LABELS, activityOf, ago, errorText, filterSessions, groupProjects, inProjectView, NO_FILTERS, organize, period, projectActivity, statusLabel, uniqueNames, type Library, type NativeSession } from "../src/lib";

const none: Library = { projects: {}, sessions: {}, workflows: {}, roles: [], exists: {}, problem: "" };
const session = (values: Partial<NativeSession>): NativeSession => ({
  provider: "codex", session_id: "id", title: "Title", surface: "cli", status: "unknown", updated_at: "2026-01-02T00:00:00Z",
  workspace: "C:\\Work\\App", workspace_exists: true, transcript: "full", ...values,
});

describe("sessions", () => {
  const all = [session({ session_id: "a", title: "Fix login" }), session({ session_id: "b", provider: "opencode", surface: "app/cli" }),
    session({ session_id: "c", provider: "claude", surface: "app", workspace: null })];
  const ids = (values: object) => filterSessions(organize(all, none), { ...NO_FILTERS, ...values }).map(s => s.session_id).join("");

  it("filter by every field, with shared stores matching both surfaces", () => {
    expect(ids({})).toBe("abc");
    expect(ids({ surface: "desktop" })).toBe("bc");
    expect(ids({ surface: "cli" })).toBe("ab");
    expect(ids({ provider: "claude" })).toBe("c");
    expect(ids({ project: "c:\\work\\app" })).toBe("ab");
    expect(ids({ search: "LOGIN app" })).toBe("a");
  });
  it("group by folder, whatever the spelling, newest first", () => {
    const groups = groupProjects(organize([session({}), session({ workspace: "c:/work/app/", updated_at: "2026-02-01T00:00:00Z" }),
      session({ workspace: "C:\\Work\\Other", updated_at: "2026-01-15T00:00:00Z" })], none), none);
    expect(groups.map(g => [g.name, g.sessions.length])).toEqual([["App", 2], ["Other", 1]]);
  });
  it("aggregates the strongest honest activity signal for a project", () => {
    const values = organize([
      session({ session_id: "idle", activity: { state: "open_idle", confidence: "confirmed", detail: "idle" } }),
      session({ session_id: "working", activity: { state: "working", confidence: "confirmed", detail: "busy" } }),
      session({ session_id: "recent", activity: { state: "possibly_active", confidence: "estimated", detail: "recent" } }),
    ], none);
    expect(projectActivity(groupProjects(values, none)[0]).state).toBe("working");
    expect(ACTIVITY_LABELS[activityOf(values[0]).state]).toBe("Open, idle");
  });
});

describe("the user's own organisation", () => {
  const all = [session({ session_id: "same" }), session({ session_id: "same", provider: "claude" }), session({ session_id: "two" }),
    session({ session_id: "shared", provider: "opencode", surface: "app/cli", workspace: "D:\\x\\App" })];
  const states = (library: Partial<Library>) => organize(all, { ...none, ...library }).map(s => s.state);

  it("applies to one application's session only, and to both surfaces of a shared store", () => {
    expect(states({ sessions: { "claude:same": { state: "hidden" }, "opencode:shared": { state: "archived" } } })).toEqual(["visible", "hidden", "visible", "archived"]);
  });
  it("inherits from the project unless the session has its own state", () => {
    const projects = { "c:\\work\\app": { state: "archived" as const } };
    expect(states({ projects })).toEqual(["archived", "archived", "archived", "visible"]);
    expect(states({ projects, sessions: { "codex:same": { state: "visible" }, "codex:two": { state: "hidden" } } })).toEqual(["visible", "archived", "hidden", "visible"]);
  });
  it("keeps originals beside names and folders, and finds both", () => {
    const library: Library = { ...none, projects: { "c:\\work\\app": { name: "Shop", workspace: "E:\\Shop" } }, sessions: { "codex:two": { title: "Mine" } }, exists: { "c:\\work\\app": false } };
    const sessions = organize(all, library);
    expect(sessions[2]).toMatchObject({ title: "Mine", original_title: "Title", workspace: "C:\\Work\\App", handover_workspace: "E:\\Shop", session_id: "two", surface: "cli" });
    for (const search of ["mine", "title"]) expect(filterSessions(sessions, { ...NO_FILTERS, search }).some(s => s.session_id === "two")).toBe(true);
    const project = groupProjects(sessions, library).find(p => p.remapped)!;
    expect(project).toMatchObject({ name: "Shop", original_name: "App", path: "C:\\Work\\App", workspace: "E:\\Shop", exists: false });
    expect([inProjectView(project, "missing"), inProjectView(project, "available"), inProjectView({ ...project, state: "hidden" }, "missing")]).toEqual([true, false, false]);
  });
  it("tells projects of the same name apart", () => {
    expect([...uniqueNames(groupProjects(organize(all, none), none)).values()].sort()).toEqual(["App (in Work)", "App (in x)"]);
  });
});

it("labels", () => {
  const now = Date.parse("2026-01-10T12:00:00Z");
  expect(ago("2026-01-10T11:30:00Z", now)).toBe("30m ago");
  expect(ago("2026-01-07T12:00:00Z", now)).toBe("3d ago");
  expect(ago(null)).toBe("Unknown");
  expect(period(new Date(2026, 0, 9, 23).toISOString(), new Date(2026, 0, 10, 1))).toBe("Yesterday");
  expect([statusLabel("CASCADE_RUN_STATUS_IDLE"), statusLabel("unknown")]).toEqual(["Idle", "Not recorded"]);
  expect(errorText(new Error("Error invoking remote method 'bridge:launch': Error: Not launching"))).toBe("Not launching");
});
