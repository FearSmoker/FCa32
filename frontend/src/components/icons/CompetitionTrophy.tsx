import { useEffect, useRef, type ComponentType, type SVGProps } from 'react';
import type { CompetitionTab } from '../../types/game';

type TrophyProps = SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number };
type Point = [number, number];
type SampledPath = { pts: Point[]; closed: boolean };
type AlignedPath = { from: Point[]; to: Point[]; closePath: boolean };

const SVG_NS = 'http://www.w3.org/2000/svg';
const MORPH_SAMPLES = 64;
const MORPH_MS = 700;
const HOLD_MS = 1300;

// Trophy silhouettes and path alignment from the supplied competition artwork.
function getBaseSvgProps(size: number, strokeWidth: number, className: string): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: "0 0 100 100",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    className,
  };
}

/* ============================================================================
   1. STATIC COMPETITION TROPHIES (WORLD CUP, UCL, EURO, COPA AMÉRICA)
   ============================================================================ */

/**
 * FIFA World Cup Trophy — Pure Outline SVG (Static)
 */
function WorldCupTrophy({
  size = 64,
  strokeWidth = 2.6,
  className = "",
  ...rest
}: TrophyProps) {
  return (
    <svg
      {...getBaseSvgProps(size, strokeWidth, className)}
      aria-label="FIFA World Cup"
      role="img"
      {...rest}
    >
      {/* Full circular globe nestled cleanly between the raised arms */}
      <circle cx="50" cy="22" r="12.2" />

      {/* World continent contours anchored cleanly to globe rim */}
      <path d="M 40.2 14.7 C 43.6 14.6, 46.5 16.6, 45.6 19.8 C 44.8 22.2, 42.6 23, 44 25.4 C 45.4 27.6, 47.8 28.8, 46.8 32" />
      <path d="M 58.9 13.6 C 54.8 14.2, 52 16.4, 53.2 19.4 C 54.2 21.8, 58 21.8, 58.3 25 C 58.6 28, 55.4 30.2, 53.4 31.6" />

      {/* Outer silhouette: cupped hands around globe tapering smoothly to slender waist */}
      <path d="M 38 19.6 C 34.2 20.2, 32.8 24.2, 34.4 30 C 36.8 38.7, 40.8 52, 41.8 66 C 42.3 72, 41.2 76.2, 39.2 79.5" />
      <path d="M 62 19.6 C 65.8 20.2, 67.2 24.2, 65.6 30 C 63.2 38.7, 59.2 52, 58.2 66 C 57.7 72, 58.8 76.2, 60.8 79.5" />

      {/* Primary foreground 3D spiral figure sweeping from right cradle to lower-left waist */}
      <path d="M 59 30.2 C 54.5 40.5, 45.8 53.5, 41.7 72.4" />
      <path d="M 63.6 37.3 C 58.2 49, 50.8 62, 46.5 80.6" />

      {/* Secondary figure tucking cleanly behind the foreground sweep and emerging lower-right */}
      <path d="M 41 30.2 C 44 36.2, 47.8 41.2, 51.4 45.6" />
      <path d="M 36.4 37.3 C 40.5 42.8, 44.5 47.8, 48.3 52.3" />
      <path d="M 53.9 58 C 55.2 64.5, 55.6 72, 55.4 80.5" />

      {/* Conical dual-malachite banded base */}
      <path d="M 39.2 79.5 C 44.5 81.2, 55.5 81.2, 60.8 79.5" />
      <path d="M 39.2 79.5 L 35.2 89.2 C 35.2 91.4, 41.8 92.5, 50 92.5 C 58.2 92.5, 64.8 91.4, 64.8 89.2 L 60.8 79.5" />
      <path d="M 37.7 83.2 C 43.8 84.9, 56.2 84.9, 62.3 83.2" />
      <path d="M 36.2 86.8 C 43.2 88.6, 56.8 88.6, 63.8 86.8" />
    </svg>
  );
}

/**
 * UEFA Champions League Trophy — Pure Outline SVG (Static)
 */
