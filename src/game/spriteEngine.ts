import { FactionId, UnitRole } from './types';

// Single-angle HD fallback URLs (used for siege trebuchet and fast initial decode)
export const SPRITE_URLS: Record<UnitRole, string> = {
  infantry: '/src/assets/images/sprite_infantry_knight_1797843693854.jpg',
  polearm: '/src/assets/images/sprite_polearm_pikeman_1797843697193.jpg',
  missile: '/src/assets/images/sprite_missile_archer_1797843695211.jpg',
  cavalry: '/src/assets/images/sprite_cavalry_knight_1797843696723.jpg',
  horse_archer: '/src/assets/images/sprite_horse_archer_1797843697916.jpg',
  siege: '/src/assets/images/photo_trebuchet_hd_1797848133909.jpg',
};

// 5-angle horizontal photorealistic UE5 turnaround sheets (N, NE, E, SE, S -> mirrored for ALL 8 compass directions!)
export interface DirectionSheetSpec {
  url: string;
  maxWidth: number;
  cellMaxDim: number;
  flipIndices?: number[]; // normalize orientation so all 5 face clockwise N->NE->E->SE->S
  preserveDarkGreen?: boolean; // archers wear olive/moss wool cloaks
  recolorCloth?: boolean; // shift muted burgundy wool surcoat/barding to true faction color
  forceEqualFifths?: boolean; // use valley-refined vertical slicing when mounts/lances kiss tightly
}

export const DIRECTION_SHEET_SPECS: Partial<Record<UnitRole, DirectionSheetSpec>> = {
  infantry: {
    url: '/src/assets/images/photo_knight_8dir_1797848131187.jpg',
    maxWidth: 1376,
    cellMaxDim: 340,
    flipIndices: [1], // 3/4 back faces left -> flip to NE
    recolorCloth: true,
  },
  polearm: {
    url: '/src/assets/images/photo_pikeman_8dir_1797848133186.jpg',
    maxWidth: 1376,
    cellMaxDim: 340,
    flipIndices: [3], // 3/4 front faces left -> flip to SE
    recolorCloth: true,
  },
  missile: {
    url: '/src/assets/images/photo_archer_8dir_1797848132345.jpg',
    maxWidth: 1376,
    cellMaxDim: 340,
    flipIndices: [1, 2, 3], // 3/4 back, side, 3/4 front face left -> mirror so clockwise N->NE->E->SE->S
    preserveDarkGreen: true,
    recolorCloth: false,
  },
  cavalry: {
    url: '/src/assets/images/photo_cavalry_8dir_1797848133118.jpg',
    maxWidth: 1376,
    cellMaxDim: 360,
    flipIndices: [1], // 3/4 back faces left -> flip to NE
    recolorCloth: true,
    forceEqualFifths: true,
  },
  horse_archer: {
    url: '/src/assets/images/photo_horsearcher_8dir_1797848134355.jpg',
    maxWidth: 1376,
    cellMaxDim: 360,
    flipIndices: [1, 2], // 3/4 back and side face left -> mirror to NE & E
    recolorCloth: true,
    forceEqualFifths: true,
  },
};

export type ExtraSpriteKey =
  | 'city_western'
  | 'city_islamic'
  | 'city_byzantine'
  | 'battle_ram'
  | 'tree_oak'
  | 'wall_segment'
  | 'gatehouse'
  | 'wall_tower';

export const EXTRA_SPRITE_URLS: Record<
  ExtraSpriteKey,
  { url: string; key: 'green' | 'magenta'; maxDim: number; stripDarkGreenShadow?: boolean }
