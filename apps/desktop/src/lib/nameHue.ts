import { quantizeHue } from "@/lib/quantizeHue";

export function hueForName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return quantizeHue(hash);
}