function ChampionsLeagueTrophy({
  size = 64,
  strokeWidth = 2.6,
  className = "",
  ...rest
}: TrophyProps) {
  return (
    <svg
      {...getBaseSvgProps(size, strokeWidth, className)}
      aria-label="UEFA Champions League"
      role="img"
      {...rest}
    >
      {/* Rim & collar */}
      <path d="M 32 18 L 68 18 L 66.5 23 L 33.5 23 Z" />
      <path d="M 33.5 23 L 30.5 28 L 69.5 28 L 66.5 23" />

      {/* Tapered amphora body & emblem */}
      <path d="M 30.5 28 C 29.5 44, 34 62, 41.5 76 L 58.5 76 C 66 62, 70.5 44, 69.5 28" />
      <circle cx="50" cy="40" r="4.2" />
      <path d="M 42 50 L 58 50" />

      {/* Double-lined "Big Ears" handles */}
      <path d="M 32 22 C 29 8, 13 6, 12.5 20 C 12 36, 22 57, 39.5 72" />
      <path d="M 31 27 C 27 14, 17.5 13, 17 22 C 16.5 34, 24 51, 37.5 66" />
      <path d="M 68 22 C 71 8, 87 6, 87.5 20 C 88 36, 78 57, 60.5 72" />
      <path d="M 69 27 C 73 14, 82.5 13, 83 22 C 83.5 34, 76 51, 62.5 66" />

      {/* Stepped pedestal base */}
      <path d="M 41.5 76 L 39.5 81 L 60.5 81 L 58.5 76" />
      <path d="M 39.5 81 C 36 84, 33 86, 33 89.5 C 33 91.5, 41 92.5, 50 92.5 C 59 92.5, 67 91.5, 67 89.5 C 67 86, 64 84, 60.5 81" />
      <path d="M 33.5 88.5 C 41 89.8, 59 89.8, 66.5 88.5" />
    </svg>
  );
}

/**
 * UEFA Euro (Henri Delaunay) Trophy — Pure Outline SVG (Static)
 */
function EuroTrophy({
  size = 64,
  strokeWidth = 2.6,
  className = "",
  ...rest
}: TrophyProps) {
  return (
    <svg
      {...getBaseSvgProps(size, strokeWidth, className)}
      aria-label="UEFA Euro"
      role="img"
      {...rest}
    >
      {/* Flared mouth & neck */}
      <path d="M 33 11 L 67 11 C 67 14.5, 63 16, 61 17 L 39 17 C 37 16, 33 14.5, 33 11 Z" />
      <path d="M 35 14 L 65 14" />
      <path d="M 39 17 L 39 29" />
      <path d="M 61 17 L 61 29" />
      <path d="M 36 29 L 64 29" />

      {/* Small tucked handles */}
      <path d="M 39 20 C 29 18, 27 28, 31 33" />
      <path d="M 39 23.5 C 33 22.5, 32 27.5, 34 30.5" />
      <path d="M 61 20 C 71 18, 73 28, 69 33" />
      <path d="M 61 23.5 C 67 22.5, 68 27.5, 66 30.5" />

      {/* Urn body & crest */}
      <path d="M 36 29 C 28 31, 27 38, 27.5 49 C 28 62, 34 71, 41 78 L 59 78 C 66 71, 72 62, 72.5 49 C 73 38, 72 31, 64 29" />
      <circle cx="50" cy="41" r="4" />
      <path d="M 43 50 L 57 50" />

      {/* Flared pedestal base */}
      <path d="M 41 78 L 39 83 L 61 83 L 59 78" />
      <path d="M 39 83 L 33 89 C 33 91, 41 92, 50 92 C 59 92, 67 91, 67 89 L 61 83" />
      <path d="M 34 89 C 42 90, 58 90, 66 89" />
    </svg>
  );
}

/**
 * Copa América Trophy — Pure Outline SVG (Static)
 */