> = {
  city_western: {
    url: '/src/assets/images/sprite_city_western_hd_1797844366785.jpg',
    key: 'green',
    maxDim: 380,
    stripDarkGreenShadow: true,
  },
  city_islamic: {
    url: '/src/assets/images/sprite_city_islamic_hd_1797844368024.jpg',
    key: 'green',
    maxDim: 380,
  },
  city_byzantine: {
    url: '/src/assets/images/sprite_city_byzantine_hd_1797844368004.jpg',
    key: 'green',
    maxDim: 380,
  },
  battle_ram: {
    url: '/src/assets/images/sprite_battle_ram_hd_1797844368022.jpg',
    key: 'green',
    maxDim: 320,
  },
  tree_oak: {
    url: '/src/assets/images/sprite_tree_oak_hd_1797844369609.jpg',
    key: 'magenta',
    maxDim: 220,
  },
  wall_segment: {
    url: '/src/assets/images/sprite_wall_segment_hd_1797845128449.jpg',
    key: 'green',
    maxDim: 360,
  },
  gatehouse: {
    url: '/src/assets/images/sprite_gatehouse_hd_1797845128764.jpg',
    key: 'green',
    maxDim: 400,
  },
  wall_tower: {
    url: '/src/assets/images/sprite_wall_tower_hd_1797845129519.jpg',
    key: 'green',
    maxDim: 340,
  },
};

// New flat 90-degree straight-down orthographic photorealistic relief map!
export const MAP_RELIEF_URL = '/src/assets/images/map_medieval2_ink_atlas_1797927343935.jpg';

export interface ProcessedSprite {
  canvas: HTMLCanvasElement;
  flashCanvas: HTMLCanvasElement;
  width: number;
  height: number;
  aspect: number; // width / height
}

// 5 canonical views: 0=N (back), 1=NE, 2=E (right), 3=SE, 4=S (front)
export type CanonicalDirIndex = 0 | 1 | 2 | 3 | 4;

const spriteCache = new Map<UnitRole, ProcessedSprite>();
const loadingStarted = new Set<UnitRole>();

// Raw base 5-direction sheets (before faction recolor)
const dirSheetCache = new Map<UnitRole, ProcessedSprite[]>();
const dirSheetLoading = new Set<UnitRole>();

// Cached faction-recolored 5-direction sets: `${role}__${factionId}` -> ProcessedSprite[5]
const tintedDirCache = new Map<string, ProcessedSprite[]>();
const tintedSingleCache = new Map<string, ProcessedSprite>();

const extraCache = new Map<ExtraSpriteKey, ProcessedSprite>();
const extraLoadingStarted = new Set<ExtraSpriteKey>();

let mapReliefImg: HTMLImageElement | null = null;
let mapReliefLoaded = false;
let spriteAssetVersion = 1;

export function getSpriteAssetVersion(): number {
  return spriteAssetVersion;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/**
 * Quantizes any continuous facing angle (radians, 0 = East, +PI/2 = South, PI = West, -PI/2 = North)
 * into ALL 8 exact Total War compass octants mapped onto the 5 canonical views + horizontal mirror.
 */
export function angleToOctant(facingRad: number): { dirIdx: CanonicalDirIndex; flipX: 1 | -1; octant: number } {
  // Normalize to [-PI, PI]
  let a = facingRad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;

  // Quantize to 8 sectors of 45° (PI/4)
  // octant: 0=E, 1=SE, 2=S, 3=SW, 4=W, 5=NW, 6=N, 7=NE
  const oct = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;

  switch (oct) {
    case 6: // N
      return { dirIdx: 0, flipX: 1, octant: 6 };
    case 7: // NE
      return { dirIdx: 1, flipX: 1, octant: 7 };
    case 0: // E
      return { dirIdx: 2, flipX: 1, octant: 0 };
    case 1: // SE
      return { dirIdx: 3, flipX: 1, octant: 1 };
    case 2: // S
      return { dirIdx: 4, flipX: 1, octant: 2 };
    case 3: // SW (mirror SE)
      return { dirIdx: 3, flipX: -1, octant: 3 };
    case 4: // W (mirror E)
      return { dirIdx: 2, flipX: -1, octant: 4 };
    case 5: // NW (mirror NE)
    default:
      return { dirIdx: 1, flipX: -1, octant: 5 };
  }
}

function buildFlashCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const flash = document.createElement('canvas');
  flash.width = src.width;
  flash.height = src.height;
  const fctx = flash.getContext('2d');
  if (fctx) {
    fctx.drawImage(src, 0, 0);
    fctx.globalCompositeOperation = 'source-in';
    fctx.fillStyle = '#fff5dc';
    fctx.fillRect(0, 0, src.width, src.height);
  }
  return flash;
}

/**
 * Removes chroma-key green/magenta background cleanly with despill.
 * When `preserveDarkGreen` is true, only strips bright neon #00FF00 background so
 * forest-green archer hoods and tunics stay 100% rich and opaque.
 */
