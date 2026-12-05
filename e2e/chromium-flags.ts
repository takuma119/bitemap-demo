/**
 * Chromium flags for software-rendered WebGL on this VM.
 * Exported so later helpers and specs reuse the same set.
 */
export const chromiumFlags = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
] as const;