function CopaAmericaTrophy({
  size = 64,
  strokeWidth = 2.6,
  className = "",
  ...rest
}: TrophyProps) {
  return (
    <svg
      {...getBaseSvgProps(size, strokeWidth, className)}
      aria-label="Copa América"
      role="img"
      {...rest}
    >
      {/* Flared rim & short neck */}
      <path d="M 36 10 L 64 10 C 64 13, 61.5 14.5, 59.5 16 L 40.5 16 C 38.5 14.5, 36 13, 36 10 Z" />
      <path d="M 40.5 16 C 40.5 19, 39 21, 36 23 L 64 23 C 61 21, 59.5 19, 59.5 16" />

      {/* Handleless chalice urn & stem */}
      <path d="M 36 23 C 33 24.5, 32.5 27, 33.5 29 L 66.5 29 C 67.5 27, 67 24.5, 64 23" />
      <path d="M 33.5 29 C 33 41, 37.5 50, 44 55 L 56 55 C 62.5 50, 67 41, 66.5 29" />
      <path d="M 44 55 C 44 59, 40 61, 36 63 L 64 63 C 60 61, 56 59, 56 55" />

      {/* Two-tier wooden plinth with winner plaques */}
      <path d="M 33 63 L 67 63 L 69 76 L 31 76 Z" />
      <ellipse cx="40" cy="69.5" rx="2.6" ry="1.9" />
      <ellipse cx="50" cy="69.5" rx="2.6" ry="1.9" />
      <ellipse cx="60" cy="69.5" rx="2.6" ry="1.9" />

      <path d="M 28 76 L 72 76 L 75 88 L 25 88 Z" />
      <ellipse cx="36.5" cy="82" rx="2.4" ry="1.8" />
      <ellipse cx="45.5" cy="82" rx="2.4" ry="1.8" />
      <ellipse cx="54.5" cy="82" rx="2.4" ry="1.8" />
      <ellipse cx="63.5" cy="82" rx="2.4" ry="1.8" />

      <path d="M 23 88 L 77 88 L 77 92 L 23 92 Z" />
    </svg>
  );
}

/* ============================================================================
   2. TOP 5 DOMESTIC LEAGUE TROPHIES (8 ALIGNED CONTINUOUS MORPH SLOTS)
   ============================================================================ */