function stripChromaKeyPixels(
  data: Uint8ClampedArray,
  sw: number,
  sh: number,
  keyMode: 'green' | 'magenta',
  stripDarkGreenShadow: boolean,
  preserveDarkGreen: boolean
) {
  for (let i = 0; i < sw * sh * 4; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    if (keyMode === 'magenta') {
      const minRB = Math.min(r, b);
      const magExcess = minRB - g;

      if (r > 130 && b > 130 && magExcess > 52) {
        data[i + 3] = 0;
        continue;
      }
      if (r > 95 && b > 95 && magExcess > 20) {
        const alpha = Math.max(0, Math.min(1, 1 - (magExcess - 20) / 36));
        data[i + 3] = Math.round(data[i + 3] * alpha);
      }
      if (magExcess > 6 && g < r && g < b) {
        const nr = Math.round(g + (r - g) * 0.2);
        const nb = Math.round(g + (b - g) * 0.2);
        data[i] = nr;
        data[i + 2] = nb;
        if (data[i + 3] < 240) {
          data[i] = Math.round(nr * 0.85);
          data[i + 1] = Math.round(g * 0.85);
          data[i + 2] = Math.round(nb * 0.85);
        }
      }
    } else {
      const maxRB = Math.max(r, b);
      const greenExcess = g - maxRB;

      if (preserveDarkGreen) {
        // Strict neon #00FF00 background only — keeps olive/emerald medieval archer cloth crisp!
        if (g > 158 && greenExcess > 82 && r < 110 && b < 110) {
          data[i + 3] = 0;
          continue;
        }
        if (g > 125 && greenExcess > 52 && r < 115 && b < 115) {
          const alpha = Math.max(0, Math.min(1, 1 - (greenExcess - 52) / 36));
          data[i + 3] = Math.round(data[i + 3] * alpha);
        }
        if (g > 110 && greenExcess > 38) {
          const clampedG = Math.round(maxRB + greenExcess * 0.28);
          data[i + 1] = clampedG;
        }
      } else {
        if (g > 110 && greenExcess > 52) {
          data[i + 3] = 0;
          continue;
        }
        if (stripDarkGreenShadow && g > 38 && greenExcess > 18 && b < 70 && r < 70) {
          data[i + 3] = 0;
          continue;
        }
        if (g > 76 && greenExcess > 22) {
          const alpha = Math.max(0, Math.min(1, 1 - (greenExcess - 22) / 34));
          data[i + 3] = Math.round(data[i + 3] * alpha);
        }
        if (greenExcess > 6) {
          const clampedG = Math.round(maxRB + greenExcess * 0.12);
          data[i + 1] = clampedG;
          if (data[i + 3] < 245) {
            data[i] = Math.round(r * 0.85);
            data[i + 1] = Math.round(clampedG * 0.85);
            data[i + 2] = Math.round(b * 0.85);
          }
        }
      }
    }
  }
}

function cropCanvasBox(
  src: HTMLCanvasElement,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  maxDim: number,
  flipH = false
): ProcessedSprite | null {
  const pad = 2;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(src.width - cx, maxX - minX + 1 + pad * 2);
  const ch = Math.min(src.height - cy, maxY - minY + 1 + pad * 2);
  if (cw <= 4 || ch <= 4) return null;

  const scale = Math.min(1, maxDim / Math.max(cw, ch));
  const ow = Math.max(1, Math.round(cw * scale));
  const oh = Math.max(1, Math.round(ch * scale));

  const out = document.createElement('canvas');
  out.width = ow;
  out.height = oh;
  const octx = out.getContext('2d');
  if (!octx) return null;

  if (flipH) {
    octx.translate(ow, 0);
    octx.scale(-1, 1);
  }
  octx.drawImage(src, cx, cy, cw, ch, 0, 0, ow, oh);

  return {
    canvas: out,
    flashCanvas: buildFlashCanvas(out),
    width: ow,
    height: oh,
    aspect: ow / Math.max(1, oh),
  };
}

/**
 * Slices a 5-view horizontal turnaround sheet (N, NE, E, SE, S) using true 2D connected components
 * (so overhanging cavalry lances & flying tails NEVER get clipped by a vertical cut line!).
 */
