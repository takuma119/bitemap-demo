BiteMap v5 reference shots

Frozen time: 2026-12-07T12:08:00+08:00 (a Monday), frozen with Playwright's fake clock.
Seed: 1 (mulberry32, replacing Math.random before any prototype script runs).
Fonts: @fontsource Huninn 400 and Noto Sans TC 400/500/700, served locally through
the harness's /__fonts route; the Google Fonts CSS is fulfilled from those files.
Captured at 394x853 CSS px, deviceScaleFactor 2 -> 788x1706 PNGs.

Commands:
  pnpm shots:v5                     regenerate every reference shot
  pnpm shots:v5 --check             recapture to a temp dir and compare decoded pixels
  pnpm shots:v5 --only meal,map-home   debug a subset

Naming: <id>.<theme>.png, for 46 screens x {light, dark} = 92 PNGs.
The prototype registers 46 ids: the 45 app screens (including stamp-dry) plus
the dev-only colours design-system page.

Comparison: a pixel counts as different only when one of its channels differs
by more than 8 (out of 255). Exact equality is the target, but Chromium's
software rasterizer can shift anti-aliased edges by 1 LSB between processes;
those sub-threshold pixels are reported separately and do not fail --check.

Creature SVGs animate on an internal timeline that the fake clock cannot
reach, so the harness server injects
  <style>*,*::before,*::after{animation-play-state:paused!important}</style>
right after each <svg> tag under assets/. Paused from creation, every creature
sits at currentTime 0 with its own animation-delay honoured. The files on disk
are untouched; opening the prototype with "python3 -m http.server" still
animates the creatures.
