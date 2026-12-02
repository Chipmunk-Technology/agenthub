import { describe, expect, it } from "vitest";
import { artFor } from "@/components/agent-art";

describe("generative agent artwork", () => {
  it("is the same picture for the same id, and a different one for another id", () => {
    expect(artFor("agent-1")).toEqual(artFor("agent-1"));
    expect(artFor("agent-1")).not.toEqual(artFor("agent-2"));
  });

  it("stays inside the canvas and keeps the shapes translucent", () => {
    for (const id of ["a", "b", "c", crypto.randomUUID()]) {
      for (const b of artFor(id).blobs) {
        expect(b.cx).toBeGreaterThanOrEqual(0);
        expect(b.cx).toBeLessThanOrEqual(200);
        expect(b.cy).toBeLessThanOrEqual(120);
        expect(b.opacity).toBeGreaterThan(0.3);
        expect(b.opacity).toBeLessThan(0.8);
      }
    }
  });
});