const domesticTrophies = [
  {
    id: "premier-league",
    name: "Premier League",
    short: "PL",
    paths: [
      // 0: Main tapered cup body
      "M 34 31 C 32 46, 35 64, 42 78 L 58 78 C 65 64, 68 46, 66 31 Z",
      // 1: Royal crown
      "M 36 24 L 32 14 L 40 19 L 44 12 L 50 18 L 56 12 L 60 19 L 68 14 L 64 24 Z",
      // 2: Left handle bracket & outer ribbon
      "M 34 28 L 19 28 L 20 42 L 15 79 L 22 83 L 26 75",
      // 3: Right handle bracket & outer ribbon
      "M 66 28 L 81 28 L 80 42 L 85 79 L 78 83 L 74 75",
      // 4: Left inner ribbon & handle frame
      "M 33 38 L 24 38 L 28 52 L 26 75 L 33 78 L 36 66",
      // 5: Right inner ribbon & handle frame
      "M 67 38 L 76 38 L 72 52 L 74 75 L 67 78 L 64 66",
      // 6: Domed lid & collar
      "M 33 31 C 35 26, 41 24, 50 24 C 59 24, 65 26, 67 31",
      // 7: Stepped pedestal base
      "M 42 78 L 39 83 L 32 88 L 32 92 L 68 92 L 68 88 L 61 83 L 58 78",
    ],
  },
  {
    id: "la-liga",
    name: "LaLiga",
    short: "LL",
    paths: [
      // 0: Wide chalice bowl
      "M 30 17 C 30 38, 36 56, 44 62 L 56 62 C 64 56, 70 38, 70 17 Z",
      // 1: Curved top rim lip
      "M 27 17 C 34 13, 66 13, 73 17",
      // 2: Left outer sweeping handle
      "M 29 20 L 13 20 C 15 39, 24 52, 38 57",
      // 3: Right outer sweeping handle
      "M 71 20 L 87 20 C 85 39, 76 52, 62 57",
      // 4: Left inner handle edge
      "M 29.5 25 L 19 25 C 21 38, 28 48, 36.5 52",
      // 5: Right inner handle edge
      "M 70.5 25 L 81 25 C 79 38, 72 48, 63.5 52",
      // 6: Upper bowl decorative band
      "M 31 27 C 40 29, 60 29, 69 27",
      // 7: Stem & broad two-tier base
      "M 44 62 L 42 70 L 31 74 L 26 83 L 24 91 L 76 91 L 74 83 L 69 74 L 58 70 L 56 62",
    ],
  },
  {
    id: "serie-a",
    name: "Serie A",
    short: "SA",
    paths: [
      // 0: Concave Coppa Campioni d'Italia trumpet funnel & collar
      "M 19 14 C 29 22, 40 36, 42 54 L 40.5 54 L 40.5 67.5 L 59.5 67.5 L 59.5 54 L 58 54 C 60 36, 71 22, 81 14 C 68 17.5, 32 17.5, 19 14 Z",
      // 1: 3D elliptical back rim
      "M 19 14 C 32 10.5, 68 10.5, 81 14",
      // 2: Left curved sculptural flute
      "M 35.5 16.2 C 40.5 26, 44.5 38, 45.5 54.8",
      // 3: Right curved sculptural flute
      "M 64.5 16.2 C 59.5 26, 55.5 38, 54.5 54.8",
      // 4: Lower pedestal band seam
      "M 32 86 L 68 86",
      // 5: Drum engraving accent line
      "M 38 80.5 L 62 80.5",
      // 6: Curved funnel-to-collar seam
      "M 40.5 54 C 46 55.5, 54 55.5, 59.5 54",
      // 7: Thin pin stem & stepped cylindrical drum base
      "M 47.5 67.5 L 47.5 74.5 L 33 74.5 L 32 86 L 29.5 86 L 29 92 L 71 92 L 70.5 86 L 68 86 L 67 74.5 L 52.5 74.5 L 52.5 67.5",
    ],
  },
  {
    id: "bundesliga",
    name: "Bundesliga",
    short: "BL",
    paths: [
      // 0: Outer Meisterschale rim (r=39)
      "M 50 11 A 39 39 0 1 1 49.99 11 Z",
      // 1: Second decorative ring (r=31)
      "M 50 19 A 31 31 0 1 1 49.99 19 Z",
      // 2: Top-left gemstone medallion
      "M 32 28 A 4 4 0 1 1 31.99 28 Z",
      // 3: Top-right gemstone medallion
      "M 68 28 A 4 4 0 1 1 67.99 28 Z",
      // 4: Bottom-left gemstone medallion
      "M 32 64 A 4 4 0 1 1 31.99 64 Z",
      // 5: Bottom-right gemstone medallion
      "M 68 64 A 4 4 0 1 1 67.99 64 Z",
      // 6: Inner engraved ring (r=19.5)
      "M 50 30.5 A 19.5 19.5 0 1 1 49.99 30.5 Z",
      // 7: Center medallion (r=10)
      "M 50 40 A 10 10 0 1 1 49.99 40 Z",
    ],
  },
  {
    id: "ligue-1",
    name: "Ligue 1",
    short: "L1",
    paths: [
      // 0: Sleek tapered V-wings & sculpted foreground center peak
      "M 30 34 L 37.5 72 L 62.5 72 L 70 34 L 62.5 34 L 55.5 68 L 54.5 41 L 50 32 L 45.5 41 L 44.5 68 L 37.5 34 Z",
      // 1: Prominent orb cleanly nestled behind the foreground peak
      "M 46.8 38.3 A 14.2 14.2 0 1 1 53.2 38.3",
      // 2: Left recessed inner collar cradling lower-left of orb
      "M 41 35.5 L 38.9 41 L 45.5 41",
      // 3: Right recessed inner collar cradling lower-right of orb
      "M 59 35.5 L 61.1 41 L 54.5 41",
      // 4: Pedestal upper chamfer step line
      "M 35 77.5 L 65 77.5",
      // 5: Pedestal lower plinth step line
      "M 32 84.5 L 68 84.5",
      // 6: Central 3D architectural ridge down foreground peak
      "M 50 32 L 50 72",
      // 7: Stepped faceted polygonal pedestal silhouette
      "M 37.5 72 L 35 77.5 L 32 80.5 L 32 84.5 L 30 86.5 L 30 91.5 L 70 91.5 L 70 86.5 L 68 84.5 L 68 80.5 L 65 77.5 L 62.5 72",
    ],
  },
];

