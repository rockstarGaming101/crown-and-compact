import { ActiveBattle, BattleUnit, GameState } from './types';
import { BATTLE_H, BATTLE_W, FORT_LEFT_X, FORT_RIGHT_X, NORTH_WALL_Y, WALL_Y } from './battleEngine';
import { UNIT_STATS } from './worldData';
import { getExtraSprite, getUnitDirectionalSprite } from './spriteEngine';
import {
  BATTLE_BACKDROP_ARID,
  BATTLE_BACKDROP_SIEGE,
  BATTLE_BACKDROP_TEMPERATE,
} from './medieval2Data';

export interface BattleCamera {
  zoom: number;
  panX: number; // world offset -400..400
  panY: number; // world offset -240..240
}

// Preload painted AoE2:DE-quality battlefield backdrops
const backdropCache = new Map<string, HTMLImageElement>();
function getBackdropImage(url: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let img = backdropCache.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    backdropCache.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

const DEFAULT_CAM: BattleCamera = { zoom: 1, panX: 0, panY: 0 };

export function battleToScreen(
  bx: number,
  by: number,
  bz: number,
  w: number,
  h: number,
  cam: BattleCamera = DEFAULT_CAM
) {
  const padX = w * 0.03;
  const uw = w - padX * 2;
  const topY = h * 0.1;
  const uh = h * 0.8;
  const nx = bx / BATTLE_W;
  const ny = by / BATTLE_H;
  const taper = 0.86 + ny * 0.18;
  const baseX = w * 0.5 + (nx - 0.5) * uw * taper;
  const baseY = topY + ny * uh - bz * (uh / 780);
  return {
    sx: w * 0.5 + (baseX - w * 0.5 - cam.panX) * cam.zoom,
    sy: h * 0.5 + (baseY - h * 0.5 - cam.panY) * cam.zoom,
    scale: taper * cam.zoom * Math.min(1.22, Math.max(0.65, w / 1180)),
  };
}

export function screenToBattle(
  sx: number,
  sy: number,
  w: number,
  h: number,
  cam: BattleCamera = DEFAULT_CAM
) {
  const ux = (sx - w * 0.5) / cam.zoom + w * 0.5 + cam.panX;
  const uy = (sy - h * 0.5) / cam.zoom + h * 0.5 + cam.panY;
  const padX = w * 0.03;
  const uw = w - padX * 2;
  const topY = h * 0.1;
  const uh = h * 0.8;
  const ny = Math.max(0.05, Math.min(0.95, (uy - topY) / uh));
  const taper = 0.86 + ny * 0.18;
  const nx = Math.max(0.03, Math.min(0.97, 0.5 + (ux - w * 0.5) / (uw * taper)));
  return { bx: nx * BATTLE_W, by: ny * BATTLE_H };
}

function getFormationOffsets(
  formation: BattleUnit['formation'],
  count: number,
  role: BattleUnit['role'],
  facingRad: number
) {
  const local: Array<{ fx: number; ry: number }> = [];
  if (role === 'siege') return [{ ox: 0, oy: 0 }];

  // Local coords: fx = forward along facing (+front, -rear), ry = lateral across frontage
  if (formation === 'wedge') {
    let idx = 0, row = 0;
    while (idx < count) {
      const inRow = row + 1;
      for (let c = 0; c < inRow && idx < count; c++) {
        local.push({ fx: (1 - row) * 16, ry: (c - (inRow - 1) * 0.5) * 18 });
        idx++;
      }
      row++;
    }
  } else if (formation === 'square') {
    const side = Math.ceil(Math.sqrt(count));
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / side), c = i % side;
      local.push({ fx: (c - (side - 1) * 0.5) * 16, ry: (r - (side - 1) * 0.5) * 15 });
    }
  } else if (formation === 'loose') {
    const cols = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols), c = i % cols;
      local.push({ fx: (r - 0.5) * 20, ry: (c - (cols - 1) * 0.5) * 24 + (r % 2) * 8 });
    }
  } else {
    // Classic 2-rank battle line facing cleanly along facingRad!
    const cols = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols), c = i % cols;
      local.push({ fx: (0.5 - r) * 16, ry: (c - (cols - 1) * 0.5) * 17 });
    }
  }

  // Rotate every soldier slot into true 8-directional world space (isometric Y squash happens on screen projection)
  const cosF = Math.cos(facingRad);
  const sinF = Math.sin(facingRad);
  return local.map(({ fx, ry }) => ({
    ox: fx * cosF - ry * sinF,
    oy: fx * sinF + ry * cosF,
  }));
}

/**
 * Renders a TRUE 8-directional faction-recolored AoE2:DE turnaround sprite with vector-aligned
 * per-class kinetic animations (march stride shear, gallop bounce, sword slash arc, lance glint,
 * pike thrust, bow draw/release recoil, trebuchet kick, dust trails, and hit flash).
 */
