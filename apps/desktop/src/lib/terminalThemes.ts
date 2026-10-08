import type { ITheme } from "@xterm/xterm";

export type TerminalTheme = {
  id: string;
  name: string;
  theme: ITheme;
  // App-chrome accent for the derived app theme. Falls back to the terminal
  // `cursor` color; set explicitly when the cursor is too pale to read as an accent.
  accent?: string;
  appearance?: "light";
};

// A small curated set (not the full upstream catalogue) of well-known palettes.
// The first entry is Atelier's original terminal styling and the default.
export const TERMINAL_THEMES: TerminalTheme[] = [
  {
    id: "atelier-dark",
    name: "Atelier Dark",
    theme: {
      background: "#0a0a0a",
      foreground: "#e5e5e5",
      cursor: "#e5e5e5",
      black: "#1c1c1c",
      red: "#f87171",
      green: "#4ade80",
      yellow: "#facc15",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e5e5e5",
      brightBlack: "#525252",
      brightRed: "#fca5a5",
      brightGreen: "#86efac",
      brightYellow: "#fde047",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#fafafa",
    },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    theme: {
      background: "#1e1e2e",
      foreground: "#cdd6f4",
      cursor: "#f5e0dc",
      black: "#45475a",
      red: "#f38ba8",
      green: "#a6e3a1",
      yellow: "#f9e2af",
      blue: "#89b4fa",
      magenta: "#f5c2e7",
      cyan: "#94e2d5",
      white: "#bac2de",
      brightBlack: "#585b70",
      brightRed: "#f38ba8",
      brightGreen: "#a6e3a1",
      brightYellow: "#f9e2af",
      brightBlue: "#89b4fa",
      brightMagenta: "#f5c2e7",
      brightCyan: "#94e2d5",
      brightWhite: "#a6adc8",
    },
    accent: "#89b4fa",
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    theme: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      cursor: "#c0caf5",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
      brightBlack: "#414868",
      brightRed: "#f7768e",
      brightGreen: "#9ece6a",
      brightYellow: "#e0af68",
      brightBlue: "#7aa2f7",
      brightMagenta: "#bb9af7",
      brightCyan: "#7dcfff",
      brightWhite: "#c0caf5",
    },
    accent: "#7aa2f7",
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    theme: {
      background: "#282828",
      foreground: "#ebdbb2",
      cursor: "#ebdbb2",
      black: "#282828",
      red: "#cc241d",
      green: "#98971a",
      yellow: "#d79921",
      blue: "#458588",
      magenta: "#b16286",
      cyan: "#689d6a",
      white: "#a89984",
      brightBlack: "#928374",
      brightRed: "#fb4934",
      brightGreen: "#b8bb26",
      brightYellow: "#fabd2f",
      brightBlue: "#83a598",
      brightMagenta: "#d3869b",
      brightCyan: "#8ec07c",
      brightWhite: "#ebdbb2",
    },
    accent: "#fabd2f",
  },
  {
    id: "solarized-dark",
    name: "Solarized Dark",
    theme: {
      background: "#002b36",
      foreground: "#839496",
      cursor: "#93a1a1",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#586e75",
      brightRed: "#cb4b16",
      brightGreen: "#586e75",
      brightYellow: "#657b83",
      brightBlue: "#839496",
      brightMagenta: "#6c71c4",
      brightCyan: "#93a1a1",
      brightWhite: "#fdf6e3",
    },
    // Lighter than the palette's #268bd2, which measured 3.77:1 as text on --card
    // and 3.4:1 on --accent; this clears 4.5:1 on both.
    accent: "#51a8e9",
  },
  {
    id: "cyberpunk",
    name: "Cyberpunk",
    theme: {
      background: "#0a0a0f",
      foreground: "#0ff0fc",
      cursor: "#e040fb",
      black: "#12101a",
      red: "#e040fb",
      green: "#00ff9f",
      yellow: "#f6f740",
      blue: "#00b8ff",
      magenta: "#9b30ff",
      cyan: "#0ff0fc",
      white: "#c0c0d8",
      brightBlack: "#3a3a52",
      brightRed: "#ff79c6",
      brightGreen: "#5affc0",
      brightYellow: "#fffa8a",
      brightBlue: "#6fd3ff",
      brightMagenta: "#c77dff",
      brightCyan: "#8bf7ff",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "retrowave",
    name: "Retrowave",
    theme: {
      background: "#1a1a2e",
      foreground: "#f5e6ff",
      cursor: "#ff6ac1",
      black: "#16213e",
      red: "#e94560",
      green: "#3fe0a0",
      yellow: "#ffd866",
      blue: "#5d7bf9",
      magenta: "#ff6ac1",
      cyan: "#36f9f6",
      white: "#d0c8e0",
      brightBlack: "#533483",
      brightRed: "#ff7a8a",
      brightGreen: "#73f7c4",
      brightYellow: "#ffe79a",
      brightBlue: "#8aa0ff",
      brightMagenta: "#ff9ad8",
      brightCyan: "#7afcff",
      brightWhite: "#ffffff",
    },
    // The cursor's #ff6ac1 measured 4.44:1 as text on --accent; same hue, lighter.
    accent: "#ff6fc3",
  },
  {
    id: "forest",
    name: "Forest",
    theme: {
      background: "#1b2a1b",
      foreground: "#cfe8c5",
      cursor: "#a8d5a2",
      black: "#142414",
      red: "#d08770",
      green: "#7cb871",
      yellow: "#dcc46a",
      blue: "#6a9fb5",
      magenta: "#b48ead",
      cyan: "#86c1a6",
      white: "#cfe8c5",
      brightBlack: "#3d6b3d",
      brightRed: "#e0a08a",
      brightGreen: "#a3d59a",
      brightYellow: "#ecd98a",
      brightBlue: "#8fbcd0",
      brightMagenta: "#cba6c5",
      brightCyan: "#a6d8c2",
      brightWhite: "#eef6e8",
    },
  },
  {
    id: "ocean",
    name: "Ocean",
    theme: {
      background: "#0b1a2c",
      foreground: "#cfe8ff",
      cursor: "#64d2ff",
      black: "#091422",
      red: "#ff6b81",
      green: "#4fd6a8",
      yellow: "#ffcf6b",
      blue: "#4facfe",
      magenta: "#a78bfa",
      cyan: "#64d2ff",
      white: "#cfe8ff",
      brightBlack: "#1e5074",
      brightRed: "#ff8a9b",
      brightGreen: "#7ee5c2",
      brightYellow: "#ffdd8f",
      brightBlue: "#7cc4ff",
      brightMagenta: "#c4b0ff",
      brightCyan: "#9be5ff",
      brightWhite: "#eaf6ff",
    },
  },
  {
    id: "matrix",
    name: "Matrix",
    theme: {
      background: "#000000",
      foreground: "#00ff41",
      cursor: "#00ff41",
      black: "#003b00",
      red: "#00c030",
      green: "#00ff41",
      yellow: "#5aff6a",
      blue: "#00a82c",
      magenta: "#33ff7a",
      cyan: "#66ffa0",
      white: "#a8ffb8",
      brightBlack: "#007a1a",
      brightRed: "#22e84a",
      brightGreen: "#66ff7a",
      brightYellow: "#88ff95",
      brightBlue: "#22c84a",
      brightMagenta: "#5aff8a",
      brightCyan: "#99ffc0",
      brightWhite: "#d6ffdd",
    },
  },
  {
    id: "claude",
    name: "Claude",
    theme: {
      background: "#262624",
      foreground: "#f5f4f0",
      cursor: "#c6613f",
      black: "#30302e",
      red: "#c6613f",
      green: "#7d9b6a",
      yellow: "#d6a85b",
      blue: "#6a8fb5",
      magenta: "#a67fae",
      cyan: "#5fa8a0",
      white: "#f5f4f0",
      brightBlack: "#4a4a47",
      brightRed: "#d97a57",
      brightGreen: "#95b382",
      brightYellow: "#e6c07a",
      brightBlue: "#86a8d0",
      brightMagenta: "#c09ac8",
      brightCyan: "#7fc4bb",
      brightWhite: "#fffefb",
    },
    // The cursor's #c6613f measured 3.17:1 as text on --card, and the first
    // lift (#e8805d) still only 3.62:1 on --accent; same hue, lighter again.
    accent: "#ed9c81",
  },
  {
    // Normal ANSI colours clear 5.2:1 on --card (#eeedeb) and the brights 4.6:1
    // on the terminal background, so tool output stays legible in either.
    // `white`/`brightWhite` are dark greys on purpose: CLIs that assume a dark
    // terminal print body text in them, and a true white would vanish here.
    id: "atelier-light",
    name: "Atelier Light",
    appearance: "light",
    theme: {
      background: "#fbfaf8",
      foreground: "#1c1b19",
      cursor: "#b21d36",
      cursorAccent: "#fbfaf8",
      selectionBackground: "#0b5cad38",
      black: "#1c1b19",
      red: "#b91c2c",
      green: "#17703a",
      yellow: "#805a00",
      blue: "#0b5cad",
      magenta: "#8a3ab9",
      cyan: "#0b6680",
      white: "#57534e",
      brightBlack: "#6b6863",
      brightRed: "#cc3030",
      brightGreen: "#1f8240",
      brightYellow: "#8f6500",
      brightBlue: "#2366be",
      brightMagenta: "#9645c4",
      brightCyan: "#0f7590",
      brightWhite: "#44403c",
    },
    // 6.45:1 against the background it also carries as --primary-foreground.
    accent: "#b21d36",
  },
];

