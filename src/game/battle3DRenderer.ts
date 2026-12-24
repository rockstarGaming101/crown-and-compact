import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ActiveBattle, BattleUnit, FactionId, GameState } from './types';
import { BATTLE_H, BATTLE_W, FORT_LEFT_X, FORT_RIGHT_X, NORTH_WALL_Y, WALL_Y } from './battleEngine';
import {
  CanonicalDirIndex,
  getExtraSprite,
  getSpriteAssetVersion,
  getUnitDirectionalSprite,
  getUnitSprite,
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
  const z0 = isSiege ? 6 : 8;
  const dist = isSiege ? 88 : 72;
  const polar = 0.72;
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
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    if (isPine) {
      // Layered radiating pine needle boughs
      for (let tier = 0; tier < 3; tier++) {
        const cy = h * (0.28 + tier * 0.24);
        const span = w * (0.26 + tier * 0.14);
        for (let i = 0; i < 42; i++) {
          const ang = Math.PI * (0.12 + (i / 41) * 0.76);
          const len = span * (0.68 + ((i * 17) % 10) * 0.04);
          ctx.strokeStyle =
            i % 5 === 0 ? '#3f6e35'
            : i % 3 === 0 ? '#274d22'
            : '#1d3a1a';
          ctx.lineWidth = 4 + (i % 3) * 2;
          ctx.beginPath();
          ctx.moveTo(w * 0.5, cy - 10);
          ctx.lineTo(w * 0.5 + Math.cos(ang) * len * (i % 2 === 0 ? 1 : -1) * 0.9, cy + Math.sin(ang) * len * 0.55);
          ctx.stroke();
        }
      }
    } else {
      // Realistic muted olive-sage oak/elm deciduous foliage (Medieval II style!)
      for (let i = 0; i < 190; i++) {
        const s1 = Math.sin(i * 19.3) * 43758.5;
        const s2 = Math.sin(i * 47.1) * 43758.5;
        const s3 = Math.sin(i * 83.7) * 43758.5;
        const r = Math.sqrt((s1 - Math.floor(s1))) * (w * 0.42);
        const th = (s2 - Math.floor(s2)) * Math.PI * 2;
        const lx = w * 0.5 + Math.cos(th) * r;
        const ly = h * 0.5 + Math.sin(th) * r * 0.88;
        const rad = 10 + (s3 - Math.floor(s3)) * 12;
        const topLight = (1 - ly / h) * 0.55;
        if (isArid) {
          ctx.fillStyle = topLight > 0.3 ? 'rgba(116,124,72,0.96)' : i % 3 === 0 ? 'rgba(82,88,52,0.96)' : 'rgba(54,60,36,0.96)';
        } else {
          ctx.fillStyle =
            topLight > 0.34 ? 'rgba(92,114,66,0.96)'
            : topLight > 0.2 ? 'rgba(62,82,46,0.96)'
            : 'rgba(34,48,26,0.96)';
        }
        ctx.beginPath();
        ctx.ellipse(lx, ly, rad * 1.15, rad * 0.72, th, 0, Math.PI * 2);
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

// Curved Medieval Heater / Kite Shield Geometry (sculpted curvature, NOT a flat brick!)
function buildCurvedShieldGeo(w = 0.56, h = 0.84): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, h * 0.5);
  shape.lineTo(w * 0.5, h * 0.5);
  shape.lineTo(w * 0.5, h * 0.05);
  shape.quadraticCurveTo(w * 0.44, -h * 0.32, 0, -h * 0.5);
  shape.quadraticCurveTo(-w * 0.44, -h * 0.32, -w * 0.5, h * 0.05);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.015, bevelSegments: 1, curveSegments: 8 });
  geo.center();
  // Subtle cylindrical wrap curve
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    pos.setZ(i, pos.getZ(i) + (px * px) * 0.52);
  }
  geo.computeVertexNormals();
  return geo;
}

// ---------- Sculpted Anatomical Infantry & Knight Geometries ----------
function buildInfantryGeos() {
  // Separate Left & Right Striding Armored Legs + Flared Boots
  const legL = new THREE.CylinderGeometry(0.11, 0.095, 0.72, 7);
  legL.rotateX(0.14); legL.translate(-0.14, 0.36, -0.05);
  const legR = new THREE.CylinderGeometry(0.11, 0.095, 0.72, 7);
  legR.rotateX(-0.14); legR.translate(0.14, 0.36, 0.06);
  const bootL = new THREE.BoxGeometry(0.16, 0.14, 0.28); bootL.translate(-0.14, 0.07, -0.10);
  const bootR = new THREE.BoxGeometry(0.16, 0.14, 0.28); bootR.translate(0.14, 0.07, 0.01);
  const infLegs = mergeParts([legL, legR, bootL, bootR]);

  // Tapered Faction Surcoat / Tunic + Flared Skirt Tassets
  const chest = new THREE.CylinderGeometry(0.28, 0.24, 0.58, 9); chest.scale(1.12, 1, 0.78); chest.translate(0, 1.32, 0);
  const skirt = new THREE.CylinderGeometry(0.24, 0.38, 0.44, 9); skirt.scale(1.08, 1, 0.85); skirt.translate(0, 0.86, 0);
  const infTorso = mergeParts([chest, skirt]);

  // Armored Pauldrons, Bent Shield & Weapon Arms, Steel Cuirass Collar, Greaves
  const pauldronL = new THREE.SphereGeometry(0.17, 7, 6); pauldronL.translate(-0.34, 1.54, 0);
  const pauldronR = new THREE.SphereGeometry(0.17, 7, 6); pauldronR.translate(0.34, 1.54, 0);
  const armL = new THREE.CylinderGeometry(0.08, 0.07, 0.52, 6); armL.rotateZ(0.45); armL.rotateX(0.5); armL.translate(-0.36, 1.32, -0.14);
  const armR = new THREE.CylinderGeometry(0.08, 0.07, 0.52, 6); armR.rotateZ(-0.38); armR.rotateX(0.75); armR.translate(0.35, 1.32, -0.18);
  const belt = new THREE.CylinderGeometry(0.255, 0.255, 0.10, 9); belt.scale(1.1, 1, 0.8); belt.translate(0, 1.06, 0);
  const breast = new THREE.SphereGeometry(0.26, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.6);
  breast.scale(1.05, 0.9, 0.72); breast.translate(0, 1.44, -0.06);
  const infArmor = mergeParts([pauldronL, pauldronR, armL, armR, belt, breast]);

  // Crisp Medieval Kettle Helm (dome + angled flared brim)
  const kDome = new THREE.SphereGeometry(0.21, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.62); kDome.translate(0, 1.88, 0);
  const kBrim = new THREE.CylinderGeometry(0.21, 0.37, 0.11, 10); kBrim.translate(0, 1.82, 0);
  const infHelmKettle = mergeParts([kDome, kBrim]);

  // Crusader / Knight Flat-Top Great Helm + Crown Rim + Plume Crest
  const gBarrel = new THREE.CylinderGeometry(0.20, 0.22, 0.40, 10); gBarrel.translate(0, 1.92, 0);
  const gCap = new THREE.ConeGeometry(0.21, 0.14, 10); gCap.translate(0, 2.18, 0);
  const gVisor = new THREE.BoxGeometry(0.32, 0.06, 0.08); gVisor.translate(0, 1.92, -0.18);
  const gPlume = new THREE.BoxGeometry(0.06, 0.28, 0.36); gPlume.rotateX(-0.2); gPlume.translate(0, 2.28, 0.06);
  const infHelmGreat = mergeParts([gBarrel, gCap, gVisor, gPlume]);

  const infShield = buildCurvedShieldGeo(0.58, 0.86);
  infShield.translate(-0.36, 1.18, -0.28);

  // Two-part Pike/Halberd: Dark Ash Wood Shaft + Gleaming Leaf-Blade Steel Head!
  const infPikeShaft = new THREE.CylinderGeometry(0.032, 0.044, 3.85, 6);
  infPikeShaft.translate(0, 1.12, 0);
  const spearBlade = new THREE.ConeGeometry(0.088, 0.62, 4);
  spearBlade.scale(0.55, 1, 1.25); spearBlade.translate(0, 3.30, 0);
  const spearCollar = new THREE.CylinderGeometry(0.052, 0.048, 0.16, 6); spearCollar.translate(0, 2.98, 0);
  const infPikeHead = mergeParts([spearBlade, spearCollar]);

  // Steel Broadsword with Crossguard & Pommel (two-part: grip wood + steel blade)
  const swGrip = new THREE.CylinderGeometry(0.032, 0.032, 0.24, 6); swGrip.translate(0, -0.02, 0);
  const swBlade = new THREE.BoxGeometry(0.085, 1.18, 0.03); swBlade.translate(0, 0.66, 0);
  const swTip = new THREE.ConeGeometry(0.062, 0.22, 4); swTip.scale(1, 1, 0.35); swTip.translate(0, 1.35, 0);
  const swGuard = new THREE.BoxGeometry(0.32, 0.055, 0.065); swGuard.translate(0, 0.10, 0);
  const swPommel = new THREE.SphereGeometry(0.055, 6, 5); swPommel.translate(0, -0.16, 0);
  const infSword = mergeParts([swBlade, swTip, swGuard, swPommel]);
  const infSwordGrip = prepPart(swGrip);

  // Curved Yew Longbow + taut string
  const bowArc = new THREE.TorusGeometry(0.46, 0.036, 5, 12, Math.PI * 1.18);
  bowArc.rotateZ(-Math.PI * 0.58); bowArc.rotateY(Math.PI * 0.5); bowArc.translate(0, 0.14, 0);
  const infBow = prepPart(bowArc);

  return { infLegs, infTorso, infArmor, infHelmKettle, infHelmGreat, infShield, infPikeShaft, infPikeHead, infSword, infSwordGrip, infBow };
}

// ---------- Sculpted Anatomical Warhorse & Armored Knight Geometries ----------
function buildCavalryGeos() {
  // Barrel Chest, Haunches, Muscular Arched Neck, Sculpted Head, Muzzle, Ears, Bushy Tail!
  const chest = new THREE.SphereGeometry(0.48, 10, 8); chest.scale(0.86, 0.92, 1.05); chest.translate(0, 1.24, -0.52);
  const mid = new THREE.CylinderGeometry(0.42, 0.44, 1.08, 9); mid.rotateX(Math.PI / 2); mid.scale(0.9, 0.92, 1); mid.translate(0, 1.22, 0.04);
  const rump = new THREE.SphereGeometry(0.46, 10, 8); rump.scale(0.86, 0.92, 1.02); rump.translate(0, 1.24, 0.58);
  const neck = new THREE.CylinderGeometry(0.20, 0.34, 0.92, 8); neck.rotateX(-0.58); neck.translate(0, 1.66, -0.84);
  const head = new THREE.BoxGeometry(0.28, 0.30, 0.56); head.rotateX(0.55); head.translate(0, 2.02, -1.24);
  const earL = new THREE.ConeGeometry(0.055, 0.16, 4); earL.translate(-0.09, 2.24, -1.06);
  const earR = new THREE.ConeGeometry(0.055, 0.16, 4); earR.translate(0.09, 2.24, -1.06);
  const mane = new THREE.BoxGeometry(0.08, 0.62, 0.24); mane.rotateX(-0.58); mane.translate(0, 1.78, -0.78);
  const tail = new THREE.ConeGeometry(0.14, 0.88, 6); tail.rotateX(0.42); tail.translate(0, 0.94, 1.12);
  const horseBody = mergeParts([chest, mid, rump, neck, head, earL, earR, mane, tail]);

  // 4 Separate Galloping/Trotting Horse Legs + Hooves!
  const fl = new THREE.CylinderGeometry(0.095, 0.068, 1.05, 6); fl.rotateX(-0.26); fl.translate(-0.25, 0.54, -0.78);
  const fr = new THREE.CylinderGeometry(0.095, 0.068, 1.05, 6); fr.rotateX(0.20); fr.translate(0.25, 0.54, -0.58);
  const bl = new THREE.CylinderGeometry(0.125, 0.072, 1.08, 6); bl.rotateX(0.28); bl.translate(-0.26, 0.55, 0.72);
  const br = new THREE.CylinderGeometry(0.125, 0.072, 1.08, 6); br.rotateX(-0.18); br.translate(0.26, 0.55, 0.52);
  const hfl = new THREE.CylinderGeometry(0.08, 0.09, 0.10, 6); hfl.translate(-0.25, 0.05, -0.92);
  const hfr = new THREE.CylinderGeometry(0.08, 0.09, 0.10, 6); hfr.translate(0.25, 0.05, -0.48);
  const hbl = new THREE.CylinderGeometry(0.08, 0.09, 0.10, 6); hbl.translate(-0.26, 0.05, 0.86);
  const hbr = new THREE.CylinderGeometry(0.08, 0.09, 0.10, 6); hbr.translate(0.26, 0.05, 0.42);
  const horseLegs = mergeParts([fl, fr, bl, br, hfl, hfr, hbl, hbr]);

  // Draped Heraldic Silk Caparison / Barding Skirt (NOT a brick!)
  const bFront = new THREE.CylinderGeometry(0.46, 0.56, 0.72, 8); bFront.scale(0.88, 1, 0.85); bFront.translate(0, 0.96, -0.52);
  const bBack = new THREE.CylinderGeometry(0.45, 0.58, 0.74, 8); bBack.scale(0.88, 1, 0.95); bBack.translate(0, 0.96, 0.54);
  const bFlankL = new THREE.BoxGeometry(0.08, 0.72, 1.56); bFlankL.rotateZ(0.14); bFlankL.translate(-0.46, 0.98, 0.02);
  const bFlankR = new THREE.BoxGeometry(0.08, 0.72, 1.56); bFlankR.rotateZ(-0.14); bFlankR.translate(0.46, 0.98, 0.02);
  const cavBarding = mergeParts([bFront, bBack, bFlankL, bFlankR]);

  // Armored Straddling Knight Torso + Cape + Pauldrons + Legs
  const rChest = new THREE.CylinderGeometry(0.28, 0.25, 0.78, 8); rChest.scale(1.1, 1, 0.82); rChest.translate(0, 1.98, 0.06);
  const rCape = new THREE.BoxGeometry(0.56, 0.92, 0.08); rCape.rotateX(0.32); rCape.translate(0, 1.92, 0.38);
  const rLegL = new THREE.CylinderGeometry(0.11, 0.09, 0.68, 6); rLegL.rotateZ(0.42); rLegL.translate(-0.46, 1.38, -0.02);
  const rLegR = new THREE.CylinderGeometry(0.11, 0.09, 0.68, 6); rLegR.rotateZ(-0.42); rLegR.translate(0.46, 1.38, -0.02);
  const cavRiderTorso = mergeParts([rChest, rCape, rLegL, rLegR]);

  // Knight Great Helm + Pauldrons + Flowing Plume
  const rHelm = new THREE.CylinderGeometry(0.20, 0.23, 0.42, 10); rHelm.translate(0, 2.66, 0.04);
  const rPlume = new THREE.BoxGeometry(0.07, 0.36, 0.48); rPlume.rotateX(-0.28); rPlume.translate(0, 2.94, 0.14);
  const rPaulL = new THREE.SphereGeometry(0.18, 7, 6); rPaulL.translate(-0.34, 2.28, 0.04);
  const rPaulR = new THREE.SphereGeometry(0.18, 7, 6); rPaulR.translate(0.34, 2.28, 0.04);
  const cavRiderHelm = mergeParts([rHelm, rPlume, rPaulL, rPaulR]);

  // Towering Two-Part Flanged Cavalry Lance (Ash Shaft + Steel Tip & Conical Vamplate!)
  const cavLanceShaft = new THREE.CylinderGeometry(0.032, 0.056, 4.35, 6);
  cavLanceShaft.translate(0, 1.42, 0);
  const lTip = new THREE.ConeGeometry(0.088, 0.72, 6); lTip.translate(0, 3.88, 0);
  const lVamplate = new THREE.ConeGeometry(0.22, 0.34, 8); lVamplate.rotateX(Math.PI); lVamplate.translate(0, 0.04, 0);
  const cavLanceHead = mergeParts([lTip, lVamplate]);

  return { horseBody, horseLegs, cavBarding, cavRiderTorso, cavRiderHelm, cavLanceShaft, cavLanceHead };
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

  const normal = createNormalFromHeight(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      // Organic turf mounds, soil clods & pebble clusters catching grazing sunlight
      for (let i = 0; i < 420; i++) {
        const a = Math.sin(i * 43.1) * 43758.5453;
        const b = Math.sin(i * 19.7) * 43758.5453;
        const rx = (a - Math.floor(a)) * w;
        const ry = (b - Math.floor(b)) * h;
        const rad = 8 + (i % 16);
        const v = i % 2 === 0 ? 158 : 96;
        const g = ctx.createRadialGradient(rx, ry, 1, rx, ry, rad);
        g.addColorStop(0, `rgb(${v},${v},${v})`);
        g.addColorStop(1, 'rgba(128,128,128,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(rx, ry, rad, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = 0; i < 12000; i++) {
        const a = Math.sin(i * 91.3) * 43758.5453;
        const b = Math.sin(i * 37.9) * 43758.5453;
        const c = (i % 2 === 0 ? 192 : 68) + (i % 24);
        ctx.fillStyle = `rgb(${c},${c},${c})`;
        ctx.fillRect((a - Math.floor(a)) * w, (b - Math.floor(b)) * h, 2, 4);
      }
    },
    3.6,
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
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, w, h);
      const rows = 14;
      const rh = h / rows;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * 24;
        for (let c = -1; c < 12; c++) {
          const x = c * 48 + off;
          const y = r * rh;
          ctx.fillStyle = '#dadada';
          ctx.fillRect(x + 2, y + 2, 44, rh - 4);
          ctx.fillStyle = '#f2f2f2';
          ctx.fillRect(x + 4, y + 4, 40, rh - 8);
        }
      }
      for (let i = 0; i < 4000; i++) {
        const a = Math.sin(i * 71.1) * 43758.5;
        const b = Math.sin(i * 19.3) * 43758.5;
        const v = i % 2 === 0 ? 225 : 185;
        ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
        ctx.fillRect((a - Math.floor(a)) * w, (b - Math.floor(b)) * h, 3, 2);
      }
    },
    4.5,
    2.5,
    1.8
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
          ctx.strokeStyle = '#9aa1aa';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.ellipse(x + off, y + 4, 4.2, 3.2, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(20,22,26,0.58)';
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

// ---------- Weathered Woven Linen Surcoat / Tabard Texture ----------
function createTunicTex(colorHex: string, accentHex: string): THREE.CanvasTexture {
  return makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, w, h);
    // Subtle cross-woven medieval wool fabric grain
    for (let y = 0; y < h; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? 'rgba(255,250,240,0.06)' : 'rgba(12,10,8,0.09)';
      ctx.fillRect(0, y, w, 2);
    }
    // Heraldic center stripe/cross detail on surcoat chest
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = 0.72;
    ctx.fillRect(w * 0.44, 0, w * 0.12, h);
    ctx.fillRect(0, h * 0.28, w, h * 0.12);
    ctx.globalAlpha = 1;
    // Gritty dark leather waist belt + mud-stained hem gradient
    ctx.fillStyle = '#2a1d14';
    ctx.fillRect(0, h * 0.52, w, h * 0.08);
    ctx.fillStyle = '#b49452';
    ctx.fillRect(w * 0.44, h * 0.51, w * 0.12, h * 0.10);
    const mud = ctx.createLinearGradient(0, h * 0.72, 0, h);
    mud.addColorStop(0, 'rgba(34,26,18,0)');
    mud.addColorStop(1, 'rgba(34,26,18,0.48)');
    ctx.fillStyle = mud;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);
  });
}

