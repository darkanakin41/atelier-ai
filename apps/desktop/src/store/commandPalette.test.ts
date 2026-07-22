import { describe, it, expect, beforeEach } from "vitest";
import { useCommandPaletteStore } from "./commandPalette";

describe("useCommandPaletteStore", () => {
  beforeEach(() => {
    useCommandPaletteStore.setState({ isOpen: false });
  });

  it("defaults to closed", () => {
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it("setOpen(true) marks the palette as open", () => {
    useCommandPaletteStore.getState().setOpen(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it("setOpen(false) marks the palette as closed", () => {
    useCommandPaletteStore.getState().setOpen(true);
    useCommandPaletteStore.getState().setOpen(false);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });
});
