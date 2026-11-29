import { describe, expect, it } from "vitest";
import { COMPLETION_STATUS_KHR, MAX_WAIT_MS, deferProgramDeletes } from "./programDelete";

function fakeCtx() {
  const ready = new Map<object, boolean>();
  const deleted: object[] = [];
  const ctx = {
    deleteProgram(p: object | null) {
      if (p) deleted.push(p);
    },
    getProgramParameter(p: object, n: number) {
      expect(n).toBe(COMPLETION_STATUS_KHR);
      return ready.get(p) ?? true;
    },
    isProgram: (p: object) => !deleted.includes(p),
    isContextLost: () => false,
  };
  return { ctx, ready, deleted };
}

describe("program deletes wait for their parallel compile (ANGLE 'found a shader name', 2026-11-29)", () => {
  it("deletes a finished program at once", () => {
    const { ctx, deleted } = fakeCtx();
    deferProgramDeletes(ctx as never, () => 0, () => {});
    const p = {};
    ctx.deleteProgram(p as never);
    expect(deleted).toEqual([p]);
  });

  it("holds a program still compiling until it is done, then deletes it", () => {
    const { ctx, ready, deleted } = fakeCtx();
    let t = 0;
    const ticks: Array<() => void> = [];
    deferProgramDeletes(ctx as never, () => t, (f) => ticks.push(f));
    const p = {};
    ready.set(p, false);
    ctx.deleteProgram(p as never);
    expect(deleted).toEqual([]);
    t = 50;
    ticks.shift()!();
    expect(deleted).toEqual([]);
    ready.set(p, true);
    ticks.shift()!();
    expect(deleted).toEqual([p]);
    expect(ticks).toHaveLength(0);
  });

  it("never holds one longer than MAX_WAIT_MS, and the restore lets every held one go", () => {
    const { ctx, ready, deleted } = fakeCtx();
    let t = 0;
    const ticks: Array<() => void> = [];
    const restore = deferProgramDeletes(ctx as never, () => t, (f) => ticks.push(f));
    const a = {}, b = {};
    ready.set(a, false);
    ready.set(b, false);
    ctx.deleteProgram(a as never);
    t = MAX_WAIT_MS + 1;
    ticks.shift()!();
    expect(deleted).toEqual([a]);
    ctx.deleteProgram(b as never);
    restore();
    expect(deleted).toEqual([a, b]);
  });
});
