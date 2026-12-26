// @vitest-environment node
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const core = createRequire(import.meta.url)("../electron/core.cjs");
const request = { sessionId: "ses_1", provider: "opencode", purpose: "continue", instructions: "", sections: ["workspace"], workspace: null, maxChars: 50_000 };

describe("engine arguments", () => {
  it("refuses identifiers that could be options, paths or commands", () => {
    for (const bad of ["--help", "-x", "", "a b", "..\\x", "a;b", "a&b", null, 5, "x".repeat(200)]) expect(() => core.identifier(bad)).toThrow();
    expect(core.identifier("20261226-111026_91513487_37c7")).toBeTruthy();
  });
  it("accepts only known values", () => {
    for (const bad of [{ purpose: "x" }, { provider: "--json" }, { sections: [] }, { sections: ["workspace,--no-tools"] }, { sections: "workspace" }, { maxChars: "9" },
      { maxChars: 1 }, { instructions: null }, { instructions: "x".repeat(5_000_001) }]) {
      expect(() => core.prepareArgs({ ...request, ...bad }, new Set())).toThrow();
    }
    expect(() => core.destination({ target: "claude", surface: "web" })).toThrow();
  });
  it("uses only a workspace that was chosen in the folder dialog", () => {
    const chosen = { ...request, workspace: "C:\\work" };
    expect(() => core.prepareArgs(chosen, new Set())).toThrow(/Choose the workspace/);
    expect(core.prepareArgs(chosen, new Set(["C:\\work"])).join(" ")).toContain("--workspace C:\\work");
  });
  it("always leaves room for the full instructions", () => {
    const args = core.prepareArgs({ ...request, instructions: "x".repeat(60_000) }, new Set());
    expect(Number(args[args.indexOf("--max-chars") + 1])).toBeGreaterThan(72_000);
  });
  it("needs a folder but no session, and accepts only documents that were chosen", () => {
    const { sessionId: _, ...outside } = request;
    expect(() => core.prepareArgs(outside, new Set())).toThrow(/Choose the project folder/);
    const setup = { ...outside, workspace: "C:\\work", documents: ["C:\\work\\a.md"] };
    expect(() => core.prepareArgs(setup, new Set(["C:\\work"]))).toThrow(/Choose the documents/);
    const args = core.prepareArgs(setup, new Set(["C:\\work"]), new Set(["C:\\work\\a.md"]));
    expect(args[1]).toBe("--purpose");
    expect(args.join(" ")).toContain("--document C:\\work\\a.md");
  });
  it("passes any role as a value, never as an option", () => {
    const args = core.prepareArgs({ ...request, role: "--export\nx", workflow: "W" }, new Set());
    expect(args).toContain("--role=--export x");
    expect(args).not.toContain("--export");
    for (const bad of [{ role: "x".repeat(61) }, { role: 5 }, { instructionSource: "browser" }]) expect(() => core.prepareArgs({ ...request, ...bad }, new Set())).toThrow();
  });
});

describe("approvals", () => {
  const where = { target: "codex", surface: "cli" };
  const launch = { handoverId: "h1", ...where };
  const granted = () => { const a = new core.Approvals(); a.grant("h1", { ...where, sha256: "abc", acceptedSensitive: false }); return a; };

  it("bind content and destination, and work once", () => {
    const approvals = granted();
    expect(approvals.launchArgs(launch)).toEqual(["launch", "h1", "--target", "codex", "--surface", "cli", "--approved-sha256", "abc"]);
    expect(() => approvals.launchArgs(launch)).toThrow(/approve/);
  });
  it("do not carry over to another destination or surface", () => {
    expect(() => granted().launchArgs({ ...launch, target: "claude" })).toThrow(/approve/);
    expect(() => granted().launchArgs({ ...launch, surface: "desktop" })).toThrow(/approve/);
    const revoked = granted(); revoked.revoke("h1");
    expect(() => revoked.launchArgs(launch)).toThrow(/approve/);
  });
  it("only pass overrides that were given", () => {
    expect(granted().launchArgs({ ...launch, forceBusy: "yes" })).not.toContain("--force-busy");
    expect(granted().launchArgs({ ...launch, forceBusy: true, acceptedSensitive: true })).toContain("--force-busy");
    expect(granted().launchArgs({ ...launch, acceptedSensitive: true })).not.toContain("--approved-sensitive");
  });
});

