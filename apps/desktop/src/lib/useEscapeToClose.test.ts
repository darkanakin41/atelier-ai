import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useEscapeToClose, isDismissableLayerOpen } from "./useEscapeToClose";

function pressEscape() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
}

function pressOtherKey() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("useEscapeToClose", () => {
  it("calls onClose on Escape", () => {
    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressOtherKey();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("skips closing when a Radix dialog is open", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);

    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("skips closing when a Radix alert dialog (confirm) is open", () => {
    const alertDialog = document.createElement("div");
    alertDialog.setAttribute("role", "alertdialog");
    document.body.appendChild(alertDialog);

    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("skips closing when a Radix popper (select/popover) is open", () => {
    const popper = document.createElement("div");
    popper.setAttribute("data-radix-popper-content-wrapper", "");
    document.body.appendChild(popper);

    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("skips closing when an open menu or listbox has no explicit role selector match", () => {
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.appendChild(menu);

    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does NOT skip closing when the only open popper is a tooltip", () => {
    const popper = document.createElement("div");
    popper.setAttribute("data-radix-popper-content-wrapper", "");
    const tooltipContent = document.createElement("div");
    tooltipContent.setAttribute("data-slot", "tooltip-content");
    popper.appendChild(tooltipContent);
    document.body.appendChild(popper);

    const onClose = vi.fn();
    renderHook(() => useEscapeToClose(onClose));
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops listening after unmount", () => {
    const onClose = vi.fn();
    const { unmount } = renderHook(() => useEscapeToClose(onClose));
    unmount();
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("isDismissableLayerOpen", () => {
  it("returns false with nothing open", () => {
    expect(isDismissableLayerOpen()).toBe(false);
  });

  it("returns true when a listbox is open", () => {
    const listbox = document.createElement("div");
    listbox.setAttribute("role", "listbox");
    document.body.appendChild(listbox);
    expect(isDismissableLayerOpen()).toBe(true);
  });

  it("returns false when the only open popper is a tooltip", () => {
    const popper = document.createElement("div");
    popper.setAttribute("data-radix-popper-content-wrapper", "");
    const tooltipContent = document.createElement("div");
    tooltipContent.setAttribute("data-slot", "tooltip-content");
    popper.appendChild(tooltipContent);
    document.body.appendChild(popper);
    expect(isDismissableLayerOpen()).toBe(false);
  });
});
