// Splits a drizzle SQL object's queryChunks into its static text (from
// {value: [str, ...]}-shaped chunks) and its bound parameter values (plain
// strings/values interpolated via the sql`` template), so tests can assert
// on structure instead of coercing the SQL object with String(sqlArg).
export function flattenSqlQueryChunks(sqlArg: { queryChunks: unknown[] }): { text: string; params: unknown[] } {
  let text = "";
  const params: unknown[] = [];
  for (const chunk of sqlArg.queryChunks) {
    if (chunk && typeof chunk === "object" && Array.isArray((chunk as { value?: unknown[] }).value)) {
      text += (chunk as { value: unknown[] }).value.join("");
    } else {
      params.push(chunk);
    }
  }
  return { text, params };
}