let cachedSampledLeagues: SampledPath[][] | null = null;
const alignedPairCache = new Map<string, AlignedPath[]>();

function distSq(a: Point[], b: Point[]) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const dx = a[i][0] - b[i][0];
    const dy = a[i][1] - b[i][1];
    sum += dx * dx + dy * dy;
  }
  return sum;
}

/**
 * Cyclically shift (and optionally reverse) a closed point loop.
 */
function shiftLoop(pts: Point[], shift: number, reverse: boolean) {
  const n = pts.length;
  const out: Point[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const idx = reverse ? (shift - i + n) % n : (shift + i) % n;
    out[i] = pts[idx];
  }
  return out;
}

/**
 * Find the starting vertex and winding direction of `loopPts` that minimizes
 * total point travel distance to `targetPts`, preventing bowtie twists.
 */
function findBestLoopMatch(targetPts: Point[], loopPts: Point[]) {
  let best = loopPts;
  let bestCost = Infinity;
  const n = loopPts.length;

  for (let rev = 0; rev < 2; rev++) {
    for (let shift = 0; shift < n; shift++) {
      const candidate = shiftLoop(loopPts, shift, rev === 1);
      const cost = distSq(targetPts, candidate);
      if (cost < bestCost) {
        bestCost = cost;
        best = candidate;
      }
    }
  }
  return best;
}

/**
 * Align any pair of SVG paths (closed/open combinations) so transitions unfold
 * smoothly without sudden seam jumps or inside-out inversions.
 */
function alignPathPair(fromObj: SampledPath, toObj: SampledPath): AlignedPath {
  const a = fromObj.pts;
  const b = toObj.pts;

  // Case 1: Both closed -> align winding & start vertex, keep Z during morph
  if (fromObj.closed && toObj.closed) {
    return {
      from: a,
      to: findBestLoopMatch(a, b),
      closePath: true,
    };
  }

  // Case 2: Both open -> pick forward vs reversed direction
  if (!fromObj.closed && !toObj.closed) {
    const bRev = b.slice().reverse();
    return {
      from: a,
      to: distSq(a, bRev) < distSq(a, b) ? bRev : b,
      closePath: false,
    };
  }

  // Case 3: Closed -> Open -> split closed loop at optimal seam
  if (fromObj.closed && !toObj.closed) {
    const bestA = findBestLoopMatch(b, a);
    return {
      from: bestA.concat([bestA[0]]),
      to: b.concat([b[b.length - 1]]),
      closePath: false,
    };
  }

  // Case 4: Open -> Closed -> fold open path onto optimal closing seam
  const bestB = findBestLoopMatch(a, b);
  return {
    from: a.concat([a[a.length - 1]]),
    to: bestB.concat([bestB[0]]),
    closePath: false,
  };
}

/**
 * Sample every domestic league SVG path into uniform point arrays once per page load.
 */