describe("engine process", () => {
  const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "ai-bridge-core-"));
  const engine = (body: string, options = {}) => {
    const cwd = folder();
    fs.mkdirSync(path.join(cwd, "ai_bridge")); fs.writeFileSync(path.join(cwd, "ai_bridge/__main__.py"), body);
    return core.runEngine(["a & b", "%PATH%"], { cwd, ...options }).finally(() => fs.rmSync(cwd, { recursive: true, force: true }));
  };
  it("passes arguments without a shell and reads UTF-8", async () => {
    expect(await engine("import sys; print(sys.argv[1:], 'ü' * 40000)")).toBe(`['a & b', '%PATH%'] ${"ü".repeat(40000)}${os.EOL}`);
  });
  it("cannot hang on a question", async () => {
    await expect(engine("input('sure? ')")).rejects.toThrow(/EOF/);
  });
  it("reports failures, timeouts and a missing Python", async () => {
    await expect(engine("import sys; print('error: no such session', file=sys.stderr); sys.exit(1)")).rejects.toThrow(/^no such session$/);
    await expect(engine("import time; time.sleep(20)", { timeout: 1500 })).rejects.toThrow(/too long/);
    await expect(engine("", { env: { ...process.env, AI_BRIDGE_PYTHON: "C:\\missing\\python.exe" } })).rejects.toThrow(/Python was not found/);
    expect(() => core.parse("not json")).toThrow(/unreadable/);
  });
  it("saves exactly the text whose digest it returns", async () => {
    const cwd = folder(), file = path.join(cwd, "HANDOVER.md");
    fs.writeFileSync(path.join(cwd, "meta.json"), JSON.stringify({ workspace: "w", launches: [1] }));
    const digest = await core.saveDocument(file, "ü\nline");
    expect(digest).toBe(createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
    expect(JSON.parse(fs.readFileSync(path.join(cwd, "meta.json"), "utf8"))).toMatchObject({ workspace: "w", launches: [1], characters: 6, sha256_current: digest });
    fs.rmSync(cwd, { recursive: true, force: true });
  });
});

it("runs only the bundled engine once packaged", () => {
  const env = { AI_BRIDGE_PYTHON: "C:\\other\\python.exe" }, resources = path.join("App (ü) & co", "resources");
  expect(core.engineCommand(true, resources, env)).toEqual([path.join(resources, "engine", process.platform === "win32" ? "ai-bridge-engine.exe" : "ai-bridge-engine")]);
  expect(core.engineCommand(false, "", env)).toEqual(["C:\\other\\python.exe", "-X", "utf8", "-m", "ai_bridge"]);
});

it("answers only its own page", () => {
  const dist = "file:///C:/app/dist/index.html";
  expect(core.trustedPage("file:///C:/RUNNER~1/a%20b/index.html", "", "file:///C:/RUNNER%7E1/a%20b/index.html")).toBe(true);
  expect(core.trustedPage("http://localhost:5173/", "http://localhost:5173/", dist)).toBe(true);
  expect(core.trustedPage("http://localhost:5174/", "http://localhost:5173/", dist)).toBe(false);
  expect(core.trustedPage(dist + "#x", "", dist)).toBe(true);
  for (const url of ["http://localhost:5173/", "file:///C:/app/dist/other.html", "file:///C:/app/dist%2Findex.html", "file://host/C:/app/dist/index.html", "https://example.invalid/C:/app/dist/index.html", "https://example.invalid/", "about:blank"]) expect(core.trustedPage(url, "", dist)).toBe(false);
});

it("an export needs its own approval, which cannot launch anything", () => {
  const approvals = new core.Approvals();
  expect(() => approvals.exported("h")).toThrow(/approve this export/);
  approvals.grant("h", { target: "export", sha256: "S" });
  expect([approvals.exported("h"), approvals.exported("h")]).toEqual(["S", "S"]);
  expect(() => approvals.launchArgs({ handoverId: "h", target: "codex", surface: "cli" })).toThrow(/approve this handover/);
  approvals.grant("h", { target: "codex", surface: "cli", sha256: "S" });
  expect(() => approvals.exported("h")).toThrow();
});

describe("deletion", () => {
  const ask = { provider: "codex", sessionId: "1", confirm: "delete" };
  const reviewed = (values = {}) => { const d = new core.Deletion(); d.reviewed({ provider: "codex", session_id: "1", problem: "", ...values }); return d; };
  it("needs a review of the same session and the typed word, once", () => {
    const deletion = reviewed();
    expect(deletion.args(ask, "--confirmed")).toEqual(["delete", "1", "--provider", "codex", "--confirmed"]);
    expect(() => deletion.args(ask, "--confirmed")).toThrow(/not confirmed/);
    expect(() => new core.Deletion().args(ask, "--confirmed")).toThrow(/not confirmed/);
    for (const other of [{ sessionId: "2" }, { provider: "opencode" }, { confirm: "yes" }, { confirm: undefined }]) expect(() => reviewed().args({ ...ask, ...other }, "--confirmed")).toThrow(/not confirmed/);
    expect(() => reviewed({ problem: "open" }).args(ask, "--confirmed")).toThrow(/not confirmed/);
  });
  it("refuses values that are not a provider and an ID", () => {
    for (const bad of [{ provider: "--all" }, { sessionId: "--all" }, { sessionId: "" }]) expect(() => reviewed().args({ ...ask, ...bad }, "--check")).toThrow();
  });
});