// Must stay byte-identical to --font-mono in index.css: when the two drifted,
// every `font-mono` label in the chrome silently fell back to the sans face
// while the terminal kept the real one.
export const TERMINAL_FONT_STACK =
  "'Geist Mono Variable', 'Symbols Nerd Font Mono', ui-monospace, monospace";

export const DEFAULT_TERMINAL_FONT_SIZE = 14;

export const DEFAULT_TERMINAL_THEME = "atelier-dark";

export function getThemeEntry(id: string): TerminalTheme {
  const fallback = TERMINAL_THEMES.find((t) => t.id === DEFAULT_TERMINAL_THEME) ?? TERMINAL_THEMES[0];
  return TERMINAL_THEMES.find((t) => t.id === id) ?? fallback;
}

export const SYSTEM_THEME = "system";
export const LIGHT_THEME = "atelier-light";

export function isLightTheme(entry: TerminalTheme): boolean {
  return entry.appearance === "light";
}

export const DARK_THEMES = TERMINAL_THEMES.filter((t) => !isLightTheme(t));

// "System" swaps between the user's chosen dark theme and the light one as the
// OS colour scheme changes; any other selection is used as-is.
export function resolveThemeId(selected: string, systemDark: string, prefersLight: boolean): string {
  if (selected !== SYSTEM_THEME) return selected;
  return prefersLight ? LIGHT_THEME : systemDark;
}
