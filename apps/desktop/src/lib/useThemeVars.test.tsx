import { describe, it, expect, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useThemeVars } from "./useThemeVars";
import { useSettings } from "@/store/settings";

const BASE_VARS = ["--theme-bg", "--theme-fg", "--theme-accent", "--theme-green", "--theme-blue"];

afterEach(() => {
  const root = document.documentElement;
  root.classList.remove("themed", "light", "dark");
  BASE_VARS.forEach((k) => root.style.removeProperty(k));
  useSettings.setState({ terminalTheme: "atelier-dark" });
});

describe("useThemeVars", () => {
  it("leaves the app unthemed for the default theme", () => {
    useSettings.setState({ terminalTheme: "atelier-dark" });
    renderHook(() => useThemeVars());
    const root = document.documentElement;
    expect(root.classList.contains("themed")).toBe(false);
    expect(root.style.getPropertyValue("--theme-bg")).toBe("");
  });

  it("sets the base vars and the themed class for a non-default theme", () => {
    useSettings.setState({ terminalTheme: "matrix" });
    renderHook(() => useThemeVars());
    const root = document.documentElement;
    expect(root.classList.contains("themed")).toBe(true);
    expect(root.style.getPropertyValue("--theme-bg")).toBe("#000000");
    expect(root.style.getPropertyValue("--theme-accent")).toBe("#00ff41"); // matrix cursor
  });

  it("clears theming when switching back to the default", () => {
    useSettings.setState({ terminalTheme: "matrix" });
    renderHook(() => useThemeVars());
    expect(document.documentElement.classList.contains("themed")).toBe(true);

    act(() => useSettings.setState({ terminalTheme: "atelier-dark" }));
    expect(document.documentElement.classList.contains("themed")).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--theme-bg")).toBe("");
  });

  it("overwrites all base vars when switching between two non-default themes", () => {
    useSettings.setState({ terminalTheme: "matrix" });
    renderHook(() => useThemeVars());
    act(() => useSettings.setState({ terminalTheme: "tokyo-night" }));
    const root = document.documentElement;
    expect(root.classList.contains("themed")).toBe(true);
    expect(root.style.getPropertyValue("--theme-bg")).toBe("#1a1b26"); // tokyo-night bg
    expect(root.style.getPropertyValue("--theme-accent")).toBe("#7aa2f7"); // tokyo-night accent
  });

  it("treats an unknown persisted id as unthemed (resolves to default)", () => {
    useSettings.setState({ terminalTheme: "does-not-exist" });
    renderHook(() => useThemeVars());
    expect(document.documentElement.classList.contains("themed")).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--theme-bg")).toBe("");
  });

  it("swaps .dark for .light under a light theme, and back for a dark one", () => {
    useSettings.setState({ terminalTheme: "atelier-light" });
    renderHook(() => useThemeVars());
    const root = document.documentElement;
    expect(root.classList.contains("themed")).toBe(true);
    expect(root.classList.contains("light")).toBe(true);
    expect(root.classList.contains("dark")).toBe(false);

    act(() => useSettings.setState({ terminalTheme: "atelier-dark" }));
    expect(root.classList.contains("light")).toBe(false);
    expect(root.classList.contains("dark")).toBe(true);
  });
});
