const MODIFIERS = ["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "NumLock"];

let downCode: string | null = null;
const repeats = new WeakSet<KeyboardEvent>();

export function isModifierKey(e: KeyboardEvent): boolean {
  return MODIFIERS.includes(e.key);
}

/** Whether the key was already down. WebKitGTK stops setting `repeat` once a
 * modifier of the held combination is released, so key releases count too. */
export function isHeldKeyRepeat(e: KeyboardEvent): boolean {
  return e.repeat || repeats.has(e);
}

window.addEventListener(
  "keydown",
  (e) => {
    if (!e.code || isModifierKey(e)) return;
    if (e.code === downCode) repeats.add(e);
    downCode = e.code;
  },
  true,
);
window.addEventListener(
  "keyup",
  (e) => {
    // macOS sends no keyup for a key released while Cmd is down.
    if (e.code === downCode || e.key === "Meta") downCode = null;
  },
  true,
);
window.addEventListener("blur", () => { downCode = null; });
