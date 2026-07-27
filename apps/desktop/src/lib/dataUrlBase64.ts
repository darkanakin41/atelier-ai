// The Rust write commands take the raw base64 payload, not the `data:image/png;base64,`
// wrapper the grab screenshots carry.
export function dataUrlToBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
}