function sliceFiveDirectionSheet(img: HTMLImageElement, spec: DirectionSheetSpec): ProcessedSprite[] | null {
  if (typeof document === 'undefined') return null;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (!iw || !ih) return null;

  const scale = Math.min(1, spec.maxWidth / iw);
  const sw = Math.max(1, Math.round(iw * scale));
  const sh = Math.max(1, Math.round(ih * scale));

  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!tctx) return null;

  tctx.drawImage(img, 0, 0, sw, sh);
  const imgData = tctx.getImageData(0, 0, sw, sh);
  stripChromaKeyPixels(imgData.data, sw, sh, 'green', false, Boolean(spec.preserveDarkGreen));
  tctx.putImageData(imgData, 0, 0);

  const d = imgData.data;

  // Build horizontal alpha column projection to find robust vertical gaps first
  const colAlpha = new Float32Array(sw);
  for (let x = 0; x < sw; x++) {
    let sum = 0;
    for (let y = 0; y < sh; y++) {
      if (d[(y * sw + x) * 4 + 3] > 32) sum++;
    }
    colAlpha[x] = sum;
  }

  // Try connected-component labeling at half-res for speed & clean lance/tail separation
  const gs = 2;
  const gw = Math.ceil(sw / gs);
  const gh = Math.ceil(sh / gs);
  const visited = new Uint8Array(gw * gh);
  const comps: Array<{ minX: number; minY: number; maxX: number; maxY: number; count: number; cx: number; label: number }> = [];
  const labelGrid = new Int16Array(gw * gh);
  let curLabel = 1;

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const idx = gy * gw + gx;
      if (visited[idx]) continue;
      const px = Math.min(sw - 1, gx * gs);
      const py = Math.min(sh - 1, gy * gs);
      if (d[(py * sw + px) * 4 + 3] <= 36) {
        visited[idx] = 1;
        continue;
      }

      // BFS flood fill
      const stack = [idx];
      visited[idx] = 1;
      let minX = gx, maxX = gx, minY = gy, maxY = gy, count = 0, sumX = 0;
      const lbl = curLabel++;

      while (stack.length > 0) {
        const cur = stack.pop()!;
        const cx0 = cur % gw;
        const cy0 = (cur - cx0) / gw;
        labelGrid[cur] = lbl;
        count++;
        sumX += cx0;
        if (cx0 < minX) minX = cx0;
        if (cx0 > maxX) maxX = cx0;
        if (cy0 < minY) minY = cy0;
        if (cy0 > maxY) maxY = cy0;

        // 4-neighbors
        if (cx0 > 0) {
          const n = cur - 1;
          if (!visited[n]) {
            visited[n] = 1;
            const sx0 = Math.min(sw - 1, (cx0 - 1) * gs);
            const sy0 = Math.min(sh - 1, cy0 * gs);
            if (d[(sy0 * sw + sx0) * 4 + 3] > 36) stack.push(n);
          }
        }
        if (cx0 + 1 < gw) {
          const n = cur + 1;
          if (!visited[n]) {
            visited[n] = 1;
            const sx0 = Math.min(sw - 1, (cx0 + 1) * gs);
            const sy0 = Math.min(sh - 1, cy0 * gs);
            if (d[(sy0 * sw + sx0) * 4 + 3] > 36) stack.push(n);
          }
        }
        if (cy0 > 0) {
          const n = cur - gw;
          if (!visited[n]) {
            visited[n] = 1;
            const sx0 = Math.min(sw - 1, cx0 * gs);
            const sy0 = Math.min(sh - 1, (cy0 - 1) * gs);
            if (d[(sy0 * sw + sx0) * 4 + 3] > 36) stack.push(n);
          }
        }
        if (cy0 + 1 < gh) {
          const n = cur + gw;
          if (!visited[n]) {
            visited[n] = 1;
            const sx0 = Math.min(sw - 1, cx0 * gs);
            const sy0 = Math.min(sh - 1, (cy0 + 1) * gs);
            if (d[(sy0 * sw + sx0) * 4 + 3] > 36) stack.push(n);
          }
        }
      }

      if (count >= 40) {
        comps.push({
          minX: minX * gs,
          minY: minY * gs,
          maxX: Math.min(sw - 1, (maxX + 1) * gs),
          maxY: Math.min(sh - 1, (maxY + 1) * gs),
          count,
          cx: (sumX / count) * gs,
          label: lbl,
        });
      }
    }
  }

  // Keep the 5 largest bodies (N, NE, E, SE, S) sorted left-to-right!
  const major = spec.forceEqualFifths
    ? []
    : [...comps].sort((a, b) => b.count - a.count).slice(0, 5).sort((a, b) => a.cx - b.cx);

  if (major.length === 5) {
    // Re-assign each small stray piece (e.g. disconnected arrow tip) to nearest major body
    const groupLabels = major.map((m) => new Set<number>([m.label]));
    for (const c of comps) {
      if (major.some((m) => m.label === c.label)) continue;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < 5; i++) {
        const dCenter = Math.abs(c.cx - major[i].cx);
        if (dCenter < bestD) { bestD = dCenter; best = i; }
      }
      if (bestD < sw * 0.14) {
        groupLabels[best].add(c.label);
        major[best].minX = Math.min(major[best].minX, c.minX);
        major[best].maxX = Math.max(major[best].maxX, c.maxX);
        major[best].minY = Math.min(major[best].minY, c.minY);
        major[best].maxY = Math.max(major[best].maxY, c.maxY);
      }
    }

    const outSprites: ProcessedSprite[] = [];
    for (let idx = 0; idx < 5; idx++) {
      const m = major[idx];
      const lblSet = groupLabels[idx];

      // Build isolated clean canvas for this exact figure (masking out pixels belonging to neighboring lances!)
      const cw = m.maxX - m.minX + 1;
      const ch = m.maxY - m.minY + 1;
      const iso = document.createElement('canvas');
      iso.width = cw;
      iso.height = ch;
      const ictx = iso.getContext('2d');
      if (!ictx) continue;

      const sub = tctx.getImageData(m.minX, m.minY, cw, ch);
      const sd = sub.data;
      for (let y = 0; y < ch; y++) {
        const gy = Math.min(gh - 1, Math.floor((m.minY + y) / gs));
        for (let x = 0; x < cw; x++) {
          const gx = Math.min(gw - 1, Math.floor((m.minX + x) / gs));
          const lbl = labelGrid[gy * gw + gx];
          if (lbl > 0 && !lblSet.has(lbl)) {
            sd[(y * cw + x) * 4 + 3] = 0;
          }
        }
      }
      ictx.putImageData(sub, 0, 0);

      const flipH = Boolean(spec.flipIndices?.includes(idx));
      const sp = cropCanvasBox(iso, 0, 0, cw - 1, ch - 1, spec.cellMaxDim, flipH);
      if (sp) outSprites.push(sp);
    }

    if (outSprites.length === 5) return outSprites;
  }

  // Robust fallback: 4 vertical low-density valleys around 20%, 40%, 60%, 80%
  const splits = [0];
  for (let i = 1; i <= 4; i++) {
    const center = Math.round((sw * i) / 5);
    const search = Math.round(sw * 0.08);
    let bestX = center;
    let bestV = Infinity;
    for (let x = Math.max(10, center - search); x < Math.min(sw - 10, center + search); x++) {
      if (colAlpha[x] < bestV) {
        bestV = colAlpha[x];
        bestX = x;
      }
    }
    splits.push(bestX);
  }
  splits.push(sw);

  const fallback: ProcessedSprite[] = [];
  for (let idx = 0; idx < 5; idx++) {
    const x0 = splits[idx];
    const x1 = splits[idx + 1] - 1;
    let minX = x1, maxX = x0, minY = sh, maxY = 0;
    for (let y = 0; y < sh; y++) {
      for (let x = x0; x <= x1; x++) {
        if (d[(y * sw + x) * 4 + 3] > 28) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX > minX && maxY > minY) {
      const sp = cropCanvasBox(tmp, minX, minY, maxX, maxY, spec.cellMaxDim, Boolean(spec.flipIndices?.includes(idx)));
      if (sp) fallback.push(sp);
    }
  }
  return fallback.length === 5 ? fallback : null;
}