// ---------- High-Resolution Royal Medieval II Heraldic Banner Texture ----------
function createHeraldicBannerTex(colorHex: string, accentHex: string, culture: string, factionId: FactionId): THREE.CanvasTexture {
  return makeCanvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accentHex;
    if (culture === 'islamic' || factionId === 'turks' || factionId === 'egypt' || factionId === 'moors') {
      ctx.beginPath(); ctx.arc(w * 0.48, h * 0.5, 42, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = colorHex;
      ctx.beginPath(); ctx.arc(w * 0.56, h * 0.46, 34, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = accentHex;
      ctx.beginPath(); ctx.arc(w * 0.66, h * 0.46, 10, 0, Math.PI * 2); ctx.fill();
    } else if (factionId === 'scotland') {
      ctx.lineWidth = 28; ctx.strokeStyle = accentHex;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w, 0); ctx.lineTo(0, h); ctx.stroke();
    } else if (factionId === 'england' || factionId === 'papal' || factionId === 'milan' || factionId === 'denmark') {
      ctx.fillRect(w * 0.36, 0, w * 0.20, h);
      ctx.fillRect(0, h * 0.36, w, h * 0.28);
    } else {
      ctx.fillRect(0, 0, w * 0.5, h * 0.5);
      ctx.fillRect(w * 0.5, h * 0.5, w * 0.5, h * 0.5);
      ctx.fillStyle = colorHex;
      ctx.beginPath(); ctx.arc(w * 0.25, h * 0.25, 18, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w * 0.75, h * 0.75, 18, 0, Math.PI * 2); ctx.fill();
    }
    // Weathered cloth fold shading & gold-thread border trim
    for (let x = 0; x < w; x += 28) {
      const fold = ctx.createLinearGradient(x, 0, x + 28, 0);
      fold.addColorStop(0, 'rgba(0,0,0,0.16)');
      fold.addColorStop(0.5, 'rgba(255,250,235,0.10)');
      fold.addColorStop(1, 'rgba(0,0,0,0.14)');
      ctx.fillStyle = fold;
      ctx.fillRect(x, 0, 28, h);
    }
    ctx.strokeStyle = 'rgba(24,18,12,0.65)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
  });
}

