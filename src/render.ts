// SVG to PNG with resvg compiled to WebAssembly, so the same renderer runs in Node and on
// Cloudflare Workers. Fonts are bundled (Syne and Onest), never loaded from the system.
import { initWasm, Resvg } from "@resvg/resvg-wasm";

export type Png = (svg: string, width: number) => Promise<Uint8Array>;

export function makeRenderer(load: () => Promise<{ wasm: unknown; fonts: Uint8Array[] }>): Png {
  let fonts: Uint8Array[] = [];
  let ready: Promise<void> | undefined;
  const init = () =>
    (ready ??= load().then(async (x) => {
      await initWasm(x.wasm as Parameters<typeof initWasm>[0]);
      fonts = x.fonts;
    }));
  return async (svg, width) => {
    await init();
    const r = new Resvg(svg, { fitTo: { mode: "width", value: Math.round(width) }, font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Onest" } });
    return r.render().asPng();
  };
}
