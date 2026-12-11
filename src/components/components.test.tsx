import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { randomRoom } from "../App.tsx";
import { $negotiation, $role, $stats, resetStores } from "../state/stores.ts";
import { JoinForm } from "./JoinForm.tsx";
import { StatsPanel } from "./StatsPanel.tsx";

describe("JoinForm", () => {
  it("shows both errors and does not join until the form is valid", async () => {
    const onJoin = vi.fn();
    render(<JoinForm initialRoom="" onJoin={onJoin} />);
    await userEvent.click(screen.getByRole("button", { name: "Join with camera and mic" }));
    expect(onJoin).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a name.")).toBeInTheDocument();
    expect(screen.getByLabelText("Room")).toHaveAttribute("aria-invalid", "true");

    await userEvent.type(screen.getByLabelText("Your name"), "  Ada ");
    await userEvent.type(screen.getByLabelText("Room"), "Team-Sync");
    await userEvent.click(screen.getByRole("button", { name: "Join with camera and mic" }));
    expect(onJoin).toHaveBeenCalledWith("team-sync", "Ada");
  });

  it("announces a previous error", () => {
    render(<JoinForm initialRoom="room-1" error="This room already has two people in it." onJoin={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("two people");
  });
});

describe("StatsPanel", () => {
  it("renders dashes before stats, then live values", () => {
    resetStores();
    render(<StatsPanel />);
    expect(screen.getByTestId("stat-kbps")).toHaveTextContent("–");
    expect(screen.getByTestId("quality")).toHaveTextContent("unknown");
    act(() => {
      $stats.set({ kbpsIn: 812, lossPercent: 0.4, rttMs: 23, jitterMs: 3, fps: 29.7, resolution: "640×360", route: "host → host", quality: "good" });
      $role.set("polite");
      $negotiation.set({ offers: 2, answers: 1, ignored: 0, rollbacks: 1, iceRestarts: 1 });
    });
    expect(screen.getByTestId("stat-kbps")).toHaveTextContent("812 kbps");
    expect(screen.getByTestId("stat-video")).toHaveTextContent("640×360 @ 30 fps");
    expect(screen.getByTestId("quality")).toHaveTextContent("good");
    expect(screen.getByTestId("negotiation")).toHaveTextContent("Role polite · offers 2 · answers 1 · ignored 0 · rollbacks 1 · ICE restarts 1");
  });
});

describe("randomRoom", () => {
  it("makes ids the server accepts", () => {
    expect(randomRoom(() => 0)).toBe("call-000000");
    expect(randomRoom(() => 0.999999)).toMatch(/^call-[a-z0-9]{6}$/);
  });
});
