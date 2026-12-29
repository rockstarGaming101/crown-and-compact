import { Army, GameState, MapOverlayMode, NavalFleet, Settlement, TileData } from './types';
import { getRelation, isAllied } from './diplomacyEngine';
import { getArmyMen, MAP_COLS, MAP_ROWS } from './worldData';
import {
  geoToGrid,
  POLY_ANATOLIA_ASIA,
  POLY_BALEARICS,
  POLY_BRITAIN,
  POLY_CORSICA,
  POLY_CRETE,
  POLY_CYPRUS,
  POLY_IRELAND,
  POLY_MAIN_EUROPE,
  POLY_NORTH_AFRICA,
  POLY_RHODES,
  POLY_SARDINIA,
  POLY_SCANDINAVIA,
  POLY_SICILY,
  SEA_BLACK,
  SEA_CASPIAN,
  SEA_PERSIAN_GULF,
  SEA_RED,
  WORLD_RIVERS,
} from './medieval2Map';
import { getCampaignArmySprite, getExtraSprite, getMapReliefImage } from './spriteEngine';
import { getArmyMaxMp, getArmyRoutePreview } from './simulation';

export const TILE_W = 68;
export const TILE_H = 50;
export const ELEV_STEP = 10;

export function getMapWorldBounds() {
  const halfW = MAP_COLS * TILE_W * 0.5;
  const maxY = MAP_ROWS * TILE_H;
  return { minX: -halfW, maxX: halfW, minY: 0, maxY };
}

export function gridToIso(col: number, row: number, elevation = 0): { x: number; y: number } {
  return {
    x: (col - MAP_COLS * 0.5) * TILE_W,
    y: row * TILE_H - elevation * ELEV_STEP,
  };
}

