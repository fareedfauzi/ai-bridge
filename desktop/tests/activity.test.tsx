import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ActivityBadge } from "../src/components/common";

afterEach(cleanup);

it("names the activity of a session that also has a visibility state", () => {
  const session = { state: "visible", activity: { state: "possibly_active", confidence: "estimated", detail: "D" } } as const;
  render(<ActivityBadge activity={session} />);
  expect(screen.getByTitle("D").textContent).toBe("Possibly active");
});

it("names an activity given directly, and one that is missing", () => {
  render(<><ActivityBadge activity={{ state: "working", confidence: "confirmed", detail: "A" }} /><ActivityBadge activity={{}} /></>);
  expect(screen.getByTitle("A").textContent).toBe("Working now");
  expect(screen.getByText("Status unavailable")).toBeTruthy();
});
