import type { Terminal as XTerm } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";

// WebView2 can lose the WebGL context under GPU memory pressure (e.g. a large
// resize when a pane goes fullscreen). Without handling onContextLoss, xterm
// keeps issuing GL calls against the dead context and the renderer crashes.
// Disposing the addon on loss reverts xterm to its DOM renderer instead.
export function attachWebglRenderer(term: XTerm): WebglAddon | null {
  try {
    const addon = new WebglAddon();
    addon.onContextLoss(() => addon.dispose());
    term.loadAddon(addon);
    return addon;
  } catch {
    return null;
  }
}
