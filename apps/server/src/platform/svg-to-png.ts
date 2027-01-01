// The one door to @resvg/resvg-wasm: an SVG drawn to a PNG in the Worker. Its wasm is compiled with the Worker's code
// (Workers can't compile wasm from bytes at run time) and started once per isolate, on the first image.
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";

let started: Promise<void> | null = null;

/** The SVG as a PNG at its own size, its text set in `fonts` (TrueType files) only: no system fonts in a Worker. */
export async function svgToPng(svg: string, fonts: Uint8Array[]): Promise<Uint8Array> {
  started ??= initWasm(resvgWasm);
  await started;
  const resvg = new Resvg(svg, { font: { fontBuffers: fonts } });
  const image = resvg.render();
  try {
    return image.asPng();
  } finally {
    image.free();
    resvg.free();
  }
}
