import { describe, expect, it, vi } from "vitest";

const order: string[] = [];
vi.mock("@/lib/push/drain", () => ({
  kickPush: () => {
    order.push("kick");
    // A drain stuck on a slow provider.
    return new Promise<void>(() => undefined);
  },
}));

const { scheduleJudging } = await import("../lib/cases/schedule");

const settle = () => new Promise((r) => setTimeout(r, 20));

describe("scheduleJudging and the push drain", () => {
  it("starts the drain only after the verdict and the email are done, and never waits for it", async () => {
    order.length = 0;
    scheduleJudging(async () => {
      order.push("verdict");
      await new Promise((r) => setTimeout(r, 5));
      order.push("email");
    });
    await settle();
    expect(order).toEqual(["verdict", "email", "kick"]);
  });

  it("still starts it when the work failed", async () => {
    order.length = 0;
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    scheduleJudging(async () => {
      order.push("verdict");
      throw new Error("judging failed");
    });
    await settle();
    expect(order).toEqual(["verdict", "kick"]);
    err.mockRestore();
  });
});
