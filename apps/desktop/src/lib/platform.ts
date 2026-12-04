export function isWindowsHost(): boolean {
  return /Windows/i.test(navigator.userAgent);
}
