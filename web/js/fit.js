// ShannonLab — scale the interface on large viewports.
// SPDX-License-Identifier: MIT OR Apache-2.0
//
// The layout is designed around a ~1920×1000 px viewport (a 24" full-HD monitor). On bigger
// viewports (27"–32" QHD/4K panels at low scaling) the fixed 12 px type and fixed-height rows
// became tiny while the plots stretched out of proportion. Instead, zoom the whole page so it
// keeps the proportions of the reference design; canvases compensate in Cv.resize().
const REF_W = 1920, REF_H = 960, MIN_GAIN = 1.08, MAX_ZOOM = 3;
let current = 1;

export function fitViewport() {
  const z = Math.min(window.innerWidth / REF_W, window.innerHeight / REF_H, MAX_ZOOM);
  const zoom = z >= MIN_GAIN ? Math.round(z * 100) / 100 : 1;
  if (zoom === current) return;
  current = zoom;
  document.body.style.zoom = zoom === 1 ? "" : String(zoom);
}

fitViewport();
window.addEventListener("resize", fitViewport);