export function screenToWorld(sx: number, sy: number, width: number, height: number, cam: CameraState) {
  return {
    wx: (sx - width * 0.5) / cam.zoom + cam.x,
    wy: (sy - height * 0.5) / cam.zoom + cam.y,
  };
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

const LAND_POLYS: Array<Array<[number, number]>> = [
  POLY_MAIN_EUROPE,
  POLY_SCANDINAVIA,
  POLY_BRITAIN,
  POLY_IRELAND,
  POLY_ANATOLIA_ASIA,
  POLY_NORTH_AFRICA,
  POLY_CORSICA,
  POLY_SARDINIA,
  POLY_SICILY,
  POLY_BALEARICS,
  POLY_CRETE,
  POLY_RHODES,
  POLY_CYPRUS,
];

const INLAND_SEAS: Array<Array<[number, number]>> = [
  SEA_BLACK,
  SEA_CASPIAN,
  SEA_RED,
  SEA_PERSIAN_GULF,
];

function traceGeoPoly(
  ctx: CanvasRenderingContext2D,
  poly: Array<[number, number]>,
  scaleX: number,
  scaleY: number
) {
  poly.forEach(([lon, lat], i) => {
    const g = geoToGrid(lon, lat);
    const x = g.x * scaleX;
    const y = g.y * scaleY;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function getOverlayColor(s: Settlement, state: GameState, overlay: MapOverlayMode): string {
  const owner = state.factions[s.ownerId];
  if (overlay === 'diplomacy' && s.ownerId !== state.playerFactionId) {
    const r = getRelation(state, state.playerFactionId, s.ownerId);
    if (r?.status === 'war' || s.ownerId === 'rebels') return '#b33636';
    if (isAllied(state, state.playerFactionId, s.ownerId)) return '#2d9462';
    if (r?.status === 'nap') return '#4b92a8';
    return '#7c7364';
  }
  if (overlay === 'religion') {
    return owner.religion === 'catholic'
      ? '#c9a23b'
      : owner.religion === 'orthodox'
      ? '#8b4691'
      : owner.religion === 'islamic'
      ? '#2c8a68'
      : '#6e6a61';
  }
  return owner.color;
}

// Deterministic smooth 2D value noise + fBM for lush procedural mountain ridges & coastlines
function vHash(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function sNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = vHash(ix, iy), b = vHash(ix + 1, iy);
  const c = vHash(ix, iy + 1), d = vHash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x: number, y: number): number {
  return (
    sNoise(x, y) * 0.52 +
    sNoise(x * 2.07 + 13.1, y * 2.03 + 7.4) * 0.27 +
    sNoise(x * 4.11 + 29.7, y * 4.09 + 19.3) * 0.14 +
    sNoise(x * 8.3 + 4.2, y * 8.1 + 31.8) * 0.07
  );
}

// Continuous mountain-ridge weight in [lon, lat] so hillshading forms sculpted 3D ranges (Alps, Pyrenees, Caucasus, Zagros...)
function mountainWeightGeo(lon: number, lat: number): number {
  const ridge = (x0: number, y0: number, x1: number, y1: number, widthDeg: number, amp = 1.0) => {
    const dx = x1 - x0, dy = y1 - y0;
    const l2 = dx * dx + dy * dy + 1e-6;
    const t = Math.max(0, Math.min(1, ((lon - x0) * dx + (lat - y0) * dy) / l2));
    const d = Math.hypot(lon - (x0 + t * dx), lat - (y0 + t * dy));
    const falloff = Math.max(0, 1 - d / widthDeg);
    return falloff * falloff * amp;
  };
  return Math.min(
    1.35,
    Math.max(
      ridge(6.1, 45.4, 15.2, 47.0, 2.1, 1.25),   // Alps
      ridge(-2.0, 42.9, 3.0, 42.4, 1.35, 0.95),  // Pyrenees
      ridge(12.2, 43.9, 15.8, 39.2, 1.35, 0.72), // Apennines
      ridge(20.5, 49.0, 25.5, 47.2, 1.65, 0.82), // North Carpathians
      ridge(25.5, 47.2, 22.8, 45.0, 1.5, 0.78),  // South Carpathians
      ridge(16.0, 44.2, 22.2, 41.2, 1.8, 0.76),  // Dinaric / Balkans
      ridge(40.2, 43.2, 48.0, 41.4, 1.85, 1.22), // Caucasus
      ridge(30.5, 37.2, 37.8, 37.6, 1.6, 0.85),  // Taurus
      ridge(39.0, 39.6, 44.5, 39.0, 1.9, 0.92),  // Armenian Highlands
      ridge(46.0, 36.2, 54.0, 28.6, 2.4, 1.05),  // Zagros
      ridge(-8.2, 31.2, 3.0, 34.8, 1.8, 0.92),   // Atlas Mountains
      ridge(6.0, 61.8, 13.5, 59.5, 2.6, 0.95),   // Scandes
      ridge(-5.4, 57.8, -3.5, 56.5, 1.4, 0.75)   // Scottish Highlands
    )
  );
}

// High-resolution offscreen vector-aligned hillshaded relief continent cache
let mapCacheCanvas: HTMLCanvasElement | null = null;
let mapCacheKey = '';
const CACHE_W = 2400;
const CACHE_H = 1500;

let reliefBaseCanvas: HTMLCanvasElement | null = null;
let reliefBaseSeason = '';

function getOrBakeReliefBase(season: GameState['season']): HTMLCanvasElement {
  if (reliefBaseCanvas && reliefBaseSeason === season) return reliefBaseCanvas;
  reliefBaseSeason = season;
  const rw = 1280;
  const rh = 800;
  const c = reliefBaseCanvas ?? document.createElement('canvas');
  c.width = rw;
  c.height = rh;
  reliefBaseCanvas = c;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(rw, rh);
  const d = img.data;

  const hBuf = new Float32Array(rw * rh);
  const lonMin = -17.5, lonMax = 63.5, latMax = 62.0, latMin = 15.5;
  for (let y = 0; y < rh; y++) {
    const lat = latMax - (y / (rh - 1)) * (latMax - latMin);
    for (let x = 0; x < rw; x++) {
      const lon = lonMin + (x / (rw - 1)) * (lonMax - lonMin);
      const n = fbm(lon * 0.24 + 10, lat * 0.24 + 20);
      const detail = sNoise(lon * 1.65 + 3, lat * 1.65 + 9) * 0.16;
      const micro = sNoise(lon * 4.2 + 7, lat * 4.2 + 13) * 0.05;
      const mw = mountainWeightGeo(lon, lat);
      const ridgeNoise = Math.abs(fbm(lon * 0.62 + 5, lat * 0.62 + 11) - 0.5) * 2.0;
      const peaks = mw * (0.58 + (1 - ridgeNoise) * 0.85);
      hBuf[y * rw + x] = n * 0.34 + detail * 0.45 + micro + peaks * 1.28;
    }
  }

  for (let y = 0; y < rh; y++) {
    const lat = latMax - (y / (rh - 1)) * (latMax - latMin);
    for (let x = 0; x < rw; x++) {
      const lon = lonMin + (x / (rw - 1)) * (lonMax - lonMin);
      const i = y * rw + x;
      const h = hBuf[i];
      const hx = hBuf[y * rw + Math.min(rw - 1, x + 1)] - hBuf[y * rw + Math.max(0, x - 1)];
      const hy = hBuf[Math.min(rh - 1, y + 1) * rw + x] - hBuf[Math.max(0, y - 1) * rw + x];
      // Dramatic warm northwest Medieval II / CK3 atlas hillshade
      const shade = Math.max(0.42, Math.min(1.46, 0.97 - hx * 4.2 - hy * 4.9));

      const f = fbm(lon * 0.34 + 41, lat * 0.34 + 17);
      const patch = sNoise(lon * 1.2 + 19, lat * 1.2 + 23);
      const isSahara = lat < 30.8 || (lon > 36.8 && lat < 35.8) || (lon > 48.0 && lat < 38.8 && f > 0.32);
      const isSteppe = lon > 31.5 && lat >= 44.0 && lat <= 54.0;
      const isIberiaArid = lon < 1.5 && lat < 40.6 && lat > 35.5;
      const isAnatoliaDry = lon > 29.0 && lon < 44.0 && lat > 36.0 && lat < 40.2;
      const isMedWarm = lat >= 34.0 && lat <= 44.2 && lon >= -9 && lon <= 36;
      const isNorthSnow = season === 'Winter' && lat > 50.5 + (f - 0.5) * 6;
      const isFarNorth = lat > 58.6;

      let r = 88, g = 114, b = 62;
      if (isSahara) {
        const dune = Math.sin(lon * 5.2 + lat * 3.1 + f * 6.0) * 11;
        r = 210 + dune; g = 175 + dune * 0.85; b = 116 + dune * 0.52;
      } else if (isAnatoliaDry) {
        r = 172 + (f - 0.5) * 32; g = 152 + (f - 0.5) * 24; b = 100 + (f - 0.5) * 18;
      } else if (isIberiaArid) {
        r = 158 + (f - 0.5) * 32; g = 146 + (f - 0.5) * 22; b = 90 + (f - 0.5) * 18;
      } else if (isSteppe) {
        r = 150 + (f - 0.5) * 28; g = 148 + (f - 0.5) * 24; b = 86 + (f - 0.5) * 16;
      } else {
        // Painted emerald forest canopies, olive meadows & subtle golden wheatland patchworks
        const forestMask = Math.max(0, Math.min(1, (f - 0.34) * 2.4));
        const wheatMask = !isMedWarm && patch > 0.68 && h < 0.56 ? (patch - 0.68) * 1.6 : 0;
        const canopyBump = forestMask * (sNoise(lon * 6.5, lat * 6.5) - 0.5) * 24;
        r = 116 * (1 - forestMask) + 52 * forestMask + wheatMask * 56 + canopyBump * 0.5;
        g = 136 * (1 - forestMask) + 88 * forestMask + wheatMask * 26 + canopyBump;
        b = 68 * (1 - forestMask) + 42 * forestMask - wheatMask * 14 + canopyBump * 0.4;
        if (isMedWarm) { r += 16; g += 4; b -= 2; }
        if (season === 'Autumn') { r += 18; g -= 4; b -= 8; }
        else if (season === 'Summer') { r += 10; g += 5; }
      }

      // Nile river lush emerald ribbon!
      if (lat >= 15.5 && lat <= 31.4 && Math.abs(lon - (31.4 + Math.sin(lat * 0.45) * 0.7)) < 1.15) {
        r = 78; g = 128; b = 56;
      }

      // Elevation strata: foothill tan -> rocky alpine slate -> bright glacial snowcaps
      if (h > 0.68) {
        const t = Math.min(1, (h - 0.68) / 0.30);
        r = r * (1 - t) + 124 * t;
        g = g * (1 - t) + 116 * t;
        b = b * (1 - t) + 108 * t;
      }
      if (h > 0.94 || isNorthSnow || (isFarNorth && h > 0.34)) {
        const snowT = Math.min(1, isNorthSnow ? 0.68 + (h - 0.2) * 0.35 : (h - 0.94) / 0.24);
        r = r * (1 - snowT) + 236 * snowT;
        g = g * (1 - snowT) + 240 * snowT;
        b = b * (1 - snowT) + 244 * snowT;
      }

      // Fine painted parchment/canvas micro-grain
      const grain = (vHash(x, y) - 0.5) * 8;
      const idx = i * 4;
      d[idx] = Math.min(255, Math.max(0, Math.round(r * shade + grain)));
      d[idx + 1] = Math.min(255, Math.max(0, Math.round(g * shade + grain)));
      d[idx + 2] = Math.min(255, Math.max(0, Math.round(b * shade + grain * 0.8)));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function getOrBakeContinentCanvas(
  state: GameState,
  _tiles: TileData[][],
  overlay: MapOverlayMode
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const orthoImg = getMapReliefImage();
  const orthoReady = Boolean(orthoImg && orthoImg.complete && orthoImg.naturalWidth > 0);
  const key = `M2_INK_V9|${orthoReady}|${state.season}|${overlay}|${state.playerFactionId}|${state.settlements.map((s) => s.ownerId).join(',')}`;
  if (mapCacheCanvas && mapCacheKey === key) return mapCacheCanvas;

  mapCacheKey = key;
  const c = mapCacheCanvas ?? document.createElement('canvas');
  c.width = CACHE_W;
  c.height = CACHE_H;
  mapCacheCanvas = c;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  const sx = CACHE_W / (MAP_COLS - 1);
  const sy = CACHE_H / (MAP_ROWS - 1);

  // 1. Muted slate-teal engraved ocean base matching the hand-inked Medieval II atlas
  const ocean = ctx.createRadialGradient(CACHE_W * 0.44, CACHE_H * 0.56, 120, CACHE_W * 0.5, CACHE_H * 0.5, CACHE_W * 0.78);
  ocean.addColorStop(0, '#4f6563');
  ocean.addColorStop(0.55, '#425554');
  ocean.addColorStop(1, '#313f3e');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, CACHE_W, CACHE_H);

  // Visually verified Medieval II inked parchment map alignment (27/27 cities dead-on coastlines):
  const ox = 0.068;
  const oy = 0.095;
  const sxCal = 0.946;
  const syCal = 1.052;
  const dx = (-ox / sxCal) * CACHE_W;
  const dy = (-oy / syCal) * CACHE_H;
  const dw = (1 / sxCal) * CACHE_W;
  const dh = (1 / syCal) * CACHE_H;

  if (orthoReady && orthoImg) {
    // Seamless warm parchment Sahara extension below southern edge of atlas
    const saharaGrad = ctx.createLinearGradient(0, dy + dh - 56, 0, CACHE_H);
    saharaGrad.addColorStop(0, '#e5c696');
    saharaGrad.addColorStop(0.45, '#dbba89');
    saharaGrad.addColorStop(1, '#caa572');
    ctx.fillStyle = saharaGrad;
    ctx.fillRect(0, dy + dh - 56, CACHE_W, CACHE_H - (dy + dh - 56));

    // Seamless eastern parchment extension beyond Persia / Central Asia edge
    const eastGrad = ctx.createLinearGradient(dx + dw - 60, 0, CACHE_W, 0);
    eastGrad.addColorStop(0, '#e2c598');
    eastGrad.addColorStop(1, '#d1b182');
    ctx.fillStyle = eastGrad;
    ctx.fillRect(Math.max(0, dx + dw - 60), 0, CACHE_W - Math.max(0, dx + dw - 60), CACHE_H);

    // Draw museum-grade hand-inked parchment Europe/Mediterranean atlas!
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(orthoImg, dx, dy, dw, dh);

    // Soft feathered parchment seam along southern Sahara edge
    const seamGrad = ctx.createLinearGradient(0, dy + dh - 44, 0, dy + dh + 16);
    seamGrad.addColorStop(0, 'rgba(229, 198, 150, 0)');
    seamGrad.addColorStop(0.6, 'rgba(219, 186, 137, 0.55)');
    seamGrad.addColorStop(1, 'rgba(212, 176, 126, 0.88)');
    ctx.fillStyle = seamGrad;
    ctx.fillRect(Math.max(0, dx), dy + dh - 44, dw, 60);

    // Soft feathered eastern edge blend
    if (dx + dw < CACHE_W + 4) {
      const rightFade = ctx.createLinearGradient(dx + dw - 48, 0, dx + dw + 12, 0);
      rightFade.addColorStop(0, 'rgba(226, 197, 152, 0)');
      rightFade.addColorStop(1, 'rgba(214, 182, 136, 0.9)');
      ctx.fillStyle = rightFade;
      ctx.fillRect(Math.max(0, dx + dw - 48), 0, 62, CACHE_H);
    }

    // Subtle warm sepia antique-atlas vignette around outer edges (keeps hand-inked center vivid!)
    const vig = ctx.createRadialGradient(
      CACHE_W * 0.5, CACHE_H * 0.48, CACHE_W * 0.34,
      CACHE_W * 0.5, CACHE_H * 0.5, CACHE_W * 0.68
    );
    vig.addColorStop(0, 'rgba(24, 16, 10, 0)');
    vig.addColorStop(1, 'rgba(20, 14, 8, 0.34)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, CACHE_W, CACHE_H);
  } else {
    // Instant fallback while parchment JPG finishes decoding on first frame
    ctx.save();
    ctx.beginPath();
    for (const p of LAND_POLYS) traceGeoPoly(ctx, p, sx, sy);
    ctx.clip('nonzero');
    ctx.drawImage(getOrBakeReliefBase(state.season), 0, 0, CACHE_W, CACHE_H);
    ctx.restore();
  }

  // 2. Gentle parchment winter frost wash across northern Europe during Winter turn
  if (state.season === 'Winter') {
    ctx.save();
    ctx.beginPath();
    for (const p of LAND_POLYS) traceGeoPoly(ctx, p, sx, sy);
    ctx.clip('nonzero');
    const frost = ctx.createLinearGradient(0, 0, 0, CACHE_H * 0.42);
    frost.addColorStop(0, 'rgba(240, 238, 228, 0.28)');
    frost.addColorStop(1, 'rgba(240, 238, 228, 0)');
    ctx.fillStyle = frost;
    ctx.fillRect(0, 0, CACHE_W, CACHE_H * 0.42);
    ctx.restore();
  }

  // 2b. Triple-tier luminous coastal bathymetry shelves & engraved shoreline ripple contours around landmasses
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const p of LAND_POLYS) traceGeoPoly(ctx, p, sx, sy);
  ctx.strokeStyle = 'rgba(102, 152, 156, 0.11)';
  ctx.lineWidth = 36;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(118, 168, 168, 0.15)';
  ctx.lineWidth = 22;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(154, 198, 192, 0.21)';
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(42, 32, 22, 0.32)';
  ctx.lineWidth = 2.0;
  ctx.stroke();
  ctx.restore();

  // 3. Subtle heraldic Voronoi realm wash + crisp inked borders (preserves every hand-drawn mountain & tree!)
  ctx.save();
  ctx.beginPath();
  for (const p of LAND_POLYS) traceGeoPoly(ctx, p, sx, sy);
  ctx.clip('nonzero');

  const vw = 720;
  const vh = 450;
  const vCanvas = document.createElement('canvas');
  vCanvas.width = vw;
  vCanvas.height = vh;
  const vctx = vCanvas.getContext('2d');
  if (vctx) {
    const imgData = vctx.createImageData(vw, vh);
    const data = imgData.data;
    const ss = state.settlements;
    const sCols = ss.map((s) => getOverlayColor(s, state, overlay)).map(hexToRgb);
    const ownerBuf = new Int16Array(vw * vh);

    for (let y = 0; y < vh; y++) {
      const gy = (y / vh) * (MAP_ROWS - 1);
      for (let x = 0; x < vw; x++) {
        const gx = (x / vw) * (MAP_COLS - 1);
        let best = 0;
        let bestD = 999999;
        for (let i = 0; i < ss.length; i++) {
          const dx2 = gx - ss[i].x;
          const dy2 = gy - ss[i].y;
          const d2 = dx2 * dx2 + dy2 * dy2;
          if (d2 < bestD) { bestD = d2; best = i; }
        }
        ownerBuf[y * vw + x] = best;
        const [fr, fg, fb] = sCols[best];

        const leftIdx = x > 0 ? ownerBuf[y * vw + x - 1] : best;
        const topIdx = y > 0 ? ownerBuf[(y - 1) * vw + x] : best;
        const left2Idx = x > 1 ? ownerBuf[y * vw + x - 2] : best;
        const top2Idx = y > 1 ? ownerBuf[(y - 2) * vw + x] : best;
        const left3Idx = x > 3 ? ownerBuf[y * vw + x - 4] : best;
        const top3Idx = y > 3 ? ownerBuf[(y - 4) * vw + x] : best;
        const isBorder1 = ss[leftIdx].ownerId !== ss[best].ownerId || ss[topIdx].ownerId !== ss[best].ownerId;
        const isBorder2 = overlay === 'faction' && (ss[left2Idx].ownerId !== ss[best].ownerId || ss[top2Idx].ownerId !== ss[best].ownerId);
        const isInnerRim = overlay === 'faction' && !isBorder1 && !isBorder2 && (ss[left3Idx].ownerId !== ss[best].ownerId || ss[top3Idx].ownerId !== ss[best].ownerId);

        const idx = (y * vw + x) * 4;
        if (isBorder1) {
          // Razor-sharp antique dark-ink border rim
          data[idx] = Math.min(255, Math.round(fr * 0.28 + 10));
          data[idx + 1] = Math.min(255, Math.round(fg * 0.28 + 8));
          data[idx + 2] = Math.min(255, Math.round(fb * 0.28 + 6));
          data[idx + 3] = overlay === 'faction' ? 255 : 238;
        } else if (isBorder2 || isInnerRim) {
          // CK3-style illuminated faction inner bevel glow!
          data[idx] = Math.min(255, Math.round(fr * 1.24 + 26));
          data[idx + 1] = Math.min(255, Math.round(fg * 1.24 + 20));
          data[idx + 2] = Math.min(255, Math.round(fb * 1.24 + 14));
          data[idx + 3] = isBorder2 ? 228 : 172;
        } else {
          data[idx] = fr;
          data[idx + 1] = fg;
          data[idx + 2] = fb;
          data[idx + 3] =
            overlay === 'faction'
              ? 116
              : overlay === 'political'
              ? 38
              : overlay === 'trade'
              ? 14
              : 90;
        }
      }
    }
    vctx.putImageData(imgData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(vCanvas, 0, 0, CACHE_W, CACHE_H);
  }

  if (!orthoReady) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const rv of WORLD_RIVERS) {
      ctx.beginPath();
      rv.pts.forEach(([lon, lat], i) => {
        const g = geoToGrid(lon, lat);
        const x = g.x * sx;
        const y = g.y * sy;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = 'rgba(28, 22, 16, 0.42)';
      ctx.lineWidth = (rv.width ?? 1.8) * 2.1;
      ctx.stroke();
      ctx.strokeStyle = '#4e6b6b';
      ctx.lineWidth = (rv.width ?? 1.8) * 1.1;
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore(); // end land clip

  // 4. Cut out inland seas only during fallback (the inked atlas already renders them beautifully!)
  if (!orthoReady) {
    ctx.save();
    ctx.lineJoin = 'round';
    for (const sea of INLAND_SEAS) {
      ctx.beginPath();
      traceGeoPoly(ctx, sea, sx, sy);
      ctx.fillStyle = '#425554';
      ctx.fill();
      ctx.strokeStyle = 'rgba(32, 24, 16, 0.72)';
      ctx.lineWidth = 2.0;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. Delicate ink rhumb lines & subtle parchment longitude/latitude grid
  ctx.save();
  ctx.strokeStyle = 'rgba(42, 30, 18, 0.11)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 8; i++) {
    const yy = (CACHE_H / 8) * i;
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(CACHE_W, yy); ctx.stroke();
  }
  for (let i = 1; i < 12; i++) {
    const xx = (CACHE_W / 12) * i;
    ctx.beginPath(); ctx.moveTo(xx, 0); ctx.lineTo(xx, CACHE_H); ctx.stroke();
  }
  ctx.restore();

  // 6. Period-authentic double-ruled antique brass map border with gilded corner brackets
  ctx.save();
  ctx.strokeStyle = 'rgba(36, 24, 12, 0.72)';
  ctx.lineWidth = 7;
  ctx.strokeRect(4, 4, CACHE_W - 8, CACHE_H - 8);
  ctx.strokeStyle = 'rgba(218, 180, 102, 0.54)';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(11, 11, CACHE_W - 22, CACHE_H - 22);
  ctx.strokeStyle = 'rgba(232, 198, 120, 0.62)';
  ctx.lineWidth = 2.0;
  const cSz = 26;
  const corners: Array<[number, number, number, number]> = [
    [16, 16, 1, 1],
    [CACHE_W - 16, 16, -1, 1],
    [16, CACHE_H - 16, 1, -1],
    [CACHE_W - 16, CACHE_H - 16, -1, -1],
  ];
  for (const [cx, cy, sxDir, syDir] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + syDir * cSz);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + sxDir * cSz, cy);
    ctx.stroke();
    ctx.fillStyle = 'rgba(232, 198, 120, 0.55)';
    ctx.beginPath();
    ctx.arc(cx + sxDir * 7, cy + syDir * 7, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // Alternating antique brass latitude/longitude degree ticks along the double-ruled border
  ctx.strokeStyle = 'rgba(226, 190, 108, 0.36)';
  ctx.lineWidth = 1.1;
  for (let tx = 48; tx < CACHE_W - 48; tx += 48) {
    ctx.beginPath(); ctx.moveTo(tx, 7.5); ctx.lineTo(tx, 14.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tx, CACHE_H - 14.5); ctx.lineTo(tx, CACHE_H - 7.5); ctx.stroke();
  }
  for (let ty = 48; ty < CACHE_H - 48; ty += 48) {
    ctx.beginPath(); ctx.moveTo(7.5, ty); ctx.lineTo(14.5, ty); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(CACHE_W - 14.5, ty); ctx.lineTo(CACHE_W - 7.5, ty); ctx.stroke();
  }
  ctx.restore();

  // 7. Elegant Antique Inked Serif Sea Labels (muted parchment cream over slate-teal water)
  const seaLabels: Array<{ text: string; lon: number; lat: number; size: number; rot?: number }> = [
    { text: 'ATLANTIC OCEAN', lon: -12.2, lat: 42.2, size: 22, rot: -0.35 },
    { text: 'NORTH SEA', lon: 3.4, lat: 56.0, size: 15 },
    { text: 'BALTIC SEA', lon: 19.2, lat: 57.6, size: 14, rot: -0.18 },
    { text: 'MEDITERRANEAN SEA', lon: 16.5, lat: 35.2, size: 21, rot: -0.04 },
    { text: 'ADRIATIC SEA', lon: 15.8, lat: 43.2, size: 11, rot: 0.58 },
    { text: 'BLACK SEA', lon: 34.4, lat: 43.4, size: 16 },
    { text: 'CASPIAN SEA', lon: 50.8, lat: 41.6, size: 14, rot: 1.48 },
    { text: 'RED SEA', lon: 38.0, lat: 24.0, size: 15, rot: 1.08 },
    { text: 'ARABIAN SEA', lon: 57.5, lat: 19.8, size: 16 },
  ];
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const sl of seaLabels) {
    const g = geoToGrid(sl.lon, sl.lat);
    ctx.save();
    ctx.translate(g.x * sx, g.y * sy);
    if (sl.rot) ctx.rotate(sl.rot);
    ctx.font = `italic 600 ${sl.size}px Cinzel, Georgia, serif`;
    ctx.fillStyle = 'rgba(14, 20, 20, 0.68)';
    ctx.fillText(sl.text, 1.8, 1.8);
    ctx.fillStyle = 'rgba(242, 228, 194, 0.72)';
    ctx.fillText(sl.text, 0, 0);
    ctx.restore();
  }
  ctx.restore();

  return c;
}

function drawRealisticTreeCluster(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number) {
  const oak = getExtraSprite('tree_oak');
  if (!oak) return;
  const sc = 0.62 + seed * 0.28;
  const drawOne = (ox: number, oy: number, sMul: number, alpha = 1) => {
    const h = 34 * sc * sMul;
    const w = h * oak.aspect;
    ctx.fillStyle = `rgba(9, 13, 7, ${(0.28 * alpha).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(ox + 2.2, oy + 3, w * 0.42, 4.6 * sc * sMul, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.drawImage(oak.canvas, ox - w * 0.5, oy - h + 4, w, h);
    ctx.globalAlpha = 1;
  };
  // Layered 4-tree woodland grove with warm sunlit crown highlights & mossy undergrowth
  drawOne(x - 10 * sc, y - 3 * sc, 0.72, 0.86);
  drawOne(x + 9 * sc, y - 2 * sc, 0.78, 0.90);
  drawOne(x + 1.5 * sc, y - 7 * sc, 0.68, 0.82);
  drawOne(x, y + 1.5 * sc, 1.0, 1.0);
  const crownGlow = ctx.createRadialGradient(x - 3 * sc, y - 16 * sc, 1, x - 3 * sc, y - 16 * sc, 13 * sc);
  crownGlow.addColorStop(0, 'rgba(248, 232, 168, 0.16)');
  crownGlow.addColorStop(1, 'rgba(248, 232, 168, 0)');
  ctx.fillStyle = crownGlow;
  ctx.beginPath(); ctx.arc(x - 3 * sc, y - 16 * sc, 13 * sc, 0, Math.PI * 2); ctx.fill();
}

function drawRealisticMountain(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number, winter: boolean) {
  const h = 24 + seed * 18;
  const w = 24 + seed * 11;
  const spurDir = seed > 0.5 ? 1 : -1;

  // Soft wide grounding valley ambient shadow
  const mg = ctx.createRadialGradient(x + 6, y + 4, w * 0.12, x + 6, y + 4, w * 1.05);
  mg.addColorStop(0, 'rgba(10, 12, 16, 0.36)');
  mg.addColorStop(1, 'rgba(10, 12, 16, 0)');
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.ellipse(x + 6, y + 4, w * 1.05, 8.5, 0.08, 0, Math.PI * 2);
  ctx.fill();

  // Secondary rocky alpine shoulder / crag spur flanking main peak
  const sx = x + spurDir * w * 0.54;
  const shPeak = h * 0.62;
  ctx.fillStyle = spurDir > 0 ? '#3a4146' : '#656962';
  ctx.beginPath();
  ctx.moveTo(sx, y - shPeak);
  ctx.lineTo(sx + spurDir * w * 0.62, y + 6);
  ctx.lineTo(sx - spurDir * w * 0.25, y + 7);
  ctx.closePath();
  ctx.fill();

  // Main peak shadowed eastern slate face with vertical rock gradient
  const darkFace = ctx.createLinearGradient(x, y - h, x + w, y + 8);
  darkFace.addColorStop(0, '#4f5558');
  darkFace.addColorStop(0.55, '#3b4145');
  darkFace.addColorStop(1, '#2f3335');
  ctx.fillStyle = darkFace;
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + w * 0.42, y - h * 0.38);
  ctx.lineTo(x + w * 1.04, y + 5);
  ctx.lineTo(x + w * 0.26, y + 9);
  ctx.lineTo(x - 1.5, y + 8);
  ctx.closePath();
  ctx.fill();

  // Carved deep shadow gully crease running down the eastern flank
  ctx.fillStyle = 'rgba(18, 22, 26, 0.34)';
  ctx.beginPath();
  ctx.moveTo(x + 1, y - h * 0.88);
  ctx.lineTo(x + w * 0.48, y + 7);
  ctx.lineTo(x + w * 0.24, y + 8.5);
  ctx.closePath();
  ctx.fill();

  // Sunlit western limestone cliff face with warm alpine ochre-grey tone
  const litFace = ctx.createLinearGradient(x - w, y + 6, x, y - h);
  litFace.addColorStop(0, '#5a5b51');
  litFace.addColorStop(0.45, '#7c7b6f');
  litFace.addColorStop(1, '#9a9688');
  ctx.fillStyle = litFace;
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x - w * 0.46, y - h * 0.32);
  ctx.lineTo(x - w * 1.05, y + 5);
  ctx.lineTo(x - w * 0.22, y + 9);
  ctx.lineTo(x + 1, y + 8);
  ctx.closePath();
  ctx.fill();

  // Jagged alpine snow cornice & windward snowfields (warmer white on lit flank, cool blue on shadow)
  const sh = winter ? h * 0.58 : h * 0.39;
  const sRatio = sh / h;
  ctx.fillStyle = '#c2d0dc'; // shaded snow side
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + w * sRatio * 0.86, y - h + sh * 0.96);
  ctx.lineTo(x + w * sRatio * 0.45, y - h + sh * 1.12);
  ctx.lineTo(x + w * sRatio * 0.14, y - h + sh * 0.88);
  ctx.lineTo(x - 1, y - h + sh * 1.14);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f3f1ea'; // sunlit snow side
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x - w * sRatio * 0.88, y - h + sh * 0.92);
  ctx.lineTo(x - w * sRatio * 0.42, y - h + sh * 1.15);
  ctx.lineTo(x - w * sRatio * 0.18, y - h + sh * 0.90);
  ctx.lineTo(x - 0.5, y - h + sh * 1.14);
  ctx.closePath();
  ctx.fill();

  // Crisp sunlit central ridgeline highlight
  ctx.strokeStyle = 'rgba(255, 248, 228, 0.48)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(x - 0.5, y - h);
  ctx.lineTo(x - 1.5, y + 4);
  ctx.stroke();

  if (winter) {
    // Light snow cap on flanking spur in winter
    ctx.fillStyle = '#e7edf2';
    ctx.beginPath();
    ctx.moveTo(sx, y - shPeak);
    ctx.lineTo(sx + spurDir * w * 0.24, y - shPeak * 0.52);
    ctx.lineTo(sx - spurDir * w * 0.12, y - shPeak * 0.58);
    ctx.closePath();
    ctx.fill();
  }
  // Subtle rocky scree talus fan & cool alpine valley mist pooling at the foot of the peak
  const baseMist = ctx.createLinearGradient(x, y + 2, x, y + 11);
  baseMist.addColorStop(0, 'rgba(202, 214, 224, 0)');
  baseMist.addColorStop(0.55, 'rgba(216, 226, 234, 0.18)');
  baseMist.addColorStop(1, 'rgba(216, 226, 234, 0)');
  ctx.fillStyle = baseMist;
  ctx.fillRect(x - w * 1.1, y + 2, w * 2.2, 9);
}

function drawCultureSettlement(
  ctx: CanvasRenderingContext2D,
  s: Settlement,
  px: number,
  py: number,
  state: GameState,
  time: number,
  zoom: number,
  selected: boolean,
  hovered: boolean,
  overlay: MapOverlayMode
) {
  const owner = state.factions[s.ownerId];
  const borderCol = getOverlayColor(s, state, overlay);
  const sc = zoom < 0.44 ? 1.15 : 1.0;

  ctx.save();
  const isIslamic = s.culture === 'islamic';
  const isByz = s.culture === 'byzantine';
  const hw = (21 + s.tier * 2.8 + (s.isCastle ? 2 : 0)) * sc;
  const hd = hw * 0.46;
  const isStone = s.tier >= 2 || s.isCastle || (s.buildings?.walls ?? 0) >= 1;
  const wallH = (isStone ? 6.8 + s.tier * 1.1 + (s.isCastle ? 1.8 : 0) : 4.2) * sc;

  // Isometric square vertices (N=back, E=right, S=front, W=left)
  const vN = { x: px, y: py - hd + 2 * sc };
  const vE = { x: px + hw, y: py + 2 * sc };
  const vS = { x: px, y: py + hd + 2 * sc };
  const vW = { x: px - hw, y: py + 2 * sc };

  const wallLight = !isStone ? '#7a593a' : isIslamic ? '#d8c096' : isByz ? '#c9b394' : '#b8b09e';
  const wallDark = !isStone ? '#553c25' : isIslamic ? '#a68b60' : isByz ? '#947e62' : '#7f786a';
  const wallTop = !isStone ? '#8c6946' : isIslamic ? '#e8d4ae' : isByz ? '#d8c5a8' : '#cec6b4';
  const roofCol = isIslamic ? '#c2935c' : isByz ? '#9e4b38' : s.isCastle ? '#3b4a5e' : '#7c3f28';

  const drawTower = (tx: number, ty: number, tw: number, th: number) => {
    // Left face (lit)
    ctx.fillStyle = wallLight;
    ctx.beginPath();
    ctx.moveTo(tx - tw, ty); ctx.lineTo(tx, ty + tw * 0.45);
    ctx.lineTo(tx, ty + tw * 0.45 - th); ctx.lineTo(tx - tw, ty - th);
    ctx.closePath(); ctx.fill();
    // Right face (shadowed)
    ctx.fillStyle = wallDark;
    ctx.beginPath();
    ctx.moveTo(tx + tw, ty); ctx.lineTo(tx, ty + tw * 0.45);
    ctx.lineTo(tx, ty + tw * 0.45 - th); ctx.lineTo(tx + tw, ty - th);
    ctx.closePath(); ctx.fill();
    // Battlement cap or pitched roof on stone corner towers
    ctx.strokeStyle = 'rgba(20,16,12,0.55)';
    ctx.lineWidth = 0.7;
    if (isStone) {
      ctx.fillStyle = roofCol;
      ctx.beginPath();
      ctx.moveTo(tx, ty - th - tw * 1.15);
      ctx.lineTo(tx - tw - 0.8 * sc, ty - th + 0.2 * sc);
      ctx.lineTo(tx, ty + tw * 0.45 - th + 0.6 * sc);
      ctx.lineTo(tx + tw + 0.8 * sc, ty - th + 0.2 * sc);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {
      ctx.fillStyle = wallTop;
      ctx.beginPath();
      ctx.moveTo(tx, ty - tw * 0.45 - th); ctx.lineTo(tx + tw, ty - th);
      ctx.lineTo(tx, ty + tw * 0.45 - th); ctx.lineTo(tx - tw, ty - th);
      ctx.closePath(); ctx.fill();
    }
  };

  // Selection / hover / capital square highlight
  if (selected || hovered || s.isCapital) {
    ctx.strokeStyle = selected ? '#f2cf78' : hovered ? '#e0d3b6' : `${borderCol}cc`;
    ctx.lineWidth = selected ? 2.6 : hovered ? 1.8 : 1.3;
    ctx.beginPath();
    ctx.moveTo(vN.x, vN.y - 3 * sc);
    ctx.lineTo(vE.x + 4 * sc, vE.y);
    ctx.lineTo(vS.x, vS.y + 3 * sc);
    ctx.lineTo(vW.x - 4 * sc, vW.y);
    ctx.closePath();
    ctx.stroke();
  }

  // Deep ambient-occlusion grounding halo + castle moat water ring
  const aoRad = hw * 1.48;
  const ao = ctx.createRadialGradient(px, py + 4 * sc, hw * 0.2, px, py + 4 * sc, aoRad);
  ao.addColorStop(0, 'rgba(8, 10, 8, 0.42)');
  ao.addColorStop(0.65, 'rgba(10, 12, 10, 0.22)');
  ao.addColorStop(1, 'rgba(10, 12, 10, 0)');
  ctx.fillStyle = ao;
  ctx.beginPath();
  ctx.ellipse(px, py + 4 * sc, aoRad, hd * 1.52, 0, 0, Math.PI * 2);
  ctx.fill();

  if (s.isCastle && s.tier >= 2) {
    ctx.strokeStyle = 'rgba(72, 122, 138, 0.58)';
    ctx.lineWidth = 4.2 * sc;
    ctx.beginPath();
    ctx.moveTo(vN.x, vN.y - 3.5 * sc);
    ctx.lineTo(vE.x + 5.2 * sc, vE.y);
    ctx.lineTo(vS.x, vS.y + 3.8 * sc);
    ctx.lineTo(vW.x - 5.2 * sc, vW.y);
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(196, 228, 236, 0.35)';
    ctx.lineWidth = 1.0 * sc;
    ctx.stroke();
  }

  // Soft square ground shadow
  ctx.fillStyle = 'rgba(10, 12, 10, 0.44)';
  ctx.beginPath();
  ctx.moveTo(vN.x + 3 * sc, vN.y + 3 * sc);
  ctx.lineTo(vE.x + 5 * sc, vE.y + 4 * sc);
  ctx.lineTo(vS.x + 3 * sc, vS.y + 5 * sc);
  ctx.lineTo(vW.x + 1 * sc, vW.y + 4 * sc);
  ctx.closePath(); ctx.fill();

  // Cobblestone square courtyard floor
  ctx.fillStyle = isStone ? '#b8a98e' : '#8d7856';
  ctx.beginPath();
  ctx.moveTo(vN.x, vN.y); ctx.lineTo(vE.x, vE.y);
  ctx.lineTo(vS.x, vS.y); ctx.lineTo(vW.x, vW.y);
  ctx.closePath(); ctx.fill();

  // Back NW & NE square walls (drawn behind the central keep)
  ctx.fillStyle = wallLight;
  ctx.beginPath();
  ctx.moveTo(vW.x, vW.y); ctx.lineTo(vN.x, vN.y);
  ctx.lineTo(vN.x, vN.y - wallH); ctx.lineTo(vW.x, vW.y - wallH);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = wallDark;
  ctx.beginPath();
  ctx.moveTo(vN.x, vN.y); ctx.lineTo(vE.x, vE.y);
  ctx.lineTo(vE.x, vE.y - wallH); ctx.lineTo(vN.x, vN.y - wallH);
  ctx.closePath(); ctx.fill();

  // Back N corner bastion tower
  const towerW = (isStone ? 3.8 : 2.6) * sc;
  const towerH = wallH + (isStone ? 3.8 : 2.0) * sc;
  drawTower(vN.x, vN.y, towerW, towerH);

  // Central city keep sprite seated cleanly inside the enclosed square walls
  const citySprite = getExtraSprite(isIslamic ? 'city_islamic' : isByz ? 'city_byzantine' : 'city_western');
  const spriteH = (30 + s.tier * 4.5 + (s.isCastle ? 5 : 0)) * sc;
  if (citySprite) {
    const sw = spriteH * citySprite.aspect;
    ctx.drawImage(citySprite.canvas, px - sw * 0.5, py - spriteH + 6 * sc, sw, spriteH);
  }

  // Front SW & SE crenellated curtain walls
  ctx.fillStyle = wallLight;
  ctx.beginPath();
  ctx.moveTo(vW.x, vW.y); ctx.lineTo(vS.x, vS.y);
  ctx.lineTo(vS.x, vS.y - wallH); ctx.lineTo(vW.x, vW.y - wallH);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(28,22,16,0.5)'; ctx.lineWidth = 0.8; ctx.stroke();

  ctx.fillStyle = wallDark;
  ctx.beginPath();
  ctx.moveTo(vS.x, vS.y); ctx.lineTo(vE.x, vE.y);
  ctx.lineTo(vE.x, vE.y - wallH); ctx.lineTo(vS.x, vS.y - wallH);
  ctx.closePath(); ctx.fill();
  ctx.stroke();

  // Crisp parapet rim & carved crenellated merlons along front square walls
  if (isStone) {
    ctx.strokeStyle = wallTop;
    ctx.lineWidth = 1.6 * sc;
    ctx.beginPath();
    ctx.moveTo(vW.x, vW.y - wallH);
    ctx.lineTo(vS.x, vS.y - wallH);
    ctx.lineTo(vE.x, vE.y - wallH);
    ctx.stroke();
    const merlonCount = 5;
    for (let mi = 1; mi <= merlonCount; mi++) {
      const t = mi / (merlonCount + 1);
      // SW front wall merlon
      const mx1 = vW.x + (vS.x - vW.x) * t;
      const my1 = vW.y + (vS.y - vW.y) * t - wallH;
      ctx.fillStyle = wallLight;
      ctx.fillRect(mx1 - 1.2 * sc, my1 - 2.0 * sc, 2.4 * sc, 2.1 * sc);
      // SE front wall merlon
      const mx2 = vS.x + (vE.x - vS.x) * t;
      const my2 = vS.y + (vE.y - vS.y) * t - wallH;
      ctx.fillStyle = wallDark;
      ctx.fillRect(mx2 - 1.2 * sc, my2 - 2.0 * sc, 2.4 * sc, 2.1 * sc);
    }
  }

  // Arched dark-oak double wooden gatehouse door on SW front wall
  const gx = (vW.x + vS.x) * 0.5;
  const gy = (vW.y + vS.y) * 0.5;
  const dw = 4.6 * sc;
  const dh = Math.min(wallH * 0.72, 5.4 * sc);
  ctx.fillStyle = '#3a2414';
  ctx.strokeStyle = '#d6c8ad';
  ctx.lineWidth = 1.0 * sc;
  ctx.beginPath();
  ctx.moveTo(gx - dw * 0.5, gy - 0.6 * sc);
  ctx.lineTo(gx - dw * 0.5, gy - dh * 0.62);
  ctx.quadraticCurveTo(gx, gy - dh * 1.15, gx + dw * 0.5, gy - dh * 0.62);
  ctx.lineTo(gx + dw * 0.5, gy + 0.8 * sc);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Vertical double-door center seam & iron hinge straps
  ctx.strokeStyle = '#1b1008';
  ctx.lineWidth = 0.8 * sc;
  ctx.beginPath();
  ctx.moveTo(gx, gy + 0.1 * sc);
  ctx.lineTo(gx, gy - dh * 0.9);
  ctx.stroke();
  if (isStone) {
    // Subtle dark arrow slits & warm amber gatehouse lanterns flanking the arched portal
    ctx.fillStyle = 'rgba(18, 14, 10, 0.72)';
    for (const off of [-0.26, 0.26]) {
      const slx1 = vW.x + (vS.x - vW.x) * (0.5 + off);
      const sly1 = vW.y + (vS.y - vW.y) * (0.5 + off) - wallH * 0.56;
      ctx.fillRect(slx1 - 0.5 * sc, sly1 - 1.2 * sc, 1.0 * sc, 2.5 * sc);
      const slx2 = vS.x + (vE.x - vS.x) * (0.5 + off);
      const sly2 = vS.y + (vE.y - vS.y) * (0.5 + off) - wallH * 0.56;
      ctx.fillRect(slx2 - 0.5 * sc, sly2 - 1.2 * sc, 1.0 * sc, 2.5 * sc);
    }
    const flicker = 0.72 + Math.sin(time * 6.5 + s.id.length * 1.7) * 0.18;
    ctx.fillStyle = `rgba(255, 198, 92, ${flicker.toFixed(2)})`;
    for (const lx of [gx - dw * 0.66, gx + dw * 0.66]) {
      ctx.beginPath();
      ctx.arc(lx, gy - dh * 0.58, 1.15 * sc, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle warm golden hearth glow on major capitals & Tier 3+ metropolises
  if (s.isCapital || s.tier >= 3) {
    const hGlow = ctx.createRadialGradient(px, py - 4 * sc, 2, px, py - 4 * sc, hw * 0.95);
    hGlow.addColorStop(0, `rgba(255, 206, 112, ${0.18 + Math.sin(time * 2.2 + s.x) * 0.04})`);
    hGlow.addColorStop(1, 'rgba(255, 190, 90, 0)');
    ctx.fillStyle = hGlow;
    ctx.beginPath();
    ctx.arc(px, py - 4 * sc, hw * 0.95, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dual flickering warm gatehouse braziers flanking the oak door on stone strongholds
  if (isStone) {
    const flk = 0.65 + Math.sin(time * 9.5 + s.x * 1.7) * 0.25;
    for (const bxOff of [-dw * 0.9, dw * 0.9]) {
      const bx = gx + bxOff;
      const by = gy - 1.4 * sc;
      const br = ctx.createRadialGradient(bx, by, 0.5, bx, by, 5.2 * sc);
      br.addColorStop(0, `rgba(255, 224, 130, ${flk})`);
      br.addColorStop(0.5, `rgba(255, 130, 36, ${flk * 0.55})`);
      br.addColorStop(1, 'rgba(255, 90, 12, 0)');
      ctx.fillStyle = br;
      ctx.beginPath();
      ctx.arc(bx, by, 5.2 * sc, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle horizontal stone masonry courses across front SW curtain wall
  if (isStone && wallH > 5 * sc) {
    ctx.strokeStyle = 'rgba(32, 26, 20, 0.22)';
    ctx.lineWidth = 0.6 * sc;
    for (let rowM = 1; rowM <= 2; rowM++) {
      const mf = rowM / 3;
      ctx.beginPath();
      ctx.moveTo(vW.x, vW.y - wallH * mf);
      ctx.lineTo(vS.x, vS.y - wallH * mf);
      ctx.lineTo(vE.x, vE.y - wallH * mf);
      ctx.stroke();
    }
  }

  // W, E, and S corner bastion towers framing the square perimeter
  drawTower(vW.x, vW.y, towerW, towerH);
  drawTower(vE.x, vE.y, towerW, towerH);
  drawTower(vS.x, vS.y, towerW * 1.05, towerH);

  // Flowing double-tailed swallowtail heraldic banner with gilded finial orb
  const wave = Math.sin(time * 4.2 + s.x) * 2.1;
  const fx = px + 2 * sc;
  const fy = py - spriteH + 8 * sc;
  ctx.strokeStyle = '#1b140d';
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(fx, fy + 8 * sc); ctx.lineTo(fx, fy - 15 * sc); ctx.stroke();
  ctx.fillStyle = '#e8c468';
  ctx.beginPath(); ctx.arc(fx, fy - 15.8 * sc, 1.8 * sc, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = owner.color;
  ctx.beginPath();
  ctx.moveTo(fx, fy - 14.5 * sc);
  ctx.quadraticCurveTo(fx + 7 * sc, fy - 14 * sc + wave * 0.6, fx + 15 * sc, fy - 13 * sc + wave);
  ctx.lineTo(fx + 10.5 * sc, fy - 9.8 * sc + wave * 0.7);
  ctx.lineTo(fx + 14.5 * sc, fy - 6.6 * sc + wave * 0.9);
  ctx.quadraticCurveTo(fx + 7 * sc, fy - 6.5 * sc + wave * 0.4, fx, fy - 5.5 * sc);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(246, 224, 152, 0.55)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
  // Gilded swallowtail banner tassels & warm glowing city window pinpoints on Tier 2+ settlements
  ctx.fillStyle = '#f6d474';
  ctx.beginPath();
  ctx.arc(fx + 15 * sc, fy - 13 * sc + wave, 1.0 * sc, 0, Math.PI * 2);
  ctx.arc(fx + 14.5 * sc, fy - 6.6 * sc + wave * 0.9, 1.0 * sc, 0, Math.PI * 2);
  ctx.fill();
  if (s.tier >= 2) {
    const winFlick = 0.55 + Math.sin(time * 3.1 + s.x * 2.3) * 0.18;
    ctx.fillStyle = `rgba(255, 220, 128, ${winFlick.toFixed(3)})`;
    const winOffsets: Array<[number, number]> = s.tier >= 3
      ? [[-6, -5], [-2, -7], [5, -6], [8, -4], [0, -10]]
      : [[-4, -4], [4, -4]];
    for (const [wx, wy] of winOffsets) {
      ctx.fillRect(px + wx * sc, py + wy * sc, 1.6 * sc, 2.0 * sc);
    }
  }

  if (s.siegedByArmyId) {
    // Flickering siege glow + miniature pitched war tents + rising smoke plumes & live glowing fire embers!
    const glow = ctx.createRadialGradient(px, py - 10 * sc, 2, px, py - 10 * sc, 30 * sc);
    glow.addColorStop(0, `rgba(255, 134, 34, ${0.52 + Math.sin(time * 7.2) * 0.16})`);
    glow.addColorStop(0.55, `rgba(210, 62, 16, ${0.18 + Math.sin(time * 5.1) * 0.06})`);
    glow.addColorStop(1, 'rgba(255, 80, 10, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(px, py - 10 * sc, 30 * sc, 0, Math.PI * 2); ctx.fill();

    // Ring of tiny pitched siege camp tents encircling the walls
    const tentOffsets = [[-22, 8], [-15, 14], [19, 10], [23, -2]];
    for (const [ox, oy] of tentOffsets) {
      const tx = px + ox * sc;
      const ty = py + oy * sc;
      ctx.fillStyle = '#e8dcc0';
      ctx.strokeStyle = '#3a2b1c';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(tx, ty - 7 * sc);
      ctx.lineTo(tx - 5 * sc, ty + 1 * sc);
      ctx.lineTo(tx + 5 * sc, ty + 1 * sc);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    // Animated rising charcoal smoke puffs
    for (let k = 0; k < 4; k++) {
      const phase = ((time * 0.52 + k * 0.25) % 1);
      const smX = px + (k - 1.5) * 6 * sc + Math.sin(time * 1.4 + k * 1.3) * 4.5 * sc;
      const smY = py - (13 + phase * 28) * sc;
      ctx.fillStyle = `rgba(38, 34, 30, ${(1 - phase) * 0.44})`;
      ctx.beginPath();
      ctx.arc(smX, smY, (3.6 + phase * 7.2) * sc, 0, Math.PI * 2);
      ctx.fill();
    }
    // Bright rising orange ember sparks above burning siege works
    for (let e = 0; e < 5; e++) {
      const ep = ((time * 0.95 + e * 0.2) % 1);
      const ex = px + Math.sin(time * 2.8 + e * 2.1) * 9 * sc + (e - 2) * 3 * sc;
      const ey = py - (8 + ep * 26) * sc;
      ctx.fillStyle = `rgba(255, ${188 - Math.round(ep * 80)}, 64, ${(1 - ep) * 0.92})`;
      ctx.beginPath();
      ctx.arc(ex, ey, (1.4 - ep * 0.6) * sc, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (s.isCapital) {
    // Subtle breathing gilded radiance beneath imperial & royal capitals
    const capAlpha = 0.22 + Math.sin(time * 1.8 + s.x) * 0.06;
    const cg = ctx.createRadialGradient(px, py - 6 * sc, 2, px, py - 6 * sc, 26 * sc);
    cg.addColorStop(0, `rgba(244, 212, 128, ${capAlpha.toFixed(3)})`);
    cg.addColorStop(1, 'rgba(244, 212, 128, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.arc(px, py - 6 * sc, 26 * sc, 0, Math.PI * 2); ctx.fill();
  }

  const showLabel =
    selected || hovered || zoom >= 0.58 ||
    (zoom >= 0.36 && (s.isCapital || s.tier >= 4 || s.id === 'jerusalem' || s.id === 'rome' || s.id === 'constantinople')) ||
    (zoom < 0.36 && (s.isCapital || s.id === 'jerusalem'));

  if (showLabel) {
    const ls = zoom < 0.45 ? Math.min(1.75, 0.72 / Math.max(0.28, zoom)) : 1.0;
    const ly = py + 15 * sc;
    ctx.font = s.isCapital ? `700 ${Math.round(10 * ls)}px Cinzel, Georgia, serif` : `600 ${Math.round(9 * ls)}px Manrope, sans-serif`;
    const tw = ctx.measureText(s.name).width;
    const hBox = Math.round(13.5 * ls);
    const pw = Math.max(42 * ls, tw + 14 * ls);
    // Crisp drop shadow beneath parchment plaque
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.fillRect(px - pw * 0.5 + 1.2, ly - hBox * 0.5 + 1.8, pw, hBox);
    ctx.fillStyle = overlay === 'faction' ? 'rgba(13, 10, 8, 0.95)' : 'rgba(16, 12, 9, 0.92)';
    ctx.fillRect(px - pw * 0.5, ly - hBox * 0.5, pw, hBox);
    ctx.strokeStyle = selected ? '#f5d47a' : s.isCapital ? 'rgba(226, 188, 98, 0.85)' : owner.color;
    ctx.lineWidth = selected ? 1.9 : overlay === 'faction' ? 1.5 : 1.1;
    ctx.strokeRect(px - pw * 0.5, ly - hBox * 0.5, pw, hBox);
    ctx.fillStyle = owner.color;
    ctx.fillRect(px - pw * 0.5, ly - hBox * 0.5, (overlay === 'faction' ? 5.2 : 3.5) * ls, hBox);
    if (s.isCapital) {
      ctx.fillStyle = 'rgba(235, 198, 106, 0.65)';
      ctx.fillRect(px - pw * 0.5, ly + hBox * 0.5 - 1.2 * ls, pw, 1.2 * ls);
    }
    ctx.fillStyle = '#f6ecd7';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.name, px + (overlay === 'faction' ? 2.2 : 1.5) * ls, ly + 0.3);
  }
  ctx.restore();
}

function drawArmyHost(ctx: CanvasRenderingContext2D, army: Army, px: number, py: number, state: GameState, time: number, selected: boolean) {
  const owner = state.factions[army.ownerId];
  const men = getArmyMen(army.regiments);
  const dirPack = getCampaignArmySprite(army.facing, owner.id, owner.color);
  const gallop = army.isMarching ? Math.sin(time * 10 + army.x) : 0;
  const bob = army.isMarching ? Math.abs(gallop) * 3.4 : Math.sin(time * 2.2 + army.x) * 0.6;

  ctx.save();
  // Soft two-tier grounded contact shadow beneath warhorse & standard bearer
  const shGrad = ctx.createRadialGradient(px + 1, py + 3, 2, px + 1, py + 3, 19);
  shGrad.addColorStop(0, 'rgba(8, 10, 8, 0.54)');
  shGrad.addColorStop(1, 'rgba(8, 10, 8, 0)');
  ctx.fillStyle = shGrad;
  ctx.beginPath(); ctx.ellipse(px + 1, py + 3, 19, 7.6, 0, 0, Math.PI * 2); ctx.fill();

  if (selected) {
    // Authentic Medieval II Movement Points radial ring with soft outer aura around selected army
    const maxMp = getArmyMaxMp(army);
    const mpFrac = Math.max(0, Math.min(1, (army.movePoints ?? maxMp) / Math.max(1, maxMp)));
    const selGlow = ctx.createRadialGradient(px, py + 3, 12, px, py + 3, 28);
    selGlow.addColorStop(0, 'rgba(242, 207, 120, 0.16)');
    selGlow.addColorStop(1, 'rgba(242, 207, 120, 0)');
    ctx.fillStyle = selGlow;
    ctx.beginPath(); ctx.ellipse(px, py + 3, 28, 12.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(15, 12, 9, 0.78)';
    ctx.lineWidth = 4.8;
    ctx.beginPath(); ctx.ellipse(px, py + 3, 24, 10.5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = mpFrac > 0.05 ? '#4ade80' : '#ef4444';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(px, py + 3, 24, 10.5, 0, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * Math.max(0.06, mpFrac));
    ctx.stroke();
    ctx.strokeStyle = '#f5d47a';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(px, py + 3, 19.5, 8.2, 0, 0, Math.PI * 2); ctx.stroke();
    // Subtle rotating dashed outer command ring & crisp facing chevron
    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.lineDashOffset = -time * 14;
    ctx.strokeStyle = 'rgba(248, 224, 146, 0.52)';
    ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.ellipse(px, py + 3, 28.5, 12.6, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    const chevDist = 29 + Math.sin(time * 4.5) * 1.8;
    const fx = Math.cos(army.facing);
    const fy = Math.sin(army.facing) * 0.44;
    const cx = px + fx * chevDist;
    const cy = py + 3 + fy * chevDist;
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.moveTo(cx + fx * 5.2, cy + fy * 5.2);
    ctx.lineTo(cx - fy * 4.2, cy + fx * 2.2);
    ctx.lineTo(cx + fy * 4.2, cy - fx * 2.2);
    ctx.closePath();
    ctx.fill();
  }

  // Crusaders shine with a warm golden Papal halo ring
  if (army.isCrusading) {
    const cg = ctx.createRadialGradient(px, py + 2, 4, px, py + 2, 29);
    cg.addColorStop(0, `rgba(255, 224, 118, ${0.38 + Math.sin(time * 3.8) * 0.09})`);
    cg.addColorStop(1, 'rgba(255, 200, 60, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.ellipse(px, py + 2, 29, 14, 0, 0, Math.PI * 2); ctx.fill();
  }

  // Animated marching dust puffs trailing behind moving hosts
  if (army.isMarching) {
    for (let k = 0; k < 4; k++) {
      const ph = (time * 1.8 + k * 0.25) % 1;
      const dx = px - Math.cos(army.facing) * (8 + ph * 20);
      const dy = py + 3 - ph * 6;
      ctx.fillStyle = `rgba(222, 202, 166, ${(1 - ph) * 0.38})`;
      ctx.beginPath();
      ctx.arc(dx, dy, 3.0 + ph * 5.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ornate gilded swallowtail heraldic army standard with brass ferrule & central stripe
  const wave = Math.sin(time * 4.8 + army.y) * 2.1;
  ctx.strokeStyle = '#1b140d'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(px - 11, py + 1); ctx.lineTo(px - 11, py - 38); ctx.stroke();
  ctx.strokeStyle = 'rgba(232, 198, 116, 0.35)'; ctx.lineWidth = 0.8;
  ctx.beginPath(); ctx.moveTo(px - 11.4, py + 1); ctx.lineTo(px - 11.4, py - 38); ctx.stroke();
  ctx.fillStyle = '#f0cb72';
  ctx.beginPath(); ctx.arc(px - 11, py - 38.8, 2.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = owner.color;
  ctx.beginPath();
  ctx.moveTo(px - 11, py - 36.2);
  ctx.quadraticCurveTo(px - 3, py - 35.6 + wave * 0.35, px + 6.5, py - 33.4 + wave * 0.55);
  ctx.lineTo(px + 2, py - 29.4 + wave * 0.4);
  ctx.lineTo(px + 6, py - 25.4 + wave * 0.45);
  ctx.lineTo(px - 11, py - 23);
  ctx.closePath(); ctx.fill();
  // Heraldic accent stripe & silk sunlit highlight
  ctx.strokeStyle = owner.accentColor;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(px - 10, py - 29.6);
  ctx.lineTo(px + 1.5, py - 29.4 + wave * 0.4);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(248, 226, 156, 0.72)';
  ctx.lineWidth = 0.85;
  ctx.stroke();
  // Gilded heraldic silk tassel tips dangling from the swallowtail points
  ctx.fillStyle = '#f6d474';
  ctx.beginPath();
  ctx.arc(px + 6.5, py - 33.4 + wave * 0.55, 1.35, 0, Math.PI * 2);
  ctx.arc(px + 6.0, py - 25.4 + wave * 0.45, 1.35, 0, Math.PI * 2);
  ctx.fill();

  if (dirPack) {
    const h = 42;
    const w = h * dirPack.sprite.aspect;
    ctx.save();
    ctx.translate(px, py + 2 - bob);
    ctx.scale(dirPack.flipX, 1);
    ctx.drawImage(dirPack.sprite.canvas, -w * 0.5, -h + 3, w, h);
    ctx.restore();
  }

  // Crisp antique-brass troop counter plaque with drop shadow & veteran gold bottom bar for major hosts
  const isMajorHost = men >= 500;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(px - 17, py - 47, 36, 13);
  ctx.fillStyle = 'rgba(15, 12, 9, 0.94)';
  ctx.fillRect(px - 18, py - 48.5, 36, 13);
  ctx.strokeStyle = selected ? '#f9df92' : isMajorHost ? '#e6be60' : owner.accentColor;
  ctx.lineWidth = selected ? 1.5 : 1.0;
  ctx.strokeRect(px - 18, py - 48.5, 36, 13);
  ctx.fillStyle = owner.color;
  ctx.fillRect(px - 17, py - 47.5, 3.5, 11);
  if (isMajorHost) {
    ctx.fillStyle = '#e8c468';
    ctx.fillRect(px - 18, py - 36.7, 36, 1.3);
  }
  ctx.fillStyle = '#f8f0dc';
  ctx.font = '700 9px Manrope, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${men}`, px + 1.8, py - 41.8);
  ctx.restore();
}

function drawNavalFleet(
  ctx: CanvasRenderingContext2D,
  flt: NavalFleet,
  px: number,
  py: number,
  state: GameState,
  time: number,
  selected: boolean
) {
  const owner = state.factions[flt.ownerId];
  const bob = Math.sin(time * 2.6 + flt.x) * 2.0;
  const tilt = Math.sin(time * 1.9 + flt.y) * 0.04;
  const dir = Math.cos(flt.facing) >= 0 ? 1 : -1;

  ctx.save();
  // Soft water contact shadow & animated dual-ring foaming ocean wake
  const wg = ctx.createRadialGradient(px, py + 7, 4, px, py + 7, 25);
  wg.addColorStop(0, 'rgba(6, 18, 28, 0.48)');
  wg.addColorStop(1, 'rgba(6, 18, 28, 0)');
  ctx.fillStyle = wg;
  ctx.beginPath();
  ctx.ellipse(px, py + 7, 24, 9.5, 0, 0, Math.PI * 2);
  ctx.fill();

  for (let rk = 0; rk < 2; rk++) {
    const phase = ((time * 12 + rk * 6) % 12);
    const ripR = 14 + phase * 1.15;
    ctx.strokeStyle = `rgba(220, 244, 252, ${Math.max(0.05, 0.42 - phase * 0.032).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(px, py + 6, ripR, ripR * 0.38, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Trailing whitewater V-wake feathering behind the moving hull
  ctx.strokeStyle = 'rgba(232, 248, 255, 0.34)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(px - dir * 16, py + 5.5);
  ctx.lineTo(px - dir * 34, py + 1.5);
  ctx.moveTo(px - dir * 16, py + 7.5);
  ctx.lineTo(px - dir * 32, py + 11.5);
  ctx.stroke();

  if (selected) {
    ctx.strokeStyle = 'rgba(245, 215, 140, 0.92)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(px, py + 6, 28, 12, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.translate(px, py + bob);
  ctx.rotate(tilt * dir);
  ctx.scale(dir, 1);

  // Curved bowsprit spar jutting forward
  ctx.strokeStyle = '#332011';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(13, -3);
  ctx.lineTo(25, -9);
  ctx.stroke();

  // Stern steering rudder blade
  ctx.fillStyle = '#2d1c0f';
  ctx.fillRect(-20, 0, 4, 7.5);

  // Curved oak cog hull with raised sterncastle & forecastle towers
  const hullGrad = ctx.createLinearGradient(0, -10, 0, 7);
  hullGrad.addColorStop(0, '#6e4926');
  hullGrad.addColorStop(0.55, '#4b3019');
  hullGrad.addColorStop(1, '#26170b');
  ctx.fillStyle = hullGrad;
  ctx.strokeStyle = '#1b0f07';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(-19, -9); // sterncastle top aft
  ctx.lineTo(-10, -9);
  ctx.lineTo(-9, -3);
  ctx.lineTo(9, -3);
  ctx.lineTo(11, -7); // forecastle
  ctx.lineTo(18, -7);
  ctx.quadraticCurveTo(21, 1, 13, 6.5);
  ctx.lineTo(-14, 6.5);
  ctx.quadraticCurveTo(-20, 2, -19, -9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Planked timber wale stripe & row of painted round war shields along the gunwale
  ctx.strokeStyle = '#8b623a';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(-16, 1.5);
  ctx.lineTo(15, 1.2);
  ctx.stroke();
  for (let si = -10; si <= 10; si += 5) {
    ctx.fillStyle = si % 10 === 0 ? owner.color : '#d9c8a4';
    ctx.beginPath();
    ctx.arc(si, -2.5, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#24160b';
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }

  // Rope rigging stays bracing the mast
  ctx.strokeStyle = 'rgba(218, 200, 162, 0.55)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(0, -32);
  ctx.lineTo(23, -8.5);
  ctx.moveTo(0, -32);
  ctx.lineTo(-17, -8.5);
  ctx.stroke();

  // Main oak mast & wooden crow's nest lookout
  ctx.strokeStyle = '#2a1a0d';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, -3);
  ctx.lineTo(0, -34);
  ctx.stroke();
  ctx.fillStyle = '#4c321b';
  ctx.fillRect(-3.6, -28.5, 7.2, 3.0);
  ctx.strokeStyle = '#1e1208';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(-3.6, -28.5, 7.2, 3.0);

  // Horizontal wooden yardarm spar
  ctx.strokeStyle = '#311f10';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-12, -24.5);
  ctx.lineTo(12, -24.5);
  ctx.stroke();

  // Billowing shaded square canvas sail with heraldic cross & faction stripe
  const billow = Math.sin(time * 3.6 + flt.y) * 2.0;
  const sailGrad = ctx.createLinearGradient(-10, -24, 12, -8);
  sailGrad.addColorStop(0, '#fcf4e0');
  sailGrad.addColorStop(0.6, '#e7d7b4');
  sailGrad.addColorStop(1, '#baa682');
  ctx.fillStyle = sailGrad;
  ctx.strokeStyle = 'rgba(60, 42, 24, 0.55)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(-10.5, -24);
  ctx.lineTo(10.5, -24);
  ctx.quadraticCurveTo(14.5 + billow, -15, 8.5, -6.5);
  ctx.quadraticCurveTo(1.5 + billow * 0.5, -8.5, -9.5, -6.5);
  ctx.quadraticCurveTo(-4.5 + billow, -15, -10.5, -24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Subtle vertical sewn sailcloth seam lines
  ctx.strokeStyle = 'rgba(92, 68, 42, 0.24)';
  ctx.lineWidth = 0.7;
  for (const sx of [-5.5, 5.5]) {
    ctx.beginPath();
    ctx.moveTo(sx, -23.5);
    ctx.quadraticCurveTo(sx + billow * 0.6, -15, sx - 0.5, -7.2);
    ctx.stroke();
  }
  // Heraldic faction cross across the billowing sail
  ctx.fillStyle = owner.color;
  ctx.fillRect(-1.6 + billow * 0.35, -21.5, 3.4, 12.2);
  ctx.fillRect(-5.2 + billow * 0.35, -17.0, 10.6, 3.2);

  // Warm flickering amber stern lantern mounted aft of the sterncastle
  const lFlick = 0.72 + Math.sin(time * 8.4 + flt.x * 1.9) * 0.20;
  const lg = ctx.createRadialGradient(-18.5, -11.5, 0.4, -18.5, -11.5, 5.6);
  lg.addColorStop(0, `rgba(255, 228, 140, ${lFlick.toFixed(3)})`);
  lg.addColorStop(0.5, `rgba(255, 148, 44, ${(lFlick * 0.48).toFixed(3)})`);
  lg.addColorStop(1, 'rgba(255, 120, 20, 0)');
  ctx.fillStyle = lg;
  ctx.beginPath(); ctx.arc(-18.5, -11.5, 5.6, 0, Math.PI * 2); ctx.fill();

  // Gilded brass masthead finial orb & fluttering swallowtail faction pennant atop the mast
  ctx.fillStyle = '#f2cc6c';
  ctx.beginPath(); ctx.arc(0, -34.6, 1.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = owner.color;
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.lineTo(14, -31.5 + billow * 0.35);
  ctx.lineTo(10.5, -29.2 + billow * 0.25);
  ctx.lineTo(14, -27.2 + billow * 0.3);
  ctx.lineTo(0, -27.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(248, 226, 156, 0.65)';
  ctx.lineWidth = 0.65;
  ctx.stroke();

  // Reset rotation & flip for crisp beveled antique-brass fleet plaque
  ctx.scale(dir, 1);
  ctx.rotate(-tilt * dir);
  const label = flt.embarkedArmyId ? `${flt.ships}⚑` : `${flt.ships}`;
  ctx.fillStyle = 'rgba(10, 16, 24, 0.94)';
  ctx.fillRect(-16.5, -47, 33, 12.5);
  ctx.strokeStyle = selected ? '#f5d78c' : owner.color;
  ctx.lineWidth = selected ? 1.4 : 1.05;
  ctx.strokeRect(-16.5, -47, 33, 12.5);
  ctx.fillStyle = '#f8eed8';
  ctx.font = '700 8.5px Manrope, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, -40.5);
  ctx.restore();
}

export function renderWorldMap(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: GameState,
  tiles: TileData[][],
  cam: CameraState,
  time: number,
  overlay: MapOverlayMode,
  selectedSettlementId: string | null,
  selectedArmyId: string | null,
  hoveredSettlementId: string | null,
  armyPositions: Map<string, { x: number; y: number }>,
  settlementPositions: Map<string, { x: number; y: number }>,
  fleetPositions?: Map<string, { x: number; y: number }>,
  selectedFleetId?: string | null
) {
  ctx.fillStyle = '#0d2230';
  ctx.fillRect(0, 0, width, height);

  const halfVisW = width * 0.5 / cam.zoom + TILE_W * 2;
  const halfVisH = height * 0.5 / cam.zoom + TILE_H * 3;
  const minWX = cam.x - halfVisW;
  const maxWX = cam.x + halfVisW;
  const minWY = cam.y - halfVisH;
  const maxWY = cam.y + halfVisH;

  ctx.save();
  ctx.translate(width * 0.5, height * 0.5);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);

  // 1. Draw silky-sharp pre-baked vector continent & smooth Voronoi faction map!
  const baked = getOrBakeContinentCanvas(state, tiles, overlay);
  const worldLeft = -MAP_COLS * 0.5 * TILE_W;
  const worldW = (MAP_COLS - 1) * TILE_W;
  const worldTop = -2 * ELEV_STEP;
  const worldH = (MAP_ROWS - 1) * TILE_H;
  if (baked) {
    ctx.drawImage(baked, worldLeft, worldTop, worldW, worldH);
  }

  // 2. Medieval cobbled roads & dotted sea-lanes with animated merchant galleys
  const settlements = state.settlements;
  const byId = new Map<string, Settlement>();
  for (const s of settlements) byId.set(s.id, s);
  const drawn = new Set<string>();
  for (const s of settlements) {
    const p1 = gridToIso(s.x, s.y, 2);
    for (const nid of s.neighbors) {
      const key = s.id < nid ? `${s.id}__${nid}` : `${nid}__${s.id}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      const ns = byId.get(nid);
      if (!ns) continue;
      const p2 = gridToIso(ns.x, ns.y, 2);
      if ((p1.x < minWX && p2.x < minWX) || (p1.x > maxWX && p2.x > maxWX) || (p1.y < minWY && p2.y < minWY) || (p1.y > maxWY && p2.y > maxWY)) continue;

      const isTrade = s.ownerId !== ns.ownerId && getRelation(state, s.ownerId, ns.ownerId)?.tradeAgreement;
      const midC = Math.round((s.x + ns.x) * 0.5);
      const midR = Math.round((s.y + ns.y) * 0.5);
      const midTile = tiles[midR]?.[midC];
      const isSeaLane = midTile && (midTile.terrain === 'deep_water' || midTile.terrain === 'water');

      const isRoyalRoad = !isSeaLane && (s.isCapital || ns.isCapital || (s.tier >= 3 && ns.tier >= 3));
      ctx.save();
      if (isSeaLane) {
        ctx.setLineDash([6, 7]);
        ctx.lineDashOffset = -time * (isTrade ? 9 : 4);
        ctx.strokeStyle = isTrade && overlay === 'trade' ? '#f2cf68' : isTrade ? 'rgba(232, 206, 134, 0.44)' : 'rgba(182, 218, 232, 0.38)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 2.6 : 1.35;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      } else if (isRoyalRoad) {
        ctx.strokeStyle = 'rgba(38, 24, 12, 0.50)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 4.8 : 3.5;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        ctx.strokeStyle = isTrade && overlay === 'trade' ? '#f2cf68' : 'rgba(202, 172, 118, 0.64)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 2.8 : 1.8;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        // Subtle antique paving milestone dashes down royal highway center
        ctx.setLineDash([4, 8]);
        ctx.strokeStyle = 'rgba(248, 228, 178, 0.36)';
        ctx.lineWidth = 0.85;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      } else {
        ctx.strokeStyle = isTrade && overlay === 'trade' ? '#e5c15f' : 'rgba(132, 104, 62, 0.45)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 2.8 : 1.5;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      }
      ctx.restore();

      if (isSeaLane && cam.zoom >= 0.42) {
        const t = ((time * 0.075 + (s.x + ns.y) * 0.17) % 1);
        const shipX = p1.x + (p2.x - p1.x) * t;
        const shipY = p1.y + (p2.y - p1.y) * t + Math.sin(time * 2.4 + s.x) * 1.4;
        const heading = p2.x >= p1.x ? 1 : -1;
        ctx.save();
        // Trailing white wake chevron behind the merchant cog
        ctx.strokeStyle = 'rgba(216, 240, 248, 0.48)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(shipX - heading * 11, shipY + 3.2);
        ctx.lineTo(shipX - heading * 4, shipY + 1.4);
        ctx.lineTo(shipX - heading * 11, shipY + 0.2);
        ctx.stroke();
        // Curved wooden merchant hull + mast + billowing shaded sail
        ctx.translate(shipX, shipY);
        ctx.scale(heading, 1);
        ctx.fillStyle = '#4a2e18';
        ctx.strokeStyle = '#1f1208';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(-7, -2); ctx.lineTo(7.5, -2.5);
        ctx.quadraticCurveTo(8, 2, 4.5, 3);
        ctx.lineTo(-4.8, 3); ctx.quadraticCurveTo(-7.5, 1.5, -7, -2);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#2d1c0e'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(0, -13); ctx.stroke();
        ctx.fillStyle = isTrade ? '#f8ebd0' : '#eadec2';
        ctx.beginPath();
        ctx.moveTo(-3.5, -10.5); ctx.lineTo(3.5, -10.5);
        ctx.quadraticCurveTo(6.2, -6.2, 2.8, -2.8);
        ctx.lineTo(-3.2, -2.8); ctx.quadraticCurveTo(-1.2, -6.2, -3.5, -10.5);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = isTrade ? '#d8a642' : '#9c4e38';
        ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(5.2, -11.6); ctx.lineTo(0, -10.2); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
  }

  // 3. Depth-sorted mountain peaks, HD oak forests, 112 HD castles & armies
  const colStart = Math.max(0, Math.floor(minWX / TILE_W + MAP_COLS * 0.5) - 1);
  const colEnd = Math.min(MAP_COLS - 1, Math.ceil(maxWX / TILE_W + MAP_COLS * 0.5) + 1);
  const rowStart = Math.max(0, Math.floor(minWY / TILE_H) - 1);
  const rowEnd = Math.min(MAP_ROWS - 1, Math.ceil((maxWY + 60) / TILE_H) + 1);
  const winter = state.season === 'Winter';
  const queue: Array<{ depth: number; draw: () => void }> = [];

  if (cam.zoom >= 0.42) {
    for (let row = rowStart; row <= rowEnd; row++) {
      for (let col = colStart; col <= colEnd; col++) {
        const t = tiles[row][col];
        if (t.terrain === 'deep_water' || t.terrain === 'water') continue;
        if (t.terrain === 'mountain' && cam.zoom >= 0.52 && (col + row) % 2 === 0) {
          const pos = gridToIso(col, row, 2);
          queue.push({ depth: row, draw: () => drawRealisticMountain(ctx, pos.x, pos.y, t.decoration * 0.85, winter) });
        } else if (t.hasTree && cam.zoom >= 0.52 && (col + row * 3) % 4 === 0) {
          const pos = gridToIso(col, row, 2);
          queue.push({ depth: row, draw: () => drawRealisticTreeCluster(ctx, pos.x, pos.y, t.decoration * 0.85) });
        }
      }
    }
  }

  settlementPositions.clear();
  for (const s of settlements) {
    const pos = gridToIso(s.x, s.y, 2);
    settlementPositions.set(s.id, pos);
    if (pos.x < minWX - 90 || pos.x > maxWX + 90 || pos.y < minWY - 90 || pos.y > maxWY + 90) continue;
    queue.push({
      depth: s.y + 0.35,
      draw: () => drawCultureSettlement(ctx, s, pos.x, pos.y, state, time, cam.zoom, selectedSettlementId === s.id, hoveredSettlementId === s.id, overlay),
    });
  }

  // Grand engraved faction realm labels drawn BELOW cities & nameplates using capital-anchored contiguous clusters
  // so exclaves (e.g. Portugal's Pamplona, England's Caen, Venice's Ragusa) never pull labels across neighboring realms!
  if (overlay === 'faction' && cam.zoom < 0.92) {
    const byOwner = new Map<string, Settlement[]>();
    for (const s of settlements) {
      if (s.ownerId === 'rebels') continue;
      const arr = byOwner.get(s.ownerId);
      if (arr) arr.push(s);
      else byOwner.set(s.ownerId, [s]);
    }

    const candidates: Array<{
      id: string;
      name: string;
      color: string;
      cx: number;
      cy: number;
      n: number;
      total: number;
    }> = [];

    for (const [ownerId, owned] of byOwner.entries()) {
      const f = state.factions[ownerId as keyof typeof state.factions];
      if (!f || owned.length === 0) continue;

      // Build contiguous land clusters (<= 9.5 grid units apart, keeping seas/exclaves separated)
      const visited = new Set<string>();
      const clusters: Settlement[][] = [];
      for (const seed of owned) {
        if (visited.has(seed.id)) continue;
        const cluster: Settlement[] = [];
        const stack = [seed];
        visited.add(seed.id);
        while (stack.length > 0) {
          const cur = stack.pop()!;
          cluster.push(cur);
          for (const other of owned) {
            if (visited.has(other.id)) continue;
            if (Math.hypot(other.x - cur.x, other.y - cur.y) <= 9.5) {
              visited.add(other.id);
              stack.push(other);
            }
          }
        }
        clusters.push(cluster);
      }

      // Prefer the cluster containing the faction capital; otherwise the largest contiguous cluster
      const capCluster = clusters.find((c) => c.some((s) => s.id === f.capitalId));
      clusters.sort((a, b) => b.length - a.length);
      const heartland = capCluster && capCluster.length >= Math.max(1, clusters[0].length - 1)
        ? capCluster
        : clusters[0];

      let sxSum = 0;
      let sySum = 0;
      let count = 0;
      for (const s of heartland) {
        const p = settlementPositions.get(s.id);
        if (!p) continue;
        sxSum += p.x;
        sySum += p.y;
        count += 1;
      }
      if (count === 0) continue;

      candidates.push({
        id: ownerId,
        name: f.shortName.toUpperCase(),
        color: f.color,
        cx: sxSum / count,
        cy: sySum / count + (heartland.length === 1 ? 26 : 6),
        n: heartland.length,
        total: owned.length,
      });
    }

    // Place largest realms first and nudge/skip overlapping labels cleanly
    candidates.sort((a, b) => b.total - a.total || b.n - a.n);
    const placedBoxes: Array<{ l: number; r: number; t: number; b: number }> = [];

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of candidates) {
      const fs = Math.max(12, Math.min(26, (10.5 + c.total * 0.9) / Math.max(0.48, Math.min(1.0, cam.zoom * 1.45))));
      ctx.font = `700 ${Math.round(fs)}px Cinzel, Georgia, serif`;
      const halfW = ctx.measureText(c.name).width * 0.54 + 6;
      const halfH = fs * 0.58 + 3;

      let px = c.cx;
      let py = c.cy;
      const hits = (x: number, y: number) =>
        placedBoxes.some((b) => x + halfW > b.l && x - halfW < b.r && y + halfH > b.t && y - halfH < b.b);

      if (hits(px, py)) {
        const offsets = [
          [0, halfH * 2.1],
          [-halfW * 0.85, 0],
          [0, -halfH * 2.1],
          [halfW * 0.85, 0],
          [-halfW * 0.7, halfH * 1.8],
          [halfW * 0.7, halfH * 1.8],
        ];
        const free = offsets.find(([ox, oy]) => !hits(px + ox, py + oy));
        if (!free) continue;
        px += free[0];
        py += free[1];
      }

      if (px < minWX - 180 || px > maxWX + 180 || py < minWY - 100 || py > maxWY + 100) continue;
      placedBoxes.push({ l: px - halfW, r: px + halfW, t: py - halfH, b: py + halfH });

      ctx.lineWidth = Math.max(2.6, fs * 0.18);
      ctx.strokeStyle = 'rgba(14, 10, 8, 0.82)';
      ctx.strokeText(c.name, px, py);
      ctx.fillStyle = c.color;
      ctx.globalAlpha = 0.86;
      ctx.fillText(c.name, px, py);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  armyPositions.clear();
  for (const a of state.armies) {
    if (a.embarkedOnFleetId) continue; // Sailing aboard a naval fleet!
    const ax = a.settlementId ? a.x + 0.65 : a.x;
    const ay = a.settlementId ? a.y + 0.25 : a.y;
    const pos = gridToIso(ax, ay, 2);
    armyPositions.set(a.id, pos);
    if (pos.x < minWX - 60 || pos.x > maxWX + 60 || pos.y < minWY - 60 || pos.y > maxWY + 60) continue;
    queue.push({
      depth: ay + 0.65,
      draw: () => drawArmyHost(ctx, a, pos.x, pos.y, state, time, selectedArmyId === a.id),
    });
  }

  fleetPositions?.clear();
  for (const flt of state.fleets ?? []) {
    const pos = gridToIso(flt.x, flt.y, 1);
    fleetPositions?.set(flt.id, pos);
    if (pos.x < minWX - 80 || pos.x > maxWX + 80 || pos.y < minWY - 80 || pos.y > maxWY + 80) continue;
    queue.push({
      depth: flt.y + 0.85,
      draw: () => drawNavalFleet(ctx, flt, pos.x, pos.y, state, time, selectedFleetId === flt.id),
    });
  }

  queue.sort((a, b) => a.depth - b.depth);
  for (const item of queue) item.draw();

  // Medieval II Color-Coded Multi-Turn March Route Preview (Green T1, Gold T2, Crimson T3+)
  if (selectedArmyId) {
    const sel = state.armies.find((a) => a.id === selectedArmyId);
    if (sel && sel.ownerId === state.playerFactionId) {
      const origin = armyPositions.get(sel.id);
      // Priority 1: Live hovered destination preview; Priority 2: Active/queued march path
      const previewTarget =
        hoveredSettlementId && hoveredSettlementId !== sel.settlementId
          ? hoveredSettlementId
          : sel.queuedDestinationId ?? sel.targetSettlementId;

      if (origin && previewTarget) {
        const hops = getArmyRoutePreview(state, sel, previewTarget);
        if (hops.length > 0) {
          let lastTurnLabel = 0;
          for (let i = 0; i < hops.length; i++) {
            const hop = hops[i];
            const fp = i === 0 ? origin : settlementPositions.get(hop.fromId);
            const tp = settlementPositions.get(hop.toId);
            if (!fp || !tp) continue;
            const segColor = hop.hostile
              ? '#f87171'
              : hop.turn === 1
              ? '#4ade80'
              : hop.turn === 2
              ? '#f5b942'
              : '#fb7185';
            ctx.save();
            ctx.strokeStyle = 'rgba(16, 12, 8, 0.72)';
            ctx.lineWidth = 5.4;
            ctx.beginPath(); ctx.moveTo(fp.x, fp.y); ctx.lineTo(tp.x, tp.y); ctx.stroke();
            ctx.strokeStyle = segColor;
            ctx.lineWidth = 3.2;
            ctx.setLineDash([8, 6]);
            ctx.lineDashOffset = -time * 26;
            ctx.beginPath(); ctx.moveTo(fp.x, fp.y); ctx.lineTo(tp.x, tp.y); ctx.stroke();
            ctx.restore();

            // Draw crisp turn-number milestone badge at the end of each turn segment
            const isEndOfTurnSeg = i === hops.length - 1 || hops[i + 1].turn > hop.turn;
            if (isEndOfTurnSeg && hop.turn !== lastTurnLabel) {
              lastTurnLabel = hop.turn;
              ctx.save();
              ctx.fillStyle = 'rgba(18, 14, 10, 0.94)';
              ctx.strokeStyle = segColor;
              ctx.lineWidth = 1.6;
              ctx.beginPath(); ctx.arc(tp.x, tp.y - 26, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
              ctx.fillStyle = segColor;
              ctx.font = '700 9px Manrope, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`T${hop.turn}`, tp.x, tp.y - 25.5);
              ctx.restore();
            }
          }
        }
      } else if (origin && sel.path.length > 0) {
        ctx.save();
        ctx.strokeStyle = '#f2cf78';
        ctx.lineWidth = 3;
        ctx.setLineDash([7, 6]);
        ctx.lineDashOffset = -time * 24;
        ctx.beginPath(); ctx.moveTo(origin.x, origin.y);
        for (const nid of sel.path) { const np = settlementPositions.get(nid); if (np) ctx.lineTo(np.x, np.y); }
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Planned sailing route preview
  if (selectedFleetId && fleetPositions) {
    const selF = state.fleets?.find((f) => f.id === selectedFleetId);
    if (selF && selF.path.length > 0) {
      const origin = fleetPositions.get(selF.id);
      if (origin) {
        ctx.save();
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 2.8;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -time * 20;
        ctx.beginPath(); ctx.moveTo(origin.x, origin.y);
        for (const pid of selF.path) { const pp = settlementPositions.get(pid); if (pp) ctx.lineTo(pp.x, pp.y); }
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  for (const co of state.callouts) {
    const p = gridToIso(co.x, co.y, 2);
    const pr = co.age / co.maxAge;
    ctx.save(); ctx.globalAlpha = 1 - pr;
    ctx.font = '700 12px Cinzel, Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#0e0c0a'; ctx.fillText(co.text, p.x + 1, p.y - 26 - pr * 26 + 1);
    ctx.fillStyle = co.color; ctx.fillText(co.text, p.x, p.y - 26 - pr * 26);
    ctx.restore();
  }

  // Ornate brass compass rose with radiating cartographic rhumb lines, degree ring & gilded hub
  const crx = gridToIso(8, 28, 0).x;
  const cry = gridToIso(8, 28, 0).y;
  ctx.save();
  ctx.translate(crx, cry);
  // Subtle engraved antique rhumb lines radiating across the Atlantic & Western Seas
  ctx.strokeStyle = 'rgba(218, 188, 114, 0.085)';
  ctx.lineWidth = 1.0;
  for (let r = 0; r < 16; r++) {
    const a = (r * Math.PI) / 8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 124, Math.sin(a) * 124);
    ctx.lineTo(Math.cos(a) * 2600, Math.sin(a) * 2600);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(218, 188, 114, 0.40)';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(0, 0, 118, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(218, 188, 114, 0.24)';
  ctx.lineWidth = 1.0;
  ctx.beginPath(); ctx.arc(0, 0, 108, 0, Math.PI * 2); ctx.stroke();
  for (let d = 0; d < 24; d++) {
    const a = (d * Math.PI) / 12;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 108, Math.sin(a) * 108);
    ctx.lineTo(Math.cos(a) * 118, Math.sin(a) * 118);
    ctx.stroke();
  }
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const len = i % 2 === 0 ? 108 : 70;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(232, 194, 98, 0.44)' : 'rgba(182, 198, 206, 0.26)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(ang - 0.13) * 18, Math.sin(ang - 0.13) * 18);
    ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
    ctx.lineTo(Math.cos(ang + 0.13) * 18, Math.sin(ang + 0.13) * 18);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = 'rgba(244, 212, 128, 0.72)';
  ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255, 240, 186, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(0, 0, 15.5, 0, Math.PI * 2); ctx.stroke();
  ctx.font = '700 20px Cinzel, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(18, 12, 6, 0.65)';
  ctx.fillText('N', 1.2, -132.8);
  ctx.fillStyle = 'rgba(250, 228, 162, 0.86)';
  ctx.fillText('N', 0, -134);
  ctx.font = '700 14px Cinzel, Georgia, serif';
  ctx.fillStyle = 'rgba(236, 208, 138, 0.58)';
  ctx.fillText('S', 0, 134);
  ctx.fillText('E', 134, 0);
  ctx.fillText('W', -134, 0);
  ctx.restore();

  const lightMode =
    typeof window !== 'undefined' &&
    (Boolean(window.matchMedia?.('(pointer: coarse)').matches) || width < 820);

  // Animated dual-tone sunlit cloud banks & soft cool shadow drifts across Europe!
  ctx.save();
  const cloudCount = lightMode ? 5 : 11;
  for (let i = 0; i < cloudCount; i++) {
    const cx = worldLeft + ((time * (14 + i * 3.8) + i * 740) % (worldW + 960)) - 480;
    const cy = worldTop + (0.08 + (i % 4) * 0.23) * worldH + Math.sin(time * 0.14 + i) * 78;
    const isLight = i % 2 === 0;
    const cg = ctx.createRadialGradient(cx, cy, 40, cx, cy, 430);
    cg.addColorStop(0, isLight ? 'rgba(255, 246, 212, 0.145)' : 'rgba(18, 22, 28, 0.125)');
    cg.addColorStop(0.55, isLight ? 'rgba(255, 242, 200, 0.055)' : 'rgba(16, 20, 26, 0.045)');
    cg.addColorStop(1, 'rgba(255, 250, 238, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 470, 185, -0.10, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Shimmering animated dual-layer golden & silver ocean glint ripples across Mediterranean & Atlantic
  ctx.save();
  const glintCount = lightMode ? 24 : 64;
  for (let i = 0; i < glintCount; i++) {
    const gx = worldLeft + ((i * 233 + 70) % worldW);
    const gy = worldTop + (0.18 + (i % 9) * 0.088) * worldH;
    const wave = Math.sin(time * 1.35 + i * 1.6) * 14;
    const alpha = 0.12 + (Math.sin(time * 2.1 + i * 2.1) * 0.5 + 0.5) * 0.22;
    ctx.strokeStyle = i % 3 === 0
      ? `rgba(254, 236, 184, ${alpha.toFixed(3)})`
      : i % 5 === 0
        ? `rgba(244, 250, 255, ${(alpha * 1.05).toFixed(3)})`
        : `rgba(220, 244, 252, ${(alpha * 0.88).toFixed(3)})`;
    ctx.lineWidth = i % 4 === 0 ? 2.2 : 1.25;
    ctx.beginPath();
    ctx.moveTo(gx - 30 + wave, gy);
    ctx.quadraticCurveTo(gx + wave, gy - 6.8, gx + 30 + wave, gy);
    ctx.stroke();
  }
  // Warm floating golden sunlit dust motes drifting lazily over the war-table atlas
  const moteCount = lightMode ? 8 : 22;
  for (let m = 0; m < moteCount; m++) {
    const mx = worldLeft + ((time * (6 + (m % 5) * 2) + m * 313) % worldW);
    const my = worldTop + ((m * 197 + Math.sin(time * 0.45 + m) * 42) % worldH);
    const ma = 0.14 + (Math.sin(time * 1.3 + m * 1.9) * 0.5 + 0.5) * 0.22;
    ctx.fillStyle = `rgba(255, 236, 178, ${ma.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(mx, my, 1.4 + (m % 3) * 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.restore();

  // Sweeping diagonal golden sunbeam shafts gently bathing the war-table atlas (desktop only)
  if (!lightMode) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let s = 0; s < 3; s++) {
      const sx = width * (0.08 + s * 0.28) + Math.sin(time * 0.16 + s * 1.9) * width * 0.04;
      const beamGrad = ctx.createLinearGradient(sx, 0, sx + width * 0.26, height * 0.92);
      beamGrad.addColorStop(0, `rgba(255, 234, 178, ${(0.045 + s * 0.012).toFixed(3)})`);
      beamGrad.addColorStop(0.55, `rgba(255, 224, 152, ${(0.018 + s * 0.005).toFixed(3)})`);
      beamGrad.addColorStop(1, 'rgba(255, 224, 152, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(sx - width * 0.06, 0);
      ctx.lineTo(sx + width * 0.08, 0);
      ctx.lineTo(sx + width * 0.36, height);
      ctx.lineTo(sx + width * 0.16, height);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Warm sunlit corner sheen + cinematic parchment vignette
  const sunSheen = ctx.createRadialGradient(width * 0.14, height * 0.12, 10, width * 0.14, height * 0.12, Math.max(width, height) * 0.58);
  sunSheen.addColorStop(0, 'rgba(255, 234, 180, 0.125)');
  sunSheen.addColorStop(1, 'rgba(255, 234, 180, 0)');
  ctx.fillStyle = sunSheen;
  ctx.fillRect(0, 0, width, height);

  const vig = ctx.createRadialGradient(width * 0.5, height * 0.48, Math.min(width, height) * 0.36, width * 0.5, height * 0.5, Math.max(width, height) * 0.82);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(8, 11, 16, 0.50)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // Subtle double-ruled antique brass cartographic border, flourishes & gilded corner diamond medallions
  if (width >= 520 && height >= 420) {
    ctx.save();
    ctx.strokeStyle = 'rgba(218, 182, 102, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(8.5, 8.5, width - 17, height - 17);
    ctx.strokeStyle = 'rgba(218, 182, 102, 0.14)';
    ctx.strokeRect(12.5, 12.5, width - 25, height - 25);
    const fl = 26;
    ctx.strokeStyle = 'rgba(236, 200, 118, 0.50)';
    ctx.lineWidth = 1.6;
    const corners: Array<[number, number, number, number]> = [
      [8.5, 8.5, 1, 1],
      [width - 8.5, 8.5, -1, 1],
      [8.5, height - 8.5, 1, -1],
      [width - 8.5, height - 8.5, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * fl, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * fl);
      ctx.stroke();
      ctx.fillStyle = 'rgba(244, 212, 128, 0.72)';
      ctx.beginPath();
      ctx.moveTo(cx + dx * 6, cy + dy * 1.5);
      ctx.lineTo(cx + dx * 10.5, cy + dy * 6);
      ctx.lineTo(cx + dx * 6, cy + dy * 10.5);
      ctx.lineTo(cx + dx * 1.5, cy + dy * 6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

export function renderMinimap(
  ctx: CanvasRenderingContext2D,
  mw: number,
  mh: number,
  state: GameState,
  tiles: TileData[][],
  cam: CameraState,
  viewW: number,
  viewH: number,
  overlay: MapOverlayMode
) {
  const baked = getOrBakeContinentCanvas(state, tiles, overlay);
  if (baked) {
    ctx.drawImage(baked, 0, 0, mw, mh);
  } else {
    ctx.fillStyle = '#0d2230';
    ctx.fillRect(0, 0, mw, mh);
  }

  const cw = mw / MAP_COLS;
  const ch = mh / MAP_ROWS;
  for (const s of state.settlements) {
    if (!s.isCapital) continue;
    ctx.fillStyle = '#f5ecd9';
    ctx.fillRect(s.x * cw - 1.4, s.y * ch - 1.4, 2.8, 2.8);
  }

  const halfW = viewW * 0.5 / cam.zoom;
  const halfH = viewH * 0.5 / cam.zoom;
  const c1 = (cam.x - halfW) / TILE_W + MAP_COLS * 0.5;
  const c2 = (cam.x + halfW) / TILE_W + MAP_COLS * 0.5;
  const r1 = (cam.y - halfH) / TILE_H;
  const r2 = (cam.y + halfH) / TILE_H;

  ctx.strokeStyle = '#f5d78c';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(c1 * cw, r1 * ch, Math.max(4, (c2 - c1) * cw), Math.max(4, (r2 - r1) * ch));
}
