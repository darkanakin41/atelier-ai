// The Rust write commands take the raw base64 payload, not the `data:image/png;base64,`
// wrapper the grab screenshots carry.
export function dataUrlToBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
}

// How many bytes the base64 decodes to, without decoding it. The grab sheet needs this to
// size-check a canvas re-encode before anything trusts it, and a PNG that decompresses to a
// huge canvas can produce a data URL far past the budget — decoding it first just to measure
// it would allocate the very blob the check exists to reject.
export function base64ByteLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
