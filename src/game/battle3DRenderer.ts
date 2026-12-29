import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ActiveBattle, BattleUnit, FactionId, GameState, Projectile } from './types';
import { BATTLE_H, BATTLE_W, FORT_LEFT_X, FORT_RIGHT_X, NORTH_WALL_Y, WALL_Y } from './battleEngine';
import { UNIT_STATS, isFirearmWeapon, isGunpowderArtilleryWeapon } from './worldData';
import {
  CanonicalDirIndex,
  preloadAllUnitSprites,
} from './spriteEngine';

export const WORLD_SCALE = 0.088; // 1920 -> ~169w, 2160 -> ~190d sprawling PC-grade battlefield

export type CameraPreset = 'aoe4' | 'tactical' | 'cinematic';

export interface RTSCameraState {
  targetX: number;
  targetZ: number;
  distance: number;
  polar: number;
  azimuth: number;
  goalTargetX: number;
  goalTargetZ: number;
  goalDistance: number;
  goalPolar: number;
  goalAzimuth: number;
}

export function battleToWorldX(bx: number): number {
  return (bx - BATTLE_W * 0.5) * WORLD_SCALE;
}
export function battleToWorldZ(by: number): number {
  return (by - BATTLE_H * 0.5) * WORLD_SCALE;
}
export function worldToBattleX(wx: number): number {
  return wx / WORLD_SCALE + BATTLE_W * 0.5;
}
export function worldToBattleY(wz: number): number {
  return wz / WORLD_SCALE + BATTLE_H * 0.5;
}

export function createInitialCamera(isSiege: boolean): RTSCameraState {
  const z0 = isSiege ? 4 : 6;
  const dist = isSiege ? 80 : 62;
  const polar = 0.78;
  return {
    targetX: 0,
    targetZ: z0,
    distance: dist,
    polar,
    azimuth: 0,
    goalTargetX: 0,
    goalTargetZ: z0,
    goalDistance: dist,
    goalPolar: polar,
    goalAzimuth: 0,
  };
}

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const str = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Mesa/i.test(str);
    }
  } catch { /* ignore */ }
  return false;
}

function makeCanvasTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  opts?: { repeatX?: number; repeatY?: number; srgb?: boolean }
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = opts?.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  const rx = opts?.repeatX ?? 1;
  const ry = opts?.repeatY ?? 1;
  if (rx > 1 || ry > 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
  }
  tex.needsUpdate = true;
  return tex;
}

// Convert a procedural grayscale height canvas into a true tangent-space RGB normal map (linear!)
function createNormalFromHeight(
  w: number,
  h: number,
  drawHeight: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  strength: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const hc = document.createElement('canvas');
  hc.width = w;
  hc.height = h;
  const hctx = hc.getContext('2d')!;
  drawHeight(hctx, w, h);
  const src = hctx.getImageData(0, 0, w, h).data;

  const nc = document.createElement('canvas');
  nc.width = w;
  nc.height = h;
  const nctx = nc.getContext('2d')!;
  const out = nctx.createImageData(w, h);
  const d = out.data;

  const sample = (x: number, y: number) => {
    const xx = ((x % w) + w) % w;
    const yy = ((y % h) + h) % h;
    return src[(yy * w + xx) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const i = (y * w + x) * 4;
      d[i] = Math.max(0, Math.min(255, Math.round((nx * inv * 0.5 + 0.5) * 255)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round((ny * inv * 0.5 + 0.5) * 255)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round((nz * inv * 0.5 + 0.5) * 255)));
      d[i + 3] = 255;
    }
  }
  nctx.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(nc);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

// ---------- Soft Radial Smoke / Spark Puff Sprite (ZERO square pixel dots!) ----------
function createSoftPuffTex(): THREE.CanvasTexture {
  return makeCanvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.48);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.32, 'rgba(255,252,244,0.68)');
    g.addColorStop(0.68, 'rgba(235,228,216,0.26)');
    g.addColorStop(1, 'rgba(220,212,198,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

// ---------- Alpha-Cutout Painted Botanical Tree Foliage Cards (ZERO lollipop spheres!) ----------
function createLeafClusterTex(isPine: boolean, isArid: boolean): THREE.CanvasTexture {
  return makeCanvasTex(512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    if (isPine) {
      // Feathered 4-tier conifer pine needle sprays with radiating bristles & dark spruce core
      ctx.strokeStyle = '#3b2818';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h * 0.10);
      ctx.lineTo(w * 0.5, h * 0.94);
      ctx.stroke();
      for (let tier = 0; tier < 4; tier++) {
        const cy = h * (0.20 + tier * 0.19);
        const span = w * (0.19 + tier * 0.095);
        const sunShift = (3 - tier) / 3;
        for (let side of [-1, 1]) {
          for (let b = 0; b < 28; b++) {
            const frac = b / 27;
            const bx = w * 0.5 + side * span * frac * 0.86;
            const by = cy + frac * (28 + tier * 10);
            for (let n = 0; n < 5; n++) {
              const na = (side > 0 ? 0.25 : Math.PI - 0.25) + (n - 2) * 0.28 + ((b * 13) % 7 - 3) * 0.04;
              const nlen = 16 + ((b * 7 + n * 11) % 14);
              const lit = sunShift * 0.55 + (1 - n / 5) * 0.30 + (frac > 0.65 ? 0.18 : 0);
              ctx.strokeStyle =
                lit > 0.68 ? '#4e7c3e'
                : lit > 0.44 ? '#2f5829'
                : lit > 0.24 ? '#1f411d'
                : '#142d14';
              ctx.lineWidth = 3.2 + (n % 2) * 1.4;
              ctx.beginPath();
              ctx.moveTo(bx, by);
              ctx.lineTo(bx + Math.cos(na) * nlen, by + Math.sin(na) * nlen * 0.72 + 5);
              ctx.stroke();
            }
          }
        }
      }
    } else {
      // Painterly multi-lobed deciduous oak/elm leaf sprigs with interior twigs & sunlit golden rims!
      ctx.strokeStyle = 'rgba(54,38,24,0.88)';
      ctx.lineWidth = 7;
      for (let t = 0; t < 7; t++) {
        const ta = (t / 7) * Math.PI * 2 + 0.2;
        ctx.beginPath();
        ctx.moveTo(w * 0.5, h * 0.54);
        ctx.quadraticCurveTo(
          w * 0.5 + Math.cos(ta + 0.2) * 85,
          h * 0.52 + Math.sin(ta + 0.2) * 75,
          w * 0.5 + Math.cos(ta) * 155,
          h * 0.50 + Math.sin(ta) * 140
        );
        ctx.stroke();
      }
      for (let i = 0; i < 340; i++) {
        const s1 = Math.sin(i * 19.3 + 0.7) * 43758.5;
        const s2 = Math.sin(i * 47.1 + 1.3) * 43758.5;
        const s3 = Math.sin(i * 83.7 + 2.1) * 43758.5;
        const s4 = Math.sin(i * 13.7 + 0.4) * 43758.5;
        const r = Math.sqrt(s1 - Math.floor(s1)) * (w * 0.43);
        const th = (s2 - Math.floor(s2)) * Math.PI * 2;
        const lx = w * 0.5 + Math.cos(th) * r;
        const ly = h * 0.5 + Math.sin(th) * r * 0.88;
        const rad = 11 + (s3 - Math.floor(s3)) * 16;
        const rot = (s4 - Math.floor(s4)) * Math.PI * 2;
        const topLight = (1 - ly / h) * 0.62 + (r / (w * 0.43)) * 0.22;
        if (isArid) {
          ctx.fillStyle =
            topLight > 0.56 ? 'rgba(148,150,86,0.96)'
            : topLight > 0.36 ? 'rgba(108,116,66,0.96)'
            : topLight > 0.20 ? 'rgba(72,78,44,0.96)'
            : 'rgba(46,52,30,0.96)';
        } else {
          ctx.fillStyle =
            topLight > 0.62 ? 'rgba(128,148,74,0.96)' // golden sunlit crown tip
            : topLight > 0.44 ? 'rgba(84,110,56,0.96)' // mid olive foliage
            : topLight > 0.26 ? 'rgba(54,76,40,0.96)' // shaded interior leaf
            : 'rgba(28,44,24,0.96)'; // cool deep forest under-shadow
        }
        // Paint 3-lobe oak leaf sprig cluster
        for (let lobe = -1; lobe <= 1; lobe++) {
          const la = rot + lobe * 0.52;
          ctx.beginPath();
          ctx.ellipse(
            lx + Math.cos(la) * rad * 0.42,
            ly + Math.sin(la) * rad * 0.42,
            rad * (lobe === 0 ? 0.92 : 0.68),
            rad * 0.42,
            la,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }
      // Crisp sunlit outer leaf vein highlights
      ctx.fillStyle = isArid ? 'rgba(182,172,110,0.40)' : 'rgba(162,178,94,0.34)';
      for (let i = 0; i < 65; i++) {
        const s1 = Math.sin(i * 61.9) * 43758.5;
        const s2 = Math.sin(i * 29.7) * 43758.5;
        const px = w * (0.18 + (s1 - Math.floor(s1)) * 0.64);
        const py = h * (0.10 + (s2 - Math.floor(s2)) * 0.42);
        ctx.beginPath();
        ctx.ellipse(px, py, 7 + (i % 5), 3.2, (i % 6) * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

// ---------- Geometry Normalization Helper for mergeGeometries ----------
function prepPart(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  // Ensure uniform attributes so mergeGeometries never returns null
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  geo.dispose();
  return g;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepped = parts.map(prepPart);
  const merged = mergeGeometries(prepped, false);
  prepped.forEach((p) => p.dispose());
  if (!merged) throw new Error('Failed to merge medieval unit geometry');
  merged.computeVertexNormals();
  return merged;
}

// Curved Medieval Heater / Kite Shield Geometry with normalized [0..1] face UVs so heraldry & rampant lions sit dead-center!
function buildCurvedShieldGeo(w = 0.56, h = 0.84): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, h * 0.5);
  shape.lineTo(w * 0.5, h * 0.5);
  shape.lineTo(w * 0.5, h * 0.08);
  shape.quadraticCurveTo(w * 0.43, -h * 0.30, 0, -h * 0.52);
  shape.quadraticCurveTo(-w * 0.43, -h * 0.30, -w * 0.5, h * 0.08);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.055, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.014, bevelSegments: 2, curveSegments: 10 });
  geo.center();
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    // Cylindrical wrap curve toward the bearer's arm (+Z)
    pos.setZ(i, pos.getZ(i) + (px * px) * 0.58);
    // Normalize UVs across front/back face so painted crest, rim studs & border map cleanly
    uv.setXY(i, (px / (w + 0.04)) + 0.5, (py / (h + 0.06)) + 0.5);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// ---------- Sculpted Anatomical Infantry & Knight Geometries (Lamellar, Aventails, Spangenhelms & Recurve Bows!) ----------
function buildInfantryGeos() {
  // Articulated Left Leg (hip-pivoted with sculpted knee poleyn, shin greave ridge & spurred sabaton boot!)
  const lThigh = new THREE.CylinderGeometry(0.128, 0.102, 0.36, 9); lThigh.translate(0, -0.18, 0);
  const lKnee = new THREE.SphereGeometry(0.112, 8, 6); lKnee.scale(1.06, 0.96, 1.18); lKnee.translate(0, -0.36, -0.025);
  const lPoleyn = new THREE.ConeGeometry(0.068, 0.10, 5); lPoleyn.rotateX(-Math.PI * 0.5); lPoleyn.translate(0, -0.36, -0.125);
  const lShin = new THREE.CylinderGeometry(0.102, 0.076, 0.34, 9); lShin.translate(0, -0.52, 0.01);
  const lCuff = new THREE.CylinderGeometry(0.110, 0.098, 0.075, 9); lCuff.translate(0, -0.44, 0.0);
  const lBoot = new THREE.CylinderGeometry(0.076, 0.098, 0.12, 8); lBoot.scale(0.95, 1, 1.62); lBoot.translate(0, -0.66, -0.060);
  const infLegL = mergeParts([lThigh, lKnee, lPoleyn, lShin, lCuff, lBoot]);

  // Articulated Right Leg (hip-pivoted with sculpted knee poleyn, shin greave ridge & spurred sabaton boot!)
  const rThigh = new THREE.CylinderGeometry(0.128, 0.102, 0.36, 9); rThigh.translate(0, -0.18, 0);
  const rKnee = new THREE.SphereGeometry(0.112, 8, 6); rKnee.scale(1.06, 0.96, 1.18); rKnee.translate(0, -0.36, -0.025);
  const rPoleyn = new THREE.ConeGeometry(0.068, 0.10, 5); rPoleyn.rotateX(-Math.PI * 0.5); rPoleyn.translate(0, -0.36, -0.125);
  const rShin = new THREE.CylinderGeometry(0.102, 0.076, 0.34, 9); rShin.translate(0, -0.52, 0.01);
  const rCuff = new THREE.CylinderGeometry(0.110, 0.098, 0.075, 9); rCuff.translate(0, -0.44, 0.0);
  const rBoot = new THREE.CylinderGeometry(0.076, 0.098, 0.12, 8); rBoot.scale(0.95, 1, 1.62); rBoot.translate(0, -0.66, -0.060);
  const infLegR = mergeParts([rThigh, rKnee, rPoleyn, rShin, rCuff, rBoot]);

  // Tapered Quilted Gambeson / Surcoat + Flared Lamellar Waist Skirt + Mantle Collar + Draped Cloak
  const chest = new THREE.CylinderGeometry(0.32, 0.245, 0.62, 11); chest.scale(1.16, 1, 0.79); chest.translate(0, 1.32, 0);
  const skirt = new THREE.CylinderGeometry(0.245, 0.44, 0.52, 11); skirt.scale(1.10, 1, 0.92); skirt.translate(0, 0.82, 0);
  const cloak = new THREE.CylinderGeometry(0.28, 0.49, 1.02, 9, 1, false, Math.PI * 0.60, Math.PI * 0.80);
  cloak.rotateX(0.20); cloak.scale(1.18, 1, 0.58); cloak.translate(0, 1.18, 0.26);
  const infTorso = mergeParts([chest, skirt, cloak]);

  // Layered Pauldrons, Haute-Piece Collar, Elbow Couters, Vambraces, Cuirass, Articulated Faulds, Tassets, Pouch & Scabbard!
  const pauldronL1 = new THREE.SphereGeometry(0.21, 9, 7); pauldronL1.scale(1.14, 0.86, 1.04); pauldronL1.translate(-0.37, 1.56, 0);
  const pauldronL2 = new THREE.CylinderGeometry(0.165, 0.195, 0.11, 8); pauldronL2.rotateZ(0.45); pauldronL2.translate(-0.43, 1.42, 0);
  const pauldronR1 = new THREE.SphereGeometry(0.21, 9, 7); pauldronR1.scale(1.14, 0.86, 1.04); pauldronR1.translate(0.37, 1.56, 0);
  const pauldronR2 = new THREE.CylinderGeometry(0.165, 0.195, 0.11, 8); pauldronR2.rotateZ(-0.45); pauldronR2.translate(0.43, 1.42, 0);
  const gorget = new THREE.CylinderGeometry(0.195, 0.275, 0.17, 11); gorget.translate(0, 1.66, 0);
  const armL = new THREE.CylinderGeometry(0.092, 0.074, 0.54, 8); armL.rotateZ(0.42); armL.rotateX(0.56); armL.translate(-0.39, 1.29, -0.15);
  const armR = new THREE.CylinderGeometry(0.092, 0.074, 0.54, 8); armR.rotateZ(-0.34); armR.rotateX(0.76); armR.translate(0.38, 1.29, -0.18);
  const couterL = new THREE.SphereGeometry(0.088, 7, 6); couterL.translate(-0.44, 1.25, -0.12);
  const couterR = new THREE.SphereGeometry(0.088, 7, 6); couterR.translate(0.43, 1.25, -0.14);
  const gauntL = new THREE.CylinderGeometry(0.074, 0.086, 0.14, 7); gauntL.rotateX(0.68); gauntL.translate(-0.35, 1.09, -0.31);
  const gauntR = new THREE.CylinderGeometry(0.074, 0.086, 0.14, 7); gauntR.rotateX(0.84); gauntR.translate(0.33, 1.08, -0.36);
  const warBelt = new THREE.CylinderGeometry(0.282, 0.282, 0.12, 12); warBelt.scale(1.14, 1, 0.85); warBelt.translate(0, 1.05, 0);
  const fauld1 = new THREE.CylinderGeometry(0.275, 0.315, 0.09, 11); fauld1.scale(1.12, 1, 0.86); fauld1.translate(0, 0.96, 0);
  const beltBuckle = new THREE.BoxGeometry(0.115, 0.135, 0.065); beltBuckle.translate(0, 1.05, -0.245);
  const tassetL = new THREE.BoxGeometry(0.20, 0.26, 0.060); tassetL.rotateZ(0.12); tassetL.rotateX(-0.14); tassetL.translate(-0.20, 0.88, -0.215);
  const tassetR = new THREE.BoxGeometry(0.20, 0.26, 0.060); tassetR.rotateZ(-0.12); tassetR.rotateX(-0.14); tassetR.translate(0.20, 0.88, -0.215);
  const pouch = new THREE.BoxGeometry(0.14, 0.14, 0.11); pouch.translate(0.29, 0.97, 0.10);
  const breast = new THREE.SphereGeometry(0.305, 11, 8, 0, Math.PI * 2, 0, Math.PI * 0.62);
  breast.scale(1.07, 0.95, 0.78); breast.translate(0, 1.44, -0.075);
  const breastRidge = new THREE.BoxGeometry(0.036, 0.38, 0.045); breastRidge.rotateX(0.14); breastRidge.translate(0, 1.38, -0.295);
  const baldric = new THREE.BoxGeometry(0.085, 0.70, 0.36); baldric.rotateZ(-0.56); baldric.translate(0, 1.30, -0.02);
  const scabbard = new THREE.BoxGeometry(0.058, 0.76, 0.085); scabbard.rotateX(0.58); scabbard.rotateZ(0.18); scabbard.translate(-0.33, 0.82, 0.16);
  const scabHilt = new THREE.CylinderGeometry(0.026, 0.026, 0.19, 6); scabHilt.rotateX(0.58); scabHilt.rotateZ(0.18); scabHilt.translate(-0.39, 1.15, -0.05);
  const infArmor = mergeParts([
    pauldronL1, pauldronL2, pauldronR1, pauldronR2, gorget, armL, armR, couterL, couterR, gauntL, gauntR,
    warBelt, fauld1, beltBuckle, tassetL, tassetR, pouch, breast, breastRidge, baldric, scabbard, scabHilt,
  ]);

  // Fluted Conical Spangenhelm + Flanged Brim + Cheek-Guards + Nasal + Mail Aventail Neck Drape
  const kDome = new THREE.SphereGeometry(0.228, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56); kDome.scale(1, 1.22, 1.04); kDome.translate(0, 1.88, 0);
  const kSpike = new THREE.ConeGeometry(0.072, 0.18, 8); kSpike.translate(0, 2.22, 0);
  const kRim = new THREE.CylinderGeometry(0.238, 0.315, 0.085, 13); kRim.translate(0, 1.84, 0);
  const kNose = new THREE.BoxGeometry(0.044, 0.18, 0.058); kNose.translate(0, 1.76, -0.232);
  const kCheekL = new THREE.BoxGeometry(0.04, 0.19, 0.15); kCheekL.rotateZ(-0.14); kCheekL.translate(-0.20, 1.74, -0.06);
  const kCheekR = new THREE.BoxGeometry(0.04, 0.19, 0.15); kCheekR.rotateZ(0.14); kCheekR.translate(0.20, 1.74, -0.06);
  const kRidgeF = new THREE.BoxGeometry(0.038, 0.30, 0.034); kRidgeF.rotateX(-0.32); kRidgeF.translate(0, 2.02, -0.17);
  const kRidgeB = new THREE.BoxGeometry(0.038, 0.30, 0.034); kRidgeB.rotateX(0.32); kRidgeB.translate(0, 2.02, 0.17);
  const kAventail = new THREE.CylinderGeometry(0.235, 0.315, 0.27, 11, 1, false, Math.PI * 0.20, Math.PI * 1.60);
  kAventail.translate(0, 1.70, 0.03);
  const infHelmKettle = mergeParts([kDome, kSpike, kRim, kNose, kCheekL, kCheekR, kRidgeF, kRidgeB, kAventail]);

  // Sculpted Warm Human Warrior Face + Brow + Nose Bridge + Bearded Jaw
  const iHead = new THREE.SphereGeometry(0.180, 10, 7); iHead.scale(0.92, 1.06, 0.98); iHead.translate(0, 1.76, -0.02);
  const iNose = new THREE.ConeGeometry(0.036, 0.095, 5); iNose.rotateX(-Math.PI * 0.48); iNose.translate(0, 1.75, -0.19);
  const iChin = new THREE.SphereGeometry(0.106, 7, 5); iChin.scale(0.95, 0.95, 1.12); iChin.translate(0, 1.65, -0.07);
  const infFace = mergeParts([iHead, iNose, iChin]);

  // Noble Gothic Armet / Conical-Bascinet Great Helm + Visor Snout + Aventail
  const gBarrel = new THREE.CylinderGeometry(0.218, 0.245, 0.39, 13); gBarrel.translate(0, 1.91, 0);
  const gCap = new THREE.ConeGeometry(0.222, 0.26, 13); gCap.translate(0, 2.22, 0);
  const gRim = new THREE.CylinderGeometry(0.248, 0.268, 0.072, 13); gRim.translate(0, 1.79, 0);
  const gVisor = new THREE.BoxGeometry(0.35, 0.056, 0.095); gVisor.translate(0, 1.93, -0.205);
  const gSnout = new THREE.ConeGeometry(0.135, 0.22, 5); gSnout.rotateX(-Math.PI * 0.5); gSnout.translate(0, 1.85, -0.25);
  const gCross = new THREE.BoxGeometry(0.054, 0.33, 0.080); gCross.translate(0, 1.92, -0.222);
  const gAventail = new THREE.CylinderGeometry(0.240, 0.320, 0.26, 11, 1, false, Math.PI * 0.18, Math.PI * 1.64);
  gAventail.translate(0, 1.68, 0.02);
  const infHelmGreat = mergeParts([gBarrel, gCap, gRim, gVisor, gSnout, gCross, gAventail]);

  // Dedicated Ivory/Pale Horsehair Crest Plume for Heavy Infantry (renders with plumeMat + live wind sway!)
  const plumeShape = new THREE.Shape();
  plumeShape.moveTo(0, 0);
  plumeShape.quadraticCurveTo(0.24, 0.38, 0.58, 0.18);
  plumeShape.quadraticCurveTo(0.72, -0.06, 0.56, -0.36);
  plumeShape.quadraticCurveTo(0.34, -0.10, 0.10, -0.12);
  plumeShape.closePath();
  const infPlume = new THREE.ExtrudeGeometry(plumeShape, { depth: 0.082, bevelEnabled: true, bevelThickness: 0.022, bevelSize: 0.016, bevelSegments: 2 });
  infPlume.rotateY(Math.PI / 2); infPlume.translate(-0.041, 2.29, 0.0);

  // Beveled Curved Heater Shield + Central Steel Umbo Boss + Vertical Reinforcing Spine!
  const shieldBody = buildCurvedShieldGeo(0.68, 0.96);
  const sBoss = new THREE.SphereGeometry(0.102, 9, 6); sBoss.scale(1, 1, 0.50); sBoss.translate(0, 0.08, -0.055);
  const sSpine = new THREE.BoxGeometry(0.036, 0.78, 0.042); sSpine.translate(0, 0.02, -0.04);
  const infShield = mergeParts([shieldBody, sBoss, sSpine]);
  infShield.translate(-0.40, 1.22, -0.34);

  // Two-part Halberd / Pike: Dark Ash Wood Shaft + Long Steel Langets + Crescent Axe Blade + Armor-Piercing Beak!
  const infPikeShaft = new THREE.CylinderGeometry(0.033, 0.046, 4.22, 6);
  infPikeShaft.translate(0, 1.22, 0);
  const spearBlade = new THREE.ConeGeometry(0.10, 0.76, 4);
  spearBlade.scale(0.50, 1, 1.38); spearBlade.translate(0, 3.60, 0);
  const spearCollar = new THREE.CylinderGeometry(0.060, 0.052, 0.24, 6); spearCollar.translate(0, 3.16, 0);
  const spearLangetL = new THREE.BoxGeometry(0.016, 0.62, 0.024); spearLangetL.translate(-0.044, 2.86, 0);
  const spearLangetR = new THREE.BoxGeometry(0.016, 0.62, 0.024); spearLangetR.translate(0.044, 2.86, 0);
  const axeBlade = new THREE.BoxGeometry(0.28, 0.30, 0.028); axeBlade.rotateZ(0.16); axeBlade.translate(0.16, 3.18, 0);
  const spearHook = new THREE.ConeGeometry(0.048, 0.30, 4); spearHook.rotateZ(Math.PI * 0.5); spearHook.translate(-0.14, 3.24, 0);
  const infPikeHead = mergeParts([spearBlade, spearCollar, spearLangetL, spearLangetR, axeBlade, spearHook]);

  // Fullered Steel Broadsword with Raised Spine, Downturned Quillions & Faceted Scent-Stopper Pommel
  const swGrip = new THREE.CylinderGeometry(0.034, 0.032, 0.28, 7); swGrip.translate(0, -0.04, 0);
  const swBlade = new THREE.BoxGeometry(0.10, 1.28, 0.030); swBlade.translate(0, 0.70, 0);
  const swRidge = new THREE.BoxGeometry(0.030, 1.18, 0.044); swRidge.translate(0, 0.68, 0);
  const swTip = new THREE.ConeGeometry(0.072, 0.30, 4); swTip.scale(1, 1, 0.36); swTip.translate(0, 1.46, 0);
  const swGuard = new THREE.BoxGeometry(0.42, 0.064, 0.078); swGuard.translate(0, 0.10, 0);
  const swQuilL = new THREE.SphereGeometry(0.044, 6, 5); swQuilL.translate(-0.22, 0.07, 0);
  const swQuilR = new THREE.SphereGeometry(0.044, 6, 5); swQuilR.translate(0.22, 0.07, 0);
  const swPommel = new THREE.OctahedronGeometry(0.068, 0); swPommel.translate(0, -0.20, 0);
  const infSword = mergeParts([swBlade, swRidge, swTip, swGuard, swQuilL, swQuilR, swPommel]);
  const infSwordGrip = prepPart(swGrip);

  // Authentic Steppe Composite Recurve Horn Bow (reinforced siyah tips, wrapped grip, taut string & broadhead arrow!)
  const bowCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.66, -0.05),
    new THREE.Vector3(0, 0.54, 0.21),
    new THREE.Vector3(0, 0.30, -0.02),
    new THREE.Vector3(0, 0.04, -0.14),
    new THREE.Vector3(0, -0.22, -0.02),
    new THREE.Vector3(0, -0.46, 0.21),
    new THREE.Vector3(0, -0.58, -0.05),
  ]);
  const bowLimbs = new THREE.TubeGeometry(bowCurve, 24, 0.028, 6, false);
  const bowGrip = new THREE.CylinderGeometry(0.044, 0.044, 0.20, 7); bowGrip.translate(0, 0.04, -0.13);
  const bowNockT = new THREE.ConeGeometry(0.030, 0.09, 5); bowNockT.translate(0, 0.68, -0.06);
  const bowNockB = new THREE.ConeGeometry(0.030, 0.09, 5); bowNockB.rotateX(Math.PI); bowNockB.translate(0, -0.60, -0.06);
  const bowStringTop = new THREE.CylinderGeometry(0.009, 0.009, 0.68, 4);
  bowStringTop.rotateX(-0.36); bowStringTop.translate(0, 0.34, 0.25);
  const bowStringBot = new THREE.CylinderGeometry(0.009, 0.009, 0.68, 4);
  bowStringBot.rotateX(0.36); bowStringBot.translate(0, -0.26, 0.25);
  const kArrowShaft = new THREE.CylinderGeometry(0.013, 0.013, 1.05, 5);
  kArrowShaft.rotateX(Math.PI / 2); kArrowShaft.translate(0, 0.06, -0.12);
  const kArrowTip = new THREE.ConeGeometry(0.038, 0.16, 4);
  kArrowTip.rotateX(-Math.PI / 2); kArrowTip.translate(0, 0.06, -0.68);
  const kArrowFletch = new THREE.BoxGeometry(0.082, 0.015, 0.17);
  kArrowFletch.translate(0, 0.06, 0.31);
  const kArrowFletchV = new THREE.BoxGeometry(0.015, 0.082, 0.17);
  kArrowFletchV.translate(0, 0.06, 0.31);
  const infBow = mergeParts([bowLimbs, bowGrip, bowNockT, bowNockB, bowStringTop, bowStringBot, kArrowShaft, kArrowTip, kArrowFletch, kArrowFletchV]);

  // Matchlock / Arquebus / Heavy Musket (flared bell muzzle, barrel bands, ramrod, serpentine arm & buttplate!)
  const mkStock = new THREE.BoxGeometry(0.076, 0.115, 1.00);
  mkStock.translate(0, 0.02, 0.16);
  const mkButt = new THREE.BoxGeometry(0.072, 0.17, 0.32);
  mkButt.rotateX(0.28); mkButt.translate(0, -0.04, 0.70);
  const mkButtPlate = new THREE.BoxGeometry(0.078, 0.18, 0.03);
  mkButtPlate.rotateX(0.28); mkButtPlate.translate(0, -0.08, 0.85);
  const mkBarrel = new THREE.CylinderGeometry(0.028, 0.038, 1.54, 8);
  mkBarrel.rotateX(Math.PI / 2); mkBarrel.translate(0, 0.095, -0.46);
  const mkRamrod = new THREE.CylinderGeometry(0.010, 0.010, 1.24, 5);
  mkRamrod.rotateX(Math.PI / 2); mkRamrod.translate(0, 0.01, -0.40);
  const mkBand1 = new THREE.CylinderGeometry(0.044, 0.044, 0.06, 8); mkBand1.rotateX(Math.PI / 2); mkBand1.translate(0, 0.095, -0.25);
  const mkBand2 = new THREE.CylinderGeometry(0.040, 0.040, 0.06, 8); mkBand2.rotateX(Math.PI / 2); mkBand2.translate(0, 0.095, -0.78);
  const mkMuzzle = new THREE.CylinderGeometry(0.052, 0.030, 0.13, 8);
  mkMuzzle.rotateX(Math.PI / 2); mkMuzzle.translate(0, 0.095, -1.22);
  const mkPan = new THREE.BoxGeometry(0.056, 0.060, 0.15);
  mkPan.translate(0.040, 0.105, 0.10);
  const mkSerp = new THREE.CylinderGeometry(0.012, 0.014, 0.16, 5);
  mkSerp.rotateX(-0.55); mkSerp.translate(0.052, 0.16, 0.18);
  const infMusket = mergeParts([mkStock, mkButt, mkButtPlate, mkBarrel, mkRamrod, mkBand1, mkBand2, mkMuzzle, mkPan, mkSerp]);

  // Horseman Wheellock Pistol (wheel housing, brass band, curved pommel ball & flared muzzle!)
  const psGrip = new THREE.BoxGeometry(0.058, 0.20, 0.10);
  psGrip.rotateX(0.45); psGrip.translate(0, -0.08, 0.18);
  const psPommel = new THREE.SphereGeometry(0.050, 7, 5); psPommel.translate(0, -0.17, 0.24);
  const psLock = new THREE.CylinderGeometry(0.044, 0.044, 0.04, 8); psLock.rotateZ(Math.PI * 0.5); psLock.translate(0.036, 0.02, 0.04);
  const psBarrel = new THREE.CylinderGeometry(0.024, 0.032, 0.68, 7);
  psBarrel.rotateX(Math.PI / 2); psBarrel.translate(0, 0.032, -0.20);
  const psBand = new THREE.CylinderGeometry(0.036, 0.036, 0.05, 7); psBand.rotateX(Math.PI / 2); psBand.translate(0, 0.032, -0.16);
  const psMuzzle = new THREE.CylinderGeometry(0.044, 0.028, 0.09, 7);
  psMuzzle.rotateX(Math.PI / 2); psMuzzle.translate(0, 0.032, -0.53);
  const cavPistol = mergeParts([psGrip, psPommel, psLock, psBarrel, psBand, psMuzzle]);

  return { infLegL, infLegR, infTorso, infArmor, infHelmKettle, infHelmGreat, infPlume, infFace, infShield, infPikeShaft, infPikeHead, infSword, infSwordGrip, infBow, infMusket, cavPistol };
}

// ---------- Sculpted Anatomical Warhorse & Plumed Lamellar Knight/Horse-Archer Geometries ----------
function buildCavalryGeos() {
  // Muscular Barrel Chest, Defined Ribcage, Rounded Haunches, Arched Neck, Braided Mane, Sculpted Cranium/Muzzle/Ears, Bridle Reins, Saddle & Layered Tail!
  const chest = new THREE.SphereGeometry(0.52, 12, 9); chest.scale(0.88, 0.96, 1.12); chest.translate(0, 1.29, -0.52);
  const mid = new THREE.CylinderGeometry(0.43, 0.45, 1.14, 10); mid.rotateX(Math.PI / 2); mid.scale(0.92, 0.94, 1); mid.translate(0, 1.25, 0.04);
  const rump = new THREE.SphereGeometry(0.50, 12, 9); rump.scale(0.90, 0.96, 1.08); rump.translate(0, 1.29, 0.62);
  const neck = new THREE.CylinderGeometry(0.22, 0.39, 1.04, 10); neck.rotateX(-0.56); neck.translate(0, 1.76, -0.88);
  const neckCrest = new THREE.SphereGeometry(0.24, 8, 6); neckCrest.scale(0.58, 1.45, 0.90); neckCrest.rotateX(-0.46); neckCrest.translate(0, 1.94, -0.78);
  // Sculpted equine cranium + cheek jowl + tapered velvety muzzle + nostrils + alert ears
  const cranium = new THREE.SphereGeometry(0.23, 10, 8); cranium.scale(0.84, 0.96, 1.24); cranium.rotateX(0.32); cranium.translate(0, 2.11, -1.16);
  const jowlL = new THREE.SphereGeometry(0.11, 7, 6); jowlL.translate(-0.11, 2.02, -1.18);
  const jowlR = new THREE.SphereGeometry(0.11, 7, 6); jowlR.translate(0.11, 2.02, -1.18);
  const muzzle = new THREE.CylinderGeometry(0.105, 0.165, 0.50, 9); muzzle.rotateX(-Math.PI * 0.33); muzzle.translate(0, 1.92, -1.46);
  const noseTip = new THREE.SphereGeometry(0.108, 8, 6); noseTip.scale(1.05, 0.88, 1.15); noseTip.translate(0, 1.80, -1.66);
  const earL = new THREE.ConeGeometry(0.056, 0.21, 6); earL.rotateX(-0.18); earL.rotateZ(0.16); earL.translate(-0.11, 2.34, -1.03);
  const earR = new THREE.ConeGeometry(0.056, 0.21, 6); earR.rotateX(-0.18); earR.rotateZ(-0.16); earR.translate(0.11, 2.34, -1.03);
  // Pure Equine Coat Mesh (coat-tinted cleanly WITHOUT turning saddles, reins, manes or tails white!)
  const horseBody = mergeParts([chest, mid, rump, neck, neckCrest, cranium, jowlL, jowlR, muzzle, noseTip, earL, earR]);

  // Dedicated Dark Oiled Leather Horse Tack + Mane + Flowing Layered Tail + Bridle Halter Straps!
  const mane = new THREE.CylinderGeometry(0.055, 0.085, 0.78, 7); mane.rotateX(-0.58); mane.translate(0, 1.93, -0.78);
  const saddleBlanket = new THREE.BoxGeometry(0.68, 0.34, 0.92); saddleBlanket.translate(0, 1.54, 0.06);
  const saddle = new THREE.BoxGeometry(0.56, 0.22, 0.64); saddle.translate(0, 1.66, 0.04);
  const pommel = new THREE.BoxGeometry(0.46, 0.22, 0.12); pommel.rotateX(0.22); pommel.translate(0, 1.82, -0.26);
  const cantle = new THREE.BoxGeometry(0.52, 0.28, 0.13); cantle.rotateX(-0.24); cantle.translate(0, 1.82, 0.34);
  const halterNose = new THREE.TorusGeometry(0.14, 0.020, 5, 10); halterNose.rotateX(Math.PI * 0.32); halterNose.translate(0, 1.88, -1.56);
  const breastStrap = new THREE.TorusGeometry(0.45, 0.034, 5, 14); breastStrap.rotateX(1.06); breastStrap.translate(0, 1.44, -0.66);
  const reinL = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.12, 1.86, -1.52),
    new THREE.Vector3(-0.34, 1.68, -0.92),
    new THREE.Vector3(-0.30, 1.92, -0.26),
  ]), 10, 0.018, 4, false);
  const reinR = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.12, 1.86, -1.52),
    new THREE.Vector3(0.34, 1.68, -0.92),
    new THREE.Vector3(0.30, 1.92, -0.26),
  ]), 10, 0.018, 4, false);
  const tailUpper = new THREE.ConeGeometry(0.15, 0.58, 8); tailUpper.rotateX(0.84); tailUpper.translate(0, 1.29, 1.15);
  const tailMid = new THREE.ConeGeometry(0.145, 0.72, 8); tailMid.rotateX(0.42); tailMid.translate(0, 0.86, 1.44);
  const tailTip = new THREE.ConeGeometry(0.085, 0.44, 7); tailTip.rotateX(0.12); tailTip.translate(0, 0.44, 1.62);
  const cavTack = mergeParts([mane, saddleBlanket, saddle, pommel, cantle, halterNose, breastStrap, reinL, reinR, tailUpper, tailMid, tailTip]);

  // Anatomical Front Pair of Warhorse Legs (forearm, carpal knee, cannon bone, fetlock, iron-shod hoof!) pivoted at (0,0,0)
  const flU = new THREE.CylinderGeometry(0.125, 0.080, 0.50, 8); flU.rotateX(-0.08); flU.translate(-0.26, -0.25, -0.02);
  const flK = new THREE.SphereGeometry(0.082, 7, 6); flK.translate(-0.26, -0.51, -0.04);
  const flL = new THREE.CylinderGeometry(0.072, 0.056, 0.42, 7); flL.rotateX(0.14); flL.translate(-0.26, -0.73, -0.01);
  const flF = new THREE.SphereGeometry(0.064, 6, 5); flF.translate(-0.26, -0.94, 0.03);
  const hfl = new THREE.CylinderGeometry(0.072, 0.098, 0.12, 8); hfl.translate(-0.26, -1.03, 0.02);
  const frU = new THREE.CylinderGeometry(0.125, 0.080, 0.50, 8); frU.rotateX(0.10); frU.translate(0.26, -0.25, 0.03);
  const frK = new THREE.SphereGeometry(0.082, 7, 6); frK.translate(0.26, -0.51, 0.05);
  const frL = new THREE.CylinderGeometry(0.072, 0.056, 0.42, 7); frL.rotateX(-0.14); frL.translate(0.26, -0.73, 0.01);
  const frF = new THREE.SphereGeometry(0.064, 6, 5); frF.translate(0.26, -0.94, -0.03);
  const hfr = new THREE.CylinderGeometry(0.072, 0.098, 0.12, 8); hfr.translate(0.26, -1.03, -0.04);
  const cavLegsFront = mergeParts([flU, flK, flL, flF, hfl, frU, frK, frL, frF, hfr]);

  // Anatomical Hind Pair of Warhorse Legs (muscular gaskin, angled hock, cannon bone, fetlock, hoof!) pivoted at (0,0,0)
  const blU = new THREE.CylinderGeometry(0.165, 0.092, 0.52, 8); blU.rotateX(0.26); blU.translate(-0.28, -0.24, 0.04);
  const blH = new THREE.SphereGeometry(0.088, 7, 6); blH.translate(-0.28, -0.50, 0.14);
  const blL = new THREE.CylinderGeometry(0.074, 0.058, 0.44, 7); blL.rotateX(-0.22); blL.translate(-0.28, -0.74, 0.09);
  const blF = new THREE.SphereGeometry(0.065, 6, 5); blF.translate(-0.28, -0.94, 0.03);
  const hbl = new THREE.CylinderGeometry(0.074, 0.098, 0.12, 8); hbl.translate(-0.28, -1.03, 0.01);
  const brU = new THREE.CylinderGeometry(0.165, 0.092, 0.52, 8); brU.rotateX(-0.18); brU.translate(0.28, -0.24, -0.04);
  const brH = new THREE.SphereGeometry(0.088, 7, 6); brH.translate(0.28, -0.50, -0.08);
  const brL = new THREE.CylinderGeometry(0.074, 0.058, 0.44, 7); brL.rotateX(0.22); brL.translate(0.28, -0.74, -0.02);
  const brF = new THREE.SphereGeometry(0.065, 6, 5); brF.translate(0.28, -0.94, 0.04);
  const hbr = new THREE.CylinderGeometry(0.074, 0.098, 0.12, 8); hbr.translate(0.28, -1.03, 0.05);
  const cavLegsBack = mergeParts([blU, blH, blL, blF, hbl, brU, brH, brL, brF, hbr]);

  // Layered Lamellar Scale Chest Apron + Scalloped Flank Skirt + Articulated Neck Crinet Lames + Crupper!
  const bFront = new THREE.CylinderGeometry(0.52, 0.64, 0.86, 13, 1, false, Math.PI * 0.44, Math.PI * 1.12);
  bFront.rotateY(Math.PI); bFront.scale(0.92, 1, 0.90); bFront.translate(0, 0.95, -0.56);
  const bBack = new THREE.CylinderGeometry(0.51, 0.64, 0.74, 13, 1, false, Math.PI * 0.46, Math.PI * 1.08);
  bBack.scale(0.92, 1, 1.00); bBack.translate(0, 1.04, 0.58);
  const bFlankL = new THREE.BoxGeometry(0.075, 0.70, 1.52); bFlankL.rotateZ(0.16); bFlankL.translate(-0.49, 1.08, 0.02);
  const bFlankR = new THREE.BoxGeometry(0.075, 0.70, 1.52); bFlankR.rotateZ(-0.16); bFlankR.translate(0.49, 1.08, 0.02);
  const bCollar = new THREE.TorusGeometry(0.47, 0.072, 7, 15); bCollar.rotateX(0.92); bCollar.translate(0, 1.44, -0.68);
  const bNeckApron = new THREE.CylinderGeometry(0.255, 0.43, 0.74, 10); bNeckApron.rotateX(-0.56); bNeckApron.translate(0, 1.72, -0.88);
  const bCrinet1 = new THREE.TorusGeometry(0.32, 0.042, 6, 10); bCrinet1.rotateX(1.02); bCrinet1.translate(0, 1.66, -0.82);
  const bCrinet2 = new THREE.TorusGeometry(0.27, 0.038, 6, 10); bCrinet2.rotateX(1.02); bCrinet2.translate(0, 1.88, -0.96);
  const cavBarding = mergeParts([bFront, bBack, bFlankL, bFlankR, bCollar, bNeckApron, bCrinet1, bCrinet2]);

  // Armored Straddling Rider Torso + Lamellar Skirt + Flowing Cape + Studded Belt + Hip Scabbard + Arrow Quiver + Riding Boots!
  const rChest = new THREE.CylinderGeometry(0.325, 0.255, 0.80, 11); rChest.scale(1.15, 1, 0.85); rChest.translate(0, 2.06, 0.06);
  const rSkirt = new THREE.CylinderGeometry(0.265, 0.44, 0.46, 11); rSkirt.scale(1.13, 1, 0.90); rSkirt.translate(0, 1.62, 0.06);
  const rCapeShape = new THREE.Shape();
  rCapeShape.moveTo(-0.32, 0); rCapeShape.lineTo(0.32, 0);
  rCapeShape.lineTo(0.48, -1.14); rCapeShape.lineTo(0, -1.04); rCapeShape.lineTo(-0.48, -1.14); rCapeShape.closePath();
  const rCape = new THREE.ExtrudeGeometry(rCapeShape, { depth: 0.045, bevelEnabled: false });
  rCape.rotateX(0.44); rCape.translate(0, 2.45, 0.34);
  const rLegL = new THREE.CylinderGeometry(0.120, 0.088, 0.76, 8); rLegL.rotateZ(0.42); rLegL.translate(-0.48, 1.42, -0.02);
  const rLegR = new THREE.CylinderGeometry(0.120, 0.088, 0.76, 8); rLegR.rotateZ(-0.42); rLegR.translate(0.48, 1.42, -0.02);
  const rBootL = new THREE.CylinderGeometry(0.082, 0.098, 0.14, 7); rBootL.scale(0.92, 1, 1.56); rBootL.translate(-0.62, 1.08, -0.08);
  const rBootR = new THREE.CylinderGeometry(0.082, 0.098, 0.14, 7); rBootR.scale(0.92, 1, 1.56); rBootR.translate(0.62, 1.08, -0.08);
  const rBelt = new THREE.CylinderGeometry(0.290, 0.290, 0.115, 12); rBelt.scale(1.15, 1, 0.87); rBelt.translate(0, 1.80, 0.06);
  const rScab = new THREE.BoxGeometry(0.058, 0.80, 0.088); rScab.rotateX(0.68); rScab.rotateZ(0.20); rScab.translate(-0.34, 1.60, 0.22);
  const rQuiver = new THREE.CylinderGeometry(0.088, 0.070, 0.58, 7); rQuiver.rotateZ(-0.42); rQuiver.rotateX(0.24); rQuiver.translate(0.32, 2.02, 0.26);
  const qArr1 = new THREE.CylinderGeometry(0.011, 0.011, 0.28, 4); qArr1.rotateZ(-0.42); qArr1.rotateX(0.24); qArr1.translate(0.41, 2.29, 0.31);
  const qArr2 = new THREE.CylinderGeometry(0.011, 0.011, 0.32, 4); qArr2.rotateZ(-0.36); qArr2.rotateX(0.30); qArr2.translate(0.37, 2.31, 0.34);
  const qArr3 = new THREE.CylinderGeometry(0.011, 0.011, 0.26, 4); qArr3.rotateZ(-0.48); qArr3.rotateX(0.18); qArr3.translate(0.44, 2.27, 0.28);
  const cavRiderTorso = mergeParts([rChest, rSkirt, rCape, rLegL, rLegR, rBootL, rBootR, rBelt, rScab, rQuiver, qArr1, qArr2, qArr3]);

  // Gothic Spangenhelm + Pointed Visor Snout + Haute-Piece Neck Guards + Steel Chamfron with Spike!
  const rDome = new THREE.SphereGeometry(0.228, 13, 8, 0, Math.PI * 2, 0, Math.PI * 0.56); rDome.scale(1, 1.26, 1.05); rDome.translate(0, 2.66, 0.04);
  const rSpike = new THREE.ConeGeometry(0.074, 0.21, 8); rSpike.translate(0, 3.02, 0.04);
  const rVisor = new THREE.ConeGeometry(0.13, 0.22, 5); rVisor.rotateX(-Math.PI * 0.5); rVisor.translate(0, 2.58, -0.21);
  const rAventail = new THREE.CylinderGeometry(0.235, 0.31, 0.29, 11, 1, false, Math.PI * 0.18, Math.PI * 1.64);
  rAventail.translate(0, 2.48, 0.06);
  const rPaulL = new THREE.SphereGeometry(0.215, 9, 7); rPaulL.scale(1.14, 0.88, 1.04); rPaulL.translate(-0.38, 2.36, 0.04);
  const rPaulR = new THREE.SphereGeometry(0.215, 9, 7); rPaulR.scale(1.14, 0.88, 1.04); rPaulR.translate(0.38, 2.36, 0.04);
  const rHauteL = new THREE.BoxGeometry(0.055, 0.17, 0.22); rHauteL.rotateZ(-0.14); rHauteL.translate(-0.28, 2.49, 0.04);
  const rHauteR = new THREE.BoxGeometry(0.055, 0.17, 0.22); rHauteR.rotateZ(0.14); rHauteR.translate(0.28, 2.49, 0.04);
  const rKneeL = new THREE.SphereGeometry(0.11, 7, 5); rKneeL.translate(-0.52, 1.38, -0.09);
  const rKneeR = new THREE.SphereGeometry(0.11, 7, 5); rKneeR.translate(0.52, 1.38, -0.09);

  // Warm Human Rider Face + Nose + Jaw/Beard
  const rfHead = new THREE.SphereGeometry(0.182, 10, 7); rfHead.scale(0.92, 1.06, 0.98); rfHead.translate(0, 2.54, 0.02);
  const rfNose = new THREE.ConeGeometry(0.036, 0.095, 5); rfNose.rotateX(-Math.PI * 0.48); rfNose.translate(0, 2.53, -0.16);
  const rfChin = new THREE.SphereGeometry(0.106, 7, 5); rfChin.scale(0.95, 0.95, 1.12); rfChin.translate(0, 2.43, -0.04);
  const cavFace = mergeParts([rfHead, rfNose, rfChin]);
  // Curved Full-Face Horse Chamfron Steel Plate + Raised Central Nasal Strip + Forehead Rondel Spike!
  const chamPlate = new THREE.CylinderGeometry(0.148, 0.198, 0.58, 11, 1, false, -Math.PI * 0.42, Math.PI * 0.84);
  chamPlate.rotateY(Math.PI); chamPlate.rotateX(0.56); chamPlate.translate(0, 2.04, -1.44);
  const chamNoseRidge = new THREE.BoxGeometry(0.068, 0.56, 0.060); chamNoseRidge.rotateX(0.56); chamNoseRidge.translate(0, 2.05, -1.52);
  const chamSpike = new THREE.ConeGeometry(0.038, 0.18, 6); chamSpike.rotateX(-0.95); chamSpike.translate(0, 2.22, -1.44);
  const cavRiderHelm = mergeParts([rDome, rSpike, rVisor, rAventail, rPaulL, rPaulR, rHauteL, rHauteR, rKneeL, rKneeR, chamPlate, chamNoseRidge, chamSpike]);

  // Dedicated Burnished Gilded Brass / Bronze Trim Pass
  const brRim = new THREE.CylinderGeometry(0.248, 0.275, 0.075, 13); brRim.translate(0, 2.61, 0.04);
  const brBelt = new THREE.CylinderGeometry(0.300, 0.300, 0.092, 12); brBelt.scale(1.15, 1, 0.88); brBelt.translate(0, 1.80, 0.06);
  const brBuckle = new THREE.BoxGeometry(0.125, 0.145, 0.068); brBuckle.translate(0, 1.80, -0.225);
  const brEyeL = new THREE.TorusGeometry(0.074, 0.023, 6, 12); brEyeL.rotateY(-0.65); brEyeL.translate(-0.175, 2.13, -1.32);
  const brEyeR = new THREE.TorusGeometry(0.074, 0.023, 6, 12); brEyeR.rotateY(0.65); brEyeR.translate(0.175, 2.13, -1.32);
  const brBossFL = new THREE.SphereGeometry(0.122, 9, 7); brBossFL.scale(1, 1, 0.44); brBossFL.rotateY(-0.38); brBossFL.translate(-0.26, 1.24, -1.03);
  const brBossFR = new THREE.SphereGeometry(0.122, 9, 7); brBossFR.scale(1, 1, 0.44); brBossFR.rotateY(0.38); brBossFR.translate(0.26, 1.24, -1.03);
  const brBossFC = new THREE.SphereGeometry(0.134, 9, 7); brBossFC.scale(1, 1, 0.48); brBossFC.translate(0, 1.24, -1.09);
  const brBossHL = new THREE.SphereGeometry(0.126, 9, 7); brBossHL.scale(0.44, 1, 1); brBossHL.translate(-0.54, 1.20, 0.62);
  const brBossHR = new THREE.SphereGeometry(0.126, 9, 7); brBossHR.scale(0.44, 1, 1); brBossHR.translate(0.54, 1.20, 0.62);
  const brStirrupL = new THREE.TorusGeometry(0.084, 0.019, 5, 8); brStirrupL.translate(-0.62, 1.06, -0.04);
  const brStirrupR = new THREE.TorusGeometry(0.084, 0.019, 5, 8); brStirrupR.translate(0.62, 1.06, -0.04);
  const brSpurL = new THREE.ConeGeometry(0.025, 0.10, 5); brSpurL.rotateX(Math.PI * 0.5); brSpurL.translate(-0.62, 1.08, 0.06);
  const brSpurR = new THREE.ConeGeometry(0.025, 0.10, 5); brSpurR.rotateX(Math.PI * 0.5); brSpurR.translate(0.62, 1.08, 0.06);
  const cavBrass = mergeParts([brRim, brBelt, brBuckle, brEyeL, brEyeR, brBossFL, brBossFR, brBossFC, brBossHL, brBossHR, brStirrupL, brStirrupR, brSpurL, brSpurR]);

  // Dedicated Sweeping Pale Horsehair Crest Plume
  const rPlumeShape = new THREE.Shape();
  rPlumeShape.moveTo(0, 0);
  rPlumeShape.quadraticCurveTo(0.28, 0.44, 0.66, 0.20);
  rPlumeShape.quadraticCurveTo(0.80, -0.06, 0.60, -0.38);
  rPlumeShape.quadraticCurveTo(0.36, -0.08, 0.10, -0.10);
  rPlumeShape.closePath();
  const cavPlume = new THREE.ExtrudeGeometry(rPlumeShape, { depth: 0.086, bevelEnabled: true, bevelThickness: 0.022, bevelSize: 0.017, bevelSegments: 2 });
  cavPlume.rotateY(Math.PI / 2); cavPlume.translate(-0.043, 3.10, 0.04);

  // Raised Heroic Knight Kite/Heater Shield with Central Spine mounted on rider's LEFT SHOULDER/ARM
  const cShieldBody = buildCurvedShieldGeo(0.74, 1.06);
  const cShieldBoss = new THREE.SphereGeometry(0.102, 9, 6); cShieldBoss.scale(1, 1, 0.46); cShieldBoss.translate(0, 0.08, -0.055);
  const cShieldSpine = new THREE.BoxGeometry(0.038, 0.86, 0.044); cShieldSpine.translate(0, 0.02, -0.042);
  const cavShield = mergeParts([cShieldBody, cShieldBoss, cShieldSpine]);
  cavShield.rotateY(-0.42);
  cavShield.rotateZ(0.08);
  cavShield.translate(-0.52, 2.08, -0.32);

  // Towering Two-Part Flanged Cavalry Lance (Ash Shaft + Fluted Steel Tip + Wider Vamplate Guard + Collar Ring!)
  const cavLanceShaft = new THREE.CylinderGeometry(0.034, 0.058, 4.65, 7);
  cavLanceShaft.translate(0, 1.50, 0);
  const lTip = new THREE.ConeGeometry(0.102, 0.86, 6); lTip.translate(0, 4.16, 0);
  const lCollar = new THREE.CylinderGeometry(0.056, 0.052, 0.16, 7); lCollar.translate(0, 3.68, 0);
  const lVamplate = new THREE.ConeGeometry(0.285, 0.42, 10); lVamplate.rotateX(Math.PI); lVamplate.translate(0, 0.04, 0);
  const cavLanceHead = mergeParts([lTip, lCollar, lVamplate]);

  // Iconic Swallowtail Silk Lance Pennant flying behind every knight's steel lance tip!
  const lpShape = new THREE.Shape();
  lpShape.moveTo(0, 0.22);
  lpShape.lineTo(1.36, 0.15);
  lpShape.lineTo(1.02, 0.0);
  lpShape.lineTo(1.36, -0.15);
  lpShape.lineTo(0, -0.22);
  lpShape.closePath();
  const cavLancePennant = new THREE.ExtrudeGeometry(lpShape, { depth: 0.024, bevelEnabled: false });
  cavLancePennant.rotateY(Math.PI / 2);
  cavLancePennant.rotateX(Math.PI * 0.5);
  cavLancePennant.translate(-0.012, 3.16, 0.04);

  return { horseBody, cavTack, cavLegsFront, cavLegsBack, cavBarding, cavRiderTorso, cavRiderHelm, cavFace, cavBrass, cavPlume, cavShield, cavLanceShaft, cavLanceHead, cavLancePennant };
}

// ---------- PC-Grade AoE4 Procedural Terrain (2048px Multi-Tone Earth, Grass, Clay & Cobbles) ----------
function createTerrainTextures(biome: ActiveBattle['biome'], isSiege: boolean, isMobile = false) {
  const texSize = isMobile ? 1024 : 2048;
  const patchCount = isMobile ? 1600 : 4200;
  const albedo = makeCanvasTex(texSize, texSize, (ctx, w, h) => {
    const isArid = biome === 'arid';
    const isSteppe = biome === 'steppe';
    // Authentic Medieval II earthy olive-sage turf & weathered dry grass
    ctx.fillStyle = isArid ? '#bfa06e' : isSteppe ? '#8f8959' : '#657048';
    ctx.fillRect(0, 0, w, h);

    // Subtle organic dry straw, olive-moss & dusty umber soil patches
    for (let i = 0; i < patchCount; i++) {
      const s1 = Math.sin(i * 12.9898) * 43758.5453;
      const s2 = Math.sin(i * 78.233) * 43758.5453;
      const s3 = Math.sin(i * 39.425) * 43758.5453;
      const s4 = Math.sin(i * 17.131) * 43758.5453;
      const rx = (s1 - Math.floor(s1)) * w;
      const ry = (s2 - Math.floor(s2)) * h;
      const rad = 10 + (s3 - Math.floor(s3)) * 58;
      const pick = Math.floor((s4 - Math.floor(s4)) * 6);
      if (isArid) {
        ctx.fillStyle =
          pick === 0 ? 'rgba(208,180,128,0.13)'
          : pick === 1 ? 'rgba(156,118,74,0.12)'
          : pick === 2 ? 'rgba(122,96,62,0.10)'
          : pick === 3 ? 'rgba(132,126,84,0.09)'
          : pick === 4 ? 'rgba(220,198,154,0.08)'
          : 'rgba(84,66,42,0.08)';
      } else {
        ctx.fillStyle =
          pick === 0 ? 'rgba(156,144,96,0.15)'   // dry sun-bleached hay-grass
          : pick === 1 ? 'rgba(78,96,52,0.15)'   // muted European olive turf
          : pick === 2 ? 'rgba(126,102,74,0.14)' // trampled earthy dirt
          : pick === 3 ? 'rgba(48,58,34,0.12)'   // deep damp hollow moss
          : pick === 4 ? 'rgba(176,164,120,0.10)'// dry pale grass
          : 'rgba(92,78,58,0.10)';               // dusty brown soil
      }
      ctx.beginPath();
      ctx.ellipse(rx, ry, rad * 1.25, rad * 0.85, (i % 7) * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lush emerald battle-fringe grass splashes & sunlit ochre field division (like Screenshot 2!)
    if (!isSiege && !isArid) {
      const gradLeft = ctx.createRadialGradient(w * 0.34, h * 0.56, 30, w * 0.34, h * 0.56, 480);
      gradLeft.addColorStop(0, 'rgba(210,186,102,0.34)');
      gradLeft.addColorStop(0.6, 'rgba(182,158,86,0.16)');
      gradLeft.addColorStop(1, 'rgba(182,158,86,0)');
      ctx.fillStyle = gradLeft;
      ctx.fillRect(0, 0, w, h);

      const gradRight = ctx.createRadialGradient(w * 0.68, h * 0.44, 30, w * 0.68, h * 0.44, 460);
      gradRight.addColorStop(0, 'rgba(62,102,42,0.30)');
      gradRight.addColorStop(1, 'rgba(62,102,42,0)');
      ctx.fillStyle = gradRight;
      ctx.fillRect(0, 0, w, h);

      // Diagonal trampled dusty clash lane through valley center
      ctx.strokeStyle = 'rgba(132,104,68,0.32)';
      ctx.lineWidth = 86;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h * 0.08);
      ctx.bezierCurveTo(w * 0.42, h * 0.36, w * 0.58, h * 0.64, w * 0.5, h * 0.94);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(92,70,42,0.18)';
      ctx.lineWidth = 22;
      ctx.stroke();
    }

    if (isSiege) {
      // Wide sunlit sandy-clay siege field right outside the castle walls (matching Screenshots 1 & 3!)
      const apronGrad = ctx.createRadialGradient(w * 0.5, h * 0.47, 40, w * 0.5, h * 0.47, 440);
      apronGrad.addColorStop(0, 'rgba(166,130,88,0.58)');
      apronGrad.addColorStop(0.55, 'rgba(148,118,78,0.34)');
      apronGrad.addColorStop(1, 'rgba(148,118,78,0)');
      ctx.fillStyle = apronGrad;
      ctx.fillRect(0, h * 0.25, w, h * 0.55);

      // Muddy churned approach road with wheel ruts straight to the Gatehouse
      const roadGrad = ctx.createLinearGradient(w * 0.43, 0, w * 0.57, 0);
      roadGrad.addColorStop(0, 'rgba(116,92,58,0)');
      roadGrad.addColorStop(0.24, 'rgba(128,100,64,0.68)');
      roadGrad.addColorStop(0.5, 'rgba(156,124,80,0.86)');
      roadGrad.addColorStop(0.76, 'rgba(128,100,64,0.68)');
      roadGrad.addColorStop(1, 'rgba(116,92,58,0)');
      ctx.fillStyle = roadGrad;
      ctx.fillRect(w * 0.42, h * 0.24, w * 0.16, h * 0.68);
      ctx.strokeStyle = 'rgba(66,48,26,0.36)';
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(w * 0.48, h * 0.30); ctx.lineTo(w * 0.48, h * 0.88); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w * 0.52, h * 0.30); ctx.lineTo(w * 0.52, h * 0.88); ctx.stroke();

      // Scorched dark soot & siege crater marks outside the walls
      for (const [sx, sy, sr] of [[0.36, 0.46, 52], [0.64, 0.47, 56], [0.47, 0.51, 44], [0.54, 0.54, 40]]) {
        const scorch = ctx.createRadialGradient(w * sx, h * sy, 6, w * sx, h * sy, sr);
        scorch.addColorStop(0, 'rgba(42,34,26,0.42)');
        scorch.addColorStop(0.6, 'rgba(72,56,38,0.18)');
        scorch.addColorStop(1, 'rgba(72,56,38,0)');
        ctx.fillStyle = scorch;
        ctx.beginPath(); ctx.arc(w * sx, h * sy, sr, 0, Math.PI * 2); ctx.fill();
      }

      // Lush bright sunlit courtyard grass / mossy cobbles behind walls (just like Screenshot 3!)
      const courtGrad = ctx.createLinearGradient(0, h * 0.14, 0, h * 0.41);
      courtGrad.addColorStop(0, 'rgba(176,162,138,0.92)');
      courtGrad.addColorStop(0.84, 'rgba(154,142,120,0.84)');
      courtGrad.addColorStop(1, 'rgba(154,142,120,0)');
      ctx.fillStyle = courtGrad;
      ctx.fillRect(w * 0.22, h * 0.13, w * 0.56, h * 0.28);

      // Detailed sunlit limestone flagstones inside courtyard
      for (let yy = h * 0.14; yy < h * 0.39; yy += 12) {
        const off = (Math.floor(yy / 12) % 2) * 9;
        for (let xx = w * 0.23 + off; xx < w * 0.77; xx += 18) {
          const v = 166 + ((Math.round(xx * 3 + yy * 7) % 34) - 16);
          ctx.fillStyle = `rgba(${v},${v - 8},${v - 18},0.55)`;
          ctx.fillRect(xx + 1, yy + 1, 15, 9);
        }
      }

      // Bright grass tufts poking into courtyard & war camp
      for (let i = 0; i < 40; i++) {
        const px = w * (0.26 + ((i * 37) % 48) / 100);
        const py = h * (0.16 + ((i * 23) % 22) / 100);
        ctx.fillStyle = 'rgba(72,112,48,0.18)';
        ctx.beginPath(); ctx.ellipse(px, py, 24 + (i % 20), 14 + (i % 12), 0.3, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Crisp gritty turf blades, dry soil pebbles & earthy micro-texture (Medieval II close-up fidelity!)
    for (let i = 0; i < 22000; i++) {
      const a = Math.sin(i * 91.7) * 43758.5453;
      const b = Math.sin(i * 23.3) * 43758.5453;
      const px = (a - Math.floor(a)) * w;
      const py = (b - Math.floor(b)) * h;
      if (i % 7 === 0) {
        ctx.fillStyle = i % 14 === 0 ? 'rgba(176,162,124,0.18)' : 'rgba(62,56,42,0.18)';
        ctx.fillRect(px, py, 2.2, 4.2);
      } else {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(218,210,182,0.10)' : 'rgba(22,26,16,0.14)';
        ctx.fillRect(px, py, 1.8, 2.6);
      }
    }
  });

  const normRes = isMobile ? 512 : 1024;
  const normal = createNormalFromHeight(
    normRes,
    normRes,
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      // Organic turf mounds, soil clods & pebble clusters catching grazing sunlight
      for (let i = 0; i < (isMobile ? 420 : 820); i++) {
        const a = Math.sin(i * 43.1) * 43758.5453;
        const b = Math.sin(i * 19.7) * 43758.5453;
        const rx = (a - Math.floor(a)) * w;
        const ry = (b - Math.floor(b)) * h;
        const rad = (isMobile ? 8 : 12) + (i % 20);
        const v = i % 2 === 0 ? 168 : 88;
        const g = ctx.createRadialGradient(rx, ry, 1, rx, ry, rad);
        g.addColorStop(0, `rgb(${v},${v},${v})`);
        g.addColorStop(1, 'rgba(128,128,128,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(rx, ry, rad, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = 0; i < (isMobile ? 12000 : 24000); i++) {
        const a = Math.sin(i * 91.3) * 43758.5453;
        const b = Math.sin(i * 37.9) * 43758.5453;
        const c = (i % 2 === 0 ? 196 : 62) + (i % 26);
        ctx.fillStyle = `rgb(${c},${c},${c})`;
        ctx.fillRect((a - Math.floor(a)) * w, (b - Math.floor(b)) * h, 2, 4);
      }
    },
    4.2,
    18,
    18
  );

  return { albedo, normal };
}

// ---------- Authentic Medieval II Weathered Grey-Moss Ashlar Fortress Stone ----------
function createStoneTextures() {
  const albedo = makeCanvasTex(
    1024,
    1024,
    (ctx, w, h) => {
      ctx.fillStyle = '#5c5e59';
      ctx.fillRect(0, 0, w, h);
      const rows = 16;
      const rh = h / rows;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * 44;
        for (let c = -1; c < 13; c++) {
          const x = c * 88 + off;
          const y = r * rh;
          const n = Math.sin(r * 17.3 + c * 31.7) * 16 + Math.cos(r * 7.1 - c * 13.9) * 8;
          const rr = Math.round(134 + n); // cool weathered castle grey stone
          const gg = Math.round(134 + n * 0.96);
          const bb = Math.round(126 + n * 0.9);
          ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
          ctx.fillRect(x + 2.5, y + 2.5, 83, rh - 5);
          ctx.fillStyle = 'rgba(235,238,230,0.16)';
          ctx.fillRect(x + 2.5, y + 2.5, 83, 4);
          ctx.fillStyle = 'rgba(28,30,26,0.42)';
          ctx.fillRect(x + 2.5, y + rh - 6, 83, 4);
          ctx.fillStyle = 'rgba(38,40,36,0.18)';
          ctx.fillRect(x + 10 + ((r * 13 + c * 7) % 44), y + 10, 22, 14);
        }
      }
      // Heavy rain streaking, soot & damp greenish moss weathering (Screenshot #4!)
      for (let i = 0; i < 240; i++) {
        const rx = ((Math.sin(i * 51.3) * 43758.5) % 1 + 1) % 1 * w;
        const ry = ((Math.sin(i * 19.8) * 43758.5) % 1 + 1) % 1 * h;
        ctx.fillStyle =
          i % 3 === 0 ? 'rgba(66,78,52,0.20)'
          : i % 2 === 0 ? 'rgba(42,46,44,0.18)'
          : 'rgba(84,78,66,0.14)';
        ctx.fillRect(rx, ry, 8 + (i % 16), 44 + (i % 86));
      }
      const botGrad = ctx.createLinearGradient(0, h * 0.62, 0, h);
      botGrad.addColorStop(0, 'rgba(46,52,38,0)');
      botGrad.addColorStop(1, 'rgba(38,44,32,0.52)');
      ctx.fillStyle = botGrad;
      ctx.fillRect(0, h * 0.62, w, h * 0.38);
    },
    { repeatX: 2.8, repeatY: 2.0 }
  );

  const normal = createNormalFromHeight(
    1024,
    1024,
    (ctx, w, h) => {
      ctx.fillStyle = '#181818';
      ctx.fillRect(0, 0, w, h);
      const rows = 16;
      const rh = h / rows;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * 44;
        for (let c = -1; c < 13; c++) {
          const x = c * 88 + off;
          const y = r * rh;
          ctx.fillStyle = '#c8c8c8';
          ctx.fillRect(x + 3, y + 3, 82, rh - 6);
          ctx.fillStyle = '#ececec';
          ctx.fillRect(x + 7, y + 7, 74, rh - 14);
          // Subtle recessed stone surface variation per ashlar block
          const v = 212 + Math.round(Math.sin(r * 13.7 + c * 29.3) * 20);
          ctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
          ctx.fillRect(x + 11, y + 11, 66, rh - 22);
        }
      }
      for (let i = 0; i < 9500; i++) {
        const a = Math.sin(i * 71.1) * 43758.5;
        const b = Math.sin(i * 19.3) * 43758.5;
        const v = i % 2 === 0 ? 236 : 168;
        ctx.fillStyle = `rgba(${v},${v},${v},0.34)`;
        ctx.fillRect((a - Math.floor(a)) * w, (b - Math.floor(b)) * h, 4, 2);
      }
    },
    5.2,
    2.8,
    2.0
  );
  return { albedo, normal };
}

function createWoodTextures() {
  const albedo = makeCanvasTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#734e2a';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) {
      const shade = Math.sin(y * 0.25) * 16;
      ctx.fillStyle = `rgb(${Math.round(114 + shade)},${Math.round(78 + shade * 0.72)},${Math.round(44 + shade * 0.42)})`;
      ctx.fillRect(0, y, w, 13);
      ctx.fillStyle = 'rgba(182,138,88,0.18)';
      ctx.fillRect(0, y + 2, w, 2);
      ctx.fillStyle = 'rgba(24,14,6,0.52)';
      ctx.fillRect(0, y + 13, w, 3);
    }
    ctx.fillStyle = '#242220';
    for (let y = 24; y < h; y += 64) {
      ctx.beginPath(); ctx.arc(32, y, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w - 32, y, 4.5, 0, Math.PI * 2); ctx.fill();
    }
  });
  const normal = createNormalFromHeight(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = '#202020';
        ctx.fillRect(0, y + 6.5, w, 1.5);
        ctx.fillStyle = '#dcdcdc';
        ctx.fillRect(0, y + 1, w, 1);
      }
    },
    3.8,
    1,
    1
  );
  return { albedo, normal };
}

// ---------- Riveted Steel Chainmail Hauberk PBR Texture (Screenshots #1 & #3!) ----------
function createChainmailTextures() {
  const albedo = makeCanvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#4e5258';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        const off = (Math.floor(y / 8) % 2) * 5;
        for (let x = -6; x < w + 6; x += 10) {
          ctx.strokeStyle = '#aeb6c0';
          ctx.lineWidth = 2.1;
          ctx.beginPath();
          ctx.ellipse(x + off, y + 4, 4.2, 3.2, 0, 0, Math.PI * 2);
          ctx.stroke();
          // Bright top-edge specular steel glint on each interlocking link
          ctx.strokeStyle = 'rgba(240,245,250,0.48)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(x + off, y + 4, 3.4, Math.PI * 1.1, Math.PI * 1.9);
          ctx.stroke();
          ctx.fillStyle = 'rgba(16,18,22,0.64)';
          ctx.beginPath();
          ctx.arc(x + off, y + 4, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      for (let i = 0; i < 65; i++) {
        const rx = ((Math.sin(i * 41.7) * 43758.5) % 1 + 1) % 1 * w;
        const ry = ((Math.sin(i * 23.1) * 43758.5) % 1 + 1) % 1 * h;
        ctx.fillStyle = 'rgba(72,56,42,0.14)';
        ctx.fillRect(rx, ry, 18, 10);
      }
    },
    { repeatX: 2, repeatY: 2 }
  );
  const normal = createNormalFromHeight(
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#262626';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        const off = (Math.floor(y / 8) % 2) * 4;
        for (let x = -4; x < w + 4; x += 8) {
          ctx.strokeStyle = '#e8e8e8';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(x + off, y + 4, 3.1, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    },
    4.2,
    2,
    2
  );
  return { albedo, normal };
}

// ---------- Oiled Dark Iron Lamellar Scale Armor & Brass Rivets PBR Texture (Bannerlord-style!) ----------
function createLamellarScaleTextures() {
  const albedo = makeCanvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#241c17';
      ctx.fillRect(0, 0, w, h);
      const rowH = 18;
      const colW = 16;
      for (let row = -1; row < Math.ceil(h / rowH) + 1; row++) {
        const y = row * rowH;
        const off = (row % 2) * (colW * 0.5);
        for (let x = -colW; x < w + colW; x += colW) {
          const sx = x + off;
          // Curved dark gunmetal-iron scale plate with warm bronze edge reflection
          const grad = ctx.createLinearGradient(sx, y, sx, y + rowH);
          grad.addColorStop(0, '#5a5048');
          grad.addColorStop(0.28, '#3b332e');
          grad.addColorStop(0.84, '#1c1815');
          grad.addColorStop(1, '#0e0b09');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(sx + 1, y + 1, colW - 2, rowH - 1, [3, 3, 6, 6]);
          ctx.fill();
          ctx.strokeStyle = 'rgba(218,182,108,0.44)';
          ctx.lineWidth = 1;
          ctx.stroke();
          // Bright specular steel edge catchlight across top ridge of each scale
          ctx.strokeStyle = 'rgba(235,240,248,0.28)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(sx + 2.5, y + 2.2);
          ctx.lineTo(sx + colW - 2.5, y + 2.2);
          ctx.stroke();
          // Twin tiny brass lace rivets anchoring each scale
          ctx.fillStyle = '#e0bb66';
          ctx.fillRect(sx + 4, y + 5, 2, 2);
          ctx.fillRect(sx + colW - 6, y + 5, 2, 2);
        }
      }
      // Subtle oil sheen & leather-trim brass stud border bands every 6 rows
      for (let y = 0; y < h; y += 108) {
        ctx.fillStyle = 'rgba(196,154,68,0.42)';
        ctx.fillRect(0, y, w, 4);
        for (let x = 6; x < w; x += 14) {
          ctx.fillStyle = '#f0cf7b';
          ctx.beginPath(); ctx.arc(x, y + 2, 2.1, 0, Math.PI * 2); ctx.fill();
        }
      }
    },
    { repeatX: 2.2, repeatY: 2.2 }
  );
  const normal = createNormalFromHeight(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#181818';
      ctx.fillRect(0, 0, w, h);
      const rowH = 18;
      const colW = 16;
      for (let row = -1; row < Math.ceil(h / rowH) + 1; row++) {
        const y = row * rowH;
        const off = (row % 2) * (colW * 0.5);
        for (let x = -colW; x < w + colW; x += colW) {
          const sx = x + off;
          const g = ctx.createLinearGradient(sx, y, sx, y + rowH);
          g.addColorStop(0, '#a8a8a8');
          g.addColorStop(0.55, '#ececec');
          g.addColorStop(1, '#323232');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.roundRect(sx + 1, y + 1, colW - 2, rowH - 2, [3, 3, 6, 6]);
          ctx.fill();
        }
      }
    },
    5.4,
    2.2,
    2.2
  );
  return { albedo, normal };
}

// ---------- Fluted Spangenhelm Steel & Brass Trim PBR Texture ----------
function createFlutedSteelTextures() {
  const albedo = makeCanvasTex(512, 512, (ctx, w, h) => {
    const base = ctx.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, '#d8e0e8');
    base.addColorStop(0.5, '#a8b2be');
    base.addColorStop(1, '#707a86');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    // Crisp vertical double-beveled Gothic armor fluting ridges
    for (let x = 0; x < w; x += 32) {
      const f = ctx.createLinearGradient(x, 0, x + 32, 0);
      f.addColorStop(0, 'rgba(14,18,24,0.38)');
      f.addColorStop(0.28, 'rgba(255,255,255,0.48)');
      f.addColorStop(0.52, 'rgba(220,228,238,0.12)');
      f.addColorStop(0.76, 'rgba(34,40,50,0.18)');
      f.addColorStop(1, 'rgba(14,18,24,0.38)');
      ctx.fillStyle = f;
      ctx.fillRect(x, 0, 32, h);
    }
    // Fine brushed steel micro-wear scratches catching sunlight
    for (let s = 0; s < 140; s++) {
      const sy = ((Math.sin(s * 91.7) * 43758.5) % 1 + 1) % 1 * h;
      const sx = ((Math.sin(s * 37.3) * 43758.5) % 1 + 1) % 1 * w;
      ctx.strokeStyle = s % 2 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(22,26,34,0.14)';
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + 18 + (s % 22), sy + (s % 3) - 1); ctx.stroke();
    }
    // Gilded brass brow-band stripe & domed bright specular rivets
    ctx.fillStyle = '#d4a446';
    ctx.fillRect(0, Math.floor(h * 0.72), w, 26);
    ctx.fillStyle = 'rgba(255,238,176,0.65)';
    ctx.fillRect(0, Math.floor(h * 0.72), w, 3);
    ctx.fillStyle = 'rgba(72,48,14,0.42)';
    ctx.fillRect(0, Math.floor(h * 0.72) + 23, w, 3);
    for (let x = 16; x < w; x += 32) {
      ctx.fillStyle = '#5c3c10';
      ctx.beginPath(); ctx.arc(x + 1, Math.floor(h * 0.72) + 14, 5.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff2ba';
      ctx.beginPath(); ctx.arc(x, Math.floor(h * 0.72) + 13, 4.4, 0, Math.PI * 2); ctx.fill();
    }
  });
  const normal = createNormalFromHeight(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 16) {
        const g = ctx.createLinearGradient(x, 0, x + 16, 0);
        g.addColorStop(0, '#3a3a3a');
        g.addColorStop(0.45, '#f2f2f2');
        g.addColorStop(1, '#3a3a3a');
        ctx.fillStyle = g;
        ctx.fillRect(x, 0, 16, h);
      }
      for (let x = 8; x < w; x += 16) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(x, Math.floor(h * 0.72) + 6, 3.2, 0, Math.PI * 2); ctx.fill();
      }
    },
    4.2,
    1,
    1
  );
  return { albedo, normal };
}

// ---------- Glossy Dappled Equine Warhorse Coat Texture ----------
function createHorseCoatTextures(): THREE.CanvasTexture {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ece8e2';
    ctx.fillRect(0, 0, w, h);
    // Soft organic dapples & muscle sheen mottling
    for (let i = 0; i < 240; i++) {
      const rx = ((Math.sin(i * 19.3) * 43758.5) % 1 + 1) % 1 * w;
      const ry = ((Math.sin(i * 63.7) * 43758.5) % 1 + 1) % 1 * h;
      const rad = 6 + (i % 10);
      const dark = i % 3 === 0;
      const g = ctx.createRadialGradient(rx, ry, 1, rx, ry, rad);
      g.addColorStop(0, dark ? 'rgba(65,55,48,0.18)' : 'rgba(255,252,246,0.22)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(rx, ry, rad, 0, Math.PI * 2); ctx.fill();
    }
    // Fine directional silky coat hair streaks
    ctx.strokeStyle = 'rgba(80,68,58,0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 520; i++) {
      const x = ((Math.sin(i * 11.7) * 43758.5) % 1 + 1) % 1 * w;
      const y = ((Math.sin(i * 47.1) * 43758.5) % 1 + 1) % 1 * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 12, y + 3); ctx.stroke();
    }
  }, { repeatX: 1.5, repeatY: 1.5 });
}

// ---------- Tangent-Space Equine Coat & Muscle Sheen Normal Map ----------
function createHorseCoatNormalTexture(): THREE.CanvasTexture {
  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = 128;
  heightCanvas.height = 128;
  const hctx = heightCanvas.getContext('2d')!;
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, 128, 128);
  // Subtle directional coat streaks & muscle rippling for realistic sunlit horse flanks
  for (let i = 0; i < 420; i++) {
    const x = ((Math.sin(i * 17.3) * 43758.5) % 1 + 1) % 1 * 128;
    const y = ((Math.sin(i * 53.1) * 43758.5) % 1 + 1) % 1 * 128;
    hctx.strokeStyle = i % 2 === 0 ? 'rgba(220,220,220,0.18)' : 'rgba(40,40,40,0.18)';
    hctx.lineWidth = 1;
    hctx.beginPath(); hctx.moveTo(x, y); hctx.lineTo(x + 10, y + 2); hctx.stroke();
  }
  const src = hctx.getImageData(0, 0, 128, 128);
  const out = hctx.createImageData(128, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const idx = (y * 128 + x) * 4;
      const xp = (y * 128 + ((x + 1) & 127)) * 4;
      const xm = (y * 128 + ((x + 127) & 127)) * 4;
      const yp = (((y + 1) & 127) * 128 + x) * 4;
      const ym = (((y + 127) & 127) * 128 + x) * 4;
      const dx = (src.data[xp] - src.data[xm]) * 0.018;
      const dy = (src.data[yp] - src.data[ym]) * 0.018;
      const len = Math.hypot(dx, dy, 1);
      out.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      out.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      out.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out.data[idx + 3] = 255;
    }
  }
  hctx.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(heightCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.5, 1.5);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------- Weathered Quilted Gambeson / Woven Linen Surcoat Texture (256px) ----------
function createTunicTex(colorHex: string, accentHex: string): THREE.CanvasTexture {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, w, h);
    // Diamond-quilted medieval gambeson & cross-woven wool grain
    ctx.strokeStyle = 'rgba(18,14,10,0.16)';
    ctx.lineWidth = 2;
    for (let i = -h; i < w + h; i += 24) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i, h); ctx.lineTo(i + h, 0); ctx.stroke();
    }
    for (let y = 0; y < h; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? 'rgba(255,250,235,0.055)' : 'rgba(12,10,8,0.075)';
      ctx.fillRect(0, y, w, 2);
    }
    // Crisp heraldic chest cross / royal tabard trim
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = 0.84;
    ctx.fillRect(w * 0.43, 0, w * 0.14, h);
    ctx.fillRect(0, h * 0.27, w, h * 0.11);
    ctx.globalAlpha = 1;
    // Gold embroidery border along heraldic stripes
    ctx.fillStyle = 'rgba(224,186,88,0.52)';
    ctx.fillRect(w * 0.425, 0, 3, h);
    ctx.fillRect(w * 0.57, 0, 3, h);
    // Shoulder mantle shadow for grounded sculptural depth
    const topSh = ctx.createLinearGradient(0, 0, 0, h * 0.24);
    topSh.addColorStop(0, 'rgba(12,10,8,0.34)');
    topSh.addColorStop(1, 'rgba(12,10,8,0)');
    ctx.fillStyle = topSh;
    ctx.fillRect(0, 0, w, h * 0.24);
    // Leather baldric & heavy waist belt with brass buckle
    ctx.strokeStyle = '#241810';
    ctx.lineWidth = 14;
    ctx.beginPath(); ctx.moveTo(w * 0.15, 0); ctx.lineTo(w * 0.86, h * 0.54); ctx.stroke();
    ctx.fillStyle = '#261a12';
    ctx.fillRect(0, h * 0.51, w, h * 0.085);
    ctx.fillStyle = '#cfa442';
    ctx.fillRect(w * 0.44, h * 0.50, w * 0.12, h * 0.105);
    ctx.fillStyle = '#3b2b1e';
    ctx.fillRect(w * 0.47, h * 0.525, w * 0.06, h * 0.055);
    // Gilded woven brocade hem trim near bottom skirt border
    ctx.fillStyle = 'rgba(226, 188, 86, 0.72)';
    ctx.fillRect(0, h * 0.89, w, 6);
    ctx.fillStyle = 'rgba(24, 18, 12, 0.55)';
    ctx.fillRect(0, h * 0.915, w, 4);
    // Battle-worn mud-splattered hem gradient
    const mud = ctx.createLinearGradient(0, h * 0.68, 0, h);
    mud.addColorStop(0, 'rgba(34,25,16,0)');
    mud.addColorStop(1, 'rgba(28,20,13,0.58)');
    ctx.fillStyle = mud;
    ctx.fillRect(0, h * 0.68, w, h * 0.32);
    for (let i = 0; i < 42; i++) {
      const mx = ((Math.sin(i * 91.7) * 43758.5) % 1 + 1) % 1 * w;
      const my = h * (0.72 + (((Math.sin(i * 37.3) * 43758.5) % 1 + 1) % 1) * 0.28);
      ctx.fillStyle = 'rgba(42,30,18,0.34)';
      ctx.beginPath(); ctx.arc(mx, my, 2 + (i % 5), 0, Math.PI * 2); ctx.fill();
    }
  });
}

// ---------- High-Resolution Royal Medieval II Heraldic Banner Texture (512x320) ----------
function createHeraldicBannerTex(colorHex: string, accentHex: string, culture: string, factionId: FactionId): THREE.CanvasTexture {
  return makeCanvasTex(512, 320, (ctx, w, h) => {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, w, h);
    // Rich woven silk damask grain
    for (let y = 0; y < h; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? 'rgba(255,250,235,0.045)' : 'rgba(10,8,6,0.05)';
      ctx.fillRect(0, y, w, 3);
    }
    ctx.fillStyle = accentHex;
    if (culture === 'islamic' || factionId === 'turks' || factionId === 'egypt' || factionId === 'moors') {
      ctx.beginPath(); ctx.arc(w * 0.46, h * 0.5, 86, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = colorHex;
      ctx.beginPath(); ctx.arc(w * 0.54, h * 0.46, 70, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = accentHex;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const r = i % 2 === 0 ? 30 : 12;
        const sx = w * 0.65 + Math.cos(a) * r;
        const sy = h * 0.45 + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.closePath(); ctx.fill();
    } else if (factionId === 'scotland') {
      ctx.lineWidth = 58; ctx.strokeStyle = accentHex;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w, 0); ctx.lineTo(0, h); ctx.stroke();
    } else if (factionId === 'england' || factionId === 'papal' || factionId === 'milan' || factionId === 'denmark') {
      ctx.fillRect(w * 0.36, 0, w * 0.19, h);
      ctx.fillRect(0, h * 0.37, w, h * 0.26);
      ctx.strokeStyle = 'rgba(222,184,82,0.72)'; ctx.lineWidth = 5;
      ctx.strokeRect(w * 0.36, -6, w * 0.19, h + 12);
      ctx.strokeRect(-6, h * 0.37, w + 12, h * 0.26);
    } else {
      ctx.fillRect(0, 0, w * 0.5, h * 0.5);
      ctx.fillRect(w * 0.5, h * 0.5, w * 0.5, h * 0.5);
      ctx.fillStyle = '#d4a644';
      const drawCharge = (cx: number, cy: number) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 36); ctx.lineTo(cx + 24, cy); ctx.lineTo(cx, cy + 36); ctx.lineTo(cx - 24, cy);
        ctx.closePath(); ctx.fill();
      };
      drawCharge(w * 0.25, h * 0.25);
      drawCharge(w * 0.75, h * 0.75);
      ctx.fillStyle = accentHex;
      drawCharge(w * 0.75, h * 0.25);
      drawCharge(w * 0.25, h * 0.75);
    }
    // Deep organic draped cloth fold highlights & valleys
    for (let x = 0; x < w; x += 56) {
      const fold = ctx.createLinearGradient(x, 0, x + 56, 0);
      fold.addColorStop(0, 'rgba(0,0,0,0.20)');
      fold.addColorStop(0.45, 'rgba(255,248,224,0.12)');
      fold.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = fold;
      ctx.fillRect(x, 0, 56, h);
    }
    // Ornate double-line gilded border trim, corner pips & dark hem shadow
    ctx.strokeStyle = 'rgba(232,190,82,0.88)';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.strokeStyle = 'rgba(255,232,158,0.52)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(22, 22, w - 44, h - 44);
    ctx.fillStyle = '#f2ce72';
    for (const [ox, oy] of [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]]) {
      ctx.beginPath(); ctx.arc(ox, oy, 7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(20,14,10,0.82)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);
  });
}

// ---------- High-Detail Battle-Scarred Heraldic Shield Texture with Gilded Rampant Lion Crest (256x256) ----------
function drawRampantLion(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, goldHex: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  // Subtle dark painted drop-outline for crisp readability at any distance
  ctx.fillStyle = 'rgba(32,16,8,0.55)';
  ctx.beginPath();
  ctx.ellipse(2, 16, 22, 34, 0.25, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = goldHex;
  ctx.strokeStyle = '#6b4914';
  ctx.lineWidth = 2.6;

  // S-curved tufted lion tail sweeping behind
  ctx.lineWidth = 7;
  ctx.strokeStyle = goldHex;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(14, 24);
  ctx.bezierCurveTo(46, 18, 42, -26, 28, -42);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(28, -44, 7, 0, Math.PI * 2); ctx.fill();

  // Reared arched torso & broad chest
  ctx.beginPath();
  ctx.moveTo(-16, -24);
  ctx.bezierCurveTo(-24, -4, -18, 22, 4, 34);
  ctx.bezierCurveTo(22, 24, 20, -2, 10, -22);
  ctx.closePath();
  ctx.fill();

  // Crowned roaring head & swept mane
  ctx.beginPath(); ctx.arc(-4, -38, 16, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(6, -50); ctx.lineTo(18, -36); ctx.lineTo(10, -18); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff0a6';
  ctx.beginPath(); ctx.arc(-9, -40, 2.5, 0, Math.PI * 2); ctx.fill();

  // Raised slashing forelimbs & planted hind legs
  ctx.strokeStyle = goldHex;
  ctx.lineWidth = 8.5;
  ctx.beginPath(); ctx.moveTo(-12, -16); ctx.lineTo(-42, -40); ctx.lineTo(-48, -28); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-10, -2); ctx.lineTo(-40, -12); ctx.lineTo(-46, 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(4, 28); ctx.lineTo(-22, 54); ctx.lineTo(-34, 52); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(10, 26); ctx.lineTo(18, 60); ctx.lineTo(6, 66); ctx.stroke();

  // Bright gold specular belly highlight
  ctx.strokeStyle = 'rgba(255,244,186,0.58)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-6, -24); ctx.quadraticCurveTo(-12, 4, 0, 24); ctx.stroke();
  ctx.restore();
}

function createHeraldicShieldTex(colorHex: string, accentHex: string, culture: string, factionId: FactionId): THREE.CanvasTexture {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, w, h);
    // Warm subtle painted wood grain & diagonal sunlit vignette
    const vg = ctx.createRadialGradient(w * 0.42, h * 0.36, 18, w * 0.5, h * 0.5, w * 0.68);
    vg.addColorStop(0, 'rgba(255,242,208,0.16)');
    vg.addColorStop(1, 'rgba(18,12,8,0.34)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 28) {
      ctx.fillStyle = 'rgba(18,14,10,0.14)'; ctx.fillRect(x, 0, 2.5, h);
    }

    if (culture === 'islamic' || factionId === 'turks' || factionId === 'egypt' || factionId === 'moors') {
      ctx.fillStyle = accentHex;
      ctx.beginPath(); ctx.arc(w * 0.5, h * 0.48, 62, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = colorHex;
      ctx.beginPath(); ctx.arc(w * 0.57, h * 0.45, 50, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = accentHex;
      ctx.beginPath(); ctx.arc(w * 0.66, h * 0.42, 16, 0, Math.PI * 2); ctx.fill();
    } else if (factionId === 'england' || factionId === 'denmark' || factionId === 'venice' || factionId === 'spain') {
      // Iconic crimson/faction painted shield with gleaming Gilded Rampant Lion!
      drawRampantLion(ctx, w * 0.51, h * 0.49, 1.38, '#e8bc4a');
    } else if (factionId === 'papal' || factionId === 'milan') {
      ctx.fillStyle = accentHex;
      ctx.fillRect(w * 0.40, 0, w * 0.20, h);
      ctx.fillRect(0, h * 0.36, w, h * 0.20);
      ctx.strokeStyle = 'rgba(220,180,78,0.72)'; ctx.lineWidth = 4;
      ctx.strokeRect(w * 0.40, -4, w * 0.20, h + 8);
      ctx.strokeRect(-4, h * 0.36, w + 8, h * 0.20);
      drawRampantLion(ctx, w * 0.50, h * 0.47, 0.72, '#e6b842');
    } else if (factionId === 'scotland') {
      ctx.lineWidth = 36; ctx.strokeStyle = accentHex;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w, 0); ctx.lineTo(0, h); ctx.stroke();
    } else {
      // Royal gilded heraldic rampant lion over quartered or deep field!
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0, 0, w * 0.5, h * 0.5);
      ctx.fillRect(w * 0.5, h * 0.5, w * 0.5, h * 0.5);
      drawRampantLion(ctx, w * 0.51, h * 0.49, 1.32, '#ebbf4c');
    }

    // Gilded painted inner trim + dark steel rim + hammered brass rivets around the shield perimeter
    ctx.strokeStyle = '#241a14'; ctx.lineWidth = 18; ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.strokeStyle = '#c9a148'; ctx.lineWidth = 6; ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#f6df90';
    for (let i = 26; i < w - 20; i += 28) {
      ctx.beginPath(); ctx.arc(i, 14, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(i, h - 14, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(14, i, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w - 14, i, 3.2, 0, Math.PI * 2); ctx.fill();
    }
    // Diagonal sunlit lacquer glare sweeping across painted heraldry
    const sheen = ctx.createLinearGradient(0, 0, w, h);
    sheen.addColorStop(0, 'rgba(255,248,220,0.16)');
    sheen.addColorStop(0.36, 'rgba(255,248,220,0.02)');
    sheen.addColorStop(0.52, 'rgba(255,248,220,0.11)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = sheen; ctx.fillRect(0, 0, w, h);
    // Authentic sword gashes, chipped metallic rim wear & dark battle soot along lower edge
    ctx.strokeStyle = 'rgba(24,18,14,0.38)'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(42, 54); ctx.lineTo(108, 148); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(202, 82); ctx.lineTo(148, 192); ctx.stroke();
    ctx.strokeStyle = 'rgba(235,240,248,0.32)'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(44, 52); ctx.lineTo(110, 146); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(204, 80); ctx.lineTo(150, 190); ctx.stroke();
    // Tiny gilded corner studs framing the inner heraldic panel
    ctx.fillStyle = '#fae598';
    for (const [cx, cy] of [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]]) {
      ctx.beginPath(); ctx.arc(cx, cy, 4.2, 0, Math.PI * 2); ctx.fill();
    }
  });
}

function createPlasterTex(): THREE.CanvasTexture {
  return makeCanvasTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#e6dac0';
    ctx.fillRect(0, 0, w, h);
    // Warm aged lime-plaster mottling & damp base staining
    for (let i = 0; i < 650; i++) {
      const a = Math.sin(i * 47.3) * 43758.5;
      const b = Math.sin(i * 83.1) * 43758.5;
      const rx = (a - Math.floor(a)) * w;
      const ry = (b - Math.floor(b)) * h;
      const rad = 10 + (i % 24);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(182,162,130,0.14)' : i % 2 === 0 ? 'rgba(248,242,228,0.12)' : 'rgba(128,112,86,0.10)';
      ctx.beginPath(); ctx.arc(rx, ry, rad, 0, Math.PI * 2); ctx.fill();
    }
    const baseStain = ctx.createLinearGradient(0, h * 0.78, 0, h);
    baseStain.addColorStop(0, 'rgba(84,72,54,0)');
    baseStain.addColorStop(1, 'rgba(66,54,38,0.42)');
    ctx.fillStyle = baseStain; ctx.fillRect(0, h * 0.78, w, h * 0.22);

    // Rich dark oak half-timber framing with diagonal Tudor braces
    ctx.fillStyle = '#402916';
    ctx.fillRect(0, 0, w, 28); ctx.fillRect(0, h - 32, w, 32); ctx.fillRect(0, h * 0.48, w, 24);
    ctx.fillRect(0, 0, 28, h); ctx.fillRect(w - 28, 0, 28, h); ctx.fillRect(w * 0.47, 0, 24, h);
    ctx.strokeStyle = '#3a2412'; ctx.lineWidth = 18;
    ctx.beginPath(); ctx.moveTo(20, h * 0.5); ctx.lineTo(w * 0.48, 20); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w - 20, h * 0.5); ctx.lineTo(w * 0.52, 20); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(20, h - 22); ctx.lineTo(w * 0.48, h * 0.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w - 20, h - 22); ctx.lineTo(w * 0.52, h * 0.5); ctx.stroke();

    // Stone lintel & warm candle-lit leaded diamond windows
    const drawWin = (wx: number, wy: number) => {
      ctx.fillStyle = '#6c685e'; ctx.fillRect(wx - 12, wy - 12, 86, 102);
      ctx.fillStyle = '#28180c'; ctx.fillRect(wx - 6, wy - 6, 74, 88);
      const glow = ctx.createRadialGradient(wx + 31, wy + 34, 4, wx + 31, wy + 38, 46);
      glow.addColorStop(0, '#ffe399'); glow.addColorStop(0.6, '#e5a440'); glow.addColorStop(1, '#8c531b');
      ctx.fillStyle = glow; ctx.fillRect(wx, wy, 62, 76);
      ctx.strokeStyle = '#2a1a0e'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(wx + 31, wy); ctx.lineTo(wx + 31, wy + 76); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(wx, wy + 38); ctx.lineTo(wx + 62, wy + 38); ctx.stroke();
      ctx.lineWidth = 1.6;
      for (let d = -40; d < 80; d += 22) {
        ctx.beginPath(); ctx.moveTo(wx, wy + d); ctx.lineTo(wx + 62, wy + d + 44); ctx.stroke();
      }
      // Stone window sill
      ctx.fillStyle = '#8e8a7e'; ctx.fillRect(wx - 16, wy + 80, 94, 12);
    };
    drawWin(84, 96); drawWin(358, 96);
  });
}

function createPlasterNormalTex(): THREE.CanvasTexture {
  return createNormalFromHeight(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#909090';
      ctx.fillRect(0, 0, w, h);
      // Raised oak beams relative to recessed plaster stucco
      ctx.fillStyle = '#e8e8e8';
      ctx.fillRect(0, 0, w, 14); ctx.fillRect(0, h - 16, w, 16); ctx.fillRect(0, h * 0.48, w, 12);
      ctx.fillRect(0, 0, 14, h); ctx.fillRect(w - 14, 0, 14, h); ctx.fillRect(w * 0.47, 0, 12, h);
      ctx.strokeStyle = '#e0e0e0'; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(10, h * 0.5); ctx.lineTo(w * 0.48, 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w - 10, h * 0.5); ctx.lineTo(w * 0.52, 10); ctx.stroke();
      // Deeply recessed window frames
      ctx.fillStyle = '#202020';
      ctx.fillRect(42, 48, 31, 38); ctx.fillRect(179, 48, 31, 38);
    },
    3.6,
    1,
    1
  );
}

// ---------- High-Detail Scalloped Medieval Roof Shingle / Terracotta Tile PBR Textures ----------
function createRoofTileTextures(baseColorHex: number) {
  const bc = new THREE.Color(baseColorHex);
  const br = Math.round(bc.r * 255);
  const bg = Math.round(bc.g * 255);
  const bb = Math.round(bc.b * 255);
  const albedo = makeCanvasTex(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = `rgb(${Math.round(br * 0.45)},${Math.round(bg * 0.45)},${Math.round(bb * 0.45)})`;
      ctx.fillRect(0, 0, w, h);
      const rows = 16;
      const cols = 16;
      const rh = h / rows;
      const cw = w / cols;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * cw + off;
          const y = r * rh;
          const v = 0.8 + ((Math.sin(r * 19.3 + c * 43.1) + 1) * 0.22);
          const moss = (r * 7 + c * 13) % 19 === 0;
          const tr = Math.min(255, Math.round(br * v * (moss ? 0.72 : 1)));
          const tg = Math.min(255, Math.round(bg * v * (moss ? 1.08 : 1)));
          const tb = Math.min(255, Math.round(bb * v * (moss ? 0.65 : 1)));
          ctx.fillStyle = `rgb(${tr},${tg},${tb})`;
          ctx.beginPath();
          ctx.moveTo(x + 1, y + 1);
          ctx.lineTo(x + cw - 1, y + 1);
          ctx.lineTo(x + cw - 1, y + rh - 5);
          ctx.quadraticCurveTo(x + cw * 0.5, y + rh + 2, x + 1, y + rh - 5);
          ctx.closePath();
          ctx.fill();
          // Crisp top sunlit bevel + lower overlap shadow
          ctx.fillStyle = 'rgba(255,248,232,0.16)';
          ctx.fillRect(x + 2, y + 1, cw - 4, 3);
          ctx.strokeStyle = 'rgba(14,10,8,0.45)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
    },
    { repeatX: 3, repeatY: 2 }
  );
  const normal = createNormalFromHeight(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#181818';
      ctx.fillRect(0, 0, w, h);
      const rows = 16;
      const cols = 16;
      const rh = h / rows;
      const cw = w / cols;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * cw + off;
          const y = r * rh;
          const g = ctx.createLinearGradient(x, y, x, y + rh);
          g.addColorStop(0, '#3e3e3e');
          g.addColorStop(0.76, '#ededed');
          g.addColorStop(1, '#1e1e1e');
          ctx.fillStyle = g;
          ctx.fillRect(x + 2, y + 1, cw - 4, rh - 2);
          // Barrel-tile vertical crest highlight
          const gh = ctx.createLinearGradient(x + 2, y, x + cw - 2, y);
          gh.addColorStop(0, 'rgba(60,60,60,0.45)');
          gh.addColorStop(0.5, 'rgba(255,255,255,0.42)');
          gh.addColorStop(1, 'rgba(60,60,60,0.45)');
          ctx.fillStyle = gh;
          ctx.fillRect(x + 2, y + 1, cw - 4, rh - 3);
        }
      }
    },
    4.8,
    3,
    2
  );
  return { albedo, normal };
}

function createTentStripeTex(colorHex: string): THREE.CanvasTexture {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    for (let x = 0; x < w; x += 24) {
      ctx.fillStyle = (x / 24) % 2 === 0 ? colorHex : '#f3e8d0';
      ctx.fillRect(x, 0, 24, h);
      // Soft cloth fold shading
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      ctx.fillRect(x, 0, 4, h);
      ctx.fillStyle = 'rgba(255,250,240,0.08)';
      ctx.fillRect(x + 10, 0, 4, h);
    }
    const hem = ctx.createLinearGradient(0, h * 0.78, 0, h);
    hem.addColorStop(0, 'rgba(32,20,10,0)');
    hem.addColorStop(1, 'rgba(32,20,10,0.36)');
    ctx.fillStyle = hem; ctx.fillRect(0, h * 0.78, w, h * 0.22);
    // Decorative gold braid trim near base
    ctx.fillStyle = '#cfa442'; ctx.fillRect(0, h - 24, w, 6);
  });
}

function createMoatWaterTex(isArid: boolean): THREE.CanvasTexture {
  return makeCanvasTex(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = isArid ? '#5c4e38' : '#184b5e';
      ctx.fillRect(0, 0, w, h);
      if (!isArid) {
        for (let i = 0; i < 360; i++) {
          const s1 = Math.sin(i * 41.3) * 43758.5;
          const s2 = Math.sin(i * 17.9) * 43758.5;
          const x = (s1 - Math.floor(s1)) * w;
          const y = (s2 - Math.floor(s2)) * h;
          ctx.fillStyle = i % 3 === 0 ? 'rgba(165,226,244,0.28)' : i % 2 === 0 ? 'rgba(14,44,58,0.30)' : 'rgba(62,148,176,0.22)';
          ctx.beginPath(); ctx.ellipse(x, y, 22 + (i % 34), 4 + (i % 7), 0, 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = 'rgba(232,249,255,0.28)'; ctx.lineWidth = 2;
        for (let y = 16; y < h; y += 34) {
          ctx.beginPath();
          for (let x = 0; x <= w; x += 16) {
            const yy = y + Math.sin((x / w) * Math.PI * 6 + y * 0.16) * 4.5;
            if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
          }
          ctx.stroke();
        }
      }
    },
    { repeatX: 10, repeatY: 2 }
  );
}

function createWaterNormalTex(): THREE.CanvasTexture {
  return createNormalFromHeight(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 220; i++) {
        const x = ((Math.sin(i * 73.1) * 43758.5) % 1 + 1) % 1 * w;
        const y = ((Math.sin(i * 29.3) * 43758.5) % 1 + 1) % 1 * h;
        const rx = 10 + (i % 18);
        const ry = 3 + (i % 6);
        const g = ctx.createRadialGradient(x, y, 1, x, y, rx);
        g.addColorStop(0, i % 2 === 0 ? 'rgba(230,230,230,0.65)' : 'rgba(40,40,40,0.65)');
        g.addColorStop(1, 'rgba(128,128,128,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
      }
    },
    3.2,
    8,
    2
  );
}

// ---------- Ground Height Function ----------
function createHeightSampler(battle: ActiveBattle) {
  const hills = battle.features.filter((f) => f.kind === 'hill');
  const wallZ = battleToWorldZ(WALL_Y);
  const northZ = Math.min(-104, battleToWorldZ(NORTH_WALL_Y) - 18);
  const leftX = battleToWorldX(FORT_LEFT_X) - 4;
  const rightX = battleToWorldX(FORT_RIGHT_X) + 4;
  const river = battle.river;
  const oasis = battle.oasis;
  const coastSide = battle.coastSide;
  const mapId = battle.battleMapId;

  return (wx: number, wz: number): number => {
    const waveAmp = mapId === 'steppe_plains' ? 0.25 : mapId === 'highland_pass' ? 0.8 : 0.45;
    let h = Math.sin(wx * 0.042) * Math.cos(wz * 0.042) * waveAmp;
    for (const hill of hills) {
      const hx = battleToWorldX(hill.x);
      const hz = battleToWorldZ(hill.y);
      const rx = Math.max(4, hill.rx * WORLD_SCALE);
      const rz = Math.max(4, hill.ry * WORLD_SCALE);
      const d = Math.hypot((wx - hx) / rx, (wz - hz) / rz);
      if (d < 1.25) {
        const t = Math.max(0, 1 - d / 1.25);
        const peak = mapId === 'highland_pass' ? 4.4 : mapId === 'steppe_plains' ? 1.8 : 2.8;
        h += t * t * (3 - 2 * t) * peak;
      }
    }

    if (river) {
      const rz = battleToWorldZ(river.y);
      const rw = river.halfWidth * WORLD_SCALE;
      const distR = Math.abs(wz - rz);
      if (distR < rw + 7.5) {
        const bt = Math.max(0, 1 - distR / (rw + 7.5));
        h *= 1 - bt * 0.85;
        if (distR < rw) {
          const depthT = Math.cos((distR / rw) * Math.PI * 0.5);
          h -= depthT * 1.15;
        }
      }
    }

    if (oasis) {
      const ox = battleToWorldX(oasis.x);
      const oz = battleToWorldZ(oasis.y);
      const or = oasis.radius * WORLD_SCALE;
      const doasis = Math.hypot(wx - ox, wz - oz);
      if (doasis < or + 8) {
        const ot = Math.max(0, 1 - doasis / (or + 8));
        h *= 1 - ot * 0.9;
        if (doasis < or) {
          h -= (1 - doasis / or) * 1.2;
        }
      }
    }

    if (coastSide) {
      const shoreX = coastSide === 'west' ? -44 : 44;
      const intoSea = coastSide === 'west' ? shoreX - wx : wx - shoreX;
      if (intoSea > -10) {
        const t = Math.max(0, Math.min(1, (intoSea + 10) / 18));
        h = h * (1 - t) - t * 1.6;
      }
    }

    if (battle.isSiege) {
      // Flat plateau encompassing the entire 4-sided square fortress & moat apron
      if (wx > leftX - 10 && wx < rightX + 10 && wz > northZ - 12 && wz < wallZ + 18) {
        const dx = Math.max(0, leftX - wx, wx - rightX);
        const dz = Math.max(0, northZ - wz, wz - (wallZ + 10));
        const padDist = Math.hypot(dx, dz);
        if (padDist < 10) {
          const ft = padDist / 10;
          h *= ft * ft * 0.12;
        }
      }
      if (wz > 30) h *= 0.28;
    }

    const zBack = battle.isSiege ? Math.abs(northZ) + 12 : 60;
    const xLim = battle.isSiege ? 82 : coastSide ? 90 : 56;
    const edgeDist = Math.max(Math.abs(wx) - xLim, wz - 62, -wz - zBack);
    if (edgeDist > 0 && !(coastSide && ((coastSide === 'west' && wx < -44) || (coastSide === 'east' && wx > 44)))) {
      const ridge = 0.62 + 0.38 * Math.sin(wx * 0.105 + wz * 0.085);
      const scale = mapId === 'highland_pass' ? 0.38 : 0.28;
      h += Math.min(30, edgeDist * scale * ridge + edgeDist * edgeDist * 0.0042);
    }
    return h;
  };
}

// ---------- Sleek Understated Medieval II Unit Plaque (lets tall Heraldic Banners shine!) ----------
function makeUnitBannerTex() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 24;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, ctx, tex };
}

function drawUnitBanner(
  ctx: CanvasRenderingContext2D,
  tex: THREE.CanvasTexture,
  u: BattleUnit,
  color: string,
  selected: boolean
) {
  ctx.clearRect(0, 0, 128, 24);
  if (!selected && !u.routing && u.men >= u.maxMen * 0.96 && u.morale >= u.maxMorale * 0.9) {
    tex.needsUpdate = true;
    return;
  }
  // Heraldic beveled antique-brass strength & morale bar
  ctx.fillStyle = 'rgba(14, 10, 8, 0.90)';
  ctx.beginPath(); ctx.roundRect(12, 3, 104, 18, 3); ctx.fill();
  ctx.strokeStyle = selected ? '#f9df92' : u.commanderBodyguard ? '#e6b84c' : 'rgba(218,194,142,0.62)';
  ctx.lineWidth = selected ? 2.2 : 1.2;
  ctx.stroke();

  const hp = Math.max(0, Math.min(1, u.men / Math.max(1, u.maxMen)));
  ctx.fillStyle = 'rgba(28, 22, 18, 0.94)';
  ctx.fillRect(17, 6, 94, 7);
  const hpGrad = ctx.createLinearGradient(17, 6, 17, 13);
  hpGrad.addColorStop(0, u.routing ? '#f87171' : color);
  hpGrad.addColorStop(1, u.routing ? '#991b1b' : '#261d14');
  ctx.fillStyle = hpGrad;
  ctx.fillRect(17, 6, Math.round(94 * hp), 7);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(17, 6, Math.round(94 * hp), 2);
  // Crisp quarter-strength tick marks
  ctx.fillStyle = 'rgba(10,8,6,0.45)';
  for (const fx of [40, 64, 88]) ctx.fillRect(fx, 6, 1, 7);

  const mp = Math.max(0, Math.min(1, u.morale / Math.max(1, u.maxMorale)));
  ctx.fillStyle = 'rgba(20, 16, 12, 0.92)';
  ctx.fillRect(19, 15, 90, 3);
  ctx.fillStyle = u.routing ? '#ef4444' : '#f0c864';
  ctx.fillRect(19, 15, Math.round(90 * mp), 3);

  // Subtle gilded corner pips on commander & selected unit banners
  if (u.commanderBodyguard || selected) {
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(12, 3, 4, 2);
    ctx.fillRect(112, 3, 4, 2);
  }
  tex.needsUpdate = true;
}

// ---------- Data Records ----------
interface SoldierSlot {
  ox: number;
  oz: number;
  phase: number;
}

interface RegimentVisual {
  root: THREE.Group;
  isCav: boolean;
  isSiege: boolean;
  // Photorealistic 8-direction UE5 impostor quad (primary Android-fast visual!)
  spriteMesh: THREE.InstancedMesh;
  spriteMat: THREE.MeshStandardMaterial;
  spriteActive: boolean;
  lastSpriteDir: CanonicalDirIndex | -1;
  lastSpriteVer: number;
  spriteAspect: number;
  legacyMeshes: THREE.Object3D[];
  // True 3D Multi-Part Articulated Instanced Sub-Meshes (primary battlefield visual!)
  bodyMesh: THREE.InstancedMesh;
  shouldersOrHeadMesh: THREE.InstancedMesh;
  legsOrNeckMesh: THREE.InstancedMesh; // Left leg (inf) / Front horse legs (cav)
  legRMesh: THREE.InstancedMesh;       // Right leg (inf) / Back horse legs (cav)
  helmMesh: THREE.InstancedMesh;
  weaponMesh: THREE.InstancedMesh;
  weaponShaftMesh: THREE.InstancedMesh | null;
  shieldMesh: THREE.InstancedMesh | null;
  bardingMesh: THREE.InstancedMesh | null;
  riderBodyMesh: THREE.InstancedMesh | null;
  plumeMesh: THREE.InstancedMesh | null;
  tackMesh: THREE.InstancedMesh | null;
  skinMesh: THREE.InstancedMesh | null;
  lancePennantMesh: THREE.InstancedMesh | null;
  footAoMesh: THREE.InstancedMesh;
  // Multi-part Trebuchet group for siege regiments
  trebArmPivot: THREE.Group | null;
  trebRoot: THREE.Group | null;
  slots: SoldierSlot[];
  maxCount: number;
  lastFormation: string;
  lastOnWall: boolean;
  lastWallSecId: number;
  prevShowCount: number;
  ring: THREE.Mesh;
  chevron: THREE.Mesh;
  flagCloth: THREE.Mesh;
  hpSprite: THREE.Sprite;
  hpCanvas: HTMLCanvasElement;
  hpCtx: CanvasRenderingContext2D;
  hpTex: THREE.CanvasTexture;
  orderLine: THREE.Line;
  orderMarker: THREE.Mesh;
  orderArrow: THREE.Mesh;
  lastMen: number;
  lastMorale: number;
  lastSelected: boolean;
  lastRouting: boolean;
  color: string;
}

interface OrderPulse {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

interface WallSectionMeta {
  id: number;
  x1: number;
  x2: number;
  baseY: number;
  walkTopY: number;
  widthWorld: number;
  isGate: boolean;
}

interface AnimatedFlag {
  mesh: THREE.Mesh;
  baseX: Float32Array;
  baseY: Float32Array;
  width: number;
  phase: number;
  amp: number;
}

interface FallenBody { mesh: THREE.Group; age: number; fallAge: number; fallDir: number; baseY: number; dustDropped: boolean; }
interface WallVisual { id: number; intact: THREE.Group; rubble: THREE.Group; maxHp: number; }
interface RamVisual { root: THREE.Group; legacyGroup: THREE.Group; log: THREE.Object3D; wheels: THREE.Object3D[]; spriteQuad: THREE.Mesh | null; }
interface TowerVisual { root: THREE.Group; bridge: THREE.Group; wheels: THREE.Object3D[]; flag: THREE.Mesh; }
interface LadderVisual { root: THREE.Group; ladderPivot: THREE.Group; }
interface ProjectileVisual { group: THREE.Group; trailMesh: THREE.Mesh; kind: Projectile['kind']; factionColor: string; }
interface StuckArrow { mesh: THREE.Group; age: number; }
interface ShockRing { mesh: THREE.Mesh; age: number; maxAge: number; }
interface SlashArc { mesh: THREE.Mesh; age: number; maxAge: number; spin: number; }
interface GroundDecal { mesh: THREE.Mesh; age: number; maxAge: number; }

// ---------- Pre-allocated Math Helpers ----------
const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export class Battle3DRenderer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget;
  private heightAt: (wx: number, wz: number) => number;
  private isSoftware: boolean;
  private isMobile: boolean;
  private terrainMesh: THREE.Mesh | null = null;

  private unitVisuals = new Map<string, RegimentVisual>();
  private orderPulses: OrderPulse[] = [];
  private fallenBodies: FallenBody[] = [];
  private wallVisuals: WallVisual[] = [];
  private wallSectionMeta: WallSectionMeta[] = [];
  private animatedFlags: AnimatedFlag[] = [];
  private moatTex: THREE.CanvasTexture | null = null;
  private moatNormTex: THREE.CanvasTexture | null = null;
  private waterTex: THREE.CanvasTexture | null = null;
  private waterNormTex: THREE.CanvasTexture | null = null;
  private brazierLights: THREE.PointLight[] = [];
  private fireCones: THREE.Mesh[] = [];
  private windmillRotors: THREE.Object3D[] = [];
  private ramVisuals = new Map<string, RamVisual>();
  private towerVisuals = new Map<string, TowerVisual>();
  private ladderVisuals = new Map<string, LadderVisual>();
  private captureRing: THREE.Mesh | null = null;
  private captureFlag: THREE.Mesh | null = null;
  private projVisuals = new Map<string, ProjectileVisual>();
  private stakeMap = new Map<string, THREE.Group>();
  private deployZoneLine: THREE.LineLoop | null = null;
  private deployZoneKey = '';
  private stuckArrows: StuckArrow[] = [];
  private shockRings: ShockRing[] = [];
  private slashArcs: SlashArc[] = [];
  private slashArcGeo: THREE.RingGeometry;
  private groundDecals: GroundDecal[] = [];
  private decalGeo: THREE.PlaneGeometry;
  private bloodMat: THREE.MeshBasicMaterial;
  private scorchMat: THREE.MeshBasicMaterial;
  private fallenBodyGeo: THREE.BufferGeometry;
  private fallenHelmGeo: THREE.SphereGeometry;
  private fallenShieldGeo: THREE.BoxGeometry;
  private fallenBloodGeo: THREE.PlaneGeometry;
  private fallenMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private prevParticleCount = 0;

  private particlePoints: THREE.Points;
  private particlePositions: Float32Array;
  private particleColors: Float32Array;
  private maxParticles = 1100;

  private ambientPoints: THREE.Points;
  private ambientPositions: Float32Array;
  private ambientBaseX: Float32Array;
  private ambientBaseY: Float32Array;
  private ambientBaseZ: Float32Array;
  private ambientCount = 160;

  private dustPositions: Float32Array;
  private dustVel: Float32Array;
  private dustAge: Float32Array;
  private dustMaxAge: Float32Array;
  private dustCount = 420;
  private dustCursor = 0;
  private dustPoints: THREE.Points;

  private sparkCount = 320;
  private sparkPositions: Float32Array;
  private sparkColors: Float32Array;
  private sparkVel: Float32Array;
  private sparkAge: Float32Array;
  private sparkMaxAge: Float32Array;
  private sparkCursor = 0;
  private sparkPoints: THREE.Points;

  private rainLines: THREE.LineSegments | null = null;
  private rainPositions: Float32Array | null = null;
  private rainCount = 420;
  private activeWeather: ActiveBattle['weather'] = 'clear';
  private gradePass: ShaderPass | null = null;
  private lastRenderSec = 0;
  private frameCounter = 0;

  private skyUniforms: {
    uTime: { value: number };
    uLightning: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uZenith: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uGround: { value: THREE.Color };
    uCloudLight: { value: THREE.Color };
    uCloudDark: { value: THREE.Color };
    uCloudCover: { value: number };
    uSunColor: { value: THREE.Color };
  } | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private sunBaseIntensity = 3.85;
  private nextLightningAt = 6.5;
  private lightningFlash = 0;
  private grassUniforms = { uTime: { value: 0 } };
  private godRays: Array<{ mesh: THREE.Mesh; baseOp: number; phase: number }> = [];
  private mistBanks: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; speed: number; range: number; baseOp: number; phase: number }> = [];
  private battleFlashLight: THREE.PointLight | null = null;
  private battleFlashIntensity = 0;
  private ravens: Array<{ group: THREE.Group; lw: THREE.Mesh; rw: THREE.Mesh; cx: number; cz: number; radius: number; speed: number; angle: number; height: number; flapPhase: number }> = [];

  private _dummy = new THREE.Object3D();
  private _col = new THREE.Color();

  // Shared PBR Materials
  private stoneMat: THREE.MeshStandardMaterial;
  private darkStoneMat: THREE.MeshStandardMaterial;
  private rubbleStoneMat: THREE.MeshStandardMaterial;
  private burntWoodMat: THREE.MeshStandardMaterial;
  private woodMat: THREE.MeshStandardMaterial;
  private darkWoodMat: THREE.MeshStandardMaterial;
  private rawhideMat: THREE.MeshStandardMaterial;
  private steelMat: THREE.MeshStandardMaterial;
  private brightSteelMat: THREE.MeshStandardMaterial;
  private flutedSteelMat: THREE.MeshStandardMaterial;
  private gothicPlateMat: THREE.MeshStandardMaterial;
  private renaissancePlateMat: THREE.MeshStandardMaterial;
  private darkSteelMat: THREE.MeshStandardMaterial;
  private lamellarMat: THREE.MeshStandardMaterial;
  private ironMat: THREE.MeshStandardMaterial;
  private goldMat: THREE.MeshStandardMaterial;
  private brassMat: THREE.MeshStandardMaterial;
  private plumeMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private leatherMat: THREE.MeshStandardMaterial;
  private saddleLeatherMat: THREE.MeshStandardMaterial;
  private horseCoatMat: THREE.MeshStandardMaterial;
  private shieldTexCache = new Map<FactionId, THREE.CanvasTexture>();
  private shieldMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();
  private clothMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();
  private tunicMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();
  private trimBandMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();

  // Sculpted Anatomical 3D Soldier & Warhorse Geometries (ZERO box/lollipop placeholders!)
  private infTorsoGeo: THREE.BufferGeometry;
  private infShoulderGeo: THREE.BufferGeometry;
  private infLegLGeo: THREE.BufferGeometry;
  private infLegRGeo: THREE.BufferGeometry;
  private infHelmKettleGeo: THREE.BufferGeometry;
  private infHelmGreatGeo: THREE.BufferGeometry;
  private infPlumeGeo: THREE.BufferGeometry;
  private infFaceGeo: THREE.BufferGeometry;
  private infShieldGeo: THREE.BufferGeometry;
  private infPikeShaftGeo: THREE.BufferGeometry;
  private infPikeHeadGeo: THREE.BufferGeometry;
  private infSwordGeo: THREE.BufferGeometry;
  private infSwordGripGeo: THREE.BufferGeometry;
  private infBowGeo: THREE.BufferGeometry;
  private infMusketGeo: THREE.BufferGeometry;
  private cavPistolGeo: THREE.BufferGeometry;

  private cavHorseBodyGeo: THREE.BufferGeometry;
  private cavTackGeo: THREE.BufferGeometry;
  private cavLegsFrontGeo: THREE.BufferGeometry;
  private cavLegsBackGeo: THREE.BufferGeometry;
  private cavBardingGeo: THREE.BufferGeometry;
  private cavRiderTorsoGeo: THREE.BufferGeometry;
  private cavRiderHelmGeo: THREE.BufferGeometry;
  private cavFaceGeo: THREE.BufferGeometry;
  private cavBrassGeo: THREE.BufferGeometry;
  private cavPlumeGeo: THREE.BufferGeometry;
  private cavShieldGeo: THREE.BufferGeometry;
  private cavLanceShaftGeo: THREE.BufferGeometry;
  private cavLanceHeadGeo: THREE.BufferGeometry;
  private cavLancePennantGeo: THREE.BufferGeometry;

  private footAoGeo: THREE.CircleGeometry;
  private footAoMat: THREE.MeshBasicMaterial;
  private arrowShaftGeo: THREE.CylinderGeometry;
  private arrowTipGeo: THREE.ConeGeometry;
  private arrowFletch1Geo: THREE.BoxGeometry;
  private arrowFletch2Geo: THREE.BoxGeometry;
  private arrowTrailGeo: THREE.ConeGeometry;
  private stuckShaftGeo: THREE.CylinderGeometry;
  private stuckFletchGeo: THREE.BoxGeometry;
  private boulderGeo: THREE.DodecahedronGeometry;
  private boulderTrailGeo: THREE.ConeGeometry;
  private cannonballGeo: THREE.SphereGeometry;
  private shellGeo: THREE.SphereGeometry;
  private grapeshotGeo: THREE.SphereGeometry;
  private bulletGeo: THREE.CylinderGeometry;
  private arrowShaftMat: THREE.MeshBasicMaterial;
  private arrowShaftFireMat: THREE.MeshBasicMaterial;
  private arrowTipMat: THREE.MeshBasicMaterial;
  private arrowTipFireMat: THREE.MeshBasicMaterial;
  private arrowTrailMat: THREE.MeshBasicMaterial;
  private arrowTrailFireMat: THREE.MeshBasicMaterial;
  private boulderMat: THREE.MeshStandardMaterial;
  private boulderFireMat: THREE.MeshStandardMaterial;
  private boulderTrailMat: THREE.MeshBasicMaterial;
  private boulderTrailFireMat: THREE.MeshBasicMaterial;
  private boulderHaloMat: THREE.MeshBasicMaterial;
  private cannonEmberMat: THREE.MeshBasicMaterial;
  private shellHaloMat: THREE.MeshBasicMaterial;
  private cannonballMat: THREE.MeshStandardMaterial;
  private shellMat: THREE.MeshStandardMaterial;
  private bulletMat: THREE.MeshBasicMaterial;
  private grapeshotMat: THREE.MeshStandardMaterial;
  private gunSmokeTrailMat: THREE.MeshBasicMaterial;
  private fletchMatCache = new Map<string, THREE.MeshBasicMaterial>();
  private maxAniso = 1;
  private spriteQuadGeo: THREE.PlaneGeometry;
  private spriteTexCache = new Map<HTMLCanvasElement, THREE.CanvasTexture>();
  private oakPoints: Array<{ x: number; z: number; y: number; s: number; rot: number; tint: number }> = [];
  private legacyOakMeshes: THREE.Object3D[] = [];
  private oakBillboardMesh: THREE.InstancedMesh | null = null;
  private oakBillboardMat: THREE.MeshStandardMaterial | null = null;
  private oakSpriteAspect = 1.15;
  private lastOakAzimuth = -999;
  private lastOakPolar = -999;
  private lastOakSpriteVer = -1;
  private battleRamSpriteMat: THREE.MeshStandardMaterial | null = null;
  private battleRamSpriteAspect = 1.1;
  private lastCamPolar = 0.72;
  private disposables: Array<{ dispose: () => void }> = [];
  private disposed = false;

  constructor(container: HTMLElement, state: GameState, battle: ActiveBattle) {
    this.container = container;
    this.heightAt = createHeightSampler(battle);

    // ----- Initialize Sculpted Anatomical Multi-Part Medieval Units -----
    const infGeos = buildInfantryGeos();
    this.infLegLGeo = infGeos.infLegL;
    this.infLegRGeo = infGeos.infLegR;
    this.infTorsoGeo = infGeos.infTorso;
    this.infShoulderGeo = infGeos.infArmor;
    this.infHelmKettleGeo = infGeos.infHelmKettle;
    this.infHelmGreatGeo = infGeos.infHelmGreat;
    this.infPlumeGeo = infGeos.infPlume;
    this.infFaceGeo = infGeos.infFace;
    this.infShieldGeo = infGeos.infShield;
    this.infPikeShaftGeo = infGeos.infPikeShaft;
    this.infPikeHeadGeo = infGeos.infPikeHead;
    this.infSwordGeo = infGeos.infSword;
    this.infSwordGripGeo = infGeos.infSwordGrip;
    this.infBowGeo = infGeos.infBow;
    this.infMusketGeo = infGeos.infMusket;
    this.cavPistolGeo = infGeos.cavPistol;

    const cavGeos = buildCavalryGeos();
    this.cavHorseBodyGeo = cavGeos.horseBody;
    this.cavTackGeo = cavGeos.cavTack;
    this.cavLegsFrontGeo = cavGeos.cavLegsFront;
    this.cavLegsBackGeo = cavGeos.cavLegsBack;
    this.cavBardingGeo = cavGeos.cavBarding;
    this.cavRiderTorsoGeo = cavGeos.cavRiderTorso;
    this.cavRiderHelmGeo = cavGeos.cavRiderHelm;
    this.cavFaceGeo = cavGeos.cavFace;
    this.cavBrassGeo = cavGeos.cavBrass;
    this.cavPlumeGeo = cavGeos.cavPlume;
    this.cavShieldGeo = cavGeos.cavShield;
    this.cavLanceShaftGeo = cavGeos.cavLanceShaft;
    this.cavLanceHeadGeo = cavGeos.cavLanceHead;
    this.cavLancePennantGeo = cavGeos.cavLancePennant;

    this.footAoGeo = new THREE.CircleGeometry(0.62, 12);
    this.footAoGeo.rotateX(-Math.PI / 2);
    this.footAoMat = new THREE.MeshBasicMaterial({
      color: 0x0a0d08,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    // Bottom-anchored camera-facing impostor quad (kept for compatibility; true 3D units are active)
    this.spriteQuadGeo = new THREE.PlaneGeometry(1, 1);
    this.spriteQuadGeo.translate(0, 0.5, 0);
    preloadAllUnitSprites();

    // Sleek Realistic Medieval Projectiles (NO giant glowing fat cartoon sticks!)
    this.arrowShaftGeo = new THREE.CylinderGeometry(0.032, 0.026, 1.85, 5);
    this.arrowTipGeo = new THREE.ConeGeometry(0.072, 0.30, 4);
    this.arrowFletch1Geo = new THREE.BoxGeometry(0.24, 0.34, 0.018);
    this.arrowFletch2Geo = new THREE.BoxGeometry(0.018, 0.34, 0.24);
    this.arrowTrailGeo = new THREE.ConeGeometry(0.055, 2.6, 5);
    this.stuckShaftGeo = new THREE.CylinderGeometry(0.026, 0.022, 1.35, 5);
    this.stuckFletchGeo = new THREE.BoxGeometry(0.18, 0.24, 0.018);
    this.boulderGeo = new THREE.DodecahedronGeometry(0.92, 1);
    this.boulderTrailGeo = new THREE.ConeGeometry(0.38, 3.2, 7);

    this.arrowShaftMat = new THREE.MeshBasicMaterial({ color: 0x3b2a1a });
    this.arrowShaftFireMat = new THREE.MeshBasicMaterial({ color: 0x5c3416 });
    this.arrowTipMat = new THREE.MeshBasicMaterial({ color: 0xd8e0e8 });
    this.arrowTipFireMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    this.arrowTrailMat = new THREE.MeshBasicMaterial({
      color: 0xf4eee0,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.arrowTrailFireMat = new THREE.MeshBasicMaterial({
      color: 0xff7b24,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.slashArcGeo = new THREE.RingGeometry(0.95, 1.58, 12, 1, -Math.PI * 0.42, Math.PI * 0.84);
    this.disposables.push(this.slashArcGeo);
    this.boulderMat = new THREE.MeshStandardMaterial({
      color: 0x464038, roughness: 0.94, emissive: 0x261206, emissiveIntensity: 0.35,
    });
    this.boulderFireMat = new THREE.MeshStandardMaterial({
      color: 0x3a2e24, roughness: 0.88, emissive: 0xff5a00, emissiveIntensity: 1.95,
    });
    this.boulderTrailMat = new THREE.MeshBasicMaterial({
      color: 0xc8c0b4, transparent: true, opacity: 0.22, depthWrite: false,
    });
    this.boulderTrailFireMat = new THREE.MeshBasicMaterial({
      color: 0xff7820, transparent: true, opacity: 0.44, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.boulderHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff922b, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.cannonEmberMat = new THREE.MeshBasicMaterial({
      color: 0xffa94d, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.shellHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff7b1a, transparent: true, opacity: 0.48, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.cannonballGeo = new THREE.SphereGeometry(0.42, 10, 8);
    this.shellGeo = new THREE.SphereGeometry(0.56, 12, 10);
    this.grapeshotGeo = new THREE.SphereGeometry(0.14, 6, 5);
    this.bulletGeo = new THREE.CylinderGeometry(0.036, 0.022, 1.35, 5);
    this.cannonballMat = new THREE.MeshStandardMaterial({
      color: 0x1f2226, roughness: 0.45, metalness: 0.9, emissive: 0x6b2806, emissiveIntensity: 0.65,
    });
    this.shellMat = new THREE.MeshStandardMaterial({
      color: 0x26201c, roughness: 0.55, metalness: 0.72, emissive: 0xff6b12, emissiveIntensity: 1.8,
    });
    this.bulletMat = new THREE.MeshBasicMaterial({
      color: 0xffdf8a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.grapeshotMat = new THREE.MeshStandardMaterial({
      color: 0x2a2d32, roughness: 0.5, metalness: 0.85, emissive: 0x522106, emissiveIntensity: 0.35,
    });
    this.gunSmokeTrailMat = new THREE.MeshBasicMaterial({
      color: 0xe2e0da, transparent: true, opacity: 0.34, depthWrite: false,
    });

    this.disposables.push(
      this.infLegLGeo, this.infLegRGeo, this.infTorsoGeo, this.infShoulderGeo, this.infHelmKettleGeo, this.infHelmGreatGeo,
      this.infShieldGeo, this.infPikeShaftGeo, this.infPikeHeadGeo, this.infSwordGeo, this.infSwordGripGeo, this.infBowGeo,
      this.infMusketGeo, this.cavPistolGeo,
      this.cavHorseBodyGeo, this.cavLegsFrontGeo, this.cavLegsBackGeo, this.cavBardingGeo,
      this.cavRiderTorsoGeo, this.cavRiderHelmGeo, this.cavLanceShaftGeo, this.cavLanceHeadGeo,
      this.footAoGeo, this.footAoMat, this.spriteQuadGeo,
      this.arrowShaftGeo, this.arrowTipGeo, this.arrowFletch1Geo, this.arrowFletch2Geo,
      this.arrowTrailGeo, this.stuckShaftGeo, this.stuckFletchGeo, this.boulderGeo, this.boulderTrailGeo,
      this.cannonballGeo, this.shellGeo, this.grapeshotGeo, this.bulletGeo,
      this.arrowShaftMat, this.arrowShaftFireMat, this.arrowTipMat, this.arrowTipFireMat,
      this.arrowTrailMat, this.arrowTrailFireMat, this.boulderMat, this.boulderFireMat,
      this.boulderTrailMat, this.boulderTrailFireMat, this.boulderHaloMat, this.cannonEmberMat, this.shellHaloMat,
      this.cannonballMat, this.shellMat, this.bulletMat, this.grapeshotMat, this.gunSmokeTrailMat
    );

    this.isMobile =
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        Math.min(window.innerWidth, window.innerHeight) < 820);

    if (this.isMobile) {
      this.ambientCount = 64;
      this.dustCount = 160;
      this.sparkCount = 120;
      this.rainCount = 180;
    }

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobile,
      powerPreference: this.isMobile ? 'default' : 'high-performance',
    });
    const gl = this.renderer.getContext();
    this.isSoftware = detectSoftwareGl(gl);
    const maxDpr = this.isSoftware ? 1 : this.isMobile ? 1.15 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.shadowMap.enabled = !this.isSoftware;
    this.renderer.shadowMap.type = this.isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.renderer.setSize(w, h, false);

    // Dramatic Map-Specific Total War Atmospheric Sky, Layered Cumulus Clouds & Golden Sun Corona
    this.scene = new THREE.Scene();
    const isArid = battle.biome === 'arid';
    const isMist = battle.weather === 'mist';
    const isRain = battle.weather === 'rain';
    const mapId = battle.battleMapId;
    const isSiegeMood = battle.isSiege;
    const isHighland = mapId === 'highland_pass';
    const isCoastal = mapId === 'coastal_cliff';
    const isForest = mapId === 'forest_ambush';

    const fogHex = isRain ? 0x8d9aa8 : isArid ? 0xe0c496 : isHighland ? 0xbec7ce : isCoastal ? 0xc2d4e2 : isForest ? 0xb9c8b4 : isMist ? 0xb4bfc4 : isSiegeMood ? 0xd9c6a8 : 0xd0cab8;
    this.scene.background = new THREE.Color(fogHex);
    this.scene.fog = new THREE.FogExp2(fogHex, isRain ? 0.0022 : isMist ? 0.0021 : isHighland ? 0.0017 : 0.00138);

    const sunDir = new THREE.Vector3(118, 60, 54).normalize();
    const zenithHex = isRain ? 0x263240 : isArid ? 0x1d4d88 : isHighland ? 0x29445e : isCoastal ? 0x184f8e : isSiegeMood ? 0x214472 : 0x214c84;
    const horizonHex = isRain ? 0x7d8a96 : isArid ? 0xf2cb8e : isHighland ? 0xc2cbd1 : isCoastal ? 0xd0e4f2 : isSiegeMood ? 0xf0c990 : 0xe8d7b6;
    const groundHex = isRain ? 0x3b4244 : isArid ? 0x9c7442 : isHighland ? 0x434a42 : isCoastal ? 0x345a6e : 0x4d4f3b;
    const cloudLightHex = isRain ? 0x9da8b2 : isArid || isSiegeMood ? 0xfff0cf : 0xfbf7ee;
    const cloudDarkHex = isRain ? 0x3b444e : isArid ? 0xb58a62 : isSiegeMood ? 0x5c687a : 0x627488;
    const sunColorHex = isRain ? 0xc8d4e0 : isArid || isSiegeMood ? 0xffe09c : isHighland ? 0xf4f0e4 : 0xffe6b0;

    this.skyUniforms = {
      uTime: { value: 0 },
      uLightning: { value: 0 },
      uSunDir: { value: sunDir },
      uZenith: { value: new THREE.Color(zenithHex) },
      uHorizon: { value: new THREE.Color(horizonHex) },
      uGround: { value: new THREE.Color(groundHex) },
      uCloudLight: { value: new THREE.Color(cloudLightHex) },
      uCloudDark: { value: new THREE.Color(cloudDarkHex) },
      uCloudCover: { value: isRain ? 0.72 : isMist ? 0.60 : isHighland ? 0.56 : 0.44 },
      uSunColor: { value: new THREE.Color(sunColorHex) },
    };

    const skyGeo = new THREE.SphereGeometry(470, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLightning;
        uniform vec3 uSunDir;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uCloudLight;
        uniform vec3 uCloudDark;
        uniform float uCloudCover;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 5; i++) {
            v += a * noise2(p);
            p = m * p * 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;

          // Atmospheric Rayleigh zenith-to-horizon scatter + richer golden horizon belt
          float skyT = pow(clamp(h, 0.0, 1.0), 0.44);
          vec3 skyCol = mix(uHorizon, uZenith, skyT);
          float horizonBand = exp(-abs(h) * 7.2) * 0.36;
          float horizonWarm = exp(-abs(h - 0.03) * 14.0) * 0.18;
          skyCol += uSunColor * (horizonBand + horizonWarm);
          if (h < 0.0) {
            skyCol = mix(uHorizon, uGround, clamp(-h * 3.8, 0.0, 1.0));
          }

          // Solar disk + crisp double-halo corona + Mie forward-scattering golden glow + crepuscular sheen
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0001);
          float mie = pow(sunDot, 4.5) * 0.48 + pow(sunDot, 22.0) * 0.54 + pow(sunDot, 88.0) * 0.85;
          float halo = exp(-pow((1.0 - sunDot) * 24.0, 2.0)) * 0.42;
          float disk = smoothstep(0.9982, 0.9996, sunDot) * 3.1;
          vec2 sunDelta = dir.xz - uSunDir.xz;
          float sunAz = (dot(sunDelta, sunDelta) > 1e-6) ? atan(sunDelta.x, sunDelta.y) : 0.0;
          float godRayFan = (0.5 + 0.5 * sin(sunAz * 11.0 + uTime * 0.05)) * (0.5 + 0.5 * cos(sunAz * 5.0 - uTime * 0.03));
          float rayGlow = pow(sunDot, 7.0) * godRayFan * 0.24 * smoothstep(-0.02, 0.28, h);
          skyCol += uSunColor * (mie + halo + disk + rayGlow) * smoothstep(-0.08, 0.14, h);

          // Animated multi-layer sculpted cumulus + high-altitude wispy cirrus clouds above horizon
          if (h > 0.006) {
            vec2 uv1 = dir.xz / (h + 0.16) * 1.12 + vec2(uTime * 0.0085, uTime * 0.0032);
            vec2 uv2 = dir.xz / (h + 0.26) * 2.55 + vec2(-uTime * 0.0045, uTime * 0.0055);
            vec2 uv3 = dir.xz / (h + 0.11) * 3.55 + vec2(uTime * 0.0030, -uTime * 0.0022);
            float c1 = fbm(uv1);
            float c2 = fbm(uv2);
            float cSun = fbm(uv1 + normalize(uSunDir.xz + vec2(0.001)) * 0.14);
            float density = smoothstep(1.0 - uCloudCover - 0.18, 1.0 - uCloudCover + 0.26, c1 * 0.70 + c2 * 0.36);
            // Sculpted sunlit cloud crests vs cool slate undersides + dramatic silver lining toward sun
            float selfShadow = clamp((c1 - cSun) * 2.4 + 0.52, 0.0, 1.0);
            float silverLining = pow(sunDot, 4.0) * (1.0 - density * 0.52) * 0.78;
            float rimLight = clamp(selfShadow * 0.72 + pow(sunDot, 3.0) * 0.42, 0.0, 1.0);
            vec3 cloudCol = mix(uCloudDark * 0.86, uCloudLight * 1.06, rimLight);
            cloudCol += uSunColor * silverLining;
            float horizonFade = smoothstep(0.012, 0.19, h);
            skyCol = mix(skyCol, cloudCol, density * horizonFade * 0.94);

            // Delicate sunlit upper cirrus wisps
            float cirrus = smoothstep(0.54, 0.85, fbm(uv3 * vec2(1.0, 2.4)));
            skyCol = mix(skyCol, mix(uCloudLight, uSunColor, 0.42), cirrus * horizonFade * (1.0 - density * 0.68) * 0.30);
          }

          // Storm lightning flash illumination
          skyCol += vec3(0.75, 0.84, 1.0) * uLightning * 0.55;

          gl_FragColor = vec4(skyCol, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));
    this.disposables.push(skyGeo, skyMat);

    // Dual-layer distant atmospheric mountain silhouette rings for deep aerial-perspective horizon framing
    const buildRidgeRing = (
      segs: number,
      baseRadius: number,
      radiusWobble: number,
      baseH: number,
      amp1: number,
      amp2: number,
      freq1: number,
      phase: number,
      baseCol: THREE.Color,
      crestCol: THREE.Color,
      opacity: number
    ) => {
      const rGeo = new THREE.BufferGeometry();
      const rPos: number[] = [];
      const rCol: number[] = [];
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const h0 = baseH + Math.max(0, Math.sin(a0 * freq1 + phase) * amp1 + Math.sin(a0 * (freq1 * 2.6) - phase * 0.7) * amp2 + Math.cos(a0 * 25.0 + phase) * (amp2 * 0.55));
        const h1 = baseH + Math.max(0, Math.sin(a1 * freq1 + phase) * amp1 + Math.sin(a1 * (freq1 * 2.6) - phase * 0.7) * amp2 + Math.cos(a1 * 25.0 + phase) * (amp2 * 0.55));
        const rad0 = baseRadius + Math.sin(a0 * 7.0 + phase) * radiusWobble;
        const rad1 = baseRadius + Math.sin(a1 * 7.0 + phase) * radiusWobble;
        const x0 = Math.cos(a0) * rad0; const z0 = Math.sin(a0) * rad0;
        const x1 = Math.cos(a1) * rad1; const z1 = Math.sin(a1) * rad1;
        const yBase = -14;
        rPos.push(
          x0, yBase, z0, x1, yBase, z1, x0, h0, z0,
          x1, yBase, z1, x1, h1, z1, x0, h0, z0
        );
        const sunFacing0 = Math.max(0, Math.cos(a0 - Math.atan2(sunDir.z, sunDir.x)) * 0.5 + 0.5);
        const sunFacing1 = Math.max(0, Math.cos(a1 - Math.atan2(sunDir.z, sunDir.x)) * 0.5 + 0.5);
        const c0 = baseCol.clone().lerp(crestCol, Math.min(1, h0 / (baseH + amp1 + amp2 * 0.9))).multiplyScalar(0.86 + sunFacing0 * 0.26);
        const c1 = baseCol.clone().lerp(crestCol, Math.min(1, h1 / (baseH + amp1 + amp2 * 0.9))).multiplyScalar(0.86 + sunFacing1 * 0.26);
        rCol.push(
          baseCol.r, baseCol.g, baseCol.b, baseCol.r, baseCol.g, baseCol.b, c0.r, c0.g, c0.b,
          baseCol.r, baseCol.g, baseCol.b, c1.r, c1.g, c1.b, c0.r, c0.g, c0.b
        );
      }
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rGeo.setAttribute('color', new THREE.Float32BufferAttribute(rCol, 3));
      rGeo.computeVertexNormals();
      const rMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        fog: true,
        depthWrite: false,
        transparent: true,
        opacity,
      });
      this.scene.add(new THREE.Mesh(rGeo, rMat));
      this.disposables.push(rGeo, rMat);
    };
    const farBaseCol = new THREE.Color(horizonHex).lerp(new THREE.Color(isArid ? 0x947556 : isRain ? 0x4b5868 : 0x62778d), 0.52);
    const farCrestCol = new THREE.Color(isArid ? 0xcfa97e : isHighland ? 0xe6edf4 : isRain ? 0x7e8c9c : 0xc0cedc);
    buildRidgeRing(112, 305, 24, 24, 26, 13, 5.0, 0.6, farBaseCol, farCrestCol, isArid ? 0.66 : 0.74);
    const farMistBaseCol = new THREE.Color(horizonHex).lerp(new THREE.Color(isArid ? 0xb59574 : isRain ? 0x5c6978 : 0x7e94ac), 0.42);
    const farMistCrestCol = new THREE.Color(isArid ? 0xe0c49a : isHighland ? 0xf2f6fa : isRain ? 0x9aa8b6 : 0xdbe6f0);
    buildRidgeRing(128, 368, 32, 36, 36, 18, 4.0, 2.7, farMistBaseCol, farMistCrestCol, isArid ? 0.52 : 0.56);
    const nearBaseCol = new THREE.Color(horizonHex).lerp(new THREE.Color(isArid ? 0x7a5c3c : isRain ? 0x38434c : isForest ? 0x3a4d3a : 0x4d5d52), 0.68);
    const nearCrestCol = new THREE.Color(isArid ? 0xb48c60 : isHighland ? 0xaab4be : isRain ? 0x5c6976 : 0x7e8f7c);
    buildRidgeRing(96, 226, 16, 11, 14, 7.5, 6.0, 1.9, nearBaseCol, nearCrestCol, isArid ? 0.78 : 0.82);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.5, 760);

    // Grounded Metallic Reflections so Steel Plate & Chainmail glint crisply
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTarget = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 1.48;

    // Cinematic 3-Point Golden-Hour Lighting (Strong Warm Sun Key + Cool Sky Rim + Warm Ground Bounce)
    const hemi = new THREE.HemisphereLight(
      isArid ? 0xf6e2be : isCoastal ? 0xaad4f6 : 0xa6cdf4,
      isArid ? 0x705232 : 0x4b4432,
      isRain ? 0.98 : 1.24
    );
    this.scene.add(hemi);

    this.sunBaseIntensity = isRain ? 1.95 : isArid ? 4.45 : isHighland ? 3.65 : 4.25;
    const sun = new THREE.DirectionalLight(isArid ? 0xffdfa0 : isHighland ? 0xeef4fa : isRain ? 0xc2d0de : 0xffd990, this.sunBaseIntensity);
    sun.position.set(118, 60, 54);
    if (!this.isSoftware) {
      sun.castShadow = true;
      const shSize = this.isMobile ? 1024 : 2048;
      sun.shadow.mapSize.set(shSize, shSize);
      sun.shadow.camera.left = -92;
      sun.shadow.camera.right = 92;
      sun.shadow.camera.top = 92;
      sun.shadow.camera.bottom = -92;
      sun.shadow.camera.near = 25;
      sun.shadow.camera.far = 320;
      sun.shadow.bias = -0.00012;
      sun.shadow.normalBias = 0.016;
    }
    this.sunLight = sun;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x88c2fa, isRain ? 1.15 : 1.42);
    rim.position.set(-88, 38, -74);
    this.scene.add(rim);

    const bounce = new THREE.DirectionalLight(0xf2c68e, 0.62);
    bounce.position.set(-28, 12, 96);
    this.scene.add(bounce);

    // Dynamic gunpowder muzzle-flash & blast light illuminating armor & black-powder smoke (no shadow map overhead!)
    this.battleFlashLight = new THREE.PointLight(0xffb454, 0, 64, 1.45);
    this.battleFlashLight.position.set(0, 6, 0);
    this.scene.add(this.battleFlashLight);

    // Cinematic Golden Bloom + ACES Filmic Output + 4-Tap Unsharp Crispness, Split-Toning & Vignette (desktop GPU only!)
    if (!this.isSoftware && !this.isMobile) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.27, 0.45, 0.89);
      this.composer.addPass(bloom);
      // Run OutputPass BEFORE sRGB grading so linear HDR sun/steel/ember highlights tone-map cleanly!
      this.composer.addPass(new OutputPass());
      const gradePass = new ShaderPass({
        uniforms: {
          tDiffuse: { value: null },
          uTexel: { value: new THREE.Vector2(1 / Math.max(1, w), 1 / Math.max(1, h)) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform vec2 uTexel;
          varying vec2 vUv;
          void main() {
            // Subtle optical edge chromatic dispersion on far frame edges for cinematic depth
            vec2 edgeVec = vUv - 0.5;
            float edgeDist = dot(edgeVec, edgeVec);
            vec2 caOff = edgeVec * edgeDist * 0.0022;
            float rCh = texture2D(tDiffuse, vUv + caOff).r;
            vec4 c = texture2D(tDiffuse, vUv);
            float bCh = texture2D(tDiffuse, vUv - caOff).b;
            vec3 baseRgb = vec3(rCh, c.g, bCh);
            // Subtle 4-tap unsharp mask so armor edges, banners & spears stay razor sharp
            vec3 blur = (
              texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb +
              texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb +
              texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb +
              texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb
            ) * 0.25;
            vec3 col = max(vec3(0.0), baseRgb + (baseRgb - blur) * 0.28);
            // Warm-gold sunlit highlights & cool-slate shadow split-toning + gentle vibrance & filmic contrast
            float luma = dot(col, vec3(0.299, 0.587, 0.114));
            col = mix(col * vec3(0.925, 0.97, 1.068), col * vec3(1.08, 1.022, 0.922), smoothstep(0.16, 0.84, luma));
            float satMask = 1.0 - smoothstep(0.40, 1.0, max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b)));
            col = mix(vec3(luma), col, 1.0 + 0.16 * satMask);
            col = clamp((col - 0.5) * 1.13 + 0.5, 0.0, 1.0);
            // Subtle spatial anti-banding film dither so golden-hour sky & fog gradients stay silky smooth
            float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.008;
            col = clamp(col + dither, 0.0, 1.0);
            // Soft cinematic edge vignette drawing eyes toward the clashing armies
            float vig = smoothstep(0.92, 0.26, edgeDist * 1.58);
            col *= mix(0.73, 1.0, vig);
            gl_FragColor = vec4(col, c.a);
          }
        `,
      });
      this.gradePass = gradePass;
      this.composer.addPass(gradePass);
    }

    // Shared High-Detail PBR Materials with True Tangent-Space Normal Maps, Lamellar Scale & Dappled Horse Coats!
    const rawAniso = this.renderer.capabilities.getMaxAnisotropy();
    const maxAniso = this.isMobile ? Math.min(2, rawAniso) : Math.min(8, rawAniso);
    const stone = createStoneTextures();
    const wood = createWoodTextures();
    const mail = createChainmailTextures();
    const lamellar = createLamellarScaleTextures();
    const fluted = createFlutedSteelTextures();
    const horseCoatTex = createHorseCoatTextures();
    const horseCoatNorm = createHorseCoatNormalTexture();
    stone.albedo.anisotropy = maxAniso;
    stone.normal.anisotropy = maxAniso;
    wood.albedo.anisotropy = maxAniso;
    wood.normal.anisotropy = maxAniso;
    mail.albedo.anisotropy = maxAniso;
    mail.normal.anisotropy = maxAniso;
    lamellar.albedo.anisotropy = maxAniso;
    lamellar.normal.anisotropy = maxAniso;
    fluted.albedo.anisotropy = maxAniso;
    fluted.normal.anisotropy = maxAniso;
    horseCoatTex.anisotropy = maxAniso;
    horseCoatNorm.anisotropy = maxAniso;

    this.stoneMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.35, 1.35), roughness: 0.90, metalness: 0.03 });
    this.darkStoneMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.45, 1.45), color: 0x62645e, roughness: 0.95, metalness: 0.03 });
    this.rubbleStoneMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.4, 1.4), color: 0x76746b, roughness: 0.97, metalness: 0.02 });
    this.burntWoodMat = new THREE.MeshStandardMaterial({ color: 0x26201a, roughness: 0.96, metalness: 0.02 });
    this.woodMat = new THREE.MeshStandardMaterial({ map: wood.albedo, normalMap: wood.normal, normalScale: new THREE.Vector2(1.05, 1.05), roughness: 0.88, metalness: 0.02 });
    this.darkWoodMat = new THREE.MeshStandardMaterial({ map: wood.albedo, normalMap: wood.normal, normalScale: new THREE.Vector2(1.05, 1.05), color: 0x452f1d, roughness: 0.92, metalness: 0.02 });
    this.rawhideMat = new THREE.MeshStandardMaterial({ color: 0x7d6542, roughness: 0.94, metalness: 0.0 });
    this.steelMat = new THREE.MeshStandardMaterial({ map: mail.albedo, normalMap: mail.normal, normalScale: new THREE.Vector2(1.32, 1.32), color: 0xc2cad2, metalness: 0.90, roughness: 0.28, envMapIntensity: 1.35 });
    this.brightSteelMat = new THREE.MeshStandardMaterial({ color: 0xe8eef4, metalness: 0.95, roughness: 0.16, envMapIntensity: 1.55 });
    this.flutedSteelMat = new THREE.MeshStandardMaterial({ map: fluted.albedo, normalMap: fluted.normal, normalScale: new THREE.Vector2(1.42, 1.42), color: 0xedf0f4, metalness: 0.94, roughness: 0.18, envMapIntensity: 1.6 });
    this.gothicPlateMat = this.isMobile
      ? new THREE.MeshStandardMaterial({
          map: fluted.albedo,
          normalMap: fluted.normal,
          normalScale: new THREE.Vector2(1.35, 1.35),
          color: 0xf6f9fd,
          metalness: 0.94,
          roughness: 0.16,
          envMapIntensity: 1.65,
        })
      : new THREE.MeshPhysicalMaterial({
          map: fluted.albedo,
          normalMap: fluted.normal,
          normalScale: new THREE.Vector2(1.5, 1.5),
          color: 0xf6f9fd,
          metalness: 0.96,
          roughness: 0.13,
          clearcoat: 0.38,
          clearcoatRoughness: 0.14,
          anisotropy: 0.65,
          envMapIntensity: 1.8,
        });
    this.renaissancePlateMat = this.isMobile
      ? new THREE.MeshStandardMaterial({
          map: fluted.albedo,
          normalMap: fluted.normal,
          normalScale: new THREE.Vector2(1.4, 1.4),
          color: 0xfff5db,
          metalness: 0.95,
          roughness: 0.14,
          envMapIntensity: 1.75,
        })
      : new THREE.MeshPhysicalMaterial({
          map: fluted.albedo,
          normalMap: fluted.normal,
          normalScale: new THREE.Vector2(1.55, 1.55),
          color: 0xfff5db,
          metalness: 0.97,
          roughness: 0.10,
          clearcoat: 0.45,
          clearcoatRoughness: 0.10,
          anisotropy: 0.72,
          envMapIntensity: 1.9,
        });
    this.darkSteelMat = new THREE.MeshStandardMaterial({ map: mail.albedo, normalMap: mail.normal, normalScale: new THREE.Vector2(1.25, 1.25), color: 0x6e7680, metalness: 0.85, roughness: 0.35, envMapIntensity: 1.2 });
    this.lamellarMat = new THREE.MeshStandardMaterial({ map: lamellar.albedo, normalMap: lamellar.normal, normalScale: new THREE.Vector2(1.75, 1.75), color: 0xffffff, metalness: 0.78, roughness: 0.31, envMapIntensity: 1.3 });
    this.ironMat = new THREE.MeshStandardMaterial({ color: 0x2b3036, metalness: 0.88, roughness: 0.36, envMapIntensity: 1.25 });
    this.goldMat = new THREE.MeshStandardMaterial({ color: 0xd8ac44, metalness: 0.91, roughness: 0.20, envMapIntensity: 1.6 });
    this.brassMat = new THREE.MeshStandardMaterial({ color: 0xe2b14f, metalness: 0.94, roughness: 0.17, envMapIntensity: 1.65 });
    this.plumeMat = new THREE.MeshStandardMaterial({ color: 0xf4eee0, roughness: 0.72, metalness: 0.04 });
    this.skinMat = new THREE.MeshStandardMaterial({ color: 0xc2936e, roughness: 0.78 });
    this.leatherMat = new THREE.MeshStandardMaterial({ color: 0x362417, roughness: 0.90 });
    this.saddleLeatherMat = new THREE.MeshStandardMaterial({ color: 0x2e1c11, roughness: 0.58, metalness: 0.08 });
    this.horseCoatMat = this.isMobile
      ? new THREE.MeshStandardMaterial({
          map: horseCoatTex,
          normalMap: horseCoatNorm,
          normalScale: new THREE.Vector2(0.7, 0.7),
          color: 0xffffff,
          roughness: 0.50,
          metalness: 0.06,
        })
      : new THREE.MeshPhysicalMaterial({
          map: horseCoatTex,
          normalMap: horseCoatNorm,
          normalScale: new THREE.Vector2(0.75, 0.75),
          color: 0xffffff,
          roughness: 0.48,
          metalness: 0.06,
          clearcoat: 0.22,
          clearcoatRoughness: 0.42,
        });

    this.disposables.push(
      stone.albedo, stone.normal, wood.albedo, wood.normal, mail.albedo, mail.normal,
      lamellar.albedo, lamellar.normal, fluted.albedo, fluted.normal, horseCoatTex, horseCoatNorm,
      this.stoneMat, this.darkStoneMat, this.rubbleStoneMat, this.burntWoodMat,
      this.woodMat, this.darkWoodMat, this.rawhideMat,
      this.steelMat, this.brightSteelMat, this.flutedSteelMat, this.gothicPlateMat, this.renaissancePlateMat, this.darkSteelMat, this.lamellarMat, this.ironMat,
      this.goldMat, this.brassMat, this.plumeMat, this.skinMat, this.leatherMat, this.saddleLeatherMat, this.horseCoatMat
    );

    this.maxAniso = maxAniso;
    // Build Terrain, Dense Nature & Wildflowers, Cottages/Ruins/Palisades, War Camp, and Fortress!
    this.buildTerrain(battle, maxAniso);
    this.buildInstancedNature(battle);
    this.buildBattlefieldLandmarks(battle);
    if (!battle.isSiege) this.buildMapLandmarks(battle);
    this.buildWarCamp(state, battle);
    if (battle.isSiege) this.buildFortress(state, battle);

    // Volumetric Soft Puff Particle Buffer (smoke plumes, sparks, fiery embers, dust!)
    const puffTex = createSoftPuffTex();

    // Volumetric Golden Sunbeams (God Rays) & Low Drifting Valley Mist Ribbons
    if (!isRain) {
      const rayTex = makeCanvasTex(128, 256, (ctx, rw, rh) => {
        const g = ctx.createLinearGradient(0, 0, 0, rh);
        g.addColorStop(0, isArid ? 'rgba(255,232,172,0.52)' : 'rgba(255,240,196,0.44)');
        g.addColorStop(0.55, isArid ? 'rgba(255,214,142,0.18)' : 'rgba(248,230,178,0.14)');
        g.addColorStop(1, 'rgba(248,230,178,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, rw, rh);
        const hMask = ctx.createLinearGradient(0, 0, rw, 0);
        hMask.addColorStop(0, 'rgba(0,0,0,1)');
        hMask.addColorStop(0.5, 'rgba(0,0,0,0)');
        hMask.addColorStop(1, 'rgba(0,0,0,1)');
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = hMask;
        ctx.fillRect(0, 0, rw, rh);
      });
      const rayGeo = new THREE.PlaneGeometry(34, 150);
      const raySpots: Array<[number, number, number, number]> = battle.isSiege
        ? [[-34, -22, 0.115, 0.2], [6, -34, 0.105, 1.3], [44, -18, 0.095, 2.4], [-58, 12, 0.075, 3.6], [28, 18, 0.082, 4.9]]
        : [[-48, -16, 0.102, 0.4], [-8, -28, 0.112, 1.7], [36, -12, 0.092, 2.8], [16, 22, 0.072, 4.1]];
      for (const [rx, rz, op, ph] of raySpots) {
        const rayMat = new THREE.MeshBasicMaterial({
          map: rayTex,
          transparent: true,
          opacity: op,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          fog: false,
        });
        const ray = new THREE.Mesh(rayGeo, rayMat);
        ray.position.set(rx + 26, 46, rz + 10);
        ray.rotation.z = -0.62;
        ray.rotation.y = -0.35;
        this.scene.add(ray);
        this.godRays.push({ mesh: ray, baseOp: op, phase: ph });
        this.disposables.push(rayMat);
      }
      this.disposables.push(rayTex, rayGeo);
    }

    const mistGeo = new THREE.PlaneGeometry(78, 28);
    const mistCount = this.isSoftware ? 4 : battle.weather === 'mist' ? 12 : 9;
    for (let i = 0; i < mistCount; i++) {
      const mOp = isMist ? 0.24 : isArid ? 0.10 : 0.135;
      const mMat = new THREE.MeshBasicMaterial({
        map: puffTex,
        color: isArid ? 0xe6c89a : isRain ? 0x9aa8b8 : 0xe3e8e0,
        transparent: true,
        opacity: mOp,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mx = ((i % 3) - 1) * 46 + Math.sin(i * 2.1) * 16;
      const mz = -44 + Math.floor(i / 3) * 32;
      const mist = new THREE.Mesh(mistGeo, mMat);
      mist.position.set(mx, this.heightAt(mx, mz) + 5.8 + (i % 3) * 2.9, mz);
      mist.rotation.x = -0.18;
      this.scene.add(mist);
      this.mistBanks.push({ mesh: mist, baseX: mx, baseZ: mz, speed: 0.42 + (i % 3) * 0.16, range: 19, baseOp: mOp, phase: i * 1.4 });
      this.disposables.push(mMat);
    }
    this.disposables.push(mistGeo);

    // Soaring battlefield ravens & hawks wheeling slowly high above the valley
    const ravenBodyGeo = new THREE.ConeGeometry(0.18, 0.9, 5);
    ravenBodyGeo.rotateX(Math.PI * 0.5);
    const ravenWingGeo = new THREE.PlaneGeometry(0.95, 0.34);
    const ravenWingLGeo = ravenWingGeo.clone(); ravenWingLGeo.translate(-0.46, 0, 0);
    const ravenWingRGeo = ravenWingGeo.clone(); ravenWingRGeo.translate(0.46, 0, 0);
    const ravenMat = new THREE.MeshBasicMaterial({ color: 0x161412, side: THREE.DoubleSide });
    const ravenCount = this.isMobile ? 5 : 9;
    for (let i = 0; i < ravenCount; i++) {
      const grp = new THREE.Group();
      grp.add(new THREE.Mesh(ravenBodyGeo, ravenMat));
      const lw = new THREE.Mesh(ravenWingLGeo, ravenMat);
      lw.rotation.x = -Math.PI * 0.5;
      const rw = new THREE.Mesh(ravenWingRGeo, ravenMat);
      rw.rotation.x = -Math.PI * 0.5;
      grp.add(lw, rw);
      const sc = 0.82 + (i % 3) * 0.22;
      grp.scale.setScalar(sc);
      this.scene.add(grp);
      this.ravens.push({
        group: grp,
        lw,
        rw,
        cx: ((i % 3) - 1) * 28 + Math.sin(i * 1.9) * 14,
        cz: -18 + (i % 4) * 14,
        radius: 26 + (i % 4) * 11,
        speed: 0.14 + (i % 3) * 0.055,
        angle: i * 1.15,
        height: 29 + (i % 4) * 5.2,
        flapPhase: i * 1.7,
      });
    }
    this.disposables.push(ravenBodyGeo, ravenWingGeo, ravenWingLGeo, ravenWingRGeo, ravenMat);

    this.particlePositions = new Float32Array(this.maxParticles * 3);
    this.particleColors = new Float32Array(this.maxParticles * 3);
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    const pMat = new THREE.PointsMaterial({
      map: puffTex,
      size: 8.6,
      vertexColors: true,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });
    this.particlePoints = new THREE.Points(pGeo, pMat);
    this.scene.add(this.particlePoints);
    this.disposables.push(puffTex, pGeo, pMat);

    // Sunlit atmospheric wind dust motes drifting across the valley
    this.ambientPositions = new Float32Array(this.ambientCount * 3);
    this.ambientBaseX = new Float32Array(this.ambientCount);
    this.ambientBaseY = new Float32Array(this.ambientCount);
    this.ambientBaseZ = new Float32Array(this.ambientCount);
    for (let i = 0; i < this.ambientCount; i++) {
      const rx = ((Math.sin(i * 73.1) * 43758.5) % 1 + 1) % 1;
      const ry = ((Math.sin(i * 31.7) * 43758.5) % 1 + 1) % 1;
      const rz = ((Math.sin(i * 19.3) * 43758.5) % 1 + 1) % 1;
      const ax = (rx - 0.5) * 145;
      const az = (rz - 0.5) * 155;
      const ay = this.heightAt(ax, az) + 2.0 + ry * 20;
      this.ambientBaseX[i] = ax; this.ambientBaseY[i] = ay; this.ambientBaseZ[i] = az;
      this.ambientPositions[i * 3] = ax; this.ambientPositions[i * 3 + 1] = ay; this.ambientPositions[i * 3 + 2] = az;
    }
    const aGeo = new THREE.BufferGeometry();
    aGeo.setAttribute('position', new THREE.BufferAttribute(this.ambientPositions, 3));
    const aMat = new THREE.PointsMaterial({
      map: puffTex,
      color: isArid ? 0xf5d6a4 : isMist ? 0xdde6ee : 0xf2e3c4,
      size: isMist ? 4.8 : 1.55,
      transparent: true,
      opacity: isMist ? 0.22 : 0.36,
      depthWrite: false,
    });
    this.ambientPoints = new THREE.Points(aGeo, aMat);
    this.scene.add(this.ambientPoints);
    this.disposables.push(aGeo, aMat);

    // Persistent battlefield blood splatter & charred boulder scorch decal materials + shared fallen soldier geometry
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    this.decalGeo.rotateX(-Math.PI / 2);
    const bloodTex = makeCanvasTex(128, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      // Directional arterial spray flecks for organic combat impact feel
      for (let s = 0; s < 14; s++) {
        const ang = (s / 14) * Math.PI * 2 + Math.sin(s * 9.1) * 0.35;
        const rDist = 24 + (s % 4) * 11;
        const sx = w * 0.5 + Math.cos(ang) * rDist;
        const sy = h * 0.5 + Math.sin(ang) * rDist;
        ctx.fillStyle = `rgba(${78 + (s % 3) * 14}, 10, 10, 0.62)`;
        ctx.beginPath();
        ctx.ellipse(sx, sy, 4 + (s % 3) * 2.5, 1.8 + (s % 2) * 1.4, ang, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 11; i++) {
        const ang = (i / 11) * Math.PI * 2 + (Math.sin(i * 17.3) * 0.42);
        const dist = i === 0 ? 0 : 10 + (i % 3) * 13;
        const r = i === 0 ? 30 : 9 + (i % 4) * 5;
        const cx = w * 0.5 + Math.cos(ang) * dist;
        const cy = h * 0.5 + Math.sin(ang) * dist;
        const g = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
        g.addColorStop(0, 'rgba(72,8,8,0.92)');
        g.addColorStop(0.55, 'rgba(104,18,14,0.62)');
        g.addColorStop(1, 'rgba(54,6,6,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      }
    });
    const scorchTex = makeCanvasTex(128, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.49);
      g.addColorStop(0, 'rgba(12,9,7,0.94)');
      g.addColorStop(0.36, 'rgba(32,20,14,0.78)');
      g.addColorStop(0.68, 'rgba(62,40,24,0.38)');
      g.addColorStop(1, 'rgba(26,18,12,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, w * 0.49, 0, Math.PI * 2); ctx.fill();
      // Radiating blast fissures & warm charred rim ash
      ctx.strokeStyle = 'rgba(14, 10, 8, 0.72)';
      for (let f = 0; f < 10; f++) {
        const a = (f / 10) * Math.PI * 2 + Math.sin(f * 3.7) * 0.25;
        ctx.lineWidth = 1.6 + (f % 3) * 0.8;
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + Math.cos(a) * 10, h * 0.5 + Math.sin(a) * 10);
        ctx.quadraticCurveTo(
          w * 0.5 + Math.cos(a + 0.12) * 32,
          h * 0.5 + Math.sin(a + 0.12) * 32,
          w * 0.5 + Math.cos(a) * (46 + (f % 3) * 8),
          h * 0.5 + Math.sin(a) * (46 + (f % 3) * 8)
        );
        ctx.stroke();
      }
      // Faint hot cinder flecks scattered inside blast pit
      for (let c = 0; c < 12; c++) {
        const a = c * 2.17;
        const d = 6 + (c % 5) * 6;
        ctx.fillStyle = c % 2 === 0 ? 'rgba(255, 132, 42, 0.62)' : 'rgba(255, 188, 72, 0.48)';
        ctx.beginPath();
        ctx.arc(w * 0.5 + Math.cos(a) * d, h * 0.5 + Math.sin(a) * d, 1.5 + (c % 2), 0, Math.PI * 2);
        ctx.fill();
      }
    });
    this.bloodMat = new THREE.MeshBasicMaterial({ map: bloodTex, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.scorchMat = new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    // Sculpted fallen soldier silhouette (armored torso + legs + flared skirt instead of flat coffin box!)
    const fbTorso = new THREE.CylinderGeometry(0.24, 0.22, 0.72, 7); fbTorso.rotateX(Math.PI / 2); fbTorso.translate(0, 0.14, -0.18);
    const fbLegs = new THREE.CylinderGeometry(0.18, 0.14, 0.70, 7); fbLegs.rotateX(Math.PI / 2); fbLegs.translate(0, 0.10, 0.46);
    const fbArmL = new THREE.CylinderGeometry(0.08, 0.06, 0.48, 5); fbArmL.rotateZ(Math.PI * 0.42); fbArmL.translate(-0.34, 0.10, -0.28);
    const fbArmR = new THREE.CylinderGeometry(0.08, 0.06, 0.48, 5); fbArmR.rotateZ(-Math.PI * 0.36); fbArmR.translate(0.32, 0.10, -0.12);
    this.fallenBodyGeo = mergeParts([fbTorso, fbLegs, fbArmL, fbArmR]);
    this.fallenHelmGeo = new THREE.SphereGeometry(0.18, 7, 5);
    this.fallenShieldGeo = new THREE.BoxGeometry(0.55, 0.08, 0.72);
    this.fallenBloodGeo = new THREE.PlaneGeometry(1.7, 1.7);
    this.fallenBloodGeo.rotateX(-Math.PI / 2);
    this.disposables.push(
      this.decalGeo, bloodTex, scorchTex, this.bloodMat, this.scorchMat,
      this.fallenBodyGeo, this.fallenHelmGeo, this.fallenShieldGeo, this.fallenBloodGeo
    );

    // Dynamic kicking marching / cavalry-charge dust cloud pool!
    this.dustPositions = new Float32Array(this.dustCount * 3);
    this.dustVel = new Float32Array(this.dustCount * 3);
    this.dustAge = new Float32Array(this.dustCount);
    this.dustMaxAge = new Float32Array(this.dustCount);
    for (let i = 0; i < this.dustCount; i++) {
      this.dustPositions[i * 3 + 1] = -999;
      this.dustAge[i] = 99;
      this.dustMaxAge[i] = 1;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    const dMat = new THREE.PointsMaterial({
      map: puffTex,
      color: isArid ? 0xe0c08f : 0xd6cab4,
      size: 5.8,
      transparent: true,
      opacity: 0.40,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dGeo, dMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);
    this.disposables.push(dGeo, dMat);

    // Additive metallic sword-clash sparks, campfire embers & siege blast shrapnel!
    this.sparkPositions = new Float32Array(this.sparkCount * 3);
    this.sparkColors = new Float32Array(this.sparkCount * 3);
    this.sparkVel = new Float32Array(this.sparkCount * 3);
    this.sparkAge = new Float32Array(this.sparkCount);
    this.sparkMaxAge = new Float32Array(this.sparkCount);
    for (let i = 0; i < this.sparkCount; i++) {
      this.sparkPositions[i * 3 + 1] = -999;
      this.sparkAge[i] = 99;
      this.sparkMaxAge[i] = 1;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    sGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkColors, 3));
    const sMat = new THREE.PointsMaterial({
      map: puffTex,
      size: 0.95,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPoints = new THREE.Points(sGeo, sMat);
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.sparkPoints);
    this.disposables.push(sGeo, sMat);

    // Live 3D Weather: slanted rain streaks when battle.weather === 'rain'
    this.activeWeather = battle.weather;
    if (battle.weather === 'rain' && !this.isSoftware) {
      this.rainPositions = new Float32Array(this.rainCount * 6);
      for (let i = 0; i < this.rainCount; i++) {
        const rx = (Math.random() - 0.5) * 180;
        const ry = Math.random() * 58;
        const rz = (Math.random() - 0.5) * 180;
        this.rainPositions[i * 6] = rx;
        this.rainPositions[i * 6 + 1] = ry;
        this.rainPositions[i * 6 + 2] = rz;
        this.rainPositions[i * 6 + 3] = rx - 0.45;
        this.rainPositions[i * 6 + 4] = ry - 2.6;
        this.rainPositions[i * 6 + 5] = rz + 0.15;
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
      const rMat = new THREE.LineBasicMaterial({ color: 0xbdd4e8, transparent: true, opacity: 0.38, depthWrite: false });
      this.rainLines = new THREE.LineSegments(rGeo, rMat);
      this.rainLines.frustumCulled = false;
      this.scene.add(this.rainLines);
      this.disposables.push(rGeo, rMat);
    }

    this.syncUnits(state, battle, 0, 0);
  }

  private getClothMat(state: GameState, factionId: FactionId): THREE.MeshStandardMaterial {
    let m = this.clothMatCache.get(factionId);
    if (!m) {
      const f = state.factions[factionId];
      const tex = createHeraldicBannerTex(f.color, f.accentColor, f.culture, factionId);
      m = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color(f.color),
        emissiveMap: tex,
        emissiveIntensity: 0.14,
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      this.clothMatCache.set(factionId, m);
      this.disposables.push(tex, m);
    }
    return m;
  }

  private getTunicMat(state: GameState, factionId: FactionId): THREE.MeshStandardMaterial {
    let m = this.tunicMatCache.get(factionId);
    if (!m) {
      const f = state.factions[factionId];
      const tex = createTunicTex(f.color, f.accentColor);
      m = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.80,
        metalness: 0.08,
      });
      this.tunicMatCache.set(factionId, m);
      this.disposables.push(tex, m);
    }
    return m;
  }

  private getTrimBandMat(_state: GameState, factionId: FactionId): THREE.MeshStandardMaterial {
    let m = this.trimBandMatCache.get(factionId);
    if (!m) {
      // Authentic Medieval II weathered dark stone stringcourse — NO cartoon neon wall stripes!
      m = this.darkStoneMat;
      this.trimBandMatCache.set(factionId, m);
    }
    return m;
  }

  private getShieldMat(state: GameState, factionId: FactionId): THREE.MeshStandardMaterial {
    let m = this.shieldMatCache.get(factionId);
    if (!m) {
      const f = state.factions[factionId];
      const tex = createHeraldicShieldTex(f.color, f.accentColor, f.culture, factionId);
      this.shieldTexCache.set(factionId, tex);
      m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.44, metalness: 0.28 });
      this.shieldMatCache.set(factionId, m);
      this.disposables.push(tex, m);
    }
    return m;
  }

  private buildTerrain(battle: ActiveBattle, maxAniso: number) {
    const size = 540;
    const segs = 152;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, this.heightAt(pos.getX(i), pos.getZ(i)));
    }
    geo.computeVertexNormals();

    // Sculpted vertex color grading matching AoE4 sunlight/slope relief
    const norm = geo.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const isArid = battle.biome === 'arid';
    const mapId = battle.battleMapId;
    const wallZ = battleToWorldZ(WALL_Y);
    const northZ = Math.min(-104, battleToWorldZ(NORTH_WALL_Y) - 18);
    const leftX = battleToWorldX(FORT_LEFT_X);
    const rightX = battleToWorldX(FORT_RIGHT_X);
    const riverZ = battle.river ? battleToWorldZ(battle.river.y) : 0;
    const riverHalfW = battle.river ? battle.river.halfWidth * WORLD_SCALE : 0;
    const oasisX = battle.oasis ? battleToWorldX(battle.oasis.x) : 0;
    const oasisZ = battle.oasis ? battleToWorldZ(battle.oasis.y) : 0;
    const oasisR = battle.oasis ? battle.oasis.radius * WORLD_SCALE : 0;

    // Pre-allocated color constants (zero GC churn inside the 23,409-vertex terrain pass!)
    const colMottleHi = new THREE.Color(isArid ? 0xddb982 : mapId === 'steppe_plains' ? 0xc8b272 : 0xb59b6a);
    const colMottleLo = new THREE.Color(isArid ? 0x9c7b50 : mapId === 'forest_ambush' ? 0x3b4d2b : 0x525c3a);
    const colRidge = new THREE.Color(isArid ? 0xf7dca8 : mapId === 'highland_pass' ? 0xb4a47e : 0xe8d9a6);
    const colRock = new THREE.Color(isArid ? 0x9e7a52 : mapId === 'highland_pass' ? 0x626664 : 0x706e62);
    const colRiverBank = new THREE.Color(0x9a8966);
    const colOasisSand = new THREE.Color(0xd9bf86);
    const colOasisGrass = new THREE.Color(0x637d44);
    const colShore = new THREE.Color(0xd8c390);
    const colSiegeRoad = new THREE.Color(isArid ? 0xbc8e52 : 0xa68352);
    const colAsh = new THREE.Color(0x4a3f33);
    const colPlaza = new THREE.Color(battle.isCastleSiege ? 0xc8bfa8 : 0xdacbb2);
    const colInnerRoad = new THREE.Color(0x9a8f7a);
    const colTrack = new THREE.Color(isArid ? 0xc29458 : 0xa98552);
    const colClash = new THREE.Color(isArid ? 0xb4844a : 0x8f724a);

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wy = pos.getY(i);
      const wz = pos.getZ(i);
      const slope = 1 - Math.max(0, Math.min(1, norm.getY(i)));
      if (mapId === 'forest_ambush') {
        c.setRGB(0.84, 0.94, 0.78);
      } else if (mapId === 'highland_pass') {
        c.setRGB(0.92, 0.92, 0.86);
      } else if (mapId === 'steppe_plains') {
        c.setRGB(1.06, 0.98, 0.78);
      } else if (mapId === 'arid_oasis') {
        c.setRGB(1.08, 0.97, 0.80);
      } else {
        c.setRGB(1.02, 0.99, 0.92);
      }

      // Organic sun-bleached ochre earth & damp grass mottling across the battlefield
      const mottle = Math.sin(wx * 0.085 + wz * 0.04) * Math.cos(wz * 0.09 - wx * 0.05);
      if (mottle > 0.25) {
        c.lerp(colMottleHi, (mottle - 0.25) * 0.45);
      } else if (mottle < -0.3) {
        c.lerp(colMottleLo, (-mottle - 0.3) * 0.36);
      }
      if (wy > 1.6 && wy < 9) {
        c.lerp(colRidge, Math.min(0.48, (wy - 1.6) * 0.095));
      }
      if (slope > 0.14 || wy > 8) {
        const rockAmt = Math.min(0.78, Math.max(slope * 2.15, (wy - 8) * 0.048));
        c.lerp(colRock, rockAmt);
      }

      if (battle.river) {
        const rd = Math.abs(wz - riverZ);
        if (rd < riverHalfW + 6.5) {
          const bankT = 1 - rd / (riverHalfW + 6.5);
          c.lerp(colRiverBank, bankT * 0.68);
        }
      }
      if (battle.oasis) {
        const od = Math.hypot(wx - oasisX, wz - oasisZ);
        if (od < oasisR + 12) {
          const ot = 1 - od / (oasisR + 12);
          c.lerp(od < oasisR + 3.2 ? colOasisSand : colOasisGrass, ot * 0.72);
        }
      }
      if (battle.coastSide) {
        const shoreX = battle.coastSide === 'west' ? -44 : 44;
        const distShore = battle.coastSide === 'west' ? wx - shoreX : shoreX - wx;
        if (distShore < 12) {
          const st = Math.max(0, 1 - Math.max(0, distShore) / 12);
          c.lerp(colShore, st * 0.85);
        }
      }

      if (battle.isSiege) {
        const moatDist = Math.abs(wz - (wallZ + 7.2));
        if (moatDist < 9.5 && Math.abs(wx) < 88) {
          c.multiplyScalar(0.72 + Math.min(0.28, (moatDist / 9.5) * 0.28));
        }
        // Rutted dusty ochre siege approach road leading straight to South Gatehouse
        if (wz > wallZ + 4 && wz < 88) {
          const roadCenter = Math.sin(wz * 0.05) * 3.2;
          const roadDist = Math.abs(wx - roadCenter);
          if (roadDist < 9.5) {
            c.lerp(colSiegeRoad, (1 - roadDist / 9.5) * 0.72);
          }
        }
        // Scorched mud & ash craters around the front assault line / moat apron
        if (wz > wallZ + 1 && wz < wallZ + 32 && Math.abs(wx) < 46) {
          const ashWave = Math.sin(wx * 0.22) * Math.cos(wz * 0.18);
          if (ashWave > 0.28) {
            c.lerp(colAsh, (ashWave - 0.28) * 0.62);
          }
        }
        // Cobblestone-tinted courtyard plaza spanning the entire enclosed 4-sided square!
        if (wz < wallZ - 1 && wz > northZ + 1 && wx > leftX + 1 && wx < rightX - 1) {
          c.lerp(colPlaza, 0.44);
          // Darker stone cross-roads leading South↔North Gate & East↔West inside square
          const onNSRoad = Math.abs(wx) < 5.5;
          const onEWRoad = Math.abs(wz - ((wallZ + northZ) * 0.52)) < 4.8;
          if (onNSRoad || onEWRoad) {
            c.lerp(colInnerRoad, 0.55);
          }
        }
      } else {
        // Worn golden-brown central battle track & churned clash zone
        const trackDist = Math.abs(wx - Math.sin(wz * 0.04) * 8.5);
        if (trackDist < 11.5 && Math.abs(wz) < 68) {
          c.lerp(colTrack, (1 - trackDist / 11.5) * 0.44);
        }
        const clashDist = Math.hypot(wx * 0.65, wz);
        if (clashDist < 28) {
          c.lerp(colClash, (1 - clashDist / 28) * 0.28);
        }
      }
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const { albedo, normal } = createTerrainTextures(battle.biome, battle.isSiege, this.isMobile);
    albedo.anisotropy = maxAniso;
    normal.anisotropy = maxAniso;
    const isRainTerrain = battle.weather === 'rain';
    const mat = new THREE.MeshStandardMaterial({
      map: albedo,
      normalMap: normal,
      normalScale: new THREE.Vector2(2.05, 2.05),
      vertexColors: true,
      roughness: isRainTerrain ? 0.54 : 0.80,
      metalness: isRainTerrain ? 0.09 : 0.0,
    });
    // Dual-frequency micro-detail breakup + live drifting cloud shadows sweeping across the battlefield!
    mat.customProgramCacheKey = () => 'terrain-cloud-shadow-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.grassUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPos;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vTerrainWorldPos;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float tWaveA = sin(vTerrainWorldPos.x * 0.085) * cos(vTerrainWorldPos.z * 0.072);
          float tWaveB = sin(vTerrainWorldPos.x * 0.24 + vTerrainWorldPos.z * 0.19);
          float tDetail = 0.92 + 0.08 * tWaveA + 0.045 * tWaveB;
          diffuseColor.rgb *= tDetail;
          // Damp darkened ground along low valley beds/riverbanks
          float damp = 1.0 - smoothstep(-0.4, 1.15, vTerrainWorldPos.y);
          diffuseColor.rgb *= mix(1.0, 0.76, damp * 0.58);
          // Warm golden-hour ridge sunlight lift on elevated crests
          float ridgeWarm = smoothstep(2.2, 11.0, vTerrainWorldPos.y);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(1.07, 1.03, 0.94), ridgeWarm * 0.65);
          // Live slowly drifting cloud shadows dappling sunlight across grass, fields & siege lines
          vec2 cUv = vTerrainWorldPos.xz * 0.022 + vec2(uTime * 0.032, uTime * 0.015);
          float cloudA = sin(cUv.x * 1.9 + sin(cUv.y * 1.4)) * cos(cUv.y * 1.6 - cUv.x * 0.8);
          float cloudB = sin(cUv.x * 3.7 - cUv.y * 2.3 + uTime * 0.012);
          float cloudShade = smoothstep(-0.22, 0.58, cloudA * 0.72 + cloudB * 0.28);
          diffuseColor.rgb *= mix(vec3(0.79, 0.83, 0.90), vec3(1.06, 1.03, 0.97), cloudShade);`
        );
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.terrainMesh = mesh;
    this.scene.add(mesh);
    this.disposables.push(geo, albedo, normal, mat);
  }

  private buildInstancedNature(battle: ActiveBattle) {
    const isArid = battle.biome === 'arid';
    const treePts: Array<{ x: number; z: number; s: number; rot: number; tint: number; oak: boolean }> = [];
    for (const f of battle.features) {
      if (f.kind !== 'forest') continue;
      const fx = battleToWorldX(f.x);
      const fz = battleToWorldZ(f.y);
      const rx = f.rx * WORLD_SCALE;
      const rz = f.ry * WORLD_SCALE;
      const n = isArid ? 14 : 30;
      for (let i = 0; i < n; i++) {
        const ang = i * 2.39996 + fx * 0.13;
        const rad = Math.sqrt((i + 0.5) / n) * 0.94;
        treePts.push({
          x: fx + Math.cos(ang) * rx * rad, z: fz + Math.sin(ang) * rz * rad,
          s: 0.8 + ((i * 37) % 10) * 0.055, rot: i * 1.1, tint: (i % 5) * 0.04, oak: i % 2 === 0 || isArid,
        });
      }
    }
    for (let i = 0; i < 115; i++) {
      const ang = (i / 115) * Math.PI * 2;
      const dist = 56 + ((i * 19) % 26);
      const tx = Math.cos(ang) * dist;
      const tz = Math.sin(ang) * dist;
      if (battle.isSiege && tz < -8 && Math.abs(tx) < 44) continue;
      treePts.push({ x: tx, z: tz, s: 0.95 + ((i * 13) % 12) * 0.065, rot: i * 0.7, tint: (i % 4) * 0.045, oak: i % 3 !== 0 || isArid });
    }

    // Layered Alpha-Cutout Botanical Tree Canopies with Flared Root-Buttress Trunks!
    const mainTrunk = new THREE.CylinderGeometry(0.16, 0.34, 3.2, 7);
    const trunkParts: THREE.BufferGeometry[] = [mainTrunk];
    for (let r = 0; r < 4; r++) {
      const ra = (r / 4) * Math.PI * 2 + 0.35;
      const root = new THREE.ConeGeometry(0.22, 0.95, 5);
      root.rotateZ(Math.PI * 0.36);
      root.rotateY(ra);
      root.translate(Math.cos(ra) * 0.28, -1.28, -Math.sin(ra) * 0.28);
      trunkParts.push(root);
    }
    const trunkGeo = mergeParts(trunkParts);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b331d, roughness: 0.94 });
    const oakLeafTex = createLeafClusterTex(false, isArid);
    const pineLeafTex = createLeafClusterTex(true, isArid);
    const oakCardMat = new THREE.MeshStandardMaterial({
      map: oakLeafTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.84,
    });
    const pineCardMat = new THREE.MeshStandardMaterial({
      map: pineLeafTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.86,
    });
    const applyCanopySway = (mat: THREE.MeshStandardMaterial, amp: number) => {
      mat.customProgramCacheKey = () => `canopy-sway-${amp.toFixed(3)}`;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.grassUniforms.uTime;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
              float sway = sin(uTime * 1.15 + iw.x * 0.14 + iw.z * 0.11 + position.y * 0.35) * ${amp.toFixed(3)};
              transformed.x += sway;
              transformed.z += cos(uTime * 0.92 + iw.z * 0.13) * ${(amp * 0.65).toFixed(3)};
            #endif`
          );
      };
    };
    applyCanopySway(oakCardMat, 0.20);
    applyCanopySway(pineCardMat, 0.16);
    // Crossed multi-plane botanical foliage cluster card
    const card1 = new THREE.PlaneGeometry(4.4, 3.8);
    const card2 = new THREE.PlaneGeometry(4.4, 3.8); card2.rotateY(Math.PI / 3);
    const card3 = new THREE.PlaneGeometry(4.4, 3.8); card3.rotateY((Math.PI * 2) / 3);
    const cardCap = new THREE.PlaneGeometry(3.8, 3.8); cardCap.rotateX(-Math.PI / 2); cardCap.translate(0, 0.95, 0);
    const oakCrownGeo = mergeParts([card1, card2, card3, cardCap]);

    const pCard1 = new THREE.PlaneGeometry(3.4, 5.4);
    const pCard2 = new THREE.PlaneGeometry(3.4, 5.4); pCard2.rotateY(Math.PI / 3);
    const pCard3 = new THREE.PlaneGeometry(3.4, 5.4); pCard3.rotateY((Math.PI * 2) / 3);
    const pineCrownGeo = mergeParts([pCard1, pCard2, pCard3]);

    const oaks = treePts.filter((p) => p.oak);
    const pines = treePts.filter((p) => !p.oak);
    const oakTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, oaks.length));
    const pineTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, pines.length));
    const oakMesh = new THREE.InstancedMesh(oakCrownGeo, oakCardMat, Math.max(1, oaks.length));
    const oakTop = new THREE.InstancedMesh(oakCrownGeo, oakCardMat, Math.max(1, oaks.length));
    const pineMesh = new THREE.InstancedMesh(pineCrownGeo, pineCardMat, Math.max(1, pines.length));
    const pineTop = new THREE.InstancedMesh(pineCrownGeo, pineCardMat, Math.max(1, pines.length));
    oakTrunks.castShadow = !this.isSoftware;
    pineTrunks.castShadow = !this.isSoftware;
    oakMesh.castShadow = !this.isSoftware;
    pineMesh.castShadow = !this.isSoftware;
    oakMesh.receiveShadow = true; pineMesh.receiveShadow = true;

    const m4 = new THREE.Matrix4();
    const col = this._col;
    this.oakPoints = [];
    oaks.forEach((p, idx) => {
      const y = this.heightAt(p.x, p.z);
      this.oakPoints.push({ x: p.x, z: p.z, y, s: p.s, rot: p.rot, tint: p.tint });
      m4.makeRotationY(p.rot).scale(_v3.set(p.s, p.s, p.s)).setPosition(p.x, y + 1.45 * p.s, p.z);
      oakTrunks.setMatrixAt(idx, m4);
      m4.makeRotationY(p.rot).scale(_v3.set(p.s * 1.15, p.s * 0.92, p.s * 1.15)).setPosition(p.x, y + 3.4 * p.s, p.z);
      oakMesh.setMatrixAt(idx, m4);
      m4.makeRotationY(p.rot + 0.9).scale(_v3.set(p.s * 0.78, p.s * 0.72, p.s * 0.78)).setPosition(p.x + 0.35, y + 4.9 * p.s, p.z - 0.25);
      oakTop.setMatrixAt(idx, m4);
      col.setRGB(0.95 + p.tint * 0.5, 0.96 + p.tint * 0.3, 0.90);
      oakMesh.setColorAt(idx, col);
      col.setRGB(1.08, 1.06, 0.95);
      oakTop.setColorAt(idx, col);
    });
    pines.forEach((p, idx) => {
      const y = this.heightAt(p.x, p.z);
      m4.makeRotationY(p.rot).scale(_v3.set(p.s, p.s, p.s)).setPosition(p.x, y + 1.45 * p.s, p.z);
      pineTrunks.setMatrixAt(idx, m4);
      m4.makeRotationY(p.rot).scale(_v3.set(p.s * 1.15, p.s * 1.05, p.s * 1.15)).setPosition(p.x, y + 3.6 * p.s, p.z);
      pineMesh.setMatrixAt(idx, m4);
      m4.makeRotationY(p.rot + 0.55).scale(_v3.set(p.s * 0.74, p.s * 0.78, p.s * 0.74)).setPosition(p.x, y + 5.6 * p.s, p.z);
      pineTop.setMatrixAt(idx, m4);
      col.setRGB(0.92 + p.tint * 0.4, 0.98 + p.tint * 0.3, 0.92);
      pineMesh.setColorAt(idx, col);
      col.setRGB(1.05, 1.08, 0.98);
      pineTop.setColorAt(idx, col);
    });
    if (oaks.length === 0) {
      oakTrunks.visible = false; oakMesh.visible = false; oakTop.visible = false;
    }
    if (pines.length === 0) {
      pineTrunks.visible = false; pineMesh.visible = false; pineTop.visible = false;
    }
    this.legacyOakMeshes = [oakTrunks, oakMesh, oakTop];
    [oakTrunks, pineTrunks, oakMesh, oakTop, pineMesh, pineTop].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      this.scene.add(m);
    });
    this.disposables.push(trunkGeo, trunkMat, oakLeafTex, pineLeafTex, oakCardMat, pineCardMat, oakCrownGeo, pineCrownGeo);

    // Dense Wind-Swaying Multi-Blade Arched Meadow Grass Tufts & Wildflowers!
    if (!isArid) {
      const grassCount = this.isMobile ? 1400 : 3000;
      // Build custom 3-blade crossed arched grass tuft (zero boxy cones/pyramids!)
      const bladeParts: THREE.BufferGeometry[] = [];
      for (let b = 0; b < 3; b++) {
        const bg = new THREE.PlaneGeometry(0.16, 0.78, 1, 3);
        const bp = bg.attributes.position;
        for (let vi = 0; vi < bp.count; vi++) {
          const yNorm = Math.max(0, (bp.getY(vi) + 0.39) / 0.78);
          // Taper blade smoothly to sharp point & bend gracefully outward
          bp.setX(vi, bp.getX(vi) * (1 - yNorm * 0.92));
          bp.setZ(vi, yNorm * yNorm * 0.26);
        }
        bg.computeVertexNormals();
        bg.rotateY((b * Math.PI) / 3 + (b === 2 ? 0.2 : 0));
        bladeParts.push(bg);
      }
      const tuftGeo = mergeParts(bladeParts);
      // Dark earthy root-to-warm-sunlit-tip gradient per vertex
      const tPos = tuftGeo.attributes.position;
      const tCols = new Float32Array(tPos.count * 3);
      for (let vi = 0; vi < tPos.count; vi++) {
        const hNorm = Math.max(0, Math.min(1, (tPos.getY(vi) + 0.39) / 0.78));
        tCols[vi * 3] = 0.42 + hNorm * 0.68;
        tCols[vi * 3 + 1] = 0.46 + hNorm * 0.64;
        tCols[vi * 3 + 2] = 0.34 + hNorm * 0.46;
      }
      tuftGeo.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
      const tuftMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 0.86,
      });
      tuftMat.customProgramCacheKey = () => 'grass-tuft-sway-v1';
      tuftMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.grassUniforms.uTime;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
              float swayMask = smoothstep(0.0, 0.72, position.y + 0.39);
              transformed.x += sin(uTime * 1.9 + iw.x * 0.22 + iw.z * 0.14) * 0.26 * swayMask;
              transformed.z += cos(uTime * 1.5 + iw.z * 0.20) * 0.16 * swayMask;
            #endif`
          );
      };
      const grass = new THREE.InstancedMesh(tuftGeo, tuftMat, grassCount);
      const wallZ = battleToWorldZ(WALL_Y);
      let gi = 0;
      for (let i = 0; i < grassCount; i++) {
        const s1 = Math.sin(i * 127.1) * 43758.5;
        const s2 = Math.sin(i * 311.7) * 43758.5;
        const gx = ((s1 - Math.floor(s1)) - 0.5) * 116;
        const gz = ((s2 - Math.floor(s2)) - 0.5) * 118;
        if (battle.isSiege && gz < wallZ + 3 && Math.abs(gx) < 42) continue;
        const gy = this.heightAt(gx, gz);
        const sc = 0.78 + (i % 6) * 0.15;
        m4.makeRotationY(i * 1.9).scale(_v3.set(sc * 1.25, sc, sc * 1.25)).setPosition(gx, gy + 0.30 * sc, gz);
        grass.setMatrixAt(gi, m4);
        col.setHex(
          battle.biome === 'steppe'
            ? (i % 7 === 0 ? 0xc8b272 : i % 3 === 0 ? 0xa38f4d : i % 2 === 0 ? 0x877b4a : 0x6c6844)
            : (i % 13 === 0 ? 0xc4ad66 : i % 4 === 0 ? 0x998b49 : i % 3 === 0 ? 0x6c753e : 0x4e5c31)
        );
        grass.setColorAt(gi, col);
        gi++;
      }
      grass.count = gi;
      grass.instanceMatrix.needsUpdate = true;
      if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
      grass.computeBoundingSphere();
      this.scene.add(grass);
      this.disposables.push(tuftGeo, tuftMat);

      // Alpha-cutout painted wildflower blossom clusters (petals, golden centers & green stems!)
      const wfCanvas = document.createElement('canvas');
      wfCanvas.width = 64; wfCanvas.height = 64;
      const wfCtx = wfCanvas.getContext('2d')!;
      wfCtx.clearRect(0, 0, 64, 64);
      const drawBloom = (bx: number, by: number, rad: number) => {
        wfCtx.fillStyle = '#3a5a24';
        wfCtx.beginPath(); wfCtx.arc(bx + 2, by + 6, rad * 0.55, 0, Math.PI * 2); wfCtx.fill();
        wfCtx.fillStyle = '#f8f8f4';
        for (let p = 0; p < 5; p++) {
          const pa = (p / 5) * Math.PI * 2;
          wfCtx.beginPath();
          wfCtx.ellipse(bx + Math.cos(pa) * rad * 0.62, by + Math.sin(pa) * rad * 0.62, rad * 0.48, rad * 0.34, pa, 0, Math.PI * 2);
          wfCtx.fill();
        }
        wfCtx.fillStyle = '#d4a830';
        wfCtx.beginPath(); wfCtx.arc(bx, by, rad * 0.34, 0, Math.PI * 2); wfCtx.fill();
      };
      drawBloom(22, 22, 10);
      drawBloom(44, 28, 9);
      drawBloom(30, 44, 8);
      const flowerTex = new THREE.CanvasTexture(wfCanvas);
      flowerTex.colorSpace = THREE.SRGBColorSpace;
      const flowerCount = this.isMobile ? 260 : 480;
      const fp1 = new THREE.PlaneGeometry(0.68, 0.68); fp1.rotateX(-Math.PI * 0.42);
      const fp2 = new THREE.PlaneGeometry(0.68, 0.68); fp2.rotateX(-Math.PI * 0.42); fp2.rotateY(Math.PI * 0.5);
      const flowerGeo = mergeParts([fp1, fp2]);
      const flowerMat = new THREE.MeshStandardMaterial({
        map: flowerTex,
        alphaTest: 0.36,
        color: 0xffffff,
        side: THREE.DoubleSide,
        roughness: 0.68,
      });
      this.disposables.push(flowerTex);
      flowerMat.customProgramCacheKey = () => 'flower-sway-v1';
      flowerMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.grassUniforms.uTime;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              vec4 fiw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
              transformed.x += sin(uTime * 2.1 + fiw.x * 0.28 + fiw.z * 0.18) * 0.08;
              transformed.z += cos(uTime * 1.7 + fiw.z * 0.22) * 0.06;
            #endif`
          );
      };
      const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);
      let fi = 0;
      for (let i = 0; i < flowerCount; i++) {
        const s1 = Math.sin(i * 191.3) * 43758.5;
        const s2 = Math.sin(i * 257.9) * 43758.5;
        const fx = ((s1 - Math.floor(s1)) - 0.5) * 112;
        const fz = ((s2 - Math.floor(s2)) - 0.5) * 112;
        if (battle.isSiege && fz < wallZ + 4 && Math.abs(fx) < 68) continue;
        const fy = this.heightAt(fx, fz);
        if (fy < -0.1) continue;
        const sc = 0.65 + (i % 4) * 0.20;
        m4.makeRotationY(i * 2.1).scale(_v3.set(sc, sc, sc)).setPosition(fx, fy + 0.36, fz);
        flowers.setMatrixAt(fi, m4);
        col.setHex(i % 4 === 0 ? 0xd2402b : i % 3 === 0 ? 0xeabf38 : 0xf2ede0);
        flowers.setColorAt(fi, col);
        fi++;
      }
      flowers.count = fi;
      flowers.instanceMatrix.needsUpdate = true;
      if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
      flowers.computeBoundingSphere();
      this.scene.add(flowers);
      this.disposables.push(flowerGeo, flowerMat);
    }

    // Scattered fieldstone pebbles & mossy boulders
    const rockFeatures = battle.features.filter((f) => f.kind === 'rock');
    const rockCount = rockFeatures.length * 4 + 90;
    const rockGeo = new THREE.DodecahedronGeometry(1.05, 1);
    const rocks = new THREE.InstancedMesh(rockGeo, this.rubbleStoneMat, rockCount);
    rocks.castShadow = !this.isSoftware;
    rocks.receiveShadow = true;
    let ri = 0;
    const rockPalette = isArid
      ? [0xc6a97b, 0xa88a5f, 0x8f7450, 0xb59a70]
      : [0x8b8e8c, 0x767a72, 0x999584, 0x676d62];
    for (const rf of rockFeatures) {
      const rx = battleToWorldX(rf.x);
      const rz = battleToWorldZ(rf.y);
      for (let k = 0; k < 4; k++) {
        const px = rx + Math.cos(k * 1.6) * 2.1;
        const pz = rz + Math.sin(k * 1.6) * 1.6;
        const py = this.heightAt(px, pz);
        const sc = 0.72 + (k % 3) * 0.35;
        m4.makeRotationY(k * 0.9).scale(_v3.set(sc * 1.35, sc * 0.68, sc)).setPosition(px, py + 0.25 * sc, pz);
        col.setHex(rockPalette[ri % rockPalette.length]);
        rocks.setColorAt(ri, col);
        rocks.setMatrixAt(ri++, m4);
      }
    }
    while (ri < rockCount) {
      const s1 = Math.sin(ri * 53.7) * 43758.5;
      const s2 = Math.sin(ri * 29.3) * 43758.5;
      const px = ((s1 - Math.floor(s1)) - 0.5) * 116;
      const pz = ((s2 - Math.floor(s2)) - 0.5) * 116;
      const py = this.heightAt(px, pz);
      const sc = ri % 3 === 0 ? 0.35 + (ri % 4) * 0.14 : 0.8 + (ri % 4) * 0.38;
      m4.makeRotationY(ri * 1.1).scale(_v3.set(sc * 1.3, sc * 0.62, sc)).setPosition(px, py + 0.18 * sc, pz);
      col.setHex(rockPalette[ri % rockPalette.length]);
      rocks.setColorAt(ri, col);
      rocks.setMatrixAt(ri++, m4);
    }
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    rocks.computeBoundingSphere();
    this.scene.add(rocks);
    this.disposables.push(rockGeo);

    // Botanical alpha-cutout hedgerow shrubs & wild scrub (replaces lumpy solid blobs!)
    const bushCount = 190;
    const bc1 = new THREE.PlaneGeometry(2.6, 1.8);
    const bc2 = new THREE.PlaneGeometry(2.6, 1.8); bc2.rotateY(Math.PI / 3);
    const bc3 = new THREE.PlaneGeometry(2.6, 1.8); bc3.rotateY((Math.PI * 2) / 3);
    const bushGeo = mergeParts([bc1, bc2, bc3]);
    const bushes = new THREE.InstancedMesh(bushGeo, oakCardMat, bushCount);
    bushes.castShadow = !this.isSoftware;
    bushes.receiveShadow = true;
    const bWallZ = battleToWorldZ(WALL_Y);
    let bi = 0;
    for (let i = 0; i < bushCount; i++) {
      const s1 = Math.sin(i * 91.7) * 43758.5;
      const s2 = Math.sin(i * 41.3) * 43758.5;
      const bx = ((s1 - Math.floor(s1)) - 0.5) * 140;
      const bz = ((s2 - Math.floor(s2)) - 0.5) * 136;
      if (battle.isSiege && bz < bWallZ + 12 && bz > -88 && Math.abs(bx) < 58) continue;
      if (Math.abs(bx) < 10 && Math.abs(bz) < 42) continue;
      const by = this.heightAt(bx, bz);
      const sc = 0.72 + (i % 5) * 0.24;
      m4.makeRotationY(i * 1.4).scale(_v3.set(sc * 1.15, sc * 0.82, sc * 1.15)).setPosition(bx, by + 0.58 * sc, bz);
      bushes.setMatrixAt(bi, m4);
      col.setHex(
        isArid
          ? (i % 2 === 0 ? 0xa69e66 : 0x848252)
          : (i % 4 === 0 ? 0x9aa476 : i % 3 === 0 ? 0x7a8a62 : 0x8c9a72)
      );
      bushes.setColorAt(bi, col);
      bi++;
    }
    bushes.count = bi;
    bushes.instanceMatrix.needsUpdate = true;
    if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
    bushes.computeBoundingSphere();
    this.scene.add(bushes);
    this.disposables.push(bushGeo);
  }

  private buildBattlefieldLandmarks(battle: ActiveBattle) {
    const plasterTex = createPlasterTex();
    const plasterMat = new THREE.MeshStandardMaterial({ map: plasterTex, color: 0xefe2c6, roughness: 0.88 });
    const roofColor = battle.biome === 'arid' ? 0x9b5a34 : battle.culture === 'islamic' ? 0xb8844c : 0x7a3d24;
    const roofTex = createRoofTileTextures(roofColor);
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofTex.albedo,
      normalMap: roofTex.normal,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughness: 0.78,
    });
    const litWinMat = new THREE.MeshBasicMaterial({ color: 0xf4c56c });
    this.disposables.push(plasterTex, plasterMat, roofTex.albedo, roofTex.normal, roofMat, litWinMat);

    // Sculpted Half-Timbered Tudor Medieval Cottage (gable shingle roof, overhanging eaves, beams, chimney & lit windows!)
    const buildCottage = (cx: number, cz: number, rotY: number, scale = 1) => {
      const cy = this.heightAt(cx, cz);
      const grp = new THREE.Group();
      grp.position.set(cx, cy, cz); grp.rotation.y = rotY; grp.scale.setScalar(scale);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.2, 5.0), this.darkStoneMat);
      plinth.position.y = -0.75;
      const body = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.2, 4.4), plasterMat);
      body.position.y = 1.6; body.castShadow = !this.isSoftware; body.receiveShadow = true;
      // Half-timbered oak corner posts & cross-beams
      for (const sx of [-2.82, 0, 2.82]) {
        for (const sz of [-2.22, 2.22]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.3, 0.26), this.darkWoodMat);
          post.position.set(sx, 1.65, sz);
          grp.add(post);
        }
      }
      const beltBeam = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.26, 4.7), this.darkWoodMat);
      beltBeam.position.y = 1.95;
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.28, 4.7), this.darkWoodMat);
      topBeam.position.y = 3.15;
      // Pitched shingle gable roof with overhanging eaves
      const gableShape = new THREE.Shape();
      gableShape.moveTo(-2.75, 0); gableShape.lineTo(0, 2.65); gableShape.lineTo(2.75, 0); gableShape.closePath();
      const roofGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 6.5, bevelEnabled: false });
      roofGeo.center();
      roofGeo.rotateY(Math.PI / 2);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 4.48; roof.castShadow = !this.isSoftware; roof.receiveShadow = true;
      // Stone chimney stack + corbelled cap + warm leaded mullion windows + arched door + stoop barrel
      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.4, 0.95), this.stoneMat);
      chimney.position.set(-1.65, 5.15, -0.85); chimney.castShadow = !this.isSoftware;
      const chimCap = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.24, 1.18), this.darkStoneMat);
      chimCap.position.set(-1.65, 6.4, -0.85);
      const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.35, 6), this.ironMat);
      flue.position.set(-1.65, 6.62, -0.85);
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.9, 0.18), this.woodMat);
      door.position.set(0.0, 0.95, 2.24);
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.08, 0.14), this.darkWoodMat);
      doorFrame.position.set(0.0, 1.0, 2.18);
      const stoop = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.24, 0.92), this.darkStoneMat);
      stoop.position.set(0.0, 0.12, 2.66);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.30, 0.85, 8), this.woodMat);
      barrel.position.set(1.38, 0.44, 2.62);
      const barrelBand = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.03, 5, 10), this.ironMat);
      barrelBand.rotation.x = Math.PI / 2; barrelBand.position.set(1.38, 0.62, 2.62);
      // Diagonal half-timber brace struts framing the front wall
      const braceGeo = new THREE.BoxGeometry(0.14, 1.65, 0.12);
      const brL = new THREE.Mesh(braceGeo, this.darkWoodMat);
      brL.position.set(-2.1, 2.48, 2.23); brL.rotation.z = -0.62;
      const brR = new THREE.Mesh(braceGeo, this.darkWoodMat);
      brR.position.set(2.1, 2.48, 2.23); brR.rotation.z = 0.62;
      const winL = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.72, 0.14), litWinMat);
      winL.position.set(-1.45, 1.45, 2.22);
      const winR = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.72, 0.14), litWinMat);
      winR.position.set(1.45, 1.45, 2.22);
      // Dark leaded mullion crosses across both windows
      const mVGeo = new THREE.BoxGeometry(0.07, 0.76, 0.18);
      const mHGeo = new THREE.BoxGeometry(0.78, 0.07, 0.18);
      for (const wx of [-1.45, 1.45]) {
        const mv = new THREE.Mesh(mVGeo, this.darkWoodMat); mv.position.set(wx, 1.45, 2.24);
        const mh = new THREE.Mesh(mHGeo, this.darkWoodMat); mh.position.set(wx, 1.45, 2.24);
        grp.add(mv, mh);
      }
      // Stone window sills, glowing hanging stoop lantern & stacked firewood bundle!
      const sillGeo = new THREE.BoxGeometry(0.92, 0.14, 0.28);
      const sillL = new THREE.Mesh(sillGeo, this.darkStoneMat); sillL.position.set(-1.45, 1.06, 2.26);
      const sillR = new THREE.Mesh(sillGeo, this.darkStoneMat); sillR.position.set(1.45, 1.06, 2.26);
      const lanternArm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.56), this.ironMat);
      lanternArm.position.set(-0.74, 2.15, 2.50);
      const lanternBulb = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.24), litWinMat);
      lanternBulb.position.set(-0.74, 1.94, 2.74);
      const woodLogGeo = new THREE.CylinderGeometry(0.14, 0.14, 1.15, 6);
      woodLogGeo.rotateZ(Math.PI / 2);
      const logPositions: Array<[number, number]> = [
        [2.32, 0.14], [2.32, 0.38], [2.04, 0.14],
      ];
      for (const [lz, ly] of logPositions) {
        const lg = new THREE.Mesh(woodLogGeo, this.darkWoodMat);
        lg.position.set(-2.05, ly, lz);
        grp.add(lg);
      }
      const aoPad = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 6.4), this.footAoMat);
      aoPad.rotation.x = -Math.PI / 2; aoPad.position.set(0, 0.06, 0.25);
      grp.add(plinth, body, beltBeam, topBeam, roof, chimney, chimCap, flue, door, doorFrame, stoop, barrel, barrelBand, brL, brR, winL, winR, sillL, sillR, lanternArm, lanternBulb, aoPad);
      this.scene.add(grp);
      this.disposables.push(roofGeo, braceGeo, mVGeo, mHGeo, sillGeo, woodLogGeo);
    };

    // Medieval two-wheeled wooden supply cart with linen cargo sack & spoked wheels
    const buildSupplyCart = (cx: number, cz: number, rotY: number) => {
      const cy = this.heightAt(cx, cz);
      const g = new THREE.Group();
      g.position.set(cx, cy, cz); g.rotation.y = rotY;
      const bed = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 1.65), this.woodMat);
      bed.position.y = 0.86; bed.castShadow = !this.isSoftware;
      const railF = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.42, 0.12), this.darkWoodMat);
      railF.position.set(0, 1.12, 0.78);
      const railB = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.42, 0.12), this.darkWoodMat);
      railB.position.set(0, 1.12, -0.78);
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.08, 6), this.darkWoodMat);
      axle.rotation.x = Math.PI / 2; axle.position.set(0, 0.68, 0);
      const wheelGeo = new THREE.TorusGeometry(0.66, 0.085, 6, 12);
      for (const wz of [-1.0, 1.0]) {
        const wh = new THREE.Mesh(wheelGeo, this.darkWoodMat);
        wh.position.set(0, 0.68, wz); wh.castShadow = !this.isSoftware;
        g.add(wh);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.69, 0.025, 5, 12), this.ironMat);
        rim.position.set(0, 0.68, wz);
        g.add(rim);
      }
      const shaftGeo = new THREE.BoxGeometry(1.8, 0.1, 0.1);
      for (const sz of [-0.52, 0.52]) {
        const sh = new THREE.Mesh(shaftGeo, this.woodMat);
        sh.position.set(2.05, 0.76, sz); sh.rotation.z = -0.14;
        g.add(sh);
      }
      const sackMat = new THREE.MeshStandardMaterial({ color: 0xcab892, roughness: 0.92 });
      const sack = new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6), sackMat);
      sack.scale.set(1.35, 0.75, 0.95); sack.position.set(-0.2, 1.24, 0); sack.castShadow = !this.isSoftware;
      const crate = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.66, 0.78), this.woodMat);
      crate.position.set(0.68, 1.26, 0.12); crate.rotation.y = 0.2;
      g.add(bed, railF, railB, axle, sack, crate);
      this.scene.add(g);
      this.disposables.push(wheelGeo, shaftGeo, sackMat);
    };

    // Golden twine-bound medieval haystack cone
    const buildHaystack = (hx: number, hz: number, scale = 1) => {
      const hy = this.heightAt(hx, hz);
      const hayMat = new THREE.MeshStandardMaterial({ color: 0xc5a24a, roughness: 0.96 });
      const g = new THREE.Group();
      g.position.set(hx, hy, hz); g.scale.setScalar(scale);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.48, 1.05, 10), hayMat);
      base.position.y = 0.52; base.castShadow = !this.isSoftware; base.receiveShadow = true;
      const top = new THREE.Mesh(new THREE.ConeGeometry(1.32, 1.65, 10), hayMat);
      top.position.y = 1.78; top.castShadow = !this.isSoftware;
      const rope = new THREE.Mesh(new THREE.TorusGeometry(1.24, 0.055, 5, 12), this.darkWoodMat);
      rope.rotation.x = Math.PI / 2; rope.position.y = 1.02;
      g.add(base, top, rope);
      this.scene.add(g);
      this.disposables.push(hayMat);
    };

    // Weathered stone wayside shrine cross along the battlefield approach
    const buildWayshrine = (sx: number, sz: number) => {
      const sy = this.heightAt(sx, sz);
      const g = new THREE.Group();
      g.position.set(sx, sy, sz);
      const step1 = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.36, 2.1), this.darkStoneMat);
      step1.position.y = 0.18; step1.receiveShadow = true;
      const step2 = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.38, 1.35), this.stoneMat);
      step2.position.y = 0.54;
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.38, 2.9, 0.38), this.stoneMat);
      shaft.position.y = 2.05; shaft.castShadow = !this.isSoftware;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.32, 0.34), this.stoneMat);
      arm.position.y = 2.86; arm.castShadow = !this.isSoftware;
      g.add(step1, step2, shaft, arm);
      this.scene.add(g);
    };

    // Charred burnt ruin timbers flanking siege breach zone (matching Screenshots 1 & 3!)
    const buildBurntRuin = (rx: number, rz: number, rotY: number) => {
      const ry = this.heightAt(rx, rz);
      const g = new THREE.Group();
      g.position.set(rx, ry, rz); g.rotation.y = rotY;
      for (const [bx, bz, bw, bh, bd] of [
        [-2.2, 0, 0.55, 2.6, 4.8], [2.2, 0, 0.55, 1.9, 4.2], [0, -2.1, 4.6, 3.1, 0.55],
      ]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), this.burntWoodMat);
        wall.position.set(bx, bh * 0.45, bz);
        wall.castShadow = !this.isSoftware;
        g.add(wall);
      }
      for (let i = 0; i < 6; i++) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 3.8), this.burntWoodMat);
        beam.position.set((i - 2.5) * 0.65, 0.35 + (i % 2) * 0.2, 0.4);
        beam.rotation.set(0.18, i * 0.55, 0.25);
        g.add(beam);
      }
      this.scene.add(g);
    };

    const buildPalisadeRun = (x0: number, z0: number, x1: number, z1: number, count: number) => {
      const stakeGeo = new THREE.CylinderGeometry(0.12, 0.24, 3.1, 5);
      const railGeo = new THREE.BoxGeometry((Math.hypot(x1 - x0, z1 - z0) / Math.max(1, count - 1)) * 1.15, 0.24, 0.2);
      for (let i = 0; i < count; i++) {
        const t = count > 1 ? i / (count - 1) : 0;
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        const py = this.heightAt(px, pz);
        const stake = new THREE.Mesh(stakeGeo, this.woodMat);
        stake.position.set(px, py + 1.35, pz);
        stake.castShadow = !this.isSoftware;
        stake.rotation.z = Math.sin(i * 1.7) * 0.06;
        this.scene.add(stake);
        if (i < count - 1) {
          const nx = x0 + (x1 - x0) * ((i + 1) / (count - 1));
          const nz = z0 + (z1 - z0) * ((i + 1) / (count - 1));
          const rail = new THREE.Mesh(railGeo, this.darkWoodMat);
          rail.position.set((px + nx) * 0.5, py + 1.1, (pz + nz) * 0.5);
          rail.rotation.y = -Math.atan2(nz - pz, nx - px);
          this.scene.add(rail);
        }
      }
      this.disposables.push(stakeGeo, railGeo);
    };

    if (!battle.isSiege) {
      buildCottage(-46, -12, 0.52, 1.2);
      buildCottage(48, 18, -2.55, 1.15);
      buildCottage(-58, 36, 0.18, 1.0);
      buildSupplyCart(-41, -6, 0.85);
      buildSupplyCart(42, 24, -1.9);
      buildHaystack(-52, -16, 1.15);
      buildHaystack(-54.5, -13.5, 0.82);
      buildHaystack(54, 15, 1.1);
      buildWayshrine(-24, 34);
      buildPalisadeRun(-56, 30, -34, 42, 10);
      buildPalisadeRun(34, -36, 56, -24, 10);
    } else {
      buildCottage(-68, 24, 0.35, 1.18);
      buildCottage(68, 28, -0.4, 1.12);
      buildSupplyCart(-62, 30, 0.42);
      buildSupplyCart(62, 34, -0.6);
      buildHaystack(-74, 21, 1.05);
      buildHaystack(74, 25, 0.96);
      buildWayshrine(0, 56);
      buildBurntRuin(-26, -6, 0.32);
      buildBurntRuin(28, -4, -0.25);
      buildBurntRuin(-14, 24, 0.18);
      buildPalisadeRun(-66, 44, -40, 48, 12);
      buildPalisadeRun(40, 48, 66, 44, 12);
      // Palisade wing defenses just like Screenshot 3!
      buildPalisadeRun(-72, -16, -64, -38, 10);
      buildPalisadeRun(72, -16, 64, -38, 10);
    }

    // Continuous Multi-Layer Sculpted Alpine Ridge Rings (replaces repeating cone party-hats!)
    const buildMountainRing = (innerR: number, outerR: number, baseH: number, maxH: number, segs: number, far: boolean) => {
      const rGeo = new THREE.BufferGeometry();
      const verts: number[] = [];
      const cols: number[] = [];
      const indices: number[] = [];
      const mc = new THREE.Color();
      const radialSteps = 5; // inner meadow foot -> shoulder -> jagged crest -> upper back -> outer slope
      for (let i = 0; i <= segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const crestWave =
          Math.sin(ang * 5.0 + 0.4) * 0.34 +
          Math.sin(ang * 11.0 + 1.8) * 0.24 +
          Math.cos(ang * 19.0 - 0.7) * 0.16 +
          Math.sin(ang * 31.0) * 0.09 +
          Math.cos(ang * 43.0 + 1.1) * 0.05;
        const crestH = baseH + Math.max(0.08, 0.56 + crestWave) * maxH;
        const shoulderWave = 0.44 + Math.sin(ang * 17.0 + 0.9) * 0.14;
        const midR = innerR + (outerR - innerR) * (0.48 + Math.sin(ang * 9.0) * 0.08);
        const shoulderR = innerR + (midR - innerR) * 0.52;
        const backR = midR + (outerR - midR) * 0.48;
        for (let r = 0; r < radialSteps; r++) {
          const rad = r === 0 ? innerR : r === 1 ? shoulderR : r === 2 ? midR : r === 3 ? backR : outerR;
          const y = r === 0 ? -4.5 : r === 1 ? crestH * shoulderWave : r === 2 ? crestH : r === 3 ? crestH * 0.52 : -5.5;
          verts.push(cosA * rad, y, sinA * rad);
          const normH = Math.max(0, Math.min(1, y / Math.max(1, baseH + maxH * 0.9)));
          const sunRim = 0.90 + 0.14 * Math.cos(ang - 0.42);
          if (battle.biome === 'arid') {
            mc.setHex(normH > 0.66 ? 0xe0c492 : normH > 0.30 ? 0xad895c : 0x856842);
          } else if (far) {
            mc.setHex(normH > 0.60 ? 0xeef4fa : normH > 0.28 ? 0x8c9cae : 0x566866);
          } else {
            mc.setHex(normH > 0.64 ? 0xe5eef6 : normH > 0.30 ? 0x67726e : 0x42523d);
          }
          mc.multiplyScalar(sunRim);
          cols.push(mc.r, mc.g, mc.b);
        }
      }
      for (let i = 0; i < segs; i++) {
        for (let r = 0; r < radialSteps - 1; r++) {
          const a = i * radialSteps + r;
          const b = a + radialSteps;
          const c = b + 1;
          const d = a + 1;
          indices.push(a, b, d, b, c, d);
        }
      }
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      rGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      rGeo.setIndex(indices);
      rGeo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: far ? 0.99 : 0.95,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(rGeo, mat);
      this.scene.add(mesh);
      this.disposables.push(rGeo, mat);
    };
    buildMountainRing(168, 255, 8, 42, 96, false);
    buildMountainRing(218, 325, 18, 72, 96, true);
  }

  private buildWarCamp(state: GameState, battle: ActiveBattle) {
    const att = state.factions[battle.attackerFactionId];
    const tentTex = createTentStripeTex(att.color);
    const tentMat = new THREE.MeshStandardMaterial({ map: tentTex, roughness: 0.85, side: THREE.DoubleSide });
    const canvasMat = new THREE.MeshStandardMaterial({ color: 0xe6dac0, roughness: 0.9 });
    this.disposables.push(tentTex, tentMat, canvasMat);

    const campSpots: Array<[number, number, boolean]> = [
      [-28, 72, true], [28, 72, true], [-42, 68, false], [42, 68, false],
      [-14, 78, false], [14, 78, false], [-54, 74, false], [54, 74, false],
      [-22, 64, false], [22, 64, false], [0, 82, true],
    ];
    const ropeMat = new THREE.MeshBasicMaterial({ color: 0x5c4a32 });
    const apronMat = new THREE.MeshStandardMaterial({ color: 0x4f402b, roughness: 0.98 });
    const barrelGeo = new THREE.CylinderGeometry(0.42, 0.38, 1.05, 8);
    const hoopGeo = new THREE.TorusGeometry(0.41, 0.032, 5, 10);
    hoopGeo.rotateX(Math.PI / 2);
    const crateGeo = new THREE.BoxGeometry(1.15, 0.9, 0.95);
    const stoneRingGeo = new THREE.DodecahedronGeometry(0.32, 0);
    const spearGeo = new THREE.CylinderGeometry(0.035, 0.04, 3.1, 5);
    const ropeGeo = new THREE.CylinderGeometry(0.025, 0.025, 1, 4);
    this.disposables.push(ropeMat, apronMat, barrelGeo, hoopGeo, crateGeo, stoneRingGeo, spearGeo, ropeGeo);

    for (const [cx, cz, royal] of campSpots) {
      const cy = this.heightAt(cx, cz);
      const grp = new THREE.Group();
      grp.position.set(cx, cy, cz);
      const r = royal ? 3.8 : 2.5;
      const h = royal ? 4.1 : 2.6;
      const apron = new THREE.Mesh(new THREE.CircleGeometry(r * 1.38, 12), apronMat);
      apron.rotation.x = -Math.PI / 2; apron.position.y = 0.04;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.96, r, 1.55, royal ? 8 : 6), royal ? tentMat : canvasMat);
      base.position.y = 0.77; base.castShadow = !this.isSoftware; base.receiveShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(r * 1.05, h, royal ? 8 : 6), royal ? tentMat : canvasMat);
      roof.position.y = 1.55 + h * 0.5; roof.castShadow = !this.isSoftware;
      // Dark interior entrance flap + awning overhang facing the battlefield (-Z)
      const door = new THREE.Mesh(new THREE.BoxGeometry(r * 0.42, 1.35, 0.14), this.darkWoodMat);
      door.position.set(0, 0.68, -r * 0.95);
      const awning = new THREE.Mesh(new THREE.BoxGeometry(r * 0.56, 0.08, 1.15), royal ? tentMat : canvasMat);
      awning.position.set(0, 1.48, -r * 0.95 - 0.52); awning.rotation.x = 0.18;
      grp.add(apron, base, roof, door, awning);
      // Tensioned guy-ropes & ground pegs anchoring the pavilion eaves
      const guyCount = royal ? 6 : 4;
      for (let g = 0; g < guyCount; g++) {
        const ang = (g / guyCount) * Math.PI * 2 + 0.4;
        const pegR = r * 1.32;
        const dx = Math.cos(ang) * (pegR - r * 0.96);
        const dz = Math.sin(ang) * (pegR - r * 0.96);
        const len = Math.hypot(dx, 1.55, dz);
        const rope = new THREE.Mesh(ropeGeo, ropeMat);
        rope.scale.set(1, len, 1);
        rope.position.set(Math.cos(ang) * (r * 0.96 + pegR) * 0.5, 0.78, Math.sin(ang) * (r * 0.96 + pegR) * 0.5);
        rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-dx, 1.55, -dz).normalize());
        const peg = new THREE.Mesh(stoneRingGeo, this.darkWoodMat);
        peg.position.set(Math.cos(ang) * pegR, 0.12, Math.sin(ang) * pegR);
        peg.scale.set(0.32, 0.75, 0.32);
        grp.add(rope, peg);
      }
      if (royal) {
        const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.8, 5), this.goldMat);
        finial.position.y = 1.55 + h + 1.2;
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), this.goldMat);
        orb.position.y = 1.55 + h + 2.65;
        const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.35, 6), this.goldMat);
        crossBar.rotation.z = Math.PI / 2; crossBar.position.y = 1.55 + h + 2.22;
        const warmDoorGlow = new THREE.Mesh(new THREE.PlaneGeometry(r * 0.44, 1.25), new THREE.MeshBasicMaterial({ color: 0xf4a846, transparent: true, opacity: 0.42 }));
        warmDoorGlow.position.set(0, 0.65, -r * 0.96 - 0.06); warmDoorGlow.rotation.y = Math.PI;
        const eavesRing = new THREE.Mesh(new THREE.TorusGeometry(r * 1.03, 0.065, 5, 16), this.goldMat);
        eavesRing.rotation.x = Math.PI / 2; eavesRing.position.y = 1.56;
        grp.add(finial, orb, crossBar, warmDoorGlow, eavesRing);
        this.registerAnimatedFlag(grp, 2.9, 1.35, 0, 1.55 + h + 2.0, 0, this.getClothMat(state, att.id), cx * 0.2, 0.24);
      }
      // Leaning painted round camp shield & ground contact AO pad
      const campAo = new THREE.Mesh(new THREE.CircleGeometry(r * 1.22, 12), this.footAoMat);
      campAo.rotation.x = -Math.PI / 2; campAo.position.y = 0.05;
      grp.add(campAo);
      this.scene.add(grp);
    }

    // Supply barrel clusters, bound crates & wooden weapon racks beside campfires
    for (const [sx, sz] of [[-12, 68], [12, 68], [-34, 70], [34, 70]]) {
      const sy = this.heightAt(sx, sz);
      const sg = new THREE.Group();
      sg.position.set(sx, sy, sz);
      const crate = new THREE.Mesh(crateGeo, this.darkWoodMat);
      crate.position.set(0, 0.45, 0); crate.rotation.y = sx * 0.12; crate.castShadow = !this.isSoftware;
      const b1 = new THREE.Mesh(barrelGeo, this.woodMat); b1.position.set(1.05, 0.52, 0.25); b1.castShadow = !this.isSoftware;
      const h1 = new THREE.Mesh(hoopGeo, this.ironMat); h1.position.set(1.05, 0.80, 0.25);
      const b2 = new THREE.Mesh(barrelGeo, this.woodMat); b2.position.set(0.85, 0.52, -0.68);
      // Weapon rack crossbar with 3 upright leaning spears
      const rackL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.45, 0.12), this.darkWoodMat); rackL.position.set(-1.3, 0.72, 0);
      const rackR = rackL.clone(); rackR.position.x = -0.35;
      const rackBar = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.10, 0.10), this.darkWoodMat); rackBar.position.set(-0.82, 1.25, 0);
      const sackMat = new THREE.MeshStandardMaterial({ color: 0xc8b48e, roughness: 0.94 });
      const sack = new THREE.Mesh(new THREE.SphereGeometry(0.42, 7, 5), sackMat);
      sack.scale.set(1.25, 0.72, 0.9); sack.position.set(0.0, 1.05, 0.0);
      sg.add(crate, b1, h1, b2, sack, rackL, rackR, rackBar);
      const spearTipGeo = new THREE.ConeGeometry(0.068, 0.34, 4);
      for (const px of [-1.1, -0.82, -0.54]) {
        const sp = new THREE.Mesh(spearGeo, this.woodMat);
        sp.position.set(px, 1.45, 0.15); sp.rotation.x = -0.14;
        const stTip = new THREE.Mesh(spearTipGeo, this.brightSteelMat);
        stTip.position.set(0, 1.68, 0);
        sp.add(stTip);
        sg.add(sp);
      }
      this.disposables.push(sackMat, spearTipGeo);
      this.scene.add(sg);
    }

    if (battle.isSiege) {
      const mantGeo = new THREE.BoxGeometry(4.4, 2.4, 0.45);
      const braceGeo = new THREE.BoxGeometry(4.5, 0.18, 0.52);
      const stakeGeo = new THREE.CylinderGeometry(0.06, 0.12, 2.8, 5);
      const bermGeo = new THREE.BoxGeometry(4.6, 0.55, 1.3);
      for (const mx of [-26, -18, -10, 10, 18, 26, -34, 34]) {
        const mz = 22 + (Math.abs(mx) > 20 ? 6 : 0);
        const my = this.heightAt(mx, mz);
        const berm = new THREE.Mesh(bermGeo, apronMat);
        berm.position.set(mx, my + 0.18, mz - 1.45);
        const shield = new THREE.Mesh(mantGeo, this.woodMat);
        shield.position.set(mx, my + 1.15, mz);
        shield.rotation.x = 0.16;
        shield.castShadow = !this.isSoftware;
        const ironTop = new THREE.Mesh(braceGeo, this.ironMat);
        ironTop.position.set(mx, my + 2.02, mz + 0.14); ironTop.rotation.x = 0.16;
        const ironBot = new THREE.Mesh(braceGeo, this.ironMat);
        ironBot.position.set(mx, my + 0.42, mz - 0.12); ironBot.rotation.x = 0.16;
        // Rear diagonal bracing struts & iron arrow-slit rim on each siege mantlet
        const strutL = new THREE.Mesh(stakeGeo, this.darkWoodMat);
        strutL.position.set(mx - 1.65, my + 0.92, mz + 0.85); strutL.rotation.x = 0.65;
        const strutR = strutL.clone(); strutR.position.x = mx + 1.65;
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.28, 0.52), this.burntWoodMat);
        slit.position.set(mx, my + 1.48, mz + 0.04); slit.rotation.x = 0.16;
        this.scene.add(berm, shield, ironTop, ironBot, strutL, strutR, slit);
        // Angled sharpened wooden siege stakes flanking each mantlet
        for (const ox of [-1.5, 0, 1.5]) {
          const stk = new THREE.Mesh(stakeGeo, this.darkWoodMat);
          stk.position.set(mx + ox, my + 0.9, mz - 1.55);
          stk.rotation.x = -0.62;
          stk.castShadow = !this.isSoftware;
          this.scene.add(stk);
        }
      }
      this.disposables.push(mantGeo, braceGeo, stakeGeo, bermGeo);
    }
    for (const fx of [-20, 0, 20]) {
      const fz = 69;
      const fy = this.heightAt(fx, fz);
      const logs = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.95, 0.38, 7), this.darkWoodMat);
      logs.position.set(fx, fy + 0.18, fz);
      // Ring of fieldstones encircling every campfire
      for (let rs = 0; rs < 8; rs++) {
        const ra = (rs / 8) * Math.PI * 2;
        const st = new THREE.Mesh(stoneRingGeo, this.rubbleStoneMat);
        st.position.set(fx + Math.cos(ra) * 1.05, fy + 0.18, fz + Math.sin(ra) * 1.05);
        st.scale.set(1.1, 0.72, 0.95);
        this.scene.add(st);
      }
      // Tripod iron frame + suspended cooking cauldron over the fire!
      for (let ti = 0; ti < 3; ti++) {
        const ta = (ti / 3) * Math.PI * 2 + 0.3;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.75, 5), this.ironMat);
        leg.position.set(fx + Math.cos(ta) * 0.62, fy + 1.15, fz + Math.sin(ta) * 0.62);
        leg.rotation.set(Math.sin(ta) * 0.36, 0, -Math.cos(ta) * 0.36);
        this.scene.add(leg);
      }
      const pot = new THREE.Mesh(new THREE.SphereGeometry(0.46, 9, 7), this.darkSteelMat);
      pot.position.set(fx, fy + 1.38, fz); pot.scale.set(1, 0.78, 1);
      const chainLink = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.92, 5), this.ironMat);
      chainLink.position.set(fx, fy + 1.98, fz);
      const emberBed = new THREE.Mesh(new THREE.CircleGeometry(0.88, 10), new THREE.MeshBasicMaterial({ color: 0xd9480f, transparent: true, opacity: 0.78 }));
      emberBed.rotation.x = -Math.PI / 2; emberBed.position.set(fx, fy + 0.08, fz);
      const benchL = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.34, 0.46), this.darkWoodMat);
      benchL.position.set(fx - 2.3, fy + 0.34, fz); benchL.rotation.y = Math.PI * 0.48;
      const benchR = benchL.clone(); benchR.position.set(fx + 2.3, fy + 0.34, fz); benchR.rotation.y = -Math.PI * 0.48;
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.45, 6), new THREE.MeshBasicMaterial({ color: 0xff9b28 }));
      flame.position.set(fx, fy + 0.86, fz);
      this.fireCones.push(flame);
      this.scene.add(logs, pot, chainLink, emberBed, benchL, benchR, flame);
      if (!this.isSoftware && !this.isMobile) {
        const cl = new THREE.PointLight(0xff8e2a, 2.4, 24);
        cl.position.set(fx, fy + 2.2, fz);
        this.scene.add(cl);
        this.brazierLights.push(cl);
      }
    }
  }

  private registerAnimatedFlag(
    parent: THREE.Object3D,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    phase: number,
    amp = 0.28
  ): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(w, h, 8, 2);
    geo.translate(w * 0.5, 0, 0);
    const pos = geo.attributes.position;
    const baseX = new Float32Array(pos.count);
    const baseY = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      baseX[i] = pos.getX(i); baseY[i] = pos.getY(i);
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    this.animatedFlags.push({ mesh, baseX, baseY, width: w, phase, amp });
    this.disposables.push(geo);
    return mesh;
  }

  // ---------- Distinct Medieval II Field Battle Map Landmarks (River/Bridge/Fords, Oasis, Coast) ----------
  private buildMapLandmarks(battle: ActiveBattle) {
    if (!battle.river && !battle.oasis && !battle.coastSide) return;
    this.waterTex = createMoatWaterTex(false);
    this.waterNormTex = createWaterNormalTex();
    const waterMat = this.isMobile
      ? new THREE.MeshStandardMaterial({
          map: this.waterTex,
          normalMap: this.waterNormTex,
          normalScale: new THREE.Vector2(1.15, 1.15),
          color: battle.oasis ? 0x2ec4cc : 0x2c8fb8,
          roughness: 0.14,
          metalness: 0.38,
          envMapIntensity: 1.5,
          transparent: true,
          opacity: 0.92,
        })
      : new THREE.MeshPhysicalMaterial({
          map: this.waterTex,
          normalMap: this.waterNormTex,
          normalScale: new THREE.Vector2(1.38, 1.38),
          color: battle.oasis ? 0x2ec4cc : 0x2c8fb8,
          roughness: 0.06,
          metalness: 0.45,
          clearcoat: 1.0,
          clearcoatRoughness: 0.06,
          ior: 1.333,
          reflectivity: 0.96,
          envMapIntensity: 1.85,
          transparent: true,
          opacity: 0.92,
        });
    waterMat.customProgramCacheKey = () => 'water-caustic-v1';
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.grassUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWaterWorld;')
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWaterWorld;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 wp = vWaterWorld.xz;
          float c1 = sin(wp.x * 0.42 + uTime * 1.45 + cos(wp.y * 0.34 - uTime * 0.9));
          float c2 = cos(wp.y * 0.51 - uTime * 1.18 + sin(wp.x * 0.38 + uTime * 0.8));
          float caustic = smoothstep(0.35, 1.0, c1 * 0.55 + c2 * 0.55);
          float sparkle = pow(max(0.0001, sin(wp.x * 2.1 + uTime * 2.6) * cos(wp.y * 2.4 - uTime * 2.2)), 10.0);
          diffuseColor.rgb = mix(diffuseColor.rgb * 0.82, diffuseColor.rgb * vec3(1.18, 1.34, 1.30), caustic * 0.55);
          diffuseColor.rgb += vec3(1.0, 0.92, 0.72) * sparkle * 0.46;`
        );
    };
    const foamMat = new THREE.MeshBasicMaterial({ color: 0xecf8fc, transparent: true, opacity: 0.56 });
    this.disposables.push(this.waterTex, this.waterNormTex, waterMat, foamMat);

    // 1. River Crossing Map with 3-Arch Stone Bridge & Shallow Pebbly Fords
    if (battle.river) {
      const rz = battleToWorldZ(battle.river.y);
      const rw = battle.river.halfWidth * 2 * WORLD_SCALE;
      const riverMesh = new THREE.Mesh(new THREE.PlaneGeometry(360, rw + 1.5), waterMat);
      riverMesh.rotation.x = -Math.PI / 2;
      riverMesh.position.set(0, -0.18, rz);
      riverMesh.receiveShadow = true;
      this.scene.add(riverMesh);

      // Stone shoreline bank curbs & pebble bars
      for (const s of [-1, 1]) {
        const edge = new THREE.Mesh(new THREE.PlaneGeometry(360, 0.95), foamMat);
        edge.rotation.x = -Math.PI / 2;
        edge.position.set(0, -0.14, rz + s * (rw * 0.46));
        this.scene.add(edge);
      }

      // Monumental 3-Arch Medieval Stone Bridge at bridgeX with cutwaters & flickering lantern piers
      const bx = battleToWorldX(battle.river.bridgeX);
      const bw = Math.max(12, battle.river.bridgeHalfW * 1.4 * WORLD_SCALE);
      const bd = rw + 7.5;
      const bridgeGrp = new THREE.Group();
      bridgeGrp.position.set(bx, 0, rz);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(bw, 1.35, bd), this.stoneMat);
      deck.position.set(0, 1.15, 0);
      deck.castShadow = !this.isSoftware;
      deck.receiveShadow = true;
      bridgeGrp.add(deck);
      const brazierBowlGeo = new THREE.CylinderGeometry(0.42, 0.28, 0.36, 7);
      const brazierFlameGeo = new THREE.ConeGeometry(0.32, 0.88, 6);
      const brazierFlameMat = new THREE.MeshBasicMaterial({ color: 0xff9d2e });
      for (const sx of [-bw * 0.5 + 0.45, bw * 0.5 - 0.45]) {
        const para = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.65, bd), this.darkStoneMat);
        para.position.set(sx, 2.35, 0);
        para.castShadow = !this.isSoftware;
        bridgeGrp.add(para);
        for (const endZ of [-bd * 0.5, bd * 0.5]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(1.45, 3.1, 1.45), this.stoneMat);
          post.position.set(sx, 2.45, endZ);
          const cap = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.32, 1.75), this.darkStoneMat);
          cap.position.set(sx, 4.12, endZ);
          const bowl = new THREE.Mesh(brazierBowlGeo, this.ironMat);
          bowl.position.set(sx, 4.46, endZ);
          const flame = new THREE.Mesh(brazierFlameGeo, brazierFlameMat);
          flame.position.set(sx, 4.98, endZ);
          this.fireCones.push(flame);
          bridgeGrp.add(post, cap, bowl, flame);
        }
      }
      // Stone bridge piers with triangular beveled cutwater prows & vaulted side arch rings
      const cutGeo = new THREE.CylinderGeometry(0.95, 1.15, 2.6, 3);
      const archGeo = new THREE.TorusGeometry(Math.max(1.2, rw * 0.14), 0.32, 6, 12, Math.PI);
      archGeo.rotateY(Math.PI / 2);
      for (const pz of [-rw * 0.34, 0, rw * 0.34]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(bw + 1.4, 2.6, 2.1), this.darkStoneMat);
        pier.position.set(0, -0.15, pz);
        bridgeGrp.add(pier);
        for (const cx of [-bw * 0.5 - 1.15, bw * 0.5 + 1.15]) {
          const cut = new THREE.Mesh(cutGeo, this.stoneMat);
          cut.position.set(cx, -0.15, pz);
          cut.rotation.y = cx < 0 ? Math.PI : 0;
          bridgeGrp.add(cut);
        }
      }
      for (const az of [-rw * 0.17, rw * 0.17]) {
        for (const ax of [-bw * 0.5 + 0.05, bw * 0.5 - 0.05]) {
          const arch = new THREE.Mesh(archGeo, this.stoneMat);
          arch.position.set(ax, -0.18, az);
          bridgeGrp.add(arch);
        }
      }
      this.disposables.push(brazierBowlGeo, brazierFlameGeo, brazierFlameMat, cutGeo, archGeo);
      this.scene.add(bridgeGrp);

      // Shallow Pebbly Stepping Fords flanking the stone bridge
      const pebbleGeo = new THREE.DodecahedronGeometry(0.65, 0);
      for (const fxB of battle.river.fordXs) {
        const fx = battleToWorldX(fxB);
        const fw = Math.max(8, battle.river.fordHalfW * 1.4 * WORLD_SCALE);
        const shoal = new THREE.Mesh(new THREE.PlaneGeometry(fw, rw * 0.92), this.rawhideMat);
        shoal.rotation.x = -Math.PI / 2;
        shoal.position.set(fx, -0.22, rz);
        this.scene.add(shoal);
        for (let k = 0; k < 14; k++) {
          const stone = new THREE.Mesh(pebbleGeo, this.rubbleStoneMat);
          stone.position.set(fx + ((k % 5) - 2) * (fw * 0.19), -0.1, rz + (Math.floor(k / 5) - 1) * (rw * 0.25));
          stone.scale.set(1.2, 0.45, 1.1);
          this.scene.add(stone);
        }
      }
      this.disposables.push(pebbleGeo);
    }

    // 2. Desert Oasis Pool with Sandstone Rim & Shoreline Stones
    if (battle.oasis) {
      const ox = battleToWorldX(battle.oasis.x);
      const oz = battleToWorldZ(battle.oasis.y);
      const or = battle.oasis.radius * WORLD_SCALE;
      const pool = new THREE.Mesh(new THREE.CircleGeometry(or, 40), waterMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(ox, -0.18, oz);
      pool.receiveShadow = true;
      const rim = new THREE.Mesh(new THREE.RingGeometry(or - 0.5, or + 2.4, 40), this.rawhideMat);
      rim.rotation.x = -Math.PI / 2;
      rim.position.set(ox, -0.06, oz);
      this.scene.add(pool, rim);
      // Sculpted curving oasis date palms with arching frond crowns & date clusters
      const segGeo = new THREE.CylinderGeometry(0.24, 0.30, 1.05, 7);
      const frondGeo = new THREE.BoxGeometry(0.46, 0.08, 3.25);
      frondGeo.translate(0, 0, 1.55);
      const dateGeo = new THREE.SphereGeometry(0.20, 6, 5);
      const palmMat = new THREE.MeshStandardMaterial({ color: 0x3b6e2c, roughness: 0.82 });
      const dateMat = new THREE.MeshStandardMaterial({ color: 0xa45f1c, roughness: 0.72 });
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.3;
        const px = ox + Math.cos(ang) * (or + 2.8);
        const pz = oz + Math.sin(ang) * (or + 2.8);
        const py = this.heightAt(px, pz);
        const pGrp = new THREE.Group();
        pGrp.position.set(px, py, pz);
        const leanX = Math.cos(ang) * 0.12;
        const leanZ = Math.sin(ang) * 0.12;
        let cx = 0; let cy = 0; let cz = 0;
        for (let s = 0; s < 6; s++) {
          const seg = new THREE.Mesh(segGeo, this.woodMat);
          const sc = 1.0 - s * 0.08;
          seg.scale.set(sc, 1, sc);
          seg.position.set(cx, cy + 0.48, cz);
          seg.rotation.set(leanZ * (s + 1) * 0.55, 0, -leanX * (s + 1) * 0.55);
          seg.castShadow = !this.isSoftware;
          pGrp.add(seg);
          cx += leanX * (s * 0.45 + 0.6);
          cy += 0.90;
          cz += leanZ * (s * 0.45 + 0.6);
        }
        const crown = new THREE.Group();
        crown.position.set(cx, cy + 0.25, cz);
        for (let f = 0; f < 7; f++) {
          const fa = (f / 7) * Math.PI * 2 + i * 0.35;
          const frond = new THREE.Mesh(frondGeo, palmMat);
          frond.rotation.order = 'YXZ';
          frond.rotation.y = fa;
          frond.rotation.x = 0.48 + (f % 2) * 0.16;
          frond.castShadow = !this.isSoftware;
          crown.add(frond);
        }
        for (let d = 0; d < 3; d++) {
          const da = (d / 3) * Math.PI * 2;
          const dt = new THREE.Mesh(dateGeo, dateMat);
          dt.position.set(Math.cos(da) * 0.32, -0.35, Math.sin(da) * 0.32);
          crown.add(dt);
        }
        pGrp.add(crown);
        this.scene.add(pGrp);
      }
      this.disposables.push(segGeo, frondGeo, dateGeo, palmMat, dateMat);
    }

    // 3. Coastal Cliff Shoreline, Jagged Sea-Stacks & Open Sea
    if (battle.coastSide) {
      const side = battle.coastSide === 'west' ? -1 : 1;
      const seaW = 190;
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(seaW, 440), waterMat);
      sea.rotation.x = -Math.PI / 2;
      sea.position.set(side * (44 + seaW * 0.5 - 4), -0.35, 0);
      this.scene.add(sea);
      const surf = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 440), foamMat);
      surf.rotation.x = -Math.PI / 2;
      surf.position.set(side * 44.5, -0.3, 0);
      this.scene.add(surf);
      const stackGeo = new THREE.DodecahedronGeometry(3.2, 0);
      for (const [sz, scX, scY, offX] of [[-78, 1.4, 2.2, 16], [-32, 0.9, 1.5, 9], [18, 1.7, 2.8, 22], [68, 1.1, 1.9, 13], [112, 1.6, 2.5, 25]]) {
        const rock = new THREE.Mesh(stackGeo, this.darkStoneMat);
        rock.position.set(side * (48 + offX), scY * 1.4 - 0.8, sz);
        rock.scale.set(scX, scY, scX * 0.85);
        rock.rotation.set(sz * 0.04, sz * 0.11, sz * 0.02);
        rock.castShadow = !this.isSoftware;
        this.scene.add(rock);
        const rFoam = new THREE.Mesh(new THREE.RingGeometry(scX * 3.1, scX * 4.2, 14), foamMat);
        rFoam.rotation.x = -Math.PI / 2;
        rFoam.position.set(rock.position.x, -0.28, sz);
        this.scene.add(rFoam);
      }
      this.disposables.push(stackGeo);
    }
  }

  // ---------- Enclosed 4-Sided Square Walled Medieval Settlement (Medieval II Style!) ----------
  private buildFortress(state: GameState, battle: ActiveBattle) {
    if (!battle.wallSections) return;
    const defId = battle.defenderFactionId;
    const defBannerMat = this.getClothMat(state, defId);
    const trimBandMat = this.getTrimBandMat(state, defId);
    const roofColorHex = battle.culture === 'islamic' ? 0xc2935c : battle.culture === 'byzantine' ? 0x9e4b38 : battle.isCastleSiege ? 0x334154 : 0x7c3e26;
    const roofTex = createRoofTileTextures(roofColorHex);
    roofTex.albedo.anisotropy = this.maxAniso;
    roofTex.normal.anisotropy = this.maxAniso;
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofTex.albedo,
      normalMap: roofTex.normal,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughness: 0.72,
      metalness: 0.04,
    });
    const domeGoldMat = new THREE.MeshStandardMaterial({ color: 0xd9ad42, metalness: 0.88, roughness: 0.2 });
    const plasterTex = createPlasterTex();
    const plasterNorm = createPlasterNormalTex();
    plasterTex.anisotropy = this.maxAniso;
    const plasterMat = new THREE.MeshStandardMaterial({
      map: plasterTex,
      normalMap: plasterNorm,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 0.88,
    });
    this.moatTex = createMoatWaterTex(battle.biome === 'arid');
    this.moatNormTex = createWaterNormalTex();
    const moatMat = new THREE.MeshStandardMaterial({
      map: this.moatTex,
      normalMap: battle.biome === 'arid' ? null : this.moatNormTex,
      normalScale: new THREE.Vector2(1.15, 1.15),
      color: battle.biome === 'arid' ? 0xa38961 : 0x62c2e0,
      roughness: battle.biome === 'arid' ? 0.92 : 0.09,
      metalness: battle.biome === 'arid' ? 0.0 : 0.62,
    });
    if (battle.biome !== 'arid') {
      moatMat.customProgramCacheKey = () => 'moat-caustic-v1';
      moatMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.grassUniforms.uTime;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vMoatWorld;')
          .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvMoatWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vMoatWorld;')
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float mc = smoothstep(0.32, 0.98, sin(vMoatWorld.x * 0.55 + uTime * 1.4) * cos(vMoatWorld.z * 0.48 - uTime * 1.1) * 0.9 + 0.1);
            diffuseColor.rgb = mix(diffuseColor.rgb * 0.85, diffuseColor.rgb * vec3(1.16, 1.28, 1.25), mc * 0.48);`
          );
      };
    }
    this.disposables.push(roofTex.albedo, roofTex.normal, roofMat, domeGoldMat, plasterTex, plasterNorm, plasterMat, this.moatTex, this.moatNormTex, moatMat);

    const b = battle.settlementBuildings;
    const wallLv = Math.max(0, Math.min(4, battle.wallLevel ?? b?.walls ?? (battle.isCastleSiege ? 2 : 1)));
    const tier = Math.max(1, Math.min(4, battle.settlementTier ?? (battle.isCastleSiege ? 3 : 2)));
    const abbeyLv = Math.max(0, b?.abbey ?? 1);
    const marketLv = Math.max(0, b?.market ?? 1);
    const barracksLv = Math.max(0, b?.barracks ?? 1);
    const farmsLv = Math.max(0, b?.farms ?? 1);
    const isTimberWall = wallLv <= 0;
    const wallMat = isTimberWall ? this.woodMat : this.stoneMat;
    const wallTrimMat = isTimberWall ? this.darkWoodMat : trimBandMat;
    const wallDarkMat = isTimberWall ? this.darkWoodMat : this.darkStoneMat;

    const wallZ = battleToWorldZ(WALL_Y);
    const northWallZ = Math.min(-104, battleToWorldZ(NORTH_WALL_Y) - 18);
    const squareDepth = wallZ - northWallZ;
    const centerZ = (wallZ + northWallZ) * 0.5;
    const baseH =
      wallLv <= 0 ? 6.2
      : wallLv === 1 ? (battle.isCastleSiege ? 9.2 : 8.4)
      : wallLv === 2 ? (battle.isCastleSiege ? 12.0 : 10.6)
      : (battle.isCastleSiege ? 14.8 : 13.6);
    const wallThick = wallLv <= 0 ? 4.4 : wallLv === 1 ? 5.2 : wallLv === 2 ? 5.8 : 6.6;
    const skirtD = 5.4;
    const fullLeftX = battleToWorldX(battle.wallSections[0].x1);
    const fullRightX = battleToWorldX(battle.wallSections[battle.wallSections.length - 1].x2);
    const wallSpanW = fullRightX - fullLeftX;
    const cornerX = wallSpanW * 0.5 + 3.0;
    const hayMat = new THREE.MeshStandardMaterial({ color: 0xc9a84c, roughness: 0.96, metalness: 0.0 });
    this.disposables.push(hayMat);

    // Reusable helper: authentic arched stone voussoir doorway + twin dark-oak plank double doors + iron hinges & portcullis
    const addArchedDoubleDoor = (parent: THREE.Group, doorW: number, doorH: number, faceZ: number, dirSign: number) => {
      const safeDoorH = Math.max(4.0, doorH);
      const archR = doorW * 0.5;
      const straightH = Math.max(2.0, safeDoorH - archR);
      const outerR = archR + (isTimberWall ? 0.85 : 1.15);
      const frameShape = new THREE.Shape();
      frameShape.moveTo(-outerR, -skirtD * 0.2);
      frameShape.lineTo(-outerR, straightH);
      frameShape.absarc(0, straightH, outerR, Math.PI, 0, true);
      frameShape.lineTo(outerR, -skirtD * 0.2);
      frameShape.lineTo(archR, -skirtD * 0.2);
      frameShape.lineTo(archR, straightH);
      frameShape.absarc(0, straightH, archR, 0, Math.PI, false);
      frameShape.lineTo(-archR, -skirtD * 0.2);
      const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 1.35, bevelEnabled: false, curveSegments: 16 });
      const frameMesh = new THREE.Mesh(frameGeo, wallDarkMat);
      frameMesh.position.set(0, 0, faceZ + (dirSign > 0 ? -0.45 : -0.9));
      frameMesh.castShadow = !this.isSoftware;
      parent.add(frameMesh);
      this.disposables.push(frameGeo);

      const backShape = new THREE.Shape();
      backShape.moveTo(-archR, -skirtD * 0.2);
      backShape.lineTo(-archR, straightH);
      backShape.absarc(0, straightH, archR, Math.PI, 0, true);
      backShape.lineTo(archR, -skirtD * 0.2);
      const backGeo = new THREE.ShapeGeometry(backShape, 16);
      const backMesh = new THREE.Mesh(backGeo, this.burntWoodMat);
      backMesh.position.set(0, 0, faceZ + dirSign * 0.08);
      if (dirSign < 0) backMesh.rotation.y = Math.PI;
      parent.add(backMesh);
      this.disposables.push(backGeo);

      const leafW = archR - 0.14;
      for (const s of [-1, 1]) {
        const leafShape = new THREE.Shape();
        if (s < 0) {
          leafShape.moveTo(-archR + 0.08, -skirtD * 0.15);
          leafShape.lineTo(-archR + 0.08, straightH);
          leafShape.absarc(0, straightH, archR - 0.08, Math.PI, Math.PI * 0.52, true);
          leafShape.lineTo(-0.08, -skirtD * 0.15);
        } else {
          leafShape.moveTo(0.08, -skirtD * 0.15);
          leafShape.lineTo(0.08, straightH + archR - 0.08);
          leafShape.absarc(0, straightH, archR - 0.08, Math.PI * 0.48, 0, true);
          leafShape.lineTo(archR - 0.08, -skirtD * 0.15);
        }
        const leafGeo = new THREE.ExtrudeGeometry(leafShape, { depth: 0.42, bevelEnabled: false, curveSegments: 12 });
        const leafMesh = new THREE.Mesh(leafGeo, this.darkWoodMat);
        leafMesh.position.set(0, 0, faceZ + (dirSign > 0 ? 0.12 : -0.54));
        parent.add(leafMesh);
        this.disposables.push(leafGeo);

        for (const hy of [1.4, 3.0, Math.min(straightH + 0.2, safeDoorH - 1.8)]) {
          if (hy < 0.8) continue;
          const strap = new THREE.Mesh(new THREE.BoxGeometry(leafW * 0.88, 0.26, 0.16), this.ironMat);
          strap.position.set(s * (leafW * 0.5 + 0.06), hy, faceZ + dirSign * 0.58);
          parent.add(strap);
        }
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.065, 6, 12), this.goldMat);
        ring.position.set(s * 0.88, Math.min(2.55, safeDoorH * 0.52), faceZ + dirSign * 0.68);
        parent.add(ring);
      }

      if (!isTimberWall) {
        const barCount = Math.max(5, Math.floor(doorW / 1.15));
        for (let bi = 0; bi <= barCount; bi++) {
          const bx = -archR + 0.35 + (bi / barCount) * (doorW - 0.7);
          const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.15, safeDoorH * 0.52, 0.16), this.ironMat);
          vBar.position.set(bx, safeDoorH * 0.64, faceZ + dirSign * 0.72);
          const spike = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.48, 4), this.darkSteelMat);
          spike.rotation.x = Math.PI;
          spike.position.set(bx, safeDoorH * 0.36, faceZ + dirSign * 0.72);
          parent.add(vBar, spike);
        }
        for (let hi = 0; hi < 3; hi++) {
          const hBar = new THREE.Mesh(new THREE.BoxGeometry(doorW - 0.5, 0.14, 0.18), this.ironMat);
          hBar.position.set(0, safeDoorH * (0.44 + hi * 0.16), faceZ + dirSign * 0.74);
          parent.add(hBar);
        }
        // Carved heraldic keystone block crowning the arch apex
        const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.18, 1.56), wallDarkMat);
        keystone.position.set(0, straightH + archR + 0.52, faceZ + (dirSign > 0 ? 0.18 : -0.18));
        parent.add(keystone);
        // Twin wrought-iron sconce torches flanking the stone archway
        for (const ts of [-1, 1]) {
          const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.78), this.ironMat);
          bracket.position.set(ts * (outerR + 0.42), Math.min(3.8, straightH * 0.85), faceZ + dirSign * 0.62);
          const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.14, 0.36, 6), this.ironMat);
          cup.position.set(ts * (outerR + 0.42), Math.min(4.02, straightH * 0.85 + 0.22), faceZ + dirSign * 0.92);
          const fl = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.56, 6), new THREE.MeshBasicMaterial({ color: 0xffa634 }));
          fl.position.set(ts * (outerR + 0.42), Math.min(4.44, straightH * 0.85 + 0.64), faceZ + dirSign * 0.92);
          this.fireCones.push(fl);
          parent.add(bracket, cup, fl);
        }
      }
    };

    // Reusable helper: full twin-tower Medieval II Gatehouse used on ALL FOUR sides (South, North, East, West)!
    const addFullGatehouse = (parent: THREE.Group, gateLen: number, addPointLight: boolean, phase: number) => {
      const towerHBoost = wallLv <= 0 ? 4.4 : wallLv === 1 ? 6.0 : wallLv === 2 ? 7.8 : 9.6;
      const towerW = wallLv <= 0 ? 5.2 : wallLv >= 3 ? 7.4 : 6.6;
      const towerD = wallThick + 2.0;
      const towerH = baseH + towerHBoost;
      for (const s of [-1, 1]) {
        const tx = s * (gateLen * 0.5 - towerW * 0.36);
        const tower = new THREE.Mesh(new THREE.BoxGeometry(towerW, towerH + skirtD, towerD), wallMat);
        tower.position.set(tx, (towerH - skirtD) * 0.5, 0.2);
        tower.castShadow = !this.isSoftware;
        tower.receiveShadow = true;
        parent.add(tower);

        const band = new THREE.Mesh(new THREE.BoxGeometry(towerW + 0.32, 1.35, towerD + 0.32), wallTrimMat);
        band.position.set(tx, 2.2, 0.2);
        const collar = new THREE.Mesh(new THREE.BoxGeometry(towerW + 1.0, wallLv >= 2 ? 1.4 : 0.9, towerD + 1.0), wallDarkMat);
        collar.position.set(tx, towerH - 0.2, 0.2);
        parent.add(band, collar);

        const roofH = wallLv >= 3 ? 6.0 : wallLv === 2 ? 5.0 : 3.8;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(towerW * 0.78, roofH, 4), isTimberWall ? this.darkWoodMat : roofMat);
        cap.rotation.y = Math.PI / 4;
        cap.position.set(tx, towerH + roofH * 0.5 + 0.4, 0.2);
        cap.castShadow = !this.isSoftware;
        parent.add(cap);

        if (wallLv >= 3) {
          const finial = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), domeGoldMat);
          finial.position.set(tx, towerH + roofH + 0.45, 0.2);
          parent.add(finial);
        }

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 5.2, 6), this.woodMat);
        pole.position.set(tx, towerH + roofH + 2.8, 0.2);
        parent.add(pole);
        this.registerAnimatedFlag(parent, 3.6, 1.9, tx, towerH + roofH + 4.2, 0.2, defBannerMat, phase + s * 0.8);
      }

      // Upper bridging gate gallery with corbels/hoardings
      const galleryMat = wallLv <= 1 ? this.woodMat : wallMat;
      const archTop = new THREE.Mesh(new THREE.BoxGeometry(gateLen - 3.6, Math.max(3.0, baseH * 0.34), wallThick + 0.4), wallMat);
      archTop.position.set(0, baseH - Math.max(1.2, baseH * 0.14), 0);
      archTop.castShadow = !this.isSoftware;
      archTop.receiveShadow = true;
      const gallery = new THREE.Mesh(new THREE.BoxGeometry(gateLen - 3.2, 2.2, wallThick + 0.8), galleryMat);
      gallery.position.set(0, baseH + 1.35, 0.35);
      gallery.castShadow = !this.isSoftware;
      parent.add(archTop, gallery);

      if (wallLv >= 2) {
        for (let ci = -3; ci <= 3; ci++) {
          const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.4, 1.15), wallDarkMat);
          corbel.position.set(ci * ((gateLen - 5.2) / 6), baseH - 0.1, wallThick * 0.5 + 0.45);
          parent.add(corbel);
        }
      }

      // Proper arched double oak doors on BOTH outer (+Z) and inner (-Z) faces!
      const doorW = Math.max(5.6, gateLen - towerW * 1.4);
      const doorH = Math.max(4.4, baseH - 2.6);
      const faceOff = wallThick * 0.5 - 0.15;
      addArchedDoubleDoor(parent, doorW, doorH, faceOff, 1);
      addArchedDoubleDoor(parent, doorW, doorH, -faceOff, -1);

      // Flanking glowing iron braziers on outer gate face
      for (const s of [-1, 1]) {
        const sx = s * Math.min(gateLen * 0.5 - 3.6, doorW * 0.5 + 1.6);
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.32, 0.44, 7), this.ironMat);
        bowl.position.set(sx, Math.min(5.2, baseH * 0.56), faceOff + 1.0);
        const flame = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.2, 6), new THREE.MeshBasicMaterial({ color: 0xffa82b }));
        flame.position.set(sx, bowl.position.y + 0.72, faceOff + 1.0);
        this.fireCones.push(flame);
        parent.add(bowl, flame);
        if (addPointLight && !this.isSoftware && !this.isMobile) {
          const gl = new THREE.PointLight(0xff9b33, 2.8, 22);
          gl.position.set(sx, flame.position.y + 0.4, faceOff + 1.5);
          parent.add(gl);
          this.brazierLights.push(gl);
        }
      }
    };

    // Reusable helper: Corner Bastion Keep Tower scaled strictly to wallLv
    const addSquareBastion = (bx: number, bz: number, phase: number) => {
      const bY = this.heightAt(bx, bz);
      const bGrp = new THREE.Group();
      bGrp.position.set(bx, bY, bz);
      const size =
        wallLv <= 0 ? 7.6
        : wallLv === 1 ? 9.4
        : wallLv === 2 ? (battle.isCastleSiege ? 11.4 : 10.2)
        : (battle.isCastleSiege ? 13.4 : 12.2);
      const towerH = baseH + (wallLv <= 0 ? 4.4 : wallLv === 1 ? 6.4 : wallLv === 2 ? (battle.isCastleSiege ? 9.5 : 7.8) : (battle.isCastleSiege ? 12.2 : 10.6));
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(size + 1.4, 3.8 + skirtD, size + 1.4), wallDarkMat);
      plinth.position.y = (3.8 - skirtD) * 0.5;
      plinth.castShadow = !this.isSoftware;
      plinth.receiveShadow = true;
      const bBody = new THREE.Mesh(new THREE.BoxGeometry(size, towerH + skirtD, size), wallMat);
      bBody.position.y = (towerH - skirtD) * 0.5;
      bBody.castShadow = !this.isSoftware;
      bBody.receiveShadow = true;
      const bBand = new THREE.Mesh(new THREE.BoxGeometry(size + 0.35, 1.35, size + 0.35), wallTrimMat);
      bBand.position.y = 2.6;
      const bCollar = new THREE.Mesh(new THREE.BoxGeometry(size + 1.5, 1.3, size + 1.5), wallDarkMat);
      bCollar.position.y = towerH;
      bGrp.add(plinth, bBody, bBand, bCollar);

      if (!isTimberWall) {
        const ms = size * 0.5 + 0.42;
        for (let i = -2; i <= 2; i++) {
          const off = i * (size * 0.21);
          for (const s of [-1, 1]) {
            const mZ = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.7, 0.72), wallMat);
            mZ.position.set(off, towerH + 1.35, s * ms);
            const mX = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.7, 1.35), wallMat);
            mX.position.set(s * ms, towerH + 1.35, off);
            bGrp.add(mZ, mX);
            if (wallLv >= 2) {
              const cZ = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.05, 0.72), wallDarkMat);
              cZ.position.set(off, towerH - 0.88, s * (size * 0.5 + 0.24));
              const cX = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.05, 0.55), wallDarkMat);
              cX.position.set(s * (size * 0.5 + 0.24), towerH - 0.88, off);
              bGrp.add(cZ, cX);
            }
          }
        }
        for (const slitY of wallLv >= 3 ? [towerH * 0.36, towerH * 0.58, towerH * 0.78] : [towerH * 0.46, towerH * 0.74]) {
          for (const s of [-1, 1]) {
            for (const sideOff of [-size * 0.22, size * 0.22]) {
              const slZ = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.9, 0.18), this.ironMat);
              slZ.position.set(sideOff, slitY, s * (size * 0.5 + 0.04));
              const slX = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.9, 0.32), this.ironMat);
              slX.position.set(s * (size * 0.5 + 0.04), slitY, sideOff);
              bGrp.add(slZ, slX);
            }
          }
        }
      }
      if (bx < 0 || bz > centerZ || wallLv >= 3) {
        const bBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.35, 0.48, 8), this.ironMat);
        bBowl.position.set(0, towerH + 2.35, (bz > centerZ ? 1 : -1) * (size * 0.44));
        const bFlame = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.15, 7), new THREE.MeshBasicMaterial({ color: 0xffa030 }));
        bFlame.position.set(0, towerH + 3.0, bBowl.position.z);
        this.fireCones.push(bFlame);
        bGrp.add(bBowl, bFlame);
      }
      const roofH = wallLv >= 3 ? 7.4 : wallLv === 2 ? 5.8 : 4.2;
      const bRoof = new THREE.Mesh(new THREE.ConeGeometry(size * 0.72, roofH, 4), isTimberWall ? this.darkWoodMat : roofMat);
      bRoof.rotation.y = Math.PI / 4;
      bRoof.position.y = towerH + roofH * 0.5 + 1.5;
      bRoof.castShadow = !this.isSoftware;
      bGrp.add(bRoof);
      if (wallLv >= 3) {
        const finial = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), domeGoldMat);
        finial.position.y = towerH + roofH + 1.6;
        bGrp.add(finial);
      }
      const bPole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5.6, 6), this.woodMat);
      bPole.position.set(0, towerH + roofH + 3.8, 0);
      bGrp.add(bPole);
      this.registerAnimatedFlag(bGrp, 4.2, 2.2, 0, towerH + roofH + 5.2, 0, defBannerMat, phase);
      this.scene.add(bGrp);
    };

    // 0. Moat/Ditch + Causeway Bridge along South front wall (dry earth ditch at Lv 0-1, stone-lined shimmering water moat at Lv 2+)
    const moatZ = wallZ + 7.6;
    const moatW = wallLv >= 3 ? 10.6 : wallLv === 2 ? 8.8 : 6.2;
    const ditchMat = new THREE.MeshStandardMaterial({ color: 0x5d4c37, roughness: 0.96, metalness: 0.0 });
    this.disposables.push(ditchMat);
    const moatMesh = new THREE.Mesh(new THREE.PlaneGeometry(wallSpanW + 24, moatW), wallLv >= 2 ? moatMat : ditchMat);
    moatMesh.rotation.x = -Math.PI / 2;
    moatMesh.position.set(0, wallLv >= 2 ? 0.24 : 0.08, moatZ);
    moatMesh.receiveShadow = true;
    this.scene.add(moatMesh);
    if (wallLv >= 2) {
      for (const szOff of [-moatW * 0.52, moatW * 0.52]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW + 25, 1.9, 1.05), this.darkStoneMat);
        curb.position.set(0, -0.45, moatZ + szOff);
        curb.receiveShadow = true;
        this.scene.add(curb);
      }
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(11.5, 2.2, moatW + 3.4), wallMat);
    bridge.position.set(0, -0.25, moatZ);
    bridge.receiveShadow = true;
    this.scene.add(bridge);
    for (const sx of [-5.5, 5.5]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.65, wallLv >= 2 ? 1.45 : 0.95, moatW + 3.4), wallDarkMat);
      parapet.position.set(sx, wallLv >= 2 ? 1.35 : 1.05, moatZ);
      parapet.castShadow = !this.isSoftware;
      this.scene.add(parapet);
    }

    // 1. South Front Siege Curtain Walls + Gatehouse #1 (Main South) + Jagged Breach Rubble
    this.wallSectionMeta = [];
    for (const ws of battle.wallSections) {
      const wx1 = battleToWorldX(ws.x1);
      const wx2 = battleToWorldX(ws.x2);
      const cx = (wx1 + wx2) * 0.5;
      const len = Math.max(4, Math.abs(wx2 - wx1));
      const gy = this.heightAt(cx, wallZ);
      const walkTopY = gy + baseH + 0.42;
      this.wallSectionMeta.push({ id: ws.id, x1: ws.x1, x2: ws.x2, baseY: gy, walkTopY, widthWorld: len, isGate: Boolean(ws.isGate) });

      const intact = new THREE.Group();
      intact.position.set(cx, gy, wallZ);

      if (ws.isGate) {
        addFullGatehouse(intact, len, true, ws.id * 1.4);
      } else {
        const body = new THREE.Mesh(new THREE.BoxGeometry(len + 0.4, baseH + skirtD, wallThick), wallMat);
        body.position.y = (baseH - skirtD) * 0.5;
        body.castShadow = !this.isSoftware;
        body.receiveShadow = true;
        intact.add(body);

        if (!isTimberWall) {
          const apron = new THREE.Mesh(new THREE.BoxGeometry(len + 0.45, 3.6 + skirtD, 2.1), wallMat);
          apron.position.set(0, (3.6 - skirtD) * 0.5, wallThick * 0.5 + 0.15);
          apron.rotation.x = -0.22;
          apron.castShadow = !this.isSoftware;
          apron.receiveShadow = true;
          intact.add(apron);

          const frontBand = new THREE.Mesh(new THREE.BoxGeometry(len + 0.48, 1.25, 0.28), wallTrimMat);
          frontBand.position.set(0, 2.1, wallThick * 0.5 + 0.82);
          const backBand = new THREE.Mesh(new THREE.BoxGeometry(len + 0.48, 1.15, 0.28), wallTrimMat);
          backBand.position.set(0, 2.1, -wallThick * 0.5 - 0.12);
          intact.add(frontBand, backBand);

          const bStep = wallLv >= 3 ? 4.8 : 6.0;
          const bCount = Math.max(3, Math.floor(len / bStep));
          const ivyMat = new THREE.MeshStandardMaterial({ color: 0x2e4e24, roughness: 0.92 });
          this.disposables.push(ivyMat);
          for (let bi = 0; bi < bCount; bi++) {
            const bx = -len * 0.5 + (bi + 0.5) * (len / bCount);
            const buttress = new THREE.Mesh(new THREE.BoxGeometry(wallLv >= 3 ? 1.65 : 1.42, baseH * 0.88 + skirtD, wallLv >= 3 ? 1.9 : 1.55), wallDarkMat);
            buttress.position.set(bx, (baseH * 0.88 - skirtD) * 0.5, wallThick * 0.5 + 0.2);
            buttress.castShadow = !this.isSoftware;
            intact.add(buttress);
            // Wrought-iron masonry tie-rod anchor & climbing moss/ivy cluster
            const anchorV = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.88, 0.14), this.ironMat);
            anchorV.position.set(bx, baseH * 0.64, wallThick * 0.5 + (wallLv >= 3 ? 1.18 : 1.00));
            const anchorH = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.14), this.ironMat);
            anchorH.position.set(bx, baseH * 0.64, wallThick * 0.5 + (wallLv >= 3 ? 1.18 : 1.00));
            intact.add(anchorV, anchorH);
            if (battle.biome !== 'arid' && bi % 2 === 0) {
              const ivyH = 2.6 + ((bi * 7) % 3) * 1.1;
              const ivy = new THREE.Mesh(new THREE.BoxGeometry(1.15, ivyH, 0.26), ivyMat);
              ivy.position.set(bx + 1.35, ivyH * 0.5 + 0.2, wallThick * 0.5 + 0.08);
              intact.add(ivy);
            }
          }
        }
        const bannerCount = Math.max(2, Math.floor(len / 9.5));
        for (let bi = 0; bi < bannerCount; bi++) {
          const bx = -len * 0.5 + (bi + 0.5) * (len / bannerCount);
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.1, 5), this.goldMat);
          pole.rotation.z = Math.PI / 2;
          pole.position.set(bx, baseH - 0.8, wallThick * 0.5 + 0.15);
          const drape = new THREE.Mesh(new THREE.PlaneGeometry(1.7, Math.min(4.4, baseH * 0.44)), defBannerMat);
          drape.position.set(bx, baseH - Math.min(3.0, baseH * 0.30), wallThick * 0.5 + 0.18);
          intact.add(pole, drape);
        }
        const walk = new THREE.Mesh(new THREE.BoxGeometry(len + 0.6, 0.65, wallThick + 0.6), this.woodMat);
        walk.position.y = baseH + 0.12;
        walk.receiveShadow = true;
        intact.add(walk);
        const rearLip = new THREE.Mesh(new THREE.BoxGeometry(len + 0.4, 0.82, 0.55), wallDarkMat);
        rearLip.position.set(0, baseH + 0.72, -wallThick * 0.5 - 0.05);
        intact.add(rearLip);
        if (isTimberWall) {
          // Sharpened palisade timber stakes instead of stone merlons
          const stakes = Math.max(8, Math.floor(len / 1.15));
          for (let sIdx = 0; sIdx < stakes; sIdx++) {
            const sx = -len * 0.5 + (sIdx + 0.5) * (len / stakes);
            const stake = new THREE.Mesh(new THREE.ConeGeometry(0.36, 2.1, 5), this.darkWoodMat);
            stake.position.set(sx, baseH + 1.15, wallThick * 0.5 - 0.15);
            stake.castShadow = !this.isSoftware;
            intact.add(stake);
          }
        } else {
          const merlons = Math.max(5, Math.floor(len / 2.2));
          for (let m = 0; m < merlons; m++) {
            const mx = -len * 0.5 + (m + 0.5) * (len / merlons);
            const mH = wallLv >= 3 ? 2.1 : 1.75;
            const merlon = new THREE.Mesh(new THREE.BoxGeometry(1.38, mH, 0.98), wallMat);
            merlon.position.set(mx, baseH + (wallLv >= 3 ? 1.4 : 1.2), wallThick * 0.5 - 0.08);
            merlon.castShadow = !this.isSoftware;
            const cap = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.24, 1.18), wallDarkMat);
            cap.position.set(mx, baseH + (wallLv >= 3 ? 1.4 : 1.2) + mH * 0.5 + 0.10, wallThick * 0.5 - 0.08);
            const slit = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.25), this.burntWoodMat);
            slit.position.set(mx, baseH + 1.2, wallThick * 0.5 + 0.36);
            intact.add(merlon, cap, slit);
            if (wallLv >= 3) {
              const cor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, 0.75), wallDarkMat);
              cor.position.set(mx, baseH - 0.65, wallThick * 0.5 + 0.25);
              intact.add(cor);
            }
          }
        }
        for (let st = 0; st < 6; st++) {
          const sh = baseH * (1 - ((st + 1) / 6) * 0.82) + skirtD;
          const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, sh, 1.55), wallDarkMat);
          stepMesh.position.set(0, (sh - skirtD * 2) * 0.5, -wallThick * 0.5 - 0.7 - st * 1.48);
          stepMesh.receiveShadow = true;
          intact.add(stepMesh);
        }
      }

      const rubble = new THREE.Group();
      rubble.position.set(cx, gy, wallZ);
      rubble.visible = false;
      for (const s of [-1, 1]) {
        const stub = new THREE.Mesh(new THREE.BoxGeometry(2.6, Math.min(6.2, baseH * 0.62), wallThick - 0.2), wallMat);
        stub.position.set(s * (len * 0.5 - 1.2), Math.min(2.5, baseH * 0.25), 0);
        stub.rotation.z = s * 0.14;
        stub.castShadow = !this.isSoftware;
        rubble.add(stub);
      }
      for (let k = 0; k < 30; k++) {
        const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15 + (k % 4) * 0.52, 0), k % 4 === 0 || isTimberWall ? this.burntWoodMat : this.rubbleStoneMat);
        chunk.position.set(((k / 29) - 0.5) * (len - 0.8), 0.45 + (k % 3) * 0.48, ((k * 37) % 14 - 7) * 0.72);
        chunk.scale.set(1.4, 0.75, 1.15);
        chunk.castShadow = !this.isSoftware;
        chunk.receiveShadow = true;
        rubble.add(chunk);
      }
      // Soot-charred breach crater apron & splintered roof timbers crowning collapsed walls
      const sootApron = new THREE.Mesh(new THREE.PlaneGeometry(len + 4.5, 10.5), this.scorchMat);
      sootApron.rotation.x = -Math.PI / 2; sootApron.position.y = 0.08;
      rubble.add(sootApron);
      for (let b = 0; b < 5; b++) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 4.6), this.burntWoodMat);
        beam.position.set((b - 2) * (len * 0.16), 0.75 + (b % 2) * 0.45, ((b % 3) - 1) * 1.1);
        beam.rotation.set(0.24 - b * 0.08, b * 0.7, 0.35 * (b % 2 === 0 ? 1 : -1));
        beam.castShadow = !this.isSoftware;
        rubble.add(beam);
      }
      this.scene.add(intact, rubble);
      this.wallVisuals.push({ id: ws.id, intact, rubble, maxHp: ws.maxHp });
    }

    // 1b. Four Square Corner Bastion Keeps enclosing the full Square Settlement!
    addSquareBastion(-cornerX, wallZ, 1.1);
    addSquareBastion(cornerX, wallZ, 2.7);
    addSquareBastion(-cornerX, northWallZ, 4.3);
    addSquareBastion(cornerX, northWallZ, 5.9);

    // 1c. Full-length West & East Curtain Walls with SPLIT Gate Openings + Gatehouses #2 & #3!
    const sideGateLen = 16.4;
    const sideSegLen = Math.max(8, (squareDepth - sideGateLen) * 0.5 + 1.4);
    for (const side of [-1, 1]) {
      const sx = side * cornerX;
      const sy = this.heightAt(sx, centerZ);
      for (const zDir of [-1, 1]) {
        const segZ = centerZ + zDir * (sideGateLen * 0.5 + sideSegLen * 0.5 - 0.5);
        const sideWall = new THREE.Mesh(new THREE.BoxGeometry(wallThick - 0.2, baseH + skirtD, sideSegLen), wallMat);
        sideWall.position.set(sx, sy + (baseH - skirtD) * 0.5, segZ);
        sideWall.castShadow = !this.isSoftware;
        sideWall.receiveShadow = true;
        const sideBand = new THREE.Mesh(new THREE.BoxGeometry(wallThick + 0.15, 1.25, sideSegLen), wallTrimMat);
        sideBand.position.set(sx, sy + 2.2, segZ);
        const sideWalk = new THREE.Mesh(new THREE.BoxGeometry(wallThick + 0.4, 0.65, sideSegLen), this.woodMat);
        sideWalk.position.set(sx, sy + baseH + 0.12, segZ);
        this.scene.add(sideWall, sideBand, sideWalk);
      }
      const mCount = Math.floor(squareDepth / 3.8);
      for (let m = 0; m < mCount; m++) {
        const mz = wallZ - 6 - m * 3.8;
        if (mz <= northWallZ + 5 || Math.abs(mz - centerZ) < sideGateLen * 0.5 + 1.2) continue;
        if (isTimberWall) {
          const stake = new THREE.Mesh(new THREE.ConeGeometry(0.36, 2.0, 5), this.darkWoodMat);
          stake.position.set(sx + side * (wallThick * 0.42), sy + baseH + 1.1, mz);
          this.scene.add(stake);
        } else {
          const mer = new THREE.Mesh(new THREE.BoxGeometry(0.95, wallLv >= 3 ? 2.05 : 1.65, 1.75), wallMat);
          mer.position.set(sx + side * (wallThick * 0.4), sy + baseH + 1.1, mz);
          mer.castShadow = !this.isSoftware;
          this.scene.add(mer);
          if (m % 3 === 1) {
            const but = new THREE.Mesh(new THREE.BoxGeometry(1.5, baseH * 0.88 + skirtD, 1.4), wallDarkMat);
            but.position.set(sx + side * (wallThick * 0.5 + 0.15), sy + (baseH * 0.88 - skirtD) * 0.5, mz);
            this.scene.add(but);
          }
        }
      }
      // Full East / West Twin-Tower Arched Gatehouse!
      const sideGate = new THREE.Group();
      sideGate.position.set(sx, sy, centerZ);
      sideGate.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      addFullGatehouse(sideGate, sideGateLen, false, side > 0 ? 3.2 : 5.1);
      this.scene.add(sideGate);

      // Exterior cobblestone approach road exiting East / West Gate!
      const extRoad = new THREE.Mesh(new THREE.BoxGeometry(16, 0.28, 7.6), this.darkStoneMat);
      extRoad.position.set(sx + side * (wallThick * 0.5 + 8.0), sy + 0.04, centerZ);
      extRoad.receiveShadow = true;
      this.scene.add(extRoad);
    }

    // 1d. Complete North Rear Curtain Wall with SPLIT Gate Opening + Full Gatehouse #4 (North)!
    const northY = this.heightAt(0, northWallZ);
    const northGateLen = 16.4;
    const northSegLen = Math.max(8, (wallSpanW + 6 - northGateLen) * 0.5 + 1.4);
    for (const xDir of [-1, 1]) {
      const segX = xDir * (northGateLen * 0.5 + northSegLen * 0.5 - 0.5);
      const northWall = new THREE.Mesh(new THREE.BoxGeometry(northSegLen, baseH + skirtD, wallThick), wallMat);
      northWall.position.set(segX, northY + (baseH - skirtD) * 0.5, northWallZ);
      northWall.castShadow = !this.isSoftware;
      northWall.receiveShadow = true;
      const northBand = new THREE.Mesh(new THREE.BoxGeometry(northSegLen, 1.25, wallThick + 0.3), wallTrimMat);
      northBand.position.set(segX, northY + 2.2, northWallZ);
      const northWalk = new THREE.Mesh(new THREE.BoxGeometry(northSegLen, 0.65, wallThick + 0.6), this.woodMat);
      northWalk.position.set(segX, northY + baseH + 0.12, northWallZ);
      this.scene.add(northWall, northBand, northWalk);
    }
    const nMerlons = Math.floor(wallSpanW / 3.4);
    for (let m = 0; m < nMerlons; m++) {
      const mx = -wallSpanW * 0.5 + 3.0 + m * 3.4;
      if (Math.abs(mx) < northGateLen * 0.5 + 1.2) continue;
      if (isTimberWall) {
        const stake = new THREE.Mesh(new THREE.ConeGeometry(0.36, 2.0, 5), this.darkWoodMat);
        stake.position.set(mx, northY + baseH + 1.1, northWallZ - wallThick * 0.42);
        this.scene.add(stake);
      } else {
        const mer = new THREE.Mesh(new THREE.BoxGeometry(1.45, wallLv >= 3 ? 2.05 : 1.75, 0.95), wallMat);
        mer.position.set(mx, northY + baseH + 1.15, northWallZ - wallThick * 0.42);
        mer.castShadow = !this.isSoftware;
        this.scene.add(mer);
      }
    }
    // Full North Twin-Tower Arched Gatehouse (rotated PI so outer face points North!)
    const nGate = new THREE.Group();
    nGate.position.set(0, northY, northWallZ);
    nGate.rotation.y = Math.PI;
    addFullGatehouse(nGate, northGateLen, true, 6.7);
    this.scene.add(nGate);

    // Exterior cobblestone approach road exiting North Gate!
    const northExtRoad = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.28, 16), this.darkStoneMat);
    northExtRoad.position.set(0, northY + 0.04, northWallZ - wallThick * 0.5 - 8.0);
    northExtRoad.receiveShadow = true;
    this.scene.add(northExtRoad);

    // Continuous Cobblestone Main Cross-Streets connecting ALL FOUR Gatehouses!
    const nsRoad = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.22, squareDepth + 2), this.stoneMat);
    nsRoad.position.set(0, 0.06, centerZ);
    nsRoad.receiveShadow = true;
    const ewRoad = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW + 2, 0.22, 8.6), this.stoneMat);
    ewRoad.position.set(0, 0.06, centerZ);
    ewRoad.receiveShadow = true;
    this.scene.add(nsRoad, ewRoad);
    for (const sxOff of [-5.2, 5.2]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, squareDepth - 4), this.darkStoneMat);
      curb.position.set(sxOff, 0.1, centerZ);
      curb.receiveShadow = true;
      this.scene.add(curb);
    }
    for (const szOff of [-4.6, 4.6]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW - 6, 0.35, 0.55), this.darkStoneMat);
      curb.position.set(0, 0.1, centerZ + szOff);
      curb.receiveShadow = true;
      this.scene.add(curb);
    }

    // 2. Watchtowers along the South front siege wall scaled to wallLv
    if (battle.towers && wallLv >= 1) {
      for (const tw of battle.towers) {
        const tx = battleToWorldX(tw.x);
        const tz = battleToWorldZ(tw.y);
        const ty = this.heightAt(tx, tz);
        const grp = new THREE.Group();
        grp.position.set(tx, ty, tz);
        const twW = wallLv >= 3 ? 6.2 : 5.6;
        const twH = baseH + (wallLv >= 3 ? 5.8 : 4.6);
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(twW, twH + skirtD, twW + 0.6), wallMat);
        shaft.position.y = (twH - skirtD) * 0.5;
        shaft.castShadow = !this.isSoftware;
        shaft.receiveShadow = true;
        const band = new THREE.Mesh(new THREE.BoxGeometry(twW + 0.3, 1.15, twW + 0.9), wallTrimMat);
        band.position.y = 2.0;
        const skirt = new THREE.Mesh(new THREE.BoxGeometry(twW + 0.9, 1.25, twW + 1.4), wallDarkMat);
        skirt.position.y = twH - 0.2;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(twW * 0.82, wallLv >= 3 ? 5.0 : 4.2, 4), roofMat);
        cap.rotation.y = Math.PI / 4;
        cap.position.y = twH + (wallLv >= 3 ? 2.9 : 2.4);
        cap.castShadow = !this.isSoftware;
        const finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 7, 6), domeGoldMat);
        finial.position.y = twH + (wallLv >= 3 ? 5.45 : 4.55);
        // Parapet merlons & arrow slits crowning every watchtower
        for (const ox of [-twW * 0.34, 0, twW * 0.34]) {
          for (const sz of [-1, 1]) {
            const tm = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.05, 0.45), wallMat);
            tm.position.set(ox, twH + 0.85, sz * (twW * 0.5 + 0.46));
            grp.add(tm);
          }
        }
        const slit = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.6, 0.16), this.ironMat);
        slit.position.set(0, twH * 0.58, twW * 0.5 + 0.32);
        const tDrape = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.2), defBannerMat);
        tDrape.position.set(0, twH - 2.35, twW * 0.5 + 0.38);
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.55, 0.5, 8), this.ironMat);
        bowl.position.set(0, twH + 0.1, twW * 0.5);
        const fire = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.45, 6), new THREE.MeshBasicMaterial({ color: 0xffa62b }));
        fire.position.set(0, twH + 0.8, twW * 0.5);
        this.fireCones.push(fire);
        grp.add(shaft, band, skirt, cap, finial, slit, tDrape, bowl, fire);
        if (!this.isSoftware && !this.isMobile) {
          const pl = new THREE.PointLight(0xff9b33, 2.4, 24);
          pl.position.set(0, twH + 1.2, twW * 0.55);
          grp.add(pl);
          this.brazierLights.push(pl);
        }
        this.scene.add(grp);
      }
    }

    // 3. Central Keep Citadel (scales strictly by wallLv & isCastleSiege!)
    const keepZ = -84;
    const keepY = this.heightAt(0, keepZ);
    const keep = new THREE.Group();
    keep.position.set(0, keepY, keepZ);
    const keepLv = Math.max(wallLv, battle.isCastleSiege ? 2 : 1);
    const kW = keepLv <= 1 ? 15 : keepLv === 2 ? 21 : 26;
    const kD = keepLv <= 1 ? 11 : keepLv === 2 ? 14 : 17;
    const kH = keepLv <= 1 ? 11 : keepLv === 2 ? 16 : 20;
    const kBase = new THREE.Mesh(new THREE.BoxGeometry(kW, kH + skirtD, kD), keepLv <= 0 ? this.woodMat : this.stoneMat);
    kBase.position.y = (kH - skirtD) * 0.5;
    kBase.castShadow = !this.isSoftware;
    kBase.receiveShadow = true;
    const kBand = new THREE.Mesh(new THREE.BoxGeometry(kW + 0.4, 1.4, kD + 0.4), wallTrimMat);
    kBand.position.y = 2.6;
    const kTrim = new THREE.Mesh(new THREE.BoxGeometry(kW + 1.2, 1.1, kD + 1.2), wallDarkMat);
    kTrim.position.y = kH;
    keep.add(kBase, kBand, kTrim);
    // Corner stone buttress piers rising cleanly up the main keep facade
    for (const bx of [-kW * 0.5, kW * 0.5]) {
      for (const bz of [-kD * 0.5, kD * 0.5]) {
        const bPier = new THREE.Mesh(new THREE.BoxGeometry(1.65, kH * 0.92 + skirtD, 1.65), wallDarkMat);
        bPier.position.set(bx, (kH * 0.92 - skirtD) * 0.5, bz);
        bPier.castShadow = !this.isSoftware;
        keep.add(bPier);
      }
    }
    // Lower keep battlement merlons crowning the curtain terrace
    const kmStep = 3.2;
    const kmCount = Math.max(4, Math.floor(kW / kmStep));
    for (let i = 0; i < kmCount; i++) {
      const mx = -kW * 0.5 + (i + 0.5) * (kW / kmCount);
      for (const sz of [-1, 1]) {
        const km = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.45, 0.72), this.stoneMat);
        km.position.set(mx, kH + 1.15, sz * (kD * 0.5 + 0.28));
        const kmCap = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.20, 0.88), wallDarkMat);
        kmCap.position.set(mx, kH + 1.94, sz * (kD * 0.5 + 0.28));
        keep.add(km, kmCap);
      }
    }
    addArchedDoubleDoor(keep, Math.min(5.2, kW * 0.34), Math.min(6.4, kH * 0.55), kD * 0.5 - 0.15, 1);
    // Flanking iron gate braziers & royal heraldic drapes framing the keep portal
    for (const s of [-1, 1]) {
      const kx = s * Math.min(kW * 0.34, 4.4);
      const kBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.30, 0.42, 7), this.ironMat);
      kBowl.position.set(kx, 2.9, kD * 0.5 + 0.95);
      const kFlame = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.15, 6), new THREE.MeshBasicMaterial({ color: 0xffa62b }));
      kFlame.position.set(kx, 3.55, kD * 0.5 + 0.95);
      this.fireCones.push(kFlame);
      const kDrape = new THREE.Mesh(new THREE.PlaneGeometry(1.9, Math.min(5.4, kH * 0.42)), defBannerMat);
      kDrape.position.set(s * (kW * 0.36), kH * 0.54, kD * 0.5 + 0.28);
      keep.add(kBowl, kFlame, kDrape);
    }

    if (keepLv >= 2) {
      const kUpH = keepLv >= 3 ? 13 : 10;
      const kUpper = new THREE.Mesh(new THREE.BoxGeometry(kW * 0.62, kUpH, kD * 0.68), this.stoneMat);
      kUpper.position.y = kH + kUpH * 0.5;
      kUpper.castShadow = !this.isSoftware;
      const kUpCollar = new THREE.Mesh(new THREE.BoxGeometry(kW * 0.62 + 1.0, 0.95, kD * 0.68 + 1.0), wallDarkMat);
      kUpCollar.position.y = kH + kUpH;
      const kRoof = new THREE.Mesh(new THREE.ConeGeometry(kW * 0.46, keepLv >= 3 ? 8.2 : 6.4, 4), roofMat);
      kRoof.position.y = kH + kUpH + (keepLv >= 3 ? 4.1 : 3.2);
      kRoof.rotation.y = Math.PI / 4;
      kRoof.castShadow = !this.isSoftware;
      const topOrb = new THREE.Mesh(new THREE.SphereGeometry(0.55, 9, 7), domeGoldMat);
      topOrb.position.y = kH + kUpH + (keepLv >= 3 ? 8.3 : 6.5);
      keep.add(kUpper, kUpCollar, kRoof, topOrb);
      for (const sx of [-(kW * 0.5 - 0.5), kW * 0.5 - 0.5]) {
        for (const sz of [-(kD * 0.5 - 0.4), kD * 0.5 - 0.4]) {
          const tH = kH + (keepLv >= 3 ? 6.2 : 4.2);
          const tSize = keepLv >= 3 ? 5.2 : 4.4;
          const tur = new THREE.Mesh(new THREE.BoxGeometry(tSize, tH + skirtD, tSize), this.stoneMat);
          tur.position.set(sx, (tH - skirtD) * 0.5, sz);
          tur.castShadow = !this.isSoftware;
          const tCollar = new THREE.Mesh(new THREE.BoxGeometry(tSize + 0.85, 0.85, tSize + 0.85), wallDarkMat);
          tCollar.position.set(sx, tH, sz);
          const tCap = new THREE.Mesh(new THREE.ConeGeometry(keepLv >= 3 ? 4.4 : 3.7, 5.2, 4), roofMat);
          tCap.rotation.y = Math.PI / 4;
          tCap.position.set(sx, tH + 2.6, sz);
          const tOrb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), domeGoldMat);
          tOrb.position.set(sx, tH + 5.28, sz);
          keep.add(tur, tCollar, tCap, tOrb);
        }
      }
      const poleY = kH + kUpH + (keepLv >= 3 ? 11.4 : 9.2);
      const kPole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 7.6, 6), this.woodMat);
      kPole.position.set(0, poleY, 0);
      keep.add(kPole);
      this.registerAnimatedFlag(keep, 6.2, 3.2, 0, poleY + 2.0, 0, defBannerMat, 0.4, 0.44);
    } else {
      const kRoof = new THREE.Mesh(new THREE.ConeGeometry(kW * 0.62, 5.2, 4), roofMat);
      kRoof.position.y = kH + 2.6;
      kRoof.rotation.y = Math.PI / 4;
      kRoof.castShadow = !this.isSoftware;
      const topOrb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), domeGoldMat);
      topOrb.position.y = kH + 5.28;
      const kPole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 6.0, 6), this.woodMat);
      kPole.position.set(0, kH + 7.2, 0);
      keep.add(kRoof, topOrb, kPole);
      this.registerAnimatedFlag(keep, 4.8, 2.4, 0, kH + 8.8, 0, defBannerMat, 0.4, 0.36);
    }

    // Warm arched lancet windows with stone surrounds & dark iron mullions
    const winGlowMat = new THREE.MeshBasicMaterial({ color: 0xffc668 });
    for (const wx of [-kW * 0.28, -kW * 0.1, kW * 0.1, kW * 0.28]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.72, 0.22), wallDarkMat);
      frame.position.set(wx, kH * 0.68, kD * 0.5 + 0.04);
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.02, 2.34, 0.26), winGlowMat);
      win.position.set(wx, kH * 0.68, kD * 0.5 + 0.07);
      const mV = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.42, 0.30), this.darkWoodMat);
      mV.position.set(wx, kH * 0.68, kD * 0.5 + 0.08);
      const mH = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.11, 0.30), this.darkWoodMat);
      mH.position.set(wx, kH * 0.68, kD * 0.5 + 0.08);
      keep.add(frame, win, mV, mH);
    }
    this.disposables.push(winGlowMat);
    this.scene.add(keep);

    // 3b. Abbey / Mosque / Basilica (ONLY built when abbeyLv >= 1, scaled visually by level 1..3!)
    if (abbeyLv >= 1) {
      const landX = -34;
      const landZ = -60;
      const landGrp = new THREE.Group();
      landGrp.position.set(landX, this.heightAt(landX, landZ), landZ);
      const aScale = abbeyLv === 1 ? 0.72 : abbeyLv === 2 ? 0.92 : 1.15;
      const cityGlowMat = new THREE.MeshBasicMaterial({ color: 0xffc86b });
      this.disposables.push(cityGlowMat);
      if (battle.culture === 'islamic') {
        const hallW = 16 * aScale;
        const hallH = 9 * aScale;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(hallW + 1.4, 1.8 + skirtD, 14 * aScale + 1.4), this.stoneMat);
        plinth.position.y = (1.8 - skirtD) * 0.5;
        const hall = new THREE.Mesh(new THREE.BoxGeometry(hallW, hallH + skirtD, 14 * aScale), plasterMat);
        hall.position.y = (hallH - skirtD) * 0.5;
        hall.castShadow = !this.isSoftware;
        hall.receiveShadow = true;
        // Carved parapet cornice + arched portico entrance
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(hallW + 0.9, 0.65, 14 * aScale + 0.9), this.stoneMat);
        cornice.position.y = hallH + 0.15;
        const archDoor = new THREE.Mesh(new THREE.BoxGeometry(3.2 * aScale, 4.4 * aScale, 0.35), this.darkWoodMat);
        archDoor.position.set(0, 2.2 * aScale, 7.05 * aScale);
        const portico = new THREE.Mesh(new THREE.BoxGeometry(5.2 * aScale, 5.4 * aScale, 1.6 * aScale), plasterMat);
        portico.position.set(0, 2.7 * aScale, 7.4 * aScale);
        landGrp.add(plinth, hall, cornice, portico, archDoor);
        for (const wx of [-hallW * 0.32, hallW * 0.32]) {
          const wGlow = new THREE.Mesh(new THREE.BoxGeometry(1.4 * aScale, 2.6 * aScale, 0.25), cityGlowMat);
          wGlow.position.set(wx, hallH * 0.58, 7.05 * aScale);
          landGrp.add(wGlow);
        }
        if (abbeyLv >= 2) {
          const drum = new THREE.Mesh(new THREE.CylinderGeometry(6.35 * aScale, 6.55 * aScale, 2.1 * aScale, 16), this.stoneMat);
          drum.position.y = hallH + 1.0 * aScale;
          const dome = new THREE.Mesh(new THREE.SphereGeometry(6.2 * aScale, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), abbeyLv >= 3 ? domeGoldMat : roofMat);
          dome.position.y = hallH + 1.8 * aScale;
          // Raised golden crescent spire atop dome
          const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 2.2 * aScale, 6), domeGoldMat);
          spire.position.y = hallH + 8.6 * aScale;
          const cres = new THREE.Mesh(new THREE.TorusGeometry(0.62 * aScale, 0.14 * aScale, 6, 14, Math.PI * 1.45), domeGoldMat);
          cres.position.y = hallH + 9.9 * aScale;
          cres.rotation.z = 0.65;
          landGrp.add(drum, dome, spire, cres);
          for (let ri = 0; ri < 8; ri++) {
            const ang = (ri / 8) * Math.PI * 2;
            const rib = new THREE.Mesh(new THREE.TorusGeometry(6.24 * aScale, 0.12 * aScale, 5, 12, Math.PI * 0.5), this.stoneMat);
            rib.position.y = hallH + 1.8 * aScale;
            rib.rotation.y = ang;
            landGrp.add(rib);
          }
        }
        const addMinaret = (mx: number, mz: number, mh: number, goldCap: boolean) => {
          const min = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.32, mh + skirtD, 10), plasterMat);
          min.position.set(mx, (mh - skirtD) * 0.5, mz);
          min.castShadow = !this.isSoftware;
          const balc = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.22, 1.0, 10), this.stoneMat);
          balc.position.set(mx, mh * 0.72, mz);
          const balc2 = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.08, 0.75, 10), this.stoneMat);
          balc2.position.set(mx, mh - 0.6, mz);
          const cap = new THREE.Mesh(new THREE.ConeGeometry(1.32, 3.6, 10), goldCap ? domeGoldMat : roofMat);
          cap.position.set(mx, mh + 1.8, mz);
          const finial = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), domeGoldMat);
          finial.position.set(mx, mh + 3.8, mz);
          landGrp.add(min, balc, balc2, cap, finial);
        };
        if (abbeyLv >= 3) {
          addMinaret(-8.8 * aScale, 6.2, 22, true);
          addMinaret(8.8 * aScale, 6.2, 22, true);
        } else if (abbeyLv === 2) {
          addMinaret(8.2 * aScale, 5.2, 16.5, false);
        }
      } else if (battle.culture === 'byzantine') {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(16.2 * aScale, 1.8 + skirtD, 14.2 * aScale), this.stoneMat);
        plinth.position.y = (1.8 - skirtD) * 0.5;
        const hall = new THREE.Mesh(new THREE.BoxGeometry(15 * aScale, 9.5 * aScale + skirtD, 13 * aScale), plasterMat);
        hall.position.y = (9.5 * aScale - skirtD) * 0.5;
        hall.castShadow = !this.isSoftware;
        hall.receiveShadow = true;
        const apse = new THREE.Mesh(new THREE.CylinderGeometry(4.2 * aScale, 4.4 * aScale, 7.6 * aScale + skirtD, 10, 1, false, 0, Math.PI), plasterMat);
        apse.position.set(0, (7.6 * aScale - skirtD) * 0.5, -6.2 * aScale);
        apse.rotation.y = Math.PI;
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(6.1 * aScale, 6.35 * aScale, 2.8 * aScale, 16), this.stoneMat);
        drum.position.y = 10.6 * aScale;
        const dome = new THREE.Mesh(new THREE.SphereGeometry(6.0 * aScale, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), abbeyLv >= 3 ? domeGoldMat : roofMat);
        dome.position.y = 11.9 * aScale;
        const cV = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.8, 0.28), domeGoldMat);
        cV.position.y = 19.0 * aScale;
        const cH = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.28, 0.28), domeGoldMat);
        cH.position.y = 19.4 * aScale;
        landGrp.add(plinth, hall, apse, drum, dome, cV, cH);
        for (let ci = 0; ci < 8; ci++) {
          const ang = (ci / 8) * Math.PI * 2;
          const cw = new THREE.Mesh(new THREE.BoxGeometry(0.75 * aScale, 1.55 * aScale, 0.3), cityGlowMat);
          cw.position.set(Math.sin(ang) * 6.22 * aScale, 10.65 * aScale, Math.cos(ang) * 6.22 * aScale);
          cw.rotation.y = ang;
          landGrp.add(cw);
        }
        const bDoor = new THREE.Mesh(new THREE.BoxGeometry(3.0 * aScale, 4.2 * aScale, 0.3), this.darkWoodMat);
        bDoor.position.set(0, 2.1 * aScale, 6.55 * aScale);
        landGrp.add(bDoor);
      } else {
        const naveW = 11 * aScale;
        const naveH = 11 * aScale;
        const naveD = 20 * aScale;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(naveW + 1.8, 1.8 + skirtD, naveD + 1.8), this.darkStoneMat);
        plinth.position.y = (1.8 - skirtD) * 0.5;
        const nave = new THREE.Mesh(new THREE.BoxGeometry(naveW, naveH + skirtD, naveD), abbeyLv === 1 ? plasterMat : this.stoneMat);
        nave.position.y = (naveH - skirtD) * 0.5;
        nave.castShadow = !this.isSoftware;
        nave.receiveShadow = true;
        const naveRoof = new THREE.Mesh(new THREE.ConeGeometry(8.2 * aScale, 5.8 * aScale, 4), roofMat);
        naveRoof.scale.set(0.92, 1, 1.9);
        naveRoof.position.y = 13.8 * aScale;
        naveRoof.rotation.y = Math.PI / 4;
        // Glowing Gothic stained-glass rose window with dark stone tracery ring!
        const roseRing = new THREE.Mesh(new THREE.TorusGeometry(2.15 * aScale, 0.28 * aScale, 6, 18), this.darkStoneMat);
        roseRing.position.set(0, naveH * 0.68, naveD * 0.5 + 0.14);
        const roseGlass = new THREE.Mesh(new THREE.CircleGeometry(2.0 * aScale, 16), cityGlowMat);
        roseGlass.position.set(0, naveH * 0.68, naveD * 0.5 + 0.11);
        const cDoor = new THREE.Mesh(new THREE.BoxGeometry(2.6 * aScale, 4.0 * aScale, 0.35), this.darkWoodMat);
        cDoor.position.set(0, 2.0 * aScale, naveD * 0.5 + 0.12);
        landGrp.add(plinth, nave, naveRoof, roseRing, roseGlass, cDoor);
        // Side buttress piers + glowing stained-glass lancets along both walls
        for (const bz of [-6.2 * aScale, -2.0 * aScale, 2.2 * aScale, 6.4 * aScale]) {
          for (const side of [-1, 1]) {
            const butt = new THREE.Mesh(new THREE.BoxGeometry(1.15 * aScale, naveH * 0.85 + skirtD, 1.25 * aScale), this.darkStoneMat);
            butt.position.set(side * (naveW * 0.5 + 0.45 * aScale), (naveH * 0.85 - skirtD) * 0.5, bz);
            landGrp.add(butt);
            if (bz < 5 * aScale) {
              const lancet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.8 * aScale, 1.15 * aScale), cityGlowMat);
              lancet.position.set(side * (naveW * 0.5 + 0.08), naveH * 0.58, bz + 2.1 * aScale);
              landGrp.add(lancet);
            }
          }
        }
        if (abbeyLv >= 2) {
          const belfry = new THREE.Mesh(new THREE.BoxGeometry(4.4 * aScale, 5.2 * aScale, 4.4 * aScale), this.stoneMat);
          belfry.position.set(0, naveH + 2.6 * aScale, 6.2 * aScale);
          const spireH = abbeyLv >= 3 ? 18 : 11;
          const spire = new THREE.Mesh(new THREE.ConeGeometry(abbeyLv >= 3 ? 2.65 : 2.15, spireH, 6), roofMat);
          spire.position.set(0, naveH + 4.8 * aScale + spireH * 0.5, 6.2 * aScale);
          const slitF = new THREE.Mesh(new THREE.BoxGeometry(1.1 * aScale, 2.3 * aScale, 0.25), this.darkWoodMat);
          slitF.position.set(0, belfry.position.y + 0.4, 6.2 * aScale + 2.22 * aScale);
          landGrp.add(belfry, spire, slitF);
          if (abbeyLv >= 3) {
            const cV = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.8, 0.32), domeGoldMat);
            cV.position.set(0, spire.position.y + spireH * 0.5 + 1.5, 6.2 * aScale);
            const cH = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.32, 0.32), domeGoldMat);
            cH.position.set(0, cV.position.y + 0.55, 6.2 * aScale);
            landGrp.add(cV, cH);
          }
        }
      }
      this.scene.add(landGrp);
    }

    // 3c. Muster Barracks (ONLY built when barracksLv >= 1, scaled by level 1..3!)
    if (barracksLv >= 1) {
      const bkX = 34;
      const bkZ = -60;
      const bkGrp = new THREE.Group();
      bkGrp.position.set(bkX, this.heightAt(bkX, bkZ), bkZ);
      const bkGlowMat = new THREE.MeshBasicMaterial({ color: 0xffc668 });
      this.disposables.push(bkGlowMat);
      if (barracksLv === 1) {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(10.6, 1.0 + skirtD, 7.0), this.darkStoneMat);
        plinth.position.y = (1.0 - skirtD) * 0.5;
        const shed = new THREE.Mesh(new THREE.BoxGeometry(10, 4.4 + skirtD, 6.4), this.woodMat);
        shed.position.y = (4.4 - skirtD) * 0.5;
        shed.castShadow = !this.isSoftware;
        const sRoof = new THREE.Mesh(new THREE.ConeGeometry(6.4, 3.4, 4), this.darkWoodMat);
        sRoof.rotation.y = Math.PI / 4;
        sRoof.scale.set(1.26, 1, 0.88);
        sRoof.position.y = 5.95;
        const door = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.5, 0.28), this.darkWoodMat);
        door.position.set(0, 1.25, 3.25);
        bkGrp.add(plinth, shed, sRoof, door);
      } else {
        const hallW = barracksLv >= 3 ? 16 : 13;
        const hallH = barracksLv >= 3 ? 8.2 : 6.4;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(hallW + 1.0, 1.4 + skirtD, 9.6), this.darkStoneMat);
        plinth.position.y = (1.4 - skirtD) * 0.5;
        const hall = new THREE.Mesh(new THREE.BoxGeometry(hallW, hallH + skirtD, 8.8), this.stoneMat);
        hall.position.y = (hallH - skirtD) * 0.5;
        hall.castShadow = !this.isSoftware;
        hall.receiveShadow = true;
        const belt = new THREE.Mesh(new THREE.BoxGeometry(hallW + 0.35, 0.34, 9.15), this.darkWoodMat);
        belt.position.y = hallH * 0.52;
        const hRoof = new THREE.Mesh(new THREE.ConeGeometry(hallW * 0.63, 4.4, 4), roofMat);
        hRoof.rotation.y = Math.PI / 4;
        hRoof.scale.set(1.26, 1, 0.89);
        hRoof.position.y = hallH + 2.05;
        const bDoor = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.2, 0.32), this.darkWoodMat);
        bDoor.position.set(0, 1.6, 4.46);
        bkGrp.add(plinth, hall, belt, hRoof, bDoor);
        // Glowing arched hall windows & flanking flickering wall torches
        for (const wx of [-hallW * 0.28, hallW * 0.28]) {
          const wFrame = new THREE.Mesh(new THREE.BoxGeometry(1.32, 1.85, 0.24), this.darkWoodMat);
          wFrame.position.set(wx, hallH * 0.72, 4.45);
          const wPane = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.5, 0.28), bkGlowMat);
          wPane.position.set(wx, hallH * 0.72, 4.47);
          bkGrp.add(wFrame, wPane);
        }
        for (const tx of [-1.9, 1.9]) {
          const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.16, 0.42, 7), this.ironMat);
          bowl.position.set(tx, 2.75, 4.78);
          const torchFlame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.92, 6), new THREE.MeshBasicMaterial({ color: 0xffa638 }));
          torchFlame.position.set(tx, 3.28, 4.78);
          bkGrp.add(bowl, torchFlame);
          this.fireCones.push(torchFlame);
          this.disposables.push(torchFlame.material as THREE.Material);
        }
        if (barracksLv >= 3) {
          for (const tx of [-hallW * 0.5, hallW * 0.5]) {
            const tur = new THREE.Mesh(new THREE.BoxGeometry(3.2, hallH + 3.8 + skirtD, 3.2), this.darkStoneMat);
            tur.position.set(tx, (hallH + 3.8 - skirtD) * 0.5, 3.6);
            tur.castShadow = !this.isSoftware;
            const tCap = new THREE.Mesh(new THREE.ConeGeometry(2.8, 3.4, 4), roofMat);
            tCap.rotation.y = Math.PI / 4;
            tCap.position.set(tx, hallH + 5.2, 3.6);
            bkGrp.add(tur, tCap);
          }
          this.registerAnimatedFlag(bkGrp, 3.4, 1.8, 0, hallH + 5.2, 0, defBannerMat, 2.2);
        }
      }
      // Sparring yard rack & archery straw target outside barracks
      for (let ti = 0; ti < Math.min(3, barracksLv); ti++) {
        const tgt = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.35, 10), hayMat);
        tgt.rotation.x = Math.PI / 2;
        tgt.position.set(-4.5 + ti * 3.0, 1.55, 7.6);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.7, 5), this.darkWoodMat);
        post.position.set(tgt.position.x, 0.85, 7.45);
        bkGrp.add(tgt, post);
      }
      this.scene.add(bkGrp);
    }

    // 3d. Granary & Farms (ONLY built when farmsLv >= 1, scaled by level 1..3!)
    if (farmsLv >= 1) {
      const fmX = -46;
      const fmZ = -86;
      const fmGrp = new THREE.Group();
      fmGrp.position.set(fmX, this.heightAt(fmX, fmZ), fmZ);
      const barnW = farmsLv >= 3 ? 11.5 : 8.5;
      const barn = new THREE.Mesh(new THREE.BoxGeometry(barnW, 4.8 + skirtD, 6.2), farmsLv >= 3 ? this.stoneMat : this.woodMat);
      barn.position.y = (4.8 - skirtD) * 0.5;
      barn.castShadow = !this.isSoftware;
      const bRoof = new THREE.Mesh(new THREE.ConeGeometry(barnW * 0.65, 3.8, 4), farmsLv >= 3 ? roofMat : hayMat);
      bRoof.rotation.y = Math.PI / 4;
      bRoof.scale.set(1.22, 1, 0.9);
      bRoof.position.y = 6.55;
      const bDoor = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.8, 0.28), this.darkWoodMat);
      bDoor.position.set(0, 1.4, 3.16);
      fmGrp.add(barn, bRoof, bDoor);
      // Hay bales
      for (let hi = 0; hi < farmsLv * 2; hi++) {
        const bale = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.15, 1.3), hayMat);
        bale.position.set(barnW * 0.5 + 2.2 + (hi % 2) * 1.9, 0.58 + Math.floor(hi / 2) * 1.05, -1.5 + (hi % 3) * 1.4);
        bale.castShadow = !this.isSoftware;
        fmGrp.add(bale);
      }
      if (farmsLv >= 2) {
        const siloCount = farmsLv >= 3 ? 2 : 1;
        for (let si = 0; si < siloCount; si++) {
          const sx = -barnW * 0.5 - 2.6 - si * 4.8;
          const silo = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.35, 8.2 + skirtD, 12), this.stoneMat);
          silo.position.set(sx, (8.2 - skirtD) * 0.5, 0);
          silo.castShadow = !this.isSoftware;
          const band = new THREE.Mesh(new THREE.CylinderGeometry(2.26, 2.28, 0.35, 12), this.darkWoodMat);
          band.position.set(sx, 5.2, 0);
          const sCap = new THREE.Mesh(new THREE.ConeGeometry(2.48, 2.8, 12), roofMat);
          sCap.position.set(sx, 9.5, 0);
          const sFinial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), domeGoldMat);
          sFinial.position.set(sx, 11.0, 0);
          fmGrp.add(silo, band, sCap, sFinial);
        }
      }
      if (farmsLv >= 3) {
        const mill = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 2.65, 10.6 + skirtD, 10), plasterMat);
        mill.position.set(4.5, (10.6 - skirtD) * 0.5, 6.2);
        mill.castShadow = !this.isSoftware;
        const millCap = new THREE.Mesh(new THREE.ConeGeometry(2.15, 2.6, 10), this.darkWoodMat);
        millCap.position.set(4.5, 11.8, 6.2);
        const sailHub = new THREE.Group();
        sailHub.position.set(4.5, 9.4, 8.15);
        const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.85, 8), this.darkWoodMat);
        axle.rotation.x = Math.PI / 2;
        sailHub.add(axle);
        const canvasMat = new THREE.MeshStandardMaterial({ color: 0xf0e6ce, roughness: 0.88, side: THREE.DoubleSide });
        this.disposables.push(canvasMat);
        for (let bi = 0; bi < 4; bi++) {
          const armGrp = new THREE.Group();
          armGrp.rotation.z = bi * (Math.PI / 2) + 0.32;
          const spar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.8, 0.2), this.darkWoodMat);
          spar.position.y = 2.9;
          const sailCloth = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 4.6), canvasMat);
          sailCloth.position.set(0.68, 3.25, 0.08);
          sailCloth.rotation.y = 0.14;
          const cross1 = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.1, 0.12), this.darkWoodMat);
          cross1.position.set(0.62, 1.8, 0.05);
          const cross2 = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.1, 0.12), this.darkWoodMat);
          cross2.position.set(0.62, 3.6, 0.05);
          armGrp.add(spar, sailCloth, cross1, cross2);
          sailHub.add(armGrp);
        }
        fmGrp.add(mill, millCap, sailHub);
        this.windmillRotors.push(sailHub);
      }
      this.scene.add(fmGrp);
    }

    // 4. Handcrafted Residential Cottages with half-timber framing, glowing windows & chimney caps!
    const houseSpots: Array<[number, number, number]> = [
      [-48, -38, 0], [48, -38, 0], [-30, -38, 0], [30, -38, 0], [48, -86, 0], [-52, -74, Math.PI / 2],
      [52, -74, -Math.PI / 2], [32, -86, 0], [-20, -38, 0], [20, -38, 0], [-52, -48, Math.PI / 2], [52, -48, -Math.PI / 2],
      [20, -86, 0], [-22, -74, 0], [22, -74, 0], [-42, -46, 0], [42, -46, 0], [52, -88, 0],
    ];
    const houseWinMat = new THREE.MeshBasicMaterial({ color: 0xffc66b });
    this.disposables.push(houseWinMat);
    const houseLimit = tier <= 1 ? 6 : tier === 2 ? 12 : houseSpots.length;
    for (let hi = 0; hi < Math.min(houseLimit, houseSpots.length); hi++) {
      const [hx, hz, rot] = houseSpots[hi];
      const hy = this.heightAt(hx, hz);
      const house = new THREE.Group();
      house.position.set(hx, hy, hz);
      house.rotation.y = rot;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 5.6), this.darkStoneMat);
      plinth.position.y = -1.2;
      const body = new THREE.Mesh(new THREE.BoxGeometry(6.4, 4.6, 5.2), plasterMat);
      body.position.y = 2.3;
      body.castShadow = !this.isSoftware;
      body.receiveShadow = true;
      // Half-timber corner posts & mid belt beam
      for (const cx of [-3.18, 3.18]) {
        for (const cz of [-2.58, 2.58]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.65, 0.28), this.darkWoodMat);
          post.position.set(cx, 2.32, cz);
          house.add(post);
        }
      }
      const belt = new THREE.Mesh(new THREE.BoxGeometry(6.62, 0.24, 5.42), this.darkWoodMat);
      belt.position.y = 2.55;
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.25, 2.15, 0.24), this.darkWoodMat);
      door.position.set(0, 1.05, 2.62);
      // Warm glowing windows with dark mullions
      for (const wx of [-1.85, 1.85]) {
        const wPane = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.08, 0.16), houseWinMat);
        wPane.position.set(wx, 3.28, 2.63);
        const mV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.15, 0.20), this.darkWoodMat);
        mV.position.set(wx, 3.28, 2.65);
        house.add(wPane, mV);
      }
      const eaves = new THREE.Mesh(new THREE.BoxGeometry(7.05, 0.30, 5.85), this.darkWoodMat);
      eaves.position.y = 4.65;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(5.25, 3.9, 4), roofMat);
      roof.position.y = 6.58;
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.22, 1, 0.98);
      roof.castShadow = !this.isSoftware;
      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.9, 0.92), this.darkStoneMat);
      chimney.position.set(1.8, 6.45, -0.9);
      const chimCap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.28, 1.22), this.stoneMat);
      chimCap.position.set(1.8, 7.96, -0.9);
      const stoopBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.33, 0.85, 8), this.darkWoodMat);
      stoopBarrel.position.set(-1.35, 0.42, 2.98);
      house.add(plinth, body, belt, door, eaves, roof, chimney, chimCap, stoopBarrel);
      this.scene.add(house);
    }

    // Sculpted multi-tiered courtyard cypresses
    const cypGeoLo = new THREE.ConeGeometry(1.18, 2.8, 8);
    const cypGeoMd = new THREE.ConeGeometry(0.92, 2.6, 8);
    const cypGeoHi = new THREE.ConeGeometry(0.58, 2.3, 8);
    const cypMat = new THREE.MeshStandardMaterial({ color: 0x2c5227, roughness: 0.9 });
    const cypMatHi = new THREE.MeshStandardMaterial({ color: 0x3b6830, roughness: 0.88 });
    for (const [tx, tz] of [[-12, -36], [12, -36], [-20, -64], [20, -64], [-16, -92], [16, -92]]) {
      const ty = this.heightAt(tx, tz);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 1.8, 6), this.darkWoodMat);
      trunk.position.set(tx, ty + 0.7, tz);
      const c1 = new THREE.Mesh(cypGeoLo, cypMat);
      c1.position.set(tx, ty + 2.4, tz);
      const c2 = new THREE.Mesh(cypGeoMd, cypMat);
      c2.position.set(tx, ty + 4.1, tz);
      const c3 = new THREE.Mesh(cypGeoHi, cypMatHi);
      c3.position.set(tx, ty + 5.7, tz);
      c1.castShadow = !this.isSoftware;
      c2.castShadow = !this.isSoftware;
      this.scene.add(trunk, c1, c2, c3);
    }
    this.disposables.push(cypGeoLo, cypGeoMd, cypGeoHi, cypMat, cypMatHi);

    // 4b. Market Square Stalls & Merchant Guildhall (ONLY built when marketLv >= 1, scaled by level 1..3!)
    const barrelGeo = new THREE.CylinderGeometry(0.45, 0.42, 1.05, 8);
    const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.22, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    if (marketLv >= 1) {
      const awningCols = [0x9e2f2f, 0x2c5c94, 0xc99634, 0x3b7a52];
      const waresCols = [0xd8b46c, 0xc64438, 0x629642, 0xe8dec8];
      const stallCount = marketLv === 1 ? 3 : marketLv === 2 ? 6 : 8;
      for (let i = 0; i < stallCount; i++) {
        const sx = (i % 2 === 0 ? -1 : 1) * (13 + Math.floor(i / 2) * 4.5);
        const sz = -46 - Math.floor(i / 2) * 6.5;
        const stall = new THREE.Group();
        stall.position.set(sx, this.heightAt(sx, sz), sz);
        const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.35, 1.8), this.woodMat);
        base.position.y = 0.68;
        base.castShadow = !this.isSoftware;
        const counterTop = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.14, 2.0), this.darkWoodMat);
        counterTop.position.y = 1.40;
        for (const px of [-1.52, 1.52]) {
          for (const pz of [-0.88, 0.88]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.55, 5), this.darkWoodMat);
            post.position.set(px, 1.28, pz);
            stall.add(post);
          }
        }
        const awMat = new THREE.MeshStandardMaterial({ color: awningCols[i % awningCols.length], roughness: 0.8 });
        this.disposables.push(awMat);
        const awning = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.22, 2.5), awMat);
        awning.position.y = 2.52;
        awning.rotation.x = 0.20;
        const valance = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.28, 0.08), awMat);
        valance.position.set(0, 2.24, 1.20);
        // Merchant wares (produce baskets / bolts of cloth)
        const wareMat = new THREE.MeshStandardMaterial({ color: waresCols[i % waresCols.length], roughness: 0.82 });
        this.disposables.push(wareMat);
        for (let wi = -1; wi <= 1; wi++) {
          const item = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.36, 0.68), wareMat);
          item.position.set(wi * 0.92, 1.65, 0.15);
          stall.add(item);
        }
        const barrel = new THREE.Mesh(barrelGeo, this.darkWoodMat);
        barrel.position.set(2.15, 0.52, 0.3);
        stall.add(base, counterTop, awning, valance, barrel);
        this.scene.add(stall);
      }
      if (marketLv >= 2) {
        const guildX = 24;
        const guildZ = -46;
        const guild = new THREE.Group();
        guild.position.set(guildX, this.heightAt(guildX, guildZ), guildZ);
        const gW = marketLv >= 3 ? 11.8 : 9.0;
        const gH = marketLv >= 3 ? 7.4 : 5.8;
        const gPlinth = new THREE.Mesh(new THREE.BoxGeometry(gW + 0.9, 1.2 + skirtD, 7.6), this.darkStoneMat);
        gPlinth.position.y = (1.2 - skirtD) * 0.5;
        const gBody = new THREE.Mesh(new THREE.BoxGeometry(gW, gH + skirtD, 6.8), marketLv >= 3 ? this.stoneMat : plasterMat);
        gBody.position.y = (gH - skirtD) * 0.5;
        gBody.castShadow = !this.isSoftware;
        gBody.receiveShadow = true;
        const gBelt = new THREE.Mesh(new THREE.BoxGeometry(gW + 0.35, 0.30, 7.15), this.darkWoodMat);
        gBelt.position.y = gH * 0.50;
        const gDoor = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.8, 0.28), this.darkWoodMat);
        gDoor.position.set(0, 1.4, 3.45);
        const gRoof = new THREE.Mesh(new THREE.ConeGeometry(marketLv >= 3 ? 7.7 : 6.1, 4.0, 4), roofMat);
        gRoof.rotation.y = Math.PI / 4;
        gRoof.scale.set(1.25, 1, 0.88);
        gRoof.position.y = gH + 1.9;
        const gGlowMat = new THREE.MeshBasicMaterial({ color: 0xffc668 });
        this.disposables.push(gGlowMat);
        for (const gx of [-gW * 0.30, gW * 0.30]) {
          const w = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.45, 0.22), gGlowMat);
          w.position.set(gx, gH * 0.72, 3.44);
          guild.add(w);
        }
        const gChim = new THREE.Mesh(new THREE.BoxGeometry(1.0, 3.2, 1.0), this.darkStoneMat);
        gChim.position.set(gW * 0.32, gH + 2.6, -1.2);
        const gChimCap = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.28, 1.3), this.stoneMat);
        gChimCap.position.set(gW * 0.32, gH + 4.28, -1.2);
        guild.add(gPlinth, gBody, gBelt, gDoor, gRoof, gChim, gChimCap);
        if (marketLv >= 3) {
          this.registerAnimatedFlag(guild, 3.0, 1.6, 0, gH + 4.0, 0, defBannerMat, 4.4);
        }
        this.scene.add(guild);
      }
      const wagons: Array<[number, number, number]> = [[-22, -46, 0.4], [18, -56, -0.5], [-10, -68, 1.1]];
      for (let wi = 0; wi < Math.min(marketLv, wagons.length); wi++) {
        const [wx, wz, rot] = wagons[wi];
        const wg = new THREE.Group();
        wg.position.set(wx, this.heightAt(wx, wz), wz);
        wg.rotation.y = rot;
        const bed = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 3.6), this.woodMat);
        bed.position.y = 0.85;
        bed.castShadow = !this.isSoftware;
        const crate = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.9, 1.2), this.darkWoodMat);
        crate.position.set(-0.2, 1.55, -0.5);
        const b1 = new THREE.Mesh(barrelGeo, this.woodMat);
        b1.position.set(0.42, 1.55, 0.65);
        wg.add(bed, crate, b1);
        for (const sx of [-1.15, 1.15]) {
          for (const sz of [-1.15, 1.15]) {
            const wh = new THREE.Mesh(wheelGeo, this.darkWoodMat);
            wh.position.set(sx, 0.55, sz);
            wg.add(wh);
          }
        }
        this.scene.add(wg);
      }
    }

    // 4c. Coastal Port Warehouse, Cargo & Dock Loading Crane (ONLY built if battle.hasPort is true!)
    if (battle.hasPort) {
      const pX = 46;
      const pZ = -34;
      const pGrp = new THREE.Group();
      pGrp.position.set(pX, this.heightAt(pX, pZ), pZ);
      const wh = new THREE.Mesh(new THREE.BoxGeometry(9.2, 4.6 + skirtD, 5.4), this.darkWoodMat);
      wh.position.y = (4.6 - skirtD) * 0.5;
      wh.castShadow = !this.isSoftware;
      const wRoof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.8, 4), roofMat);
      wRoof.rotation.y = Math.PI / 4;
      wRoof.scale.set(1.3, 1, 0.85);
      wRoof.position.y = 5.9;
      // Timber cargo crane jib beside dock warehouse
      const cranePost = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.2, 0.45), this.woodMat);
      cranePost.position.set(5.4, 3.6, 2.4);
      const craneArm = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.36, 0.36), this.woodMat);
      craneArm.position.set(6.8, 6.4, 2.4);
      craneArm.rotation.z = -0.35;
      const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.6, 5), this.rawhideMat);
      rope.position.set(8.5, 4.2, 2.4);
      const dockLamp = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.78, 6), new THREE.MeshBasicMaterial({ color: 0xffab3a }));
      dockLamp.position.set(4.1, 3.1, 2.85);
      this.fireCones.push(dockLamp);
      this.disposables.push(dockLamp.material as THREE.Material);
      pGrp.add(wh, wRoof, cranePost, craneArm, rope, dockLamp);
      for (let ci = 0; ci < 3; ci++) {
        const cr = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.1, 1.2), this.woodMat);
        cr.position.set(-3.2 + ci * 1.5, 0.55, 3.6);
        pGrp.add(cr);
      }
      this.scene.add(pGrp);
    }
    this.disposables.push(barrelGeo, wheelGeo);

    if (battle.townSquare) {
      const sx = battleToWorldX(battle.townSquare.x);
      const sz = battleToWorldZ(battle.townSquare.y);
      const sy = this.heightAt(sx, sz);
      const ringGeo = new THREE.RingGeometry(battle.townSquare.radius * WORLD_SCALE - 0.65, battle.townSquare.radius * WORLD_SCALE, 56);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xeab308, side: THREE.DoubleSide, transparent: true, opacity: 0.72 });
      this.captureRing = new THREE.Mesh(ringGeo, ringMat);
      this.captureRing.position.set(sx, sy + 0.16, sz);
      this.scene.add(this.captureRing);
      const dais = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 3.25, 1.5, 14), this.stoneMat);
      dais.position.set(sx, sy + 0.08, sz);
      const basinLip = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.28, 7, 18), this.darkStoneMat);
      basinLip.rotation.x = Math.PI / 2;
      basinLip.position.set(sx, sy + 0.90, sz);
      const pool = new THREE.Mesh(new THREE.CircleGeometry(2.15, 18), moatMat);
      pool.rotation.x = -Math.PI / 2; pool.position.set(sx, sy + 0.88, sz);
      const upperBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.42, 0.55, 10), this.stoneMat);
      upperBowl.position.set(sx, sy + 1.85, sz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 12.2, 8), this.woodMat);
      pole.position.set(sx, sy + 6.5, sz);
      const finialOrb = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 8), domeGoldMat);
      finialOrb.position.set(sx, sy + 12.8, sz);
      const sqFlameMat = new THREE.MeshBasicMaterial({ color: 0xffa438 });
      this.disposables.push(sqFlameMat);
      for (const [bx, bz] of [[-3.1, -3.1], [3.1, -3.1], [-3.1, 3.1], [3.1, 3.1]]) {
        const bp = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 1.4, 7), this.darkStoneMat);
        bp.position.set(sx + bx, sy + 0.7, sz + bz);
        const bf = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85, 6), sqFlameMat);
        bf.position.set(sx + bx, sy + 1.75, sz + bz);
        this.scene.add(bp, bf);
        this.fireCones.push(bf);
      }
      this.scene.add(dais, basinLip, pool, upperBowl, pole, finialOrb);
      this.captureFlag = this.registerAnimatedFlag(this.scene, 5.2, 2.8, sx, sy + 11.1, sz, defBannerMat.clone(), 1.2, 0.38);
      this.disposables.push(ringGeo, ringMat);
    }
  }

  private getSpriteTex(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    let tex = this.spriteTexCache.get(canvas);
    if (!tex) {
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      this.spriteTexCache.set(canvas, tex);
      this.disposables.push(tex);
    }
    return tex;
  }

  private updateOakBillboards(_camAzimuth: number, _camPolar: number) {
    // Keep full 3D shadow-casting multi-plane botanical canopies permanently active (zero flat JPEG tree cutouts!)
    return;
  }

  // ---------- Sculpted Multi-Part HD Siege Engines & Gunpowder Artillery ----------
  private buildSpokedWheelGroup(radius: number, thickness: number, spokes = 8): THREE.Group {
    const grp = new THREE.Group();
    const cast = !this.isSoftware;
    const felloeGeo = new THREE.TorusGeometry(radius - thickness * 0.32, thickness * 0.34, 7, 16);
    felloeGeo.rotateY(Math.PI / 2);
    const tireGeo = new THREE.TorusGeometry(radius - 0.02, Math.max(0.032, thickness * 0.13), 6, 18);
    tireGeo.rotateY(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(thickness * 0.52, radius * 1.86, Math.max(0.048, thickness * 0.22));
    const hubGeo = new THREE.CylinderGeometry(radius * 0.21, radius * 0.23, thickness * 1.18, 10);
    hubGeo.rotateZ(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(radius * 0.10, radius * 0.12, thickness * 1.48, 8);
    capGeo.rotateZ(Math.PI / 2);

    const felloe = new THREE.Mesh(felloeGeo, this.darkWoodMat);
    felloe.castShadow = cast;
    const tire = new THREE.Mesh(tireGeo, this.ironMat);
    const hub = new THREE.Mesh(hubGeo, this.ironMat);
    const cap = new THREE.Mesh(capGeo, this.brassMat);
    grp.add(felloe, tire, hub, cap);

    const spokeCount = Math.max(2, Math.round(spokes / 2));
    for (let i = 0; i < spokeCount; i++) {
      const sp = new THREE.Mesh(spokeGeo, this.woodMat);
      sp.rotation.x = (i / spokeCount) * Math.PI;
      grp.add(sp);
    }
    this.disposables.push(felloeGeo, tireGeo, spokeGeo, hubGeo, capGeo);
    return grp;
  }

  private buildAmmoPyramidGroup(ballRadius: number): THREE.Group {
    const grp = new THREE.Group();
    const trayW = ballRadius * 4.8;
    const trayGeo = new THREE.BoxGeometry(trayW, 0.14, trayW);
    const tray = new THREE.Mesh(trayGeo, this.darkWoodMat);
    tray.position.y = 0.07;
    grp.add(tray);

    const ballGeo = new THREE.SphereGeometry(ballRadius, 8, 6);
    const off = ballRadius * 1.02;
    for (const bx of [-off, off]) {
      for (const bz of [-off, off]) {
        const b = new THREE.Mesh(ballGeo, this.darkSteelMat);
        b.position.set(bx, 0.14 + ballRadius, bz);
        grp.add(b);
      }
    }
    const top = new THREE.Mesh(ballGeo, this.darkSteelMat);
    top.position.set(0, 0.14 + ballRadius * 2.42, 0);
    grp.add(top);
    this.disposables.push(trayGeo, ballGeo);
    return grp;
  }

  private createRamVisual(): RamVisual {
    const root = new THREE.Group();
    const legacyGroup = new THREE.Group();
    const cast = !this.isSoftware;
    root.add(legacyGroup);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.45, 7.2), this.darkWoodMat);
    deck.position.y = 0.95; deck.castShadow = cast;
    legacyGroup.add(deck);
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.1, 6.6), this.woodMat);
      side.position.set(s * 1.65, 2.1, 0); side.castShadow = cast;
      legacyGroup.add(side);
      // Iron corner strap braces along the armored ram shed
      for (const sz of [-2.4, 0, 2.4]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 2.18, 0.22), this.ironMat);
        strap.position.set(s * 1.68, 2.1, sz);
        legacyGroup.add(strap);
      }
    }
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.1, 2.1, 4), this.rawhideMat);
    roof.position.y = 4.1; roof.rotation.y = Math.PI / 4; roof.scale.set(0.95, 1, 1.9);
    roof.castShadow = cast; legacyGroup.add(roof);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 6.5), this.darkWoodMat);
    ridge.position.y = 5.1; legacyGroup.add(ridge);

    const logGrp = new THREE.Group();
    logGrp.position.set(0, 1.75, -0.7);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 7.8, 10), this.woodMat);
    beam.rotation.x = Math.PI / 2;
    const bandGeo = new THREE.TorusGeometry(0.41, 0.055, 6, 12);
    for (const bz of [-2.6, -0.8, 1.0, 2.7]) {
      const band = new THREE.Mesh(bandGeo, this.ironMat);
      band.position.z = bz;
      logGrp.add(band);
    }
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.56, 1.4, 8), this.ironMat);
    head.rotation.x = -Math.PI / 2; head.position.z = -4.28;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.44, 0.36, 10), this.darkSteelMat);
    collar.rotation.x = Math.PI / 2; collar.position.z = -3.55;
    const crestRing = new THREE.Mesh(new THREE.TorusGeometry(0.50, 0.05, 5, 12), this.brassMat);
    crestRing.position.z = -3.4;
    // Heavy vertical suspension chains hanging the battering log from the armored shed ridge
    const chainGeo = new THREE.CylinderGeometry(0.045, 0.045, 2.6, 5);
    const chF = new THREE.Mesh(chainGeo, this.ironMat); chF.position.set(0, 3.05, -1.6);
    const chB = new THREE.Mesh(chainGeo, this.ironMat); chB.position.set(0, 3.05, 1.6);
    // Rear oak push-bar handle for assault crew
    const pushBar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 0.16), this.darkWoodMat);
    pushBar.position.set(0, 1.45, 3.8);
    logGrp.add(beam, head, collar, crestRing, chF, chB);
    legacyGroup.add(logGrp, pushBar);
    const wheels: THREE.Object3D[] = [];
    for (const sx of [-1.95, 1.95]) {
      for (const sz of [-2.4, 0, 2.4]) {
        const wh = this.buildSpokedWheelGroup(0.78, 0.34, 8);
        wh.position.set(sx, 0.78, sz); legacyGroup.add(wh); wheels.push(wh);
      }
    }
    this.disposables.push(bandGeo, chainGeo);
    this.scene.add(root);
    return { root, legacyGroup, log: logGrp, wheels, spriteQuad: null };
  }

  private createTowerVisual(state: GameState, factionId: FactionId): TowerVisual {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    const base = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.8, 6.2), this.darkWoodMat);
    base.position.y = 1.1; base.castShadow = cast;
    const body = new THREE.Mesh(new THREE.BoxGeometry(5.0, 9.2, 5.2), this.woodMat);
    body.position.y = 6.0; body.castShadow = cast; body.receiveShadow = true;
    const hideFront = new THREE.Mesh(new THREE.BoxGeometry(5.2, 9.4, 0.35), this.rawhideMat);
    hideFront.position.set(0, 6.0, -2.7);
    root.add(base, body, hideFront);
    for (const yy of [3.2, 6.2, 9.2]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.38, 5.6), this.darkWoodMat);
      band.position.y = yy; root.add(band);
    }
    // Corner iron-bound timber uprights
    const postGeo = new THREE.BoxGeometry(0.32, 9.6, 0.32);
    for (const px of [-2.52, 2.52]) {
      for (const pz of [-2.62, 2.62]) {
        const post = new THREE.Mesh(postGeo, this.ironMat);
        post.position.set(px, 6.0, pz);
        root.add(post);
      }
    }
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.55, 5.8), this.darkWoodMat);
    deck.position.y = 10.8; root.add(deck);
    // Battlement merlons crowning the assault gallery
    const merlonGeo = new THREE.BoxGeometry(0.85, 1.15, 0.32);
    for (const mx of [-2.1, -0.7, 0.7, 2.1]) {
      const mFront = new THREE.Mesh(merlonGeo, this.woodMat);
      mFront.position.set(mx, 11.6, -2.72);
      const mBack = new THREE.Mesh(merlonGeo, this.woodMat);
      mBack.position.set(mx, 11.6, 2.72);
      root.add(mFront, mBack);
    }
    const sideMerlonGeo = new THREE.BoxGeometry(0.32, 1.15, 0.85);
    for (const mz of [-1.8, 0, 1.8]) {
      const mL = new THREE.Mesh(sideMerlonGeo, this.woodMat);
      mL.position.set(-2.62, 11.6, mz);
      const mR = new THREE.Mesh(sideMerlonGeo, this.woodMat);
      mR.position.set(2.62, 11.6, mz);
      root.add(mL, mR);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.6, 5), this.woodMat);
    pole.position.set(2.2, 12.6, 2.2);
    const flag = this.registerAnimatedFlag(root, 2.2, 1.15, 2.2, 13.7, 2.2, this.getClothMat(state, factionId), 2.3, 0.2);
    root.add(pole);
    const bridge = new THREE.Group();
    bridge.position.set(0, 8.2, -2.65);
    const plank = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.32, 5.2), this.darkWoodMat);
    plank.position.set(0, 2.6, 0); plank.rotation.x = Math.PI / 2;
    const railGeo = new THREE.BoxGeometry(0.14, 0.22, 5.2);
    const railL = new THREE.Mesh(railGeo, this.ironMat);
    railL.position.set(-2.05, 2.6, -0.18); railL.rotation.x = Math.PI / 2;
    const railR = railL.clone(); railR.position.x = 2.05;
    bridge.add(plank, railL, railR); root.add(bridge);
    // Corner assault-gallery iron fire braziers & rear climbing ladder rails
    for (const bx of [-2.25, 2.25]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.16, 0.38, 7), this.ironMat);
      cup.position.set(bx, 11.2, -2.3);
      const fl = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.56, 6), new THREE.MeshBasicMaterial({ color: 0xffaa38 }));
      fl.position.set(bx, 11.62, -2.3);
      this.fireCones.push(fl);
      root.add(cup, fl);
    }
    const ladderRailGeo = new THREE.BoxGeometry(0.14, 9.8, 0.14);
    const lrL = new THREE.Mesh(ladderRailGeo, this.darkWoodMat); lrL.position.set(-0.62, 5.4, 2.75);
    const lrR = new THREE.Mesh(ladderRailGeo, this.darkWoodMat); lrR.position.set(0.62, 5.4, 2.75);
    root.add(lrL, lrR);
    // Anchor chains connecting top gallery to drawbridge sides
    const brChainGeo = new THREE.CylinderGeometry(0.04, 0.04, 3.6, 5);
    for (const cx of [-2.12, 2.12]) {
      const ch = new THREE.Mesh(brChainGeo, this.ironMat);
      ch.position.set(cx, 10.1, -2.75); ch.rotation.x = 0.25;
      root.add(ch);
    }
    const wheels: THREE.Object3D[] = [];
    for (const sx of [-2.95, 2.95]) {
      for (const sz of [-2.2, 0, 2.2]) {
        const wh = this.buildSpokedWheelGroup(0.85, 0.40, 8);
        wh.position.set(sx, 0.85, sz); root.add(wh); wheels.push(wh);
      }
    }
    this.disposables.push(postGeo, merlonGeo, sideMerlonGeo, railGeo, ladderRailGeo, brChainGeo);
    this.scene.add(root);
    return { root, bridge, wheels, flag };
  }

  private createLadderVisual(): LadderVisual {
    const root = new THREE.Group();
    const ladderPivot = new THREE.Group();
    for (const ox of [-1.25, 1.25]) {
      for (const rail of [-0.42, 0.42]) {
        const rMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 8.6, 5), this.woodMat);
        rMesh.position.set(ox + rail, 4.3, 0); ladderPivot.add(rMesh);
      }
      for (let ry = 0.7; ry < 8.4; ry += 0.95) {
        const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.88, 5), this.darkWoodMat);
        rung.rotation.z = Math.PI / 2; rung.position.set(ox, ry, 0); ladderPivot.add(rung);
      }
    }
    root.add(ladderPivot);
    this.scene.add(root);
    return { root, ladderPivot };
  }

  // True 3D Counterweight Trebuchet visual!
  private createTrebuchetVisual(): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    const base = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.55, 6.2), this.darkWoodMat);
    base.position.y = 0.65; base.castShadow = cast;
    root.add(base);
    const capGeo = new THREE.BoxGeometry(0.56, 0.64, 0.82);
    for (const sx of [-1.9, 1.9]) {
      const fLeg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 6.6, 0.42), this.woodMat);
      fLeg.position.set(sx, 3.4, -1.1); fLeg.rotation.x = 0.34; fLeg.castShadow = cast;
      const bLeg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 6.6, 0.42), this.woodMat);
      bLeg.position.set(sx, 3.4, 1.1); bLeg.rotation.x = -0.34; bLeg.castShadow = cast;
      const apex = new THREE.Mesh(capGeo, this.ironMat);
      apex.position.set(sx, 6.18, 0);
      root.add(fLeg, bLeg, apex);
    }
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.7, 8), this.ironMat);
    axle.rotation.z = Math.PI / 2; axle.position.y = 6.2;
    root.add(axle);
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 6.2, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 9.8), this.woodMat);
    arm.position.set(0, 0, 1.5); arm.castShadow = cast;
    const tip = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.06, 6, 10), this.ironMat);
    tip.position.set(0, 0, 6.38); tip.rotation.y = Math.PI / 2;
    const slingRope = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 2.2, 5), this.rawhideMat);
    slingRope.position.set(0, -1.05, 6.35);
    const slingStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38, 0), this.rubbleStoneMat);
    slingStone.position.set(0, -2.18, 6.35);
    const cw = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.2, 1.9), this.darkStoneMat);
    cw.position.set(0, -1.35, -3.0); cw.castShadow = cast;
    const cwBandGeo = new THREE.BoxGeometry(2.02, 0.16, 2.02);
    for (const cy of [-0.7, -1.9]) {
      const band = new THREE.Mesh(cwBandGeo, this.ironMat);
      band.position.set(0, cy, -3.0);
      armPivot.add(band);
    }
    armPivot.add(arm, tip, slingRope, slingStone, cw);
    root.add(armPivot);
    // Diagonal horizontal A-frame cross braces & wooden base skid beams
    const crossSkidGeo = new THREE.BoxGeometry(0.36, 0.36, 5.4);
    for (const sx of [-2.1, 2.1]) {
      const skid = new THREE.Mesh(crossSkidGeo, this.darkWoodMat);
      skid.position.set(sx, 0.85, 0); skid.castShadow = cast;
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 2.4), this.darkWoodMat);
      brace.position.set(sx, 3.2, 0);
      root.add(skid, brace);
    }
    for (const sx of [-2.45, 2.45]) {
      for (const sz of [-2.1, 2.1]) {
        const w = this.buildSpokedWheelGroup(0.65, 0.32, 8);
        w.position.set(sx, 0.65, sz); root.add(w);
      }
    }
    this.disposables.push(capGeo, cwBandGeo, crossSkidGeo);
    return { root, armPivot };
  }

  private createCatapultVisual(): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    // Heavy oak wheeled frame
    const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 5.2), this.darkWoodMat);
    frameL.position.set(-1.35, 0.92, 0); frameL.castShadow = cast;
    const frameR = frameL.clone(); frameR.position.x = 1.35;
    const crossF = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.48, 0.5), this.darkWoodMat);
    crossF.position.set(0, 0.92, -2.1); crossF.castShadow = cast;
    const crossB = crossF.clone(); crossB.position.z = 2.1;
    // Vertical torsion stop-beam uprights with iron corner brackets
    const upL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.0, 0.42), this.woodMat);
    upL.position.set(-1.25, 2.3, -0.75); upL.castShadow = cast;
    const upR = upL.clone(); upR.position.x = 1.25;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.42, 0.46), this.darkWoodMat);
    bar.position.set(0, 3.65, -0.75); bar.castShadow = cast;
    const bracketGeo = new THREE.BoxGeometry(0.50, 0.52, 0.56);
    const brL = new THREE.Mesh(bracketGeo, this.ironMat);
    brL.position.set(-1.25, 3.65, -0.75);
    const brR = brL.clone(); brR.position.x = 1.25;
    const stopBand = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.50, 0.52), this.ironMat);
    stopBand.position.set(0, 3.65, -0.75);
    // Twisted rope torsion skein, diagonal upright brace struts & rear winch ratchet drum
    const skein = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 2.75, 10), this.rawhideMat);
    skein.rotation.z = Math.PI / 2; skein.position.set(0, 1.25, 0.4);
    const catBraceGeo = new THREE.BoxGeometry(0.24, 2.6, 0.24);
    const cbL = new THREE.Mesh(catBraceGeo, this.darkWoodMat); cbL.position.set(-1.25, 2.1, 0.35); cbL.rotation.x = -0.68;
    const cbR = cbL.clone(); cbR.position.x = 1.25;
    const winchDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2.6, 8), this.woodMat);
    winchDrum.rotation.z = Math.PI / 2; winchDrum.position.set(0, 1.15, 2.1);
    const winchGear = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 5, 10), this.ironMat);
    winchGear.rotation.y = Math.PI / 2; winchGear.position.set(1.38, 1.15, 2.1);
    root.add(frameL, frameR, crossF, crossB, upL, upR, bar, brL, brR, stopBand, skein, cbL, cbR, winchDrum, winchGear);

    const armPivot = new THREE.Group();
    armPivot.position.set(0, 1.25, 0.4);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 4.9), this.woodMat);
    arm.position.set(0, 1.15, 1.75); arm.rotation.x = 0.52; arm.castShadow = cast;
    const spoon = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.32, 0.46, 10), this.ironMat);
    spoon.position.set(0, 2.35, 3.7); spoon.rotation.x = 0.32;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), this.rubbleStoneMat);
    stone.position.set(0, 2.65, 3.7);
    armPivot.add(arm, spoon, stone);
    root.add(armPivot);

    for (const sx of [-1.68, 1.68]) {
      for (const sz of [-1.85, 1.85]) {
        const w = this.buildSpokedWheelGroup(0.62, 0.30, 8);
        w.position.set(sx, 0.62, sz); root.add(w);
      }
    }
    this.disposables.push(bracketGeo, catBraceGeo);
    return { root, armPivot };
  }

  private createBombardVisual(): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    // Heavy sloped oak gun carriage with iron cheek reinforcement plates
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.55, 5.4), this.darkWoodMat);
    base.position.set(0, 0.85, 0.2); base.castShadow = cast;
    const cheekL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.35, 4.2), this.woodMat);
    cheekL.position.set(-0.98, 1.48, -0.1); cheekL.castShadow = cast;
    const cheekR = cheekL.clone(); cheekR.position.x = 0.98;
    const plateGeo = new THREE.BoxGeometry(0.44, 0.28, 3.6);
    const plateL = new THREE.Mesh(plateGeo, this.ironMat);
    plateL.position.set(-0.98, 2.08, -0.1);
    const plateR = plateL.clone(); plateR.position.x = 0.98;
    // Wooden aiming quoin wedge beneath the breech
    const quoinGeo = new THREE.BoxGeometry(1.15, 0.42, 0.85);
    const quoin = new THREE.Mesh(quoinGeo, this.darkWoodMat);
    quoin.position.set(0, 1.24, 1.38); quoin.rotation.x = 0.14;
    const ammo = this.buildAmmoPyramidGroup(0.24);
    ammo.position.set(2.15, 0, 1.25);
    // Iron-bound black-powder keg resting beside the bombard carriage
    const keg = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.33, 0.88, 9), this.woodMat);
    keg.position.set(-2.05, 0.44, 1.2); keg.castShadow = cast;
    const kegHoop = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.032, 5, 10), this.ironMat);
    kegHoop.rotation.x = Math.PI / 2; kegHoop.position.set(-2.05, 0.66, 1.2);
    root.add(base, cheekL, cheekR, plateL, plateR, quoin, ammo, keg, kegHoop);

    // Banded cast-iron bombard barrel with brass hoops, trunnion caps, dark bore cavity & flared muzzle
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 1.85, 0.1);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.72, 4.6, 14), this.ironMat);
    barrel.rotation.x = Math.PI / 2 - 0.08;
    barrel.position.set(0, 0.12, -0.6); barrel.castShadow = cast;
    const boreMat = new THREE.MeshBasicMaterial({ color: 0x09090b });
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.46, 12), boreMat);
    bore.position.set(0, 0.31, -2.93); bore.rotation.y = Math.PI;
    const muzzleGeo = new THREE.TorusGeometry(0.60, 0.095, 7, 16);
    const muzzle = new THREE.Mesh(muzzleGeo, this.brassMat);
    muzzle.position.set(0, 0.30, -2.86);
    const breech = new THREE.Mesh(new THREE.SphereGeometry(0.68, 10, 8), this.darkSteelMat);
    breech.position.set(0, -0.05, 1.65);
    const cascabelGeo = new THREE.SphereGeometry(0.20, 8, 6);
    const cascabel = new THREE.Mesh(cascabelGeo, this.brassMat);
    cascabel.position.set(0, -0.09, 2.38);
    const trunGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.35, 8);
    trunGeo.rotateZ(Math.PI / 2);
    const trunnions = new THREE.Mesh(trunGeo, this.darkSteelMat);
    trunnions.position.set(0, 0.08, -0.05);
    const ringGeo = new THREE.TorusGeometry(0.64, 0.08, 6, 14);
    for (const rz of [-2.4, -1.2, 0.0, 1.1]) {
      const hoop = new THREE.Mesh(ringGeo, this.goldMat);
      hoop.position.set(0, 0.05 + rz * -0.08, rz);
      armPivot.add(hoop);
    }
    armPivot.add(barrel, bore, muzzle, breech, cascabel, trunnions);
    root.add(armPivot);
    this.disposables.push(boreMat);

    for (const sx of [-1.48, 1.48]) {
      for (const sz of [-1.6, 1.7]) {
        const w = this.buildSpokedWheelGroup(0.76, 0.34, 8);
        w.position.set(sx, 0.76, sz); root.add(w);
      }
    }
    this.disposables.push(plateGeo, quoinGeo, muzzleGeo, cascabelGeo, trunGeo, ringGeo);
    return { root, armPivot };
  }

  private createCannonVisual(variant: 'cannon' | 'culverin' | 'basilisk' | 'grand_bombard'): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    const isGrand = variant === 'grand_bombard';
    const isBasilisk = variant === 'basilisk';
    const isCulverin = variant === 'culverin';
    const scale = isGrand ? 1.32 : isBasilisk ? 1.15 : isCulverin ? 1.04 : 0.96;
    const len = isCulverin ? 6.2 : isBasilisk ? 6.6 : isGrand ? 5.8 : 4.8;
    const rFront = isGrand ? 0.68 : isBasilisk ? 0.44 : isCulverin ? 0.30 : 0.34;
    const rBack = isGrand ? 0.86 : isBasilisk ? 0.58 : isCulverin ? 0.44 : 0.48;

    // Two-cheek oak wheeled field carriage with trail beam & aiming quoin
    const axleGeo = new THREE.BoxGeometry(2.85 * scale, 0.36, 0.45);
    const axle = new THREE.Mesh(axleGeo, this.darkWoodMat);
    axle.position.set(0, 1.05 * scale, -0.45); axle.castShadow = cast;
    const trailGeo = new THREE.BoxGeometry(0.42 * scale, 0.88 * scale, 5.4 * scale);
    const cheekL = new THREE.Mesh(trailGeo, this.woodMat);
    cheekL.position.set(-0.62 * scale, 1.18 * scale, 1.15 * scale);
    cheekL.rotation.x = -0.17; cheekL.castShadow = cast;
    const cheekR = cheekL.clone(); cheekR.position.x = 0.62 * scale;
    const trunCapGeo = new THREE.BoxGeometry(0.48 * scale, 0.24 * scale, 0.52 * scale);
    const capL = new THREE.Mesh(trunCapGeo, this.ironMat);
    capL.position.set(-0.62 * scale, 1.82 * scale, -0.2);
    const capR = capL.clone(); capR.position.x = 0.62 * scale;
    const quoinGeo = new THREE.BoxGeometry(0.84 * scale, 0.36 * scale, 0.72 * scale);
    const quoin = new THREE.Mesh(quoinGeo, this.darkWoodMat);
    quoin.position.set(0, 1.24 * scale, 0.95 * scale); quoin.rotation.x = 0.16;
    const ammo = this.buildAmmoPyramidGroup((isGrand ? 0.24 : 0.15) * scale);
    ammo.position.set(2.15 * scale, 0, 1.15 * scale);
    const kegGeo = new THREE.CylinderGeometry(0.32 * scale, 0.29 * scale, 0.78 * scale, 8);
    const cKeg = new THREE.Mesh(kegGeo, this.woodMat);
    cKeg.position.set(-1.95 * scale, 0.39 * scale, 1.05 * scale); cKeg.castShadow = cast;
    const handspike = new THREE.Mesh(new THREE.CylinderGeometry(0.055 * scale, 0.065 * scale, 2.4 * scale, 6), this.darkWoodMat);
    handspike.rotation.x = Math.PI * 0.42;
    handspike.position.set(0.0, 0.72 * scale, 4.1 * scale);
    root.add(axle, cheekL, cheekR, capL, capR, quoin, ammo, cKeg, handspike);

    // Gleaming cast-bronze or iron barrel with reinforcing rings, dark bore cavity, flared bell muzzle & dolphin handles
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 1.82 * scale, -0.2);
    const barrelMat = isGrand || isBasilisk ? this.brassMat : variant === 'cannon' ? this.brassMat : this.ironMat;
    const trimMat = isGrand || isBasilisk ? this.goldMat : this.darkSteelMat;
    const barrelGeo = new THREE.CylinderGeometry(rFront, rBack, len, 14);
    const barrel = new THREE.Mesh(barrelGeo, barrelMat);
    barrel.rotation.x = Math.PI / 2 - 0.05;
    barrel.position.set(0, 0.14, -len * 0.24); barrel.castShadow = cast;
    const cBoreMat = new THREE.MeshBasicMaterial({ color: 0x09090b });
    const cBore = new THREE.Mesh(new THREE.CircleGeometry(rFront * 0.78, 12), cBoreMat);
    cBore.position.set(0, 0.14 + len * 0.025, -len * 0.745); cBore.rotation.y = Math.PI;
    const muzzleGeo = new THREE.TorusGeometry(rFront * 1.14, Math.max(0.06, rFront * 0.18), 7, 16);
    const muzzle = new THREE.Mesh(muzzleGeo, trimMat);
    muzzle.position.set(0, 0.14 + len * 0.025, -len * 0.73);
    const breechGeo = new THREE.SphereGeometry(rBack * 0.94, 10, 8);
    const breech = new THREE.Mesh(breechGeo, barrelMat);
    breech.position.set(0, 0.02, len * 0.24);
    const cascabelGeo = new THREE.SphereGeometry(rBack * 0.28, 8, 6);
    const cascabel = new THREE.Mesh(cascabelGeo, trimMat);
    cascabel.position.set(0, -0.02, len * 0.24 + rBack * 1.08);
    const ventPan = new THREE.Mesh(new THREE.CylinderGeometry(rBack * 0.16, rBack * 0.20, 0.12 * scale, 6), this.goldMat);
    ventPan.position.set(0, rBack * 0.86, len * 0.16);
    const trunGeo = new THREE.CylinderGeometry(0.11 * scale, 0.11 * scale, 1.75 * scale, 8);
    trunGeo.rotateZ(Math.PI / 2);
    const trunnions = new THREE.Mesh(trunGeo, this.darkSteelMat);
    trunnions.position.set(0, 0.08, -0.1);
    // Twin cast dolphin lifting handles arching atop the gun chase
    const dolphinGeo = new THREE.TorusGeometry(rBack * 0.34, Math.max(0.036, rBack * 0.075), 6, 10, Math.PI);
    dolphinGeo.rotateY(Math.PI / 2);
    for (const dx of [-rBack * 0.32, rBack * 0.32]) {
      const dh = new THREE.Mesh(dolphinGeo, this.goldMat);
      dh.position.set(dx, rBack * 0.88 + 0.08, -len * 0.12);
      armPivot.add(dh);
    }
    const hoopGeo = new THREE.TorusGeometry(rFront * 1.16, 0.065, 6, 14);
    for (const f of [-0.56, -0.22, 0.10, 0.34]) {
      const h = new THREE.Mesh(hoopGeo, trimMat);
      h.position.set(0, 0.12 - f * 0.24, f * len * 0.72);
      armPivot.add(h);
    }
    armPivot.add(barrel, cBore, muzzle, breech, cascabel, ventPan, trunnions);
    root.add(armPivot);
    this.disposables.push(kegGeo, cBoreMat);

    // Tall spoked artillery wheels with iron tires & brass hubs
    const wR = (isGrand ? 1.18 : 1.04) * scale;
    for (const sx of [-1.42 * scale, 1.42 * scale]) {
      const w = this.buildSpokedWheelGroup(wR, 0.28 * scale, 10);
      w.position.set(sx, wR, -0.45);
      root.add(w);
    }
    this.disposables.push(axleGeo, trailGeo, trunCapGeo, quoinGeo, barrelGeo, muzzleGeo, breechGeo, cascabelGeo, trunGeo, dolphinGeo, hoopGeo);
    return { root, armPivot };
  }

  private createRibaultVisual(): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    const bedGeo = new THREE.BoxGeometry(2.8, 0.44, 2.4);
    const bed = new THREE.Mesh(bedGeo, this.darkWoodMat);
    bed.position.set(0, 1.18, 0.1); bed.castShadow = cast;
    const shieldGeo = new THREE.BoxGeometry(3.2, 1.45, 0.22);
    const shield = new THREE.Mesh(shieldGeo, this.woodMat);
    shield.position.set(0, 1.85, -1.05); shield.castShadow = cast;
    const rimBarGeo = new THREE.BoxGeometry(3.28, 0.14, 0.28);
    const rimTop = new THREE.Mesh(rimBarGeo, this.ironMat);
    rimTop.position.set(0, 2.52, -1.05);
    const rimBot = rimTop.clone(); rimBot.position.y = 1.20;
    root.add(bed, shield, rimTop, rimBot);

    // Six parallel bronze-banded organ barrels with iron clamping bars & flared muzzles
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 1.72, 0.05);
    const bGeo = new THREE.CylinderGeometry(0.11, 0.14, 3.1, 8);
    bGeo.rotateX(Math.PI / 2);
    const mGeo = new THREE.TorusGeometry(0.115, 0.028, 5, 10);
    const rbBoreGeo = new THREE.CircleGeometry(0.082, 8);
    const rbBoreMat = new THREE.MeshBasicMaterial({ color: 0x09090b });
    for (let i = 0; i < 6; i++) {
      const ox = (i - 2.5) * 0.40;
      const yaw = (i - 2.5) * -0.05;
      const b = new THREE.Mesh(bGeo, this.ironMat);
      b.position.set(ox, 0, -0.95);
      b.rotation.y = yaw;
      b.castShadow = cast;
      const m = new THREE.Mesh(mGeo, this.brassMat);
      m.position.set(ox + Math.sin(yaw) * -1.52, 0, -0.95 + Math.cos(yaw) * -1.52);
      m.rotation.y = yaw;
      const bore = new THREE.Mesh(rbBoreGeo, rbBoreMat);
      bore.position.set(ox + Math.sin(yaw) * -1.55, 0, -0.95 + Math.cos(yaw) * -1.55);
      bore.rotation.y = yaw + Math.PI;
      armPivot.add(b, m, bore);
    }
    this.disposables.push(rbBoreGeo, rbBoreMat);
    const clampGeo = new THREE.BoxGeometry(2.55, 0.14, 0.16);
    for (const cz of [-0.15, -1.45]) {
      const clamp = new THREE.Mesh(clampGeo, this.darkSteelMat);
      clamp.position.set(0, 0.12, cz);
      armPivot.add(clamp);
    }
    root.add(armPivot);

    for (const sx of [-1.52, 1.52]) {
      const w = this.buildSpokedWheelGroup(0.95, 0.26, 10);
      w.position.set(sx, 0.95, -0.15);
      root.add(w);
    }
    this.disposables.push(bedGeo, shieldGeo, rimBarGeo, bGeo, mGeo, clampGeo);
    return { root, armPivot };
  }

  private createMortarVisual(): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    // Heavy flat timber mortar sled with iron corner bands & rope rings
    const sledGeo = new THREE.BoxGeometry(3.2, 0.85, 4.2);
    const sled = new THREE.Mesh(sledGeo, this.darkWoodMat);
    sled.position.set(0, 0.45, 0.1); sled.castShadow = cast;
    const cheekGeo = new THREE.BoxGeometry(0.45, 1.15, 2.4);
    const cL = new THREE.Mesh(cheekGeo, this.woodMat);
    cL.position.set(-1.15, 1.32, 0.0);
    const cR = cL.clone(); cR.position.x = 1.15;
    const capGeo = new THREE.BoxGeometry(0.52, 0.24, 0.56);
    const capL = new THREE.Mesh(capGeo, this.ironMat);
    capL.position.set(-1.15, 1.88, 0.15);
    const capR = capL.clone(); capR.position.x = 1.15;
    const ringGeo = new THREE.TorusGeometry(0.18, 0.045, 6, 10);
    for (const rz of [-1.35, 1.55]) {
      for (const rx of [-1.62, 1.62]) {
        const ring = new THREE.Mesh(ringGeo, this.ironMat);
        ring.position.set(rx, 0.58, rz);
        ring.rotation.y = Math.PI / 2;
        root.add(ring);
      }
    }
    // Stacked heavy siege bombs with glowing slow-match fuses resting on the mortar sled rear deck
    const shellGeo = new THREE.SphereGeometry(0.28, 9, 7);
    const fuseSparkMat = new THREE.MeshBasicMaterial({ color: 0xffaa38 });
    const sh1 = new THREE.Mesh(shellGeo, this.darkSteelMat); sh1.position.set(-0.42, 1.14, 1.62);
    const sh2 = new THREE.Mesh(shellGeo, this.darkSteelMat); sh2.position.set(0.42, 1.14, 1.62);
    const fs1 = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5), fuseSparkMat); fs1.position.set(-0.42, 1.44, 1.62);
    const fs2 = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5), fuseSparkMat); fs2.position.set(0.42, 1.44, 1.62);
    root.add(sled, cL, cR, capL, capR, sh1, sh2, fs1, fs2);

    // Wide stubby cast-bronze mortar bowl tilted 50 deg upward with dark interior bore & dolphin ears!
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 1.55, 0.15);
    const bowlGeo = new THREE.CylinderGeometry(0.92, 0.72, 2.15, 16);
    const bowl = new THREE.Mesh(bowlGeo, this.brassMat);
    bowl.rotation.x = Math.PI * 0.22;
    bowl.position.set(0, 0.65, -0.45); bowl.castShadow = cast;
    const mBoreMat = new THREE.MeshBasicMaterial({ color: 0x09090b });
    const mBore = new THREE.Mesh(new THREE.CircleGeometry(0.76, 14), mBoreMat);
    mBore.rotation.x = Math.PI * 0.22 - Math.PI / 2;
    mBore.position.set(0, 1.47, -1.09);
    const rimGeo = new THREE.TorusGeometry(0.94, 0.11, 6, 16);
    const rim = new THREE.Mesh(rimGeo, this.goldMat);
    rim.rotation.x = Math.PI * 0.22 + Math.PI / 2;
    rim.position.set(0, 1.48, -1.10);
    const breechBandGeo = new THREE.TorusGeometry(0.76, 0.09, 6, 16);
    const breechBand = new THREE.Mesh(breechBandGeo, this.darkSteelMat);
    breechBand.rotation.x = Math.PI * 0.22 + Math.PI / 2;
    breechBand.position.set(0, -0.02, 0.06);
    armPivot.add(bowl, mBore, rim, breechBand);
    root.add(armPivot);

    this.disposables.push(sledGeo, cheekGeo, capGeo, ringGeo, shellGeo, fuseSparkMat, mBoreMat, bowlGeo, rimGeo, breechBandGeo);
    return { root, armPivot };
  }

  // ---------- Formation Layouts (Strictly Clamped Inside Walls!) ----------
  private computeFormationSlots(u: BattleUnit, maxCount: number, wallWidthWorld = 21.5): SoldierSlot[] {
    const slots: SoldierSlot[] = [];
    const isCav = u.role === 'cavalry' || u.role === 'horse_archer';
    if (u.role === 'siege') return [{ ox: 0, oz: 0, phase: 0 }];
    if (u.onWall) {
      const cols = Math.min(14, Math.max(4, Math.ceil(maxCount / 4)));
      const rows = Math.ceil(maxCount / cols);
      const usableW = Math.min(13.2, Math.max(7.5, wallWidthWorld * 0.62));
      const sx = usableW / Math.max(1, cols - 1);
      const sz = Math.min(0.95, 3.1 / Math.max(1, rows - 1));
      for (let i = 0; i < maxCount; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        slots.push({ ox: (col - (cols - 1) * 0.5) * sx, oz: (row - (rows - 1) * 0.5) * sz + 0.25, phase: i * 0.73 });
      }
      return slots;
    }

    const baseX = isCav ? 2.25 : u.formation === 'loose' ? 1.88 : u.formation === 'shield_wall' || u.formation === 'pike_wall' ? 1.06 : 1.26;
    const baseZ = isCav ? 2.65 : u.formation === 'loose' ? 1.82 : u.formation === 'shield_wall' || u.formation === 'pike_wall' ? 1.08 : 1.32;
    if (u.formation === 'schiltrom') {
      // Concentric outward-facing circular spear ring (authentic Medieval II Schiltrom!)
      const innerR = Math.max(2.0, Math.sqrt(maxCount) * 0.42);
      const outerCount = Math.max(6, Math.round(maxCount * 0.62));
      const innerCount = Math.max(0, maxCount - outerCount);
      for (let i = 0; i < outerCount; i++) {
        const ang = (i / outerCount) * Math.PI * 2;
        slots.push({ ox: Math.sin(ang) * (innerR + 1.15), oz: -Math.cos(ang) * (innerR + 1.15), phase: i * 0.71 });
      }
      for (let i = 0; i < innerCount; i++) {
        const ang = (i / Math.max(1, innerCount)) * Math.PI * 2 + 0.25;
        slots.push({ ox: Math.sin(ang) * innerR, oz: -Math.cos(ang) * innerR, phase: (outerCount + i) * 0.71 });
      }
      return slots;
    }
    if (u.formation === 'wedge') {
      let placed = 0; let row = 0;
      while (placed < maxCount) {
        const rc = Math.min(maxCount - placed, 1 + row * 2);
        for (let c = 0; c < rc; c++) {
          slots.push({ ox: (c - (rc - 1) * 0.5) * baseX * 0.96, oz: row * baseZ * 0.92 - 2.6, phase: placed * 0.81 });
          placed++;
        }
        row++;
      }
      return slots;
    }
    if (u.formation === 'square') {
      const side = Math.max(4, Math.ceil(Math.sqrt(maxCount) * 1.15));
      for (let i = 0; i < maxCount; i++) {
        const col = i % side; const row = Math.floor(i / side);
        slots.push({ ox: (col - (side - 1) * 0.5) * baseX * 0.92, oz: (row - (Math.ceil(maxCount / side) - 1) * 0.5) * baseZ * 0.92, phase: i * 0.67 });
      }
      return slots;
    }
    const cols = isCav ? 8 : 18;
    const rows = Math.ceil(maxCount / cols);
    for (let i = 0; i < maxCount; i++) {
      const col = i % cols; const row = Math.floor(i / cols);
      const jx = u.formation === 'loose' ? ((i * 19) % 7 - 3) * 0.14 : 0;
      const jz = u.formation === 'loose' ? ((i * 13) % 7 - 3) * 0.14 : 0;
      slots.push({ ox: (col - (cols - 1) * 0.5) * baseX + jx, oz: (row - (rows - 1) * 0.5) * baseZ + jz, phase: i * 0.87 });
    }
    return slots;
  }

  private getFletchMat(color: string): THREE.MeshBasicMaterial {
    let m = this.fletchMatCache.get(color);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
      this.fletchMatCache.set(color, m);
      this.disposables.push(m);
    }
    return m;
  }

  // ---------- Create True 3D Multi-Part Medieval Regiment (PC-Grade AoE4 Units!) ----------
  private createRegimentVisual(state: GameState, u: BattleUnit): RegimentVisual {
    const color = state.factions[u.factionId].color;
    const shieldMat = this.getShieldMat(state, u.factionId);
    const tunicMat = this.getTunicMat(state, u.factionId);
    const root = new THREE.Group();
    const isCav = u.role === 'cavalry' || u.role === 'horse_archer';
    const isSiege = u.role === 'siege';
    const isPike = u.role === 'polearm';
    const isMissile = u.role === 'missile' || u.role === 'horse_archer';
    const isFirearm = isFirearmWeapon(UNIT_STATS[u.type]?.weapon);
    const isHeavy = u.role === 'cavalry' || u.hpPerMan >= 30;
    const armorLv = u.armorLevel ?? 0;
    const plateHelmMat = armorLv >= 5 ? this.renaissancePlateMat : armorLv >= 3 ? this.gothicPlateMat : isHeavy ? this.flutedSteelMat : this.steelMat;
    const plateArmorMat = armorLv >= 5 ? this.renaissancePlateMat : armorLv >= 3 ? this.gothicPlateMat : isHeavy || isPike ? this.lamellarMat : this.darkSteelMat;

    const maxCount = isSiege ? 1 : isCav ? 32 : 84;
    const ringRadius = isSiege ? 5.6 : isCav ? 10.6 : 12.2;
    // Medieval II crisp rectangular formation footprint frame (sized dynamically to unit width x depth!)
    const ringGeo = new THREE.BufferGeometry();
    const rx0 = isSiege ? 4.4 : isCav ? 8.2 : 9.4;
    const rz0 = isSiege ? 3.8 : isCav ? 4.8 : 4.2;
    const ringPts = [
      new THREE.Vector3(-rx0, 0, -rz0),
      new THREE.Vector3(rx0, 0, -rz0),
      new THREE.Vector3(rx0, 0, rz0),
      new THREE.Vector3(-rx0, 0, rz0),
      new THREE.Vector3(-rx0, 0, -rz0),
    ];
    ringGeo.setFromPoints(ringPts);
    const ringMat = new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.0 });
    const ring = new THREE.Line(ringGeo, ringMat) as unknown as THREE.Mesh;
    ring.position.y = 0.22;
    root.add(ring);

    const chevGeo = new THREE.ConeGeometry(0.95, 1.85, 3);
    chevGeo.rotateX(-Math.PI / 2);
    const chevMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92 });
    const chevron = new THREE.Mesh(chevGeo, chevMat);
    chevron.position.set(0, 0.18, -ringRadius - 0.85);
    root.add(chevron);

    // Towering Iconic Medieval II Royal Heraldic Standard Banner & Gilded Commander Bodyguard Standard!
    const isHero = Boolean(u.commanderBodyguard);
    const bannerMat = this.getClothMat(state, u.factionId);
    const poleH = isHero ? 12.6 : isCav ? 10.8 : 9.4;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(isHero ? 0.095 : 0.075, isHero ? 0.13 : 0.10, poleH, 6), this.darkWoodMat);
    pole.position.set(0, poleH * 0.5, 0.2); pole.castShadow = !this.isSoftware;
    const finial = new THREE.Mesh(
      isHero ? new THREE.OctahedronGeometry(0.32, 0) : new THREE.ConeGeometry(0.18, 0.52, 6),
      isHero ? this.goldMat : this.brightSteelMat
    );
    finial.position.set(0, poleH + (isHero ? 0.28 : 0.22), 0.2);
    const flagW = isHero ? 5.6 : isCav ? 4.9 : 3.8;
    const flagH = isHero ? 2.15 : isCav ? 1.7 : 2.4;
    const flagGeo = new THREE.PlaneGeometry(flagW, flagH, 6, 1);
    flagGeo.translate(flagW * 0.5, 0, 0);
    if (isCav) {
      // Tapered swallowtail cavalry knight pennant (exact Screenshot #2 silhouette!)
      const fPos = flagGeo.attributes.position;
      for (let vi = 0; vi < fPos.count; vi++) {
        const vx = fPos.getX(vi);
        const tTail = vx / flagW;
        fPos.setY(vi, fPos.getY(vi) * (1 - tTail * 0.62));
      }
      fPos.needsUpdate = true;
    }
    const flagCloth = new THREE.Mesh(flagGeo, bannerMat);
    flagCloth.position.set(0.04, poleH - flagH * 0.52, 0.2);
    // Gleaming brass ferrule collar beneath every finial + gilded crossbar & twin crest tassels for royal standards
    const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(isHero ? 0.14 : 0.105, isHero ? 0.13 : 0.10, 0.28, 7), this.goldMat);
    ferrule.position.set(0, poleH - 0.12, 0.2);
    root.add(pole, finial, ferrule, flagCloth);
    if (isHero) {
      const heroBar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, flagW * 0.9, 6), this.goldMat);
      heroBar.rotation.z = Math.PI / 2;
      heroBar.position.set(flagW * 0.42, poleH - 0.04, 0.2);
      const tasselGeo = new THREE.ConeGeometry(0.11, 0.42, 6);
      const tL = new THREE.Mesh(tasselGeo, this.goldMat); tL.position.set(0.1, poleH - 0.34, 0.2); tL.rotation.x = Math.PI;
      const tR = new THREE.Mesh(tasselGeo, this.goldMat); tR.position.set(flagW * 0.86, poleH - 0.34, 0.2); tR.rotation.x = Math.PI;
      root.add(heroBar, tL, tR);
    }

    const cast = !this.isSoftware;
    let bodyMesh: THREE.InstancedMesh;
    let shouldersOrHeadMesh: THREE.InstancedMesh;
    let legsOrNeckMesh: THREE.InstancedMesh;
    let legRMesh: THREE.InstancedMesh;
    let helmMesh: THREE.InstancedMesh;
    let weaponMesh: THREE.InstancedMesh;
    let weaponShaftMesh: THREE.InstancedMesh | null = null;
    let shieldMesh: THREE.InstancedMesh | null = null;
    let bardingMesh: THREE.InstancedMesh | null = null;
    let riderBodyMesh: THREE.InstancedMesh | null = null;
    let plumeMesh: THREE.InstancedMesh | null = null;
    let tackMesh: THREE.InstancedMesh | null = null;
    let skinMesh: THREE.InstancedMesh | null = null;
    let lancePennantMesh: THREE.InstancedMesh | null = null;
    let trebArmPivot: THREE.Group | null = null;
    let trebRoot: THREE.Group | null = null;

    if (isCav) {
      // Sculpted Armored Warhorse (Oiled Lamellar Barding + Leather Tack/Mane/Tail + Chamfron + Brass Phalerae + Pale Plume + Raised Shield + Human Face + Lance Pennant!)
      bodyMesh = new THREE.InstancedMesh(this.cavHorseBodyGeo, this.horseCoatMat, maxCount);
      tackMesh = new THREE.InstancedMesh(this.cavTackGeo, this.saddleLeatherMat, maxCount);
      legsOrNeckMesh = new THREE.InstancedMesh(this.cavLegsFrontGeo, this.horseCoatMat, maxCount);
      legRMesh = new THREE.InstancedMesh(this.cavLegsBackGeo, this.horseCoatMat, maxCount);
      shouldersOrHeadMesh = new THREE.InstancedMesh(this.cavBrassGeo, this.brassMat, maxCount);
      bardingMesh = new THREE.InstancedMesh(this.cavBardingGeo, armorLv >= 3 ? plateArmorMat : this.lamellarMat, maxCount);
      riderBodyMesh = new THREE.InstancedMesh(this.cavRiderTorsoGeo, isHeavy || armorLv >= 4 ? plateArmorMat : tunicMat, maxCount);
      helmMesh = new THREE.InstancedMesh(this.cavRiderHelmGeo, plateHelmMat, maxCount);
      skinMesh = new THREE.InstancedMesh(this.cavFaceGeo, this.skinMat, maxCount);
      plumeMesh = new THREE.InstancedMesh(this.cavPlumeGeo, this.plumeMat, maxCount);
      if (isFirearm) {
        weaponMesh = new THREE.InstancedMesh(this.cavPistolGeo, this.ironMat, maxCount);
      } else if (isMissile) {
        weaponMesh = new THREE.InstancedMesh(this.infBowGeo, this.woodMat, maxCount);
      } else {
        weaponShaftMesh = new THREE.InstancedMesh(this.cavLanceShaftGeo, this.darkWoodMat, maxCount);
        weaponMesh = new THREE.InstancedMesh(this.cavLanceHeadGeo, this.brightSteelMat, maxCount);
        lancePennantMesh = new THREE.InstancedMesh(this.cavLancePennantGeo, bannerMat, maxCount);
      }
      shieldMesh = new THREE.InstancedMesh(this.cavShieldGeo, shieldMat, maxCount);
      for (let i = 0; i < maxCount; i++) {
        // Rich Bannerlord warhorse coats: obsidian black, dappled silver-grey, warm buckskin, deep mahogany bay, rich chestnut
        const coat = i % 6 === 0 ? 0x261d18 : i % 5 === 0 ? 0xcad0d6 : i % 4 === 0 ? 0xa3855c : i % 3 === 0 ? 0x4f2b16 : 0x7c4322;
        this._col.setHex(coat);
        bodyMesh.setColorAt(i, this._col);
        legsOrNeckMesh.setColorAt(i, this._col);
        legRMesh.setColorAt(i, this._col);
        const hShade = 0.88 + ((i * 29) % 7) * 0.04;
        this._col.setRGB(hShade, hShade * 0.99, hShade * 0.96);
        helmMesh.setColorAt(i, this._col);
        const bShade = 0.86 + ((i * 19) % 8) * 0.036;
        this._col.setRGB(bShade * 1.04, bShade * 0.96, bShade * 0.90);
        bardingMesh.setColorAt(i, this._col);
        riderBodyMesh.setColorAt(i, this._col);
        // Varied dark leather tack & mane/tail shades (deep chestnut to oiled espresso black)
        this._col.setHex(i % 4 === 0 ? 0x1e1612 : i % 3 === 0 ? 0x3b2416 : 0x2a1a11);
        tackMesh.setColorAt(i, this._col);
        // Natural weathered warrior skin tones
        this._col.setHex(i % 4 === 0 ? 0xd0a27d : i % 3 === 0 ? 0xb48460 : 0xc49570);
        skinMesh.setColorAt(i, this._col);
        // Subtle variation between ivory, silver-cream & dusty auburn horsehair plumes
        this._col.setHex(i % 5 === 0 ? 0xe6d4b2 : i % 3 === 0 ? 0xf6f0e4 : 0xdccbb4);
        plumeMesh.setColorAt(i, this._col);
      }
      if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
      if (tackMesh.instanceColor) tackMesh.instanceColor.needsUpdate = true;
      if (skinMesh.instanceColor) skinMesh.instanceColor.needsUpdate = true;
      if (legsOrNeckMesh.instanceColor) legsOrNeckMesh.instanceColor.needsUpdate = true;
      if (legRMesh.instanceColor) legRMesh.instanceColor.needsUpdate = true;
      if (helmMesh.instanceColor) helmMesh.instanceColor.needsUpdate = true;
      if (bardingMesh.instanceColor) bardingMesh.instanceColor.needsUpdate = true;
      if (riderBodyMesh.instanceColor) riderBodyMesh.instanceColor.needsUpdate = true;
      if (plumeMesh.instanceColor) plumeMesh.instanceColor.needsUpdate = true;
      [bodyMesh, tackMesh, legsOrNeckMesh, legRMesh, shouldersOrHeadMesh, bardingMesh, riderBodyMesh, helmMesh, skinMesh, plumeMesh, weaponMesh, shieldMesh].forEach((m) => {
        m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; root.add(m);
      });
      if (weaponShaftMesh) {
        weaponShaftMesh.castShadow = cast; weaponShaftMesh.receiveShadow = true; weaponShaftMesh.frustumCulled = false; root.add(weaponShaftMesh);
      }
      if (lancePennantMesh) {
        lancePennantMesh.castShadow = cast; lancePennantMesh.receiveShadow = true; lancePennantMesh.frustumCulled = false; root.add(lancePennantMesh);
      }
    } else {
      // Sculpted Medieval Infantry / Pikemen / Swordsmen / Archers (Lamellar Armor, Fluted Spangenhelms, Aventails & Human Faces!)
      bodyMesh = new THREE.InstancedMesh(this.infTorsoGeo, tunicMat, maxCount);
      shouldersOrHeadMesh = new THREE.InstancedMesh(this.infShoulderGeo, plateArmorMat, maxCount);
      legsOrNeckMesh = new THREE.InstancedMesh(this.infLegLGeo, isHeavy || armorLv >= 4 ? this.darkSteelMat : this.leatherMat, maxCount);
      legRMesh = new THREE.InstancedMesh(this.infLegRGeo, isHeavy || armorLv >= 4 ? this.darkSteelMat : this.leatherMat, maxCount);
      helmMesh = new THREE.InstancedMesh(isHeavy || armorLv >= 4 ? this.infHelmGreatGeo : this.infHelmKettleGeo, plateHelmMat, maxCount);
      skinMesh = new THREE.InstancedMesh(this.infFaceGeo, this.skinMat, maxCount);
      for (let i = 0; i < maxCount; i++) {
        this._col.setHex(i % 4 === 0 ? 0xd2a47e : i % 3 === 0 ? 0xb48460 : 0xc69874);
        skinMesh.setColorAt(i, this._col);
      }
      if (skinMesh.instanceColor) skinMesh.instanceColor.needsUpdate = true;
      skinMesh.castShadow = cast; skinMesh.receiveShadow = true; skinMesh.frustumCulled = false; root.add(skinMesh);
      if (isHeavy) {
        plumeMesh = new THREE.InstancedMesh(this.infPlumeGeo, this.plumeMat, maxCount);
        plumeMesh.castShadow = cast; plumeMesh.receiveShadow = true; plumeMesh.frustumCulled = false; root.add(plumeMesh);
      }
      if (isFirearm) {
        weaponMesh = new THREE.InstancedMesh(this.infMusketGeo, this.ironMat, maxCount);
      } else if (isMissile) {
        weaponMesh = new THREE.InstancedMesh(this.infBowGeo, this.woodMat, maxCount);
      } else if (isPike) {
        weaponShaftMesh = new THREE.InstancedMesh(this.infPikeShaftGeo, this.darkWoodMat, maxCount);
        weaponMesh = new THREE.InstancedMesh(this.infPikeHeadGeo, this.brightSteelMat, maxCount);
      } else {
        weaponShaftMesh = new THREE.InstancedMesh(this.infSwordGripGeo, this.leatherMat, maxCount);
        weaponMesh = new THREE.InstancedMesh(this.infSwordGeo, this.brightSteelMat, maxCount);
      }
      if (!isMissile && !isSiege) {
        shieldMesh = new THREE.InstancedMesh(this.infShieldGeo, shieldMat, maxCount);
      }
      for (let i = 0; i < maxCount; i++) {
        const shade = 0.82 + ((i * 37) % 10) * 0.036;
        this._col.setRGB(shade, shade * 0.99, shade * 0.96);
        bodyMesh.setColorAt(i, this._col);
        const legHex = isHeavy ? (i % 3 === 0 ? 0xa0a8b2 : 0x7e8690) : (i % 4 === 0 ? 0x624632 : i % 3 === 0 ? 0x4b3828 : 0x725840);
        this._col.setHex(legHex);
        legsOrNeckMesh.setColorAt(i, this._col);
        legRMesh.setColorAt(i, this._col);
        const hShade = 0.84 + ((i * 23) % 8) * 0.04;
        this._col.setRGB(hShade, hShade, hShade * 1.02);
        helmMesh.setColorAt(i, this._col);
        shouldersOrHeadMesh.setColorAt(i, this._col);
      }
      if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
      if (legsOrNeckMesh.instanceColor) legsOrNeckMesh.instanceColor.needsUpdate = true;
      if (legRMesh.instanceColor) legRMesh.instanceColor.needsUpdate = true;
      if (helmMesh.instanceColor) helmMesh.instanceColor.needsUpdate = true;
      if (shouldersOrHeadMesh.instanceColor) shouldersOrHeadMesh.instanceColor.needsUpdate = true;
      [bodyMesh, shouldersOrHeadMesh, legsOrNeckMesh, legRMesh, helmMesh, weaponMesh].forEach((m) => {
        m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; root.add(m);
      });
      if (weaponShaftMesh) {
        weaponShaftMesh.castShadow = cast; weaponShaftMesh.receiveShadow = true; weaponShaftMesh.frustumCulled = false; root.add(weaponShaftMesh);
      }
      if (shieldMesh) {
        shieldMesh.castShadow = cast; shieldMesh.receiveShadow = true; shieldMesh.frustumCulled = false; root.add(shieldMesh);
      }
    }

    if (isSiege) {
      bodyMesh.visible = false; shouldersOrHeadMesh.visible = false; legsOrNeckMesh.visible = false; legRMesh.visible = false;
      helmMesh.visible = false; weaponMesh.visible = false;
      if (weaponShaftMesh) weaponShaftMesh.visible = false;
      if (skinMesh) skinMesh.visible = false;
      if (plumeMesh) plumeMesh.visible = false;
      if (tackMesh) tackMesh.visible = false;
      if (lancePennantMesh) lancePennantMesh.visible = false;
      if (u.type === 'catapult') {
        const ct = this.createCatapultVisual();
        trebRoot = ct.root; trebArmPivot = ct.armPivot;
        root.add(ct.root);
      } else if (u.type === 'bombard') {
        const bm = this.createBombardVisual();
        trebRoot = bm.root; trebArmPivot = bm.armPivot;
        root.add(bm.root);
      } else if (u.type === 'cannon' || u.type === 'culverin' || u.type === 'basilisk' || u.type === 'grand_bombard') {
        const cn = this.createCannonVisual(u.type);
        trebRoot = cn.root; trebArmPivot = cn.armPivot;
        root.add(cn.root);
      } else if (u.type === 'ribault') {
        const rb = this.createRibaultVisual();
        trebRoot = rb.root; trebArmPivot = rb.armPivot;
        root.add(rb.root);
      } else if (u.type === 'mortar') {
        const mt = this.createMortarVisual();
        trebRoot = mt.root; trebArmPivot = mt.armPivot;
        root.add(mt.root);
      } else {
        const tr = this.createTrebuchetVisual();
        trebRoot = tr.root; trebArmPivot = tr.armPivot;
        root.add(tr.root);
      }
    }

    const spriteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.78,
      metalness: 0.14,
      fog: true,
    });
    const spriteMesh = new THREE.InstancedMesh(this.spriteQuadGeo, spriteMat, maxCount);
    spriteMesh.visible = false;
    root.add(spriteMesh);

    const legacyMeshes: THREE.Object3D[] = [bodyMesh, shouldersOrHeadMesh, legsOrNeckMesh, legRMesh, helmMesh, weaponMesh];
    if (weaponShaftMesh) legacyMeshes.push(weaponShaftMesh);
    if (shieldMesh) legacyMeshes.push(shieldMesh);
    if (bardingMesh) legacyMeshes.push(bardingMesh);
    if (riderBodyMesh) legacyMeshes.push(riderBodyMesh);
    if (trebRoot) legacyMeshes.push(trebRoot);

    const footAoMesh = new THREE.InstancedMesh(this.footAoGeo, this.footAoMat, maxCount);
    footAoMesh.frustumCulled = false;
    root.add(footAoMesh);

    const slots = this.computeFormationSlots(u, maxCount);
    const { canvas: hpCanvas, ctx: hpCtx, tex: hpTex } = makeUnitBannerTex();
    const hpMat = new THREE.SpriteMaterial({ map: hpTex, transparent: true, depthTest: false });
    const hpSprite = new THREE.Sprite(hpMat);
    hpSprite.scale.set(5.4, 1.05, 1);
    hpSprite.position.set(0, isSiege ? 10.9 : isCav ? 12.1 : 10.6, 0);
    root.add(hpSprite);

    // Live 3D Terrain-Hugging Order Trajectory (16 segments!) + Destination Diamond & Bold Arrowhead Chevron
    const initPts = Array.from({ length: 16 }, () => new THREE.Vector3());
    const lineGeo = new THREE.BufferGeometry().setFromPoints(initPts);
    const lineMat = new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.92, depthTest: false });
    const orderLine = new THREE.Line(lineGeo, lineMat);
    orderLine.visible = false;
    orderLine.renderOrder = 20;
    this.scene.add(orderLine);

    const mGeo = new THREE.RingGeometry(0.95, 1.55, 4);
    mGeo.rotateX(-Math.PI / 2);
    const mMat = new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthTest: false });
    const orderMarker = new THREE.Mesh(mGeo, mMat);
    orderMarker.visible = false;
    orderMarker.renderOrder = 21;
    this.scene.add(orderMarker);

    const aGeo = new THREE.ConeGeometry(1.05, 2.35, 4);
    aGeo.rotateX(Math.PI / 2);
    const aMat = new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.94, depthTest: false });
    const orderArrow = new THREE.Mesh(aGeo, aMat);
    orderArrow.visible = false;
    orderArrow.renderOrder = 22;
    this.scene.add(orderArrow);

    this.disposables.push(spriteMat, ringGeo, ringMat, chevGeo, chevMat, hpTex, hpMat, lineGeo, lineMat, mGeo, mMat, aGeo, aMat);

    this.scene.add(root);
    return {
      root, isCav, isSiege,
      spriteMesh, spriteMat, spriteActive: false, lastSpriteDir: -1, lastSpriteVer: -1, spriteAspect: 0.72, legacyMeshes,
      bodyMesh, shouldersOrHeadMesh, legsOrNeckMesh, legRMesh, helmMesh, weaponMesh, weaponShaftMesh,
      shieldMesh, bardingMesh, riderBodyMesh, plumeMesh, tackMesh, skinMesh, lancePennantMesh, footAoMesh, trebArmPivot, trebRoot,
      slots, maxCount, lastFormation: u.formation, lastOnWall: Boolean(u.onWall), lastWallSecId: -1,
      prevShowCount: maxCount, ring, chevron, flagCloth, hpSprite, hpCanvas, hpCtx, hpTex,
      orderLine, orderMarker, orderArrow,
      lastMen: -1, lastMorale: -1, lastSelected: false, lastRouting: false, color,
    };
  }

  private getFallenMat(color: string): THREE.MeshStandardMaterial {
    let m = this.fallenMatCache.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0.08 });
      this.fallenMatCache.set(color, m);
      this.disposables.push(m);
    }
    return m;
  }

  private spawnGroundDecal(wx: number, wz: number, kind: 'blood' | 'scorch', radius: number) {
    if (this.groundDecals.length >= 96) {
      const old = this.groundDecals.shift()!;
      this.scene.remove(old.mesh);
    }
    const mesh = new THREE.Mesh(this.decalGeo, kind === 'blood' ? this.bloodMat : this.scorchMat);
    const gy = this.heightAt(wx, wz);
    mesh.position.set(wx, gy + 0.08, wz);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    mesh.scale.set(radius * 2, 1, radius * 2);
    this.scene.add(mesh);
    this.groundDecals.push({ mesh, age: 0, maxAge: kind === 'scorch' ? 55 : 38 });
  }

  private spawnDustPuff(wx: number, wz: number, speedScale: number) {
    const i = this.dustCursor;
    this.dustCursor = (this.dustCursor + 1) % this.dustCount;
    const gy = this.heightAt(wx, wz);
    this.dustPositions[i * 3] = wx + (Math.random() - 0.5) * 3.8;
    this.dustPositions[i * 3 + 1] = gy + 0.45 + Math.random() * 0.6;
    this.dustPositions[i * 3 + 2] = wz + (Math.random() - 0.5) * 3.8;
    this.dustVel[i * 3] = (Math.random() - 0.5) * 1.4;
    this.dustVel[i * 3 + 1] = 0.8 + Math.random() * 1.1 * speedScale;
    this.dustVel[i * 3 + 2] = (Math.random() - 0.5) * 1.4;
    this.dustAge[i] = 0;
    this.dustMaxAge[i] = 1.4 + Math.random() * 1.1;
  }

  private spawnSlashArc(wx: number, wy: number, wz: number, yaw: number, isHeavy: boolean) {
    if (this.slashArcs.length > 28) return;
    const mat = new THREE.MeshBasicMaterial({
      color: isHeavy ? 0xffe49e : 0xeef5fc,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.slashArcGeo, mat);
    mesh.position.set(wx, wy, wz);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.set(
      (Math.random() - 0.5) * 0.9 - 0.35,
      yaw + (Math.random() - 0.5) * 1.1,
      (Math.random() - 0.5) * 1.8
    );
    const sc = isHeavy ? 1.45 : 1.05;
    mesh.scale.set(sc, sc, sc);
    this.scene.add(mesh);
    this.slashArcs.push({ mesh, age: 0, maxAge: 0.22, spin: (Math.random() > 0.5 ? 1 : -1) * 5.2 });
  }

  private spawnFallenBody(wx: number, wz: number, color: string) {
    if (this.fallenBodies.length > 72) {
      const old = this.fallenBodies.shift()!;
      this.scene.remove(old.mesh);
    }
    const ox = wx + (Math.random() - 0.5) * 5.4;
    const oz = wz + (Math.random() - 0.5) * 5.4;
    const gy = this.heightAt(ox, oz);
    const g = new THREE.Group();
    // Start pitched upright so the body visibly collapses & slams to the earth!
    g.position.set(ox, gy + 0.95, oz);
    const fallDir = Math.random() > 0.5 ? 1 : -1;
    g.rotation.set(fallDir * -1.35, Math.random() * Math.PI * 2, 0);
    const bodyMat = this.getFallenMat(color);
    const body = new THREE.Mesh(this.fallenBodyGeo, bodyMat);
    const helm = new THREE.Mesh(this.fallenHelmGeo, this.steelMat);
    helm.position.set(0, 0.14, -0.70);
    const sh = new THREE.Mesh(this.fallenShieldGeo, this.darkWoodMat);
    sh.position.set(0.46, 0.04, 0.14);
    sh.rotation.y = 0.45;
    const weapon = new THREE.Mesh(this.infSwordGeo, this.steelMat);
    weapon.position.set(-0.56, 0.06, -0.05);
    weapon.rotation.set(Math.PI * 0.48, 0.42, Math.PI * 0.35);
    const pool = new THREE.Mesh(this.fallenBloodGeo, this.bloodMat);
    pool.position.set(0, -0.02, 0);
    pool.visible = false;
    g.add(body, helm, sh, pool, weapon);
    this.scene.add(g);
    this.fallenBodies.push({ mesh: g, age: 0, fallAge: 0, fallDir, baseY: gy, dustDropped: false });
    if (Math.random() < 0.58) this.spawnGroundDecal(ox, oz, 'blood', 1.6 + Math.random() * 1.35);
  }

  private syncUnits(state: GameState, battle: ActiveBattle, _camAzimuth: number, nowSec: number) {
    const aliveIds = new Set<string>();
    // Always-alive animation clock so soldiers breathe, cheer during speech, and animate even while paused/pre-battle!
    const t = battle.paused || battle.elapsed < 0.01 ? nowSec : battle.elapsed + nowSec * 0.04;
    const inSpeech = (battle.battlePhase ? battle.battlePhase === 'speech' : !battle.speechDismissed) && !battle.outcome;
    const dummy = this._dummy;

    for (const u of battle.units) {
      if (u.men <= 0) continue;
      aliveIds.add(u.id);
      let vis = this.unitVisuals.get(u.id);
      if (!vis) {
        vis = this.createRegimentVisual(state, u);
        this.unitVisuals.set(u.id, vis);
      }

      // Strictly verify intact stone wall beneath wall-stationed regiments — zero floating archers!
      let wallMeta: WallSectionMeta | undefined;
      if (u.onWall && battle.isSiege && battle.wallSections) {
        wallMeta = this.wallSectionMeta.find((wm) => {
          if (wm.isGate) return false;
          const ws = battle.wallSections?.find((w) => w.id === wm.id);
          return Boolean(ws && ws.hp > 0 && u.x >= wm.x1 + 20 && u.x <= wm.x2 - 20);
        });
      }
      const reallyOnWall = Boolean(wallMeta);

      const wx = battleToWorldX(u.x);
      const wz = battleToWorldZ(u.y);
      const gy = wallMeta ? wallMeta.walkTopY : this.heightAt(wx, wz);
      vis.root.position.set(wx, gy, wz);
      vis.root.rotation.y = -u.facing - Math.PI / 2;

      const selected = battle.selectedUnitIds.includes(u.id);
      const rMat = vis.ring.material as unknown as THREE.LineBasicMaterial;
      rMat.opacity = selected ? 0.96 : u.commanderBodyguard ? 0.65 : u.side === battle.playerSide ? 0.28 : 0.14;
      rMat.color.setHex(
        u.shattered ? 0xb91c1c
        : u.routing ? 0xf87171
        : selected ? 0x4ade80
        : u.commanderBodyguard ? 0xfbbf24
        : u.charging ? 0xfb923c
        : reallyOnWall ? 0x7dd3fc
        : u.side === battle.playerSide ? 0xe5d3ad
        : 0xea7c6a
      );
      if (vis.slots.length > 0) {
        let maxX = 2.6;
        let maxZ = 2.0;
        for (let si = 0; si < vis.slots.length; si++) {
          const ax = Math.abs(vis.slots[si].ox);
          const az = Math.abs(vis.slots[si].oz);
          if (ax > maxX) maxX = ax;
          if (az > maxZ) maxZ = az;
        }
        const baseX = vis.isSiege ? 4.4 : vis.isCav ? 8.2 : 9.4;
        const baseZ = vis.isSiege ? 3.8 : vis.isCav ? 4.8 : 4.2;
        vis.ring.scale.set((maxX + 1.15) / baseX, 1, (maxZ + 1.0) / baseZ);
      }

      const curWallId = wallMeta ? wallMeta.id : -1;
      if (vis.lastFormation !== u.formation || vis.lastOnWall !== reallyOnWall || vis.lastWallSecId !== curWallId) {
        const fakeU = reallyOnWall === Boolean(u.onWall) ? u : { ...u, onWall: reallyOnWall };
        vis.slots = this.computeFormationSlots(fakeU, vis.maxCount, wallMeta?.widthWorld ?? 21.5);
        vis.lastFormation = u.formation;
        vis.lastOnWall = reallyOnWall;
        vis.lastWallSecId = curWallId;
      }

      const ratio = Math.max(0.05, u.men / Math.max(1, u.maxMen));
      const showCount = Math.max(1, Math.min(vis.maxCount, Math.ceil(vis.maxCount * ratio)));
      if (showCount < vis.prevShowCount && !vis.isSiege) {
        this.spawnFallenBody(wx, wz, vis.color);
      }
      vis.prevShowCount = showCount;

      const moving = Math.hypot(u.targetX - u.x, u.targetY - u.y) > 10 || u.routing;
      if (moving && !vis.isSiege && !reallyOnWall && Math.random() < (u.charging ? 0.68 : vis.isCav ? 0.45 : 0.16)) {
        this.spawnDustPuff(wx, wz, u.charging || vis.isCav ? 1.65 : 0.92);
      }
      const isMissile = u.role === 'missile' || u.role === 'horse_archer';
      const isPike = u.role === 'polearm';
      const attacking = battle.elapsed - u.lastHitTime < 0.85 || (u.attackCooldown > 0.55 && u.targetUnitId !== null);
      const cheering = (inSpeech && u.side === battle.playerSide) || Boolean(battle.outcome && u.side === battle.outcome.winnerSide);
      if (attacking && !isMissile && !vis.isSiege && !battle.paused) {
        if (Math.random() < 0.44) {
          this.spawnSpark(
            wx + (Math.random() - 0.5) * (vis.isCav ? 5.2 : 6.4),
            gy + (vis.isCav ? 2.4 : 1.55) + Math.random() * 0.8,
            wz + (Math.random() - 0.5) * 4.2,
            true
          );
        }
        if (Math.random() < 0.24) {
          this.spawnSlashArc(
            wx + (Math.random() - 0.5) * (vis.isCav ? 5.8 : 7.0),
            gy + (vis.isCav ? 2.5 : 1.65) + Math.random() * 0.5,
            wz + (Math.random() - 0.5) * 4.6,
            -u.facing - Math.PI / 2,
            vis.isCav || Boolean(u.commanderBodyguard)
          );
        }
      }

      // Always render FULL TRUE 3D articulated PBR units & siege engines (zero flat 2D cardboard cutouts!)
      if (vis.isSiege && vis.trebArmPivot) {
        const fireCycle = u.attackCooldown > 3.6 ? Math.min(1, (4.8 - u.attackCooldown) / 1.1) : 0;
        if (isGunpowderArtilleryWeapon(UNIT_STATS[u.type]?.weapon)) {
          const kick = fireCycle > 0 ? Math.sin(fireCycle * Math.PI) : 0;
          if (vis.trebRoot) vis.trebRoot.position.z = kick * 1.15;
          if (fireCycle > 0.05 && fireCycle < 0.25 && !battle.paused) {
            const mx = wx - Math.sin(u.facing) * 3.8;
            const mz = wz - Math.cos(u.facing) * 3.8;
            this.spawnDustPuff(mx, mz, 1.45);
            if (Math.random() < 0.65) {
              this.spawnSpark(mx, gy + 2.35, mz, true);
            }
            if (this.battleFlashLight) {
              this.battleFlashLight.position.set(mx, gy + 3.2, mz);
              this.battleFlashIntensity = Math.max(this.battleFlashIntensity, 14.0);
            }
          }
        } else {
          // Whip-crack counterweight throw & smooth wind-down reload!
          const swing = fireCycle > 0
            ? (fireCycle < 0.35 ? -0.55 + (fireCycle / 0.35) * 2.25 : 1.70 - ((fireCycle - 0.35) / 0.65) * 2.25)
            : -0.52 + Math.sin(nowSec * 1.4 + u.animSeed) * 0.03;
          vis.trebArmPivot.rotation.x = swing;
          if (vis.trebRoot) vis.trebRoot.position.z = fireCycle > 0 && fireCycle < 0.45 ? Math.sin(fireCycle * 2.2 * Math.PI) * 0.32 : 0;
        }
      }

      vis.footAoMesh.count = showCount;

      if (!vis.isSiege) {
        vis.bodyMesh.count = showCount;
        vis.shouldersOrHeadMesh.count = showCount;
        vis.legsOrNeckMesh.count = showCount;
        vis.legRMesh.count = showCount;
        vis.helmMesh.count = showCount;
        vis.weaponMesh.count = showCount;
        if (vis.weaponShaftMesh) vis.weaponShaftMesh.count = showCount;
        if (vis.shieldMesh) vis.shieldMesh.count = showCount;
        if (vis.bardingMesh) vis.bardingMesh.count = showCount;
        if (vis.riderBodyMesh) vis.riderBodyMesh.count = showCount;
        if (vis.plumeMesh) vis.plumeMesh.count = showCount;
        if (vis.tackMesh) vis.tackMesh.count = showCount;
        if (vis.skinMesh) vis.skinMesh.count = showCount;
        if (vis.lancePennantMesh) vis.lancePennantMesh.count = showCount;

        const isHeroUnit = Boolean(u.commanderBodyguard);
        const heroScale = isHeroUnit ? 1.14 : 1.0;
        const speedHz = vis.isCav
          ? (u.charging ? 15.8 : u.routing ? 14.5 : 11.8)
          : (u.routing ? 13.4 : u.charging ? 12.2 : 9.4);

        for (let idx = 0; idx < showCount; idx++) {
          const sl = vis.slots[idx];
          const ph = t * speedHz + sl.phase * 1.4 + u.animSeed + idx * 0.37;
          const cheerPh = nowSec * (vis.isCav ? 4.8 : 6.2) + sl.phase * 2.2 + idx * 0.45;
          const cheerWave = cheering ? Math.max(0, Math.sin(cheerPh)) : 0;
          const varS = heroScale * (0.94 + ((idx * 37) % 9) * 0.015);

          // Kinetic body bob, warhorse rearing on melee clash, lunge, and expressive combat sway!
          const gallopWave = Math.sin(ph);
          const cavRear = vis.isCav && attacking && !u.charging && Math.sin(ph * 0.65 + idx * 1.7) > 0.72 ? (Math.sin(ph * 0.65 + idx * 1.7) - 0.72) * 1.35 : 0;
          const bob = moving
            ? Math.abs(gallopWave) * (vis.isCav ? (u.charging ? 0.54 : 0.36) : 0.19)
            : cheering
            ? cheerWave * (vis.isCav ? 0.24 : 0.14)
            : Math.sin(nowSec * 2.3 + sl.phase + idx * 0.2) * (vis.isCav ? 0.055 : 0.038);
          const bodyPitch = vis.isCav
            ? (cavRear > 0
                ? cavRear * 0.95
                : moving ? Math.cos(ph) * (u.charging ? 0.22 : 0.13) - (u.charging ? 0.14 : 0.03)
                : cheering ? Math.sin(cheerPh) * 0.14
                : Math.sin(nowSec * 1.45 + sl.phase) * 0.032)
            : (u.routing ? -0.34 : u.charging ? -0.28 : moving ? -0.12 : cheering ? -cheerWave * 0.08 : Math.sin(nowSec * 1.65 + sl.phase) * 0.028);
          const lunge = !isMissile && attacking ? Math.max(0, Math.sin(ph * 1.85)) * (vis.isCav ? 0.52 : 0.46) : 0;
          const swayZ = moving
            ? gallopWave * (vis.isCav ? 0.08 : 0.072)
            : cheering ? Math.sin(cheerPh * 0.5) * 0.06
            : Math.sin(nowSec * 1.15 + sl.phase * 1.7) * 0.022;
          const schiltromYaw = u.formation === 'schiltrom' ? Math.atan2(-sl.ox, -sl.oz) : 0;
          const meleeYaw = schiltromYaw + (!isMissile && !isPike && attacking ? Math.sin(ph * 1.95) * 0.34 : 0);
          const horseArcherYaw = vis.isCav && isMissile && attacking ? -0.26 : 0;
          const idleGlance = !moving && !attacking && !cheering ? Math.sin(nowSec * 0.95 + idx * 2.3 + u.animSeed) * 0.18 : 0;

          dummy.rotation.order = 'YXZ';
          dummy.position.set(sl.ox, bob, sl.oz - lunge);
          dummy.rotation.set(bodyPitch, meleeYaw, swayZ);
          dummy.scale.set(varS, varS, varS);
          dummy.updateMatrix();
          vis.bodyMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.tackMesh) vis.tackMesh.setMatrixAt(idx, dummy.matrix);
          vis.shouldersOrHeadMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.bardingMesh) vis.bardingMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.riderBodyMesh) {
            dummy.rotation.set(bodyPitch, meleeYaw + horseArcherYaw, swayZ);
            dummy.updateMatrix();
            vis.riderBodyMesh.setMatrixAt(idx, dummy.matrix);
          }

          // Helmet & human face glance side-to-side during idle & toss proudly during war-cry cheers!
          dummy.rotation.set(bodyPitch + (cheering ? -cheerWave * 0.18 : 0), meleeYaw + horseArcherYaw + idleGlance, swayZ);
          dummy.updateMatrix();
          vis.helmMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.skinMesh) vis.skinMesh.setMatrixAt(idx, dummy.matrix);

          // Wind-fluttering horsehair crest plume!
          if (vis.plumeMesh) {
            const pFlutter = Math.sin(nowSec * 8.6 + sl.phase * 2.1 + idx * 0.5) * (moving || u.charging ? 0.18 : 0.08);
            dummy.rotation.set(bodyPitch + (cheering ? -cheerWave * 0.22 : 0), meleeYaw + horseArcherYaw + idleGlance + pFlutter * 0.6, swayZ + pFlutter);
            dummy.updateMatrix();
            vis.plumeMesh.setMatrixAt(idx, dummy.matrix);
          }

          // Articulated Shield Raise (locked shieldWall / schiltrom / fighting withdrawal vs combat block vs cheer beat)
          if (vis.shieldMesh) {
            const bracedSh = u.shieldWall || u.formation === 'shield_wall' || u.formation === 'schiltrom' || u.feignedRetreat;
            const shLift = bracedSh
              ? 0.18
              : attacking ? 0.12 + Math.max(0, Math.sin(ph * 2.0)) * 0.16
              : cheering ? cheerWave * 0.16
              : Math.sin(nowSec * 1.7 + sl.phase) * 0.02;
            const shRotX = bracedSh ? -0.22 : attacking ? -0.32 : cheering ? -cheerWave * 0.28 : 0;
            dummy.position.set(sl.ox, bob + shLift, sl.oz - lunge - (bracedSh ? 0.16 : attacking ? 0.08 : 0));
            dummy.rotation.set(bodyPitch + shRotX, schiltromYaw + meleeYaw * 0.65, swayZ);
            dummy.scale.set(varS, varS, varS);
            dummy.updateMatrix();
            vis.shieldMesh.setMatrixAt(idx, dummy.matrix);
          }

          // ARTICULATED LEGS!
          if (vis.isCav) {
            // Opposite-phase galloping Fore (shoulder) & Hind (hip) warhorse legs + pawing rear animation!
            const foreSwing = cavRear > 0
              ? -0.92 - Math.sin(ph * 3.0) * 0.22
              : moving ? Math.sin(ph) * (u.charging ? 0.86 : 0.62)
              : cheering ? Math.sin(cheerPh) * 0.34
              : Math.sin(nowSec * 1.3 + sl.phase) * 0.06;
            const hindSwing = cavRear > 0
              ? 0.28
              : moving ? -Math.sin(ph - 0.55) * (u.charging ? 0.88 : 0.64)
              : cheering ? -Math.sin(cheerPh) * 0.18
              : -Math.sin(nowSec * 1.3 + sl.phase) * 0.05;
            dummy.position.set(sl.ox, bob + 1.08 * varS, sl.oz - lunge - 0.62 * varS);
            dummy.rotation.set(foreSwing, 0, swayZ * 0.5);
            dummy.scale.set(varS, varS, varS);
            dummy.updateMatrix();
            vis.legsOrNeckMesh.setMatrixAt(idx, dummy.matrix);

            dummy.position.set(sl.ox, bob + 1.08 * varS, sl.oz - lunge + 0.62 * varS);
            dummy.rotation.set(hindSwing, 0, swayZ * 0.5);
            dummy.scale.set(varS, varS, varS);
            dummy.updateMatrix();
            vis.legRMesh.setMatrixAt(idx, dummy.matrix);
          } else {
            // Expressive opposite-phase hip stride on Left & Right infantry legs (reversed when stepping back in retreat!)
            const strideDir = u.feignedRetreat ? -1 : 1;
            const strideAmp = u.routing ? 0.90 : u.charging ? 0.80 : moving ? 0.64 : attacking ? 0.28 : 0.04;
            const legSwing = Math.sin(ph) * strideAmp * strideDir;
            dummy.position.set(sl.ox - 0.14 * varS, bob + 0.72 * varS, sl.oz - lunge);
            dummy.rotation.set(legSwing, 0, 0);
            dummy.scale.set(varS, varS, varS);
            dummy.updateMatrix();
            vis.legsOrNeckMesh.setMatrixAt(idx, dummy.matrix);

            dummy.position.set(sl.ox + 0.14 * varS, bob + 0.72 * varS, sl.oz - lunge);
            dummy.rotation.set(-legSwing, 0, 0);
            dummy.scale.set(varS, varS, varS);
            dummy.updateMatrix();
            vis.legRMesh.setMatrixAt(idx, dummy.matrix);
          }

          // Expressive Role-Specific Weapon Choreography (Cheers, Couched Lances, Pike Thrusts, Slashes, Volleys!)
          let wPitch: number;
          let wYaw = meleeYaw;
          let wRoll = swayZ;
          let wZOff = 0;
          let wYOff = 0;
          if (cheering) {
            // Dramatic Medieval II skyward weapon pump & war-cry salute!
            wPitch = -0.18 + cheerWave * 0.28;
            wRoll = (idx % 2 === 0 ? 1 : -1) * (0.12 + cheerWave * 0.22);
            wYOff = cheerWave * (vis.isCav ? 0.55 : 0.48);
          } else if (u.routing) {
            wPitch = -2.1 + Math.sin(ph * 1.8) * 0.25;
            wRoll = Math.sin(ph * 2.1) * 0.42;
          } else if (vis.isCav && u.charging) {
            wPitch = -1.52; // Dramatic couched horizontal lance charge!
          } else if (vis.isCav && !isMissile) {
            wPitch = attacking ? -1.18 + Math.sin(ph * 1.7) * 0.62 : -0.36 + (moving ? Math.sin(ph) * 0.14 : Math.sin(nowSec * 1.5 + sl.phase) * 0.05);
            wZOff = attacking ? -Math.max(0, Math.sin(ph * 1.7)) * 0.68 : 0;
          } else if (isPike) {
            const pikeLowered = u.shieldWall || u.formation === 'pike_wall' || u.formation === 'schiltrom';
            wPitch = u.formation === 'pike_wall' ? -1.34 : pikeLowered ? -1.18 : attacking ? -1.15 : -0.34 + (moving ? Math.sin(ph) * 0.10 : Math.sin(nowSec * 1.4 + sl.phase) * 0.04);
            if (attacking) wZOff = -Math.max(0, Math.sin(ph * 2.2)) * 1.12; // Deep rhythmic pike piston thrust!
          } else if (isMissile) {
            const isGunUnit = isFirearmWeapon(UNIT_STATS[u.type]?.weapon);
            if (isGunUnit) {
              // Level shouldered firearm aim + sharp kickback recoil + black powder smoke/flash!
              const volley = (t * 0.68 + sl.phase * 0.45) % 1;
              wPitch = attacking ? (volley < 0.78 ? 0.02 : -0.18 + (volley - 0.78) * 0.8) : -0.14 + Math.sin(nowSec * 1.3 + sl.phase) * 0.02;
              wZOff = attacking && volley >= 0.78 ? 0.24 : -0.08;
              if (attacking && !battle.paused && volley > 0.78 && volley < 0.82 && Math.random() < 0.16) {
                this.spawnSpark(wx + sl.ox, gy + (vis.isCav ? 2.3 : 1.45), wz + sl.oz, true);
                this.spawnDustPuff(wx + sl.ox, wz + sl.oz, 0.58);
                if (this.battleFlashLight && this.battleFlashIntensity < 5.5) {
                  this.battleFlashLight.position.set(wx + sl.ox, gy + 2.5, wz + sl.oz);
                  this.battleFlashIntensity = Math.max(this.battleFlashIntensity, 6.2);
                }
              }
            } else {
              // Smooth full draw → steady aim → snap recoil ballistic volley cycle (positive X pitch lifts -Z arrow upward!)
              const volley = (t * 0.78 + sl.phase * 0.55) % 1;
              const aimElev = volley < 0.70 ? (vis.isCav ? 0.08 : 0.18) + volley * 0.10 : (vis.isCav ? 0.15 : 0.25) - (volley - 0.70) * 0.65;
              wPitch = attacking ? aimElev : 0.04 + Math.sin(nowSec * 1.4 + sl.phase) * 0.03;
              wZOff = attacking && volley >= 0.70 ? 0.14 : -0.06;
              if (attacking && !battle.paused && volley > 0.70 && volley < 0.73 && Math.random() < 0.08) {
                this.spawnSpark(wx + sl.ox, gy + 2.0, wz + sl.oz, true);
              }
            }
          } else if (attacking) {
            // Wide sweeping overhead chop & diagonal backhand slash!
            const chop = Math.sin(ph * 2.2);
            wPitch = -0.88 + chop * 1.32;
            wYaw = meleeYaw + (idx % 2 === 0 ? 1 : -1) * Math.cos(ph * 2.2) * 0.42;
            wRoll = (idx % 2 === 0 ? 1 : -1) * (0.36 + Math.cos(ph * 2.2) * 0.52);
            wYOff = Math.max(0, -chop) * 0.24;
          } else {
            wPitch = moving ? -0.36 + Math.sin(ph) * 0.18 : -0.18 + Math.sin(nowSec * 1.5 + sl.phase) * 0.05;
          }

          const handX = (vis.isCav ? (isMissile ? 0.18 : 0.44) : (isPike ? 0.32 : 0.36)) * varS;
          const handY = (vis.isCav ? (isMissile ? 2.24 : 2.02) : 1.22) * varS + wYOff;
          const handZ = (vis.isCav && isMissile ? -0.56 : isMissile ? -0.38 : -0.28) * varS + wZOff;
          dummy.position.set(sl.ox + handX, bob + handY, sl.oz - lunge + handZ);
          dummy.rotation.set(wPitch, wYaw + horseArcherYaw, wRoll);
          dummy.scale.set(varS, varS, varS);
          dummy.updateMatrix();
          vis.weaponMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.weaponShaftMesh) vis.weaponShaftMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.lancePennantMesh) vis.lancePennantMesh.setMatrixAt(idx, dummy.matrix);

          const sr = vis.isSiege ? 3.8 : vis.isCav ? 1.65 : 0.94;
          dummy.position.set(sl.ox, 0.05, sl.oz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(sr * 1.18 * varS, 1, (vis.isCav ? sr * 1.68 : sr * 0.98) * varS);
          dummy.updateMatrix();
          vis.footAoMesh.setMatrixAt(idx, dummy.matrix);
        }

        [vis.bodyMesh, vis.shouldersOrHeadMesh, vis.legsOrNeckMesh, vis.legRMesh, vis.helmMesh, vis.weaponMesh, vis.footAoMesh].forEach((m) => {
          m.instanceMatrix.needsUpdate = true;
        });
        if (vis.weaponShaftMesh) vis.weaponShaftMesh.instanceMatrix.needsUpdate = true;
        if (vis.shieldMesh) vis.shieldMesh.instanceMatrix.needsUpdate = true;
        if (vis.bardingMesh) vis.bardingMesh.instanceMatrix.needsUpdate = true;
        if (vis.riderBodyMesh) vis.riderBodyMesh.instanceMatrix.needsUpdate = true;
        if (vis.plumeMesh) vis.plumeMesh.instanceMatrix.needsUpdate = true;
        if (vis.tackMesh) vis.tackMesh.instanceMatrix.needsUpdate = true;
        if (vis.skinMesh) vis.skinMesh.instanceMatrix.needsUpdate = true;
        if (vis.lancePennantMesh) vis.lancePennantMesh.instanceMatrix.needsUpdate = true;
      } else {
        // Siege engine contact shadow under the 3D wooden frame
        dummy.position.set(0, 0.06, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(4.8, 1, 5.4);
        dummy.updateMatrix();
        vis.footAoMesh.setMatrixAt(0, dummy.matrix);
        vis.footAoMesh.instanceMatrix.needsUpdate = true;
      }

      vis.flagCloth.rotation.y = Math.sin(nowSec * 4.4 + u.animSeed) * 0.22;
      const fAttr = vis.flagCloth.geometry.attributes.position as THREE.BufferAttribute;
      for (let vi = 0; vi < fAttr.count; vi++) {
        const vx = fAttr.getX(vi);
        fAttr.setZ(vi, Math.sin(nowSec * 5.8 - vx * 1.15 + u.animSeed) * Math.min(0.45, vx * 0.11));
      }
      fAttr.needsUpdate = true;

      // Update live 3D Move/Attack Order Trajectory Line & Destination Marker for selected player units!
      const showOrder = selected && u.side === battle.playerSide && !u.routing;
      const targetUnit = u.targetUnitId ? battle.units.find((e) => e.id === u.targetUnitId && e.men > 0 && !e.routing) : undefined;
      const goalBx = targetUnit ? targetUnit.x : u.targetX;
      const goalBy = targetUnit ? targetUnit.y : u.targetY;
      const distGoal = Math.hypot(goalBx - u.x, goalBy - u.y);
      if (showOrder && (distGoal > 22 || Boolean(targetUnit))) {
        const gwx = battleToWorldX(goalBx);
        const gwz = battleToWorldZ(goalBy);
        const gwy = this.heightAt(gwx, gwz) + 0.38;
        const posAttr = vis.orderLine.geometry.attributes.position as THREE.BufferAttribute;
        const segs = posAttr.count - 1;
        for (let si = 0; si <= segs; si++) {
          const frac = si / segs;
          const sx = wx + (gwx - wx) * frac;
          const sz = wz + (gwz - wz) * frac;
          const sy = (si === 0 ? gy : this.heightAt(sx, sz)) + 0.42;
          posAttr.setXYZ(si, sx, sy, sz);
        }
        posAttr.needsUpdate = true;
        const orderCol = u.climbTargetWallId
          ? 0x38bdf8
          : targetUnit || u.charging
          ? 0xf87171
          : 0x4ade80;
        (vis.orderLine.material as THREE.LineBasicMaterial).color.setHex(orderCol);
        vis.orderLine.visible = true;
        (vis.orderMarker.material as THREE.MeshBasicMaterial).color.setHex(orderCol);
        vis.orderMarker.position.set(gwx, gwy, gwz);
        vis.orderMarker.rotation.z = nowSec * 1.4;
        const pulse = 1.2 + Math.sin(nowSec * 6) * 0.2;
        vis.orderMarker.scale.set(pulse, pulse, 1);
        vis.orderMarker.visible = true;
        (vis.orderArrow.material as THREE.MeshBasicMaterial).color.setHex(orderCol);
        const dirAngle = Math.atan2(gwx - wx, gwz - wz);
        vis.orderArrow.position.set(gwx - Math.sin(dirAngle) * 1.8, gwy + 0.16, gwz - Math.cos(dirAngle) * 1.8);
        vis.orderArrow.rotation.set(0, dirAngle, 0);
        vis.orderArrow.visible = true;
      } else {
        vis.orderLine.visible = false;
        vis.orderMarker.visible = false;
        vis.orderArrow.visible = false;
      }

      const mRound = Math.round(u.men);
      const morRound = Math.round(u.morale);
      if (mRound !== vis.lastMen || morRound !== vis.lastMorale || selected !== vis.lastSelected || u.routing !== vis.lastRouting) {
        vis.lastMen = mRound; vis.lastMorale = morRound; vis.lastSelected = selected; vis.lastRouting = u.routing;
        drawUnitBanner(vis.hpCtx, vis.hpTex, u, vis.color, selected);
      }
    }

    for (const [id, vis] of this.unitVisuals) {
      if (!aliveIds.has(id)) {
        this.scene.remove(vis.root);
        this.scene.remove(vis.orderLine);
        this.scene.remove(vis.orderMarker);
        this.scene.remove(vis.orderArrow);
        this.unitVisuals.delete(id);
      }
    }
  }

  private spawnStuckArrow(wx: number, wz: number, factionColor: string) {
    if (this.stuckArrows.length > 90) {
      const old = this.stuckArrows.shift()!;
      this.scene.remove(old.mesh);
    }
    const g = new THREE.Group();
    const gy = this.heightAt(wx, wz);
    g.position.set(wx + (Math.random() - 0.5) * 1.4, gy + 0.40, wz + (Math.random() - 0.5) * 1.4);
    g.rotation.set(0.55 + Math.random() * 0.35, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.35);
    const shaft = new THREE.Mesh(this.stuckShaftGeo, this.arrowShaftMat);
    const fletch = new THREE.Mesh(this.stuckFletchGeo, this.getFletchMat(factionColor));
    fletch.position.y = 0.56;
    g.add(shaft, fletch);
    this.scene.add(g);
    this.stuckArrows.push({ mesh: g, age: 0 });
  }

  private spawnShockRing(wx: number, wz: number) {
    const gy = this.heightAt(wx, wz) + 0.24;
    const outerGeo = new THREE.RingGeometry(0.65, 1.55, 24);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({ color: 0xff922b, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.position.set(wx, gy, wz);
    this.scene.add(outerMesh);
    this.shockRings.push({ mesh: outerMesh, age: 0, maxAge: 0.72 });

    const coreGeo = new THREE.CircleGeometry(1.15, 20);
    coreGeo.rotateX(-Math.PI / 2);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.set(wx, gy + 0.08, wz);
    this.scene.add(coreMesh);
    this.shockRings.push({ mesh: coreMesh, age: 0, maxAge: 0.34 });

    const domeGeo = new THREE.SphereGeometry(1.05, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const domeMat = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    domeMesh.position.set(wx, gy - 0.08, wz);
    this.scene.add(domeMesh);
    this.shockRings.push({ mesh: domeMesh, age: 0, maxAge: 0.28 });

    // Expanding dust pressure wave ring for seismic cannon & bomb impacts
    const dustWaveGeo = new THREE.RingGeometry(1.05, 1.95, 24);
    dustWaveGeo.rotateX(-Math.PI / 2);
    const dustWaveMat = new THREE.MeshBasicMaterial({ color: 0xd9cbb2, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false });
    const dustWaveMesh = new THREE.Mesh(dustWaveGeo, dustWaveMat);
    dustWaveMesh.position.set(wx, gy + 0.04, wz);
    this.scene.add(dustWaveMesh);
    this.shockRings.push({ mesh: dustWaveMesh, age: 0, maxAge: 0.92 });

    // Persistent scorch crater decal, heavy billowing dust/gunsmoke blast & blazing ember shrapnel on impact!
    this.spawnGroundDecal(wx, wz, 'scorch', 4.3 + Math.random() * 1.8);
    const dustBurst = this.isMobile ? 9 : 20;
    const sparkBurst = this.isMobile ? 14 : 34;
    for (let k = 0; k < dustBurst; k++) this.spawnDustPuff(wx + (Math.random() - 0.5) * 2.8, wz + (Math.random() - 0.5) * 2.8, 3.2);
    for (let k = 0; k < sparkBurst; k++) {
      this.spawnSpark(wx + (Math.random() - 0.5) * 2.0, gy + 0.65, wz + (Math.random() - 0.5) * 2.0, false);
    }
  }

  private spawnSpark(wx: number, wy: number, wz: number, steelClash: boolean) {
    const i = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % this.sparkCount;
    this.sparkPositions[i * 3] = wx;
    this.sparkPositions[i * 3 + 1] = wy;
    this.sparkPositions[i * 3 + 2] = wz;
    const spread = steelClash ? 4.8 : 7.2;
    this.sparkVel[i * 3] = (Math.random() - 0.5) * spread;
    this.sparkVel[i * 3 + 1] = steelClash ? 2.4 + Math.random() * 3.8 : 4.2 + Math.random() * 5.8;
    this.sparkVel[i * 3 + 2] = (Math.random() - 0.5) * spread;
    this.sparkAge[i] = 0;
    this.sparkMaxAge[i] = steelClash ? 0.24 + Math.random() * 0.16 : 0.45 + Math.random() * 0.35;
    if (steelClash) {
      this.sparkColors[i * 3] = 1.0;
      this.sparkColors[i * 3 + 1] = 0.88 + Math.random() * 0.12;
      this.sparkColors[i * 3 + 2] = 0.46 + Math.random() * 0.35;
    } else {
      this.sparkColors[i * 3] = 1.0;
      this.sparkColors[i * 3 + 1] = 0.42 + Math.random() * 0.38;
      this.sparkColors[i * 3 + 2] = 0.10 + Math.random() * 0.12;
    }
  }

  public renderFrame(state: GameState, battle: ActiveBattle, cam: RTSCameraState, nowSec: number) {
    if (this.disposed) return;

    const k = 0.14;
    cam.targetX += (cam.goalTargetX - cam.targetX) * k;
    cam.targetZ += (cam.goalTargetZ - cam.targetZ) * k;
    cam.distance += (cam.goalDistance - cam.distance) * k;
    cam.polar += (cam.goalPolar - cam.polar) * k;
    cam.azimuth += (cam.goalAzimuth - cam.azimuth) * k;

    const sp = Math.sin(cam.polar);
    const cp = Math.cos(cam.polar);
    this.camera.position.set(
      cam.targetX + Math.sin(cam.azimuth) * sp * cam.distance,
      cp * cam.distance,
      cam.targetZ + Math.cos(cam.azimuth) * sp * cam.distance
    );
    this.camera.lookAt(cam.targetX, 1.4, cam.targetZ);

    const dt = this.lastRenderSec > 0 ? Math.min(0.05, Math.max(0.001, nowSec - this.lastRenderSec)) : 0.016;
    this.lastRenderSec = nowSec;
    this.frameCounter++;
    const step60 = dt * 60;

    this.lastCamPolar = cam.polar;
    this.updateOakBillboards(cam.azimuth, cam.polar);
    this.syncUnits(state, battle, cam.azimuth, nowSec);

    for (let i = this.fallenBodies.length - 1; i >= 0; i--) {
      const fb = this.fallenBodies[i];
      fb.age += dt;
      if (fb.fallAge < 0.48) {
        fb.fallAge = Math.min(0.48, fb.fallAge + dt);
        const p = fb.fallAge / 0.48;
        const ease = p * p; // accelerating gravity collapse!
        fb.mesh.rotation.x = fb.fallDir * -1.35 * (1 - ease);
        fb.mesh.position.y = fb.baseY + 0.10 + (1 - ease) * 0.85;
        if (fb.fallAge >= 0.48 && !fb.dustDropped) {
          fb.dustDropped = true;
          fb.mesh.rotation.x = 0;
          fb.mesh.position.y = fb.baseY + 0.10;
          const pool = fb.mesh.children[3];
          if (pool) pool.visible = true;
          this.spawnDustPuff(fb.mesh.position.x, fb.mesh.position.z, 0.55);
        }
      }
      if (fb.age > 18) {
        fb.mesh.position.y -= 0.012;
        if (fb.age > 21) { this.scene.remove(fb.mesh); this.fallenBodies.splice(i, 1); }
      }
    }

    if (battle.isSiege && battle.wallSections) {
      for (const wv of this.wallVisuals) {
        const ws = battle.wallSections.find((w) => w.id === wv.id);
        const intact = Boolean(ws && ws.hp > 0);
        wv.intact.visible = intact;
        wv.rubble.visible = !intact;
      }

      // Always render the FULL 3D wheeled battering ram with swinging iron-capped log!
      const liveRams = new Set<string>();
      for (const rm of battle.siegeRams ?? []) {
        liveRams.add(rm.id);
        let rv = this.ramVisuals.get(rm.id);
        if (!rv) { rv = this.createRamVisual(); this.ramVisuals.set(rm.id, rv); }
        rv.root.visible = rm.active;
        const rx = battleToWorldX(rm.x); const rz = battleToWorldZ(rm.y);
        rv.root.position.set(rx, this.heightAt(rx, rz), rz);
        rv.legacyGroup.visible = true;
        rv.log.position.z = rm.docked ? -0.7 + Math.sin(nowSec * 4.4) * 1.25 : -0.7;
        if (!rm.docked && !battle.prepPhase) rv.wheels.forEach((w) => (w.rotation.x -= 0.06));
      }
      for (const [id, rv] of this.ramVisuals) if (!liveRams.has(id)) { this.scene.remove(rv.root); this.ramVisuals.delete(id); }

      const liveTowers = new Set<string>();
      for (const tw of battle.siegeTowers ?? []) {
        liveTowers.add(tw.id);
        let tv = this.towerVisuals.get(tw.id);
        if (!tv) { tv = this.createTowerVisual(state, battle.attackerFactionId); this.towerVisuals.set(tw.id, tv); }
        tv.root.visible = tw.active;
        const tx = battleToWorldX(tw.x); const tz = battleToWorldZ(tw.y);
        tv.root.position.set(tx, this.heightAt(tx, tz), tz);
        tv.bridge.rotation.x = -tw.bridgeProgress * (Math.PI * 0.54);
        if (!tw.docked && !battle.prepPhase) tv.wheels.forEach((w) => (w.rotation.x -= 0.05));
      }
      for (const [id, tv] of this.towerVisuals) if (!liveTowers.has(id)) { this.scene.remove(tv.root); this.towerVisuals.delete(id); }

      const liveLadders = new Set<string>();
      for (const ld of battle.siegeLadders ?? []) {
        liveLadders.add(ld.id);
        let lv = this.ladderVisuals.get(ld.id);
        if (!lv) { lv = this.createLadderVisual(); this.ladderVisuals.set(ld.id, lv); }
        lv.root.visible = ld.active;
        const lx = battleToWorldX(ld.x); const lz = battleToWorldZ(ld.y);
        lv.root.position.set(lx, this.heightAt(lx, lz) + (ld.deployed ? 0.1 : 0.9), lz);
        lv.ladderPivot.rotation.x = ld.deployed ? -0.26 : -Math.PI * 0.48;
      }
      for (const [id, lv] of this.ladderVisuals) if (!liveLadders.has(id)) { this.scene.remove(lv.root); this.ladderVisuals.delete(id); }

      if (this.captureRing && battle.townSquare) {
        const rMat = this.captureRing.material as THREE.MeshBasicMaterial;
        rMat.color.setHex(battle.townSquare.heldBy === 'attacker' ? 0x22c55e : battle.townSquare.heldBy === 'contested' ? 0xf97316 : 0xeab308);
        rMat.opacity = 0.48 + Math.sin(nowSec * 3.4) * 0.2;
      }
      if (this.captureFlag) this.captureFlag.rotation.y = Math.sin(nowSec * 4.2) * 0.14;
      this.brazierLights.forEach((pl, i) => { pl.intensity = 2.1 + Math.sin(nowSec * 10.2 + i * 2.1) * 0.45; });
    }

    if (this.moatTex) {
      this.moatTex.offset.x = (nowSec * 0.032) % 1;
      this.moatTex.offset.y = Math.sin(nowSec * 0.42) * 0.04;
    }
    if (this.moatNormTex) {
      this.moatNormTex.offset.x = (-nowSec * 0.024) % 1;
      this.moatNormTex.offset.y = (nowSec * 0.018) % 1;
    }
    if (this.waterTex) {
      this.waterTex.offset.x = (nowSec * 0.045) % 1;
      this.waterTex.offset.y = Math.sin(nowSec * 0.35) * 0.03;
    }
    // Update dynamic GLSL sky clouds, storm lightning, wind-swaying grass, god rays & drifting valley mist
    this.grassUniforms.uTime.value = nowSec;
    if (this.skyUniforms) {
      this.skyUniforms.uTime.value = nowSec;
      if (this.activeWeather === 'rain') {
        if (nowSec >= this.nextLightningAt) {
          this.lightningFlash = 1.0;
          this.nextLightningAt = nowSec + 5.5 + ((Math.sin(nowSec * 12.7) * 0.5 + 0.5) * 9.0);
        }
        this.lightningFlash = Math.max(0, this.lightningFlash - 0.085);
        this.skyUniforms.uLightning.value = this.lightningFlash * this.lightningFlash;
        if (this.sunLight) {
          this.sunLight.intensity = this.sunBaseIntensity + this.lightningFlash * 3.8;
        }
      }
    }
    for (let i = 0; i < this.godRays.length; i++) {
      const gr = this.godRays[i];
      (gr.mesh.material as THREE.MeshBasicMaterial).opacity = gr.baseOp * (0.78 + Math.sin(nowSec * 0.42 + gr.phase) * 0.22);
    }
    for (let i = 0; i < this.mistBanks.length; i++) {
      const mb = this.mistBanks[i];
      mb.mesh.position.x = mb.baseX + Math.sin(nowSec * 0.14 * mb.speed + mb.phase) * mb.range;
      mb.mesh.lookAt(this.camera.position.x, mb.mesh.position.y, this.camera.position.z);
    }
    for (let i = 0; i < this.windmillRotors.length; i++) {
      this.windmillRotors[i].rotation.z = -nowSec * 0.58;
    }

    if (this.battleFlashLight) {
      this.battleFlashIntensity *= 0.82;
      if (this.battleFlashIntensity < 0.08) this.battleFlashIntensity = 0;
      this.battleFlashLight.intensity = this.battleFlashIntensity;
    }

    for (let i = 0; i < this.ravens.length; i++) {
      const rv = this.ravens[i];
      const ang = rv.angle + nowSec * rv.speed;
      const nx = rv.cx + Math.cos(ang) * rv.radius;
      const nz = rv.cz + Math.sin(ang) * rv.radius * 0.78;
      rv.group.position.set(nx, rv.height + Math.sin(nowSec * 0.7 + rv.flapPhase) * 1.4, nz);
      rv.group.rotation.y = -ang + Math.PI * 0.5;
      rv.group.rotation.z = 0.22;
      const glide = Math.sin(nowSec * 0.55 + rv.flapPhase) > 0.35;
      const flap = glide ? Math.sin(nowSec * 1.2 + rv.flapPhase) * 0.12 : Math.sin(nowSec * 5.8 + rv.flapPhase) * 0.52;
      rv.lw.rotation.y = flap;
      rv.rw.rotation.y = -flap;
    }

    if (this.waterNormTex) {
      this.waterNormTex.offset.x = (-nowSec * 0.034) % 1;
      this.waterNormTex.offset.y = (nowSec * 0.022) % 1;
    }

    // Update rising battlefield dust puffs behind moving armies & boulder blasts
    let dustDirty = false;
    for (let i = 0; i < this.dustCount; i++) {
      if (this.dustAge[i] < this.dustMaxAge[i]) {
        dustDirty = true;
        this.dustAge[i] += dt;
        this.dustPositions[i * 3] += this.dustVel[i * 3] * dt;
        this.dustPositions[i * 3 + 1] += this.dustVel[i * 3 + 1] * dt;
        this.dustPositions[i * 3 + 2] += this.dustVel[i * 3 + 2] * dt;
        if (this.dustAge[i] >= this.dustMaxAge[i]) {
          this.dustPositions[i * 3 + 1] = -999;
        }
      }
    }
    if (dustDirty) {
      this.dustPoints.geometry.attributes.position.needsUpdate = true;
    }

    // Emit rising warm embers from exact world position of EVERY campfire, bridge lantern & siege brazier!
    const emberChance = this.isMobile ? 0.05 : 0.14;
    for (let i = 0; i < this.fireCones.length; i++) {
      if (Math.random() < emberChance) {
        const fc = this.fireCones[i];
        const e = fc.matrixWorld.elements;
        this.spawnSpark(
          e[12] + (Math.random() - 0.5) * 0.6,
          e[13] + 0.55,
          e[14] + (Math.random() - 0.5) * 0.6,
          false
        );
      }
    }
    let sparkDirty = false;
    for (let i = 0; i < this.sparkCount; i++) {
      if (this.sparkAge[i] < this.sparkMaxAge[i]) {
        sparkDirty = true;
        this.sparkAge[i] += dt;
        this.sparkVel[i * 3 + 1] -= 9.5 * dt;
        this.sparkPositions[i * 3] += this.sparkVel[i * 3] * dt;
        this.sparkPositions[i * 3 + 1] += this.sparkVel[i * 3 + 1] * dt;
        this.sparkPositions[i * 3 + 2] += this.sparkVel[i * 3 + 2] * dt;
        if (this.sparkAge[i] >= this.sparkMaxAge[i]) {
          this.sparkPositions[i * 3 + 1] = -999;
        }
      }
    }
    if (sparkDirty) {
      this.sparkPoints.geometry.attributes.position.needsUpdate = true;
      this.sparkPoints.geometry.attributes.color.needsUpdate = true;
    }

    // Fade old ground blood/scorch decals gradually
    for (let i = this.groundDecals.length - 1; i >= 0; i--) {
      const gd = this.groundDecals[i];
      gd.age += dt;
      if (gd.age >= gd.maxAge) {
        this.scene.remove(gd.mesh);
        this.groundDecals.splice(i, 1);
      }
    }

    // Animate slanted 3D falling rain streaks when weather is rain
    if (this.rainLines && this.rainPositions) {
      const rainStepX = 0.14 * step60;
      const rainStepY = 0.92 * step60;
      for (let i = 0; i < this.rainCount; i++) {
        const b = i * 6;
        this.rainPositions[b] -= rainStepX;
        this.rainPositions[b + 1] -= rainStepY;
        this.rainPositions[b + 3] = this.rainPositions[b] - 0.45;
        this.rainPositions[b + 4] = this.rainPositions[b + 1] - 2.6;
        this.rainPositions[b + 5] = this.rainPositions[b + 2] + 0.15;
        if (this.rainPositions[b + 1] < 0) {
          this.rainPositions[b] = cam.targetX + (Math.random() - 0.5) * 160;
          this.rainPositions[b + 1] = 48 + Math.random() * 14;
          this.rainPositions[b + 2] = cam.targetZ + (Math.random() - 0.5) * 160;
          this.rainPositions[b + 3] = this.rainPositions[b] - 0.45;
          this.rainPositions[b + 4] = this.rainPositions[b + 1] - 2.6;
          this.rainPositions[b + 5] = this.rainPositions[b + 2] + 0.15;
        }
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }

    const updateAmbientVerts = !this.isMobile || (this.frameCounter % 2 === 0);
    if (updateAmbientVerts) {
      for (const af of this.animatedFlags) {
        const pos = af.mesh.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const bx = af.baseX[i];
          const tWave = Math.max(0, bx / Math.max(0.1, af.width));
          pos.setZ(i, Math.sin(nowSec * 5.2 - bx * 1.35 + af.phase) * af.amp * tWave);
          pos.setY(i, af.baseY[i] + Math.sin(nowSec * 3.1 - bx * 0.9 + af.phase) * 0.09 * tWave);
        }
        pos.needsUpdate = true;
      }

      for (let i = 0; i < this.ambientCount; i++) {
        this.ambientPositions[i * 3] = this.ambientBaseX[i] + Math.sin(nowSec * 0.25 + i) * 3.5;
        this.ambientPositions[i * 3 + 1] = this.ambientBaseY[i] + Math.sin(nowSec * 0.38 + i * 1.7) * 1.4;
        this.ambientPositions[i * 3 + 2] = this.ambientBaseZ[i] + Math.cos(nowSec * 0.22 + i * 0.9) * 2.8;
      }
      this.ambientPoints.geometry.attributes.position.needsUpdate = true;
    }

    const smokeChance = this.isMobile ? 0.025 : 0.08;
    this.fireCones.forEach((fc, i) => {
      const flick = Math.sin(nowSec * 12.2 + i * 1.7) * 0.28;
      const sway = Math.sin(nowSec * 7.8 + i * 2.3) * 0.12;
      fc.scale.set(0.92 + flick * 0.25, 0.86 + flick, 0.92 + flick * 0.25);
      fc.rotation.z = sway;
      if (Math.random() < smokeChance) {
        const e = fc.matrixWorld.elements;
        this.spawnDustPuff(e[12], e[14], 0.48);
      }
    });

    // Sleek realistic medieval arrows, bolts & flaming artillery boulders with live smoke/ember trails!
    const activeProj = new Set<string>();
    for (const pr of battle.projectiles) {
      activeProj.add(pr.id);
      let pv = this.projVisuals.get(pr.id);
      if (!pv) {
        const group = new THREE.Group();
        const fColor = pr.side === 'attacker' ? state.factions[battle.attackerFactionId].color : state.factions[battle.defenderFactionId].color;
        let trailMesh: THREE.Mesh;
        if (pr.kind === 'boulder') {
          group.add(new THREE.Mesh(this.boulderGeo, pr.burning ? this.boulderFireMat : this.boulderMat));
          if (pr.burning) {
            const halo = new THREE.Mesh(this.boulderGeo, this.boulderHaloMat);
            halo.scale.setScalar(1.48);
            group.add(halo);
          }
          trailMesh = new THREE.Mesh(this.boulderTrailGeo, pr.burning ? this.boulderTrailFireMat : this.boulderTrailMat);
          this.scene.add(group, trailMesh);
        } else if (pr.kind === 'cannonball') {
          group.add(new THREE.Mesh(this.cannonballGeo, this.cannonballMat));
          const ember = new THREE.Mesh(this.cannonballGeo, this.cannonEmberMat);
          ember.scale.setScalar(1.45);
          group.add(ember);
          trailMesh = new THREE.Mesh(this.boulderTrailGeo, this.gunSmokeTrailMat);
          trailMesh.scale.set(0.85, 1.85, 0.85);
          this.scene.add(group, trailMesh);
        } else if (pr.kind === 'shell') {
          group.add(new THREE.Mesh(this.shellGeo, this.shellMat));
          const halo = new THREE.Mesh(this.shellGeo, this.shellHaloMat);
          halo.scale.setScalar(1.55);
          group.add(halo);
          trailMesh = new THREE.Mesh(this.boulderTrailGeo, this.boulderTrailFireMat);
          trailMesh.scale.set(1.05, 1.65, 1.05);
          this.scene.add(group, trailMesh);
        } else if (pr.kind === 'bullet') {
          group.add(new THREE.Mesh(this.bulletGeo, this.bulletMat));
          const tracer = new THREE.Mesh(this.arrowTrailGeo, this.arrowTrailFireMat);
          tracer.position.y = -1.9; tracer.rotation.x = Math.PI; tracer.scale.set(0.68, 1.15, 0.68);
          trailMesh = new THREE.Mesh(this.arrowTrailGeo, this.gunSmokeTrailMat);
          trailMesh.position.y = -2.2; trailMesh.rotation.x = Math.PI; trailMesh.scale.set(1.1, 1.4, 1.1);
          group.add(tracer, trailMesh);
          this.scene.add(group);
        } else if (pr.kind === 'grapeshot') {
          group.add(new THREE.Mesh(this.grapeshotGeo, this.grapeshotMat));
          trailMesh = new THREE.Mesh(this.arrowTrailGeo, this.gunSmokeTrailMat);
          trailMesh.position.y = -1.0; trailMesh.rotation.x = Math.PI;
          trailMesh.scale.set(0.95, 0.85, 0.95);
          group.add(trailMesh);
          this.scene.add(group);
        } else {
          const shaft = new THREE.Mesh(this.arrowShaftGeo, pr.burning ? this.arrowShaftFireMat : this.arrowShaftMat);
          const tip = new THREE.Mesh(this.arrowTipGeo, pr.burning ? this.arrowTipFireMat : this.arrowTipMat);
          tip.position.y = 1.05;
          const fMat = this.getFletchMat(pr.burning ? '#ff922b' : fColor);
          const f1 = new THREE.Mesh(this.arrowFletch1Geo, fMat);
          const f2 = new THREE.Mesh(this.arrowFletch2Geo, fMat);
          f1.position.y = -0.78; f2.position.y = -0.78;
          trailMesh = new THREE.Mesh(this.arrowTrailGeo, pr.burning ? this.arrowTrailFireMat : this.arrowTrailMat);
          trailMesh.position.y = -2.05; trailMesh.rotation.x = Math.PI;
          group.add(shaft, tip, f1, f2, trailMesh);
          this.scene.add(group);
        }
        pv = { group, trailMesh, kind: pr.kind, factionColor: fColor };
        this.projVisuals.set(pr.id, pv);
      }

      const wx = battleToWorldX(pr.x);
      const wz = battleToWorldZ(pr.y);
      const wy = this.heightAt(wx, wz) + pr.z * WORLD_SCALE * 0.62 + 0.9;
      pv.group.position.set(wx, wy, wz);
      const isHeavyArt = pr.kind === 'boulder' || pr.kind === 'cannonball' || pr.kind === 'shell';
      const prevT = Math.max(0, pr.progress - (isHeavyArt ? 0.08 : 0.11));
      const arcH =
        pr.kind === 'shell' ? 235
        : pr.kind === 'boulder' ? 160
        : pr.kind === 'cannonball' ? 32
        : pr.kind === 'bullet' || pr.kind === 'grapeshot' ? 10
        : pr.kind === 'bolt' ? 44
        : 112;
      const px = battleToWorldX(pr.startX + (pr.targetX - pr.startX) * prevT);
      const pz = battleToWorldZ(pr.startY + (pr.targetY - pr.startY) * prevT);
      const py = this.heightAt(px, pz) + Math.sin(prevT * Math.PI) * arcH * WORLD_SCALE * 0.62 + 0.9;

      if (!isHeavyArt) {
        _v3.set(wx - px, wy - py, wz - pz);
        if (_v3.lengthSq() > 0.0001) {
          _v3.normalize();
          _q.setFromUnitVectors(_v3b.set(0, 1, 0), _v3);
          pv.group.quaternion.copy(_q);
        }
        // Subtle trailing embers behind burning fire arrows & smoke wisps behind black-powder shots!
        if ((pr.burning || pr.kind === 'bullet') && Math.random() < (pr.kind === 'bullet' ? 0.25 : 0.45)) {
          const di = this.dustCursor;
          this.dustCursor = (this.dustCursor + 1) % this.dustCount;
          this.dustPositions[di * 3] = wx;
          this.dustPositions[di * 3 + 1] = wy;
          this.dustPositions[di * 3 + 2] = wz;
          this.dustVel[di * 3] = (Math.random() - 0.5) * 0.8;
          this.dustVel[di * 3 + 1] = 0.6 + Math.random() * 0.8;
          this.dustVel[di * 3 + 2] = (Math.random() - 0.5) * 0.8;
          this.dustAge[di] = 0;
          this.dustMaxAge[di] = pr.kind === 'bullet' ? 0.45 : 0.55;
        }
      } else {
        pv.group.rotation.x += 0.12; pv.group.rotation.z += 0.08;
        pv.trailMesh.position.set(px * 0.4 + wx * 0.6, py * 0.4 + wy * 0.6, pz * 0.4 + wz * 0.6);
        _v3.set(px - wx, py - wy, pz - wz);
        if (_v3.lengthSq() > 0.0001) {
          _v3.normalize();
          _q.setFromUnitVectors(_v3b.set(0, 1, 0), _v3);
          pv.trailMesh.quaternion.copy(_q);
        }
        // Continuous billowing smoke & ember ribbon behind airborne boulders, cannonballs & mortar shells!
        const di = this.dustCursor;
        this.dustCursor = (this.dustCursor + 1) % this.dustCount;
        this.dustPositions[di * 3] = wx + (Math.random() - 0.5) * 0.8;
        this.dustPositions[di * 3 + 1] = wy + (Math.random() - 0.5) * 0.8;
        this.dustPositions[di * 3 + 2] = wz + (Math.random() - 0.5) * 0.8;
        this.dustVel[di * 3] = (Math.random() - 0.5) * 1.1;
        this.dustVel[di * 3 + 1] = 1.0 + Math.random() * 1.2;
        this.dustVel[di * 3 + 2] = (Math.random() - 0.5) * 1.1;
        this.dustAge[di] = 0;
        this.dustMaxAge[di] = 1.1 + Math.random() * 0.5;
      }
    }
    for (const [id, pv] of this.projVisuals) {
      if (!activeProj.has(id)) {
        if (pv.kind === 'boulder' || pv.kind === 'cannonball' || pv.kind === 'shell') {
          this.spawnShockRing(pv.group.position.x, pv.group.position.z);
          this.spawnDustPuff(pv.group.position.x, pv.group.position.z, pv.kind === 'shell' ? 1.8 : 1.4);
          this.scene.remove(pv.trailMesh);
        } else if (pv.kind === 'bullet' || pv.kind === 'grapeshot') {
          this.spawnDustPuff(pv.group.position.x, pv.group.position.z, 0.35);
        } else {
          this.spawnStuckArrow(pv.group.position.x, pv.group.position.z, pv.factionColor);
        }
        this.scene.remove(pv.group);
        this.projVisuals.delete(id);
      }
    }

    // Sync sharpened wooden stake rows planted by archers!
    const activeStakes = new Set<string>();
    if (battle.stakeTraps) {
      for (const trap of battle.stakeTraps) {
        if (trap.hp <= 0) continue;
        activeStakes.add(trap.id);
        let grp = this.stakeMap.get(trap.id);
        if (!grp) {
          grp = new THREE.Group();
          const wx = battleToWorldX(trap.x);
          const wz = battleToWorldZ(trap.y);
          const gy = this.heightAt(wx, wz);
          const width = trap.halfWidth * WORLD_SCALE * 2;
          // Earthen base bank + angled sharpened timber stakes pointing forward!
          const bank = new THREE.Mesh(
            new THREE.BoxGeometry(width + 0.6, 0.28, 1.35),
            new THREE.MeshStandardMaterial({ color: 0x5d462e, roughness: 0.95 })
          );
          bank.position.y = 0.1;
          bank.receiveShadow = true;
          grp.add(bank);
          const stakeGeo = new THREE.ConeGeometry(0.14, 2.35, 5);
          const stakeTipGeo = new THREE.ConeGeometry(0.085, 0.52, 5);
          const stakeMat = new THREE.MeshStandardMaterial({ color: 0x7d5832, roughness: 0.88 });
          const stakeTipMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.34, metalness: 0.86 });
          const count = Math.max(9, Math.floor(width / 0.82));
          for (let i = 0; i < count; i++) {
            const sx = -width * 0.5 + ((i + 0.5) / count) * width;
            const st = new THREE.Mesh(stakeGeo, stakeMat);
            st.position.set(sx, 0.72, (i % 2 === 0 ? -0.18 : 0.18));
            st.rotation.x = -0.82 - (i % 3) * 0.08;
            st.rotation.z = ((i % 5) - 2) * 0.06;
            st.castShadow = !this.isSoftware && !this.isMobile;
            const tip = new THREE.Mesh(stakeTipGeo, stakeTipMat);
            tip.position.y = 0.96;
            st.add(tip);
            grp.add(st);
          }
          grp.position.set(wx, gy, wz);
          grp.rotation.y = -trap.facing - Math.PI / 2;
          this.scene.add(grp);
          this.stakeMap.set(trap.id, grp);
        }
        const hpRatio = Math.max(0.35, trap.hp / Math.max(1, trap.maxHp));
        grp.scale.y = hpRatio;
      }
    }
    for (const [id, grp] of this.stakeMap) {
      if (!activeStakes.has(id)) {
        const geos = new Set<THREE.BufferGeometry>();
        const mats = new Set<THREE.Material>();
        grp.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            geos.add(obj.geometry);
            if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
            else mats.add(obj.material);
          }
        });
        geos.forEach((g) => g.dispose());
        mats.forEach((m) => m.dispose());
        this.scene.remove(grp);
        this.stakeMap.delete(id);
      }
    }

    // Terrain-hugging cyan Deployment Zone outline strictly during Custom Layout phase!
    const showZone =
      Boolean(battle.deploymentZone) &&
      battle.battlePhase === 'deploy' &&
      !battle.outcome;
    if (showZone && battle.deploymentZone) {
      const z = battle.deploymentZone;
      const key = `${z.minX}_${z.maxX}_${z.minY}_${z.maxY}`;
      if (!this.deployZoneLine || this.deployZoneKey !== key) {
        if (this.deployZoneLine) {
          this.scene.remove(this.deployZoneLine);
          this.deployZoneLine.geometry.dispose();
          (this.deployZoneLine.material as THREE.Material).dispose();
        }
        const pts: THREE.Vector3[] = [];
        const segs = 20;
        const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
          for (let i = 0; i < segs; i++) {
            const f = i / segs;
            const wx = battleToWorldX(x0 + (x1 - x0) * f);
            const wz = battleToWorldZ(y0 + (y1 - y0) * f);
            pts.push(new THREE.Vector3(wx, this.heightAt(wx, wz) + 0.55, wz));
          }
        };
        addEdge(z.minX, z.minY, z.maxX, z.minY);
        addEdge(z.maxX, z.minY, z.maxX, z.maxY);
        addEdge(z.maxX, z.maxY, z.minX, z.maxY);
        addEdge(z.minX, z.maxY, z.minX, z.minY);
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
          color: battle.battlePhase === 'deploy' ? 0x67e8f9 : 0xf5d276,
          transparent: true,
          opacity: 0.78,
        });
        this.deployZoneLine = new THREE.LineLoop(geo, mat);
        this.deployZoneKey = key;
        this.scene.add(this.deployZoneLine);
      } else {
        (this.deployZoneLine.material as THREE.LineBasicMaterial).color.setHex(
          battle.battlePhase === 'deploy' ? 0x67e8f9 : 0xf5d276
        );
        this.deployZoneLine.visible = true;
      }
    } else if (this.deployZoneLine) {
      this.deployZoneLine.visible = false;
    }

    for (let i = this.stuckArrows.length - 1; i >= 0; i--) {
      const sa = this.stuckArrows[i];
      sa.age += dt;
      if (sa.age > 6.5) sa.mesh.position.y -= 0.018 * step60;
      if (sa.age > 7.8) { this.scene.remove(sa.mesh); this.stuckArrows.splice(i, 1); }
    }
    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const sr = this.shockRings[i];
      sr.age += dt;
      const p = sr.age / sr.maxAge;
      const sc = 1 + p * 5.2;
      sr.mesh.scale.set(sc, sc, 1);
      (sr.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - p) * 0.82);
      if (sr.age >= sr.maxAge) {
        this.scene.remove(sr.mesh);
        sr.mesh.geometry.dispose();
        (sr.mesh.material as THREE.Material).dispose();
        this.shockRings.splice(i, 1);
      }
    }
    const slashScale = Math.pow(1.03, step60);
    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      const sa = this.slashArcs[i];
      sa.age += dt;
      const p = sa.age / sa.maxAge;
      sa.mesh.rotation.z += sa.spin * dt;
      sa.mesh.scale.multiplyScalar(slashScale);
      (sa.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - p) * 0.78);
      if (sa.age >= sa.maxAge) {
        this.scene.remove(sa.mesh);
        (sa.mesh.material as THREE.Material).dispose();
        this.slashArcs.splice(i, 1);
      }
    }

    // Soft volumetric battlefield smoke plumes & glowing embers!
    const pCount = Math.min(this.maxParticles, battle.particles.length);
    const col = this._col;
    for (let i = 0; i < pCount; i++) {
      const p = battle.particles[i];
      const wx = battleToWorldX(p.x); const wz = battleToWorldZ(p.y);
      this.particlePositions[i * 3] = wx;
      this.particlePositions[i * 3 + 1] = this.heightAt(wx, wz) + p.z * WORLD_SCALE * 0.52 + 0.6;
      this.particlePositions[i * 3 + 2] = wz;
      if (p.kind === 'spark') col.setHex(0xffd35e);
      else if (p.kind === 'smoke') col.setHex(p.color.startsWith('#f') || p.color.startsWith('#e') ? 0xff9238 : 0xd8d5ce);
      else col.setHex(0xd4c09c);
      this.particleColors[i * 3] = col.r; this.particleColors[i * 3 + 1] = col.g; this.particleColors[i * 3 + 2] = col.b;
    }
    this.prevParticleCount = pCount;
    this.particlePoints.geometry.setDrawRange(0, pCount);
    if (pCount > 0 || this.prevParticleCount > 0) {
      this.particlePoints.geometry.attributes.position.needsUpdate = true;
      this.particlePoints.geometry.attributes.color.needsUpdate = true;
    }

    for (let i = this.orderPulses.length - 1; i >= 0; i--) {
      const op = this.orderPulses[i];
      op.age += dt;
      const p = op.age / op.maxAge;
      const sc = 1 + p * 3.8;
      op.mesh.scale.set(sc, sc, 1);
      (op.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - p) * 0.92);
      if (op.age >= op.maxAge) {
        this.scene.remove(op.mesh);
        op.mesh.geometry.dispose();
        (op.mesh.material as THREE.Material).dispose();
        this.orderPulses.splice(i, 1);
      }
    }

    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public pulseOrder(bx: number, by: number, kind: 'move' | 'attack' | 'wall' = 'move') {
    const wx = battleToWorldX(bx);
    const wz = battleToWorldZ(by);
    const wy = kind === 'wall' ? 11.4 : this.heightAt(wx, wz) + 0.3;
    const color = kind === 'attack' ? 0xf87171 : kind === 'wall' ? 0x7dd3fc : 0x4ade80;
    const geo = new THREE.RingGeometry(0.9, 1.55, 28);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(wx, wy, wz);
    mesh.renderOrder = 25;
    this.scene.add(mesh);
    this.orderPulses.push({ mesh, age: 0, maxAge: 0.65 });
  }

  public isSoftwareRenderer(): boolean { return this.isSoftware; }

  public resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.composer) this.composer.setSize(w, h);
    if (this.gradePass?.uniforms.uTexel) {
      this.gradePass.uniforms.uTexel.value.set(1 / w, 1 / h);
    }
  }

  public projectBattleToScreen(bx: number, by: number): { sx: number; sy: number; visible: boolean } {
    const wx = battleToWorldX(bx); const wz = battleToWorldZ(by);
    _v3.set(wx, this.heightAt(wx, wz) + 1.4, wz).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { sx: (_v3.x * 0.5 + 0.5) * rect.width, sy: (-_v3.y * 0.5 + 0.5) * rect.height, visible: _v3.z < 1 };
  }

  public raycastScreenToBattle(clientX: number, clientY: number): { bx: number; by: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.camera);
    if (this.terrainMesh) {
      const hits = _raycaster.intersectObject(this.terrainMesh, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        return {
          bx: Math.max(55, Math.min(BATTLE_W - 55, worldToBattleX(pt.x))),
          by: Math.max(70, Math.min(BATTLE_H - 65, worldToBattleY(pt.z))),
        };
      }
    }
    if (_raycaster.ray.intersectPlane(_groundPlane, _v3)) {
      return {
        bx: Math.max(55, Math.min(BATTLE_W - 55, worldToBattleX(_v3.x))),
        by: Math.max(70, Math.min(BATTLE_H - 65, worldToBattleY(_v3.z))),
      };
    }
    return null;
  }

  public dispose() {
    this.disposed = true;
    const disposedSet = new Set<object>();
    const safeDispose = (obj: { dispose?: () => void } | null | undefined) => {
      if (!obj || typeof obj.dispose !== 'function' || disposedSet.has(obj)) return;
      disposedSet.add(obj);
      try { obj.dispose(); } catch { /* ignore */ }
    };
    const disposeMaterial = (mat: THREE.Material) => {
      if (disposedSet.has(mat)) return;
      const rec = mat as unknown as Record<string, unknown>;
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap']) {
        const tex = rec[k];
        if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
          safeDispose(tex as THREE.Texture);
        }
      }
      safeDispose(mat);
    };
    for (const d of this.disposables) safeDispose(d);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) safeDispose(mesh.geometry);
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach(disposeMaterial);
        else disposeMaterial(mesh.material);
      }
    });
    for (const sa of this.stuckArrows) { try { this.scene.remove(sa.mesh); } catch { /* ignore */ } }
    this.stuckArrows = [];
    for (const gd of this.groundDecals) { try { this.scene.remove(gd.mesh); } catch { /* ignore */ } }
    this.groundDecals = [];
    this.projVisuals.clear();
    this.stakeMap.clear();
    this.deployZoneLine = null;
    this.shockRings = [];
    this.slashArcs = [];
    this.orderPulses = [];
    void this.activeWeather;
    if (this.composer) { safeDispose(this.composer); this.composer = null; }
    this.gradePass = null;
    safeDispose(this.envTarget);
    safeDispose(this.pmrem);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    void this.prevParticleCount;
  }
}
