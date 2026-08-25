// Guarantees the WCAG 2.5.8 24px minimum tap target for a bare icon/glyph
// button by growing its own box (not a pseudo-element hit-slop), so packed
// into a flex row with a gap it pushes neighbours apart instead of
// overlapping their hit areas.
export const ICON_HIT = "inline-flex size-6 items-center justify-center rounded-md";
