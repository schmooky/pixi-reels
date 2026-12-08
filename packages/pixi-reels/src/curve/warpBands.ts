/** The two projections a warp reads off a `ReelCurve`, plus where it converges. */
export interface WarpProjection {
  /** Where a flat reel-local main coordinate lands on the drum. Rising. */
  mapMain(main: number): number;
  /** How much smaller the drum draws whatever sits at `main`. */
  scaleAt(main: number): number;
  /** Reel-local cross coordinate the perspective converges on. */
  readonly focusCross: number;
}

/**
 * One slice of the warp: a band of the flat reel texture and where it lands.
 * Source and destination are in device pixels of their own canvas. The
 * destination's main edges are whole pixels, so two neighbouring bands meet on
 * a pixel boundary and no seam shows between them.
 */
export interface WarpBand {
  /** Source band along the travel axis: start and length. */
  srcMain: number;
  srcLength: number;
  /** Destination band along the travel axis: start and length, whole pixels. */
  dstMain: number;
  dstLength: number;
  /** Where the source's cross origin lands at the band's leading edge. */
  dstCross: number;
  /** Cross scale of the band: the drum's perspective at its middle. */
  scale: number;
  /** Cross drift per destination pixel of travel: the band leans toward the focus. */
  shear: number;
}

export interface WarpPlan {
  bands: WarpBand[];
  /** Where the output canvas sits, reel-local and in screen units (not pixels). */
  originMain: number;
  originCross: number;
  /** Output canvas size in device pixels. */
  pixelMain: number;
  pixelCross: number;
}

export interface WarpPlanOptions {
  curve: WarpProjection;
  /** Flat texture extent along the travel axis, screen units, margins included. */
  main: number;
  /** Flat texture extent across it, bleed included. */
  cross: number;
  /** Buffer slack the texture carries before the window, along the travel axis. */
  margin: number;
  /** Slack it carries across the strip, each side. */
  bleed: number;
  /** Device pixels per screen unit. */
  resolution: number;
  /** Thickest a band may be, in device pixels. */
  band: number;
  /**
   * How far, in device pixels, the edge of the strip may drift across one
   * band before the band is split. A band has one scale; where the drum's
   * scale changes fast (the rim of a tight curve), thinner bands keep the
   * silhouette smooth. Default 0.5.
   */
  tolerance?: number;
}

/**
 * Cut a curved reel into bands a 2D canvas can draw.
 *
 * The drum projection is separable: a point's main coordinate decides where
 * it lands along the strip and how far the perspective pulls it toward the
 * focus. So a thin band across the strip is, to a fraction of a pixel, an
 * affine image of the flat texture: squeezed along the travel axis, scaled
 * across it, and leaning by the change of that scale over its thickness.
 * `drawImage` under a transform draws exactly that.
 *
 * Bands are laid out on the destination's pixel rows and the source rows are
 * found by inverting `mapMain`, so they tile the output with no gap and no
 * overlap. A band whose scale changes too much from one edge to the other is
 * halved, down to a single row. Pure: no canvas, no PixiJS.
 */
export function planWarpBands(options: WarpPlanOptions): WarpPlan {
  const { curve, main, cross, margin, bleed, resolution } = options;
  const band = Math.max(1, Math.round(options.band));
  // Reel-local range the texture covers.
  const from = -margin;
  const to = main - margin;
  const focus = curve.focusCross;
  // Reel-local cross of the texture's two edges, and of its centreline: the
  // line every band is pinned to, so bands stay joined where the art is.
  const near = 0 - bleed;
  const far = cross - bleed;
  const centre = (near + far) / 2;
  const project = (crossAt: number, scale: number): number => focus + (crossAt - focus) * scale;

  const mappedFrom = curve.mapMain(from);
  const mappedTo = curve.mapMain(to);
  const originMain = Math.floor(mappedFrom * resolution) / resolution;
  const pixelMain = Math.max(1, Math.ceil((mappedTo - originMain) * resolution));

  // Flat main coordinate drawn at destination pixel row `row`.
  const sourceAt = (row: number): number =>
    invert(curve, originMain + row / resolution, from, to);

  // First pass: the rows where one band ends and the next begins, with the
  // scale there. Start `band` rows apart, then halve any band over which the
  // strip's edge would drift more than the tolerance.
  interface Edge { row: number; source: number; scale: number }
  const edgeAt = (row: number): Edge => {
    const source = sourceAt(row);
    return { row, source, scale: curve.scaleAt(source) };
  };
  const reach = ((far - near) / 2) * resolution;
  const tolerance = options.tolerance ?? 0.5;
  const edges: Edge[] = [edgeAt(0)];
  const extend = (to: Edge): void => {
    const from = edges[edges.length - 1];
    if (to.row - from.row > 1 && Math.abs(to.scale - from.scale) * reach > tolerance) {
      extend(edgeAt(from.row + Math.floor((to.row - from.row) / 2)));
      extend(to);
      return;
    }
    edges.push(to);
  };
  for (let row = band; row < pixelMain; row += band) extend(edgeAt(row));
  extend(edgeAt(pixelMain));

  // How far the output reaches across the strip. A focus outside the reel
  // pulls bands past the texture's own box.
  let minCross = near;
  let maxCross = far;
  for (const edge of edges) {
    minCross = Math.min(minCross, project(near, edge.scale), project(far, edge.scale));
    maxCross = Math.max(maxCross, project(near, edge.scale), project(far, edge.scale));
  }
  const originCross = Math.floor(minCross * resolution) / resolution;
  const pixelCross = Math.max(1, Math.ceil((maxCross - originCross) * resolution));

  const bands: WarpBand[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const a = edges[i];
    const b = edges[i + 1];
    const srcLength = (b.source - a.source) * resolution;
    const dstLength = b.row - a.row;
    if (srcLength <= 0 || dstLength <= 0) continue;
    const scale = curve.scaleAt((a.source + b.source) / 2);
    // Pin the centreline to its exact landing at both edges of the band; the
    // texture's cross origin sits half a (scaled) texture before it.
    const centreA = (project(centre, a.scale) - originCross) * resolution;
    const centreB = (project(centre, b.scale) - originCross) * resolution;
    const half = ((far - near) / 2) * scale * resolution;
    bands.push({
      srcMain: (a.source - from) * resolution,
      srcLength,
      dstMain: a.row,
      dstLength,
      dstCross: centreA - half,
      scale,
      shear: (centreB - centreA) / dstLength,
    });
  }
  return { bands, originMain, originCross, pixelMain, pixelCross };
}

/** The flat main coordinate `mapMain` sends to `target`, by bisection. */
function invert(curve: WarpProjection, target: number, from: number, to: number): number {
  if (target <= curve.mapMain(from)) return from;
  if (target >= curve.mapMain(to)) return to;
  let low = from;
  let high = to;
  // 32 halvings of a reel a few thousand pixels long is far below a pixel.
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2;
    if (curve.mapMain(mid) < target) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}
