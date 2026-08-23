import { vi } from "vitest";

type VirtualizerOptions = { count: number; estimateSize: (index: number) => number };

// Shared across every `useVirtualizer` call so a test can assert on it
// directly (e.g. that a row's ref actually reached measureElement).
export const measureElementMock = vi.fn();

// jsdom reports a 0×0 layout, so @tanstack/react-virtual computes an empty
// visible range. Use as `vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: mockUseVirtualizer }))`
// to render every item unconditionally instead.
export function mockUseVirtualizer({ count, estimateSize }: VirtualizerOptions) {
  let offset = 0;
  const items = Array.from({ length: count }, (_, index) => {
    const size = estimateSize(index);
    const item = { key: index, index, start: offset, size };
    offset += size;
    return item;
  });
  return {
    getTotalSize: () => offset,
    getVirtualItems: () => items,
    scrollToIndex: vi.fn(),
    measureElement: measureElementMock,
  };
}
