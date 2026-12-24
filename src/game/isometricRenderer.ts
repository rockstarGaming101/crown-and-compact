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
  const key = `M2_INK_V7|${orthoReady}|${state.season}|${overlay}|${state.playerFactionId}|${state.settlements.map((s) => s.ownerId).join(',')}`;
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

  // 3. Subtle heraldic Voronoi realm wash + crisp inked borders (preserves every hand-drawn mountain & tree!)
  ctx.save();
  ctx.beginPath();
  for (const p of LAND_POLYS) traceGeoPoly(ctx, p, sx, sy);
  ctx.clip('nonzero');

  const vw = 480;
  const vh = 300;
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
        const isBorder1 = ss[leftIdx].ownerId !== ss[best].ownerId || ss[topIdx].ownerId !== ss[best].ownerId;
        const isBorder2 = overlay === 'faction' && (ss[left2Idx].ownerId !== ss[best].ownerId || ss[top2Idx].ownerId !== ss[best].ownerId);

        const idx = (y * vw + x) * 4;
        if (isBorder1 || isBorder2) {
          // Crisp dark-inked border rim (extra bold 2px border in Faction overlay!)
          const bright = overlay === 'faction' ? 0.56 : 0.72;
          data[idx] = Math.min(255, Math.round(fr * bright + 18));
          data[idx + 1] = Math.min(255, Math.round(fg * bright + 14));
          data[idx + 2] = Math.min(255, Math.round(fb * bright + 10));
          data[idx + 3] = overlay === 'faction' ? 248 : 232;
        } else {
          data[idx] = fr;
          data[idx + 1] = fg;
          data[idx + 2] = fb;
          data[idx + 3] =
            overlay === 'faction'
              ? 122
              : overlay === 'political'
              ? 38
              : overlay === 'trade'
              ? 14
              : 94;
        }
      }
    }
    vctx.putImageData(imgData, 0, 0);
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

  // 6. Period-authentic double-ruled antique brass map border
  ctx.save();
  ctx.strokeStyle = 'rgba(42, 30, 16, 0.65)';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, CACHE_W - 8, CACHE_H - 8);
  ctx.strokeStyle = 'rgba(204, 168, 98, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(11, 11, CACHE_W - 22, CACHE_H - 22);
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
    ctx.fillStyle = 'rgba(20, 26, 26, 0.55)';
    ctx.fillText(sl.text, 1.5, 1.5);
    ctx.fillStyle = 'rgba(232, 220, 192, 0.62)';
    ctx.fillText(sl.text, 0, 0);
    ctx.restore();
  }
  ctx.restore();

  return c;
}

