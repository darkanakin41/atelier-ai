import { describe, it, expect } from "vitest";
import { bumpRecency, evictBeyondCap } from "./lruOrder";

describe("bumpRecency", () => {
  it("prepends a new key as most-recently-used", () => {
    expect(bumpRecency(["b", "a"], "c")).toEqual(["c", "b", "a"]);
  });

  it("moves an existing key to the front without duplicating it", () => {
    expect(bumpRecency(["c", "b", "a"], "a")).toEqual(["a", "c", "b"]);
  });

  it("leaves the ordering unchanged when bumping the current head", () => {
    expect(bumpRecency(["a", "b"], "a")).toEqual(["a", "b"]);
  });

  it("does not mutate the input", () => {
    const order = ["a", "b"];
    bumpRecency(order, "c");
    expect(order).toEqual(["a", "b"]);
  });
});

describe("evictBeyondCap", () => {
  it("keeps everything and evicts nothing within the cap", () => {
    expect(evictBeyondCap(["b", "a"], 2)).toEqual({ kept: ["b", "a"], evicted: [] });
  });

  it("evicts the least-recently-used tail beyond the cap", () => {
    expect(evictBeyondCap(["d", "c", "b", "a"], 2)).toEqual({ kept: ["d", "c"], evicted: ["b", "a"] });
  });

  it("evicts the single overflow key at cap+1", () => {
    expect(evictBeyondCap(["c", "b", "a"], 2)).toEqual({ kept: ["c", "b"], evicted: ["a"] });
  });
});

describe("bumpRecency + evictBeyondCap (LRU cap-and-evict)", () => {
  it("evicts the oldest key once a fresh key pushes past the cap", () => {
    let order: string[] = [];
    const evicted: string[] = [];
    for (const key of ["a", "b", "c"]) {
      const r = evictBeyondCap(bumpRecency(order, key), 2);
      order = r.kept;
      evicted.push(...r.evicted);
    }
    expect(order).toEqual(["c", "b"]);
    expect(evicted).toEqual(["a"]);
  });

  it("a revisited key is not the one evicted when a new key overflows the cap", () => {
    let order = ["b", "a"]; // a is least-recently-used
    order = evictBeyondCap(bumpRecency(order, "a"), 2).kept; // revisit a → [a, b]
    const r = evictBeyondCap(bumpRecency(order, "c"), 2); // add c → [c, a], evict b
    expect(r.kept).toEqual(["c", "a"]);
    expect(r.evicted).toEqual(["b"]);
  });

  it("keeps distinct keys under the cap without eviction", () => {
    let order: string[] = [];
    for (const key of ["a", "b"]) order = evictBeyondCap(bumpRecency(order, key), 3).kept;
    expect(order).toEqual(["b", "a"]);
  });
});