function drawDetailedSoldier(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  u: BattleUnit,
  color: string,
  accent: string,
  _culture: ActiveBattle['culture'],
  facingRad: number,
  time: number,
  idx: number,
  sc: number
) {
  const s = UNIT_STATS[u.type] ?? UNIT_STATS.spear_militia;
  const dirPack = getUnitDirectionalSprite(u.role, facingRad, u.factionId, color);
  const cosF = Math.cos(facingRad);
  const sinF = Math.sin(facingRad);

  const hitElapsed = time - u.lastHitTime;
  const hitFlash = hitElapsed >= 0 && hitElapsed < 0.14;
  const hitRecoil = hitElapsed >= 0 && hitElapsed < 0.22 ? (1 - hitElapsed / 0.22) * 4.8 * sc : 0;
  const isMoving = Math.hypot(u.targetX - u.x, u.targetY - u.y) > 12;
  const strideHz = u.role === 'cavalry' || u.role === 'horse_archer' ? 12.8 : 9.4;
  const phase = time * strideHz + idx * 1.37 + u.animSeed * 6.2;

  // Motion deltas along TRUE 8-directional facing vector (cosF, sinF)
  let offsetX = -cosF * hitRecoil;
  let offsetY = -sinF * hitRecoil * 0.6;
  let rot = 0;
  let shearX = 0;
  let scaleX = 1;
  let scaleY = 1;

  const attackingMelee = u.attackCooldown > 0.4 && u.role !== 'missile' && u.role !== 'horse_archer' && u.role !== 'siege';
  const missileJustFired = (u.role === 'missile' || u.role === 'horse_archer') && u.attackCooldown > (s.weapon === 'crossbow' ? 1.82 : 1.24);
  const missileDrawing = (u.role === 'missile' || u.role === 'horse_archer') && u.attackCooldown > 0.18 && u.attackCooldown <= 0.72;
  const siegeJustFired = u.role === 'siege' && u.attackCooldown > 2.85;

  if (u.role === 'infantry') {
    if (isMoving) {
      const step = Math.sin(phase);
      offsetY += -Math.abs(step) * 3.8 * sc;
      shearX = step * 0.085;
      rot = step * 0.055;
      scaleY = 1 - Math.abs(step) * 0.04;
    } else {
      offsetY += Math.sin(time * 2.5 + idx) * 0.55 * sc;
    }
    if (u.shieldWall) {
      scaleY *= 0.92;
      scaleX *= 1.06;
      offsetY += 1.2 * sc;
    }
    if (attackingMelee) {
      const lunge = Math.sin(time * 23 + idx * 1.7);
      const fwd = Math.max(0, lunge) * 7.2 * sc;
      offsetX += cosF * fwd;
      offsetY += sinF * fwd * 0.6;
      shearX += lunge * 0.14;
      rot += lunge * 0.1;
    }
  } else if (u.role === 'polearm') {
    if (isMoving) {
      const step = Math.sin(phase * 0.92);
      offsetY += -Math.abs(step) * 3.0 * sc;
      shearX = step * 0.065;
    }
    if (u.shieldWall) {
      scaleY *= 0.92;
      scaleX *= 1.05;
      offsetY += 1.5 * sc;
    }
    if (attackingMelee) {
      const thrust = Math.max(0, Math.sin(time * 20 + idx * 1.5));
      offsetX += cosF * thrust * 8.6 * sc;
      offsetY += sinF * thrust * 5.2 * sc;
      shearX += thrust * 0.12;
    }
  } else if (u.role === 'missile') {
    if (isMoving) {
      const step = Math.sin(phase);
      offsetY += -Math.abs(step) * 3.0 * sc;
      shearX = step * 0.07;
    }
    if (missileDrawing) {
      scaleX = 0.94;
      scaleY = 1.03;
      shearX -= 0.08 * Math.sign(cosF || 1);
    } else if (missileJustFired) {
      offsetX -= cosF * 2.8 * sc;
      offsetY -= sinF * 1.5 * sc;
      scaleX = 1.05;
      shearX += 0.08 * Math.sign(cosF || 1);
    }
  } else if (u.role === 'cavalry') {
    if (isMoving || u.charging) {
      const gallop = Math.sin(phase);
      offsetY += -Math.abs(gallop) * (u.charging ? 6.4 : 4.5) * sc;
      rot = gallop * 0.085;
      shearX = gallop * (u.charging ? 0.11 : 0.07);
      scaleY = 1 + Math.abs(gallop) * 0.055;
      scaleX = 1 - Math.abs(gallop) * 0.025;
    } else {
      offsetY += Math.sin(time * 2.7 + idx) * 0.8 * sc;
    }
    if (attackingMelee) {
      const strike = Math.max(0, Math.sin(time * 18 + idx * 1.4));
      offsetX += cosF * strike * 7.8 * sc;
      offsetY += sinF * strike * 4.5 * sc;
      rot += strike * 0.06;
    }
  } else if (u.role === 'horse_archer') {
    if (isMoving) {
      const canter = Math.sin(phase * 1.08);
      offsetY += -Math.abs(canter) * 4.8 * sc;
      rot = canter * 0.07;
      shearX = canter * 0.07;
    } else {
      offsetY += Math.sin(time * 2.8 + idx) * 0.7 * sc;
    }
    if (missileJustFired) {
      offsetX -= cosF * 2.8 * sc;
      shearX -= 0.1;
    } else if (missileDrawing) {
      scaleY = 1.04;
    }
  } else if (u.role === 'siege') {
    if (siegeJustFired) {
      const kick = Math.sin((u.attackCooldown - 2.85) * 16);
      offsetX -= cosF * Math.abs(kick) * 5.0 * sc;
      scaleY = 0.92 + Math.abs(kick) * 0.05;
      scaleX = 1.07;
    }
  }

  // Grounded soft ambient-occlusion contact shadow beneath boots/hooves
  const shadowRx = (u.role === 'siege' ? 38 : u.role === 'cavalry' || u.role === 'horse_archer' ? 18 : 10) * sc;
  const shadowRy = (u.role === 'siege' ? 13 : u.role === 'cavalry' || u.role === 'horse_archer' ? 6.5 : 3.8) * sc;
  ctx.fillStyle = 'rgba(10, 12, 8, 0.44)';
  ctx.beginPath();
  ctx.ellipse(x + 2 * sc, y + 1.5 * sc, shadowRx, shadowRy, 0, 0, Math.PI * 2);
  ctx.fill();

  // Dynamic hoof & boot dust puffs kicked BEHIND the true 8-directional travel vector!
  if ((u.role === 'cavalry' || u.role === 'horse_archer' || u.charging) && (isMoving || u.charging)) {
    if ((idx + Math.floor(time * 10)) % 2 === 0) {
      ctx.fillStyle = u.charging ? 'rgba(222, 200, 158, 0.38)' : 'rgba(210, 194, 156, 0.24)';
      ctx.beginPath();
      ctx.arc(
        x - cosF * (13 + (idx % 3) * 3) * sc,
        y - sinF * 7 * sc + 1 * sc,
        (3.2 + u.animSeed * 2.2) * sc,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  const targetH =
    u.role === 'siege'
      ? 86 * sc
      : u.role === 'cavalry'
      ? 52 * sc
      : u.role === 'horse_archer'
      ? 48 * sc
      : u.role === 'polearm'
      ? 39 * sc
      : u.role === 'missile'
      ? 36 * sc
      : 38 * sc;

  if (dirPack) {
    const { sprite, flipX } = dirPack;
    const drawH = targetH;
    const drawW = drawH * sprite.aspect;

    ctx.save();
    ctx.translate(x + offsetX, y + offsetY);
    if (u.routing) {
      ctx.translate(Math.sin(time * 26 + idx) * 1.3 * sc, 0);
    }
    ctx.transform(1, 0, shearX, 1, 0, 0);
    ctx.scale(flipX * scaleX, scaleY);
    ctx.rotate(rot);

    // Draw true 8-directional faction-colored sprite anchored sharply at feet/hooves!
    ctx.drawImage(sprite.canvas, -drawW * 0.5, -drawH + 2 * sc, drawW, drawH);

    // Crisp warm-ivory hit-flash silhouette overlay on impact
    if (hitFlash) {
      ctx.globalAlpha = 0.65;
      ctx.drawImage(sprite.flashCanvas, -drawW * 0.5, -drawH + 2 * sc, drawW, drawH);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y - 11 * sc, 6 * sc, 11 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dedicated 8-directional kinetic combat VFX aligned cleanly to facingRad!
  if (u.role === 'infantry' && attackingMelee && Math.sin(time * 23 + idx * 1.7) > 0.3) {
    ctx.save();
    ctx.strokeStyle = 'rgba(248, 252, 255, 0.88)';
    ctx.lineWidth = 2.1 * sc;
    ctx.beginPath();
    ctx.arc(x + cosF * 9 * sc, y - 17 * sc + sinF * 6 * sc, 13 * sc, facingRad - 0.85, facingRad + 0.85);
    ctx.stroke();
    ctx.restore();
  } else if (u.role === 'polearm' && attackingMelee && Math.sin(time * 20 + idx * 1.5) > 0.48) {
    ctx.save();
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(x + cosF * 22 * sc, y - 18 * sc + sinF * 12 * sc, 3.4 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (u.role === 'cavalry' && (u.charging || (attackingMelee && Math.sin(time * 18 + idx) > 0.5))) {
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.1 * sc;
    ctx.beginPath();
    ctx.moveTo(x + cosF * 14 * sc, y - 22 * sc + sinF * 9 * sc);
    ctx.lineTo(x + cosF * 34 * sc, y - 22 * sc + sinF * 20 * sc);
    ctx.stroke();
    ctx.restore();
  } else if (u.role === 'siege' && siegeJustFired) {
    ctx.save();
    ctx.fillStyle = 'rgba(235, 224, 200, 0.48)';
    ctx.beginPath();
    ctx.arc(x + cosF * 8 * sc, y - 62 * sc, 15 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawSiegeFortifications(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: GameState,
  battle: ActiveBattle,
  time: number,
  cam: BattleCamera
) {
  if (!battle.isSiege || !battle.wallSections) return;

  const defFaction = state.factions[battle.defenderFactionId];
  const isIslamic = battle.culture === 'islamic';
  const stoneFront = isIslamic ? '#b59360' : '#857d6e';
  const stoneDark = isIslamic ? '#644f32' : '#433e36';

  // Town Square Capture Point
  if (battle.townSquare) {
    const sq = battle.townSquare;
    const c = battleToScreen(sq.x, sq.y, 0, w, h, cam);
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    ctx.save();
    ctx.strokeStyle = sq.heldBy === 'attacker' ? '#ef4444' : sq.heldBy === 'contested' ? '#f59e0b' : '#f2cf78';
    ctx.lineWidth = 3 * Math.min(1.4, cam.zoom);
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.ellipse(c.sx, c.sy, sq.radius * c.scale * 0.78, sq.radius * c.scale * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = `rgba(242, 207, 120, ${0.1 + pulse * 0.1})`;
    ctx.fill();

    // Central Town Square Banner Pole
    ctx.strokeStyle = '#2d2218'; ctx.lineWidth = 2.6 * c.scale;
    ctx.beginPath(); ctx.moveTo(c.sx, c.sy); ctx.lineTo(c.sx, c.sy - 48 * c.scale); ctx.stroke();
    ctx.fillStyle = defFaction.color;
    ctx.fillRect(c.sx, c.sy - 47 * c.scale, 18 * c.scale, 11 * c.scale);
    ctx.strokeStyle = defFaction.accentColor; ctx.lineWidth = 1; ctx.strokeRect(c.sx, c.sy - 47 * c.scale, 18 * c.scale, 11 * c.scale);

    // Capture progress bar
    ctx.fillStyle = 'rgba(14,12,10,0.88)'; ctx.fillRect(c.sx - 38, c.sy - 62 * c.scale, 76, 13);
    ctx.fillStyle = '#f2cf78'; ctx.fillRect(c.sx - 37, c.sy - 61 * c.scale, 74 * (sq.captureProgress / 100), 11);
    ctx.fillStyle = '#f6ecd6'; ctx.font = '700 8.5px Manrope, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(sq.captureProgress > 0 ? `SQUARE ${Math.round(sq.captureProgress)}%` : 'TOWN SQUARE', c.sx, c.sy - 66 * c.scale);
    ctx.restore();
  }

  // Real HD Painted AoE2:DE Stone Curtain Walls, Twin-Tower Gatehouse & Round Watchtower Bastions!
  const wallSprite = getExtraSprite('wall_segment');
  const gateSprite = getExtraSprite('gatehouse');
  const towerSprite = getExtraSprite('wall_tower');

  for (const ws of battle.wallSections) {
    const midX = (ws.x1 + ws.x2) * 0.5;
    const pm = battleToScreen(midX, WALL_Y, 0, w, h, cam);

    if (ws.hp <= 0) {
      // Smoking rubble breach matching stone palette
      ctx.fillStyle = 'rgba(62, 54, 44, 0.85)';
      ctx.beginPath();
      ctx.ellipse(pm.sx, pm.sy, 32 * pm.scale, 28 * pm.scale, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const rx = pm.sx + Math.sin(i * 2.4) * 20 * pm.scale;
        const ry = pm.sy + Math.cos(i * 3.1) * 18 * pm.scale;
        ctx.fillStyle = i % 2 === 0 ? '#8c8373' : '#4a4337';
        ctx.fillRect(rx - 5 * pm.scale, ry - 4 * pm.scale, 10 * pm.scale, 6 * pm.scale);
      }
      for (let k = 0; k < 3; k++) {
        const drift = ((time * 18 + k * 28) % 80) * pm.scale;
        ctx.fillStyle = `rgba(38, 34, 30, ${0.34 * (1 - drift / (80 * pm.scale))})`;
        ctx.beginPath();
        ctx.arc(pm.sx - drift * 0.25, pm.sy - drift * 0.65, (10 + k * 5) * pm.scale, 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    // Soft cast shadow on left approach grass
    ctx.fillStyle = 'rgba(10, 12, 8, 0.42)';
    ctx.beginPath();
    ctx.ellipse(pm.sx - 18 * pm.scale, pm.sy + 12 * pm.scale, 36 * pm.scale, 32 * pm.scale, 0, 0, Math.PI * 2);
    ctx.fill();

    if (ws.isGate && gateSprite) {
      const gh = 138 * pm.scale;
      const gw = gh * gateSprite.aspect;
      ctx.drawImage(gateSprite.canvas, pm.sx - gw * 0.5, pm.sy - gh + 44 * pm.scale, gw, gh);
    } else if (!ws.isGate && wallSprite) {
      const wh = 122 * pm.scale;
      const ww = wh * wallSprite.aspect;
      ctx.drawImage(wallSprite.canvas, pm.sx - ww * 0.5, pm.sy - wh + 38 * pm.scale, ww, wh);
    } else {
      ctx.fillStyle = stoneFront;
      ctx.fillRect(pm.sx - 18 * pm.scale, pm.sy - 60 * pm.scale, 36 * pm.scale, 70 * pm.scale);
      ctx.strokeStyle = stoneDark; ctx.strokeRect(pm.sx - 18 * pm.scale, pm.sy - 60 * pm.scale, 36 * pm.scale, 70 * pm.scale);
    }

    if (ws.isGate) {
      const wave = Math.sin(time * 5) * 2;
      ctx.strokeStyle = '#241a12'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(pm.sx, pm.sy - 72 * pm.scale); ctx.lineTo(pm.sx, pm.sy - 102 * pm.scale); ctx.stroke();
      ctx.fillStyle = defFaction.color;
      ctx.beginPath();
      ctx.moveTo(pm.sx, pm.sy - 101 * pm.scale);
      ctx.lineTo(pm.sx + 18 * pm.scale, pm.sy - 96 * pm.scale + wave);
      ctx.lineTo(pm.sx, pm.sy - 89 * pm.scale);
      ctx.closePath(); ctx.fill();
    }

    if (ws.hp < ws.maxHp) {
      const my = pm.sy - (ws.isGate ? 96 : 82) * pm.scale;
      ctx.fillStyle = 'rgba(14,12,10,0.9)'; ctx.fillRect(pm.sx - 22, my, 44, 6);
      ctx.fillStyle = ws.isGate ? '#f59e0b' : '#cbd5e1'; ctx.fillRect(pm.sx - 21, my + 1, 42 * (ws.hp / ws.maxHp), 4);
    }
  }

  // Round Stone Watchtower Bastions with Rooftop Braziers!
  if (battle.towers) {
    for (const tw of battle.towers) {
      const p = battleToScreen(tw.x, tw.y, 0, w, h, cam);
      if (towerSprite) {
        const th = 128 * p.scale;
        const twW = th * towerSprite.aspect;
        ctx.fillStyle = 'rgba(10, 12, 8, 0.38)';
        ctx.beginPath(); ctx.ellipse(p.sx - 10 * p.scale, p.sy + 10 * p.scale, twW * 0.44, 16 * p.scale, 0, 0, Math.PI * 2); ctx.fill();
        ctx.drawImage(towerSprite.canvas, p.sx - twW * 0.5, p.sy - th + 32 * p.scale, twW, th);
      }
      const flick = Math.sin(time * 14 + tw.id * 3) * 1.4;
      const glow = ctx.createRadialGradient(p.sx, p.sy - 80 * p.scale, 1, p.sx, p.sy - 80 * p.scale, 22 * p.scale);
      glow.addColorStop(0, 'rgba(255, 200, 75, 0.55)');
      glow.addColorStop(1, 'rgba(255, 120, 20, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.sx, p.sy - 80 * p.scale + flick * 0.2, 22 * p.scale, 0, Math.PI * 2); ctx.fill();
    }
  }

  // HD Painted Timber Battering Ram rolling & slamming into the Gatehouse!
  if (battle.siegeRam && battle.siegeRam.active) {
    const rp = battleToScreen(battle.siegeRam.x, battle.siegeRam.y, 0, w, h, cam);
    const ramSprite = getExtraSprite('battle_ram');
    const atGate = battle.siegeRam.y <= WALL_Y + 52;
    const thrust = atGate ? Math.sin(time * 7.2) * 7 * rp.scale : 0;
    ctx.fillStyle = 'rgba(10,12,10,0.52)';
    ctx.beginPath(); ctx.ellipse(rp.sx + thrust * 0.5 + 2, rp.sy + 4, 38 * rp.scale, 13 * rp.scale, 0, 0, Math.PI * 2); ctx.fill();
    if (ramSprite) {
      const rh = 68 * rp.scale;
      const rw = rh * ramSprite.aspect;
      ctx.drawImage(ramSprite.canvas, rp.sx - rw * 0.5 + thrust, rp.sy - rh + 12 * rp.scale, rw, rh);
    } else {
      ctx.fillStyle = '#523720';
      ctx.fillRect(rp.sx - 23 * rp.scale + thrust, rp.sy - 15 * rp.scale, 46 * rp.scale, 15 * rp.scale);
    }
  }
}

export function renderTacticalBattle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: GameState,
  battle: ActiveBattle,
  time: number,
  cam: BattleCamera = DEFAULT_CAM
) {
  const shake = battle.screenShake ?? 0;
  const sxOff = shake > 0.2 ? (Math.sin(time * 95) * shake) : 0;
  const syOff = shake > 0.2 ? (Math.cos(time * 82) * shake * 0.7) : 0;
  ctx.save();
  ctx.translate(sxOff, syOff);

  const isArid = battle.biome === 'arid';
  const bgUrl = battle.isSiege
    ? BATTLE_BACKDROP_SIEGE
    : isArid
    ? BATTLE_BACKDROP_ARID
    : BATTLE_BACKDROP_TEMPERATE;
  const img = getBackdropImage(bgUrl);

  // 1. Real Painted AoE2:DE Battlefield Backdrop (covers viewport with subtle camera parallax!)
  if (img) {
    const coverScale = Math.max(w / img.naturalWidth, h / img.naturalHeight) * (1.04 + (cam.zoom - 1) * 0.25);
    const dw = img.naturalWidth * coverScale;
    const dh = img.naturalHeight * coverScale;
    const ox = (w - dw) * 0.5 - cam.panX * 0.28;
    const oy = (h - dh) * 0.5 - cam.panY * 0.28;
    ctx.drawImage(img, ox, oy, dw, dh);
    // Subtle dark-warm atmospheric grounding scrim so soldiers pop with crisp Total War clarity
    ctx.fillStyle = isArid ? 'rgba(34, 24, 14, 0.14)' : 'rgba(18, 22, 16, 0.16)';
    ctx.fillRect(0, 0, w, h);
  } else {
    const turf = ctx.createLinearGradient(0, 0, 0, h);
    if (isArid) { turf.addColorStop(0, '#9c8256'); turf.addColorStop(1, '#6f5935'); }
    else { turf.addColorStop(0, '#506b36'); turf.addColorStop(1, '#314420'); }
    ctx.fillStyle = turf; ctx.fillRect(0, 0, w, h);
  }

  // 2. Terrain features (subtle sunlit high-ground & crisp oak groves)
  for (const f of battle.features) {
    const c = battleToScreen(f.x, f.y, 0, w, h, cam);
    if (f.kind === 'hill') {
      const hg = ctx.createRadialGradient(c.sx, c.sy, 8, c.sx, c.sy, f.rx * c.scale * 0.72);
      hg.addColorStop(0, 'rgba(255, 240, 190, 0.14)');
      hg.addColorStop(1, 'rgba(255, 240, 190, 0)');
      ctx.fillStyle = hg;
      ctx.beginPath(); ctx.ellipse(c.sx, c.sy, f.rx * c.scale * 0.72, f.ry * c.scale * 0.52, 0, 0, Math.PI * 2); ctx.fill();
    } else if (f.kind === 'forest') {
      const oak = getExtraSprite('tree_oak');
      ctx.fillStyle = 'rgba(12, 18, 10, 0.28)';
      ctx.beginPath(); ctx.ellipse(c.sx + 4, c.sy + 3, f.rx * c.scale * 0.62, f.ry * c.scale * 0.44, 0, 0, Math.PI * 2); ctx.fill();
      for (let t = 0; t < 4; t++) {
        const ang = (t / 4) * Math.PI * 2 + 0.5;
        const tx = c.sx + Math.cos(ang) * f.rx * c.scale * 0.38;
        const ty = c.sy + Math.sin(ang) * f.ry * c.scale * 0.3;
        if (oak) {
          const oh = (54 + (t % 2) * 10) * c.scale;
          const ow = oh * oak.aspect;
          ctx.drawImage(oak.canvas, tx - ow * 0.5, ty - oh + 8 * c.scale, ow, oh);
        }
      }
    }
  }

  // 3. Battle ground decals (craters, fallen shields, spent arrows)
  for (const d of battle.decals) {
    const p = battleToScreen(d.x, d.y, 0, w, h, cam);
    ctx.fillStyle = d.color;
    if (d.kind === 'crater') {
      ctx.beginPath(); ctx.ellipse(p.sx, p.sy, d.size * p.scale, d.size * 0.45 * p.scale, 0, 0, Math.PI * 2); ctx.fill();
    } else if (d.kind === 'arrow_stuck') {
      ctx.strokeStyle = 'rgba(235, 222, 190, 0.65)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(p.sx, p.sy); ctx.lineTo(p.sx + 5, p.sy - 7); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.ellipse(p.sx, p.sy, 5.5 * p.scale, 2.4 * p.scale, d.angle, 0, Math.PI * 2); ctx.fill();
    }
  }

  // 4. Full Total War Siege Fortifications
  drawSiegeFortifications(ctx, w, h, state, battle, time, cam);

  // 5. Move order arrows for selected regiments
  for (const sid of battle.selectedUnitIds) {
    const sel = battle.units.find((u) => u.id === sid && u.men > 0);
    if (!sel) continue;
    const p1 = battleToScreen(sel.x, sel.y, 0, w, h, cam);
    if (Math.hypot(sel.targetX - sel.x, sel.targetY - sel.y) > 22) {
      const p2 = battleToScreen(sel.targetX, sel.targetY, 0, w, h, cam);
      ctx.save();
      ctx.strokeStyle = '#f5d276';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -time * 28;
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
      ctx.fillStyle = '#f5d276';
      ctx.beginPath(); ctx.arc(p2.sx, p2.sy, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  // 6. Depth-sorted animated regiments with Total War heraldic banners!
  const sorted = [...battle.units].filter((u) => u.men > 0).sort((a, b) => a.y - b.y);
  for (const u of sorted) {
    const p = battleToScreen(u.x, u.y, 0, w, h, cam);
    const faction = state.factions[u.factionId];
    const selected = battle.selectedUnitIds.includes(u.id);
    const frac = u.men / Math.max(1, u.maxMen);
    const cosF = Math.cos(u.facing);
    const sinF = Math.sin(u.facing);

    ctx.save();
    if (u.concealed) ctx.globalAlpha = u.side === battle.playerSide ? 0.85 : 0.38;

    if (selected) {
      // Total War elliptical selection ring + sharp 8-directional golden facing chevron!
      ctx.strokeStyle = '#f5d276'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(p.sx, p.sy, 56 * p.scale, 26 * p.scale, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(245, 210, 118, 0.1)';
      ctx.fill();

      const chevDist = 48 * p.scale;
      const cx = p.sx + cosF * chevDist;
      const cy = p.sy + sinF * chevDist * 0.52;
      const perpX = -sinF;
      const perpY = cosF * 0.52;
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.moveTo(cx + cosF * 10 * p.scale, cy + sinF * 5.2 * p.scale);
      ctx.lineTo(cx - cosF * 3 * p.scale + perpX * 8 * p.scale, cy - sinF * 1.5 * p.scale + perpY * 8 * p.scale);
      ctx.lineTo(cx - cosF * 3 * p.scale - perpX * 8 * p.scale, cy - sinF * 1.5 * p.scale - perpY * 8 * p.scale);
      ctx.closePath();
      ctx.fill();
    }
    if (u.formation === 'square') {
      ctx.strokeStyle = 'rgba(235, 240, 245, 0.72)'; ctx.lineWidth = 1.8;
      ctx.strokeRect(p.sx - 38 * p.scale, p.sy - 20 * p.scale, 76 * p.scale, 40 * p.scale);
    }

    const spriteCount =
      u.role === 'siege'
        ? 1
        : u.role === 'cavalry' || u.role === 'horse_archer'
        ? Math.max(2, Math.round(6 * frac))
        : Math.max(3, Math.round(10 * frac));
    // True 8-direction rotated formation offsets, sorted back-to-front in screen Y!
    const offsets = getFormationOffsets(u.formation, spriteCount, u.role, u.facing).sort((a, b) => a.oy - b.oy);
    offsets.forEach((off, idx) => {
      drawDetailedSoldier(
        ctx,
        p.sx + off.ox * p.scale,
        p.sy + off.oy * p.scale * 0.68,
        u,
        faction.color,
        faction.accentColor,
        faction.culture,
        u.facing,
        time,
        idx,
        p.scale
      );
    });

    // Sleek Total War heraldic standard offset cleanly beside the regiment
    const poleX = p.sx - 28 * p.scale;
    const poleY = p.sy - 6 * p.scale;
    const poleH = (u.role === 'siege' ? 68 : 44) * p.scale;
    const wave = Math.sin(time * 5.2 + u.animSeed * 6) * 2.0;
    ctx.strokeStyle = '#1c150f'; ctx.lineWidth = 2 * p.scale;
    ctx.beginPath(); ctx.moveTo(poleX, poleY); ctx.lineTo(poleX, poleY - poleH); ctx.stroke();
    ctx.fillStyle = u.routing ? '#991b1b' : faction.color;
    ctx.beginPath();
    ctx.moveTo(poleX, poleY - poleH + 1);
    ctx.lineTo(poleX + 16 * p.scale, poleY - poleH + 4 + wave);
    ctx.lineTo(poleX + 12 * p.scale, poleY - poleH + 9 + wave * 0.7);
    ctx.lineTo(poleX + 16 * p.scale, poleY - poleH + 13 + wave);
    ctx.lineTo(poleX, poleY - poleH + 12);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = faction.accentColor; ctx.lineWidth = 0.8; ctx.stroke();

    // Compact strength & morale card above standard (clean, never blocks sprites!)
    const bw = 42 * p.scale;
    const by = poleY - poleH - 11;
    ctx.fillStyle = 'rgba(14, 12, 10, 0.88)'; ctx.fillRect(poleX - bw * 0.5 + 7 * p.scale, by, bw, 8.5);
    ctx.fillStyle = faction.color; ctx.fillRect(poleX - bw * 0.5 + 7 * p.scale + 1, by + 1, (bw - 2) * frac, 3.5);
    ctx.fillStyle = u.routing ? '#ef4444' : '#f0cb72';
    ctx.fillRect(poleX - bw * 0.5 + 7 * p.scale + 1, by + 5.2, (bw - 2) * (u.morale / Math.max(1, u.maxMorale)), 2);
    ctx.fillStyle = '#f6ecd6';
    ctx.font = `700 ${Math.round(8.8 * p.scale)}px Manrope, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(u.routing ? 'ROUT' : `${Math.round(u.men)}`, poleX + 7 * p.scale, by - 2);
    ctx.restore();
  }

  // 7. Projectiles with blazing fire tails & arrow arcs
  for (const pr of battle.projectiles) {
    const p = battleToScreen(pr.x, pr.y, pr.z, w, h, cam);
    if (pr.kind === 'boulder') {
      const glow = ctx.createRadialGradient(p.sx, p.sy, 1, p.sx, p.sy, 18 * p.scale);
      glow.addColorStop(0, 'rgba(255, 220, 120, 0.95)');
      glow.addColorStop(0.5, 'rgba(245, 130, 20, 0.55)');
      glow.addColorStop(1, 'rgba(245, 100, 10, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, 18 * p.scale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3f3830';
      ctx.beginPath(); ctx.arc(p.sx, p.sy, 5.2 * p.scale, 0, Math.PI * 2); ctx.fill();
    } else {
      const pv = battleToScreen(
        pr.x - (pr.targetX - pr.startX) * 0.06,
        pr.y - (pr.targetY - pr.startY) * 0.06,
        Math.max(0, pr.z - 5),
        w,
        h,
        cam
      );
      if (pr.burning) {
        const fg = ctx.createRadialGradient(p.sx, p.sy, 1, p.sx, p.sy, 10 * p.scale);
        fg.addColorStop(0, 'rgba(255, 240, 150, 0.95)');
        fg.addColorStop(0.5, 'rgba(249, 115, 22, 0.65)');
        fg.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.arc(p.sx, p.sy, 10 * p.scale, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = pr.burning ? '#fde047' : pr.kind === 'bolt' ? '#e0f2fe' : '#fef3c7';
      ctx.lineWidth = pr.burning ? 2.4 : pr.kind === 'bolt' ? 2.2 : 1.5;
      ctx.beginPath(); ctx.moveTo(pv.sx, pv.sy); ctx.lineTo(p.sx, p.sy); ctx.stroke();
    }
  }

  // 8. Combat particles (dust, sparks, smoke, shockwave rings)
  for (const pt of battle.particles) {
    const p = battleToScreen(pt.x, pt.y, pt.z, w, h, cam);
    ctx.save(); ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    if (pt.kind === 'ring') {
      ctx.strokeStyle = pt.color; ctx.lineWidth = 2.6;
      const rad = pt.size + (1 - pt.life / pt.maxLife) * 34;
      ctx.beginPath(); ctx.ellipse(p.sx, p.sy, rad, rad * 0.45, 0, 0, Math.PI * 2); ctx.stroke();
    } else {
      ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(p.sx, p.sy, pt.size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // 8.5 Floating Total War battle event callouts (REAR CHARGE!, GATE FALLEN!, ROUTING!)
  if (battle.battleEvents && battle.battleEvents.length > 0) {
    for (const ev of battle.battleEvents) {
      const p = battleToScreen(ev.x, ev.y, 44, w, h, cam);
      const pr = ev.age / ev.maxAge;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - pr * pr);
      ctx.font = '800 13px Cinzel, Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0c0907';
      ctx.fillText(ev.text, p.sx + 1.5, p.sy - pr * 34 + 1.5);
      ctx.fillStyle = ev.color;
      ctx.fillText(ev.text, p.sx, p.sy - pr * 34);
      ctx.restore();
    }
  }

  // 8.8 Drifting ambient dust motes & soaring distant birds for living atmosphere
  ctx.save();
  for (let i = 0; i < 16; i++) {
    const mx = ((i * 197 + time * (18 + (i % 4) * 7)) % (w + 60)) - 30;
    const my = ((i * 113 + Math.sin(time * 0.9 + i) * 35) % (h * 0.85)) + h * 0.08;
    ctx.fillStyle = battle.isSiege && i % 3 === 0 ? 'rgba(255, 165, 65, 0.45)' : 'rgba(255, 244, 214, 0.22)';
    ctx.beginPath(); ctx.arc(mx, my, i % 3 === 0 ? 1.9 : 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(28, 22, 18, 0.52)';
  ctx.lineWidth = 1.4;
  for (let b = 0; b < 3; b++) {
    const bx = ((time * (26 + b * 6) + b * 240) % (w + 80)) - 40;
    const by = h * 0.14 + b * 26 + Math.sin(time * 1.4 + b * 2) * 14;
    const wing = Math.sin(time * 7 + b * 2.5) * 4;
    ctx.beginPath();
    ctx.moveTo(bx - 7, by + wing);
    ctx.quadraticCurveTo(bx - 3, by - 3, bx, by);
    ctx.quadraticCurveTo(bx + 3, by - 3, bx + 7, by + wing);
    ctx.stroke();
  }
  ctx.restore();

  // 8.9 Slowly drifting cloud shadows gliding over terrain for grounded AAA daylight depth
  ctx.save();
  for (let c = 0; c < 4; c++) {
    const cx = ((time * (14 + c * 3) + c * 420) % (w + 520)) - 260;
    const cy = h * (0.2 + c * 0.19) + Math.sin(time * 0.18 + c * 2.1) * 32;
    const cg = ctx.createRadialGradient(cx, cy, 30, cx, cy, 220);
    cg.addColorStop(0, 'rgba(10, 14, 10, 0.14)');
    cg.addColorStop(1, 'rgba(10, 14, 10, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 240, 110, -0.15, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 9. Cinematic golden-hour sun-ray shafts & vignette
  ctx.save();
  const sunGrad = ctx.createLinearGradient(0, 0, w * 0.55, h * 0.65);
  sunGrad.addColorStop(0, isArid ? 'rgba(255, 225, 165, 0.16)' : 'rgba(255, 240, 195, 0.12)');
  sunGrad.addColorStop(1, 'rgba(255, 230, 175, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, w, h);

  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(10, 10, 8, 0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  ctx.restore();
}

/** Live corner tactical radar minimap showing walls, forests, regiments, and selection. */
export function renderBattleMinimap(
  ctx: CanvasRenderingContext2D,
  mw: number,
  mh: number,
  state: GameState,
  battle: ActiveBattle,
  cam: BattleCamera
) {
  // Distinct map base tint
  const mapBg =
    battle.battleMapId === 'arid_oasis' ? '#8c6d42'
    : battle.battleMapId === 'forest_ambush' ? '#1f2e18'
    : battle.battleMapId === 'highland_pass' ? '#3a3d33'
    : battle.battleMapId === 'steppe_plains' ? '#6c6438'
    : battle.biome === 'arid' ? '#5e4c30'
    : '#2d3b22';
  ctx.fillStyle = mapBg;
  ctx.fillRect(0, 0, mw, mh);

  // Coastal sea strip
  if (battle.coastSide) {
    ctx.fillStyle = '#1f5e7a';
    const sw = mw * 0.22;
    ctx.fillRect(battle.coastSide === 'west' ? 0 : mw - sw, 0, sw, mh);
  }

  // Features
  for (const f of battle.features) {
    ctx.fillStyle = f.kind === 'forest' ? '#182811' : f.kind === 'rock' ? '#78716c' : 'rgba(220, 200, 150, 0.28)';
    ctx.beginPath();
    ctx.ellipse((f.x / BATTLE_W) * mw, (f.y / BATTLE_H) * mh, (f.rx / BATTLE_W) * mw, (f.ry / BATTLE_H) * mh, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // River, stone arch bridge & shallow fords
  if (battle.river) {
    const ry = (battle.river.y / BATTLE_H) * mh;
    const rh = Math.max(4, ((battle.river.halfWidth * 2) / BATTLE_H) * mh);
    ctx.fillStyle = '#2e7d9b';
    ctx.fillRect(0, ry - rh * 0.5, mw, rh);
    // Fords (sandy bars)
    ctx.fillStyle = '#c4a672';
    for (const fx of battle.river.fordXs) {
      const fpx = (fx / BATTLE_W) * mw;
      const fw = Math.max(5, ((battle.river.fordHalfW * 2) / BATTLE_W) * mw);
      ctx.fillRect(fpx - fw * 0.5, ry - rh * 0.5, fw, rh);
    }
    // Stone bridge
    const bpx = (battle.river.bridgeX / BATTLE_W) * mw;
    const bw = Math.max(7, ((battle.river.bridgeHalfW * 1.4) / BATTLE_W) * mw);
    ctx.fillStyle = '#e7e5e4';
    ctx.fillRect(bpx - bw * 0.5, ry - rh * 0.65, bw, rh * 1.3);
  }

  // Oasis pool
  if (battle.oasis) {
    ctx.fillStyle = '#2aa3a8';
    ctx.beginPath();
    ctx.arc((battle.oasis.x / BATTLE_W) * mw, (battle.oasis.y / BATTLE_H) * mh, Math.max(4, (battle.oasis.radius / BATTLE_W) * mw), 0, Math.PI * 2);
    ctx.fill();
  }

  // Enclosed 4-sided Square Walled Settlement on minimap
  if (battle.isSiege && battle.wallSections) {
    const lx = (FORT_LEFT_X / BATTLE_W) * mw;
    const rx = (FORT_RIGHT_X / BATTLE_W) * mw;
    const ny = (Math.max(40, NORTH_WALL_Y - 20) / BATTLE_H) * mh;
    const sy = (WALL_Y / BATTLE_H) * mh;
    // Courtyard fill
    ctx.fillStyle = battle.isCastleSiege ? 'rgba(130, 122, 108, 0.55)' : 'rgba(168, 152, 126, 0.55)';
    ctx.fillRect(lx, ny, rx - lx, sy - ny);
    // West, East, and North walls
    ctx.strokeStyle = '#d6d3d1';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(lx, sy);
    ctx.lineTo(lx, ny);
    ctx.lineTo(rx, ny);
    ctx.lineTo(rx, sy);
    ctx.stroke();
    // North postern gate door marker
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo((lx + rx) * 0.5 - 6, ny);
    ctx.lineTo((lx + rx) * 0.5 + 6, ny);
    ctx.stroke();
    // South destructible front walls & main gatehouse
    for (const ws of battle.wallSections) {
      if (ws.hp <= 0) continue;
      ctx.strokeStyle = ws.isGate ? '#f59e0b' : '#e7e5e4';
      ctx.lineWidth = ws.isGate ? 3.4 : 2.3;
      ctx.beginPath();
      ctx.moveTo((ws.x1 / BATTLE_W) * mw, sy);
      ctx.lineTo((ws.x2 / BATTLE_W) * mw, sy);
      ctx.stroke();
    }
    // Four corner bastion tower squares
    ctx.fillStyle = '#f5f5f4';
    for (const [cx, cy] of [[lx, ny], [rx, ny], [lx, sy], [rx, sy]]) {
      ctx.fillRect(cx - 2.6, cy - 2.6, 5.2, 5.2);
    }
    // Town square capture marker
    if (battle.townSquare) {
      ctx.fillStyle = '#eab308';
      ctx.beginPath();
      ctx.arc((battle.townSquare.x / BATTLE_W) * mw, (battle.townSquare.y / BATTLE_H) * mh, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Units
  for (const u of battle.units) {
    if (u.men <= 0) continue;
    const ux = (u.x / BATTLE_W) * mw;
    const uy = (u.y / BATTLE_H) * mh;
    const selected = battle.selectedUnitIds.includes(u.id);
    ctx.fillStyle = u.routing ? '#9ca3af' : state.factions[u.factionId].color;
    ctx.fillRect(ux - 2.5, uy - 2, 5, 4);
    if (selected) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(ux - 3.5, uy - 3, 7, 6);
    }
  }

  // Subtle camera indicator border when zoomed
  if (cam.zoom > 1.05) {
    ctx.strokeStyle = 'rgba(245, 215, 140, 0.7)';
    ctx.lineWidth = 1;
    const vw = mw / cam.zoom;
    const vh = mh / cam.zoom;
    const vx = (mw - vw) * 0.5 + (cam.panX / BATTLE_W) * mw;
    const vy = (mh - vh) * 0.5 + (cam.panY / BATTLE_H) * mh;
    ctx.strokeRect(vx, vy, vw, vh);
  }
}
