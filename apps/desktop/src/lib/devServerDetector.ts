const PATTERN = /https?:\/\/(localhost|127\.0\.0\.1):\d+/;

export function detectDevServer(text: string): string | null {
  const match = PATTERN.exec(text);
  return match ? match[0] : null;
}