function createHeraldicShieldTex(colorHex: string, accentHex: string, culture: string, factionId: FactionId): THREE.CanvasTexture {
  return makeCanvasTex(160, 160, (ctx, w, h) => {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, w, h);
    // Subtle vertical wooden plank grain underneath painted heraldry
    for (let x = 0; x < w; x += 20) {
      ctx.fillStyle = 'rgba(18,14,10,0.14)';
      ctx.fillRect(x, 0, 2, h);
    }
    ctx.fillStyle = accentHex;
    if (culture === 'islamic' || factionId === 'turks' || factionId === 'egypt' || factionId === 'moors') {
      ctx.beginPath(); ctx.arc(w * 0.5, h * 0.48, 38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = colorHex;
      ctx.beginPath(); ctx.arc(w * 0.57, h * 0.45, 31, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = accentHex;
      ctx.beginPath(); ctx.arc(w * 0.66, h * 0.42, 9, 0, Math.PI * 2); ctx.fill();
    } else if (factionId === 'england' || factionId === 'papal' || factionId === 'milan' || factionId === 'denmark') {
      ctx.fillRect(w * 0.40, 0, w * 0.20, h);
      ctx.fillRect(0, h * 0.36, w, h * 0.20);
    } else if (factionId === 'france' || factionId === 'scotland' || factionId === 'byzantine') {
      ctx.lineWidth = 22; ctx.strokeStyle = accentHex;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w, 0); ctx.lineTo(0, h); ctx.stroke();
    } else {
      ctx.fillRect(0, 0, w * 0.5, h * 0.5);
      ctx.fillRect(w * 0.5, h * 0.5, w * 0.5, h * 0.5);
    }
    // Weathered steel rim & dark wood edge + iron rivets
    ctx.strokeStyle = '#26211c'; ctx.lineWidth = 14; ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.strokeStyle = '#a8b0ba'; ctx.lineWidth = 4; ctx.strokeRect(11, 11, w - 22, h - 22);
    ctx.fillStyle = '#dde4ec';
    for (let i = 20; i < w - 16; i += 24) {
      ctx.beginPath(); ctx.arc(i, 11, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(i, h - 11, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    // Subtle sword scratches across painted wood
    ctx.strokeStyle = 'rgba(24,20,16,0.28)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(28, 36); ctx.lineTo(68, 92); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(124, 52); ctx.lineTo(96, 118); ctx.stroke();
    const boss = ctx.createRadialGradient(w * 0.5, h * 0.45, 2, w * 0.5, h * 0.45, 19);
    boss.addColorStop(0, '#eef4fa'); boss.addColorStop(0.6, '#7a8490'); boss.addColorStop(1, '#2b3036');
    ctx.fillStyle = boss; ctx.beginPath(); ctx.arc(w * 0.5, h * 0.45, 16, 0, Math.PI * 2); ctx.fill();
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
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#202020';
      ctx.fillRect(0, 0, w, h);
      const rows = 12;
      const cols = 12;
      const rh = h / rows;
      const cw = w / cols;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (cw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * cw + off;
          const y = r * rh;
          const g = ctx.createLinearGradient(x, y, x, y + rh);
          g.addColorStop(0, '#484848');
          g.addColorStop(0.8, '#e8e8e8');
          g.addColorStop(1, '#262626');
          ctx.fillStyle = g;
          ctx.fillRect(x + 1, y + 1, cw - 2, rh - 2);
        }
      }
    },
    4.2,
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
  ctx.fillStyle = 'rgba(14, 12, 10, 0.72)';
  ctx.fillRect(18, 6, 92, 8);
  ctx.strokeStyle = selected ? '#f5d78c' : 'rgba(220,210,190,0.45)';
  ctx.lineWidth = selected ? 2 : 1;
  ctx.strokeRect(18, 6, 92, 8);

  const hp = Math.max(0, Math.min(1, u.men / Math.max(1, u.maxMen)));
  ctx.fillStyle = u.routing ? '#dc2626' : color;
  ctx.fillRect(20, 8, Math.round(88 * hp), 4);

  const mp = Math.max(0, Math.min(1, u.morale / Math.max(1, u.maxMorale)));
  ctx.fillStyle = 'rgba(12, 10, 8, 0.68)';
  ctx.fillRect(24, 16, 80, 4);
  ctx.fillStyle = u.routing ? '#ef4444' : '#d8b054';
  ctx.fillRect(24, 17, Math.round(80 * mp), 2);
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
  // True 3D Multi-Part Instanced Sub-Meshes (instant fallback while sheets decode + bombard cannon)
  bodyMesh: THREE.InstancedMesh;
  shouldersOrHeadMesh: THREE.InstancedMesh;
  legsOrNeckMesh: THREE.InstancedMesh;
  helmMesh: THREE.InstancedMesh;
  weaponMesh: THREE.InstancedMesh;
  weaponShaftMesh: THREE.InstancedMesh | null;
  shieldMesh: THREE.InstancedMesh | null;
  bardingMesh: THREE.InstancedMesh | null;
  riderBodyMesh: THREE.InstancedMesh | null;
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

interface FallenBody { mesh: THREE.Group; age: number; }
interface WallVisual { id: number; intact: THREE.Group; rubble: THREE.Group; maxHp: number; }
interface RamVisual { root: THREE.Group; legacyGroup: THREE.Group; log: THREE.Object3D; wheels: THREE.Object3D[]; spriteQuad: THREE.Mesh | null; }
interface TowerVisual { root: THREE.Group; bridge: THREE.Group; wheels: THREE.Object3D[]; flag: THREE.Mesh; }
interface LadderVisual { root: THREE.Group; ladderPivot: THREE.Group; }
interface ProjectileVisual { group: THREE.Group; trailMesh: THREE.Mesh; kind: 'arrow' | 'bolt' | 'boulder'; factionColor: string; }
interface StuckArrow { mesh: THREE.Group; age: number; }
interface ShockRing { mesh: THREE.Mesh; age: number; maxAge: number; }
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
  private ramVisuals = new Map<string, RamVisual>();
  private towerVisuals = new Map<string, TowerVisual>();
  private ladderVisuals = new Map<string, LadderVisual>();
  private captureRing: THREE.Mesh | null = null;
  private captureFlag: THREE.Mesh | null = null;
  private projVisuals = new Map<string, ProjectileVisual>();
  private stuckArrows: StuckArrow[] = [];
  private shockRings: ShockRing[] = [];
  private groundDecals: GroundDecal[] = [];
  private decalGeo: THREE.PlaneGeometry;
  private bloodMat: THREE.MeshBasicMaterial;
  private scorchMat: THREE.MeshBasicMaterial;
  private fallenBodyGeo: THREE.BoxGeometry;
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
  private dustCount = 260;
  private dustCursor = 0;
  private dustPoints: THREE.Points;

  private rainLines: THREE.LineSegments | null = null;
  private rainPositions: Float32Array | null = null;
  private rainCount = 420;
  private activeWeather: ActiveBattle['weather'] = 'clear';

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
  private darkSteelMat: THREE.MeshStandardMaterial;
  private ironMat: THREE.MeshStandardMaterial;
  private goldMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private leatherMat: THREE.MeshStandardMaterial;
  private horseCoatMat: THREE.MeshStandardMaterial;
  private shieldTexCache = new Map<FactionId, THREE.CanvasTexture>();
  private shieldMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();
  private clothMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();
  private tunicMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();
  private trimBandMatCache = new Map<FactionId, THREE.MeshStandardMaterial>();

  // Sculpted Anatomical 3D Soldier & Warhorse Geometries (ZERO box/lollipop placeholders!)
  private infTorsoGeo: THREE.BufferGeometry;
  private infShoulderGeo: THREE.BufferGeometry;
  private infLegsGeo: THREE.BufferGeometry;
  private infHelmKettleGeo: THREE.BufferGeometry;
  private infHelmGreatGeo: THREE.BufferGeometry;
  private infShieldGeo: THREE.BufferGeometry;
  private infPikeShaftGeo: THREE.BufferGeometry;
  private infPikeHeadGeo: THREE.BufferGeometry;
  private infSwordGeo: THREE.BufferGeometry;
  private infSwordGripGeo: THREE.BufferGeometry;
  private infBowGeo: THREE.BufferGeometry;

  private cavHorseBodyGeo: THREE.BufferGeometry;
  private cavHorseLegsGeo: THREE.BufferGeometry;
  private cavBardingGeo: THREE.BufferGeometry;
  private cavRiderTorsoGeo: THREE.BufferGeometry;
  private cavRiderHelmGeo: THREE.BufferGeometry;
  private cavLanceShaftGeo: THREE.BufferGeometry;
  private cavLanceHeadGeo: THREE.BufferGeometry;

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
    this.infLegsGeo = infGeos.infLegs;
    this.infTorsoGeo = infGeos.infTorso;
    this.infShoulderGeo = infGeos.infArmor;
    this.infHelmKettleGeo = infGeos.infHelmKettle;
    this.infHelmGreatGeo = infGeos.infHelmGreat;
    this.infShieldGeo = infGeos.infShield;
    this.infPikeShaftGeo = infGeos.infPikeShaft;
    this.infPikeHeadGeo = infGeos.infPikeHead;
    this.infSwordGeo = infGeos.infSword;
    this.infSwordGripGeo = infGeos.infSwordGrip;
    this.infBowGeo = infGeos.infBow;

    const cavGeos = buildCavalryGeos();
    this.cavHorseBodyGeo = cavGeos.horseBody;
    this.cavHorseLegsGeo = cavGeos.horseLegs;
    this.cavBardingGeo = cavGeos.cavBarding;
    this.cavRiderTorsoGeo = cavGeos.cavRiderTorso;
    this.cavRiderHelmGeo = cavGeos.cavRiderHelm;
    this.cavLanceShaftGeo = cavGeos.cavLanceShaft;
    this.cavLanceHeadGeo = cavGeos.cavLanceHead;

    this.footAoGeo = new THREE.CircleGeometry(0.62, 12);
    this.footAoGeo.rotateX(-Math.PI / 2);
    this.footAoMat = new THREE.MeshBasicMaterial({
      color: 0x0a0d08,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    // Bottom-anchored camera-facing impostor quad (feet/hooves/wheels planted at exact y = 0!)
    this.spriteQuadGeo = new THREE.PlaneGeometry(1, 1);
    this.spriteQuadGeo.translate(0, 0.5, 0);
    preloadAllUnitSprites();

    // Shared projectile geometries & materials (zero GPU buffer leaks)
    this.arrowShaftGeo = new THREE.CylinderGeometry(0.08, 0.068, 2.95, 6);
    this.arrowTipGeo = new THREE.ConeGeometry(0.165, 0.56, 5);
    this.arrowFletch1Geo = new THREE.BoxGeometry(0.54, 0.58, 0.06);
    this.arrowFletch2Geo = new THREE.BoxGeometry(0.06, 0.58, 0.54);
    this.arrowTrailGeo = new THREE.ConeGeometry(0.24, 4.8, 6);
    this.stuckShaftGeo = new THREE.CylinderGeometry(0.055, 0.05, 1.9, 5);
    this.stuckFletchGeo = new THREE.BoxGeometry(0.32, 0.36, 0.05);
    this.boulderGeo = new THREE.DodecahedronGeometry(0.95, 1);
    this.boulderTrailGeo = new THREE.ConeGeometry(0.8, 4.8, 7);

    this.arrowShaftMat = new THREE.MeshBasicMaterial({ color: 0xfffaf0 });
    this.arrowShaftFireMat = new THREE.MeshBasicMaterial({ color: 0xffe09c });
    this.arrowTipMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8 });
    this.arrowTipFireMat = new THREE.MeshBasicMaterial({ color: 0xff6200 });
    this.arrowTrailMat = new THREE.MeshBasicMaterial({
      color: 0xfff6c4,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.arrowTrailFireMat = new THREE.MeshBasicMaterial({
      color: 0xff942e,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.boulderMat = new THREE.MeshStandardMaterial({
      color: 0x544a3f, roughness: 0.9, emissive: 0x6b2805, emissiveIntensity: 0.55,
    });
    this.boulderFireMat = new THREE.MeshStandardMaterial({
      color: 0x544a3f, roughness: 0.9, emissive: 0xff5a00, emissiveIntensity: 1.75,
    });
    this.boulderTrailMat = new THREE.MeshBasicMaterial({
      color: 0xffe09c, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.boulderTrailFireMat = new THREE.MeshBasicMaterial({
      color: 0xff8029, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false,
    });

    this.disposables.push(
      this.infLegsGeo, this.infTorsoGeo, this.infShoulderGeo, this.infHelmKettleGeo, this.infHelmGreatGeo,
      this.infShieldGeo, this.infPikeShaftGeo, this.infPikeHeadGeo, this.infSwordGeo, this.infSwordGripGeo, this.infBowGeo,
      this.cavHorseBodyGeo, this.cavHorseLegsGeo, this.cavBardingGeo,
      this.cavRiderTorsoGeo, this.cavRiderHelmGeo, this.cavLanceShaftGeo, this.cavLanceHeadGeo,
      this.footAoGeo, this.footAoMat, this.spriteQuadGeo,
      this.arrowShaftGeo, this.arrowTipGeo, this.arrowFletch1Geo, this.arrowFletch2Geo,
      this.arrowTrailGeo, this.stuckShaftGeo, this.stuckFletchGeo, this.boulderGeo, this.boulderTrailGeo,
      this.arrowShaftMat, this.arrowShaftFireMat, this.arrowTipMat, this.arrowTipFireMat,
      this.arrowTrailMat, this.arrowTrailFireMat, this.boulderMat, this.boulderFireMat,
      this.boulderTrailMat, this.boulderTrailFireMat
    );

    this.isMobile =
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        Math.min(window.innerWidth, window.innerHeight) < 820);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobile,
      powerPreference: this.isMobile ? 'default' : 'high-performance',
    });
    const gl = this.renderer.getContext();
    this.isSoftware = detectSoftwareGl(gl);
    const maxDpr = this.isSoftware ? 1 : this.isMobile ? 1.35 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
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

    const skyTex = makeCanvasTex(2048, 1024, (ctx, sw, sh) => {
      const grad = ctx.createLinearGradient(0, 0, 0, sh);
      if (isArid) {
        grad.addColorStop(0, '#2e5c94');
        grad.addColorStop(0.24, '#799ec2');
        grad.addColorStop(0.46, '#ecd0a0');
        grad.addColorStop(0.58, '#' + fogHex.toString(16).padStart(6, '0'));
        grad.addColorStop(1, '#9c7848');
      } else if (isHighland) {
        grad.addColorStop(0, '#365270');
        grad.addColorStop(0.26, '#7a94a8');
        grad.addColorStop(0.47, '#cfd4d6');
        grad.addColorStop(0.58, '#' + fogHex.toString(16).padStart(6, '0'));
        grad.addColorStop(1, '#4c5448');
      } else if (isCoastal) {
        grad.addColorStop(0, '#235998');
        grad.addColorStop(0.28, '#6ea4d4');
        grad.addColorStop(0.48, '#d4e4f0');
        grad.addColorStop(0.58, '#' + fogHex.toString(16).padStart(6, '0'));
        grad.addColorStop(1, '#3c6278');
      } else if (isSiegeMood) {
        grad.addColorStop(0, '#2f5382');
        grad.addColorStop(0.22, '#6f8fb3');
        grad.addColorStop(0.42, '#e2c598');
        grad.addColorStop(0.50, '#f0cda0');
        grad.addColorStop(0.59, '#' + fogHex.toString(16).padStart(6, '0'));
        grad.addColorStop(1, '#585042');
      } else {
        grad.addColorStop(0, '#2c588e');
        grad.addColorStop(0.26, '#79a4cc');
        grad.addColorStop(0.47, '#e2d7c0');
        grad.addColorStop(0.58, '#' + fogHex.toString(16).padStart(6, '0'));
        grad.addColorStop(1, '#545842');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, sw, sh);

      // Sun disk + atmospheric Mie scattering corona
      const sunX = sw * 0.68;
      const sunY = sh * 0.30;
      const halo = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 440);
      halo.addColorStop(0, 'rgba(255,252,235,1.0)');
      halo.addColorStop(0.10, 'rgba(255,238,192,0.72)');
      halo.addColorStop(0.32, 'rgba(248,214,158,0.28)');
      halo.addColorStop(0.68, 'rgba(235,202,154,0.08)');
      halo.addColorStop(1, 'rgba(235,214,180,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(sunX, sunY, 440, 0, Math.PI * 2); ctx.fill();

      // Multi-layered volumetric sunlit cumulus cloud banks across the horizon
      for (let i = 0; i < 64; i++) {
        const cx = ((i * 211) % sw);
        const cy = sh * (0.16 + ((i * 47) % 100) / 360);
        const rw = 90 + (i % 6) * 56;
        const rh = 20 + (i % 4) * 16;
        // Cool slate cloud underside
        const under = ctx.createRadialGradient(cx, cy + rh * 0.45, 6, cx, cy + rh * 0.4, rw * 0.92);
        under.addColorStop(0, 'rgba(124,136,154,0.42)');
        under.addColorStop(0.6, 'rgba(154,164,178,0.18)');
        under.addColorStop(1, 'rgba(154,164,178,0)');
        ctx.fillStyle = under;
        ctx.beginPath(); ctx.ellipse(cx, cy + rh * 0.45, rw * 0.95, rh * 0.72, 0, 0, Math.PI * 2); ctx.fill();
        // Warm golden sunlit cloud crest
        const top = ctx.createRadialGradient(cx + 12, cy - rh * 0.15, 8, cx, cy, rw);
        top.addColorStop(0, isSiegeMood || isArid ? 'rgba(255,244,220,0.72)' : 'rgba(252,253,255,0.68)');
        top.addColorStop(0.55, 'rgba(240,236,228,0.28)');
        top.addColorStop(1, 'rgba(240,236,228,0)');
        ctx.fillStyle = top;
        ctx.beginPath(); ctx.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2); ctx.fill();
      }
    });
    const skyGeo = new THREE.SphereGeometry(460, 32, 20);
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));
    this.disposables.push(skyGeo, skyTex, skyMat);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.5, 760);

    // Grounded Metallic Reflections so Steel Plate & Chainmail glint realistically
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTarget = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.78;

    // Cinematic 3-Point Golden-Hour Lighting (Sun Key + Cool Sky Rim + Warm Bounce Fill)
    const hemi = new THREE.HemisphereLight(
      isArid ? 0xf6e2be : isCoastal ? 0xaad4f6 : 0xa6c8ea,
      isArid ? 0x705232 : 0x4c4632,
      1.12
    );
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(isArid ? 0xffe2a8 : isHighland ? 0xeef4fa : 0xffdc9e, 3.45);
    sun.position.set(118, 60, 54);
    if (!this.isSoftware) {
      sun.castShadow = true;
      const shSize = this.isMobile ? 1024 : 2048;
      sun.shadow.mapSize.set(shSize, shSize);
      sun.shadow.camera.left = -124;
      sun.shadow.camera.right = 124;
      sun.shadow.camera.top = 124;
      sun.shadow.camera.bottom = -124;
      sun.shadow.camera.near = 20;
      sun.shadow.camera.far = 360;
      sun.shadow.bias = -0.0002;
      sun.shadow.normalBias = 0.025;
    }
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x88bcee, 0.96);
    rim.position.set(-88, 38, -74);
    this.scene.add(rim);

    const bounce = new THREE.DirectionalLight(0xf0caa0, 0.42);
    bounce.position.set(-28, 12, 96);
    this.scene.add(bounce);

    // Subtle Cinematic Golden Bloom on desktop only (saves 6+ full-screen passes/frame on mobile GPUs!)
    if (!this.isSoftware && !this.isMobile) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.26, 0.48, 0.84);
      this.composer.addPass(bloom);
      this.composer.addPass(new OutputPass());
    }

    // Shared High-Detail PBR Materials with True Tangent-Space Normal Maps + Woven Chainmail!
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const stone = createStoneTextures();
    const wood = createWoodTextures();
    const mail = createChainmailTextures();
    stone.albedo.anisotropy = maxAniso;
    stone.normal.anisotropy = maxAniso;
    wood.albedo.anisotropy = maxAniso;
    wood.normal.anisotropy = maxAniso;
    mail.albedo.anisotropy = maxAniso;
    mail.normal.anisotropy = maxAniso;

    this.stoneMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.35, 1.35), roughness: 0.90, metalness: 0.03 });
    this.darkStoneMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.45, 1.45), color: 0x62645e, roughness: 0.95, metalness: 0.03 });
    this.rubbleStoneMat = new THREE.MeshStandardMaterial({ map: stone.albedo, normalMap: stone.normal, normalScale: new THREE.Vector2(1.4, 1.4), color: 0x76746b, roughness: 0.97, metalness: 0.02 });
    this.burntWoodMat = new THREE.MeshStandardMaterial({ color: 0x26201a, roughness: 0.96, metalness: 0.02 });
    this.woodMat = new THREE.MeshStandardMaterial({ map: wood.albedo, normalMap: wood.normal, normalScale: new THREE.Vector2(1.05, 1.05), roughness: 0.88, metalness: 0.02 });
    this.darkWoodMat = new THREE.MeshStandardMaterial({ map: wood.albedo, normalMap: wood.normal, normalScale: new THREE.Vector2(1.05, 1.05), color: 0x452f1d, roughness: 0.92, metalness: 0.02 });
    this.rawhideMat = new THREE.MeshStandardMaterial({ color: 0x7d6542, roughness: 0.94, metalness: 0.0 });
    this.steelMat = new THREE.MeshStandardMaterial({ map: mail.albedo, normalMap: mail.normal, normalScale: new THREE.Vector2(1.25, 1.25), color: 0xc2cad2, metalness: 0.86, roughness: 0.34 });
    this.brightSteelMat = new THREE.MeshStandardMaterial({ color: 0xd8dfe6, metalness: 0.92, roughness: 0.22 });
    this.darkSteelMat = new THREE.MeshStandardMaterial({ map: mail.albedo, normalMap: mail.normal, normalScale: new THREE.Vector2(1.2, 1.2), color: 0x6e7680, metalness: 0.82, roughness: 0.42 });
    this.ironMat = new THREE.MeshStandardMaterial({ color: 0x2b3036, metalness: 0.86, roughness: 0.40 });
    this.goldMat = new THREE.MeshStandardMaterial({ color: 0xcfa442, metalness: 0.86, roughness: 0.28 });
    this.skinMat = new THREE.MeshStandardMaterial({ color: 0xc9a07b, roughness: 0.82 });
    this.leatherMat = new THREE.MeshStandardMaterial({ color: 0x362417, roughness: 0.90 });
    this.horseCoatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.02 });

    this.disposables.push(
      stone.albedo, stone.normal, wood.albedo, wood.normal, mail.albedo, mail.normal,
      this.stoneMat, this.darkStoneMat, this.rubbleStoneMat, this.burntWoodMat,
      this.woodMat, this.darkWoodMat, this.rawhideMat,
      this.steelMat, this.brightSteelMat, this.darkSteelMat, this.ironMat,
      this.goldMat, this.skinMat, this.leatherMat, this.horseCoatMat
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
    this.particlePositions = new Float32Array(this.maxParticles * 3);
    this.particleColors = new Float32Array(this.maxParticles * 3);
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    const pMat = new THREE.PointsMaterial({
      map: puffTex,
      size: 7.4,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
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
      for (let i = 0; i < 9; i++) {
        const ang = (i / 9) * Math.PI * 2 + (Math.sin(i * 17.3) * 0.4);
        const dist = i === 0 ? 0 : 12 + (i % 3) * 14;
        const r = i === 0 ? 28 : 10 + (i % 4) * 5;
        const cx = w * 0.5 + Math.cos(ang) * dist;
        const cy = h * 0.5 + Math.sin(ang) * dist;
        const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
        g.addColorStop(0, 'rgba(92,16,14,0.82)');
        g.addColorStop(0.65, 'rgba(72,12,10,0.48)');
        g.addColorStop(1, 'rgba(60,8,8,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      }
    });
    const scorchTex = makeCanvasTex(128, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, 6, w * 0.5, h * 0.5, w * 0.48);
      g.addColorStop(0, 'rgba(18,14,12,0.88)');
      g.addColorStop(0.42, 'rgba(38,26,18,0.68)');
      g.addColorStop(0.75, 'rgba(66,44,28,0.28)');
      g.addColorStop(1, 'rgba(30,20,14,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, w * 0.48, 0, Math.PI * 2); ctx.fill();
    });
    this.bloodMat = new THREE.MeshBasicMaterial({ map: bloodTex, transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.scorchMat = new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.fallenBodyGeo = new THREE.BoxGeometry(0.46, 0.22, 1.28);
    this.fallenHelmGeo = new THREE.SphereGeometry(0.18, 6, 5);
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
      color: isArid ? 0xd9b988 : 0xcab999,
      size: 4.4,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dGeo, dMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);
    this.disposables.push(dGeo, dMat);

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
        roughness: 0.82,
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
        roughness: 0.86,
        metalness: 0.06,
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
      m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.52, metalness: 0.24 });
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
        c.lerp(new THREE.Color(isArid ? 0xddb982 : mapId === 'steppe_plains' ? 0xc8b272 : 0xb59b6a), (mottle - 0.25) * 0.45);
      } else if (mottle < -0.3) {
        c.lerp(new THREE.Color(isArid ? 0x9c7b50 : mapId === 'forest_ambush' ? 0x3b4d2b : 0x525c3a), (-mottle - 0.3) * 0.36);
      }
      if (wy > 1.6 && wy < 9) {
        c.lerp(new THREE.Color(isArid ? 0xf7dca8 : mapId === 'highland_pass' ? 0xb4a47e : 0xe8d9a6), Math.min(0.48, (wy - 1.6) * 0.095));
      }
      if (slope > 0.14 || wy > 8) {
        const rockAmt = Math.min(0.78, Math.max(slope * 2.15, (wy - 8) * 0.048));
        c.lerp(new THREE.Color(isArid ? 0x9e7a52 : mapId === 'highland_pass' ? 0x626664 : 0x706e62), rockAmt);
      }

      if (battle.river) {
        const rd = Math.abs(wz - riverZ);
        if (rd < riverHalfW + 6.5) {
          const bankT = 1 - rd / (riverHalfW + 6.5);
          c.lerp(new THREE.Color(0x9a8966), bankT * 0.68);
        }
      }
      if (battle.oasis) {
        const od = Math.hypot(wx - oasisX, wz - oasisZ);
        if (od < oasisR + 12) {
          const ot = 1 - od / (oasisR + 12);
          c.lerp(new THREE.Color(od < oasisR + 3.2 ? 0xd9bf86 : 0x637d44), ot * 0.72);
        }
      }
      if (battle.coastSide) {
        const shoreX = battle.coastSide === 'west' ? -44 : 44;
        const distShore = battle.coastSide === 'west' ? wx - shoreX : shoreX - wx;
        if (distShore < 12) {
          const st = Math.max(0, 1 - Math.max(0, distShore) / 12);
          c.lerp(new THREE.Color(0xd8c390), st * 0.85);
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
            c.lerp(new THREE.Color(isArid ? 0xbc8e52 : 0xa68352), (1 - roadDist / 9.5) * 0.72);
          }
        }
        // Scorched mud & ash craters around the front assault line / moat apron
        if (wz > wallZ + 1 && wz < wallZ + 32 && Math.abs(wx) < 46) {
          const ashWave = Math.sin(wx * 0.22) * Math.cos(wz * 0.18);
          if (ashWave > 0.28) {
            c.lerp(new THREE.Color(0x4a3f33), (ashWave - 0.28) * 0.62);
          }
        }
        // Cobblestone-tinted courtyard plaza spanning the entire enclosed 4-sided square!
        if (wz < wallZ - 1 && wz > northZ + 1 && wx > leftX + 1 && wx < rightX - 1) {
          c.lerp(new THREE.Color(battle.isCastleSiege ? 0xc8bfa8 : 0xdacbb2), 0.44);
          // Darker stone cross-roads leading South↔North Gate & East↔West inside square
          const onNSRoad = Math.abs(wx) < 5.5;
          const onEWRoad = Math.abs(wz - ((wallZ + northZ) * 0.52)) < 4.8;
          if (onNSRoad || onEWRoad) {
            c.lerp(new THREE.Color(0x9a8f7a), 0.55);
          }
        }
      } else {
        // Worn golden-brown central battle track & churned clash zone
        const trackDist = Math.abs(wx - Math.sin(wz * 0.04) * 8.5);
        if (trackDist < 11.5 && Math.abs(wz) < 68) {
          c.lerp(new THREE.Color(isArid ? 0xc29458 : 0xa98552), (1 - trackDist / 11.5) * 0.44);
        }
        const clashDist = Math.hypot(wx * 0.65, wz);
        if (clashDist < 28) {
          c.lerp(new THREE.Color(isArid ? 0xb4844a : 0x8f724a), (1 - clashDist / 28) * 0.28);
        }
      }
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const { albedo, normal } = createTerrainTextures(battle.biome, battle.isSiege, this.isMobile);
    albedo.anisotropy = maxAniso;
    normal.anisotropy = maxAniso;
    const mat = new THREE.MeshStandardMaterial({
      map: albedo, normalMap: normal, normalScale: new THREE.Vector2(1.18, 1.18), vertexColors: true, roughness: 0.90, metalness: 0.0,
    });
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

    // Layered Alpha-Cutout Botanical Tree Canopies (ZERO lollipop cones or spheres!)
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.36, 3.2, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b331d, roughness: 0.94 });
    const oakLeafTex = createLeafClusterTex(false, isArid);
    const pineLeafTex = createLeafClusterTex(true, isArid);
    const oakCardMat = new THREE.MeshStandardMaterial({
      map: oakLeafTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.86,
    });
    const pineCardMat = new THREE.MeshStandardMaterial({
      map: pineLeafTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.88,
    });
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

    // Dense AoE4 Meadow Grass Tufts & Wildflowers across the battlefield (Screenshot 2 vibe!)
    if (!isArid) {
      const grassCount = 1100;
      const tuftGeo = new THREE.ConeGeometry(0.16, 0.72, 3);
      const tuftMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
      const grass = new THREE.InstancedMesh(tuftGeo, tuftMat, grassCount);
      const wallZ = battleToWorldZ(WALL_Y);
      let gi = 0;
      for (let i = 0; i < grassCount; i++) {
        const s1 = Math.sin(i * 127.1) * 43758.5;
        const s2 = Math.sin(i * 311.7) * 43758.5;
        const gx = ((s1 - Math.floor(s1)) - 0.5) * 108;
        const gz = ((s2 - Math.floor(s2)) - 0.5) * 112;
        if (battle.isSiege && gz < wallZ + 3 && Math.abs(gx) < 42) continue;
        const gy = this.heightAt(gx, gz);
        const sc = 0.65 + (i % 6) * 0.14;
        m4.makeRotationY(i * 1.9).scale(_v3.set(sc, sc, sc)).setPosition(gx, gy + 0.24 * sc, gz);
        grass.setMatrixAt(gi, m4);
        col.setHex(
          i % 19 === 0 ? 0xa3986c  // dry pale bentgrass
          : i % 5 === 0 ? 0x7a7a48 // olive-straw blade
          : i % 3 === 0 ? 0x5c683c // muted sage grass
          : 0x45522f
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

      // Sunlit wildflower patches (scarlet poppies, golden buttercups & white daisies)
      const flowerCount = 420;
      const flowerGeo = new THREE.DodecahedronGeometry(0.18, 0);
      const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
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
        const sc = 0.75 + (i % 4) * 0.18;
        m4.makeRotationY(i * 2.1).scale(_v3.set(sc, sc * 0.65, sc)).setPosition(fx, fy + 0.34, fz);
        flowers.setMatrixAt(fi, m4);
        col.setHex(i % 4 === 0 ? 0xc83e2b : i % 3 === 0 ? 0xe5b93a : 0xefe9d5);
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

    // Scattered fieldstone pebbles & mossy boulders (Screenshots 1 & 2!)
    const rockFeatures = battle.features.filter((f) => f.kind === 'rock');
    const rockCount = rockFeatures.length * 4 + 90;
    const rockGeo = new THREE.DodecahedronGeometry(1.05, 1);
    const rocks = new THREE.InstancedMesh(rockGeo, this.rubbleStoneMat, rockCount);
    rocks.castShadow = !this.isSoftware;
    rocks.receiveShadow = true;
    let ri = 0;
    for (const rf of rockFeatures) {
      const rx = battleToWorldX(rf.x);
      const rz = battleToWorldZ(rf.y);
      for (let k = 0; k < 4; k++) {
        const px = rx + Math.cos(k * 1.6) * 2.1;
        const pz = rz + Math.sin(k * 1.6) * 1.6;
        const py = this.heightAt(px, pz);
        const sc = 0.72 + (k % 3) * 0.35;
        m4.makeRotationY(k * 0.9).scale(_v3.set(sc * 1.35, sc * 0.68, sc)).setPosition(px, py + 0.25 * sc, pz);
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
      rocks.setMatrixAt(ri++, m4);
    }
    rocks.instanceMatrix.needsUpdate = true;
    rocks.computeBoundingSphere();
    this.scene.add(rocks);
    this.disposables.push(rockGeo);

    // Low leafy hedgerow bushes & wild scrub grounding tree skirts, rocks & flanks
    const bushCount = 190;
    const bushGeo = new THREE.DodecahedronGeometry(0.95, 1);
    bushGeo.scale(1.25, 0.68, 1.15);
    const bushMat = new THREE.MeshStandardMaterial({
      color: isArid ? 0x7b8548 : 0xffffff,
      roughness: 0.92,
    });
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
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
      const sc = 0.68 + (i % 5) * 0.24;
      m4.makeRotationY(i * 1.4).scale(_v3.set(sc, sc * 0.92, sc)).setPosition(bx, by + 0.34 * sc, bz);
      bushes.setMatrixAt(bi, m4);
      col.setHex(
        isArid
          ? (i % 2 === 0 ? 0x777848 : 0x5a5e3a)
          : (i % 4 === 0 ? 0x4e6036 : i % 3 === 0 ? 0x354726 : 0x42522d)
      );
      bushes.setColorAt(bi, col);
      bi++;
    }
    bushes.count = bi;
    bushes.instanceMatrix.needsUpdate = true;
    if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
    bushes.computeBoundingSphere();
    this.scene.add(bushes);
    this.disposables.push(bushGeo, bushMat);
  }

  private buildBattlefieldLandmarks(battle: ActiveBattle) {
    const plasterTex = createPlasterTex();
    const plasterMat = new THREE.MeshStandardMaterial({ map: plasterTex, color: 0xefe2c6, roughness: 0.88 });
    const roofColor = battle.biome === 'arid' ? 0x9b5a34 : battle.culture === 'islamic' ? 0xb8844c : 0x7c3e26;
    const roofMat = new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.8 });
    this.disposables.push(plasterTex, plasterMat, roofMat);

    const buildCottage = (cx: number, cz: number, rotY: number, scale = 1) => {
      const cy = this.heightAt(cx, cz);
      const grp = new THREE.Group();
      grp.position.set(cx, cy, cz); grp.rotation.y = rotY; grp.scale.setScalar(scale);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(6.0, 2.2, 4.8), this.darkStoneMat);
      plinth.position.y = -0.8;
      const body = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.2, 4.4), plasterMat);
      body.position.y = 1.6; body.castShadow = !this.isSoftware; body.receiveShadow = true;
      const roofGeo = new THREE.ConeGeometry(4.35, 3.1, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.scale.set(1.22, 1, 0.95); roof.position.y = 4.65; roof.castShadow = !this.isSoftware;
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.85, 0.16), this.woodMat);
      door.position.set(0, 0.92, 2.24);
      grp.add(plinth, body, door, roof);
      this.scene.add(grp);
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
      buildPalisadeRun(-56, 30, -34, 42, 10);
      buildPalisadeRun(34, -36, 56, -24, 10);
    } else {
      buildCottage(-68, 24, 0.35, 1.18);
      buildCottage(68, 28, -0.4, 1.12);
      buildBurntRuin(-26, -6, 0.32);
      buildBurntRuin(28, -4, -0.25);
      buildBurntRuin(-14, 24, 0.18);
      buildPalisadeRun(-66, 44, -40, 48, 12);
      buildPalisadeRun(40, 48, 66, 44, 12);
      // Palisade wing defenses just like Screenshot 3!
      buildPalisadeRun(-72, -16, -64, -38, 10);
      buildPalisadeRun(72, -16, 64, -38, 10);
    }

    // Sculpted rocky misty mountain massifs ringing the horizon (vertex-displaced alpine strata + snowcaps!)
    const mGeo = new THREE.ConeGeometry(1, 1, 14, 5);
    const mPos = mGeo.attributes.position;
    const mCols = new Float32Array(mPos.count * 3);
    const mc = new THREE.Color();
    for (let i = 0; i < mPos.count; i++) {
      let x = mPos.getX(i);
      const y = mPos.getY(i);
      let z = mPos.getZ(i);
      const normY = y + 0.5;
      const ridge = 1 + 0.24 * Math.sin(x * 7.5 + z * 5.2) + 0.14 * Math.cos(y * 9.0 + x * 4.0);
      x *= ridge;
      z *= ridge;
      mPos.setXYZ(i, x, y, z);
      if (battle.biome === 'arid') {
        mc.setHex(normY > 0.72 ? 0xcfb284 : normY > 0.35 ? 0xaa8960 : 0x8d704a);
      } else {
        mc.setHex(normY > 0.74 ? 0xdde5ec : normY > 0.42 ? 0x6f7a7c : 0x4b5848);
      }
      mCols[i * 3] = mc.r; mCols[i * 3 + 1] = mc.g; mCols[i * 3 + 2] = mc.b;
    }
    mGeo.setAttribute('color', new THREE.BufferAttribute(mCols, 3));
    mGeo.computeVertexNormals();
    const mMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.02 });
    const mFarMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xbac7d0, roughness: 0.99 });
    for (let i = 0; i < 38; i++) {
      const ang = (i / 38) * Math.PI * 2 + 0.08;
      const far = i % 2 === 1;
      const dist = (far ? 256 : 208) + (i % 3) * 18;
      const h = (far ? 62 : 38) + ((i * 23) % 42);
      const r = (far ? 64 : 46) + ((i * 17) % 28);
      const peak = new THREE.Mesh(mGeo, far ? mFarMat : mMat);
      peak.scale.set(r, h, r * 0.85);
      peak.position.set(Math.cos(ang) * dist, h * 0.42 - 5, Math.sin(ang) * dist);
      peak.rotation.y = i * 0.85;
      this.scene.add(peak);
    }
    this.disposables.push(mGeo, mMat, mFarMat);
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
    for (const [cx, cz, royal] of campSpots) {
      const cy = this.heightAt(cx, cz);
      const grp = new THREE.Group();
      grp.position.set(cx, cy, cz);
      const r = royal ? 3.8 : 2.5;
      const h = royal ? 4.1 : 2.6;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.96, r, 1.55, royal ? 8 : 6), royal ? tentMat : canvasMat);
      base.position.y = 0.77; base.castShadow = !this.isSoftware; base.receiveShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(r * 1.05, h, royal ? 8 : 6), royal ? tentMat : canvasMat);
      roof.position.y = 1.55 + h * 0.5; roof.castShadow = !this.isSoftware;
      grp.add(base, roof);
      if (royal) {
        const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.8, 5), this.goldMat);
        finial.position.y = 1.55 + h + 1.2;
        grp.add(finial);
        this.registerAnimatedFlag(grp, 2.6, 1.3, 0, 1.55 + h + 2.0, 0, this.getClothMat(state, att.id), cx * 0.2, 0.22);
      }
      this.scene.add(grp);
    }
    if (battle.isSiege) {
      const mantGeo = new THREE.BoxGeometry(4.4, 2.4, 0.45);
      const stakeGeo = new THREE.CylinderGeometry(0.06, 0.12, 2.8, 5);
      for (const mx of [-26, -18, -10, 10, 18, 26, -34, 34]) {
        const mz = 22 + (Math.abs(mx) > 20 ? 6 : 0);
        const my = this.heightAt(mx, mz);
        const shield = new THREE.Mesh(mantGeo, this.woodMat);
        shield.position.set(mx, my + 1.15, mz);
        shield.rotation.x = 0.16;
        shield.castShadow = !this.isSoftware;
        this.scene.add(shield);
        // Angled sharpened wooden siege stakes flanking each mantlet
        for (const ox of [-1.5, 0, 1.5]) {
          const stk = new THREE.Mesh(stakeGeo, this.darkWoodMat);
          stk.position.set(mx + ox, my + 0.9, mz - 1.55);
          stk.rotation.x = -0.62;
          stk.castShadow = !this.isSoftware;
          this.scene.add(stk);
        }
      }
      this.disposables.push(mantGeo, stakeGeo);
    }
    for (const fx of [-20, 0, 20]) {
      const fz = 69;
      const fy = this.heightAt(fx, fz);
      const logs = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.95, 0.38, 7), this.darkWoodMat);
      logs.position.set(fx, fy + 0.18, fz);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.45, 6), new THREE.MeshBasicMaterial({ color: 0xff9b28 }));
      flame.position.set(fx, fy + 0.86, fz);
      this.fireCones.push(flame);
      this.scene.add(logs, flame);
      if (!this.isSoftware) {
        const cl = new THREE.PointLight(0xff8e2a, 2.2, 22);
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
    const waterMat = new THREE.MeshStandardMaterial({
      map: this.waterTex,
      normalMap: this.waterNormTex,
      normalScale: new THREE.Vector2(0.95, 0.95),
      color: battle.oasis ? 0x3ec2c8 : 0x45a4c8,
      roughness: 0.11,
      metalness: 0.58,
      transparent: true,
      opacity: 0.92,
    });
    const foamMat = new THREE.MeshBasicMaterial({ color: 0xeaf6fb, transparent: true, opacity: 0.5 });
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

      // Monumental 3-Arch Medieval Stone Bridge at bridgeX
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
      for (const sx of [-bw * 0.5 + 0.45, bw * 0.5 - 0.45]) {
        const para = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.65, bd), this.darkStoneMat);
        para.position.set(sx, 2.35, 0);
        para.castShadow = !this.isSoftware;
        bridgeGrp.add(para);
        for (const endZ of [-bd * 0.5, bd * 0.5]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.8, 1.4), this.stoneMat);
          post.position.set(sx, 2.3, endZ);
          bridgeGrp.add(post);
        }
      }
      // Stone bridge piers & arched cutwaters
      for (const pz of [-rw * 0.34, 0, rw * 0.34]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(bw + 1.4, 2.6, 2.1), this.darkStoneMat);
        pier.position.set(0, -0.15, pz);
        bridgeGrp.add(pier);
      }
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
      // Date palm accents circling the oasis rim
      const palmTrunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 4.8, 6);
      const palmLeafGeo = new THREE.ConeGeometry(2.1, 1.2, 6);
      const palmMat = new THREE.MeshStandardMaterial({ color: 0x3b6a2c, roughness: 0.85 });
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.3;
        const px = ox + Math.cos(ang) * (or + 2.8);
        const pz = oz + Math.sin(ang) * (or + 2.8);
        const py = this.heightAt(px, pz);
        const trunk = new THREE.Mesh(palmTrunkGeo, this.woodMat);
        trunk.position.set(px, py + 2.2, pz);
        trunk.rotation.z = Math.cos(ang) * 0.14;
        const crown = new THREE.Mesh(palmLeafGeo, palmMat);
        crown.position.set(px - Math.cos(ang) * 0.3, py + 4.7, pz);
        crown.rotation.x = Math.PI;
        this.scene.add(trunk, crown);
      }
      this.disposables.push(palmTrunkGeo, palmLeafGeo, palmMat);
    }

    // 3. Coastal Cliff Shoreline & Open Sea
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
      normalScale: new THREE.Vector2(0.95, 0.95),
      color: battle.biome === 'arid' ? 0xa38961 : 0x78cce8,
      roughness: battle.biome === 'arid' ? 0.92 : 0.11,
      metalness: battle.biome === 'arid' ? 0.0 : 0.56,
    });
    this.disposables.push(roofTex.albedo, roofTex.normal, roofMat, domeGoldMat, plasterTex, plasterNorm, plasterMat, this.moatTex, this.moatNormTex, moatMat);

    const wallZ = battleToWorldZ(WALL_Y);
    const northWallZ = Math.min(-104, battleToWorldZ(NORTH_WALL_Y) - 18);
    const squareDepth = wallZ - northWallZ;
    const centerZ = (wallZ + northWallZ) * 0.5;
    const baseH = battle.isCastleSiege ? 12.0 : 10.6;
    const skirtD = 5.4;
    const fullLeftX = battleToWorldX(battle.wallSections[0].x1);
    const fullRightX = battleToWorldX(battle.wallSections[battle.wallSections.length - 1].x2);
    const wallSpanW = fullRightX - fullLeftX;
    const cornerX = wallSpanW * 0.5 + 3.0;

    // Reusable helper: authentic arched stone voussoir doorway + twin dark-oak plank double doors + iron hinges & portcullis
    const addArchedDoubleDoor = (parent: THREE.Group, doorW: number, doorH: number, faceZ: number, dirSign: number) => {
      const archR = doorW * 0.5;
      const straightH = Math.max(2.2, doorH - archR);
      // Extruded stone archway portal frame around opening
      const outerR = archR + 1.15;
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
      const frameMesh = new THREE.Mesh(frameGeo, this.darkStoneMat);
      frameMesh.position.set(0, 0, faceZ + (dirSign > 0 ? -0.45 : -0.9));
      frameMesh.castShadow = !this.isSoftware;
      parent.add(frameMesh);
      this.disposables.push(frameGeo);

      // Dark arched tunnel backing inside the doorway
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

      // Twin heavy oak double door leaves with vertical center seam, iron hinge straps & brass ring knockers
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

        // Forged iron strap hinges across each wooden door leaf
        for (const hy of [1.4, 3.2, Math.min(straightH + 0.2, doorH - 2.0)]) {
          const strap = new THREE.Mesh(new THREE.BoxGeometry(leafW * 0.88, 0.26, 0.16), this.ironMat);
          strap.position.set(s * (leafW * 0.5 + 0.06), hy, faceZ + dirSign * 0.58);
          parent.add(strap);
        }
        // Brass door knocker ring
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.065, 6, 12), this.goldMat);
        ring.position.set(s * 0.88, 2.55, faceZ + dirSign * 0.68);
        parent.add(ring);
      }

      // Raised forged-iron lattice portcullis grille hanging inside the stone arch
      const barCount = Math.max(5, Math.floor(doorW / 1.15));
      for (let bi = 0; bi <= barCount; bi++) {
        const bx = -archR + 0.35 + (bi / barCount) * (doorW - 0.7);
        const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.15, doorH * 0.52, 0.16), this.ironMat);
        vBar.position.set(bx, doorH * 0.64, faceZ + dirSign * 0.72);
        parent.add(vBar);
      }
      for (let hi = 0; hi < 3; hi++) {
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(doorW - 0.5, 0.14, 0.18), this.ironMat);
        hBar.position.set(0, doorH * (0.44 + hi * 0.16), faceZ + dirSign * 0.74);
        parent.add(hBar);
      }
    };

    // Reusable helper: authentic Medieval II Square Stone Corner Bastion Keep Tower
    const addSquareBastion = (bx: number, bz: number, phase: number) => {
      const bY = this.heightAt(bx, bz);
      const bGrp = new THREE.Group();
      bGrp.position.set(bx, bY, bz);
      const size = battle.isCastleSiege ? 11.4 : 10.2;
      const towerH = baseH + (battle.isCastleSiege ? 9.5 : 7.8);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(size + 1.4, 3.8 + skirtD, size + 1.4), this.darkStoneMat);
      plinth.position.y = (3.8 - skirtD) * 0.5;
      plinth.castShadow = !this.isSoftware;
      plinth.receiveShadow = true;
      const bBody = new THREE.Mesh(new THREE.BoxGeometry(size, towerH + skirtD, size), this.stoneMat);
      bBody.position.y = (towerH - skirtD) * 0.5;
      bBody.castShadow = !this.isSoftware;
      bBody.receiveShadow = true;
      const bBand = new THREE.Mesh(new THREE.BoxGeometry(size + 0.35, 1.4, size + 0.35), trimBandMat);
      bBand.position.y = 2.6;
      const bCollar = new THREE.Mesh(new THREE.BoxGeometry(size + 1.5, 1.35, size + 1.5), this.darkStoneMat);
      bCollar.position.y = towerH;
      bGrp.add(plinth, bBody, bBand, bCollar);
      // Crenellated merlons, stone corbel machicolations & recessed arrow slits on all 4 sides of the square bastion
      const ms = size * 0.5 + 0.42;
      for (let i = -2; i <= 2; i++) {
        const off = i * (size * 0.21);
        for (const s of [-1, 1]) {
          const mZ = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.7, 0.72), this.stoneMat);
          mZ.position.set(off, towerH + 1.35, s * ms);
          const mX = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.7, 1.35), this.stoneMat);
          mX.position.set(s * ms, towerH + 1.35, off);
          const cZ = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.05, 0.72), this.darkStoneMat);
          cZ.position.set(off, towerH - 0.88, s * (size * 0.5 + 0.24));
          const cX = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.05, 0.55), this.darkStoneMat);
          cX.position.set(s * (size * 0.5 + 0.24), towerH - 0.88, off);
          bGrp.add(mZ, mX, cZ, cX);
        }
      }
      // Deep recessed dark arrow slits mid-height and upper-tier
      for (const slitY of [towerH * 0.46, towerH * 0.74]) {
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
      // Corner flickering bastion brazier beacon
      if (bx < 0 || bz > centerZ) {
        const bBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.35, 0.48, 8), this.ironMat);
        bBowl.position.set(0, towerH + 2.35, (bz > centerZ ? 1 : -1) * (size * 0.44));
        const bFlame = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.15, 7), new THREE.MeshBasicMaterial({ color: 0xffa030 }));
        bFlame.position.set(0, towerH + 3.0, bBowl.position.z);
        this.fireCones.push(bFlame);
        bGrp.add(bBowl, bFlame);
      }
      const bRoof = new THREE.Mesh(new THREE.ConeGeometry(size * 0.72, 5.8, 4), roofMat);
      bRoof.rotation.y = Math.PI / 4;
      bRoof.position.y = towerH + 4.4;
      bRoof.castShadow = !this.isSoftware;
      const bPole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5.6, 6), this.woodMat);
      bPole.position.set(0, towerH + 8.0, 0);
      bGrp.add(bRoof, bPole);
      this.registerAnimatedFlag(bGrp, 4.2, 2.2, 0, towerH + 9.6, 0, defBannerMat, phase);
      this.scene.add(bGrp);
    };

    // 0. Animated Shimmering Stone-Lined Castle Moat + Causeway Bridge along South front wall
    const moatZ = wallZ + 7.6;
    const moatMesh = new THREE.Mesh(new THREE.PlaneGeometry(wallSpanW + 24, 8.8), moatMat);
    moatMesh.rotation.x = -Math.PI / 2;
    moatMesh.position.set(0, 0.24, moatZ);
    moatMesh.receiveShadow = true;
    this.scene.add(moatMesh);
    for (const szOff of [-4.55, 4.55]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW + 25, 1.9, 1.05), this.darkStoneMat);
      curb.position.set(0, -0.45, moatZ + szOff);
      curb.receiveShadow = true;
      this.scene.add(curb);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(11.5, 2.2, 12.2), this.stoneMat);
    bridge.position.set(0, -0.25, moatZ); bridge.receiveShadow = true;
    this.scene.add(bridge);
    for (const sx of [-5.5, 5.5]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.45, 12.2), this.darkStoneMat);
      parapet.position.set(sx, 1.35, moatZ); parapet.castShadow = !this.isSoftware;
      this.scene.add(parapet);
    }

    // 1. South Front Siege Curtain Walls + Arched Main Gatehouse Double Doors + Jagged Breach Rubble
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
        // Flanking Square Medieval II Gatehouse Towers
        for (const s of [-1, 1]) {
          const tx = s * (len * 0.5 - 2.3);
          const tower = new THREE.Mesh(new THREE.BoxGeometry(6.8, baseH + 7.8 + skirtD, 7.6), this.stoneMat);
          tower.position.set(tx, (baseH + 7.8 - skirtD) * 0.5, 0.2);
          tower.castShadow = !this.isSoftware; tower.receiveShadow = true;
          intact.add(tower);
          const band = new THREE.Mesh(new THREE.BoxGeometry(7.1, 1.4, 7.9), trimBandMat);
          band.position.set(tx, 2.2, 0.2);
          intact.add(band);
          const collar = new THREE.Mesh(new THREE.BoxGeometry(7.8, 1.4, 8.6), this.darkStoneMat);
          collar.position.set(tx, baseH + 7.5, 0.2);
          const cap = new THREE.Mesh(new THREE.ConeGeometry(5.2, 5.0, 4), roofMat);
          cap.rotation.y = Math.PI / 4;
          cap.position.set(tx, baseH + 10.7, 0.2); cap.castShadow = !this.isSoftware;
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5.6, 6), this.woodMat);
          pole.position.set(tx, baseH + 14.0, 0.2);
          intact.add(collar, cap, pole);
          this.registerAnimatedFlag(intact, 3.8, 2.0, tx, baseH + 15.6, 0.2, defBannerMat, ws.id * 1.4 + s);
        }
        const gallery = new THREE.Mesh(new THREE.BoxGeometry(len - 3.6, 2.3, 6.2), this.woodMat);
        gallery.position.set(0, baseH + 1.4, 0.8); gallery.castShadow = !this.isSoftware;
        for (let ci = -3; ci <= 3; ci++) {
          const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.4, 1.25), this.darkStoneMat);
          corbel.position.set(ci * ((len - 5.2) / 6), baseH - 0.1, 3.2);
          intact.add(corbel);
        }
        const archTop = new THREE.Mesh(new THREE.BoxGeometry(len - 4.0, 4.2, 6.0), this.stoneMat);
        archTop.position.set(0, baseH - 1.1, 0); archTop.castShadow = !this.isSoftware; archTop.receiveShadow = true;
        intact.add(gallery, archTop);

        // Proper Arched Wooden Double Doors + Stone Voussoir Frame + Portcullis (Front & Rear!)
        const doorW = Math.max(6.2, len - 9.0);
        const doorH = baseH - 3.0;
        addArchedDoubleDoor(intact, doorW, doorH, 2.4, 1);
        addArchedDoubleDoor(intact, doorW, doorH, -2.4, -1);

        // Flanking gatehouse iron torch sconces with glowing flames
        for (const s of [-1, 1]) {
          const sx = s * (len * 0.5 - 5.2);
          const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.34, 0.45, 7), this.ironMat);
          bowl.position.set(sx, 5.2, 3.35);
          const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.25, 6), new THREE.MeshBasicMaterial({ color: 0xffa82b }));
          flame.position.set(sx, 5.95, 3.35);
          this.fireCones.push(flame);
          intact.add(bowl, flame);
          if (!this.isSoftware) {
            const gl = new THREE.PointLight(0xff9b33, 2.8, 22);
            gl.position.set(sx, 6.2, 3.8);
            intact.add(gl);
            this.brazierLights.push(gl);
          }
        }
      } else {
        const body = new THREE.Mesh(new THREE.BoxGeometry(len + 0.4, baseH + skirtD, 5.6), this.stoneMat);
        body.position.y = (baseH - skirtD) * 0.5;
        body.castShadow = !this.isSoftware; body.receiveShadow = true;
        intact.add(body);

        const apron = new THREE.Mesh(new THREE.BoxGeometry(len + 0.45, 3.6 + skirtD, 2.1), this.stoneMat);
        apron.position.set(0, (3.6 - skirtD) * 0.5, 2.95);
        apron.rotation.x = -0.22;
        apron.castShadow = !this.isSoftware; apron.receiveShadow = true;
        intact.add(apron);

        const frontBand = new THREE.Mesh(new THREE.BoxGeometry(len + 0.48, 1.25, 0.28), trimBandMat);
        frontBand.position.set(0, 2.1, 3.62);
        const backBand = new THREE.Mesh(new THREE.BoxGeometry(len + 0.48, 1.15, 0.28), trimBandMat);
        backBand.position.set(0, 2.1, -2.92);
        intact.add(frontBand, backBand);

        const bCount = Math.max(3, Math.floor(len / 6.0));
        for (let b = 0; b < bCount; b++) {
          const bx = -len * 0.5 + (b + 0.5) * (len / bCount);
          const buttress = new THREE.Mesh(new THREE.BoxGeometry(1.42, baseH * 0.88 + skirtD, 1.55), this.darkStoneMat);
          buttress.position.set(bx, (baseH * 0.88 - skirtD) * 0.5, 3.0);
          buttress.castShadow = !this.isSoftware;
          intact.add(buttress);
        }
        const bannerCount = Math.max(2, Math.floor(len / 9.5));
        for (let bi = 0; bi < bannerCount; bi++) {
          const bx = -len * 0.5 + (bi + 0.5) * (len / bannerCount);
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.1, 5), this.goldMat);
          pole.rotation.z = Math.PI / 2;
          pole.position.set(bx, baseH - 0.8, 2.95);
          const drape = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 4.4), defBannerMat);
          drape.position.set(bx, baseH - 3.0, 2.98);
          intact.add(pole, drape);
        }
        const walk = new THREE.Mesh(new THREE.BoxGeometry(len + 0.6, 0.65, 6.2), this.woodMat);
        walk.position.y = baseH + 0.12; walk.receiveShadow = true;
        intact.add(walk);
        const rearLip = new THREE.Mesh(new THREE.BoxGeometry(len + 0.4, 0.82, 0.55), this.darkStoneMat);
        rearLip.position.set(0, baseH + 0.72, -2.85);
        intact.add(rearLip);
        const merlons = Math.max(5, Math.floor(len / 2.2));
        for (let m = 0; m < merlons; m++) {
          const mx = -len * 0.5 + (m + 0.5) * (len / merlons);
          const merlon = new THREE.Mesh(new THREE.BoxGeometry(1.38, 1.75, 0.98), this.stoneMat);
          merlon.position.set(mx, baseH + 1.2, 2.72);
          merlon.castShadow = !this.isSoftware;
          const slit = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.25), this.burntWoodMat);
          slit.position.set(mx, baseH + 1.2, 3.16);
          intact.add(merlon, slit);
        }
        for (let st = 0; st < 6; st++) {
          const sh = baseH * (1 - ((st + 1) / 6) * 0.82) + skirtD;
          const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, sh, 1.55), this.darkStoneMat);
          stepMesh.position.set(0, (sh - skirtD * 2) * 0.5, -3.5 - st * 1.48);
          stepMesh.receiveShadow = true;
          intact.add(stepMesh);
        }
      }

      const rubble = new THREE.Group();
      rubble.position.set(cx, gy, wallZ);
      rubble.visible = false;
      for (const s of [-1, 1]) {
        const stub = new THREE.Mesh(new THREE.BoxGeometry(2.6, 6.2, 5.4), this.stoneMat);
        stub.position.set(s * (len * 0.5 - 1.2), 2.5, 0);
        stub.rotation.z = s * 0.14;
        stub.castShadow = !this.isSoftware;
        rubble.add(stub);
      }
      for (let k = 0; k < 30; k++) {
        const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15 + (k % 4) * 0.52, 0), k % 4 === 0 ? this.burntWoodMat : this.rubbleStoneMat);
        chunk.position.set(((k / 29) - 0.5) * (len - 0.8), 0.45 + (k % 3) * 0.48, ((k * 37) % 14 - 7) * 0.72);
        chunk.scale.set(1.4, 0.75, 1.15);
        chunk.castShadow = !this.isSoftware; chunk.receiveShadow = true;
        rubble.add(chunk);
      }
      this.scene.add(intact, rubble);
      this.wallVisuals.push({ id: ws.id, intact, rubble, maxHp: ws.maxHp });
    }

    // 1b. Four Square Corner Bastion Keeps enclosing the full Square Settlement!
    addSquareBastion(-cornerX, wallZ, 1.1);
    addSquareBastion(cornerX, wallZ, 2.7);
    addSquareBastion(-cornerX, northWallZ, 4.3);
    addSquareBastion(cornerX, northWallZ, 5.9);

    // 1c. Full-length West & East Crenellated Curtain Walls with buttresses & side sally-port doors
    for (const side of [-1, 1]) {
      const sx = side * cornerX;
      const sy = this.heightAt(sx, centerZ);
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(5.2, baseH + skirtD, squareDepth + 2), this.stoneMat);
      sideWall.position.set(sx, sy + (baseH - skirtD) * 0.5, centerZ);
      sideWall.castShadow = !this.isSoftware; sideWall.receiveShadow = true;
      const sideBand = new THREE.Mesh(new THREE.BoxGeometry(5.55, 1.25, squareDepth + 2), trimBandMat);
      sideBand.position.set(sx, sy + 2.2, centerZ);
      const sideWalk = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.65, squareDepth + 2), this.woodMat);
      sideWalk.position.set(sx, sy + baseH + 0.12, centerZ);
      this.scene.add(sideWall, sideBand, sideWalk);
      // Crenellations along full outer side wall
      const mCount = Math.floor(squareDepth / 3.8);
      for (let m = 0; m < mCount; m++) {
        const mz = wallZ - 6 - m * 3.8;
        if (mz <= northWallZ + 5) break;
        const mer = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.65, 1.75), this.stoneMat);
        mer.position.set(sx + side * 2.1, sy + baseH + 1.1, mz);
        mer.castShadow = !this.isSoftware;
        this.scene.add(mer);
        if (m % 3 === 1) {
          const but = new THREE.Mesh(new THREE.BoxGeometry(1.5, baseH * 0.88 + skirtD, 1.4), this.darkStoneMat);
          but.position.set(sx + side * 2.65, sy + (baseH * 0.88 - skirtD) * 0.5, mz);
          this.scene.add(but);
        }
      }
      // Mid-side arched wooden sally-port gatehouse tower
      const midGate = new THREE.Group();
      midGate.position.set(sx, sy, centerZ);
      midGate.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      const sgTower = new THREE.Mesh(new THREE.BoxGeometry(10.5, baseH + 4.8 + skirtD, 6.8), this.stoneMat);
      sgTower.position.y = (baseH + 4.8 - skirtD) * 0.5;
      sgTower.castShadow = !this.isSoftware; sgTower.receiveShadow = true;
      const sgRoof = new THREE.Mesh(new THREE.ConeGeometry(6.8, 4.0, 4), roofMat);
      sgRoof.rotation.y = Math.PI / 4; sgRoof.position.y = baseH + 6.8;
      midGate.add(sgTower, sgRoof);
      addArchedDoubleDoor(midGate, 5.2, baseH - 3.6, 3.05, 1);
      this.scene.add(midGate);
    }

    // 1d. Complete North Rear Curtain Wall + North Postern Arched Gatehouse enclosing the Square!
    const northY = this.heightAt(0, northWallZ);
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW + 6, baseH + skirtD, 5.6), this.stoneMat);
    northWall.position.set(0, northY + (baseH - skirtD) * 0.5, northWallZ);
    northWall.castShadow = !this.isSoftware; northWall.receiveShadow = true;
    const northBand = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW + 6.4, 1.25, 5.9), trimBandMat);
    northBand.position.set(0, northY + 2.2, northWallZ);
    const northWalk = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW + 6, 0.65, 6.2), this.woodMat);
    northWalk.position.set(0, northY + baseH + 0.12, northWallZ);
    this.scene.add(northWall, northBand, northWalk);
    const nMerlons = Math.floor(wallSpanW / 3.4);
    for (let m = 0; m < nMerlons; m++) {
      const mx = -wallSpanW * 0.5 + 3.0 + m * 3.4;
      if (Math.abs(mx) < 9.5) continue;
      const mer = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.75, 0.95), this.stoneMat);
      mer.position.set(mx, northY + baseH + 1.15, northWallZ - 2.4);
      mer.castShadow = !this.isSoftware;
      this.scene.add(mer);
    }
    // North Postern Gatehouse with proper Arched Wooden Double Doors
    const nGate = new THREE.Group();
    nGate.position.set(0, northY, northWallZ);
    for (const s of [-1, 1]) {
      const nt = new THREE.Mesh(new THREE.BoxGeometry(5.6, baseH + 6.4 + skirtD, 6.8), this.stoneMat);
      nt.position.set(s * 6.4, (baseH + 6.4 - skirtD) * 0.5, 0);
      nt.castShadow = !this.isSoftware; nt.receiveShadow = true;
      const nr = new THREE.Mesh(new THREE.ConeGeometry(4.4, 4.4, 4), roofMat);
      nr.rotation.y = Math.PI / 4; nr.position.set(s * 6.4, baseH + 8.6, 0);
      nGate.add(nt, nr);
    }
    const nArch = new THREE.Mesh(new THREE.BoxGeometry(10.0, baseH + 2.4 + skirtD, 6.0), this.stoneMat);
    nArch.position.set(0, (baseH + 2.4 - skirtD) * 0.5, 0);
    nGate.add(nArch);
    addArchedDoubleDoor(nGate, 6.4, baseH - 3.2, 2.75, 1);
    addArchedDoubleDoor(nGate, 6.4, baseH - 3.2, -2.75, -1);
    // Flanking iron brazier torches on North Postern Gatehouse
    for (const s of [-1, 1]) {
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.3, 0.4, 7), this.ironMat);
      bowl.position.set(s * 4.4, 5.2, 3.3);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.15, 6), new THREE.MeshBasicMaterial({ color: 0xffa82b }));
      flame.position.set(s * 4.4, 5.85, 3.3);
      this.fireCones.push(flame);
      nGate.add(bowl, flame);
    }
    this.scene.add(nGate);

    // Cobblestone main cross-streets with raised stone curbs inside the square courtyard
    for (const sxOff of [-5.2, 5.2]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, squareDepth - 12), this.darkStoneMat);
      curb.position.set(sxOff, 0.1, centerZ);
      curb.receiveShadow = true;
      this.scene.add(curb);
    }
    for (const szOff of [-4.6, 4.6]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(wallSpanW - 14, 0.35, 0.55), this.darkStoneMat);
      curb.position.set(0, 0.1, centerZ + szOff);
      curb.receiveShadow = true;
      this.scene.add(curb);
    }

    // 2. Square Stone Watchtowers along the South front siege wall with flaming braziers
    if (battle.towers) {
      for (const tw of battle.towers) {
        const tx = battleToWorldX(tw.x);
        const tz = battleToWorldZ(tw.y);
        const ty = this.heightAt(tx, tz);
        const grp = new THREE.Group();
        grp.position.set(tx, ty, tz);
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(5.6, baseH + 4.8 + skirtD, 6.2), this.stoneMat);
        shaft.position.y = (baseH + 4.8 - skirtD) * 0.5; shaft.castShadow = !this.isSoftware; shaft.receiveShadow = true;
        const band = new THREE.Mesh(new THREE.BoxGeometry(5.9, 1.15, 6.5), trimBandMat);
        band.position.y = 2.0;
        const skirt = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.25, 7.0), this.darkStoneMat);
        skirt.position.y = baseH + 4.6;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(4.6, 4.2, 4), roofMat);
        cap.rotation.y = Math.PI / 4;
        cap.position.y = baseH + 7.2; cap.castShadow = !this.isSoftware;
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.55, 0.5, 8), this.ironMat);
        bowl.position.set(0, baseH + 4.9, 2.95);
        const fire = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.45, 6), new THREE.MeshBasicMaterial({ color: 0xffa62b }));
        fire.position.set(0, baseH + 5.6, 2.95);
        this.fireCones.push(fire);
        grp.add(shaft, band, skirt, cap, bowl, fire);
        if (!this.isSoftware) {
          const pl = new THREE.PointLight(0xff9b33, 2.4, 24);
          pl.position.set(0, baseH + 6.0, 3.2);
          grp.add(pl);
          this.brazierLights.push(pl);
        }
        this.scene.add(grp);
      }
    }

    // 3. Multi-Tiered Central Keep Citadel centered cleanly inside the Square!
    const keepZ = -82;
    const keepY = this.heightAt(0, keepZ);
    const keep = new THREE.Group();
    keep.position.set(0, keepY, keepZ);
    const kBase = new THREE.Mesh(new THREE.BoxGeometry(24, 18 + skirtD, 16), this.stoneMat);
    kBase.position.y = (18 - skirtD) * 0.5; kBase.castShadow = !this.isSoftware; kBase.receiveShadow = true;
    const kBand = new THREE.Mesh(new THREE.BoxGeometry(24.4, 1.5, 16.4), trimBandMat);
    kBand.position.y = 2.6;
    const kTrim = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.1, 17.2), this.darkStoneMat);
    kTrim.position.y = 18.0;
    const kUpper = new THREE.Mesh(new THREE.BoxGeometry(15, 12, 11), this.stoneMat);
    kUpper.position.y = 24; kUpper.castShadow = !this.isSoftware;
    const kRoof = new THREE.Mesh(new THREE.ConeGeometry(11.0, 6.8, 4), roofMat);
    kRoof.position.y = 33.4; kRoof.rotation.y = Math.PI / 4; kRoof.castShadow = !this.isSoftware;
    keep.add(kBase, kBand, kTrim, kUpper, kRoof);
    addArchedDoubleDoor(keep, 5.2, 6.6, 7.8, 1);
    for (const sx of [-11.5, 11.5]) {
      for (const sz of [-7.6, 7.6]) {
        const tur = new THREE.Mesh(new THREE.BoxGeometry(4.8, 22.5 + skirtD, 4.8), this.stoneMat);
        tur.position.set(sx, (22.5 - skirtD) * 0.5, sz); tur.castShadow = !this.isSoftware;
        const tBand = new THREE.Mesh(new THREE.BoxGeometry(5.1, 1.35, 5.1), trimBandMat);
        tBand.position.set(sx, 2.6, sz);
        const tCap = new THREE.Mesh(new THREE.ConeGeometry(4.0, 5.2, 4), roofMat);
        tCap.rotation.y = Math.PI / 4; tCap.position.set(sx, 25.0, sz);
        keep.add(tur, tBand, tCap);
      }
    }
    const kPole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 7.6, 6), this.woodMat);
    kPole.position.set(0, 39.2, 0);
    keep.add(kPole);
    const winGlowMat = new THREE.MeshBasicMaterial({ color: 0xffc668 });
    for (const wx of [-6.8, -2.3, 2.3, 6.8]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.8, 0.25), winGlowMat);
      win.position.set(wx, 12.2, 8.05);
      const winUpper = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.2, 0.25), winGlowMat);
      winUpper.position.set(wx * 0.65, 24.5, 5.58);
      keep.add(win, winUpper);
    }
    this.disposables.push(winGlowMat);
    this.registerAnimatedFlag(keep, 6.2, 3.2, 0, 41.2, 0, defBannerMat, 0.4, 0.44);
    this.scene.add(keep);

    // 3b. Grand Cultural Landmark (Cathedral / Mosque / Basilica) inside NW square quadrant
    const landX = -34;
    const landZ = -60;
    const landGrp = new THREE.Group();
    landGrp.position.set(landX, this.heightAt(landX, landZ), landZ);
    if (battle.culture === 'islamic') {
      const hall = new THREE.Mesh(new THREE.BoxGeometry(16, 9 + skirtD, 14), plasterMat);
      hall.position.y = (9 - skirtD) * 0.5; hall.castShadow = !this.isSoftware;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(6.8, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), domeGoldMat);
      dome.position.y = 9.0; landGrp.add(hall, dome);
      for (const mx of [-8.8, 8.8]) {
        const min = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.35, 21 + skirtD, 8), plasterMat);
        min.position.set(mx, (21 - skirtD) * 0.5, 6.2);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.5, 8), domeGoldMat);
        cap.position.set(mx, 22.8, 6.2); landGrp.add(min, cap);
      }
    } else if (battle.culture === 'byzantine') {
      const hall = new THREE.Mesh(new THREE.BoxGeometry(16, 10 + skirtD, 14), plasterMat);
      hall.position.y = (10 - skirtD) * 0.5;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(6.5, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), roofMat);
      dome.position.y = 10; landGrp.add(hall, dome);
    } else {
      const nave = new THREE.Mesh(new THREE.BoxGeometry(11, 12 + skirtD, 22), this.stoneMat);
      nave.position.y = (12 - skirtD) * 0.5; nave.castShadow = !this.isSoftware;
      const naveRoof = new THREE.Mesh(new THREE.ConeGeometry(8.5, 6.0, 4), roofMat);
      naveRoof.scale.set(0.9, 1, 2.0); naveRoof.position.y = 15; naveRoof.rotation.y = Math.PI / 4;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(2.6, 16, 6), roofMat);
      spire.position.set(0, 22, 7.5);
      // Gilded cathedral cross finial crowning the spire
      const cV = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.6, 0.32), domeGoldMat);
      cV.position.set(0, 31.2, 7.5);
      const cH = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.32, 0.32), domeGoldMat);
      cH.position.set(0, 31.7, 7.5);
      landGrp.add(nave, naveRoof, spire, cV, cH);
    }
    this.scene.add(landGrp);

    // 4. Neat Medieval Square-Grid Houses framed inside the 4 Walled Sides
    const houseSpots: Array<[number, number, number]> = [
      [-48, -38, 0], [-32, -38, 0], [-19, -38, 0], [19, -38, 0], [32, -38, 0], [48, -38, 0],
      [-52, -52, Math.PI / 2], [52, -52, -Math.PI / 2],
      [-52, -76, 0], [52, -76, 0], [32, -76, 0], [42, -54, 0],
      [-52, -88, 0], [52, -88, 0], [-32, -88, 0], [32, -88, 0],
      [-22, -74, 0], [22, -74, 0],
    ];
    for (const [hx, hz, rot] of houseSpots) {
      const hy = this.heightAt(hx, hz);
      const house = new THREE.Group();
      house.position.set(hx, hy, hz); house.rotation.y = rot;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 5.6), this.darkStoneMat);
      plinth.position.y = -1.2;
      const body = new THREE.Mesh(new THREE.BoxGeometry(6.4, 4.6, 5.2), plasterMat);
      body.position.y = 2.3; body.castShadow = !this.isSoftware; body.receiveShadow = true;
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.25, 2.15, 0.22), this.darkWoodMat);
      door.position.set(0, 1.05, 2.62);
      const eaves = new THREE.Mesh(new THREE.BoxGeometry(6.9, 0.28, 5.7), this.darkWoodMat);
      eaves.position.y = 4.65;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(5.2, 3.8, 4), roofMat);
      roof.position.y = 6.55; roof.rotation.y = Math.PI / 4; roof.scale.set(1.22, 1, 0.98);
      roof.castShadow = !this.isSoftware;
      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.8, 0.9), this.darkStoneMat);
      chimney.position.set(1.8, 6.4, -0.9);
      house.add(plinth, body, door, eaves, roof, chimney);
      this.scene.add(house);
    }

    const cypGeo = new THREE.ConeGeometry(1.05, 5.6, 7);
    const cypMat = new THREE.MeshStandardMaterial({ color: 0x2d5428, roughness: 0.9 });
    for (const [tx, tz] of [[-12, -36], [12, -36], [-20, -64], [20, -64], [-16, -92], [16, -92], [-42, -52], [42, -52]]) {
      const ty = this.heightAt(tx, tz);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.6, 6), this.darkWoodMat);
      trunk.position.set(tx, ty + 0.6, tz);
      const crown = new THREE.Mesh(cypGeo, cypMat);
      crown.position.set(tx, ty + 3.6, tz); crown.castShadow = !this.isSoftware;
      this.scene.add(trunk, crown);
    }
    this.disposables.push(cypGeo, cypMat);

    const awningCols = [0x992e2e, 0x2c5c8f, 0xc99634, 0x3b7a52];
    const barrelGeo = new THREE.CylinderGeometry(0.45, 0.42, 1.05, 8);
    for (let i = 0; i < 6; i++) {
      const sx = (i % 2 === 0 ? -1 : 1) * (15 + Math.floor(i / 2) * 5);
      const sz = -46 - Math.floor(i / 2) * 8;
      const stall = new THREE.Group();
      stall.position.set(sx, this.heightAt(sx, sz), sz);
      const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.4, 1.8), this.woodMat);
      base.position.y = 0.7;
      const awning = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.25, 2.4), new THREE.MeshStandardMaterial({ color: awningCols[i % awningCols.length], roughness: 0.8 }));
      awning.position.y = 2.35; awning.rotation.x = 0.18;
      const barrel = new THREE.Mesh(barrelGeo, this.darkWoodMat);
      barrel.position.set(2.1, 0.52, 0.3);
      stall.add(base, awning, barrel);
      this.scene.add(stall);
    }
    const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.22, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz, rot] of [[-26, -46, 0.4], [26, -46, -0.5], [-10, -68, 1.1], [38, -64, 0.2]]) {
      const wg = new THREE.Group();
      wg.position.set(wx, this.heightAt(wx, wz), wz);
      wg.rotation.y = rot;
      const bed = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 3.6), this.woodMat);
      bed.position.y = 0.85; bed.castShadow = !this.isSoftware;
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
      const dais = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.1, 1.6, 12), this.stoneMat);
      dais.position.set(sx, sy + 0.1, sz);
      const pool = new THREE.Mesh(new THREE.CircleGeometry(1.9, 16), moatMat);
      pool.rotation.x = -Math.PI / 2; pool.position.set(sx, sy + 0.92, sz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 12.2, 8), this.woodMat);
      pole.position.set(sx, sy + 6.5, sz);
      this.scene.add(dais, pool, pole);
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

  private updateOakBillboards(camAzimuth: number, camPolar: number) {
    if (this.oakPoints.length === 0) return;
    const ver = getSpriteAssetVersion();
    if (!this.oakBillboardMesh && ver !== this.lastOakSpriteVer) {
      this.lastOakSpriteVer = ver;
      const oakSp = getExtraSprite('tree_oak');
      if (oakSp) {
        const tex = this.getSpriteTex(oakSp.canvas);
        this.oakSpriteAspect = oakSp.aspect;
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.24,
          alphaTest: 0.42,
          side: THREE.DoubleSide,
          roughness: 0.92,
          metalness: 0.0,
          fog: true,
        });
        const mesh = new THREE.InstancedMesh(this.spriteQuadGeo, mat, this.oakPoints.length);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        for (let i = 0; i < this.oakPoints.length; i++) {
          const p = this.oakPoints[i];
          const warm = 0.88 + p.tint * 2.2;
          this._col.setRGB(warm, warm * 1.01, warm * 0.92);
          mesh.setColorAt(i, this._col);
        }
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        this.scene.add(mesh);
        this.oakBillboardMesh = mesh;
        this.oakBillboardMat = mat;
        this.disposables.push(mat);
        for (const lm of this.legacyOakMeshes) lm.visible = false;
        this.lastOakAzimuth = -999;
      }
    }
    if (!this.oakBillboardMesh) return;
    if (Math.abs(camAzimuth - this.lastOakAzimuth) < 0.015 && Math.abs(camPolar - this.lastOakPolar) < 0.02) return;
    this.lastOakAzimuth = camAzimuth;
    this.lastOakPolar = camPolar;
    const tiltX = -Math.max(0, (0.82 - camPolar) * 0.36);
    const dummy = this._dummy;
    dummy.rotation.order = 'YXZ';
    for (let i = 0; i < this.oakPoints.length; i++) {
      const p = this.oakPoints[i];
      const h = 8.2 * p.s;
      const w = h * this.oakSpriteAspect;
      const flip = i % 2 === 0 ? 1 : -1;
      dummy.position.set(p.x, p.y - 0.25, p.z);
      dummy.rotation.set(tiltX, camAzimuth, 0);
      dummy.scale.set(flip * w, h, 1);
      dummy.updateMatrix();
      this.oakBillboardMesh.setMatrixAt(i, dummy.matrix);
    }
    this.oakBillboardMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- Sculpted Multi-Part HD Siege Engines ----------
  private createRamVisual(): RamVisual {
    const root = new THREE.Group();
    const legacyGroup = new THREE.Group();
    root.add(legacyGroup);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.45, 7.2), this.darkWoodMat);
    deck.position.y = 0.95; deck.castShadow = !this.isSoftware;
    legacyGroup.add(deck);
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.1, 6.6), this.woodMat);
      side.position.set(s * 1.65, 2.1, 0); side.castShadow = !this.isSoftware;
      legacyGroup.add(side);
    }
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.1, 2.1, 4), this.rawhideMat);
    roof.position.y = 4.1; roof.rotation.y = Math.PI / 4; roof.scale.set(0.95, 1, 1.9);
    roof.castShadow = !this.isSoftware; legacyGroup.add(roof);
    const logGrp = new THREE.Group();
    logGrp.position.set(0, 1.75, -0.7);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 7.8, 10), this.woodMat);
    beam.rotation.x = Math.PI / 2;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.35, 8), this.ironMat);
    head.rotation.x = -Math.PI / 2; head.position.z = -4.25;
    logGrp.add(beam, head); legacyGroup.add(logGrp);
    const wheels: THREE.Object3D[] = [];
    const wheelGeo = new THREE.CylinderGeometry(0.78, 0.78, 0.36, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const sx of [-1.95, 1.95]) {
      for (const sz of [-2.4, 0, 2.4]) {
        const wh = new THREE.Mesh(wheelGeo, this.darkWoodMat);
        wh.position.set(sx, 0.78, sz); legacyGroup.add(wh); wheels.push(wh);
      }
    }
    this.disposables.push(wheelGeo);
    this.scene.add(root);
    return { root, legacyGroup, log: logGrp, wheels, spriteQuad: null };
  }

  private createTowerVisual(state: GameState, factionId: FactionId): TowerVisual {
    const root = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.8, 6.2), this.darkWoodMat);
    base.position.y = 1.1; base.castShadow = !this.isSoftware;
    const body = new THREE.Mesh(new THREE.BoxGeometry(5.0, 9.2, 5.2), this.woodMat);
    body.position.y = 6.0; body.castShadow = !this.isSoftware; body.receiveShadow = true;
    const hideFront = new THREE.Mesh(new THREE.BoxGeometry(5.2, 9.4, 0.35), this.rawhideMat);
    hideFront.position.set(0, 6.0, -2.7);
    root.add(base, body, hideFront);
    for (const yy of [3.2, 6.2, 9.2]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.38, 5.6), this.darkWoodMat);
      band.position.y = yy; root.add(band);
    }
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.55, 5.8), this.darkWoodMat);
    deck.position.y = 10.8; root.add(deck);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.6, 5), this.woodMat);
    pole.position.set(2.2, 12.6, 2.2);
    const flag = this.registerAnimatedFlag(root, 2.2, 1.15, 2.2, 13.7, 2.2, this.getClothMat(state, factionId), 2.3, 0.2);
    root.add(pole);
    const bridge = new THREE.Group();
    bridge.position.set(0, 8.2, -2.65);
    const plank = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.32, 5.2), this.darkWoodMat);
    plank.position.set(0, 2.6, 0); plank.rotation.x = Math.PI / 2;
    bridge.add(plank); root.add(bridge);
    const wheels: THREE.Object3D[] = [];
    const wGeo = new THREE.CylinderGeometry(0.85, 0.85, 0.42, 12);
    wGeo.rotateZ(Math.PI / 2);
    for (const sx of [-2.95, 2.95]) {
      for (const sz of [-2.2, 0, 2.2]) {
        const wh = new THREE.Mesh(wGeo, this.darkWoodMat);
        wh.position.set(sx, 0.85, sz); root.add(wh); wheels.push(wh);
      }
    }
    this.disposables.push(wGeo);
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
    const base = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.55, 6.2), this.darkWoodMat);
    base.position.y = 0.65; base.castShadow = !this.isSoftware;
    root.add(base);
    for (const sx of [-1.9, 1.9]) {
      const fLeg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 6.6, 0.42), this.woodMat);
      fLeg.position.set(sx, 3.4, -1.1); fLeg.rotation.x = 0.34; fLeg.castShadow = !this.isSoftware;
      const bLeg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 6.6, 0.42), this.woodMat);
      bLeg.position.set(sx, 3.4, 1.1); bLeg.rotation.x = -0.34; bLeg.castShadow = !this.isSoftware;
      root.add(fLeg, bLeg);
    }
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.6, 8), this.ironMat);
    axle.rotation.z = Math.PI / 2; axle.position.y = 6.2;
    root.add(axle);
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 6.2, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 9.8), this.woodMat);
    arm.position.set(0, 0, 1.5); arm.castShadow = !this.isSoftware;
    const cw = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.2, 1.9), this.darkStoneMat);
    cw.position.set(0, -1.35, -3.0); cw.castShadow = !this.isSoftware;
    armPivot.add(arm, cw);
    root.add(armPivot);
    const wGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.32, 10);
    wGeo.rotateZ(Math.PI / 2);
    for (const sx of [-2.45, 2.45]) {
      for (const sz of [-2.1, 2.1]) {
        const w = new THREE.Mesh(wGeo, this.darkWoodMat);
        w.position.set(sx, 0.65, sz); root.add(w);
      }
    }
    this.disposables.push(wGeo);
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
    // Vertical torsion stop-beam uprights
    const upL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.0, 0.42), this.woodMat);
    upL.position.set(-1.25, 2.3, -0.75); upL.castShadow = cast;
    const upR = upL.clone(); upR.position.x = 1.25;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.42, 0.46), this.darkWoodMat);
    bar.position.set(0, 3.65, -0.75); bar.castShadow = cast;
    // Twisted rope torsion skein
    const skein = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 2.75, 10), this.rawhideMat);
    skein.rotation.z = Math.PI / 2; skein.position.set(0, 1.25, 0.4);
    root.add(frameL, frameR, crossF, crossB, upL, upR, bar, skein);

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

    const wGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.3, 12);
    wGeo.rotateZ(Math.PI / 2);
    for (const sx of [-1.68, 1.68]) {
      for (const sz of [-1.85, 1.85]) {
        const w = new THREE.Mesh(wGeo, this.darkWoodMat);
        w.position.set(sx, 0.62, sz); root.add(w);
      }
    }
    this.disposables.push(wGeo);
    return { root, armPivot };
  }

  private createBombardVisual(): { root: THREE.Group; armPivot: THREE.Group } {
    const root = new THREE.Group();
    const cast = !this.isSoftware;
    // Heavy sloped oak gun carriage
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.55, 5.4), this.darkWoodMat);
    base.position.set(0, 0.85, 0.2); base.castShadow = cast;
    const cheekL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.35, 4.2), this.woodMat);
    cheekL.position.set(-0.98, 1.48, -0.1); cheekL.castShadow = cast;
    const cheekR = cheekL.clone(); cheekR.position.x = 0.98;
    root.add(base, cheekL, cheekR);

    // Banded cast-iron bombard barrel with brass hoops
    const armPivot = new THREE.Group();
    armPivot.position.set(0, 1.85, 0.1);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.72, 4.6, 14), this.ironMat);
    barrel.rotation.x = Math.PI / 2 - 0.08;
    barrel.position.set(0, 0.12, -0.6); barrel.castShadow = cast;
    const breech = new THREE.Mesh(new THREE.SphereGeometry(0.68, 10, 8), this.darkSteelMat);
    breech.position.set(0, -0.05, 1.65);
    const ringGeo = new THREE.TorusGeometry(0.64, 0.08, 6, 14);
    for (const rz of [-2.4, -1.2, 0.0, 1.1]) {
      const hoop = new THREE.Mesh(ringGeo, this.goldMat);
      hoop.position.set(0, 0.05 + rz * -0.08, rz);
      armPivot.add(hoop);
    }
    armPivot.add(barrel, breech);
    root.add(armPivot);

    const wGeo = new THREE.CylinderGeometry(0.76, 0.76, 0.34, 14);
    wGeo.rotateZ(Math.PI / 2);
    for (const sx of [-1.48, 1.48]) {
      for (const sz of [-1.6, 1.7]) {
        const w = new THREE.Mesh(wGeo, this.darkWoodMat);
        w.position.set(sx, 0.76, sz); root.add(w);
      }
    }
    this.disposables.push(wGeo, ringGeo);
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

    const baseX = isCav ? 2.25 : u.formation === 'loose' ? 1.88 : 1.26;
    const baseZ = isCav ? 2.65 : u.formation === 'loose' ? 1.82 : 1.32;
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
    const isHeavy = u.role === 'cavalry' || u.hpPerMan >= 30;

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
    root.add(pole, finial, flagCloth);

    const cast = !this.isSoftware;
    let bodyMesh: THREE.InstancedMesh;
    let shouldersOrHeadMesh: THREE.InstancedMesh;
    let legsOrNeckMesh: THREE.InstancedMesh;
    let helmMesh: THREE.InstancedMesh;
    let weaponMesh: THREE.InstancedMesh;
    let weaponShaftMesh: THREE.InstancedMesh | null = null;
    let shieldMesh: THREE.InstancedMesh | null = null;
    let bardingMesh: THREE.InstancedMesh | null = null;
    let riderBodyMesh: THREE.InstancedMesh | null = null;
    let trebArmPivot: THREE.Group | null = null;
    let trebRoot: THREE.Group | null = null;

    if (isCav) {
      // Sculpted Armored Warhorse & Straddling Plumed Knight
      bodyMesh = new THREE.InstancedMesh(this.cavHorseBodyGeo, this.horseCoatMat, maxCount);
      legsOrNeckMesh = new THREE.InstancedMesh(this.cavHorseLegsGeo, this.horseCoatMat, maxCount);
      shouldersOrHeadMesh = new THREE.InstancedMesh(this.cavRiderHelmGeo, this.brightSteelMat, maxCount);
      shouldersOrHeadMesh.visible = false;
      bardingMesh = new THREE.InstancedMesh(this.cavBardingGeo, tunicMat, maxCount);
      riderBodyMesh = new THREE.InstancedMesh(this.cavRiderTorsoGeo, tunicMat, maxCount);
      helmMesh = new THREE.InstancedMesh(this.cavRiderHelmGeo, this.brightSteelMat, maxCount);
      if (isMissile) {
        weaponMesh = new THREE.InstancedMesh(this.infBowGeo, this.woodMat, maxCount);
      } else {
        weaponShaftMesh = new THREE.InstancedMesh(this.cavLanceShaftGeo, this.darkWoodMat, maxCount);
        weaponMesh = new THREE.InstancedMesh(this.cavLanceHeadGeo, this.brightSteelMat, maxCount);
      }
      shieldMesh = new THREE.InstancedMesh(this.infShieldGeo, shieldMat, maxCount);
      for (let i = 0; i < maxCount; i++) {
        const coat = i % 5 === 0 ? 0x2e231c : i % 4 === 0 ? 0xb4b8be : i % 3 === 0 ? 0x5c361c : 0x7c4a26;
        this._col.setHex(coat);
        bodyMesh.setColorAt(i, this._col);
        legsOrNeckMesh.setColorAt(i, this._col);
      }
      if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
      if (legsOrNeckMesh.instanceColor) legsOrNeckMesh.instanceColor.needsUpdate = true;
      [bodyMesh, legsOrNeckMesh, shouldersOrHeadMesh, bardingMesh, riderBodyMesh, helmMesh, weaponMesh, shieldMesh].forEach((m) => {
        m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; root.add(m);
      });
      if (weaponShaftMesh) {
        weaponShaftMesh.castShadow = cast; weaponShaftMesh.receiveShadow = true; weaponShaftMesh.frustumCulled = false; root.add(weaponShaftMesh);
      }
    } else {
      // Sculpted Medieval Infantry / Pikemen / Swordsmen / Archers
      bodyMesh = new THREE.InstancedMesh(this.infTorsoGeo, tunicMat, maxCount);
      shouldersOrHeadMesh = new THREE.InstancedMesh(this.infShoulderGeo, isHeavy || isPike ? this.steelMat : this.darkSteelMat, maxCount);
      legsOrNeckMesh = new THREE.InstancedMesh(this.infLegsGeo, this.leatherMat, maxCount);
      helmMesh = new THREE.InstancedMesh(isHeavy ? this.infHelmGreatGeo : this.infHelmKettleGeo, this.brightSteelMat, maxCount);
      if (isMissile) {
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
        const shade = 0.88 + ((i * 37) % 9) * 0.025;
        this._col.setRGB(shade, shade, shade);
        bodyMesh.setColorAt(i, this._col);
      }
      if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
      [bodyMesh, shouldersOrHeadMesh, legsOrNeckMesh, helmMesh, weaponMesh].forEach((m) => {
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
      bodyMesh.visible = false; shouldersOrHeadMesh.visible = false; legsOrNeckMesh.visible = false;
      helmMesh.visible = false; weaponMesh.visible = false;
      if (weaponShaftMesh) weaponShaftMesh.visible = false;
      if (u.type === 'catapult') {
        const ct = this.createCatapultVisual();
        trebRoot = ct.root; trebArmPivot = ct.armPivot;
        root.add(ct.root);
      } else if (u.type === 'bombard') {
        const bm = this.createBombardVisual();
        trebRoot = bm.root; trebArmPivot = bm.armPivot;
        root.add(bm.root);
      } else {
        const tr = this.createTrebuchetVisual();
        trebRoot = tr.root; trebArmPivot = tr.armPivot;
        root.add(tr.root);
      }
    }

    // Photorealistic 8-direction alpha-tested soldier/trebuchet impostor mesh with grounded directional lighting!
    const spriteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.17,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.78,
      metalness: 0.14,
      fog: true,
    });
    const spriteMesh = new THREE.InstancedMesh(this.spriteQuadGeo, spriteMat, maxCount);
    spriteMesh.frustumCulled = false;
    spriteMesh.receiveShadow = true;
    spriteMesh.visible = false;
    for (let i = 0; i < maxCount; i++) {
      const shade = isSiege ? 1.0 : 0.90 + ((i * 37) % 9) * 0.018;
      this._col.setRGB(Math.min(1, shade * 1.02), shade, shade * 0.97);
      spriteMesh.setColorAt(i, this._col);
    }
    if (spriteMesh.instanceColor) spriteMesh.instanceColor.needsUpdate = true;
    root.add(spriteMesh);

    const legacyMeshes: THREE.Object3D[] = [bodyMesh, shouldersOrHeadMesh, legsOrNeckMesh, helmMesh, weaponMesh];
    if (weaponShaftMesh) legacyMeshes.push(weaponShaftMesh);
    if (shieldMesh) legacyMeshes.push(shieldMesh);
    if (bardingMesh) legacyMeshes.push(bardingMesh);
    if (riderBodyMesh) legacyMeshes.push(riderBodyMesh);
    if (trebRoot && u.type !== 'bombard') legacyMeshes.push(trebRoot);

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
      bodyMesh, shouldersOrHeadMesh, legsOrNeckMesh, helmMesh, weaponMesh, weaponShaftMesh,
      shieldMesh, bardingMesh, riderBodyMesh, footAoMesh, trebArmPivot, trebRoot,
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

  private spawnFallenBody(wx: number, wz: number, color: string) {
    if (this.fallenBodies.length > 72) {
      const old = this.fallenBodies.shift()!;
      this.scene.remove(old.mesh);
    }
    const ox = wx + (Math.random() - 0.5) * 5.2;
    const oz = wz + (Math.random() - 0.5) * 5.2;
    const gy = this.heightAt(ox, oz);
    const g = new THREE.Group();
    g.position.set(ox, gy + 0.12, oz);
    g.rotation.y = Math.random() * Math.PI * 2;
    const bodyMat = this.getFallenMat(color);
    const body = new THREE.Mesh(this.fallenBodyGeo, bodyMat);
    const helm = new THREE.Mesh(this.fallenHelmGeo, this.steelMat);
    helm.position.set(0, 0.08, -0.72);
    const sh = new THREE.Mesh(this.fallenShieldGeo, this.darkWoodMat);
    sh.position.set(0.45, 0.02, 0.15);
    sh.rotation.y = 0.4;
    const pool = new THREE.Mesh(this.fallenBloodGeo, this.bloodMat);
    pool.position.set(0, -0.04, 0);
    g.add(body, helm, sh, pool);
    this.scene.add(g);
    this.fallenBodies.push({ mesh: g, age: 0 });
    if (Math.random() < 0.45) this.spawnGroundDecal(ox, oz, 'blood', 1.4 + Math.random() * 1.2);
  }

  private syncUnits(state: GameState, battle: ActiveBattle, _camAzimuth: number, nowSec: number) {
    const aliveIds = new Set<string>();
    const t = battle.elapsed;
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
      if (moving && !vis.isSiege && !reallyOnWall && Math.random() < (u.charging ? 0.52 : vis.isCav ? 0.34 : 0.14)) {
        this.spawnDustPuff(wx, wz, u.charging || vis.isCav ? 1.45 : 0.85);
      }
      const isMissile = u.role === 'missile' || u.role === 'horse_archer';
      const isPike = u.role === 'polearm';
      const attacking = battle.elapsed - u.lastHitTime < 0.75 || (u.attackCooldown > 0.65 && u.targetUnitId !== null);

      // Resolve photorealistic 8-direction UE5-grade sprite relative to live camera azimuth!
      const spriteVer = getSpriteAssetVersion();
      const useSpriteUnit = !(vis.isSiege && u.type === 'bombard');
      let dirRes: { sprite: { canvas: HTMLCanvasElement; aspect: number }; flipX: 1 | -1; dirIdx: CanonicalDirIndex } | null = null;
      if (useSpriteUnit) {
        if (vis.isSiege) {
          const sp = getUnitSprite('siege');
          if (sp) {
            dirRes = {
              sprite: sp,
              flipX: Math.cos(u.facing + _camAzimuth) >= 0 ? 1 : -1,
              dirIdx: 2,
            };
          }
        } else {
          dirRes = getUnitDirectionalSprite(u.role, u.facing + _camAzimuth, u.factionId, vis.color);
        }
        if (dirRes) {
          if (!vis.spriteActive || dirRes.dirIdx !== vis.lastSpriteDir || spriteVer !== vis.lastSpriteVer) {
            const tex = this.getSpriteTex(dirRes.sprite.canvas);
            vis.spriteMat.map = tex;
            vis.spriteMat.emissiveMap = tex;
            vis.spriteMat.needsUpdate = true;
            vis.spriteAspect = dirRes.sprite.aspect;
            vis.lastSpriteDir = dirRes.dirIdx;
            vis.lastSpriteVer = spriteVer;
            if (!vis.spriteActive) {
              vis.spriteActive = true;
              vis.spriteMesh.visible = true;
              for (const lm of vis.legacyMeshes) lm.visible = false;
            }
          }
        }
      }

      if (vis.isSiege && vis.trebArmPivot && !vis.spriteActive) {
        const fireCycle = u.attackCooldown > 3.9 ? (4.8 - u.attackCooldown) / 0.9 : 0;
        vis.trebArmPivot.rotation.x = fireCycle > 0 ? Math.sin(fireCycle * Math.PI) * 1.65 : -0.35;
      }

      vis.footAoMesh.count = showCount;

      if (vis.spriteActive && dirRes) {
        vis.spriteMesh.count = showCount;
        const billboardYaw = _camAzimuth - vis.root.rotation.y;
        const tiltX = -Math.max(0, (0.82 - this.lastCamPolar) * 0.42);
        const quadH = vis.isSiege
          ? (u.type === 'catapult' ? 6.6 : 9.0)
          : vis.isCav
          ? 4.35
          : u.role === 'polearm'
          ? 3.55
          : 3.05;
        const quadW = quadH * vis.spriteAspect;
        const siegeFireCycle = vis.isSiege && u.attackCooldown > 3.9 ? (4.8 - u.attackCooldown) / 0.9 : 0;
        const siegeRecoil = siegeFireCycle > 0 ? Math.sin(siegeFireCycle * Math.PI) * 0.14 : 0;
        dummy.rotation.order = 'YXZ';

        for (let idx = 0; idx < showCount; idx++) {
          const sl = vis.slots[idx];
          const ph = t * (vis.isCav ? 12.8 : u.routing ? 12.0 : 8.8) + sl.phase + u.animSeed;
          const varS = (vis.isSiege ? 1.0 : 0.94 + ((idx * 37) % 9) * 0.015) * (u.commanderBodyguard ? 1.13 : 1.0);
          const bob = vis.isSiege
            ? siegeRecoil * 1.2
            : moving
            ? Math.abs(Math.sin(ph)) * (vis.isCav ? 0.28 : 0.14)
            : Math.sin(nowSec * 2.4 + sl.phase) * 0.018;
          const lunge = !vis.isSiege && !isMissile && attacking ? Math.max(0, Math.sin(ph * 2.0)) * 0.24 : 0;
          const leanZ = vis.isSiege
            ? -siegeRecoil * dirRes.flipX
            : moving
            ? Math.sin(ph) * (u.routing ? 0.095 : 0.042)
            : attacking
            ? Math.sin(ph * 2.4) * 0.055 * dirRes.flipX
            : Math.sin(nowSec * 1.4 + sl.phase) * 0.012;

          dummy.position.set(sl.ox, bob - 0.05, sl.oz - lunge);
          dummy.rotation.set(tiltX, billboardYaw, leanZ);
          dummy.scale.set(dirRes.flipX * quadW * varS, quadH * varS, 1);
          dummy.updateMatrix();
          vis.spriteMesh.setMatrixAt(idx, dummy.matrix);

          const sr = vis.isSiege ? 4.4 : vis.isCav ? 1.65 : 0.94;
          dummy.position.set(sl.ox, 0.05, sl.oz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(sr * 1.18, 1, vis.isCav ? sr * 1.65 : sr * 0.96);
          dummy.updateMatrix();
          vis.footAoMesh.setMatrixAt(idx, dummy.matrix);
        }
        vis.spriteMesh.instanceMatrix.needsUpdate = true;
        vis.footAoMesh.instanceMatrix.needsUpdate = true;
      } else {
        vis.bodyMesh.count = showCount;
        vis.shouldersOrHeadMesh.count = showCount;
        vis.legsOrNeckMesh.count = showCount;
        vis.helmMesh.count = showCount;
        vis.weaponMesh.count = showCount;
        if (vis.weaponShaftMesh) vis.weaponShaftMesh.count = showCount;
        if (vis.shieldMesh) vis.shieldMesh.count = showCount;
        if (vis.bardingMesh) vis.bardingMesh.count = showCount;
        if (vis.riderBodyMesh) vis.riderBodyMesh.count = showCount;

        for (let idx = 0; idx < showCount; idx++) {
          const sl = vis.slots[idx];
          const ph = t * (vis.isCav ? 12.8 : u.routing ? 12.0 : 8.8) + sl.phase + u.animSeed;
          const bob = moving ? Math.abs(Math.sin(ph)) * (vis.isCav ? 0.34 : 0.16) : Math.sin(nowSec * 2.4 + sl.phase) * 0.024;
          const lunge = !isMissile && attacking ? Math.max(0, Math.sin(ph * 2.0)) * 0.28 : 0;
          const lean = u.charging ? -0.22 : moving ? -0.07 : Math.sin(nowSec * 1.4 + sl.phase) * 0.015;
          const swayZ = moving ? Math.sin(ph) * 0.045 : 0;

          dummy.position.set(sl.ox, bob, sl.oz - lunge);
          dummy.rotation.set(lean, 0, swayZ);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          vis.bodyMesh.setMatrixAt(idx, dummy.matrix);
          vis.shouldersOrHeadMesh.setMatrixAt(idx, dummy.matrix);
          vis.legsOrNeckMesh.setMatrixAt(idx, dummy.matrix);
          vis.helmMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.bardingMesh) vis.bardingMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.riderBodyMesh) vis.riderBodyMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.shieldMesh) vis.shieldMesh.setMatrixAt(idx, dummy.matrix);

          const wPitch =
            vis.isCav && u.charging ? -1.42
            : vis.isCav && !isMissile ? -0.45 + (moving ? Math.sin(ph) * 0.08 : 0)
            : isPike ? (u.shieldWall || attacking ? -0.95 : -0.42 + (moving ? Math.sin(ph) * 0.06 : 0))
            : isMissile ? (attacking ? -0.28 + Math.sin(ph * 0.9) * 0.12 : 0.05)
            : (attacking ? -0.95 + Math.sin(ph * 2.4) * 0.65 : -0.22);
          const handX = vis.isCav ? (isMissile ? 0.36 : 0.42) : (isPike ? 0.30 : 0.34);
          const handY = vis.isCav ? (isMissile ? 2.12 : 1.98) : 1.18;
          const handZ = isMissile ? -0.36 : -0.26;
          dummy.position.set(sl.ox + handX, bob + handY, sl.oz - lunge + handZ);
          dummy.rotation.set(wPitch, 0, swayZ);
          dummy.updateMatrix();
          vis.weaponMesh.setMatrixAt(idx, dummy.matrix);
          if (vis.weaponShaftMesh) vis.weaponShaftMesh.setMatrixAt(idx, dummy.matrix);

          const sr = vis.isSiege ? 3.8 : vis.isCav ? 1.55 : 0.88;
          dummy.position.set(sl.ox, 0.05, sl.oz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(sr * 1.15, 1, vis.isCav ? sr * 1.65 : sr * 0.95);
          dummy.updateMatrix();
          vis.footAoMesh.setMatrixAt(idx, dummy.matrix);
        }

        [vis.bodyMesh, vis.shouldersOrHeadMesh, vis.legsOrNeckMesh, vis.helmMesh, vis.weaponMesh, vis.footAoMesh].forEach((m) => {
          m.instanceMatrix.needsUpdate = true;
        });
        if (vis.weaponShaftMesh) vis.weaponShaftMesh.instanceMatrix.needsUpdate = true;
        if (vis.shieldMesh) vis.shieldMesh.instanceMatrix.needsUpdate = true;
        if (vis.bardingMesh) vis.bardingMesh.instanceMatrix.needsUpdate = true;
        if (vis.riderBodyMesh) vis.riderBodyMesh.instanceMatrix.needsUpdate = true;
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
    g.position.set(wx + (Math.random() - 0.5) * 1.4, gy + 0.58, wz + (Math.random() - 0.5) * 1.4);
    g.rotation.set(0.55 + Math.random() * 0.35, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.35);
    const shaft = new THREE.Mesh(this.stuckShaftGeo, this.arrowShaftMat);
    const fletch = new THREE.Mesh(this.stuckFletchGeo, this.getFletchMat(factionColor));
    fletch.position.y = 0.78;
    g.add(shaft, fletch);
    this.scene.add(g);
    this.stuckArrows.push({ mesh: g, age: 0 });
  }

  private spawnShockRing(wx: number, wz: number) {
    const geo = new THREE.RingGeometry(0.6, 1.4, 24);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffa633, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(wx, this.heightAt(wx, wz) + 0.22, wz);
    this.scene.add(mesh);
    this.shockRings.push({ mesh, age: 0, maxAge: 0.65 });
    // Persistent scorch crater decal & dust blast under boulder impact!
    this.spawnGroundDecal(wx, wz, 'scorch', 3.4 + Math.random() * 1.4);
    for (let k = 0; k < 5; k++) this.spawnDustPuff(wx, wz, 2.2);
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

    this.lastCamPolar = cam.polar;
    this.updateOakBillboards(cam.azimuth, cam.polar);
    this.syncUnits(state, battle, cam.azimuth, nowSec);

    for (let i = this.fallenBodies.length - 1; i >= 0; i--) {
      const fb = this.fallenBodies[i];
      fb.age += 0.016;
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

      const ramSp = getExtraSprite('battle_ram');
      if (ramSp && !this.battleRamSpriteMat) {
        const rTex = this.getSpriteTex(ramSp.canvas);
        this.battleRamSpriteAspect = ramSp.aspect;
        this.battleRamSpriteMat = new THREE.MeshStandardMaterial({
          map: rTex,
          emissive: 0xffffff,
          emissiveMap: rTex,
          emissiveIntensity: 0.30,
          alphaTest: 0.42,
          side: THREE.DoubleSide,
          roughness: 0.90,
          metalness: 0.06,
          fog: true,
        });
        this.disposables.push(this.battleRamSpriteMat);
      }

      const liveRams = new Set<string>();
      for (const rm of battle.siegeRams ?? []) {
        liveRams.add(rm.id);
        let rv = this.ramVisuals.get(rm.id);
        if (!rv) { rv = this.createRamVisual(); this.ramVisuals.set(rm.id, rv); }
        rv.root.visible = rm.active;
        const rx = battleToWorldX(rm.x); const rz = battleToWorldZ(rm.y);
        rv.root.position.set(rx, this.heightAt(rx, rz), rz);
        if (this.battleRamSpriteMat && !rv.spriteQuad) {
          const qm = new THREE.Mesh(this.spriteQuadGeo, this.battleRamSpriteMat);
          qm.scale.set(6.4 * this.battleRamSpriteAspect, 6.4, 1);
          rv.root.add(qm);
          rv.spriteQuad = qm;
          rv.legacyGroup.visible = false;
        }
        if (rv.spriteQuad) {
          rv.spriteQuad.rotation.y = cam.azimuth;
          rv.spriteQuad.position.z = rm.docked ? Math.sin(nowSec * 4.2) * 0.65 : 0;
        } else {
          rv.log.position.z = rm.docked ? -0.7 + Math.sin(nowSec * 4.2) * 1.15 : -0.7;
          if (!rm.docked && !battle.prepPhase) rv.wheels.forEach((w) => (w.rotation.x -= 0.06));
        }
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
    if (this.waterNormTex) {
      this.waterNormTex.offset.x = (-nowSec * 0.034) % 1;
      this.waterNormTex.offset.y = (nowSec * 0.022) % 1;
    }

    // Update rising battlefield dust puffs behind moving armies & boulder blasts
    for (let i = 0; i < this.dustCount; i++) {
      if (this.dustAge[i] < this.dustMaxAge[i]) {
        this.dustAge[i] += 0.016;
        this.dustPositions[i * 3] += this.dustVel[i * 3] * 0.016;
        this.dustPositions[i * 3 + 1] += this.dustVel[i * 3 + 1] * 0.016;
        this.dustPositions[i * 3 + 2] += this.dustVel[i * 3 + 2] * 0.016;
        if (this.dustAge[i] >= this.dustMaxAge[i]) {
          this.dustPositions[i * 3 + 1] = -999;
        }
      }
    }
    this.dustPoints.geometry.attributes.position.needsUpdate = true;

    // Fade old ground blood/scorch decals gradually
    for (let i = this.groundDecals.length - 1; i >= 0; i--) {
      const gd = this.groundDecals[i];
      gd.age += 0.016;
      if (gd.age >= gd.maxAge) {
        this.scene.remove(gd.mesh);
        this.groundDecals.splice(i, 1);
      }
    }

    // Animate slanted 3D falling rain streaks when weather is rain
    if (this.rainLines && this.rainPositions) {
      for (let i = 0; i < this.rainCount; i++) {
        const b = i * 6;
        this.rainPositions[b] -= 0.14;
        this.rainPositions[b + 1] -= 0.92;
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

    this.fireCones.forEach((fc, i) => {
      fc.scale.set(1, 0.84 + Math.sin(nowSec * 12.2 + i * 1.7) * 0.24, 1);
    });

    // Ultra-visible 3D arrows & golden spark trails!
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
          trailMesh = new THREE.Mesh(this.boulderTrailGeo, pr.burning ? this.boulderTrailFireMat : this.boulderTrailMat);
          this.scene.add(group, trailMesh);
        } else {
          const shaft = new THREE.Mesh(this.arrowShaftGeo, pr.burning ? this.arrowShaftFireMat : this.arrowShaftMat);
          const tip = new THREE.Mesh(this.arrowTipGeo, pr.burning ? this.arrowTipFireMat : this.arrowTipMat);
          tip.position.y = 1.65;
          const fMat = this.getFletchMat(pr.burning ? '#ff922b' : fColor);
          const f1 = new THREE.Mesh(this.arrowFletch1Geo, fMat);
          const f2 = new THREE.Mesh(this.arrowFletch2Geo, fMat);
          f1.position.y = -1.28; f2.position.y = -1.28;
          trailMesh = new THREE.Mesh(this.arrowTrailGeo, pr.burning ? this.arrowTrailFireMat : this.arrowTrailMat);
          trailMesh.position.y = -3.4; trailMesh.rotation.x = Math.PI;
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
      const prevT = Math.max(0, pr.progress - (pr.kind === 'boulder' ? 0.09 : 0.14));
      const arcH = pr.kind === 'boulder' ? 160 : pr.kind === 'bolt' ? 44 : 112;
      const px = battleToWorldX(pr.startX + (pr.targetX - pr.startX) * prevT);
      const pz = battleToWorldZ(pr.startY + (pr.targetY - pr.startY) * prevT);
      const py = this.heightAt(px, pz) + Math.sin(prevT * Math.PI) * arcH * WORLD_SCALE * 0.62 + 0.9;

      if (pr.kind !== 'boulder') {
        _v3.set(wx - px, wy - py, wz - pz);
        if (_v3.lengthSq() > 0.0001) {
          _v3.normalize();
          _q.setFromUnitVectors(_v3b.set(0, 1, 0), _v3);
          pv.group.quaternion.copy(_q);
        }
      } else {
        pv.group.rotation.x += 0.1; pv.group.rotation.z += 0.07;
        pv.trailMesh.position.set(px * 0.45 + wx * 0.55, py * 0.45 + wy * 0.55, pz * 0.45 + wz * 0.55);
        _v3.set(px - wx, py - wy, pz - wz);
        if (_v3.lengthSq() > 0.0001) {
          _v3.normalize();
          _q.setFromUnitVectors(_v3b.set(0, 1, 0), _v3);
          pv.trailMesh.quaternion.copy(_q);
        }
      }
    }
    for (const [id, pv] of this.projVisuals) {
      if (!activeProj.has(id)) {
        if (pv.kind === 'boulder') { this.spawnShockRing(pv.group.position.x, pv.group.position.z); this.scene.remove(pv.trailMesh); }
        else this.spawnStuckArrow(pv.group.position.x, pv.group.position.z, pv.factionColor);
        this.scene.remove(pv.group);
        this.projVisuals.delete(id);
      }
    }

    for (let i = this.stuckArrows.length - 1; i >= 0; i--) {
      const sa = this.stuckArrows[i];
      sa.age += 0.016;
      if (sa.age > 6.5) sa.mesh.position.y -= 0.018;
      if (sa.age > 7.8) { this.scene.remove(sa.mesh); this.stuckArrows.splice(i, 1); }
    }
    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const sr = this.shockRings[i];
      sr.age += 0.016;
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
    this.particlePoints.geometry.attributes.position.needsUpdate = true;
    this.particlePoints.geometry.attributes.color.needsUpdate = true;

    for (let i = this.orderPulses.length - 1; i >= 0; i--) {
      const op = this.orderPulses[i];
      op.age += 0.016;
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
    for (const d of this.disposables) { try { d.dispose(); } catch { /* ignore */ } }
    for (const sa of this.stuckArrows) { try { this.scene.remove(sa.mesh); } catch { /* ignore */ } }
    this.stuckArrows = [];
    for (const gd of this.groundDecals) { try { this.scene.remove(gd.mesh); } catch { /* ignore */ } }
    this.groundDecals = [];
    this.projVisuals.clear();
    for (const sr of this.shockRings) {
      try { sr.mesh.geometry.dispose(); (sr.mesh.material as THREE.Material).dispose(); } catch { /* ignore */ }
    }
    for (const op of this.orderPulses) {
      try { op.mesh.geometry.dispose(); (op.mesh.material as THREE.Material).dispose(); } catch { /* ignore */ }
    }
    void this.activeWeather;
    if (this.composer) { try { this.composer.dispose(); } catch { /* ignore */ } }
    this.envTarget.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    void this.prevParticleCount;
  }
}
