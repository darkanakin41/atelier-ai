// Bounds the number of live WebGL contexts. WebView2/Chromium caps simultaneous
// WebGL contexts (~16); past that, terminals silently fall back to the slow DOM
// renderer or thrash. A pane holds a context only while visible, and at most
// `cap` of them are live at once (LRU by recency for the rare over-cap split).
//
// Pure bookkeeping: the actual addon attach/dispose are injected as callbacks so
// this has no xterm/DOM dependency and is unit-tested in isolation.
import { bumpRecency, evictBeyondCap } from "./lruOrder";

export type RendererSlot = {
  onAcquire: () => void;
  onEvict: () => void;
};

export class RendererPool {
  private readonly slots = new Map<string, RendererSlot>();
  private readonly visible = new Set<string>();
  private readonly active = new Set<string>();
  // Recency, most-recently-used first. Filtered by `visible` to pick winners.
  private order: string[] = [];

  constructor(private readonly cap: number) {}

  register(key: string, slot: RendererSlot): void {
    this.slots.set(key, slot);
  }

  // Teardown: drop the key everywhere without firing onEvict — the terminal is
  // disposing its own addon as it unmounts.
  unregister(key: string): void {
    this.slots.delete(key);
    this.visible.delete(key);
    this.active.delete(key);
    this.order = this.order.filter((k) => k !== key);
    this.reconcile();
  }

  acquire(key: string): void {
    this.visible.add(key);
    this.bump(key);
    this.reconcile();
  }

  release(key: string): void {
    this.visible.delete(key);
    this.reconcile();
  }

  touch(key: string): void {
    this.bump(key);
    this.reconcile();
  }

  private bump(key: string): void {
    this.order = bumpRecency(this.order, key);
  }

  private reconcile(): void {
    const { kept: winners } = evictBeyondCap(this.order.filter((k) => this.visible.has(k)), this.cap);
    const desired = new Set(winners);

    for (const key of Array.from(this.active)) {
      if (!desired.has(key)) {
        this.active.delete(key);
        this.slots.get(key)?.onEvict();
      }
    }
    for (const key of winners) {
      if (!this.active.has(key)) {
        this.active.add(key);
        this.slots.get(key)?.onAcquire();
      }
    }
  }
}
