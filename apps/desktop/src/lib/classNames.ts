// These two differ by a single ramp step, which has already caused one
// misclassification — pick by role, not by which string looks closer.

// Introduces a subsection and its list or actions. Recedes: it is scaffolding.
export const sectionLabelClass =
  "font-mono text-[9px] uppercase tracking-[0.2em] text-subtle-foreground";

// Labels one control or one value. Brighter: it sits where the eye already is.
export const fieldLabelClass =
  "font-mono text-[9px] tracking-[0.2em] text-muted-foreground uppercase";