function getSampledLeagues() {
  if (cachedSampledLeagues || typeof document === "undefined") {
    return cachedSampledLeagues;
  }

  const tempSvg = document.createElementNS(SVG_NS, "svg");
  tempSvg.setAttribute("viewBox", "0 0 100 100");
  tempSvg.style.cssText =
    "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden;";
  document.body.appendChild(tempSvg);

  try {
    cachedSampledLeagues = domesticTrophies.map((league) =>
      league.paths.map((d) => {
        const el = document.createElementNS(SVG_NS, "path");
        el.setAttribute("d", d);
        tempSvg.appendChild(el);

        const len = el.getTotalLength();
        const p0 = el.getPointAtLength(0);
        const pEnd = el.getPointAtLength(len);
        const closed =
          /[zZ]\s*$/.test(d.trim()) ||
          Math.hypot(p0.x - pEnd.x, p0.y - pEnd.y) < 0.5;

        const pts: Point[] = new Array(MORPH_SAMPLES);
        const denom = closed ? MORPH_SAMPLES : MORPH_SAMPLES - 1;
        for (let i = 0; i < MORPH_SAMPLES; i++) {
          const pt = el.getPointAtLength((i / denom) * len);
          pts[i] = [pt.x, pt.y];
        }

        tempSvg.removeChild(el);
        return { pts, closed };
      })
    );
  } catch (err) {
    console.error("DomesticLeagueTrophy: failed to sample SVG paths.", err);
    cachedSampledLeagues = null;
  } finally {
    if (tempSvg.parentNode) {
      tempSvg.parentNode.removeChild(tempSvg);
    }
  }

  return cachedSampledLeagues;
}

/**
 * Retrieve (or compute and cache) aligned morph pairs between any two league indices.
 */
function getAlignedPairs(fromIdx: number, toIdx: number) {
  const key = `${fromIdx}->${toIdx}`;
  const cached = alignedPairCache.get(key);
  if (cached) return cached;

  const sampled = getSampledLeagues();
  if (!sampled) return null;

  const fromSlots = sampled[fromIdx];
  const toSlots = sampled[toIdx];
  const pairs = fromSlots.map((fromSlot, slotIdx) =>
    alignPathPair(fromSlot, toSlots[slotIdx])
  );
  alignedPairCache.set(key, pairs);
  return pairs;
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function interpolateAligned(pair: AlignedPath, t: number) {
  const { from, to, closePath } = pair;
  let d = "";
  for (let i = 0; i < from.length; i++) {
    const x = from[i][0] + (to[i][0] - from[i][0]) * t;
    const y = from[i][1] + (to[i][1] - from[i][1]) * t;
    d += (i === 0 ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2);
  }
  return closePath ? d + "Z" : d;
}

function DomesticLeagueTrophy({ size = 64, strokeWidth = 2.6, className = '', ...props }: TrophyProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const paths = [...svg.querySelectorAll('path')];
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let current = 0;
    let timer = 0;
    let frame = 0;
    let visible = false;

    function setPaths(shapes: string[]) {
      paths.forEach((path, index) => path.setAttribute('d', shapes[index]));
    }

    function stop() {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      setPaths(domesticTrophies[current].paths);
    }

    function schedule() {
      stop();
      if (motion.matches || !visible || document.hidden) return;
      timer = window.setTimeout(() => {
        const next = (current + 1) % domesticTrophies.length;
        const pairs = getAlignedPairs(current, next);
        if (!pairs) return;
        const start = performance.now();
        const paint = (now: number) => {
          const progress = Math.min((now - start) / MORPH_MS, 1);
          if (progress >= 1) {
            current = next;
            schedule();
            return;
          }
          setPaths(pairs.map(pair => interpolateAligned(pair, easeInOutCubic(Math.max(0, progress)))));
          frame = window.requestAnimationFrame(paint);
        };
        frame = window.requestAnimationFrame(paint);
      }, HOLD_MS);
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    observer.observe(svg);
    motion.addEventListener('change', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', schedule);
      document.removeEventListener('visibilitychange', schedule);
      stop();
    };
  }, []);

  return <svg ref={svgRef} {...getBaseSvgProps(size, strokeWidth, className)} {...props}>
    {domesticTrophies[0].paths.map((path, index) => <path key={index} d={path} />)}
  </svg>;
}

const trophyByCompetition = {
  worldcup: WorldCupTrophy,
  ucl: ChampionsLeagueTrophy,
  euro: EuroTrophy,
  copa: CopaAmericaTrophy,
  leagues: DomesticLeagueTrophy,
} satisfies Record<CompetitionTab, ComponentType<TrophyProps>>;

export default function CompetitionTrophy({ competition, ...props }: TrophyProps & { competition: CompetitionTab }) {
  const Trophy = trophyByCompetition[competition];
  return <Trophy {...props} />;
}
