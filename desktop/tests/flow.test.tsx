import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Capability, Check, Handover, NativeSession } from "../src/lib";
import { organize, PROVIDERS } from "../src/lib";
import { HandoverFlow } from "../src/pages/flow";
import { BLANK, type Start } from "../src/workflows";

const native: NativeSession = { provider: "claude", session_id: "s1", title: "Work", surface: "cli", status: "unknown", updated_at: "2026-01-01T00:00:00Z",
  workspace: "C:\\w", workspace_exists: true, transcript: "full" };
const library = { projects: {}, sessions: {}, workflows: {}, roles: [], exists: {}, problem: "" };
const [session] = organize([native], library);
const capabilities = PROVIDERS.flatMap(provider => (["cli", "desktop"] as const).map(surface => ({
  provider, surface, name: provider, installed: true, version: null, source_available: true, sessions: 1,
  destination_available: provider !== "antigravity", handover: surface === "cli" ? "automated" : "assisted", limitation: "" }))) as Capability[];
const handover: Handover = { handover_id: "h1", source_provider: "claude", workspace: "C:\\w", launches: [], warnings: ["Still open in Claude Code"], redactions: { token: 2 } };
const report: Check = { destination: "Codex CLI", problem: "", delivery: "automated", recipient: "OpenAI", busy: false,
  workspace: { path: "C:\\w", exists: true, is_git: true, branch: "main", changed_files: 1 }, notices: [], permissions: "P", added_context: "C", limitation: "", steps: "", prompt: "" };
const bridge = { prepare: vi.fn(), read: vi.fn(), check: vi.fn(), approve: vi.fn(), revoke: vi.fn(), launch: vi.fn(), save: vi.fn(), export: vi.fn(), readClipboard: vi.fn(), chooseDocuments: vi.fn() };
const start = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Start / });
const approval = () => screen.findByRole("checkbox", { name: /^I reviewed/ });

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  Object.values(bridge).forEach(mock => mock.mockReset().mockResolvedValue(undefined));
  bridge.prepare.mockResolvedValue(handover); bridge.read.mockResolvedValue("TEXT"); bridge.check.mockResolvedValue(report);
  bridge.approve.mockResolvedValue({ approved: true, sensitive: false }); bridge.launch.mockResolvedValue("");
  Object.assign(window, { bridge });
});
afterEach(cleanup);