function drawRealisticTreeCluster(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number) {
  const oak = getExtraSprite('tree_oak');
  if (!oak) return;
  const sc = 0.65 + seed * 0.3;
  const h = 34 * sc;
  const w = h * oak.aspect;
  ctx.fillStyle = 'rgba(10, 14, 8, 0.3)';
  ctx.beginPath();
  ctx.ellipse(x + 2, y + 3, w * 0.4, 4.5 * sc, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.drawImage(oak.canvas, x - w * 0.5, y - h + 4, w, h);
}

function drawRealisticMountain(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number, winter: boolean) {
  const h = 22 + seed * 16;
  const w = 22 + seed * 10;

  ctx.fillStyle = 'rgba(12, 14, 16, 0.28)';
  ctx.beginPath();
  ctx.ellipse(x + 7, y + 3, w * 0.85, 7, 0.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#404547';
  ctx.beginPath();
  ctx.moveTo(x, y - h); ctx.lineTo(x + w, y + 4); ctx.lineTo(x - 1, y + 8);
  ctx.closePath(); ctx.fill();

  ctx.fillStyle = '#73746b';
  ctx.beginPath();
  ctx.moveTo(x, y - h); ctx.lineTo(x - w, y + 4); ctx.lineTo(x + 1, y + 8);
  ctx.closePath(); ctx.fill();

  const sh = winter ? h * 0.56 : h * 0.36;
  ctx.fillStyle = '#dfe4e7';
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x - w * (sh / h) * 0.8, y - h + sh);
  ctx.lineTo(x - 1, y - h + sh + 3);
  ctx.lineTo(x + w * (sh / h) * 0.78, y - h + sh);
  ctx.closePath(); ctx.fill();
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

  // Soft square ground shadow
  ctx.fillStyle = 'rgba(10, 12, 10, 0.42)';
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
  // Vertical double-door center seam
  ctx.strokeStyle = '#1b1008';
  ctx.lineWidth = 0.8 * sc;
  ctx.beginPath();
  ctx.moveTo(gx, gy + 0.1 * sc);
  ctx.lineTo(gx, gy - dh * 0.9);
  ctx.stroke();

  // W, E, and S corner bastion towers framing the square perimeter
  drawTower(vW.x, vW.y, towerW, towerH);
  drawTower(vE.x, vE.y, towerW, towerH);
  drawTower(vS.x, vS.y, towerW * 1.05, towerH);

  // Heraldic banner fluttering cleanly above keep
  const wave = Math.sin(time * 4 + s.x) * 1.8;
  const fx = px + 2 * sc;
  const fy = py - spriteH + 8 * sc;
  ctx.strokeStyle = '#1b140d';
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(fx, fy + 8 * sc); ctx.lineTo(fx, fy - 14 * sc); ctx.stroke();
  ctx.fillStyle = owner.color;
  ctx.beginPath();
  ctx.moveTo(fx, fy - 14 * sc);
  ctx.lineTo(fx + 12 * sc, fy - 11 * sc + wave);
  ctx.lineTo(fx, fy - 6 * sc);
  ctx.closePath(); ctx.fill();

  if (s.siegedByArmyId) {
    // Flickering siege glow + miniature pitched war tents + rising smoke plumes!
    const glow = ctx.createRadialGradient(px, py - 10 * sc, 2, px, py - 10 * sc, 26 * sc);
    glow.addColorStop(0, `rgba(255, 128, 30, ${0.46 + Math.sin(time * 7) * 0.14})`);
    glow.addColorStop(1, 'rgba(255, 80, 10, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(px, py - 10 * sc, 26 * sc, 0, Math.PI * 2); ctx.fill();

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
    for (let k = 0; k < 3; k++) {
      const phase = ((time * 0.55 + k * 0.33) % 1);
      const smX = px + (k - 1) * 7 * sc + Math.sin(time * 1.4 + k) * 4 * sc;
      const smY = py - (14 + phase * 24) * sc;
      ctx.fillStyle = `rgba(42, 38, 34, ${(1 - phase) * 0.42})`;
      ctx.beginPath();
      ctx.arc(smX, smY, (3.5 + phase * 6) * sc, 0, Math.PI * 2);
      ctx.fill();
    }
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
    ctx.fillStyle = overlay === 'faction' ? 'rgba(12, 10, 8, 0.94)' : 'rgba(15, 12, 9, 0.9)';
    ctx.fillRect(px - pw * 0.5, ly - hBox * 0.5, pw, hBox);
    ctx.strokeStyle = selected ? '#f2cf78' : owner.color;
    ctx.lineWidth = selected ? 1.8 : overlay === 'faction' ? 1.5 : 1;
    ctx.strokeRect(px - pw * 0.5, ly - hBox * 0.5, pw, hBox);
    ctx.fillStyle = owner.color;
    ctx.fillRect(px - pw * 0.5, ly - hBox * 0.5, (overlay === 'faction' ? 5.2 : 3.5) * ls, hBox);
    ctx.fillStyle = '#f2e8d4';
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
  ctx.fillStyle = 'rgba(10,12,10,0.46)';
  ctx.beginPath(); ctx.ellipse(px + 1, py + 3, 17, 6.5, 0, 0, Math.PI * 2); ctx.fill();

  if (selected) {
    // Authentic Medieval II Movement Points radial ring around the selected army
    const maxMp = getArmyMaxMp(army);
    const mpFrac = Math.max(0, Math.min(1, (army.movePoints ?? maxMp) / Math.max(1, maxMp)));
    ctx.strokeStyle = 'rgba(15, 12, 9, 0.72)';
    ctx.lineWidth = 4.6;
    ctx.beginPath(); ctx.ellipse(px, py + 3, 24, 10.5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = mpFrac > 0.05 ? '#4ade80' : '#ef4444';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(px, py + 3, 24, 10.5, 0, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * Math.max(0.06, mpFrac));
    ctx.stroke();
    ctx.strokeStyle = '#f2cf78';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(px, py + 3, 19.5, 8.2, 0, 0, Math.PI * 2); ctx.stroke();
  }

  const wave = Math.sin(time * 4.8 + army.y) * 1.8;
  ctx.strokeStyle = '#1f1710'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.moveTo(px - 11, py + 1); ctx.lineTo(px - 11, py - 36); ctx.stroke();
  ctx.fillStyle = owner.color;
  ctx.beginPath();
  ctx.moveTo(px - 11, py - 35);
  ctx.lineTo(px + 3, py - 31 + wave * 0.4);
  ctx.lineTo(px - 11, py - 23);
  ctx.closePath(); ctx.fill();

  if (dirPack) {
    const h = 41;
    const w = h * dirPack.sprite.aspect;
    ctx.save();
    ctx.translate(px, py + 2 - bob);
    ctx.scale(dirPack.flipX, 1);
    ctx.drawImage(dirPack.sprite.canvas, -w * 0.5, -h + 3, w, h);
    ctx.restore();
  }

  ctx.fillStyle = 'rgba(16, 13, 10, 0.92)';
  ctx.fillRect(px - 17, py - 48, 34, 12.5);
  ctx.strokeStyle = selected ? '#f5d78c' : owner.accentColor;
  ctx.lineWidth = 0.9;
  ctx.strokeRect(px - 17, py - 48, 34, 12.5);
  ctx.fillStyle = owner.color;
  ctx.fillRect(px - 16, py - 47, 3, 10.5);
  ctx.fillStyle = '#f5ecd9';
  ctx.font = '700 9px Manrope, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${men}`, px + 1.5, py - 41.5);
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
  const bob = Math.sin(time * 2.8 + flt.x) * 2.1;
  const dir = Math.cos(flt.facing) >= 0 ? 1 : -1;

  ctx.save();
  // Animated white ocean wake ripples!
  const ripR = 16 + ((time * 14) % 10);
  ctx.strokeStyle = `rgba(210, 240, 248, ${Math.max(0.08, 0.42 - ((time * 14) % 10) * 0.03)})`;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(px, py + 5, ripR, ripR * 0.42, 0, 0, Math.PI * 2);
  ctx.stroke();

  if (selected) {
    ctx.strokeStyle = '#f5d78c';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(px, py + 5, 26, 11.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.translate(px, py + bob);
  ctx.scale(dir, 1);

  // Wooden ship hull
  ctx.fillStyle = '#4e331b';
  ctx.strokeStyle = '#201309';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-19, -2);
  ctx.lineTo(18, -3);
  ctx.lineTo(13, 6);
  ctx.lineTo(-14, 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Mast + crow's nest + fluttering faction pennant
  ctx.strokeStyle = '#2a1b0f';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(0, -2);
  ctx.lineTo(0, -32);
  ctx.stroke();

  // Billowing square / lateen sail
  const billow = Math.sin(time * 3.8 + flt.y) * 2.2;
  ctx.fillStyle = '#f4ead2';
  ctx.beginPath();
  ctx.moveTo(-10, -25);
  ctx.quadraticCurveTo(6 + billow, -16, -9, -7);
  ctx.lineTo(-4, -7);
  ctx.quadraticCurveTo(10 + billow, -16, -4, -25);
  ctx.closePath();
  ctx.fill();
  // Faction heraldic cross/stripe on sail
  ctx.fillStyle = owner.color;
  ctx.fillRect(-5, -20, 8, 5);

  // Top pennant
  ctx.fillStyle = owner.color;
  ctx.beginPath();
  ctx.moveTo(0, -32);
  ctx.lineTo(12, -29 + billow * 0.3);
  ctx.lineTo(0, -26);
  ctx.closePath();
  ctx.fill();

  // Reset flip for crisp text badge
  ctx.scale(dir, 1);
  const label = flt.embarkedArmyId ? `${flt.ships}⚑` : `${flt.ships}`;
  ctx.fillStyle = 'rgba(12, 18, 26, 0.92)';
  ctx.fillRect(-16, -44, 32, 12);
  ctx.strokeStyle = selected ? '#f5d78c' : owner.color;
  ctx.lineWidth = 1.1;
  ctx.strokeRect(-16, -44, 32, 12);
  ctx.fillStyle = '#f5ecd9';
  ctx.font = '700 8.5px Manrope, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, -38);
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
        ctx.strokeStyle = isTrade && overlay === 'trade' ? '#e5c15f' : 'rgba(182, 218, 232, 0.36)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 2.6 : 1.3;
      } else if (isRoyalRoad) {
        ctx.strokeStyle = 'rgba(42, 28, 16, 0.45)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 4.4 : 3.2;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        ctx.strokeStyle = isTrade && overlay === 'trade' ? '#f2cf68' : 'rgba(196, 166, 114, 0.58)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 2.8 : 1.6;
      } else {
        ctx.strokeStyle = isTrade && overlay === 'trade' ? '#e5c15f' : 'rgba(128, 102, 62, 0.42)';
        ctx.lineWidth = isTrade && overlay === 'trade' ? 2.8 : 1.4;
      }
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      ctx.restore();

      if (isSeaLane && cam.zoom >= 0.42) {
        const t = ((time * 0.075 + (s.x + ns.y) * 0.17) % 1);
        const shipX = p1.x + (p2.x - p1.x) * t;
        const shipY = p1.y + (p2.y - p1.y) * t + Math.sin(time * 2.4 + s.x) * 1.4;
        ctx.fillStyle = '#4a3320';
        ctx.beginPath(); ctx.ellipse(shipX, shipY, 5.5, 2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f2e8d2';
        ctx.beginPath(); ctx.moveTo(shipX - 1, shipY - 1); ctx.quadraticCurveTo(shipX + 5, shipY - 5, shipX - 1, shipY - 10); ctx.closePath(); ctx.fill();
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

  // Ornate brass compass rose with inner degree ring & gilded center hub in Atlantic ocean
  const crx = gridToIso(8, 28, 0).x;
  const cry = gridToIso(8, 28, 0).y;
  ctx.save();
  ctx.translate(crx, cry);
  ctx.strokeStyle = 'rgba(218, 188, 114, 0.34)';
  ctx.lineWidth = 2.0;
  ctx.beginPath(); ctx.arc(0, 0, 118, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(218, 188, 114, 0.2)';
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
    const len = i % 2 === 0 ? 106 : 68;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(228, 190, 96, 0.38)' : 'rgba(182, 198, 206, 0.22)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(ang - 0.13) * 18, Math.sin(ang - 0.13) * 18);
    ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
    ctx.lineTo(Math.cos(ang + 0.13) * 18, Math.sin(ang + 0.13) * 18);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = 'rgba(232, 198, 112, 0.52)';
  ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(244, 218, 148, 0.68)';
  ctx.font = '700 19px Cinzel, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -126);
  ctx.restore();

  // Animated subtle sunlit cloud banks & warm drifting light shafts across Europe!
  ctx.save();
  for (let i = 0; i < 7; i++) {
    const cx = worldLeft + ((time * (14 + i * 4) + i * 940) % (worldW + 800)) - 400;
    const cy = worldTop + (0.12 + (i % 4) * 0.22) * worldH + Math.sin(time * 0.14 + i) * 70;
    const cg = ctx.createRadialGradient(cx, cy, 40, cx, cy, 360);
    cg.addColorStop(0, i % 2 === 0 ? 'rgba(255, 248, 224, 0.10)' : 'rgba(24, 20, 14, 0.08)');
    cg.addColorStop(1, 'rgba(255, 250, 238, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 400, 155, -0.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Subtle animated golden ocean glint ripples across Mediterranean & Atlantic
  ctx.save();
  ctx.strokeStyle = 'rgba(242, 232, 202, 0.16)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 14; i++) {
    const gx = worldLeft + ((i * 397 + 180) % worldW);
    const gy = worldTop + (0.36 + (i % 5) * 0.12) * worldH;
    const wave = Math.sin(time * 1.4 + i * 1.7) * 8;
    ctx.beginPath();
    ctx.moveTo(gx - 18 + wave, gy);
    ctx.quadraticCurveTo(gx + wave, gy - 4, gx + 18 + wave, gy);
    ctx.stroke();
  }
  ctx.restore();

  ctx.restore();

  // Warm sunlit corner sheen + cinematic parchment vignette
  const sunSheen = ctx.createRadialGradient(width * 0.16, height * 0.14, 10, width * 0.16, height * 0.14, Math.max(width, height) * 0.55);
  sunSheen.addColorStop(0, 'rgba(255, 236, 188, 0.09)');
  sunSheen.addColorStop(1, 'rgba(255, 236, 188, 0)');
  ctx.fillStyle = sunSheen;
  ctx.fillRect(0, 0, width, height);

  const vig = ctx.createRadialGradient(width * 0.5, height * 0.48, Math.min(width, height) * 0.38, width * 0.5, height * 0.5, Math.max(width, height) * 0.8);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(10, 14, 18, 0.44)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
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
