import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crown,
  Flame,
  SkipForward,
  Hand,
  Info,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minus,
  MoreVertical,
  MousePointer2,
  Music,
  Navigation,
  Orbit,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  Shield,
  SlidersHorizontal,
  Swords,
  Terminal,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { ActiveBattle, BattleFormation, GameState, SquadAiMode } from '../game/types';
import {
  advanceBattleToDeploy,
  applyArmyGroupPreset,
  applyArmyLayoutPreset,
  applyArmyStancePreset,
  ARMY_GROUP_PRESETS,
  ARMY_LAYOUT_PRESETS,
  ARMY_STANCE_PRESETS,
  assignSquad,
  BATTLE_H,
  BATTLE_W,
  buildSiegeEngine,
  canDeployStakes,
  clampToDeploymentZone,
  clearSquad,
  computeFatigueState,
  computeMoraleState,
  deployWoodenStakes,
  faceUnitsTowardEnemy,
  findNearestInfantryClimbPoint,
  FORMATION_INFO,
  getAvailableFormations,
  getIntactWallSectionAt,
  hasAnyBreachOrGateOpen,
  issueOrderAttackUnit,
  issueOrderChargeNearest,
  issueOrderClimbWall,
  issueOrderDisembarkWall,
  issueOrderEngageNearest,
  issueOrderRetreat,
  issueOrderStop,
  placeUnitsOnWalls,
  recallSquad,
  releaseSquadAiForUnits,
  rotateUnitsFacing,
  saveDefaultBattlePlan,
  setSquadAiControl,
  setUnitFireAtWill,
  setUnitFormation,
  setUnitGuardMode,
  setUnitSkirmishMode,
  SIEGE_ENGINE_COSTS,
  SiegeEngineKind,
  SQUAD_AI_INFO,
  startBattleFighting,
  stepTacticalBattle,
  toggleRunMode,
  triggerRally,
  WALL_Y,
} from '../game/battleEngine';
import { buildCommanderSpeech } from '../game/commanderSpeech';
import {
  Battle3DRenderer,
  battleToWorldX,
  battleToWorldZ,
  CameraPreset,
  createInitialCamera,
  RTSCameraState,
  worldToBattleX,
  worldToBattleY,
} from '../game/battle3DRenderer';
import { renderBattleMinimap } from '../game/battleRenderer';
import { UNIT_STATS } from '../game/worldData';
import { resolveBattleInstant } from '../game/simulation';
import { EVENT_ART_SIEGE, EVENT_ART_VICTORY } from '../game/medieval2Data';
import { sound } from '../game/audioEngine';

interface BattleViewProps {
  state: GameState;
  battle: ActiveBattle;
  onFinishBattle: () => void;
  onOpenCheats?: () => void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export const BattleView: React.FC<BattleViewProps> = ({
  state,
  battle,
  onFinishBattle,
  onOpenCheats,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Battle3DRenderer | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<RTSCameraState>(createInitialCamera(battle.isSiege));
  const keysRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{
    mode: 'none' | 'select' | 'pan' | 'orbit' | 'order_pending' | 'right_pending';
    pointerId: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    camX0: number;
    camZ0: number;
    az0: number;
    pol0: number;
  }>({
    mode: 'none',
    pointerId: -1,
    x0: 0,
    y0: 0,
    x1: 0,
    y1: 0,
    camX0: 0,
    camZ0: 0,
    az0: 0,
    pol0: 0.8,
  });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist0: number; ang0: number; camDist0: number; az0: number } | null>(null);
  const mouseHoverRef = useRef<{ x: number; y: number; inside: boolean; pointerType: string }>({
    x: 0,
    y: 0,
    inside: false,
    pointerType: 'mouse',
  });

  const [, setTick] = useState(0);
  const [muted, setMuted] = useState(sound.isMuted());
  const [musicMuted, setMusicMuted] = useState(sound.isMusicMuted());
  const [cardsOpen, setCardsOpen] = useState(true);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [camOpen, setCamOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [camPreset, setCamPreset] = useState<CameraPreset>('aoe4');
  const [mouseMode, setMouseMode] = useState<'pan' | 'order' | 'box' | 'orbit'>('pan');
  const [multiSelect, setMultiSelect] = useState(false);
  const [squadSaveMode, setSquadSaveMode] = useState(false);
  const [dragBoxUI, setDragBoxUI] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [siegeMsg, setSiegeMsg] = useState<string | null>(null);
  const [speechLineIdx, setSpeechLineIdx] = useState(0);
  const [speechPaused, setSpeechPaused] = useState(false);
  const [speechVoice, setSpeechVoice] = useState(true);
  const [speechProgress, setSpeechProgress] = useState(0);
  const speechLineIdxRef = useRef(0);
  const speechPausedRef = useRef(false);
  const speechElapsedRef = useRef(0);
  const speechActiveRef = useRef(false);
  const speechWasActiveRef = useRef(false);
  const speechLineCountRef = useRef(1);
  const [orderMsg, setOrderMsg] = useState<{ text: string; color: string } | null>(null);
  const orderMsgTimerRef = useRef<number | null>(null);

  const flashOrderMsg = (text: string, color = '#4ade80') => {
    setOrderMsg({ text, color });
    if (orderMsgTimerRef.current) window.clearTimeout(orderMsgTimerRef.current);
    orderMsgTimerRef.current = window.setTimeout(() => setOrderMsg(null), 1900);
  };

  const phase = battle.outcome
    ? 'fighting'
    : battle.battlePhase ?? (battle.playerSide !== null && battle.speechDismissed === false ? 'speech' : 'fighting');
  const showSetup = phase === 'setup' && battle.playerSide !== null && !battle.outcome;
  const showSpeech = phase === 'speech' && battle.playerSide !== null && !battle.outcome;
  const showDeploy = phase === 'deploy' && battle.playerSide !== null && !battle.outcome;
  const speech = showSpeech ? buildCommanderSpeech(state, battle) : null;
  const totalSpeechLines = speech ? speech.lines.length + 1 : 1; // +1 for dramatic final Battle Cry shot!
  speechLineIdxRef.current = speechLineIdx;
  speechPausedRef.current = speechPaused;
  speechActiveRef.current = showSpeech;
  speechLineCountRef.current = totalSpeechLines;

  const stopSpeechAudio = () => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Safe no-op when speech synthesis is unavailable
    }
  };

  const dismissCommanderSpeech = () => {
    stopSpeechAudio();
    advanceBattleToDeploy(battle);
    const z = battle.deploymentZone;
    if (z) {
      camRef.current.goalTargetX = battleToWorldX((z.minX + z.maxX) * 0.5);
      camRef.current.goalTargetZ = battleToWorldZ((z.minY + z.maxY) * 0.5);
      camRef.current.goalDistance = battle.isSiege ? 84 : 74;
      camRef.current.goalPolar = 0.62;
    } else {
      const init = createInitialCamera(battle.isSiege);
      Object.assign(camRef.current, {
        goalTargetX: init.goalTargetX,
        goalTargetZ: init.goalTargetZ,
        goalDistance: init.goalDistance,
        goalPolar: init.goalPolar,
        goalAzimuth: init.goalAzimuth,
      });
    }
    sound.playClick();
    flashOrderMsg('Custom Layout — tap inside zone to reposition', '#67e8f9');
    setTick((t) => t + 1);
  };

  const beginBattleNow = () => {
    startBattleFighting(battle);
    const init = createInitialCamera(battle.isSiege);
    Object.assign(camRef.current, {
      goalTargetX: init.goalTargetX,
      goalTargetZ: init.goalTargetZ,
      goalDistance: init.goalDistance,
      goalPolar: init.goalPolar,
      goalAzimuth: init.goalAzimuth,
    });
    setSiegeMsg(null);
    flashOrderMsg('Battle Commenced!', '#f5d78c');
    setTick((t) => t + 1);
  };

  useEffect(() => {
    setSpeechLineIdx(0);
    setSpeechPaused(false);
    setSpeechProgress(0);
    speechElapsedRef.current = 0;
  }, [battle.id]);