/**
 * Dynamically recolors painted crimson cloth surcoats, tabards, shields, plumes & horse barding
 * to the exact heraldic color of ANY faction while preserving 100% of metal armor, wood, leather,
 * skin tones, golden lions, and painted ink highlights!
 */
function recolorSpriteCloth(base: ProcessedSprite, factionHex: string): ProcessedSprite {
  const [tr, tg, tb] = hexToRgb(factionHex);
  // Skip near-crimson factions (keep crisp original crimson)
  if (tr > 135 && tg < 68 && tb < 68) return base;

  const c = document.createElement('canvas');
  c.width = base.width;
  c.height = base.height;
  const ctx = c.getContext('2d');
  if (!ctx) return base;

  ctx.drawImage(base.canvas, 0, 0);
  const imgData = ctx.getImageData(0, 0, base.width, base.height);
  const d = imgData.data;

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 40) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];

    // Identify realistic muted burgundy/crimson wool cloth pixels (excludes grey steel, brown horse hide, gold lions, skin!)
    const maxGB = Math.max(g, b);
    const redDominance = r - maxGB;
    const isWarmBrown = g > b + 16 && r < g * 1.95; // preserve bay/chestnut horse coats & leather
    if (r > 52 && redDominance > 22 && r > g * 1.38 && r > b * 1.28 && g < 118 && !isWarmBrown) {
      const mask = Math.min(1, (redDominance - 22) / 34);
      const lum = Math.max(0.26, Math.min(1.42, (0.42 * r + 0.36 * g + 0.22 * b) / 84));
      const nr = Math.min(255, Math.max(0, tr * lum));
      const ng = Math.min(255, Math.max(0, tg * lum));
      const nb = Math.min(255, Math.max(0, tb * lum));
      d[i] = Math.round(r * (1 - mask) + nr * mask);
      d[i + 1] = Math.round(g * (1 - mask) + ng * mask);
      d[i + 2] = Math.round(b * (1 - mask) + nb * mask);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    canvas: c,
    flashCanvas: base.flashCanvas,
    width: base.width,
    height: base.height,
    aspect: base.aspect,
  };
}

