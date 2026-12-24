import { memo, type FunctionComponent } from "react";

/** Counts every render of `component`, whatever caused it, and keeps its `memo` if it has one. */
export function countRenders<C>(component: C, onRender: () => void): C {
  const memoized = (component as { type?: FunctionComponent<object> }).type;
  const render = memoized ?? (component as FunctionComponent<object>);
  const Counted = (props: object) => {
    onRender();
    return render(props);
  };
  return (memoized ? memo(Counted) : Counted) as C;
}
