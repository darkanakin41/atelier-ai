// Pure state machine for the terminal's keyboard copy mode, over an abstract
// viewport grid. `xtermSelectArgs` is the only coordinate bridge to xterm.
export type Cell = { row: number; col: number };
export type Grid = { rows: number; cols: number };

export type CopyModeState = {
  active: boolean;
  cursor: Cell;
  anchor: Cell | null;
};

export type CopyAction =
  | "left"
  | "right"
  | "up"
  | "down"
  | "top"
  | "bottom"
  | "lineStart"
  | "lineEnd"
  | "toggleVisual"
  | "yank"
  | "exit";

export type CopyResult = { state: CopyModeState; yank: boolean; exit: boolean };

export const INACTIVE: CopyModeState = {
  active: false,
  cursor: { row: 0, col: 0 },
  anchor: null,
};

export function enterCopyMode(grid: Grid): CopyModeState {
  return { active: true, cursor: { row: grid.rows - 1, col: 0 }, anchor: null };
}

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

const clampCell = (cell: Cell, grid: Grid): Cell => ({
  row: clamp(cell.row, grid.rows - 1),
  col: clamp(cell.col, grid.cols - 1),
});

export function reduceCopyMode(state: CopyModeState, action: CopyAction, grid: Grid): CopyResult {
  const still = (cursor: Cell): CopyResult => ({
    state: { ...state, cursor },
    yank: false,
    exit: false,
  });
  // Re-clamp both axes every action so a viewport resize can't leave a stale
  // out-of-bounds cursor.
  const { row, col } = clampCell(state.cursor, grid);
  const maxRow = grid.rows - 1;
  const maxCol = grid.cols - 1;

  switch (action) {
    case "left":
      return still({ row, col: clamp(col - 1, maxCol) });
    case "right":
      return still({ row, col: clamp(col + 1, maxCol) });
    case "up":
      return still({ row: clamp(row - 1, maxRow), col });
    case "down":
      return still({ row: clamp(row + 1, maxRow), col });
    case "top":
      return still({ row: 0, col });
    case "bottom":
      return still({ row: maxRow, col });
    case "lineStart":
      return still({ row, col: 0 });
    case "lineEnd":
      return still({ row, col: maxCol });
    case "toggleVisual":
      return {
        state: { ...state, anchor: state.anchor ? null : { ...state.cursor } },
        yank: false,
        exit: false,
      };
    case "yank":
      return { state: INACTIVE, yank: true, exit: true };
    case "exit":
      return { state: INACTIVE, yank: false, exit: true };
  }
}

export function mapCopyKey(key: string): CopyAction | null {
  switch (key) {
    case "h":
    case "ArrowLeft":
      return "left";
    case "l":
    case "ArrowRight":
      return "right";
    case "k":
    case "ArrowUp":
      return "up";
    case "j":
    case "ArrowDown":
      return "down";
    case "g":
      return "top";
    case "G":
      return "bottom";
    case "0":
      return "lineStart";
    case "$":
      return "lineEnd";
    case "v":
      return "toggleVisual";
    case "y":
      return "yank";
    case "Escape":
    case "q":
      return "exit";
    default:
      return null;
  }
}

export function selectionRange(
  state: CopyModeState,
  grid: Grid,
): { startRow: number; startCol: number; length: number } {
  const b = clampCell(state.cursor, grid);
  const a = state.anchor ? clampCell(state.anchor, grid) : b;
  const aIndex = a.row * grid.cols + a.col;
  const bIndex = b.row * grid.cols + b.col;
  const [start, end] = aIndex <= bIndex ? [a, b] : [b, a];
  const length = (end.row - start.row) * grid.cols + (end.col - start.col) + 1;
  return { startRow: start.row, startCol: start.col, length };
}

// Bridge to xterm: absolute select() args for the current selection, given the
// buffer's viewport top (term.buffer.active.baseY).
export function xtermSelectArgs(
  state: CopyModeState,
  grid: Grid,
  baseY: number,
): { col: number; row: number; length: number } {
  const { startRow, startCol, length } = selectionRange(state, grid);
  return { col: startCol, row: baseY + startRow, length };
}