function processChromaKeySprite(
  img: HTMLImageElement,
  targetMaxDim = 320,
  keyMode: 'green' | 'magenta' = 'green',
  stripDarkGreenShadow = false
): ProcessedSprite | null {
  if (typeof document === 'undefined') return null;

  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (!iw || !ih) return null;

  const scale = Math.min(1, targetMaxDim / Math.max(iw, ih));
  const sw = Math.max(1, Math.round(iw * scale));
  const sh = Math.max(1, Math.round(ih * scale));

  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!tctx) return null;

  tctx.drawImage(img, 0, 0, sw, sh);
  const imgData = tctx.getImageData(0, 0, sw, sh);
  stripChromaKeyPixels(imgData.data, sw, sh, keyMode, stripDarkGreenShadow, false);
  tctx.putImageData(imgData, 0, 0);

  const d = imgData.data;
  let minX = sw, minY = sh, maxX = 0, maxY = 0;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (d[(y * sw + x) * 4 + 3] > 28) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return null;
  return cropCanvasBox(tmp, minX, minY, maxX, maxY, targetMaxDim, false);
}

function ensureLoaded(role: UnitRole) {
  if (typeof Image === 'undefined') return;
  if (loadingStarted.has(role) || spriteCache.has(role)) return;
  loadingStarted.add(role);

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const processed = processChromaKeySprite(img, role === 'siege' ? 480 : 340, 'green');
    if (processed) {
      spriteCache.set(role, processed);
      spriteAssetVersion++;
    }
  };
  img.src = SPRITE_URLS[role];
}

function ensureDirSheetLoaded(role: UnitRole) {
  if (typeof Image === 'undefined') return;
  const spec = DIRECTION_SHEET_SPECS[role];
  if (!spec || dirSheetLoading.has(role) || dirSheetCache.has(role)) return;
  dirSheetLoading.add(role);

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const sliced = sliceFiveDirectionSheet(img, spec);
    if (sliced && sliced.length === 5) {
      dirSheetCache.set(role, sliced);
      spriteAssetVersion++;
    }
  };
  img.src = spec.url;
}

