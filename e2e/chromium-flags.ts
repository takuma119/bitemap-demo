/**
 * Chromium flags for software-rendered WebGL on this VM.
 * Exported so later helpers and specs reuse the same set.
 */
export const chromiumFlags = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  // Software rasterization on a single thread is deterministic; the GPU raster
  // path produces 1-LSB noise across whole screens, which makes reference-shot
  // checks flaky. Shared so reference and app captures render the same way.
  '--disable-gpu-rasterization',
  '--num-raster-threads=1',
] as const;