async function prepared() {
  const user = userEvent.setup();
  render(<HandoverFlow session={session} capabilities={capabilities} maxChars={50_000} onUnsaved={() => {}} onHistory={() => {}} onDone={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Prepare preview" }));
  await approval();
  return user;
}

it("starts with an available destination and never offers the source", () => {
  render(<HandoverFlow session={session} capabilities={capabilities} maxChars={50_000} onUnsaved={() => {}} onHistory={() => {}} onDone={() => {}} />);
  expect(screen.queryByRole("radio", { name: "Claude Code" })).toBeNull();
  expect(screen.getByRole("radio", { name: "Codex" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole<HTMLButtonElement>("radio", { name: "Antigravity" }).disabled).toBe(true);
});

it("prepares in the mapped folder and shows the original beside it", async () => {
  const [mapped] = organize([native], { ...library, projects: { "c:\\w": { workspace: "D:\\New" } }, exists: { "c:\\w": true } });
  render(<HandoverFlow session={mapped} capabilities={capabilities} maxChars={50_000} onUnsaved={() => {}} onHistory={() => {}} onDone={() => {}} />);
  expect(screen.getByText("D:\\New").previousSibling?.textContent).toBe("Handover workspace");
  expect(screen.getByText("C:\\w").previousSibling?.textContent).toBe("Original workspace");
  await userEvent.click(screen.getByRole("button", { name: "Prepare preview" }));
  expect(bridge.prepare).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "s1", provider: "claude", workspace: "D:\\New" }));
});

it("does not prepare in a mapped folder that has disappeared", () => {
  const [mapped] = organize([native], { ...library, projects: { "c:\\w": { workspace: "D:\\Gone" } }, exists: { "c:\\w": false } });
  render(<HandoverFlow session={mapped} capabilities={capabilities} maxChars={50_000} onUnsaved={() => {}} onHistory={() => {}} onDone={() => {}} />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Prepare preview" }).disabled).toBe(true);
});

it("approves the text on screen, launches once and then needs a new approval", async () => {
  const user = await prepared();
  expect(screen.getByText("Still open in Claude Code")).toBeTruthy();
  expect(screen.getByText("2 values masked")).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Handover preview" }), "!");
  await user.click(await approval());
  expect(bridge.approve).toHaveBeenCalledWith({ handoverId: "h1", content: "TEXT!", target: "codex", surface: "cli", acceptSensitive: false });
  await waitFor(() => expect(start().disabled).toBe(false));
  await user.click(start());
  await screen.findByText("Codex CLI started");
  expect(bridge.launch).toHaveBeenCalledWith({ handoverId: "h1", target: "codex", surface: "cli", forceBusy: false });
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(start().disabled).toBe(true);
});

it("withdraws approval in the main process when the text changes", async () => {
  const user = await prepared();
  await user.click(await approval());
  await waitFor(() => expect(start().disabled).toBe(false));
  bridge.revoke.mockClear();
  await user.type(screen.getByRole("textbox", { name: "Handover preview" }), "x");
  expect(start().disabled).toBe(true);
  expect(bridge.revoke).toHaveBeenCalledWith({ handoverId: "h1" });
});

it("ignores a slow check for a destination that is no longer selected", async () => {
  const user = await prepared();
  let answerOld = (_: Check) => {};
  bridge.check.mockImplementation(({ target }) => target === "opencode" ? new Promise(resolve => { answerOld = resolve; }) : Promise.resolve(report));
  await user.click(screen.getByRole("radio", { name: "OpenCode" }));
  await user.click(screen.getByRole("radio", { name: "Codex" }));
  await approval();
  answerOld({ ...report, problem: "OLD ANSWER" });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.queryByText("OLD ANSWER")).toBeNull();
});

it("shows a failed launch and does not claim success", async () => {
  bridge.launch.mockRejectedValue(new Error("Error invoking remote method 'bridge:launch': Error: It exited immediately"));
  const user = await prepared();
  await user.click(await approval());
  await waitFor(() => expect(start().disabled).toBe(false));
  await user.click(start());
  expect((await screen.findByRole("alert")).textContent).toContain("It exited immediately");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(start().disabled).toBe(true);
});

const begin = (given: Start) => render(<HandoverFlow start={given} capabilities={capabilities} maxChars={50_000} onUnsaved={() => {}} onHistory={() => {}} onDone={() => {}} />);
const document = { path: "C:\\w\\plan.md", name: "plan.md", size: 40, characters: 40 };

it("needs no session: pasted instructions and documents are enough", async () => {
  const user = userEvent.setup();
  bridge.readClipboard.mockResolvedValue("PLAN"); bridge.chooseDocuments.mockResolvedValue([document]);
  begin({ workspace: "C:\\w", stage: { ...BLANK, role: "Programmer" }, ask: "clipboard" });
  await waitFor(() => expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Instructions" }).value).toBe("PLAN"));
  expect(bridge.readClipboard).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("radio", { name: "Claude Code" })).toBeTruthy(); // every application can receive it
  await user.click(screen.getByRole("button", { name: "Add documents" }));
  await user.click(screen.getByRole("button", { name: "Prepare preview" }));
  const setup = bridge.prepare.mock.calls[0][0];
  expect(setup).toMatchObject({ documents: [document.path], workspace: "C:\\w", role: "Programmer", exporting: false, sections: ["workspace"] });
  expect(setup.sessionId).toBeUndefined();
  await user.click(await approval());
  await waitFor(() => expect(start().disabled).toBe(false));
  await user.click(screen.getByRole("button", { name: "Remove plan.md" })); // a removed document ends the approval
  expect(start().disabled).toBe(true);
});

it("keeps a preferred application that cannot be used, and says so", () => {
  begin({ session, stage: { ...BLANK, mode: "session", purpose: "review", provider: "claude", surface: "cli" } });
  expect(screen.getByText(/already in Claude Code. Resume it there/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Prepare preview" }).disabled).toBe(true);
  cleanup();
  begin({ session, stage: { ...BLANK, mode: "session", purpose: "review", provider: "antigravity", surface: "desktop" } });
  expect(screen.getByText("Antigravity Desktop was not found on this computer.")).toBeTruthy();
});

it("exports only after approval, and an edit withdraws it", async () => {
  const user = userEvent.setup();
  bridge.prepare.mockResolvedValue({ ...handover, kind: "export", prompt: "PROMPT" }); bridge.export.mockResolvedValue("clipboard");
  begin({ session, stage: { ...BLANK, mode: "session", purpose: "review", provider: "external", surface: "web", role: "Programmer" } });
  expect(screen.getByText(/cannot read or change this workspace, whatever its role/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Prepare preview" }));
  const copy = await screen.findByRole<HTMLButtonElement>("button", { name: "Copy with prompt" });
  expect(copy.disabled).toBe(true);
  expect(screen.getByText("PROMPT")).toBeTruthy();
  await user.click(await approval());
  expect(bridge.approve).toHaveBeenCalledWith({ handoverId: "h1", content: "TEXT", target: "export", acceptSensitive: false });
  await waitFor(() => expect(copy.disabled).toBe(false));
  await user.click(copy);
  await screen.findByText(/nothing was sent/);
  await user.type(screen.getByRole("textbox", { name: "Handover preview" }), "x");
  expect(copy.disabled).toBe(true);
  expect(bridge.check).not.toHaveBeenCalled();
});