function ensureExtraLoaded(key: ExtraSpriteKey) {
  if (typeof Image === 'undefined') return;
  if (extraLoadingStarted.has(key) || extraCache.has(key)) return;
  extraLoadingStarted.add(key);

  const spec = EXTRA_SPRITE_URLS[key];
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const processed = processChromaKeySprite(img, spec.maxDim, spec.key, spec.stripDarkGreenShadow);
    if (processed) {
      extraCache.set(key, processed);
      spriteAssetVersion++;
    }
  };
  img.src = spec.url;
}

function ensureMapReliefLoaded() {
  if (typeof Image === 'undefined') return;
  if (mapReliefImg) return;
  mapReliefImg = new Image();
  mapReliefImg.crossOrigin = 'anonymous';
  mapReliefImg.onload = () => {
    mapReliefLoaded = true;
    spriteAssetVersion++;
  };
  mapReliefImg.src = MAP_RELIEF_URL;
}

/** Kick off preloading of all 8-directional sheets, single sprites, settlements, walls, trees, and HD ortho map. */
export function preloadAllUnitSprites() {
  (Object.keys(SPRITE_URLS) as UnitRole[]).forEach(ensureLoaded);
  (Object.keys(DIRECTION_SHEET_SPECS) as UnitRole[]).forEach(ensureDirSheetLoaded);
  (Object.keys(EXTRA_SPRITE_URLS) as ExtraSpriteKey[]).forEach(ensureExtraLoaded);
  ensureMapReliefLoaded();
}

export function getUnitSprite(role: UnitRole, factionId?: FactionId, factionColor?: string): ProcessedSprite | null {
  ensureLoaded(role);
  const base = spriteCache.get(role) ?? null;
  if (!base || !factionId || !factionColor || role === 'siege' || role === 'missile') return base;
  const k = `${role}__${factionId}`;
  let tinted = tintedSingleCache.get(k);
  if (!tinted) {
    tinted = recolorSpriteCloth(base, factionColor);
    tintedSingleCache.set(k, tinted);
  }
  return tinted;
}

/**
 * Returns the exact faction-recolored sprite for ANY of the 8 compass directions!
 * Falls back cleanly to single-angle sprite while the 5-angle sheet decodes.
 */
export function getUnitDirectionalSprite(
  role: UnitRole,
  facingRad: number,
  factionId: FactionId,
  factionColor: string
): { sprite: ProcessedSprite; flipX: 1 | -1; octant: number; dirIdx: CanonicalDirIndex } | null {
  const { dirIdx, flipX, octant } = angleToOctant(facingRad);
  const spec = DIRECTION_SHEET_SPECS[role];

  if (spec) {
    ensureDirSheetLoaded(role);
    const baseSet = dirSheetCache.get(role);
    if (baseSet && baseSet.length === 5) {
      let set = baseSet;
      if (spec.recolorCloth) {
        const key = `${role}__${factionId}`;
        let cached = tintedDirCache.get(key);
        if (!cached) {
          cached = baseSet.map((sp) => recolorSpriteCloth(sp, factionColor));
          tintedDirCache.set(key, cached);
        }
        set = cached;
      }
      return { sprite: set[dirIdx], flipX, octant, dirIdx };
    }
  }

  // Fallback while sheet loads (or for siege trebuchet)
  const single = getUnitSprite(role, factionId, factionColor);
  if (!single) return null;
  return {
    sprite: single,
    flipX: Math.cos(facingRad) >= 0 ? 1 : -1,
    octant,
    dirIdx: 2,
  };
}

export function getExtraSprite(key: ExtraSpriteKey): ProcessedSprite | null {
  ensureExtraLoaded(key);
  return extraCache.get(key) ?? null;
}

export function getCampaignArmySprite(facingRad = 0, factionId?: FactionId, factionColor?: string) {
  if (factionId && factionColor) {
    return getUnitDirectionalSprite('cavalry', facingRad, factionId, factionColor);
  }
  const base = getUnitSprite('cavalry');
  return base ? { sprite: base, flipX: (Math.cos(facingRad) >= 0 ? 1 : -1) as 1 | -1, octant: 0, dirIdx: 2 as CanonicalDirIndex } : null;
}

export function getMapReliefImage(): HTMLImageElement | null {
  ensureMapReliefLoaded();
  return mapReliefLoaded ? mapReliefImg : null;
}
