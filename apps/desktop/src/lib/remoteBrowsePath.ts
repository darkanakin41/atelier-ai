export type PathSegment = { label: string; path: string };

// Splits a remote browse path into breadcrumb segments, each carrying the
// cumulative path up to (and including) that segment. Handles both
// home-relative ("~/projects/api") and absolute ("/home/user/api") paths —
// the root segment ("~" or "/") is always first and is never itself
// ascendable.
export function buildPathSegments(path: string): PathSegment[] {
  const isHome = path.startsWith("~");
  const rest = path.slice(isHome ? 1 : 0).split("/").filter(Boolean);
  const rootLabel = isHome ? "~" : "/";
  const rootPath = isHome ? "~" : "/";

  const segments: PathSegment[] = [{ label: rootLabel, path: rootPath }];
  let cumulative = rootPath;
  for (const part of rest) {
    cumulative = cumulative === "/" ? `/${part}` : `${cumulative}/${part}`;
    segments.push({ label: part, path: cumulative });
  }
  return segments;
}

export function canAscend(path: string): boolean {
  return buildPathSegments(path).length > 1;
}

export function ascendPath(path: string): string {
  const segments = buildPathSegments(path);
  return segments.length > 1 ? segments[segments.length - 2].path : segments[0].path;
}

export function descendPath(path: string, dir: string): string {
  return path === "/" ? `/${dir}` : `${path.replace(/\/$/, "")}/${dir}`;
}