  // Speak active commander line via browser Web Speech API (optional, toggleable, safe cleanup)
  useEffect(() => {
    if (!showSpeech || !speech || !speechVoice || speechPaused) {
      stopSpeechAudio();
      return;
    }
    const text =
      speechLineIdx < speech.lines.length
        ? speech.lines[speechLineIdx]
        : speech.battleCry;
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window && text) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = speechLineIdx >= speech.lines.length ? 0.96 : 0.9;
        utter.pitch = speech.temperament === 'dread' ? 0.72 : speech.temperament === 'valor' ? 0.86 : 0.8;
        utter.volume = muted ? 0 : 0.92;
        window.speechSynthesis.speak(utter);
      }
    } catch {
      // Gracefully continue cutscene with subtitles if speech API is blocked
    }
    return () => {
      stopSpeechAudio();
    };
  }, [showSpeech, speechLineIdx, speechVoice, speechPaused, muted, battle.id]);

  useEffect(() => {
    return () => {
      stopSpeechAudio();
      if (orderMsgTimerRef.current) {
        window.clearTimeout(orderMsgTimerRef.current);
        orderMsgTimerRef.current = null;
      }
    };
  }, []);

  // Switch soundtrack to intense medieval war-drums while fighting
  useEffect(() => {
    sound.setMusicMode('battle');
    return () => {
      sound.setMusicMode('campaign');
    };
  }, []);

  // Track WASD / Q / E / R / F / Arrow keys + Total War squad hotkeys (1-4, Ctrl+1..4, Ctrl+A, Z run/walk)
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'r', 'f', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        keysRef.current.add(k);
      }
      if (k === ' ') {
        e.preventDefault();
        if (battle.battlePhase === 'speech' || battle.battlePhase === 'setup' || battle.battlePhase === 'deploy' || battle.outcome) {
          return;
        }
        battle.paused = !battle.paused;
        setTick((t) => t + 1);
        return;
      }
      if (battle.battlePhase === 'speech' || battle.battlePhase === 'setup' || battle.outcome) {
        return;
      }
      // Ctrl+A selects all living player regiments
      if ((e.ctrlKey || e.metaKey) && k === 'a') {
        e.preventDefault();
        battle.selectedUnitIds = battle.units
          .filter((u) => u.side === battle.playerSide && u.men > 0 && !u.routing)
          .map((u) => u.id);
        sound.playClick();
        flashOrderMsg(`Selected all ${battle.selectedUnitIds.length} regiments`, '#f5d78c');
        setTick((t) => t + 1);
        return;
      }
      // Squads / Control Groups 1..4 (Ctrl+N binds, N recalls)
      if (['1', '2', '3', '4'].includes(k)) {
        const slot = Number(k);
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const n = assignSquad(battle, slot, battle.selectedUnitIds);
          if (n > 0) {
            sound.playClick();
            flashOrderMsg(`Saved Squad ${slot} (${n} units)`, '#f5d78c');
            setTick((t) => t + 1);
          }
        } else {
          const ids = recallSquad(battle, slot);
          if (ids.length > 0) {
            sound.playClick();
            flashOrderMsg(`Squad ${slot} selected (${ids.length})`, '#93c5fd');
            setTick((t) => t + 1);
          }
        }
        return;
      }
      // Z toggles Run / Walk for selected regiments
      if (k === 'z' && battle.selectedUnitIds.length > 0) {
        const nowRun = toggleRunMode(battle, battle.selectedUnitIds);
        sound.playClick();
        flashOrderMsg(nowRun ? 'Running!' : 'Walking (rests fatigue)', nowRun ? '#facc15' : '#86efac');
        setTick((t) => t + 1);
      }
    };
    const onUp = (e: KeyboardEvent) => keysRef.current.delete(e.key.toLowerCase());
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [battle]);

  // Mount isolated Three.js WebGL scene & run simulation + render loop
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    camRef.current = createInitialCamera(battle.isSiege);

    const engine = new Battle3DRenderer(mount, state, battle);
    engineRef.current = engine;

    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(mount);

    const isMobile =
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        Math.min(window.innerWidth, window.innerHeight) < 820);
    const minFrameMs = isMobile ? 31 : 0; // ~30 FPS cap on mobile phones saves ~50% GPU/battery

    let raf = 0;
    let last = performance.now();
    let uiTimer = 0;
    let minimapTimer = 0;
    let disposed = false;

    const frame = (now: number) => {
      raf = 0;
      if (disposed || document.hidden) {
        last = now;
        return;
      }
      const elapsedMs = now - last;
      if (minFrameMs > 0 && elapsedMs < minFrameMs) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, elapsedMs / 1000);
      last = now;

      const cam = camRef.current;

      // Medieval II-style animated 3D pre-battle commander speech cutscene!
      if (speechActiveRef.current) {
        speechWasActiveRef.current = true;
        if (!speechPausedRef.current) {
          speechElapsedRef.current += dt;
        }
        const shotDuration = speechLineIdxRef.current >= speechLineCountRef.current - 1 ? 4.4 : 5.4;
        if (speechElapsedRef.current >= shotDuration) {
          speechElapsedRef.current = 0;
          if (speechLineIdxRef.current < speechLineCountRef.current - 1) {
            const next = speechLineIdxRef.current + 1;
            speechLineIdxRef.current = next;
            setSpeechLineIdx(next);
          } else {
            // Pause gently at end of battle cry so player can savor or press Begin Battle
            speechElapsedRef.current = shotDuration;
            speechPausedRef.current = true;
            setSpeechPaused(true);
          }
        }
        const shotT = Math.min(1, speechElapsedRef.current / shotDuration);
        const smoothT = shotT * shotT * (3 - 2 * shotT);

        // Locate real commander, player army span, and enemy front line (zero GC allocations)
        let cmdX = 0;
        let cmdZ = 0;
        let hasCmd = false;
        let pSumX = 0;
        let pSumZ = 0;
        let pCount = 0;
        let pMinX = 9999;
        let pMaxX = -9999;
        let eSumX = 0;
        let eSumZ = 0;
        let eCount = 0;
        const pSide = battle.playerSide ?? 'attacker';

        for (let i = 0; i < battle.units.length; i++) {
          const u = battle.units[i];
          if (u.men <= 0) continue;
          const wx = battleToWorldX(u.x);
          const wz = battleToWorldZ(u.y);
          if (u.side === pSide) {
            pSumX += wx;
            pSumZ += wz;
            pCount++;
            if (wx < pMinX) pMinX = wx;
            if (wx > pMaxX) pMaxX = wx;
            if (u.commanderBodyguard) {
              cmdX = wx;
              cmdZ = wz;
              hasCmd = true;
            }
          } else {
            eSumX += wx;
            eSumZ += wz;
            eCount++;
          }
        }

        const px = pCount > 0 ? pSumX / pCount : 0;
        const pz = pCount > 0 ? pSumZ / pCount : 18;
        const ex = eCount > 0 ? eSumX / eCount : 0;
        const ez = eCount > 0 ? eSumZ / eCount : -18;
        if (!hasCmd) {
          cmdX = px;
          cmdZ = pz;
        }
        const minX = pMinX < pMaxX ? pMinX : px - 16;
        const maxX = pMaxX > pMinX ? pMaxX : px + 16;
        const spanHalf = Math.min(34, Math.max(10, (maxX - minX) * 0.45));
        const enemyIsNorth = ez < pz;
        const frontAz = enemyIsNorth ? Math.PI : 0;
        const behindAz = enemyIsNorth ? 0 : Math.PI;
        const shotIdx = speechLineIdxRef.current;
        const isFinalCry = shotIdx >= speechLineCountRef.current - 1;

        if (isFinalCry) {
          // Dramatic pull-back & rise behind player's banners toward the enemy host
          cam.goalTargetX = px + (ex - px) * 0.28;
          cam.goalTargetZ = pz + (ez - pz) * 0.24;
          cam.goalDistance = 36 + smoothT * 24;
          cam.goalPolar = 1.16 - smoothT * 0.2;
          cam.goalAzimuth = behindAz + (smoothT - 0.5) * 0.22;
        } else if (shotIdx % 3 === 0) {
          // Shot 0: Hero low-angle sweep across the player's Commander Bodyguard & banners
          cam.goalTargetX = cmdX;
          cam.goalTargetZ = cmdZ;
          cam.goalDistance = 20 + Math.sin(smoothT * Math.PI) * 5;
          cam.goalPolar = 1.24;
          cam.goalAzimuth = frontAz - 0.55 + smoothT * 1.1;
        } else if (shotIdx % 3 === 1) {
          // Shot 1: Sweeping fly-by along the enemy host / siege walls
          cam.goalTargetX = ex + (smoothT - 0.5) * 28;
          cam.goalTargetZ = battle.isSiege ? (ez + battleToWorldZ(WALL_Y)) * 0.5 : ez;
          cam.goalDistance = battle.isSiege ? 44 - smoothT * 8 : 34 - smoothT * 6;
          cam.goalPolar = 1.08;
          cam.goalAzimuth = behindAz - 0.32 + smoothT * 0.64;
        } else {
          // Shot 2: Low lateral dolly pan across your own ranked regiments & standards
          cam.goalTargetX = (px - spanHalf) + smoothT * (spanHalf * 2);
          cam.goalTargetZ = pz;
          cam.goalDistance = 25;
          cam.goalPolar = 1.2;
          cam.goalAzimuth = frontAz + (smoothT - 0.5) * 0.28;
        }

        // Update UI progress bar gently ~6x/sec inside uiTimer below
      } else {
        if (speechWasActiveRef.current) {
          speechWasActiveRef.current = false;
          const init = createInitialCamera(battle.isSiege);
          cam.goalTargetX = init.goalTargetX;
          cam.goalTargetZ = init.goalTargetZ;
          cam.goalDistance = init.goalDistance;
          cam.goalPolar = init.goalPolar;
          cam.goalAzimuth = init.goalAzimuth;
        }
        // Apply smooth keyboard + desktop edge-pan Total War camera movement
        const keys = keysRef.current;
        const fwdX = -Math.sin(cam.azimuth);
        const fwdZ = -Math.cos(cam.azimuth);
        const rightX = Math.cos(cam.azimuth);
        const rightZ = -Math.sin(cam.azimuth);
        const panSpd = 46 * dt * Math.max(0.45, cam.goalDistance / 64);

        if (keys.size > 0) {
          if (keys.has('w') || keys.has('arrowup')) {
            cam.goalTargetX += fwdX * panSpd;
            cam.goalTargetZ += fwdZ * panSpd;
          }
          if (keys.has('s') || keys.has('arrowdown')) {
            cam.goalTargetX -= fwdX * panSpd;
            cam.goalTargetZ -= fwdZ * panSpd;
          }
          if (keys.has('a') || keys.has('arrowleft')) {
            cam.goalTargetX -= rightX * panSpd;
            cam.goalTargetZ -= rightZ * panSpd;
          }
          if (keys.has('d') || keys.has('arrowright')) {
            cam.goalTargetX += rightX * panSpd;
            cam.goalTargetZ += rightZ * panSpd;
          }
          if (keys.has('q')) cam.goalAzimuth += 1.55 * dt;
          if (keys.has('e')) cam.goalAzimuth -= 1.55 * dt;
          if (keys.has('r')) cam.goalPolar = Math.max(0.25, cam.goalPolar - 1.1 * dt);
          if (keys.has('f')) cam.goalPolar = Math.min(1.35, cam.goalPolar + 1.1 * dt);
        }

        // Gentle desktop edge-of-viewport scrolling like classic Total War
        const hv = mouseHoverRef.current;
        if (hv.inside && hv.pointerType === 'mouse' && dragRef.current.mode === 'none' && !battle.outcome) {
          const vw = mount.clientWidth;
          const vh = mount.clientHeight;
          const edge = 26;
          let ex = 0;
          let ey = 0;
          if (vw > 400 && vh > 300) {
            if (hv.x < edge) ex = -(1 - Math.max(0, hv.x) / edge);
            else if (hv.x > vw - edge) ex = (hv.x - (vw - edge)) / edge;
            if (hv.y < edge) ey = -(1 - Math.max(0, hv.y) / edge);
            else if (hv.y > vh - edge) ey = (hv.y - (vh - edge)) / edge;
            if (ex !== 0 || ey !== 0) {
              cam.goalTargetX += (rightX * ex - fwdX * ey) * panSpd * 0.72;
              cam.goalTargetZ += (rightZ * ex - fwdZ * ey) * panSpd * 0.72;
            }
          }
        }
        cam.goalTargetX = Math.max(-112, Math.min(112, cam.goalTargetX));
        cam.goalTargetZ = Math.max(-116, Math.min(116, cam.goalTargetZ));
      }

      stepTacticalBattle(
        battle,
        dt,
        state.factions[battle.attackerFactionId].shortName,
        state.factions[battle.defenderFactionId].shortName
      );

      engine.renderFrame(state, battle, cam, now / 1000);

      // Update live tactical minimap at ~8 Hz instead of every frame (cuts 2D canvas CPU by ~87%!)
      minimapTimer += dt;
      if (minimapTimer >= 0.125) {
        minimapTimer = 0;
        const mm = minimapRef.current;
        if (mm) {
          const mctx = mm.getContext('2d');
          if (mctx) {
            const fakeCam = {
              zoom: Math.max(1, 72 / Math.max(24, cam.distance)),
              panX: worldToBattleX(cam.targetX) - BATTLE_W * 0.5,
              panY: worldToBattleY(cam.targetZ) - BATTLE_H * 0.5,
            };
            renderBattleMinimap(mctx, mm.width, mm.height, state, battle, fakeCam);
          }
        }
      }

      uiTimer += dt;
      if (uiTimer >= (isMobile ? 0.24 : 0.16)) {
        uiTimer = 0;
        if (speechActiveRef.current) {
          const shotDur = speechLineIdxRef.current >= speechLineCountRef.current - 1 ? 4.4 : 5.4;
          setSpeechProgress(Math.min(100, (speechElapsedRef.current / shotDur) * 100));
          setTick((t) => t + 1);
        } else if (!battle.paused || battle.outcome) {
          setTick((t) => t + 1);
        }
      }
      if (!disposed && !document.hidden) {
        raf = requestAnimationFrame(frame);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
      } else if (!disposed && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    if (!document.hidden) {
      raf = requestAnimationFrame(frame);
    }

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
  }, [battle, state]);

  const applyCameraPreset = (preset: CameraPreset) => {
    setCamPreset(preset);
    sound.playClick();
    const c = camRef.current;
    if (preset === 'aoe4') {
      c.goalPolar = 0.74;
      c.goalDistance = battle.isSiege ? 92 : 76;
    } else if (preset === 'tactical') {
      c.goalPolar = 0.34;
      c.goalDistance = 148;
    } else {
      c.goalPolar = 1.14;
      c.goalDistance = 38;
    }
  };

  const resetCamera = () => {
    sound.playClick();
    const init = createInitialCamera(battle.isSiege);
    Object.assign(camRef.current, {
      goalTargetX: init.goalTargetX,
      goalTargetZ: init.goalTargetZ,
      goalDistance: init.goalDistance,
      goalPolar: init.goalPolar,
      goalAzimuth: init.goalAzimuth,
    });
    setCamPreset('aoe4');
  };

  const findUnitNearScreen = (sx: number, sy: number) => {
    const engine = engineRef.current;
    if (!engine) return null;
    const pickR = Math.max(46, Math.min(92, (64 / Math.max(22, camRef.current.distance)) * 62));
    let best: ActiveBattle['units'][number] | null = null;
    let bestD = pickR;
    for (const u of battle.units) {
      if (u.men <= 0) continue;
      const p = engine.projectBattleToScreen(u.x, u.y);
      if (!p.visible) continue;
      const d = Math.hypot(p.sx - sx, p.sy - sy);
      if (d < bestD) { bestD = d; best = u; }
    }
    return best;
  };

  const issueOrderAtClient = (clientX: number, clientY: number) => {
    const engine = engineRef.current;
    const mount = mountRef.current;
    if (!engine || !mount) return;
    const rect = mount.getBoundingClientRect();
    const clicked = findUnitNearScreen(clientX - rect.left, clientY - rect.top);
    const selected = battle.units.filter((u) => battle.selectedUnitIds.includes(u.id) && u.side === battle.playerSide && u.men > 0 && !u.routing);
    if (selected.length === 0) {
      flashOrderMsg('Select a regiment first', '#facc15');
      return;
    }

    if (battle.battlePhase === 'setup' || battle.battlePhase === 'speech') {
      return;
    }

    if (battle.battlePhase !== 'deploy' && clicked && clicked.side !== battle.playerSide) {
      const res = issueOrderAttackUnit(battle, battle.selectedUnitIds, clicked.id);
      engine.pulseOrder(clicked.x, clicked.y, res.blockedCavalry && !res.ok ? 'wall' : 'attack');
      flashOrderMsg(res.message, res.blockedCavalry ? '#facc15' : '#f87171');
    } else {
      const dest = engine.raycastScreenToBattle(clientX, clientY);
      if (!dest) return;
      const clickingIntactWall =
        battle.isSiege &&
        Math.abs(dest.by - WALL_Y) < 92 &&
        Boolean(getIntactWallSectionAt(battle, dest.bx, 20));

      const infSelected = selected.filter((u) => u.role !== 'cavalry' && u.role !== 'horse_archer' && u.role !== 'siege');
      if (battle.battlePhase !== 'deploy' && !battle.prepPhase && clickingIntactWall && infSelected.length > 0) {
        const climbed = issueOrderClimbWall(battle, infSelected.map((u) => u.id), dest.bx);
        if (climbed > 0) {
          engine.pulseOrder(dest.bx, WALL_Y, 'wall');
          flashOrderMsg(
            battle.playerSide === 'defender'
              ? `Sending ${climbed} unit${climbed > 1 ? 's' : ''} up the walls`
              : `Scaling walls with ${climbed} unit${climbed > 1 ? 's' : ''}`,
            '#7dd3fc'
          );
          setTick((t) => t + 1);
          return;
        }
      }

      if (battle.battlePhase === 'deploy') {
        const isMulti = selected.length > 1;
        const avgX = selected.reduce((sum, u) => sum + u.x, 0) / selected.length;
        const avgY = selected.reduce((sum, u) => sum + u.y, 0) / selected.length;
        selected.forEach((s, idx) => {
          const spread = s.role === 'cavalry' ? 128 : 104;
          const rawTx = isMulti
            ? dest.bx + (s.x - avgX)
            : dest.bx + (idx - (selected.length - 1) * 0.5) * spread;
          const rawTy = isMulti ? dest.by + (s.y - avgY) : dest.by;
          const clamped = clampToDeploymentZone(battle, rawTx, rawTy);
          s.onWall = false;
          s.onHighGround = false;
          s.x = clamped.x;
          s.y = clamped.y;
          s.targetX = clamped.x;
          s.targetY = clamped.y;
          if (s.guardMode) {
            s.guardAnchorX = clamped.x;
            s.guardAnchorY = clamped.y;
          }
        });
        sound.playClick();
        engine.pulseOrder(dest.bx, dest.by, 'move');
        flashOrderMsg(`Placed ${selected.length} regiment${selected.length > 1 ? 's' : ''}`, '#67e8f9');
        setTick((t) => t + 1);
        return;
      }

      sound.playMarch();
      const releasedSquads = releaseSquadAiForUnits(battle, selected.map((s) => s.id));
      // Preserve relative squad formation offsets when moving multiple regiments!
      const isMulti = selected.length > 1;
      const avgX = selected.reduce((sum, u) => sum + u.x, 0) / selected.length;
      const avgY = selected.reduce((sum, u) => sum + u.y, 0) / selected.length;
      const spreadSameSquad = selected.every((u) => u.squadId && u.squadId === selected[0].squadId);
      const keepRelative = isMulti && (spreadSameSquad || Math.hypot(avgX - dest.bx, avgY - dest.by) > 180);

      let warnedCav = false;
      selected.forEach((s, idx) => {
        s.targetUnitId = null;
        s.climbTargetWallId = null;
        s.feignedRetreat = false;
        s.feignedTimer = 0;
        s.manualOrder = true;
        s.orderQueueKind = 'move';
        s.charging = false;
        const spread = s.role === 'cavalry' ? 128 : 104;
        const rawTx = keepRelative
          ? dest.bx + (s.x - avgX) * 0.85
          : dest.bx + (idx - (selected.length - 1) * 0.5) * spread;
        const rawTy = keepRelative ? dest.by + (s.y - avgY) * 0.85 : dest.by;
        const tx = Math.max(70, Math.min(BATTLE_W - 70, rawTx));
        let ty = Math.max(95, Math.min(BATTLE_H - 90, rawTy));

        // Prevent accidental click directly beneath enemy archer wall for attacker cavalry with no breach
        if (
          battle.isSiege &&
          s.side === 'attacker' &&
          (s.role === 'cavalry' || s.role === 'horse_archer') &&
          ty <= WALL_Y + 60 &&
          !hasAnyBreachOrGateOpen(battle)
        ) {
          ty = WALL_Y + 350;
          warnedCav = true;
        }

        s.targetX = tx;
        s.targetY = ty;
        if (battle.prepPhase && s.side === 'attacker') {
          s.x = tx;
          s.y = Math.max(WALL_Y + 260, ty);
          s.targetY = s.y;
          s.manualOrder = true;
          s.orderQueueKind = 'hold';
          s.guardMode = true;
        } else if (s.onWall && Math.abs(ty - WALL_Y) > 48) {
          // Order regiment cleanly off the wall back down via stairs!
          s.onWall = false;
          s.onHighGround = false;
          s.y = s.side === 'defender' ? WALL_Y - 50 : WALL_Y + 50;
        }
      });
      engine.pulseOrder(dest.bx, dest.by, 'move');
      flashOrderMsg(
        battle.prepPhase
          ? `Deployed ${selected.length} regiment${selected.length > 1 ? 's' : ''}`
          : releasedSquads.length > 0
          ? `S${releasedSquads.join(',')} → Manual (Moving ${selected.length})`
          : warnedCav
          ? 'No breach yet — cavalry routed outside archer range'
          : keepRelative
          ? `Formation advancing (${selected.length})`
          : `Moving ${selected.length} regiment${selected.length > 1 ? 's' : ''}`,
        warnedCav ? '#facc15' : '#4ade80'
      );
    }
    setTick((t) => t + 1);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const f = e.deltaY < 0 ? 0.88 : 1.13;
    camRef.current.goalDistance = Math.max(18, Math.min(210, camRef.current.goalDistance * f));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (battle.outcome) return;
    const mount = mountRef.current;
    if (!mount) return;
    const rect = mount.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Ignore clicks starting on buttons/overlays inside viewport
    if (e.target instanceof HTMLElement && e.target.closest('button, canvas.mm-canvas')) return;

    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    activePointersRef.current.set(e.pointerId, { x: sx, y: sy });

    // 2-finger pinch zoom & rotate on mobile/trackpad touch!
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist0 = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const ang0 = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      pinchRef.current = {
        dist0,
        ang0,
        camDist0: camRef.current.goalDistance,
        az0: camRef.current.goalAzimuth,
      };
      dragRef.current.mode = 'none';
      setDragBoxUI(null);
      return;
    }

    const baseDrag = {
      pointerId: e.pointerId,
      x0: sx, y0: sy, x1: sx, y1: sy,
      camX0: camRef.current.goalTargetX,
      camZ0: camRef.current.goalTargetZ,
      az0: camRef.current.goalAzimuth,
      pol0: camRef.current.goalPolar,
    };

    // Right-drag (>10px) orbits & tilts camera; short right-click issues move/attack order!
    if (e.button === 2) {
      dragRef.current = { ...baseDrag, mode: 'right_pending' };
      return;
    }

    // Middle-drag pans; Shift+drag always orbits
    if (e.button === 1 || e.altKey) {
      dragRef.current = { ...baseDrag, mode: 'pan' };
      return;
    }
    if (e.shiftKey && e.button === 0) {
      dragRef.current = { ...baseDrag, mode: 'orbit' };
      return;
    }

    // Ctrl+drag opens marquee box selection immediately from any mode!
    if ((e.ctrlKey || e.metaKey) && e.button === 0) {
      dragRef.current = { ...baseDrag, mode: 'select' };
      return;
    }

    // Default left/touch drag respects selected mouseMode ('pan' default for effortless touch camera!)
    const startMode =
      mouseMode === 'orbit'
        ? 'orbit'
        : mouseMode === 'box'
        ? 'select'
        : mouseMode === 'order'
        ? 'order_pending'
        : 'pan';
    dragRef.current = { ...baseDrag, mode: startMode };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mount = mountRef.current;
    if (!mount) return;
    const rect = mount.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    mouseHoverRef.current = { x: sx, y: sy, inside: true, pointerType: e.pointerType };

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: sx, y: sy });
    }

    // Handle active 2-finger pinch zoom & rotate
    if (activePointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const ang = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      const scale = pinchRef.current.dist0 / dist;
      camRef.current.goalDistance = Math.max(18, Math.min(210, pinchRef.current.camDist0 * scale));
      camRef.current.goalAzimuth = pinchRef.current.az0 - (ang - pinchRef.current.ang0);
      return;
    }

    const dr = dragRef.current;
    if (dr.mode === 'none' || dr.pointerId !== e.pointerId) return;
    dr.x1 = sx;
    dr.y1 = sy;
    const dx = sx - dr.x0;
    const dy = sy - dr.y0;

    if (dr.mode === 'right_pending') {
      if (Math.hypot(dx, dy) > 8) {
        dr.mode = 'orbit';
      } else {
        return;
      }
    }

    if (dr.mode === 'order_pending') {
      if (Math.hypot(dx, dy) > 12) {
        dr.mode = 'pan';
      } else {
        return;
      }
    }

    if (dr.mode === 'pan') {
      const cam = camRef.current;
      const scale = cam.goalDistance * 0.00175;
      const cos = Math.cos(cam.azimuth);
      const sin = Math.sin(cam.azimuth);
      cam.goalTargetX = Math.max(-112, Math.min(112, dr.camX0 - (dx * cos - dy * sin) * scale));
      cam.goalTargetZ = Math.max(-116, Math.min(116, dr.camZ0 - (dx * sin + dy * cos) * scale));
      return;
    }
    if (dr.mode === 'orbit') {
      camRef.current.goalAzimuth = dr.az0 - dx * 0.0075;
      camRef.current.goalPolar = Math.max(0.25, Math.min(1.35, dr.pol0 + dy * 0.0058));
      return;
    }

    if (dr.mode === 'select' && Math.hypot(dx, dy) > 14) {
      setDragBoxUI({
        x: Math.min(dr.x0, sx),
        y: Math.min(dr.y0, sy),
        w: Math.abs(dx),
        h: Math.abs(dy),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) pinchRef.current = null;

    const dr = dragRef.current;
    if (dr.mode === 'none' || dr.pointerId !== e.pointerId) return;
    const mode = dr.mode;
    dr.mode = 'none';
    setDragBoxUI(null);
    if (battle.outcome) return;

    const mount = mountRef.current;
    const engine = engineRef.current;
    if (!mount || !engine) return;
    const rect = mount.getBoundingClientRect();
    const dragDist = Math.hypot(dr.x1 - dr.x0, dr.y1 - dr.y0);

    // Short right-click OR Order-mode tap issues move/attack/climb order immediately!
    if (mode === 'right_pending' || mode === 'order_pending') {
      issueOrderAtClient(e.clientX, e.clientY);
      return;
    }

    // Golden marquee box selection (when in Box mode)
    if (mode === 'select' && dragDist > 18) {
      const minX = Math.min(dr.x0, dr.x1);
      const maxX = Math.max(dr.x0, dr.x1);
      const minY = Math.min(dr.y0, dr.y1);
      const maxY = Math.max(dr.y0, dr.y1);
      const inside = battle.units
        .filter((u) => {
          if (u.side !== battle.playerSide || u.men <= 0 || u.routing) return false;
          const p = engine.projectBattleToScreen(u.x, u.y);
          return p.visible && p.sx >= minX && p.sx <= maxX && p.sy >= minY && p.sy <= maxY;
        })
        .map((u) => u.id);
      if (inside.length > 0) {
        sound.playClick();
        battle.selectedUnitIds = e.shiftKey || multiSelect
          ? Array.from(new Set([...battle.selectedUnitIds, ...inside]))
          : inside;
        flashOrderMsg(`Selected ${battle.selectedUnitIds.length} regiments`, '#f5d78c');
        setTick((t) => t + 1);
      }
      return;
    }

    // Short tap in Move/Box/Turn mode: select friendly regiment (Multi adds/toggles!) OR issue move/attack order
    if (dragDist <= 12) {
      const clicked = findUnitNearScreen(e.clientX - rect.left, e.clientY - rect.top);
      if (clicked && clicked.side === battle.playerSide) {
        sound.playClick();
        if (e.shiftKey || multiSelect) {
          battle.selectedUnitIds = battle.selectedUnitIds.includes(clicked.id)
            ? battle.selectedUnitIds.filter((id) => id !== clicked.id)
            : [...battle.selectedUnitIds, clicked.id];
          flashOrderMsg(`${battle.selectedUnitIds.length} selected`, '#7dd3fc');
        } else {
          battle.selectedUnitIds = [clicked.id];
        }
        setTick((t) => t + 1);
        return;
      }
      issueOrderAtClient(e.clientX, e.clientY);
    }
  };

  const handleMinimapClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mm = minimapRef.current;
    if (!mm) return;
    const rect = mm.getBoundingClientRect();
    const bx = ((e.clientX - rect.left) / rect.width) * BATTLE_W;
    const by = ((e.clientY - rect.top) / rect.height) * BATTLE_H;
    camRef.current.goalTargetX = Math.max(-112, Math.min(112, battleToWorldX(bx)));
    camRef.current.goalTargetZ = Math.max(-116, Math.min(116, battleToWorldZ(by)));
  };

  const att = state.factions[battle.attackerFactionId];
  const def = state.factions[battle.defenderFactionId];
  const attMen = battle.units.filter((u) => u.side === 'attacker').reduce((s, u) => s + Math.round(Math.max(0, u.men)), 0);
  const defMen = battle.units.filter((u) => u.side === 'defender').reduce((s, u) => s + Math.round(Math.max(0, u.men)), 0);
  const totalMen = Math.max(1, attMen + defMen);
  const attPct = Math.round((attMen / totalMen) * 100);
  const playerUnits = battle.units.filter((u) => u.side === battle.playerSide);
  const selUnits = playerUnits.filter((u) => battle.selectedUnitIds.includes(u.id) && u.men > 0 && !u.routing);
  const selAllAlive = playerUnits.filter((u) => battle.selectedUnitIds.includes(u.id) && u.men > 0);
  const firstSel = selUnits[0] ?? selAllAlive[0];

  const selectGroup = (group: 'all' | 'infantry' | 'cavalry' | 'missile' | 'siege') => {
    sound.playClick();
    const matched = playerUnits
      .filter(
        (u) =>
          u.men > 0 &&
          !u.routing &&
          (group === 'all' ||
            (group === 'infantry'
              ? u.role === 'infantry' || u.role === 'polearm'
              : group === 'cavalry'
              ? u.role === 'cavalry' || u.role === 'horse_archer'
              : u.role === group))
      )
      .map((u) => u.id);
    battle.selectedUnitIds = matched;
    flashOrderMsg(matched.length > 0 ? `Selected ${matched.length} ${group}` : `No ${group} units ready`, matched.length > 0 ? '#f5d78c' : '#cbbda2');
    setTick((t) => t + 1);
  };

  const setFormation = (f: BattleFormation) => {
    if (selUnits.length === 0) return;
    sound.playClick();
    const res = setUnitFormation(battle, battle.selectedUnitIds, f);
    flashOrderMsg(res.message, res.count > 0 ? '#f5d78c' : '#cbbda2');
    setTick((t) => t + 1);
  };

  const timeRemaining = battle.timeLimitSec && battle.timeLimitSec > 0 ? Math.max(0, battle.timeLimitSec - battle.elapsed) : null;
  const cycleSpeed = () => {
    const order: Array<1 | 2 | 4 | 6> = [1, 2, 4, 6];
    const next = order[(order.indexOf(battle.speed) + 1) % order.length];
    battle.speed = next;
    battle.paused = false;
    sound.playClick();
    setTick((t) => t + 1);
  };
  const cycleTimeLimit = () => {
    if (!battle.timeLimitSec || battle.timeLimitSec === 0) battle.timeLimitSec = 1200;
    else if (battle.timeLimitSec <= 1200) battle.timeLimitSec = 2400;
    else battle.timeLimitSec = 0;
    sound.playClick();
    setTick((t) => t + 1);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#121412] overflow-hidden select-none">
      {/* Ultra-Slim Single Top Bar (~38px, solid backing — zero backdrop-blur!) */}
      <div className="relative z-30 flex flex-col bg-[#14100c] border-b border-[#c49e5c]/35 shrink-0">
        <div className="flex items-center justify-between gap-1.5 px-2 h-10">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2.5 h-2.5 rounded-[2px] shrink-0" style={{ backgroundColor: att.color }} />
            <span className="font-display text-[11px] sm:text-xs font-bold text-[#f7efde] truncate">{att.shortName}</span>
            <span className="text-[11px] font-bold text-[#f0cb72] tabular-nums">{attMen}</span>
            {!battle.attackerGeneralSlain && battle.attackerCommander && (
              <Crown className="w-3 h-3 text-[#fbbf24] shrink-0" />
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span
              title="Battle Time Remaining"
              className={`px-1.5 h-7 leading-7 rounded bg-[#1d1712] border border-[#c49e5c]/25 text-[10.5px] font-bold tabular-nums ${
                timeRemaining !== null && timeRemaining < 180 ? 'text-[#fb923c]' : 'text-[#e6d6b4]'
              }`}
            >
              {timeRemaining !== null ? formatClock(timeRemaining) : '∞'}
            </span>
            <button
              onClick={() => { battle.paused = !battle.paused; setTick((t) => t + 1); }}
              aria-label="Pause or resume"
              className={`w-7 h-7 flex items-center justify-center rounded border ${battle.paused ? 'bg-[#7c2d12] text-[#ffedd5] border-[#fb923c]' : 'bg-[#261f18] text-[#f5e7c8] border-[#c49e5c]/30'}`}
            >
              {battle.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={cycleSpeed}
              aria-label="Cycle battle speed"
              className="px-2 h-7 rounded bg-[#b38632] text-[#140f08] text-[10.5px] font-bold tabular-nums"
            >
              {battle.speed}×
            </button>
            <button
              onClick={() => { setMenuOpen((v) => !v); setCamOpen(false); setOrdersOpen(false); sound.playClick(); }}
              aria-label="Battle menu"
              className={`w-7 h-7 flex items-center justify-center rounded border ${menuOpen ? 'bg-[#3d3120] border-[#d8b054] text-[#f5d78c]' : 'bg-[#261f18] border-[#c49e5c]/30 text-[#e6d6b4]'}`}
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 min-w-0 justify-end">
            {!battle.defenderGeneralSlain && battle.defenderCommander && (
              <Crown className="w-3 h-3 text-[#fbbf24] shrink-0" />
            )}
            <span className="text-[11px] font-bold text-[#f0cb72] tabular-nums">{defMen}</span>
            <span className="font-display text-[11px] sm:text-xs font-bold text-[#f7efde] truncate">{def.shortName}</span>
            <span className="w-2.5 h-2.5 rounded-[2px] shrink-0" style={{ backgroundColor: def.color }} />
          </div>
        </div>
        <div className="h-1 w-full flex bg-[#0d0a08]">
          <div className="h-full transition-all duration-300" style={{ width: `${attPct}%`, backgroundColor: att.color }} />
          <div className="h-full transition-all duration-300 flex-1" style={{ backgroundColor: def.color }} />
        </div>

        {/* Clean Collapsible Top Menu Popover */}
        {menuOpen && (
          <div className="absolute right-2 top-11 w-48 rounded-lg bg-[#18130e] border border-[#c49e5c]/55 shadow-2xl p-1.5 space-y-1">
            <button
              onClick={() => { setMusicMuted(sound.toggleMusic()); }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded bg-[#231c15] text-[11px] font-semibold text-[#f5ecd9]"
            >
              <span className="flex items-center gap-2"><Music className="w-3.5 h-3.5 text-[#f0cb72]" /> Music</span>
              <span className={musicMuted ? 'text-[#9c8e78]' : 'text-[#86efac]'}>{musicMuted ? 'OFF' : 'ON'}</span>
            </button>
            <button
              onClick={() => { setMuted(sound.toggleMute()); }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded bg-[#231c15] text-[11px] font-semibold text-[#f5ecd9]"
            >
              <span className="flex items-center gap-2">{muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5 text-[#f0cb72]" />} Audio</span>
              <span className={muted ? 'text-[#9c8e78]' : 'text-[#86efac]'}>{muted ? 'OFF' : 'ON'}</span>
            </button>
            <button
              onClick={cycleTimeLimit}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded bg-[#231c15] text-[11px] font-semibold text-[#f5ecd9]"
            >
              <span>Time Limit</span>
              <span className="text-[#f0cb72] tabular-nums">{!battle.timeLimitSec ? '∞' : `${Math.round(battle.timeLimitSec / 60)}m`}</span>
            </button>
            {onOpenCheats && (
              <button
                onClick={() => { setMenuOpen(false); onOpenCheats(); }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded bg-[#2f2318] text-[11px] font-semibold text-[#f5d78c]"
              >
                <Terminal className="w-3.5 h-3.5" /> Cheat Console
              </button>
            )}
            {!battle.outcome && (
              <button
                onClick={() => { setMenuOpen(false); resolveBattleInstant(state, battle); setTick((t) => t + 1); }}
                className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded bg-[#7c2d12] text-[11px] font-bold text-[#ffedd5]"
              >
                <Swords className="w-3.5 h-3.5" /> Auto-Resolve
              </button>
            )}
          </div>
        )}
      </div>

      {/* 3D WebGL Battlefield Container (isolated empty mount div!) */}
      <div
        className="relative flex-1 min-h-0 touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => { mouseHoverRef.current.inside = false; }}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
      >
        <div
          ref={mountRef}
          className={`w-full h-full ${mouseMode === 'pan' ? 'cursor-grab active:cursor-grabbing' : mouseMode === 'orbit' ? 'cursor-move' : 'cursor-crosshair'}`}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[2] bg-[radial-gradient(ellipse_at_center,transparent_58%,rgba(12,9,6,0.34)_100%)]"
        />

        {/* Compact Floating Map & Siege Status Pill (top-left, unobtrusive!) */}
        {!showSetup && !battle.prepPhase && !battle.outcome && (
          <div className="pointer-events-none absolute top-2 left-2 z-10 flex items-center gap-2 px-2 py-1 rounded bg-[#15110d]/88 border border-[#c49e5c]/35 text-[10px] font-bold tabular-nums text-[#e6d6b4]">
            {battle.battleMapName && (
              <span className="text-[#f0cb72]">{battle.battleMapName}</span>
            )}
            {battle.weather && battle.weather !== 'clear' && (
              <span className="text-[#b8d4ea] capitalize">{battle.weather}</span>
            )}
            {battle.isSiege && battle.wallSections && (
              <span>W {battle.wallSections.filter((w) => w.hp > 0).length}/{battle.wallSections.length}</span>
            )}
            {battle.isSiege && battle.maxGateHp ? (
              <span className={(battle.gateHp ?? 0) <= 0 ? 'text-[#f87171]' : 'text-[#f0cb72]'}>
                {(battle.gateHp ?? 0) <= 0 ? 'Gate OPEN' : `G ${Math.round(((battle.gateHp ?? 0) / battle.maxGateHp) * 100)}%`}
              </span>
            ) : null}
            {battle.isSiege && battle.townSquare && (
              <span className={battle.townSquare.captureProgress > 0 ? 'text-[#fbbf24]' : 'text-[#cbbda2]'}>
                Sq {Math.round(battle.townSquare.captureProgress)}%
              </span>
            )}
          </div>
        )}

        {/* Optional Auto-Arrange Preset Drawer (only opened manually from Custom Layout!) */}
        {showSetup && (
          <div className="absolute right-2 sm:right-3 top-11 bottom-2 sm:bottom-3 z-40 w-[calc(100%-1rem)] sm:w-[340px] max-h-[72dvh] sm:max-h-none mt-auto sm:mt-0 rounded-2xl bg-[#16110d]/96 border-2 border-[#d8b054]/85 shadow-2xl flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 bg-[#1e1710] border-b border-[#c49e5c]/35 flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#f5d78c] leading-tight">
                    Auto-Arrange Presets
                  </h3>
                  <div className="text-[10px] text-[#cbbda2] truncate">
                    Saved automatically as your default for future battles
                  </div>
                </div>
                <button
                  onClick={() => {
                    battle.battlePhase = 'deploy';
                    sound.playClick();
                    setTick((t) => t + 1);
                  }}
                  aria-label="Close presets"
                  className="w-7 h-7 rounded bg-[#2a2117] border border-[#c49e5c]/35 flex items-center justify-center text-[#f5d78c] shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto scroll-medieval p-3 space-y-3">
                {/* 1. Position / Army Formation */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#d8b054] mb-1.5">
                    Army Position
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {ARMY_LAYOUT_PRESETS.map((p) => {
                      const active = (battle.armyLayoutPreset ?? 'balanced') === p.id;
                      return (
                        <button
                          key={p.id}
                          title={p.desc}
                          onClick={() => {
                            applyArmyLayoutPreset(battle, p.id);
                            saveDefaultBattlePlan({ layout: p.id });
                            sound.playClick();
                            setTick((t) => t + 1);
                          }}
                          className={`px-2 py-1.5 rounded-lg border text-left transition-colors ${
                            active
                              ? 'bg-[#3c301f] border-[#d8b054] text-[#fef3c7]'
                              : 'bg-[#1f1913] border-[#c49e5c]/25 text-[#d8cbb0] hover:border-[#c49e5c]/60'
                          }`}
                        >
                          <div className="text-[10.5px] font-bold leading-tight truncate">{p.label}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Stance & Formation Defaults */}
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#d8b054] mb-1.5">
                    Army Stance
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-2">
                    {ARMY_STANCE_PRESETS.map((p) => {
                      const active = (battle.armyStancePreset ?? 'defensive') === p.id;
                      return (
                        <button
                          key={p.id}
                          title={p.desc}
                          onClick={() => {
                            applyArmyStancePreset(battle, p.id);
                            saveDefaultBattlePlan({ stance: p.id });
                            sound.playClick();
                            setTick((t) => t + 1);
                          }}
                          className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                            active
                              ? 'bg-[#1f3b4d] border-[#7dd3fc] text-[#e0f2fe]'
                              : 'bg-[#1f1913] border-[#c49e5c]/25 text-[#d8cbb0] hover:border-[#c49e5c]/60'
                          }`}
                        >
                          <div className="text-[11px] font-bold leading-tight truncate">{p.label}</div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(() => {
                      const allMine = playerUnits.filter((u) => u.men > 0);
                      const allGuard = allMine.length > 0 && allMine.every((u) => u.guardMode);
                      const archMine = allMine.filter((u) => u.role === 'missile' || u.role === 'horse_archer');
                      const anySkirm = archMine.some((u) => u.skirmishMode);
                      const anyFire = allMine.some((u) => u.fireAtWill);
                      const readyStakes = allMine.filter((u) => canDeployStakes(u)).length;
                      return (
                        <>
                          <button
                            onClick={() => {
                              setUnitGuardMode(battle, allMine.map((u) => u.id), !allGuard);
                              sound.playClick();
                              setTick((t) => t + 1);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold border ${
                              allGuard ? 'bg-[#1f3b28] border-[#86efac]/70 text-[#dcfce7]' : 'bg-[#1f1913] border-[#c49e5c]/25 text-[#bcae96]'
                            }`}
                          >
                            Guard {allGuard ? 'ON' : 'OFF'}
                          </button>
                          {archMine.length > 0 && (
                            <button
                              onClick={() => {
                                setUnitSkirmishMode(battle, archMine.map((u) => u.id), !anySkirm);
                                sound.playClick();
                                setTick((t) => t + 1);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold border ${
                                anySkirm ? 'bg-[#2c4c57] border-[#7dd3fc]/70 text-[#e0f2fe]' : 'bg-[#1f1913] border-[#c49e5c]/25 text-[#bcae96]'
                              }`}
                            >
                              Skirmish {anySkirm ? 'ON' : 'OFF'}
                            </button>
                          )}
                          {archMine.length > 0 && (
                            <button
                              onClick={() => {
                                setUnitFireAtWill(battle, archMine.map((u) => u.id), !anyFire);
                                sound.playClick();
                                setTick((t) => t + 1);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold border ${
                                anyFire ? 'bg-[#4f3b18] border-[#fbbf24]/70 text-[#fef3c7]' : 'bg-[#1f1913] border-[#c49e5c]/25 text-[#bcae96]'
                              }`}
                            >
                              Fire at Will {anyFire ? 'ON' : 'OFF'}
                            </button>
                          )}
                          {readyStakes > 0 && (
                            <button
                              onClick={() => {
                                deployWoodenStakes(battle, allMine.map((u) => u.id));
                                sound.playClick();
                                setTick((t) => t + 1);
                              }}
                              className="px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold border bg-[#4f3b18] border-[#fbbf24]/80 text-[#fef3c7]"
                            >
                              Plant Stakes ({readyStakes})
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>

                {/* 3. Groups & AI Commanders */}
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#d8b054] mb-1.5">
                    Groups &amp; AI Commanders
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-2">
                    {ARMY_GROUP_PRESETS.map((p) => {
                      const active = (battle.armyGroupPreset ?? 'role_groups') === p.id;
                      return (
                        <button
                          key={p.id}
                          title={p.desc}
                          onClick={() => {
                            applyArmyGroupPreset(battle, p.id);
                            saveDefaultBattlePlan({ group: p.id });
                            sound.playClick();
                            setTick((t) => t + 1);
                          }}
                          className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                            active
                              ? 'bg-[#312645] border-[#a78bfa] text-[#ede9fe]'
                              : 'bg-[#1f1913] border-[#c49e5c]/25 text-[#d8cbb0] hover:border-[#c49e5c]/60'
                          }`}
                        >
                          <div className="text-[11px] font-bold leading-tight truncate">{p.label}</div>
                        </button>
                      );
                    })}
                  </div>
                  {battle.squads && Object.keys(battle.squads).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {Object.values(battle.squads).map((sq) => (
                        <span
                          key={sq.id}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            sq.aiControlled
                              ? 'bg-[#2a203b] border-[#a78bfa]/60 text-[#ddd6fe]'
                              : 'bg-[#231d16] border-[#c49e5c]/30 text-[#d8cbb0]'
                          }`}
                        >
                          S{sq.id} {sq.name} · {sq.aiControlled ? SQUAD_AI_INFO[sq.aiMode && sq.aiMode !== 'manual' ? sq.aiMode : 'balanced'].label : 'Manual'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Optional Siege Engines when besieging */}
                {battle.isSiege && battle.playerSide === 'attacker' && (
                  <div className="pt-2.5 border-t border-[#c49e5c]/25">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#d8b054]">Siege Engines</span>
                      <span className="text-[10.5px] font-bold text-[#f5d78c] tabular-nums">{battle.siegePoints ?? 0} Pts</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(['ram', 'ladder', 'tower', 'trebuchet'] as SiegeEngineKind[]).map((kind) => {
                        const info = SIEGE_ENGINE_COSTS[kind];
                        const canAfford = (battle.siegePoints ?? 0) >= info.cost;
                        return (
                          <button
                            key={kind}
                            disabled={!canAfford}
                            onClick={() => {
                              const res = buildSiegeEngine(battle, kind, battle.attackerFactionId);
                              if (res.ok) sound.playBuild();
                              else sound.playReject();
                              setSiegeMsg(res.message);
                              setTick((t) => t + 1);
                            }}
                            className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#241c14] border border-[#c49e5c]/35 text-[10.5px] font-bold text-[#f5ecd9] disabled:opacity-40"
                          >
                            <span className="truncate">{info.name}</span>
                            <span className="text-[#f0cb72] tabular-nums ml-1">{info.cost}</span>
                          </button>
                        );
                      })}
                    </div>
                    {siegeMsg && <div className="text-[10px] text-[#e6c97a] mt-1">{siegeMsg}</div>}
                  </div>
                )}
              </div>

              <div className="p-2.5 bg-[#1b140e] border-t border-[#c49e5c]/35 flex items-center justify-end gap-2 shrink-0">
                <button
                  onClick={() => {
                    battle.battlePhase = 'deploy';
                    sound.playClick();
                    setTick((t) => t + 1);
                  }}
                  className="flex-1 h-9 rounded-lg bg-[#241c14] hover:bg-[#33271c] border border-[#67e8f9]/45 text-[#e0f2fe] text-xs font-bold"
                >
                  Done
                </button>
                <button
                  onClick={beginBattleNow}
                  className="flex-1 h-9 rounded-lg bg-[#b88934] hover:bg-[#cca044] text-[#140f08] text-xs font-bold flex items-center justify-center gap-1"
                >
                  <Swords className="w-3.5 h-3.5" /> Start Battle
                </button>
              </div>
          </div>
        )}

        {/* Step 2: Medieval II Animated 3D Pre-Battle Commander Speech Cutscene */}
        {speech && (
          <div className="absolute inset-0 z-40 flex flex-col justify-between pointer-events-none">
            {/* Top solid cinema letterbox bar */}
            <div className="bg-[#090705] border-b border-[#c49e5c]/40 px-3 sm:px-6 py-2 sm:py-2.5 flex items-center justify-between gap-2 pointer-events-auto">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="font-display text-xs sm:text-sm font-bold text-[#f7efde] truncate"
                  >
                    {speech.commanderName}
                  </span>
                  <span
                    className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border"
                    style={{
                      borderColor: speech.badgeColor,
                      color: speech.badgeColor,
                      backgroundColor: '#14100c',
                    }}
                  >
                    {speech.temperamentLabel} · ★{speech.commandStars}
                  </span>
                  <span className="hidden sm:inline text-[10.5px] text-[#cbbda2]">
                    {speech.contextLabel} · <strong className="text-[#f0cb72]">{speech.factionName}</strong> vs <strong className="text-[#f09b96]">{speech.enemyName}</strong> · {speech.oddsLabel}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => { setSpeechVoice((v) => !v); sound.playClick(); }}
                  title={speechVoice ? 'Mute commander voice' : 'Enable commander voice'}
                  className="w-8 h-8 rounded bg-[#1b150f] hover:bg-[#2a2117] border border-[#c49e5c]/35 flex items-center justify-center text-[#e9dec6]"
                >
                  {speechVoice ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-[#9a8c76]" />}
                </button>
                <button
                  onClick={dismissCommanderSpeech}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#241c14] hover:bg-[#33271c] border border-[#c49e5c]/40 text-[11px] font-bold text-[#e5d8bd]"
                >
                  <SkipForward className="w-3.5 h-3.5" /> Skip
                </button>
              </div>
            </div>

            {/* Bottom solid cinema subtitle bar — leaves 75%+ of the live 3D army unobstructed */}
            <div className="bg-[#090705] border-t border-[#d8b054]/60 pointer-events-auto">
              {/* Shot progress bar */}
              <div className="h-[3px] w-full bg-[#241c14]">
                <div
                  className="h-full transition-[width] duration-150 ease-linear"
                  style={{
                    width: `${speechProgress}%`,
                    backgroundColor: speech.badgeColor,
                  }}
                />
              </div>

              <div className="px-3 sm:px-6 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4 max-w-5xl mx-auto">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <img
                    src={speech.portraitUrl}
                    alt={speech.commanderName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg object-cover object-top border-2 border-[#d8b054] shrink-0 bg-[#120e0a]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider mb-0.5" style={{ color: speech.badgeColor }}>
                      {speechLineIdx >= speech.lines.length
                        ? 'Battle Cry · Rear Formation Shot'
                        : speechLineIdx % 3 === 0
                        ? 'Commander Bodyguard'
                        : speechLineIdx % 3 === 1
                        ? battle.isSiege ? 'Enemy Walls & Garrison' : 'Enemy Line'
                        : 'Your Ranked Army'}
                      <span className="text-[#8e806b] font-semibold ml-2 tabular-nums">
                        {speechLineIdx + 1} / {totalSpeechLines}
                      </span>
                    </div>
                    {speechLineIdx < speech.lines.length ? (
                      <p className="font-serif-body text-sm sm:text-base leading-snug text-[#f7efde]">
                        “{speech.lines[speechLineIdx]}”
                      </p>
                    ) : (
                      <p className="font-display text-sm sm:text-lg font-bold tracking-wide" style={{ color: speech.badgeColor }}>
                        “{speech.battleCry}”
                      </p>
                    )}
                  </div>
                </div>

                {/* Cutscene playback controls */}
                <div className="flex items-center justify-end gap-1.5 shrink-0">
                  <button
                    onClick={() => {
                      speechElapsedRef.current = 0;
                      setSpeechProgress(0);
                      setSpeechLineIdx((i) => Math.max(0, i - 1));
                      sound.playClick();
                    }}
                    disabled={speechLineIdx === 0}
                    aria-label="Previous line"
                    className="w-9 h-9 rounded-lg bg-[#1d1610] hover:bg-[#2a2117] disabled:opacity-35 border border-[#c49e5c]/35 flex items-center justify-center text-[#f0e4cd]"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => {
                      if (speechPaused && speechLineIdx >= totalSpeechLines - 1 && speechProgress >= 99) {
                        speechElapsedRef.current = 0;
                        setSpeechProgress(0);
                        setSpeechLineIdx(0);
                      }
                      setSpeechPaused((p) => !p);
                      sound.playClick();
                    }}
                    aria-label={speechPaused ? 'Play cutscene' : 'Pause cutscene'}
                    className="w-9 h-9 rounded-lg bg-[#2a2016] hover:bg-[#3a2d1f] border border-[#d8b054]/60 flex items-center justify-center text-[#f5d78c]"
                  >
                    {speechPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  </button>
                  <button
                    onClick={() => {
                      speechElapsedRef.current = 0;
                      setSpeechProgress(0);
                      setSpeechLineIdx((i) => Math.min(totalSpeechLines - 1, i + 1));
                      sound.playClick();
                    }}
                    disabled={speechLineIdx >= totalSpeechLines - 1}
                    aria-label="Next line"
                    className="w-9 h-9 rounded-lg bg-[#1d1610] hover:bg-[#2a2117] disabled:opacity-35 border border-[#c49e5c]/35 flex items-center justify-center text-[#f0e4cd]"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    onClick={dismissCommanderSpeech}
                    className="px-3.5 h-9 rounded-lg bg-[#b88934] hover:bg-[#cca044] text-[#140f08] text-xs font-bold flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" /> Custom Layout
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Custom Deployment Layout Bar (Reposition, Rotate, Stakes, or Skip) */}
        {showDeploy && (
          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 w-[96%] max-w-2xl rounded-xl bg-[#15100c]/95 border-2 border-[#67e8f9]/75 shadow-2xl px-2.5 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-display text-xs sm:text-sm font-bold text-[#e0f2fe]">Custom Layout</span>
                </div>
                <div className="text-[10px] text-[#b9d2dc]">
                  Select regiments or groups, then tap/right-click inside the cyan zone to place them.
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => {
                    battle.battlePhase = 'setup';
                    sound.playClick();
                    setTick((t) => t + 1);
                  }}
                  className="px-2.5 h-8 rounded-lg bg-[#241c14] hover:bg-[#33271c] border border-[#c49e5c]/45 text-[10.5px] font-bold text-[#f5d78c]"
                >
                  Auto-Arrange
                </button>
                <button
                  onClick={beginBattleNow}
                  className="px-2.5 h-8 rounded-lg bg-[#241c14] hover:bg-[#33271c] border border-[#67e8f9]/45 text-[10.5px] font-bold text-[#e0f2fe]"
                >
                  Skip Layout
                </button>
                <button
                  onClick={beginBattleNow}
                  className="px-3.5 h-8 rounded-lg bg-[#b88934] hover:bg-[#cca044] text-[#140f08] text-xs font-bold flex items-center gap-1"
                >
                  <Swords className="w-3.5 h-3.5" /> Start Battle
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-[#67e8f9]/20">
              {selUnits.length > 0 && (
                <>
                  <button
                    onClick={() => {
                      rotateUnitsFacing(battle, battle.selectedUnitIds, -Math.PI / 4);
                      sound.playClick();
                      setTick((t) => t + 1);
                    }}
                    className="px-2 h-7 rounded bg-[#1f1913] border border-[#c49e5c]/30 text-[10px] font-bold text-[#f0e4cd] flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Left
                  </button>
                  <button
                    onClick={() => {
                      faceUnitsTowardEnemy(battle, battle.selectedUnitIds);
                      sound.playClick();
                      setTick((t) => t + 1);
                    }}
                    className="px-2 h-7 rounded bg-[#1f1913] border border-[#c49e5c]/30 text-[10px] font-bold text-[#f5d78c]"
                  >
                    Face Enemy
                  </button>
                  <button
                    onClick={() => {
                      rotateUnitsFacing(battle, battle.selectedUnitIds, Math.PI / 4);
                      sound.playClick();
                      setTick((t) => t + 1);
                    }}
                    className="px-2 h-7 rounded bg-[#1f1913] border border-[#c49e5c]/30 text-[10px] font-bold text-[#f0e4cd] flex items-center gap-1"
                  >
                    <RotateCw className="w-3 h-3" /> Right
                  </button>
                  {selUnits.some((u) => canDeployStakes(u)) && (
                    <button
                      onClick={() => {
                        const res = deployWoodenStakes(battle, battle.selectedUnitIds);
                        flashOrderMsg(res.message, res.count > 0 ? '#fde68a' : '#cbbda2');
                        setTick((t) => t + 1);
                      }}
                      className="px-2 h-7 rounded bg-[#4f3b18] border border-[#fbbf24]/80 text-[10px] font-bold text-[#fef3c7]"
                    >
                      Plant Stakes
                    </button>
                  )}
                </>
              )}
              {battle.isSiege && battle.playerSide === 'attacker' && (
                <div className="ml-auto flex items-center gap-1">
                  <span className="text-[9.5px] font-bold text-[#f0cb72] tabular-nums">{battle.siegePoints ?? 0} Pts</span>
                  {(['ram', 'ladder', 'tower', 'trebuchet'] as SiegeEngineKind[]).map((kind) => {
                    const info = SIEGE_ENGINE_COSTS[kind];
                    return (
                      <button
                        key={kind}
                        disabled={(battle.siegePoints ?? 0) < info.cost}
                        onClick={() => {
                          const res = buildSiegeEngine(battle, kind, battle.attackerFactionId);
                          if (res.ok) sound.playBuild();
                          else sound.playReject();
                          flashOrderMsg(res.message, res.ok ? '#f5d78c' : '#f87171');
                          setTick((t) => t + 1);
                        }}
                        className="px-1.5 h-7 rounded bg-[#241c14] border border-[#c49e5c]/35 text-[9.5px] font-bold text-[#f5ecd9] disabled:opacity-40"
                      >
                        +{info.name.split(' ').pop()}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Live Floating Battle Events (Breaches, Charges, Routs, General Slain) */}
        {battle.battleEvents && battle.battleEvents.length > 0 && engineRef.current && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {battle.battleEvents.map((ev) => {
              const p = engineRef.current!.projectBattleToScreen(ev.x, ev.y);
              if (!p.visible) return null;
              const alpha = Math.max(0, 1 - ev.age / ev.maxAge);
              return (
                <div
                  key={ev.id}
                  style={{ left: p.sx, top: p.sy - ev.age * 24, opacity: alpha, color: ev.color }}
                  className="absolute -translate-x-1/2 -translate-y-full font-display font-bold text-xs sm:text-sm tracking-wide whitespace-nowrap drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                >
                  {ev.text}
                </div>
              );
            })}
          </div>
        )}

        {/* Golden Marquee Selection Box */}
        {dragBoxUI && (
          <div
            className="pointer-events-none absolute border-2 border-[#f5d276] bg-[#f5d276]/15"
            style={{ left: dragBoxUI.x, top: dragBoxUI.y, width: dragBoxUI.w, height: dragBoxUI.h }}
          />
        )}

        {/* Instant Command Feedback Toast */}
        {orderMsg && !showSetup && !battle.outcome && (
          <div
            className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-10 px-2.5 py-1 rounded bg-[#15110d]/92 border text-[11px] font-bold shadow-lg whitespace-nowrap"
            style={{ borderColor: orderMsg.color, color: orderMsg.color }}
          >
            {orderMsg.text}
          </div>
        )}

        {/* Optional Toggleable Minimap & Total War Unit Stat Card (Hidden by default for huge unobstructed view!) */}
        {!battle.outcome && (showMap || (showStats && firstSel)) && (
          <div className="absolute left-2 bottom-2 z-20 flex flex-col gap-1.5">
            {showStats && firstSel && (() => {
              const st = UNIT_STATS[firstSel.type];
              const mState = firstSel.moraleState ?? computeMoraleState(firstSel);
              const fState = firstSel.fatigueState ?? computeFatigueState(firstSel);
              const mCol =
                mState === 'Eager' ? 'text-[#86efac]'
                : mState === 'Steady' ? 'text-[#f0cb72]'
                : mState === 'Shaken' ? 'text-[#fb923c]'
                : 'text-[#f87171]';
              return (
                <div className="w-[178px] rounded-lg bg-[#15110d]/95 border border-[#c49e5c]/55 p-2 shadow-xl text-[10px]">
                  <div className="flex items-center justify-between gap-1 border-b border-[#c49e5c]/25 pb-1 mb-1">
                    <span className="font-display font-bold text-[#f7efde] truncate flex items-center gap-1">
                      {firstSel.commanderBodyguard && <Crown className="w-3 h-3 text-[#fbbf24] shrink-0" />}
                      {st?.name ?? firstSel.type}
                    </span>
                    <button onClick={() => setShowStats(false)} className="text-[#a99b83]"><X className="w-3 h-3" /></button>
                  </div>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 tabular-nums text-[#d8cbb0]">
                    <div className="flex justify-between"><span>Men</span><strong className="text-[#f7efde]">{Math.round(firstSel.men)}/{firstSel.maxMen}</strong></div>
                    <div className="flex justify-between"><span>Kills</span><strong className="text-[#f0cb72]">{Math.round(firstSel.kills)}</strong></div>
                    <div className="flex justify-between"><span>Atk</span><strong className="text-[#f7efde]">{st?.attack ?? 8}</strong></div>
                    <div className="flex justify-between"><span>Chg</span><strong className="text-[#f7efde]">{st?.chargeBonus ?? 4}</strong></div>
                    <div className="flex justify-between"><span>Arm</span><strong className="text-[#f7efde]">{st?.armor ?? 4}</strong></div>
                    <div className="flex justify-between"><span>Def</span><strong className="text-[#f7efde]">{st?.defense ?? 4}</strong></div>
                    {(firstSel.maxAmmo ?? 0) > 0 && (
                      <div className="flex justify-between col-span-2"><span>Ammo</span><strong className="text-[#bae6fd]">{firstSel.ammo ?? 0}/{firstSel.maxAmmo}</strong></div>
                    )}
                    <div className="flex justify-between col-span-2 pt-0.5 border-t border-[#c49e5c]/15">
                      <span>Morale</span><strong className={mCol}>{mState} ({Math.round(firstSel.morale)})</strong>
                    </div>
                    <div className="flex justify-between col-span-2">
                      <span>Fatigue</span><strong className="text-[#e6d8be]">{fState}</strong>
                    </div>
                  </div>
                  {firstSel.moraleModifiers && firstSel.moraleModifiers.length > 0 && (
                    <div className="mt-1 pt-1 border-t border-[#c49e5c]/15 text-[9px] text-[#cbbda2] truncate">
                      {firstSel.moraleModifiers.slice(0, 2).join(' · ')}
                    </div>
                  )}
                </div>
              );
            })()}
            {showMap && (
              <div className="w-[116px] rounded-lg overflow-hidden border-2 border-[#c49e5c]/65 bg-[#110d09] shadow-xl">
                <canvas
                  ref={minimapRef}
                  width={116}
                  height={126}
                  onClick={handleMinimapClick}
                  className="mm-canvas block cursor-pointer"
                />
              </div>
            )}
          </div>
        )}

        {/* Minimal Floating Right-Edge Touch Buttons (Only 2 tiny buttons unless expanded!) */}
        {!battle.outcome && (
          <div className="absolute right-2 bottom-2 z-20 flex flex-col items-end gap-1.5">
            {camOpen && (
              <div className="rounded-lg bg-[#16120d]/95 border border-[#c49e5c]/50 shadow-2xl p-1.5 space-y-1.5">
                <div className="grid grid-cols-4 gap-1">
                  {([
                    { id: 'pan', label: 'Move', icon: Hand },
                    { id: 'order', label: 'Order', icon: Navigation },
                    { id: 'box', label: 'Box', icon: MousePointer2 },
                    { id: 'orbit', label: 'Turn', icon: Orbit },
                  ] as const).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      onClick={() => { setMouseMode(id); sound.playClick(); }}
                      className={`px-2 py-1.5 rounded text-[10px] font-bold flex flex-col items-center gap-0.5 border ${mouseMode === id ? 'bg-[#b88934] border-[#f5d78c] text-[#140f08]' : 'bg-[#201a14] border-transparent text-[#cbbda2]'}`}
                    >
                      <Icon className="w-3.5 h-3.5" />{label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(['aoe4', 'tactical', 'cinematic'] as CameraPreset[]).map((p) => (
                    <button
                      key={p}
                      onClick={() => applyCameraPreset(p)}
                      className={`py-1 rounded text-[10px] font-bold border ${camPreset === p ? 'bg-[#3c3020] border-[#d8b054] text-[#f5d78c]' : 'bg-[#201a14] border-transparent text-[#cbbda2]'}`}
                    >
                      {p === 'aoe4' ? 'Battle' : p === 'tactical' ? 'High' : 'Low'}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  <button onClick={() => { camRef.current.goalPolar = Math.max(0.25, camRef.current.goalPolar - 0.16); }} aria-label="Tilt higher" className="h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#f5ecd9] flex items-center justify-center"><ChevronUp className="w-4 h-4" /></button>
                  <button onClick={() => { camRef.current.goalPolar = Math.min(1.35, camRef.current.goalPolar + 0.16); }} aria-label="Tilt lower" className="h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#f5ecd9] flex items-center justify-center"><ChevronDown className="w-4 h-4" /></button>
                  <button onClick={() => { camRef.current.goalAzimuth += 0.35; }} aria-label="Rotate left" className="h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#f5ecd9] flex items-center justify-center"><RotateCcw className="w-3.5 h-3.5" /></button>
                  <button onClick={() => { camRef.current.goalAzimuth -= 0.35; }} aria-label="Rotate right" className="h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#f5ecd9] flex items-center justify-center"><RotateCw className="w-3.5 h-3.5" /></button>
                  <button onClick={() => { camRef.current.goalDistance = Math.max(18, camRef.current.goalDistance * 0.84); }} aria-label="Zoom in" className="h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#f5ecd9] flex items-center justify-center"><Plus className="w-4 h-4" /></button>
                  <button onClick={() => { camRef.current.goalDistance = Math.min(210, camRef.current.goalDistance * 1.18); }} aria-label="Zoom out" className="h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#f5ecd9] flex items-center justify-center"><Minus className="w-4 h-4" /></button>
                  <button onClick={resetCamera} aria-label="Reset camera" className="col-span-2 h-8 rounded bg-[#201a14] border border-[#c49e5c]/30 text-[#e5c26b] text-[10px] font-bold flex items-center justify-center gap-1"><Maximize2 className="w-3.5 h-3.5" /> Reset</button>
                </div>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  const next = mouseMode === 'order' ? 'pan' : 'order';
                  setMouseMode(next);
                  sound.playClick();
                  flashOrderMsg(next === 'order' ? 'Tap field to command' : 'Drag to pan camera', next === 'order' ? '#4ade80' : '#f5d78c');
                }}
                className={`h-9 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 shadow-lg ${
                  mouseMode === 'order'
                    ? 'bg-[#b88934] border-[#f5d78c] text-[#140f08]'
                    : 'bg-[#16120d]/92 border-[#c49e5c]/50 text-[#f5ecd9]'
                }`}
              >
                {mouseMode === 'order' ? <Navigation className="w-3.5 h-3.5" /> : <Hand className="w-3.5 h-3.5" />}
                {mouseMode === 'order' ? 'Order' : 'Move'}
              </button>
              <button
                onClick={() => { setCamOpen((v) => !v); setOrdersOpen(false); setMenuOpen(false); sound.playClick(); }}
                aria-label="Camera controls"
                className={`w-9 h-9 rounded-lg border flex items-center justify-center shadow-lg ${
                  camOpen
                    ? 'bg-[#3c3020] border-[#d8b054] text-[#f5d78c]'
                    : 'bg-[#16120d]/92 border-[#c49e5c]/50 text-[#f5ecd9]'
                }`}
              >
                <Camera className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Expandable Tactical Orders Sheet (Hidden by default — clean uncluttered battlefield!) */}
        {ordersOpen && !battle.outcome && (
          <div className="absolute left-2 right-2 bottom-2 z-30 max-w-2xl mx-auto rounded-xl bg-[#16120d]/96 border border-[#c49e5c]/60 shadow-2xl p-2.5 space-y-2 max-h-[60dvh] overflow-y-auto scroll-medieval">
            <div className="flex items-center justify-between border-b border-[#c49e5c]/25 pb-1">
              <span className="font-display text-xs font-bold text-[#f5d78c]">Orders &amp; Squads</span>
              <button onClick={() => setOrdersOpen(false)} className="w-7 h-7 rounded bg-[#261f18] flex items-center justify-center text-[#d8cbb0]"><X className="w-4 h-4" /></button>
            </div>

            {/* Section 1: Selection & Squads */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                onClick={() => {
                  setMultiSelect((v) => !v);
                  sound.playClick();
                  flashOrderMsg(!multiSelect ? 'Multi-Select ON' : 'Multi-Select OFF', !multiSelect ? '#7dd3fc' : '#cbbda2');
                }}
                className={`px-2.5 min-h-[32px] rounded text-[10.5px] font-bold border flex items-center gap-1 ${multiSelect ? 'bg-[#254961] border-[#7dd3fc] text-[#e0f2fe]' : 'bg-[#241d17] border-[#c49e5c]/30 text-[#e6d8be]'}`}
              >
                <Layers className="w-3 h-3" /> Multi
              </button>
              {firstSel && (
                <button
                  onClick={() => {
                    sound.playClick();
                    battle.selectedUnitIds = playerUnits.filter((p) => p.type === firstSel.type && p.men > 0 && !p.routing).map((p) => p.id);
                    flashOrderMsg(`All ${UNIT_STATS[firstSel.type]?.name ?? firstSel.type}`, '#f5d78c');
                    setTick((t) => t + 1);
                  }}
                  className="px-2.5 min-h-[32px] rounded bg-[#2d251b] border border-[#d8b054]/50 text-[10.5px] font-bold text-[#f5d78c]"
                >
                  Same
                </button>
              )}
              {(['all', 'infantry', 'cavalry', 'missile', 'siege'] as const).map((g) => (
                <button key={g} onClick={() => selectGroup(g)} className="px-2 min-h-[32px] rounded bg-[#241d17] border border-[#c49e5c]/25 text-[10px] font-semibold text-[#e6d8be] capitalize">
                  {g}
                </button>
              ))}
              <button
                onClick={() => {
                  if (!squadSaveMode && selUnits.length === 0) { flashOrderMsg('Select units first', '#facc15'); return; }
                  setSquadSaveMode((v) => !v);
                  sound.playClick();
                }}
                className={`px-2 min-h-[32px] rounded text-[10px] font-bold border flex items-center gap-1 ${squadSaveMode ? 'bg-[#7c5a18] border-[#facc15] text-[#fef9c3]' : 'bg-[#1f1913] border-[#c49e5c]/30 text-[#d8c8a8]'}`}
              >
                <Save className="w-3 h-3" /> {squadSaveMode ? 'Pick #' : 'Save'}
              </button>
              {[1, 2, 3, 4].map((slot) => {
                const sq = battle.squads?.[slot];
                const aliveCount = sq ? sq.unitIds.filter((id) => battle.units.some((u) => u.id === id && u.men > 0 && !u.routing)).length : 0;
                const isSqAi = Boolean(sq?.aiControlled && aliveCount > 0);
                return (
                  <div key={slot} className="flex items-center">
                    <button
                      onClick={() => {
                        if (squadSaveMode || aliveCount === 0) {
                          if (selUnits.length > 0) {
                            const n = assignSquad(battle, slot, battle.selectedUnitIds);
                            sound.playClick();
                            setSquadSaveMode(false);
                            flashOrderMsg(`Saved ${n} → S${slot}`, '#f5d78c');
                          }
                        } else {
                          recallSquad(battle, slot);
                          sound.playClick();
                          flashOrderMsg(
                            isSqAi
                              ? `Squad ${slot} (${SQUAD_AI_INFO[sq!.aiMode as Exclude<SquadAiMode, 'manual'>]?.label ?? 'AI'})`
                              : `Squad ${slot} (${aliveCount})`,
                            isSqAi ? '#7dd3fc' : '#93c5fd'
                          );
                        }
                        setTick((t) => t + 1);
                      }}
                      className={`px-2 min-h-[32px] text-[10px] font-bold border ${aliveCount > 0 && !squadSaveMode ? 'rounded-l' : 'rounded'} ${squadSaveMode ? 'bg-[#5c4314] border-[#facc15] text-[#fef9c3]' : isSqAi ? 'bg-[#193342] border-[#38bdf8]/80 text-[#e0f2fe]' : aliveCount > 0 ? 'bg-[#2a2319] border-[#d8b054]/60 text-[#f5d78c]' : 'bg-[#1a1510] border-[#c49e5c]/20 text-[#9c8e78]'}`}
                    >
                      {aliveCount > 0 ? `S${slot}(${aliveCount})` : `+S${slot}`}
                    </button>
                    {aliveCount > 0 && !squadSaveMode && (
                      <>
                        <button
                          onClick={() => {
                            const res = setSquadAiControl(battle, slot, !isSqAi);
                            sound.playClick();
                            flashOrderMsg(res.message, !isSqAi ? '#38bdf8' : '#cbbda2');
                            setTick((t) => t + 1);
                          }}
                          aria-label={`Toggle AI Commander for Squad ${slot}`}
                          title={isSqAi ? 'AI Commander ON (tap to return to manual)' : 'Assign AI Commander to this group'}
                          className={`px-1.5 min-h-[32px] border border-l-0 text-[9.5px] font-bold flex items-center gap-0.5 ${isSqAi ? 'bg-[#0ea5e9]/30 border-[#38bdf8]/80 text-[#bae6fd]' : 'bg-[#221c16] border-[#c49e5c]/35 text-[#cbbda2]'}`}
                        >
                          <Bot className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => { clearSquad(battle, slot); sound.playClick(); setTick((t) => t + 1); }}
                          aria-label={`Disband Squad ${slot}`}
                          className="px-1.5 min-h-[32px] rounded-r bg-[#361e1e] border border-l-0 border-[#b84a4b]/50 text-[#f3a6a2] text-[10px] font-bold"
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Section 1.5: Selected Group AI Commander (Medieval II Android style) */}
            {(() => {
              const activeSlot = firstSel?.squadId && battle.squads?.[firstSel.squadId] ? firstSel.squadId : null;
              if (!activeSlot) return null;
              const sq = battle.squads![activeSlot];
              const aiOn = Boolean(sq.aiControlled && sq.aiMode && sq.aiMode !== 'manual');
              const curMode: Exclude<SquadAiMode, 'manual'> =
                sq.aiMode && sq.aiMode !== 'manual' ? sq.aiMode : 'balanced';
              return (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#38bdf8]/20">
                  <span className="text-[10px] font-bold text-[#bae6fd] flex items-center gap-1 mr-0.5">
                    <Bot className="w-3.5 h-3.5 text-[#38bdf8]" /> S{activeSlot} AI
                  </span>
                  <button
                    onClick={() => {
                      const res = setSquadAiControl(battle, activeSlot, !aiOn, aiOn ? 'manual' : curMode);
                      sound.playClick();
                      flashOrderMsg(res.message, !aiOn ? '#38bdf8' : '#cbbda2');
                      setTick((t) => t + 1);
                    }}
                    className={`px-2 min-h-[28px] rounded text-[10px] font-bold border ${
                      aiOn
                        ? 'bg-[#0369a1]/60 border-[#38bdf8] text-[#e0f2fe]'
                        : 'bg-[#211b15] border-[#c49e5c]/30 text-[#cbbda2]'
                    }`}
                  >
                    {aiOn ? 'AI ON' : 'Manual'}
                  </button>
                  {(['balanced', 'skirmish', 'defend', 'attack'] as const).map((m) => {
                    const active = aiOn && curMode === m;
                    return (
                      <button
                        key={m}
                        onClick={() => {
                          const res = setSquadAiControl(battle, activeSlot, true, m);
                          sound.playClick();
                          flashOrderMsg(res.message, '#7dd3fc');
                          setTick((t) => t + 1);
                        }}
                        title={SQUAD_AI_INFO[m].shortDesc}
                        className={`px-2 min-h-[28px] rounded text-[10px] font-bold border capitalize ${
                          active
                            ? 'bg-[#254961] border-[#7dd3fc] text-white'
                            : 'bg-[#1a1510] border-[#c49e5c]/20 text-[#bcae96]'
                        }`}
                      >
                        {SQUAD_AI_INFO[m].label}
                      </button>
                    );
                  })}
                  <span className="text-[9.5px] text-[#9ec5dc] hidden sm:inline">
                    {aiOn ? SQUAD_AI_INFO[curMode].shortDesc : 'Tap a mode to assign AI Commander'}
                  </span>
                </div>
              );
            })()}

            {/* Section 2: Formations & Stances */}
            {firstSel && (
              <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-[#c49e5c]/15">
                {getAvailableFormations(firstSel).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFormation(f)}
                    title={FORMATION_INFO[f].shortDesc}
                    className={`px-2.5 min-h-[32px] rounded text-[10.5px] font-bold border ${
                      firstSel.formation === f
                        ? 'bg-[#3c3020] border-[#d8b054] text-[#f5d78c]'
                        : 'bg-[#1f1913] border-[#c49e5c]/20 text-[#bcae96]'
                    }`}
                  >
                    {FORMATION_INFO[f].label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    const nowRun = toggleRunMode(battle, battle.selectedUnitIds);
                    sound.playClick();
                    flashOrderMsg(nowRun ? 'Running' : 'Walking', nowRun ? '#facc15' : '#86efac');
                    setTick((t) => t + 1);
                  }}
                  className={`px-2.5 min-h-[32px] rounded text-[10.5px] font-bold border ${firstSel.running !== false ? 'bg-[#4f3d16] border-[#facc15]/70 text-[#fef9c3]' : 'bg-[#1f2f21] border-[#86efac]/60 text-[#dcfce7]'}`}
                >
                  {firstSel.running !== false ? 'Run' : 'Walk'}
                </button>
                <button
                  onClick={() => {
                    selUnits.forEach((u) => {
                      u.shieldWall = !u.shieldWall;
                      if (u.shieldWall) u.charging = false;
                    });
                    const on = selUnits.some((u) => u.shieldWall);
                    sound.playClick();
                    flashOrderMsg(on ? 'Shield Wall ON' : 'Shield Wall OFF', on ? '#93c5fd' : '#cbbda2');
                    setTick((t) => t + 1);
                  }}
                  className={`px-2.5 min-h-[32px] rounded text-[10.5px] font-bold border flex items-center gap-1 ${firstSel.shieldWall ? 'bg-[#28567d] border-[#93c5fd] text-white' : 'bg-[#241d17] border-[#c49e5c]/25 text-[#e6d8be]'}`}
                >
                  <Shield className="w-3 h-3" /> Shield
                </button>
                <button
                  onClick={() => {
                    const nextGuard = !selUnits.every((u) => u.guardMode);
                    setUnitGuardMode(battle, battle.selectedUnitIds, nextGuard);
                    sound.playClick();
                    flashOrderMsg(
                      nextGuard ? 'Guard / Defense ON — Hold line, no chase' : 'Guard OFF — Will pursue enemies',
                      nextGuard ? '#86efac' : '#facc15'
                    );
                    setTick((t) => t + 1);
                  }}
                  title="Defense Stance: hold position and never chase fleeing enemies"
                  className={`px-2.5 min-h-[32px] rounded text-[10.5px] font-bold border flex items-center gap-1 ${firstSel.guardMode ? 'bg-[#364d36] border-[#86efac]/70 text-[#ecfdf5]' : 'bg-[#1f1913] border-[#c49e5c]/20 text-[#bcae96]'}`}
                >
                  Guard
                </button>
                <button
                  onClick={() => {
                    battle.fireArrows = !battle.fireArrows;
                    sound.playClick();
                    flashOrderMsg(battle.fireArrows ? 'Fire Arrows ON!' : 'Standard Arrows', battle.fireArrows ? '#fb923c' : '#cbbda2');
                    setTick((t) => t + 1);
                  }}
                  className={`px-2.5 min-h-[32px] rounded text-[10.5px] font-bold border flex items-center gap-1 ${battle.fireArrows ? 'bg-[#7c2d12] border-[#fb923c] text-[#ffedd5]' : 'bg-[#241d17] border-[#c49e5c]/25 text-[#e6d8be]'}`}
                >
                  <Flame className="w-3 h-3" /> Fire
                </button>
                {(firstSel.role === 'missile' || firstSel.role === 'horse_archer' || firstSel.role === 'siege') && (
                  <button
                    onClick={() => {
                      const nextFire = !selUnits.every((u) => u.fireAtWill);
                      setUnitFireAtWill(battle, battle.selectedUnitIds, nextFire);
                      sound.playClick();
                      flashOrderMsg(nextFire ? 'Fire at Will ON' : 'Hold Fire', nextFire ? '#facc15' : '#cbbda2');
                      setTick((t) => t + 1);
                    }}
                    className={`px-2 min-h-[32px] rounded text-[10px] font-bold border ${firstSel.fireAtWill ? 'bg-[#5c3e18] border-[#facc15]/70 text-[#fef9c3]' : 'bg-[#1f1913] border-[#c49e5c]/20 text-[#bcae96]'}`}
                  >
                    Auto-Fire
                  </button>
                )}
                {(firstSel.role === 'missile' || firstSel.role === 'horse_archer' || firstSel.role === 'cavalry') && (
                  <button
                    onClick={() => {
                      const nextSk = !selUnits.every((u) => u.skirmishMode);
                      setUnitSkirmishMode(battle, battle.selectedUnitIds, nextSk);
                      sound.playClick();
                      flashOrderMsg(nextSk ? 'Skirmish ON (Evade charges & volleys)' : 'Skirmish OFF (Stand Firm)', nextSk ? '#7dd3fc' : '#cbbda2');
                      setTick((t) => t + 1);
                    }}
                    title="Auto-evade charging enemies and dodge incoming projectiles"
                    className={`px-2 min-h-[32px] rounded text-[10px] font-bold border ${firstSel.skirmishMode ? 'bg-[#2c4c57] border-[#7dd3fc]/70 text-[#e0f2fe]' : 'bg-[#1f1913] border-[#c49e5c]/20 text-[#bcae96]'}`}
                  >
                    Skirmish
                  </button>
                )}
                {selUnits.some((u) => u.role === 'missile') && (() => {
                  const readyCount = selUnits.filter((u) => canDeployStakes(u)).length;
                  return (
                    <button
                      onClick={() => {
                        const res = deployWoodenStakes(battle, battle.selectedUnitIds);
                        flashOrderMsg(res.message, res.count > 0 ? '#fde68a' : '#cbbda2');
                        setTick((t) => t + 1);
                      }}
                      disabled={readyCount === 0}
                      title="Plant sharpened wooden stakes in front of archers to impale charging cavalry"
                      className={`px-2 min-h-[32px] rounded text-[10px] font-bold border ${
                        readyCount > 0
                          ? 'bg-[#4f3b18] border-[#fbbf24]/80 text-[#fef3c7]'
                          : 'bg-[#1a1510] border-[#c49e5c]/15 text-[#7c7161] opacity-60'
                      }`}
                    >
                      Stakes ({readyCount})
                    </button>
                  );
                })()}
              </div>
            )}

            {/* Section 3: Direct Actions (Every button obeys strictly!) */}
            {firstSel && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#c49e5c]/15">
                <button
                  onClick={() => {
                    const n = issueOrderEngageNearest(battle, battle.selectedUnitIds);
                    if (n > 0) {
                      sound.playMarch();
                      flashOrderMsg(`Engaging in formation (${n})`, '#fb923c');
                    } else {
                      sound.playReject();
                      flashOrderMsg('No reachable target yet!', '#facc15');
                    }
                    setOrdersOpen(false);
                    setTick((t) => t + 1);
                  }}
                  className="px-3 min-h-[34px] rounded bg-[#7c4318] border border-[#fb923c]/70 text-[#ffedd5] text-[11px] font-bold flex items-center gap-1"
                >
                  <Swords className="w-3.5 h-3.5" /> Engage
                </button>
                <button
                  onClick={() => {
                    const n = issueOrderChargeNearest(battle, battle.selectedUnitIds);
                    if (n > 0) {
                      sound.playCharge();
                      flashOrderMsg(`Charging (${n})!`, '#f87171');
                    } else {
                      sound.playReject();
                      flashOrderMsg('Awaiting breach!', '#facc15');
                    }
                    setOrdersOpen(false);
                    setTick((t) => t + 1);
                  }}
                  className="px-3 min-h-[34px] rounded bg-[#7c2324] border border-[#f87171]/60 text-white text-[11px] font-bold flex items-center gap-1"
                >
                  <Swords className="w-3.5 h-3.5" /> Charge
                </button>
                <button
                  onClick={() => {
                    const n = issueOrderStop(battle, battle.selectedUnitIds);
                    sound.playClick();
                    flashOrderMsg(n > 0 ? `Holding ground (${n})` : 'No active unit', n > 0 ? '#86efac' : '#facc15');
                    setOrdersOpen(false);
                    setTick((t) => t + 1);
                  }}
                  className="px-3 min-h-[34px] rounded bg-[#1f3324] border border-[#86efac]/60 text-[#dcfce7] text-[11px] font-bold"
                >
                  Hold
                </button>
                <button
                  onClick={() => {
                    const res = triggerRally(battle, battle.selectedUnitIds);
                    flashOrderMsg(
                      res.count > 0
                        ? `Rallied ${res.count} unit${res.count > 1 ? 's' : ''}!`
                        : res.cooldownLeft > 0
                        ? `Rally ready in ${res.cooldownLeft}s`
                        : 'Select a living unit',
                      res.count > 0 ? '#f5d78c' : '#facc15'
                    );
                    setOrdersOpen(false);
                    setTick((t) => t + 1);
                  }}
                  className="px-3 min-h-[34px] rounded bg-[#382b18] border border-[#d8b054]/50 text-[#f5d78c] text-[11px] font-bold flex items-center gap-1"
                >
                  <Zap className="w-3.5 h-3.5" /> Rally
                </button>
                <button
                  onClick={() => {
                    const n = issueOrderRetreat(battle, battle.selectedUnitIds);
                    if (n > 0) {
                      sound.playMarch();
                      flashOrderMsg(`Withdrawing ${n} unit${n > 1 ? 's' : ''} (5s)`, '#f2d68a');
                    } else {
                      sound.playReject();
                      flashOrderMsg('No active unit to withdraw', '#facc15');
                    }
                    setOrdersOpen(false);
                    setTick((t) => t + 1);
                  }}
                  className="px-2.5 min-h-[34px] rounded bg-[#362c20] border border-[#c49e5c]/40 text-[#f2d68a] text-[11px] font-bold"
                >
                  Retreat
                </button>
                {battle.isSiege && selUnits.some((u) => u.role !== 'cavalry' && u.role !== 'horse_archer' && u.role !== 'siege') && (
                  <>
                    <button
                      onClick={() => {
                        const canAttClimb = battle.playerSide === 'defender' || findNearestInfantryClimbPoint(battle, firstSel.x) !== null;
                        if (!canAttClimb) { sound.playReject(); flashOrderMsg('Need ladder or tower!', '#facc15'); return; }
                        const n = placeUnitsOnWalls(battle, battle.selectedUnitIds);
                        if (n > 0) flashOrderMsg(`${n} climbing walls`, '#7dd3fc');
                        else flashOrderMsg('No intact wall section', '#facc15');
                        setOrdersOpen(false);
                        setTick((t) => t + 1);
                      }}
                      className="px-2.5 min-h-[34px] rounded bg-[#1f3b4d] border border-[#7dd3fc]/60 text-[#e0f2fe] text-[11px] font-bold"
                    >
                      {battle.playerSide === 'defender' ? 'Man Walls' : 'Scale Wall'}
                    </button>
                    {selUnits.some((u) => u.onWall) && (
                      <button
                        onClick={() => {
                          const n = issueOrderDisembarkWall(battle, battle.selectedUnitIds);
                          if (n > 0) flashOrderMsg(`${n} leaving wall`, '#f5d78c');
                          setOrdersOpen(false);
                          setTick((t) => t + 1);
                        }}
                        className="px-2.5 min-h-[34px] rounded bg-[#332a1d] border border-[#c49e5c]/45 text-[#f5e7c8] text-[11px] font-bold"
                      >
                        Off Wall
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Battle Outcome Overlay */}
        {battle.outcome && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#090705]/86 p-4">
            <div className="w-full max-w-lg rounded-xl m2-panel border-2 border-[#dfb85d]/80 text-center overflow-hidden">
              <div className="relative h-44 w-full bg-[#120e0a] border-b border-[#d8b054]/30">
                <img
                  src={battle.outcome.winnerFactionId === state.playerFactionId ? EVENT_ART_VICTORY : EVENT_ART_SIEGE}
                  alt="Battle outcome painting"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center"
                />
                <div className="absolute inset-0 m2-vignette pointer-events-none" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#16120e] via-[#16120e]/28 to-transparent" />
                <h2 className="absolute bottom-2.5 left-0 right-0 font-display text-2xl sm:text-3xl font-bold text-[#f7d988] drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
                  {battle.outcome.winnerFactionId === state.playerFactionId ? 'Decisive Victory' : 'Defeat'}
                </h2>
              </div>
              <div className="p-5">
                <p className="text-sm text-[#e3d6bc] font-serif-body">{battle.outcome.summary}</p>
                <div className="mt-4 grid grid-cols-4 gap-2 py-3 border-y border-[#c49e5c]/28 text-xs tabular-nums">
                  <div><div className="text-[#a99b83]">{att.shortName} Lost</div><div className="font-bold text-[#f09b96]">{battle.outcome.attackerLosses}</div></div>
                  <div><div className="text-[#a99b83]">{def.shortName} Lost</div><div className="font-bold text-[#f09b96]">{battle.outcome.defenderLosses}</div></div>
                  <div><div className="text-[#a99b83]">Duration</div><div className="font-bold text-[#f5ecd9]">{formatClock(battle.elapsed)}</div></div>
                  <div><div className="text-[#a99b83]">Spoils</div><div className="font-bold text-[#f0cb72]">+{battle.outcome.lootGold}g</div></div>
                </div>
                <button onClick={onFinishBattle} className="mt-4 w-full py-3 rounded-md m2-btn-gold text-sm font-bold">
                  Return to Campaign Map
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Ultra-Compact Single-Row Bottom Unit Strip (85%+ screen remains pure battlefield!) */}
      <div className="bg-[#14100c] border-t border-[#c49e5c]/35 shrink-0">
        {!cardsOpen ? (
          <button
            onClick={() => setCardsOpen(true)}
            className="w-full h-7 flex items-center justify-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#d8c8a8]"
          >
            <ChevronUp className="w-3.5 h-3.5" /> Show Units
          </button>
        ) : (
          <div className="flex items-center gap-1.5 px-1.5 py-1.5">
            {/* Compact Map / Stats / Hide column */}
            <div className="flex flex-col gap-1 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => { setShowMap((v) => !v); sound.playClick(); }}
                  aria-label="Toggle minimap"
                  className={`w-8 h-7 rounded border flex items-center justify-center ${showMap ? 'bg-[#3c3020] border-[#d8b054] text-[#f5d78c]' : 'bg-[#211b15] border-[#c49e5c]/25 text-[#cbbda2]'}`}
                >
                  <MapIcon className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => { setShowStats((v) => !v); sound.playClick(); }}
                  aria-label="Toggle unit stats"
                  className={`w-8 h-7 rounded border flex items-center justify-center ${showStats ? 'bg-[#3c3020] border-[#d8b054] text-[#f5d78c]' : 'bg-[#211b15] border-[#c49e5c]/25 text-[#cbbda2]'}`}
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                onClick={() => { setCardsOpen(false); setOrdersOpen(false); }}
                aria-label="Collapse unit bar"
                className="h-4 rounded bg-[#1c1611] border border-[#c49e5c]/15 text-[#9c8e78] flex items-center justify-center"
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>

            {/* Slim Scrollable Regiment Cards */}
            <div className="flex-1 flex gap-1 overflow-x-auto scroll-medieval min-w-0">
              {playerUnits.map((u) => {
                const active = battle.selectedUnitIds.includes(u.id);
                const pct = Math.round((Math.max(0, u.men) / u.maxMen) * 100);
                const mPct = Math.round((Math.max(0, u.morale) / Math.max(1, u.maxMorale)) * 100);
                const st = UNIT_STATS[u.type];
                const facColor = state.factions[u.factionId]?.color ?? '#d8b054';
                const role = st?.role ?? u.role;
                const roleTag = role === 'siege' ? 'ART' : role === 'cavalry' || role === 'horse_archer' ? 'CAV' : role === 'missile' ? 'RNG' : 'INF';
                return (
                  <button
                    key={u.id}
                    disabled={u.men <= 0}
                    onClick={(e) => {
                      sound.playClick();
                      if (e.shiftKey || multiSelect) {
                        battle.selectedUnitIds = battle.selectedUnitIds.includes(u.id)
                          ? battle.selectedUnitIds.filter((id) => id !== u.id)
                          : [...battle.selectedUnitIds, u.id];
                      } else {
                        battle.selectedUnitIds = [u.id];
                      }
                      setTick((t) => t + 1);
                    }}
                    className={`relative shrink-0 pl-2.5 pr-2 py-1 rounded border min-w-[88px] max-w-[108px] h-[50px] text-left overflow-hidden disabled:opacity-30 transition-colors ${
                      active
                        ? 'bg-[#362b1c] border-[#ecc76a] m2-bevel'
                        : 'bg-[#1e1812] border-[#c49e5c]/26 hover:border-[#d8b054]/58'
                    }`}
                  >
                    <span
                      className="absolute left-0 top-0 bottom-0 w-[3px]"
                      style={{ backgroundColor: u.routing ? '#ef4444' : facColor }}
                    />
                    <div className="flex items-center justify-between gap-0.5">
                      <span className="text-[9.5px] font-bold text-[#f7efdc] truncate flex items-center gap-0.5">
                        {u.commanderBodyguard && <Crown className="w-2.5 h-2.5 text-[#fbbf24] shrink-0" />}
                        {st?.name.split(' ')[0] ?? u.type}
                      </span>
                      {u.squadId ? (
                        <span className={`px-1 rounded text-[7.5px] font-bold shrink-0 ${battle.squads?.[u.squadId]?.aiControlled ? 'bg-[#0369a1]/85 text-[#e0f2fe]' : 'bg-[#2c4c63] text-[#bae6fd]'}`}>
                          S{u.squadId}{battle.squads?.[u.squadId]?.aiControlled ? '·AI' : ''}
                        </span>
                      ) : (
                        <span className="text-[7px] font-bold text-[#a99b83] shrink-0 tracking-wide">
                          {roleTag}
                        </span>
                      )}
                    </div>
                    <div className="text-[9px] text-[#d6c8ae] tabular-nums flex justify-between leading-tight">
                      <span className="font-semibold">{u.routing ? 'ROUT' : Math.round(u.men)}</span>
                      <span className={u.feignedRetreat ? 'text-[#f2d68a]' : u.charging ? 'text-[#f87171]' : u.guardMode && u.orderQueueKind === 'hold' ? 'text-[#86efac]' : u.orderQueueKind === 'attack' ? 'text-[#fb923c]' : u.skirmishMode ? 'text-[#7dd3fc]' : 'text-[#93c5fd]'}>
                        {u.routing ? ''
                          : u.feignedRetreat ? 'RET'
                          : u.onWall ? 'W'
                          : u.charging ? 'CHG'
                          : u.orderQueueKind === 'climb' ? 'CLM'
                          : u.orderQueueKind === 'attack' ? 'ENG'
                          : u.orderQueueKind === 'move' ? 'MOV'
                          : u.guardMode && u.orderQueueKind === 'hold' ? 'GRD'
                          : u.orderQueueKind === 'hold' ? 'HLD'
                          : u.skirmishMode ? 'SKR'
                          : FORMATION_INFO[u.formation]?.shortCode ?? ''}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-[2px] bg-[#100d0a] overflow-hidden border border-white/5">
                      <div className="h-full" style={{ width: `${pct}%`, backgroundColor: u.routing ? '#f87171' : '#358c64' }} />
                    </div>
                    <div className="mt-0.5 h-[3px] rounded-[1px] bg-[#100d0a] overflow-hidden">
                      <div className="h-full" style={{ width: `${mPct}%`, backgroundColor: '#eab308' }} />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Single Prominent Orders Toggle Button */}
            <button
              onClick={() => { setOrdersOpen((v) => !v); setCamOpen(false); setMenuOpen(false); sound.playClick(); }}
              className={`shrink-0 h-[48px] px-2.5 rounded-lg border text-[10.5px] font-bold flex flex-col items-center justify-center gap-0.5 ${
                ordersOpen
                  ? 'bg-[#d8b054] border-[#fef3c7] text-[#140f08]'
                  : 'bg-[#2a2117] border-[#c49e5c]/55 text-[#f5d78c]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              Orders
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
