import { useEffect, useRef, useState } from 'react';
import {
  Castle,
  Compass,
  Crown,
  Handshake,
  Hourglass,
  Menu,
  Map as MapIcon,
  Minus,
  Plus,
  RotateCcw,
  Save,
  ScrollText,
  Shield,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { FactionId, GameState, MapOverlayMode, TileData } from './game/types';
import { createInitialGameState, generateWorldMap, MAP_COLS, MAP_ROWS } from './game/worldData';
import {
  acceptSiegeSurrender,
  checkVictory,
  commandArmyToSettlement,
  endPlayerTurn,
  getFactionEconomyRates,
  sallyOutFromSettlement,
  stepCampaign,
  applyBattleOutcomeToCampaign,
} from './game/simulation';
import {
  AUTOSAVE_SLOT_ID,
  getLatestSaveId,
  hasAnySave,
  loadCampaignFromSlot,
  saveCampaignToSlot,
} from './game/saveManager';
import {
  CameraState,
  getMapWorldBounds,
  gridToIso,
  renderMinimap,
  renderWorldMap,
  screenToWorld,
  TILE_H,
  TILE_W,
} from './game/isometricRenderer';
import { getControlledWithVassalsCount } from './game/diplomacyEngine';
import { sound } from './game/audioEngine';
import { TitleScreen } from './components/TitleScreen';
import { DiplomacyModal } from './components/DiplomacyModal';
import { SettlementSheet } from './components/SettlementSheet';
import { ArmySheet } from './components/ArmySheet';
import { FleetSheet } from './components/FleetSheet';
import { BattleView } from './components/BattleView';
import { RealmDrawer } from './components/RealmDrawer';
import { ChronicleDrawer } from './components/ChronicleDrawer';
import { SaveSlotsModal } from './components/SaveSlotsModal';
import { EventModal } from './components/EventModal';
import { CheatModal } from './components/CheatModal';
import { advanceEventQueue, castPapalVote } from './game/papacyAndEvents';
import { preloadAllUnitSprites } from './game/spriteEngine';
import { CampaignMode, getVictoryProgress } from './game/medieval2Data';

export default function App() {
  const [hasSave, setHasSave] = useState<boolean>(() => hasAnySave());
  const [inTitle, setInTitle] = useState<boolean>(true);
  const gameRef = useRef<GameState>(createInitialGameState('england'));
  const tilesRef = useRef<TileData[][]>(generateWorldMap(gameRef.current.settlements));
  const [, setUiTick] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<CameraState>({ x: 0, y: 1100, zoom: 0.42 });
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    camX: number;
    camY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, camX: 0, camY: 0 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist0: number; zoom0: number } | null>(null);

  const armyPosRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const settlePosRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const fleetPosRef = useRef<Map<string, { x: number; y: number }>>(new Map());

  const [selectedSettlementId, setSelectedSettlementId] = useState<string | null>(null);
  const [selectedArmyId, setSelectedArmyId] = useState<string | null>(null);
  const [selectedFleetId, setSelectedFleetId] = useState<string | null>(null);
  const [hoveredSettlementId, setHoveredSettlementId] = useState<string | null>(null);
  const [overlayMode, setOverlayMode] = useState<MapOverlayMode>('political');
  const [diplomacyOpen, setDiplomacyOpen] = useState(false);
  const [diplomacyTarget, setDiplomacyTarget] = useState<FactionId | null>(null);
  const [realmOpen, setRealmOpen] = useState(false);
  const [chronicleOpen, setChronicleOpen] = useState(false);
  const [savesOpen, setSavesOpen] = useState(false);
  const [turnSummary, setTurnSummary] = useState<string[] | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cheatsOpen, setCheatsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState(sound.isMuted());
  const [showMinimap, setShowMinimap] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );

  // Preload all 6 HD chroma-keyed AoE2:DE unit sprites immediately on mount
  useEffect(() => {
    preloadAllUnitSprites();
  }, []);

  // Classic Medieval II ` / ~ hotkey to toggle the Royal Cheat Console
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (inTitle) return;
      if (e.key === '`' || e.key === '~') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        sound.playClick();
        setCheatsOpen((v) => !v);
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inTitle]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const bump = (msg?: string) => {
    if (gameRef.current.phase === 'playing') checkVictory(gameRef.current);
    if (msg) showToast(msg);
    setUiTick((t) => t + 1);
  };

  const centerOnGrid = (col: number, row: number, zoom?: number) => {
    const pos = gridToIso(col, row, 2);
    camRef.current.x = pos.x;
    camRef.current.y = pos.y;
    if (zoom !== undefined) camRef.current.zoom = zoom;
  };

  const startNewCampaign = (factionId: FactionId, mode: CampaignMode = 'long') => {
    sound.playFanfare();
    const fresh = createInitialGameState(factionId, mode);
    gameRef.current = fresh;
    tilesRef.current = generateWorldMap(fresh.settlements);
    const cap = fresh.settlements.find((s) => s.id === fresh.factions[factionId].capitalId);
    if (cap) centerOnGrid(cap.x, cap.y, window.innerWidth < 768 ? 0.46 : 0.62);
    setSelectedSettlementId(null);
    setSelectedArmyId(null);
    setDiplomacyOpen(false);
    setRealmOpen(false);
    setChronicleOpen(false);
    setSavesOpen(false);
    setTurnSummary(null);
    setMenuOpen(false);
    setInTitle(false);
    saveCampaignToSlot(fresh, AUTOSAVE_SLOT_ID, 'Autosave');
    setHasSave(true);
    setUiTick((t) => t + 1);
  };

  const loadSlot = (slotId: string) => {
    const loaded = loadCampaignFromSlot(slotId);
    if (!loaded) {
      showToast('Could not load that save slot.');
      return;
    }
    sound.playClick();
    gameRef.current = loaded;
    tilesRef.current = generateWorldMap(loaded.settlements);
    const cap = loaded.settlements.find(
      (s) => s.id === loaded.factions[loaded.playerFactionId].capitalId
    );
    if (cap) centerOnGrid(cap.x, cap.y, window.innerWidth < 768 ? 0.46 : 0.62);
    setSelectedSettlementId(null);
    setSelectedArmyId(null);
    setDiplomacyOpen(false);
    setRealmOpen(false);
    setChronicleOpen(false);
    setSavesOpen(false);
    setMenuOpen(false);
    setTurnSummary(null);
    setInTitle(false);
    setUiTick((t) => t + 1);
  };

  const continueCampaign = () => {
    const latestId = getLatestSaveId();
    if (!latestId) return;
    loadSlot(latestId);
  };

  const autosaveGame = () => {
    const res = saveCampaignToSlot(gameRef.current, AUTOSAVE_SLOT_ID, 'Autosave');
    if (res.ok) setHasSave(true);
  };

  const handleEndTurn = () => {
    const state = gameRef.current;
    if (state.phase !== 'playing' || state.activeBattle) return;
    const res = endPlayerTurn(state);
    autosaveGame();
    if (res.triggerBattle) {
      sound.playWarHorn();
      setSelectedSettlementId(null);
      setSelectedArmyId(null);
      setDiplomacyOpen(false);
      setRealmOpen(false);
      setChronicleOpen(false);
      setTurnSummary(null);
    } else {
      sound.playSeal();
      if (res.summary.length > 0) setTurnSummary(res.summary);
    }
    setUiTick((t) => t + 1);
  };

  // Animation loop (mobile battery-friendly: sleeps when hidden/modal/battle, adaptive FPS when idle, cached canvas size!)
  useEffect(() => {
    if (inTitle) return;
    const isMobile =
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        Math.min(window.innerWidth, window.innerHeight) < 820);
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.2 : 2);
    const modalCoveringMap =
      diplomacyOpen || realmOpen || chronicleOpen || savesOpen || cheatsOpen;

    let cachedW = Math.max(1, window.innerWidth);
    let cachedH = Math.max(1, window.innerHeight);
    const canvasEl = canvasRef.current;
    const updateSize = () => {
      if (!canvasEl) return;
      const rect = canvasEl.getBoundingClientRect();
      cachedW = Math.max(1, rect.width);
      cachedH = Math.max(1, rect.height);
      const tw = Math.floor(cachedW * dpr);
      const th = Math.floor(cachedH * dpr);
      if (canvasEl.width !== tw || canvasEl.height !== th) {
        canvasEl.width = tw;
        canvasEl.height = th;
      }
    };
    updateSize();
    const ro = typeof ResizeObserver !== 'undefined' && canvasEl ? new ResizeObserver(updateSize) : null;
    if (ro && canvasEl) ro.observe(canvasEl);

    if (modalCoveringMap) {
      return () => {
        ro?.disconnect();
      };
    }

    let raf = 0;
    let disposed = false;
    let last = performance.now();
    let lastDraw = 0;
    let lastMiniDraw = 0;
    let prevCamX = camRef.current.x;
    let prevCamY = camRef.current.y;
    let prevCamZ = camRef.current.zoom;
    let prevMarching = false;

    const frame = (now: number) => {
      raf = 0;
      if (disposed || document.hidden) {
        last = now;
        return;
      }

      const state = gameRef.current;
      if (state.activeBattle) {
        last = now;
        raf = requestAnimationFrame(frame);
        return;
      }

      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      let stateChanged = false;
      if (state.phase === 'playing') {
        const res = stepCampaign(state, dt);
        if (res.triggerBattle) {
          sound.playWarHorn();
          setSelectedSettlementId(null);
          setSelectedArmyId(null);
          setDiplomacyOpen(false);
          stateChanged = true;
        } else if (res.siegedSettlementId) {
          const s = state.settlements.find((st) => st.id === res.siegedSettlementId);
          setSelectedSettlementId(res.siegedSettlementId);
          stateChanged = true;
          if (s) showToast(`Siege Camp established outside ${s.name}`);
        }
      }

      const anyMarching =
        state.armies.some((a) => a.isMarching) ||
        Boolean(state.fleets?.some((f) => f.isSailing)) ||
        state.callouts.length > 0;
      const camMoved =
        Math.abs(camRef.current.x - prevCamX) > 0.01 ||
        Math.abs(camRef.current.y - prevCamY) > 0.01 ||
        Math.abs(camRef.current.zoom - prevCamZ) > 0.0005;
      const isActive = anyMarching || camMoved || dragRef.current.active || stateChanged;

      // Only trigger React re-render when marching starts/stops or battle/siege occurs (not 3x/sec forever!)
      if (stateChanged || (prevMarching && !anyMarching)) {
        setUiTick((t) => t + 1);
      }
      prevMarching = anyMarching;

      const minDrawInterval = isActive ? (isMobile ? 33 : 16) : (isMobile ? 450 : 220);
      if (now - lastDraw >= minDrawInterval) {
        lastDraw = now;
        prevCamX = camRef.current.x;
        prevCamY = camRef.current.y;
        prevCamZ = camRef.current.zoom;

        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            renderWorldMap(
              ctx,
              cachedW,
              cachedH,
              state,
              tilesRef.current,
              camRef.current,
              now / 1000,
              overlayMode,
              selectedSettlementId,
              selectedArmyId,
              hoveredSettlementId,
              armyPosRef.current,
              settlePosRef.current,
              fleetPosRef.current,
              selectedFleetId
            );

            // Throttle minimap redraws (~5 Hz instead of 60 Hz)
            if (now - lastMiniDraw >= 200 || camMoved || stateChanged) {
              lastMiniDraw = now;
              const mini = minimapRef.current;
              if (mini) {
                const mctx = mini.getContext('2d');
                if (mctx) {
                  renderMinimap(
                    mctx,
                    mini.width,
                    mini.height,
                    state,
                    tilesRef.current,
                    camRef.current,
                    cachedW,
                    cachedH,
                    overlayMode
                  );
                }
              }
            }
          }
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
      ro?.disconnect();
    };
  }, [
    inTitle,
    overlayMode,
    selectedSettlementId,
    selectedArmyId,
    selectedFleetId,
    hoveredSettlementId,
    diplomacyOpen,
    realmOpen,
    chronicleOpen,
    savesOpen,
    cheatsOpen,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist0 = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchRef.current = { dist0, zoom0: camRef.current.zoom };
      dragRef.current.active = false;
      dragRef.current.moved = true;
      return;
    }

    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      camX: camRef.current.x,
      camY: camRef.current.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const nextZoom = pinchRef.current.zoom0 * (dist / pinchRef.current.dist0);
      camRef.current.zoom = Math.max(0.22, Math.min(1.65, nextZoom));
      dragRef.current.moved = true;
      return;
    }

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 6) dragRef.current.moved = true;
      camRef.current.x = dragRef.current.camX - dx / camRef.current.zoom;
      camRef.current.y = dragRef.current.camY - dy / camRef.current.zoom;
      // Soft camera bounds keeping full Medieval II world map framed
      const b = getMapWorldBounds();
      camRef.current.x = Math.max(b.minX + 120, Math.min(b.maxX - 120, camRef.current.x));
      camRef.current.y = Math.max(b.minY + 80, Math.min(b.maxY - 80, camRef.current.y));
      return;
    }

    // Hover highlight for desktop pointer
    const { wx, wy } = screenToWorld(
      e.clientX - rect.left,
      e.clientY - rect.top,
      rect.width,
      rect.height,
      camRef.current
    );
    let found: string | null = null;
    for (const [id, pos] of settlePosRef.current.entries()) {
      if (Math.hypot(pos.x - wx, pos.y - wy) < 42) {
        found = id;
        break;
      }
    }
    if (found !== hoveredSettlementId) setHoveredSettlementId(found);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasPinching = pinchRef.current !== null || activePointersRef.current.size >= 2;
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) pinchRef.current = null;
    if (wasPinching) {
      dragRef.current.active = false;
      return;
    }

    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { wx, wy } = screenToWorld(
      e.clientX - rect.left,
      e.clientY - rect.top,
      rect.width,
      rect.height,
      camRef.current
    );

    const state = gameRef.current;

    // 1. Tap Naval Fleet?
    for (const [fid, pos] of fleetPosRef.current.entries()) {
      if (Math.hypot(pos.x - wx, pos.y - 12 - wy) < 34) {
        sound.playClick();
        setSelectedFleetId(fid);
        setSelectedArmyId(null);
        setSelectedSettlementId(null);
        return;
      }
    }

    // 2. Tap Army?
    for (const [aid, pos] of armyPosRef.current.entries()) {
      if (Math.hypot(pos.x - wx, pos.y - 10 - wy) < 32) {
        sound.playClick();
        setSelectedArmyId(aid);
        setSelectedFleetId(null);
        setSelectedSettlementId(null);
        return;
      }
    }

    // 3. Tap Settlement?
    for (const [sid, pos] of settlePosRef.current.entries()) {
      if (Math.hypot(pos.x - wx, pos.y - wy) < 48) {
        sound.playClick();
        // If a player army is already selected and taps a hostile neighbor, show settlement sheet with quick march/attack
        setSelectedSettlementId(sid);
        setSelectedFleetId(null);
        if (selectedArmyId) {
          const army = state.armies.find((a) => a.id === selectedArmyId);
          if (!army || army.ownerId !== state.playerFactionId) {
            setSelectedArmyId(null);
          }
        }
        return;
      }
    }

    // 4. Tapped open terrain -> clear selection
    setSelectedSettlementId(null);
    setSelectedArmyId(null);
    setSelectedFleetId(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    camRef.current.zoom = Math.max(0.16, Math.min(1.85, camRef.current.zoom * factor));
  };

  const handleMinimapPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mini = minimapRef.current;
    if (!mini) return;
    const rect = mini.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    camRef.current.x = (u * MAP_COLS - MAP_COLS * 0.5) * TILE_W;
    camRef.current.y = v * MAP_ROWS * TILE_H;
  };

  const fitWholeWorld = () => {
    sound.playClick();
    const w = window.innerWidth;
    const h = window.innerHeight - 110;
    const zx = w / (MAP_COLS * TILE_W);
    const zy = h / (MAP_ROWS * TILE_H);
    camRef.current.x = 0;
    camRef.current.y = MAP_ROWS * TILE_H * 0.5;
    camRef.current.zoom = Math.max(0.16, Math.min(0.6, Math.min(zx, zy) * 0.98));
  };

  if (inTitle) {
    return (
      <>
        <TitleScreen
          hasSavedGame={hasSave}
          onStartNew={startNewCampaign}
          onContinue={continueCampaign}
          onOpenSaves={() => {
            sound.playClick();
            setSavesOpen(true);
          }}
        />
        {savesOpen && (
          <SaveSlotsModal
            mode="load"
            onClose={() => setSavesOpen(false)}
            onLoad={loadSlot}
          />
        )}
      </>
    );
  }

  const state = gameRef.current;
  const player = state.factions[state.playerFactionId];
  const rates = getFactionEconomyRates(state, player.id);
  const holdings = getControlledWithVassalsCount(state, player.id);
  const vp = getVictoryProgress(state, player.id);
  const selectedSettlement = selectedSettlementId
    ? state.settlements.find((s) => s.id === selectedSettlementId) ?? null
    : null;
  const selectedArmy = selectedArmyId
    ? state.armies.find((a) => a.id === selectedArmyId) ?? null
    : null;
  const selectedFleet = selectedFleetId
    ? (state.fleets ?? []).find((f) => f.id === selectedFleetId) ?? null
    : null;

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-[#162834]">
      {/* Full-Bleed High-DPI 2D Isometric Realm Canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className="w-full h-full block touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Compact Mobile-First Top Resource & Time Bar */}
      <header className="fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-2 px-2.5 sm:px-4 h-12 sm:h-13 bg-[#15110d]/90 border-b border-[#c49e5c]/35 backdrop-blur-md">
        {/* Left: Resources */}
        <div className="flex items-center gap-2.5 sm:gap-4 text-[11px] sm:text-xs font-semibold tabular-nums min-w-0 overflow-x-auto">
          <div className="flex items-center gap-1 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-full bg-[#e0b85c]" />
            <span className="text-[#f5ecd9]">{Math.round(player.gold)}</span>
            <span className="hidden sm:inline text-[#89cfa2]">
              {rates.gold >= 0 ? `+${rates.gold}` : rates.gold}
            </span>
          </div>
          <button
            onClick={() => {
              sound.playClick();
              setRealmOpen(true);
            }}
            title={`Food Balance: ${rates.food >= 0 ? `+${rates.food}` : rates.food}/turn (Farms +${rates.foodIncome}, Cities/Armies -${rates.foodUpkeep}${rates.foodTribute !== 0 ? `, Trade ${rates.foodTribute >= 0 ? '+' : ''}${rates.foodTribute}` : ''}) · Granary Reserve: ${Math.round(player.food)}`}
            className={`flex items-center gap-1 whitespace-nowrap px-1.5 py-0.5 rounded hover:bg-[#2a2117] transition-colors ${
              rates.foodStatus === 'famine' ? 'bg-[#4f1d1d]/80 border border-[#f08080]/50' : ''
            }`}
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{
                backgroundColor:
                  rates.foodStatus === 'famine'
                    ? '#f08080'
                    : rates.foodStatus === 'deficit'
                    ? '#f0b95a'
                    : rates.foodStatus === 'abundant'
                    ? '#6ee7b7'
                    : '#92b358',
              }}
            />
            <span
              className="font-bold"
              style={{
                color:
                  rates.foodStatus === 'famine'
                    ? '#fca5a5'
                    : rates.food < 0
                    ? '#f0b95a'
                    : rates.foodStatus === 'abundant'
                    ? '#6ee7b7'
                    : '#f5ecd9',
              }}
            >
              {rates.food >= 0 ? `+${rates.food}` : rates.food}
            </span>
            <span className="hidden sm:inline text-[#a89a82] text-[10.5px]">Food</span>
          </button>
          <div className="hidden md:flex items-center gap-1 whitespace-nowrap">
            <span className="text-[#b9ab92]">Cred</span>
            <span className="text-[#f5d78c]">{player.trustworthiness}</span>
          </div>
          {state.crusadeTargetId && (
            <button
              onClick={() => {
                const target = state.settlements.find((s) => s.id === state.crusadeTargetId);
                if (target) centerOnGrid(target.x, target.y);
              }}
              className="hidden lg:flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#4f2121]/85 border border-[#e5c26b]/50 text-[#fde68a] text-[10px] font-bold whitespace-nowrap"
            >
              Crusade: {state.settlements.find((s) => s.id === state.crusadeTargetId)?.name ?? 'Target'}
            </button>
          )}
          <button
            onClick={() => {
              sound.playClick();
              setRealmOpen(true);
            }}
            title={vp.summaryText}
            className="flex items-center gap-1 whitespace-nowrap px-1.5 py-0.5 rounded hover:bg-[#2a2117] transition-colors"
          >
            <Crown className="w-3.5 h-3.5 text-[#dfb85d]" />
            <span className="text-[#f5ecd9]">
              {holdings}/{vp.targetRegions}
            </span>
          </button>
        </div>

        {/* Right: Turn Counter & End Turn Button */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              sound.playClick();
              setRealmOpen(true);
            }}
            className="hidden sm:flex flex-col items-end leading-tight mr-1 tabular-nums hover:opacity-85 transition-opacity"
          >
            <span
              className={`text-[11px] font-display font-bold ${
                vp.turnsRemaining <= 20 && !state.campaignWonContinued ? 'text-[#f87171]' : 'text-[#f5d78c]'
              }`}
            >
              {state.season} {state.year} AD
            </span>
            <span className="text-[10px] text-[#cbbda2]">
              Turn {vp.turnNumber}/{vp.turnLimit} · {vp.deadlineYear} AD
            </span>
          </button>
          <button
            onClick={handleEndTurn}
            className="flex items-center justify-center gap-1.5 px-3 sm:px-3.5 h-8 sm:h-9 rounded-md bg-[#b88934] hover:bg-[#cfa046] text-[#140f08] text-[11px] sm:text-xs font-bold whitespace-nowrap shadow-lg"
          >
            <Hourglass className="w-3.5 h-3.5" />
            <span>End Turn</span>
          </button>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Open menu"
            className="flex items-center justify-center w-8 h-8 sm:h-9 rounded bg-[#251e18] text-[#e6d8be]"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Dropdown Campaign Menu */}
      {menuOpen && (
        <div className="fixed top-14 right-3 z-40 w-52 rounded-xl bg-[#1c1712]/96 border border-[#c49e5c]/45 shadow-2xl p-1.5 space-y-1">
          <button
            onClick={() => {
              sound.playClick();
              setSavesOpen(true);
              setMenuOpen(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold text-[#f5ecd9] hover:bg-[#2c241b]"
          >
            <Save className="w-4 h-4 text-[#dfb85d]" /> Save / Load Slots
          </button>
          <button
            onClick={() => {
              sound.playClick();
              setCheatsOpen(true);
              setMenuOpen(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold text-[#fde68a] hover:bg-[#2c241b]"
          >
            <Terminal className="w-4 h-4 text-[#f59e0b]" /> Cheat Console
          </button>
          <button
            onClick={() => setMuted(sound.toggleMute())}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold text-[#f5ecd9] hover:bg-[#2c241b]"
          >
            {muted ? <VolumeX className="w-4 h-4 text-[#d97775]" /> : <Volume2 className="w-4 h-4 text-[#89cfa2]" />}
            {muted ? 'Unmute Sound' : 'Mute Sound'}
          </button>
          <button
            onClick={() => {
              setInTitle(true);
              setMenuOpen(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold text-[#f5ecd9] hover:bg-[#2c241b]"
          >
            <RotateCcw className="w-4 h-4 text-[#cbbda2]" /> Main Menu
          </button>
        </div>
      )}

      {/* Compact Toast Feedback */}
      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg bg-[#1a1510]/94 border border-[#dfb85d]/60 text-xs font-semibold text-[#f5d78c] shadow-xl whitespace-nowrap max-w-[92vw] truncate">
          {toast}
        </div>
      )}

      {/* Dismissible Turn Summary Card */}
      {turnSummary && !state.activeBattle && (
        <div className="fixed top-14 right-2.5 sm:right-4 z-30 w-[290px] sm:w-[320px] rounded-xl bg-[#19140f]/96 border border-[#c49e5c]/55 shadow-2xl overflow-hidden backdrop-blur-md">
          <div className="flex items-center justify-between px-3 py-2 bg-[#120e0a] border-b border-[#c49e5c]/25">
            <span className="font-display text-xs font-bold text-[#f5d78c]">
              Turn {state.turnNumber ?? 1} · {state.season} {state.year}
            </span>
            <button
              onClick={() => setTurnSummary(null)}
              aria-label="Dismiss turn report"
              className="w-6 h-6 flex items-center justify-center rounded text-[#cbbda2] hover:bg-[#2a2219]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <ul className="px-3 py-2 space-y-1 max-h-40 overflow-y-auto scroll-medieval text-[11px] text-[#e6d8be]">
            {turnSummary.map((line, i) => (
              <li key={i} className="leading-snug">{line}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Compact Faction Color Legend when Faction Map Overlay is active */}
      {overlayMode === 'faction' && !state.activeBattle && !selectedSettlement && !selectedArmy && !selectedFleet && !diplomacyOpen && !realmOpen && !chronicleOpen && (
        <div className="fixed top-14 left-2.5 sm:left-4 z-20 max-w-[190px] sm:max-w-[220px] rounded-lg bg-[#15110d]/92 border border-[#c49e5c]/50 shadow-xl overflow-hidden">
          <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#120e0a] border-b border-[#c49e5c]/25">
            <span className="font-display text-[10px] font-bold text-[#f5d78c] tracking-wide">Faction Realms</span>
            <button
              onClick={() => {
                sound.playClick();
                setOverlayMode('political');
              }}
              aria-label="Close faction overlay"
              className="w-5 h-5 flex items-center justify-center rounded text-[#cbbda2] hover:bg-[#2a2219]"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          <div className="p-1.5 max-h-52 overflow-y-auto scroll-medieval space-y-0.5">
            {(() => {
              const counts = new Map<FactionId, number>();
              for (const s of state.settlements) {
                counts.set(s.ownerId, (counts.get(s.ownerId) ?? 0) + 1);
              }
              return Array.from(counts.entries())
                .sort((a, b) => (a[0] === state.playerFactionId ? -1 : b[0] === state.playerFactionId ? 1 : b[1] - a[1]))
                .map(([fid, cnt]) => {
                  const fac = state.factions[fid];
                  if (!fac) return null;
                  const isYou = fid === state.playerFactionId;
                  return (
                    <button
                      key={fid}
                      onClick={() => {
                        const cap = state.settlements.find((s) => s.ownerId === fid && s.isCapital) ?? state.settlements.find((s) => s.ownerId === fid);
                        if (cap) {
                          sound.playClick();
                          centerOnGrid(cap.x, cap.y, 0.56);
                        }
                      }}
                      className={`w-full flex items-center gap-2 px-1.5 py-1 rounded text-left text-[10px] transition-colors ${isYou ? 'bg-[#2a2216] text-[#f5d78c] font-bold' : 'text-[#e5d8bf] hover:bg-[#241d15]'}`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-sm border border-black/50 shrink-0"
                        style={{ backgroundColor: fac.color }}
                      />
                      <span className="truncate flex-1">{fac.shortName ?? fac.name}{isYou ? ' (You)' : ''}</span>
                      <span className="text-[9.5px] text-[#bfae8e] tabular-nums shrink-0">{cnt}</span>
                    </button>
                  );
                });
            })()}
          </div>
        </div>
      )}

      {/* Interactive Strategic World Minimap (112-Province Overview) */}
      {showMinimap && !selectedSettlement && !selectedArmy && !selectedFleet && !diplomacyOpen && !realmOpen && !chronicleOpen && (
        <div className="fixed left-2.5 sm:left-4 bottom-20 z-20 rounded-md overflow-hidden border border-[#c49e5c]/60 bg-[#121619]/92 shadow-2xl">
          <canvas
            ref={minimapRef}
            width={224}
            height={140}
            onPointerDown={handleMinimapPointer}
            onPointerMove={(e) => {
              if (e.buttons === 1) handleMinimapPointer(e);
            }}
            className="block w-[168px] h-[105px] sm:w-[224px] sm:h-[140px] cursor-pointer touch-none"
          />
          <div className="flex items-center justify-between px-2 py-0.5 bg-[#15110d]/95 border-t border-[#c49e5c]/25 text-[9.5px] text-[#d9ccb2]">
            <span>112 Provinces</span>
            <button onClick={() => setShowMinimap(false)} className="text-[#c9b382] hover:text-[#f5d78c]">Hide</button>
          </div>
        </div>
      )}

      {/* Floating Right-Side Zoom, Full World & Center Controls */}
      <div className="fixed right-2.5 sm:right-4 bottom-20 z-20 flex flex-col gap-1.5">
        {!showMinimap && (
          <button
            onClick={() => setShowMinimap(true)}
            aria-label="Show world minimap"
            className="w-10 h-10 rounded-lg bg-[#1b1612]/88 border border-[#c49e5c]/35 flex items-center justify-center text-[#dfb85d] hover:bg-[#2b231b]"
          >
            <MapIcon className="w-4 h-4" />
          </button>
        )}
        <button
          onClick={() => {
            camRef.current.zoom = Math.min(1.65, camRef.current.zoom * 1.2);
          }}
          aria-label="Zoom in"
          className="w-10 h-10 rounded-lg bg-[#1b1612]/88 border border-[#c49e5c]/35 flex items-center justify-center text-[#f3e6cc] hover:bg-[#2b231b]"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            camRef.current.zoom = Math.max(0.22, camRef.current.zoom * 0.83);
          }}
          aria-label="Zoom out"
          className="w-10 h-10 rounded-lg bg-[#1b1612]/88 border border-[#c49e5c]/35 flex items-center justify-center text-[#f3e6cc] hover:bg-[#2b231b]"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          onClick={fitWholeWorld}
          aria-label="View entire world map"
          title="View entire world map"
          className="w-10 h-10 rounded-lg bg-[#1b1612]/88 border border-[#c49e5c]/35 flex items-center justify-center text-[#f3e6cc] hover:bg-[#2b231b] text-[10px] font-bold"
        >
          ALL
        </button>
        <button
          onClick={() => {
            const cap = state.settlements.find((s) => s.ownerId === player.id) ?? state.settlements[0];
            if (cap) centerOnGrid(cap.x, cap.y, window.innerWidth < 768 ? 0.46 : 0.62);
          }}
          aria-label="Center on capital"
          className="w-10 h-10 rounded-lg bg-[#1b1612]/88 border border-[#c49e5c]/35 flex items-center justify-center text-[#dfb85d] hover:bg-[#2b231b]"
        >
          <Compass className="w-4 h-4" />
        </button>
      </div>

      {/* Contextual Bottom Sheets (Settlement or Army) */}
      {selectedSettlement && !diplomacyOpen && !realmOpen && !chronicleOpen && (
        <SettlementSheet
          state={state}
          settlement={selectedSettlement}
          selectedArmyId={selectedArmyId}
          onClose={() => setSelectedSettlementId(null)}
          onOpenDiplomacy={(fid) => {
            setDiplomacyTarget(fid);
            setDiplomacyOpen(true);
          }}
          onMarchHere={() => {
            if (selectedArmyId) {
              const ok = commandArmyToSettlement(state, selectedArmyId, selectedSettlement.id);
              if (ok) {
                sound.playMarch();
                showToast(`Army marching to ${selectedSettlement.name}`);
                setSelectedSettlementId(null);
              } else {
                sound.playReject();
                showToast('No movement points left — End Turn to replenish.');
              }
            }
          }}
          onSelectArmy={(armyId, msg) => {
            setSelectedSettlementId(null);
            setSelectedArmyId(armyId);
            if (msg) showToast(msg);
            setUiTick((t) => t + 1);
          }}
          onMutate={bump}
        />
      )}

      {selectedArmy && !selectedSettlement && !diplomacyOpen && !realmOpen && !chronicleOpen && (
        <ArmySheet
          state={state}
          army={selectedArmy}
          onClose={() => setSelectedArmyId(null)}
          onSelectMarchTarget={(sid) => {
            const ok = commandArmyToSettlement(state, selectedArmy.id, sid);
            if (ok) {
              sound.playMarch();
              const target = state.settlements.find((s) => s.id === sid);
              showToast(`${selectedArmy.name} advancing on ${target?.name ?? 'target'}`);
              setUiTick((t) => t + 1);
            } else {
              sound.playReject();
              showToast('No movement points left — End Turn to replenish.');
            }
          }}
          onChangeStance={(st) => {
            selectedArmy.stance = st;
            sound.playClick();
            bump(`Stance set to ${st}`);
          }}
          onMutate={bump}
          onArmyDisbanded={() => setSelectedArmyId(null)}
        />
      )}

      {selectedFleet && !selectedSettlement && !selectedArmy && !diplomacyOpen && !realmOpen && !chronicleOpen && (
        <FleetSheet
          state={state}
          fleet={selectedFleet}
          onClose={() => setSelectedFleetId(null)}
          onMutate={bump}
        />
      )}

      {/* Mobile-Game Bottom Thumb Command Dock */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 h-16 bg-[#15110d]/95 border-t border-[#c49e5c]/35 backdrop-blur-md">
        <button
          onClick={() => {
            sound.playClick();
            setOverlayMode((m) =>
              m === 'political'
                ? 'faction'
                : m === 'faction'
                ? 'diplomacy'
                : m === 'diplomacy'
                ? 'religion'
                : m === 'religion'
                ? 'trade'
                : 'political'
            );
          }}
          className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] ${overlayMode === 'faction' ? 'text-[#f5d78c]' : 'text-[#ded2ba] hover:text-[#f5d78c]'}`}
        >
          <Compass className="w-5 h-5 text-[#dfb85d]" />
          <span className="text-[10px] font-semibold capitalize">{overlayMode}</span>
        </button>

        <button
          onClick={() => {
            sound.playClick();
            setDiplomacyTarget(null);
            setDiplomacyOpen(true);
            setRealmOpen(false);
            setChronicleOpen(false);
          }}
          className="relative flex flex-col items-center justify-center gap-0.5 text-[#f5ecd9] hover:text-[#f5d78c] min-h-[44px]"
        >
          <Handshake className="w-5 h-5 text-[#e5c26b]" />
          <span className="text-[10px] font-bold">Diplomacy</span>
          {state.envoys.length > 0 && (
            <span className="absolute top-1.5 right-[24%] min-w-[16px] h-4 px-1 rounded-full bg-[#b83232] text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
              {state.envoys.length}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            sound.playClick();
            const myArmy = state.armies.find((a) => a.ownerId === player.id);
            if (myArmy) {
              setSelectedArmyId(myArmy.id);
              setSelectedSettlementId(null);
              centerOnGrid(myArmy.x, myArmy.y);
            } else {
              const first = state.settlements.find((s) => s.ownerId === player.id);
              if (first) {
                setSelectedSettlementId(first.id);
                centerOnGrid(first.x, first.y);
              }
              showToast('Recruit a regiment to raise an army.');
            }
          }}
          className="flex flex-col items-center justify-center gap-0.5 text-[#ded2ba] hover:text-[#f5d78c] min-h-[44px]"
        >
          <Shield className="w-5 h-5 text-[#c89e4b]" />
          <span className="text-[10px] font-semibold">Army</span>
        </button>

        <button
          onClick={() => {
            sound.playClick();
            setRealmOpen(true);
            setDiplomacyOpen(false);
            setChronicleOpen(false);
          }}
          className="flex flex-col items-center justify-center gap-0.5 text-[#ded2ba] hover:text-[#f5d78c] min-h-[44px]"
        >
          <Castle className="w-5 h-5 text-[#c89e4b]" />
          <span className="text-[10px] font-semibold">Realm</span>
        </button>

        <button
          onClick={() => {
            sound.playClick();
            setChronicleOpen(true);
            setDiplomacyOpen(false);
            setRealmOpen(false);
          }}
          className="flex flex-col items-center justify-center gap-0.5 text-[#ded2ba] hover:text-[#f5d78c] min-h-[44px]"
        >
          <ScrollText className="w-5 h-5 text-[#c89e4b]" />
          <span className="text-[10px] font-semibold">Chronicle</span>
        </button>
      </nav>

      {/* Modals & Drawers */}
      {diplomacyOpen && (
        <DiplomacyModal
          state={state}
          initialPartnerId={diplomacyTarget}
          onClose={() => setDiplomacyOpen(false)}
          onMutate={bump}
        />
      )}

      {realmOpen && (
        <RealmDrawer
          state={state}
          onClose={() => setRealmOpen(false)}
          onFocusSettlement={(sid) => {
            const s = state.settlements.find((st) => st.id === sid);
            if (s) {
              centerOnGrid(s.x, s.y);
              setSelectedSettlementId(sid);
              setSelectedArmyId(null);
            }
            setRealmOpen(false);
          }}
          onFocusArmy={(aid) => {
            const a = state.armies.find((ar) => ar.id === aid);
            if (a) {
              centerOnGrid(a.x, a.y);
              setSelectedArmyId(aid);
              setSelectedSettlementId(null);
            }
            setRealmOpen(false);
          }}
          onMutate={bump}
        />
      )}

      {chronicleOpen && (
        <ChronicleDrawer
          state={state}
          onClose={() => setChronicleOpen(false)}
          onFocusSettlement={(sid) => {
            const s = state.settlements.find((st) => st.id === sid);
            if (s) {
              centerOnGrid(s.x, s.y);
              setSelectedSettlementId(sid);
            }
            setChronicleOpen(false);
          }}
        />
      )}

      {savesOpen && (
        <SaveSlotsModal
          mode="both"
          state={state}
          onClose={() => setSavesOpen(false)}
          onLoad={loadSlot}
          onSaved={() => {
            setHasSave(true);
            showToast('Campaign saved.');
          }}
        />
      )}

      {cheatsOpen && (
        <CheatModal
          state={state}
          selectedSettlementId={selectedSettlementId}
          activeBattle={state.activeBattle}
          onClose={() => setCheatsOpen(false)}
          onMutate={bump}
        />
      )}

      {state.pendingEvent && !state.activeBattle && (
        <EventModal
          state={state}
          event={state.pendingEvent}
          queuedCount={state.eventQueue?.length ?? 0}
          onVoteConclave={(cardinalId) => {
            const res = castPapalVote(state, cardinalId);
            if (res.ok) sound.playFanfare();
            else sound.playReject();
            showToast(res.message);
            setUiTick((t) => t + 1);
          }}
          onFocusSettlement={(sid) => {
            const target = state.settlements.find((s) => s.id === sid);
            if (target) centerOnGrid(target.x, target.y);
          }}
          onOpenPapacy={() => {
            setDiplomacyTarget('papal');
            setDiplomacyOpen(true);
          }}
          onClose={() => {
            sound.playClick();
            advanceEventQueue(state);
            setUiTick((t) => t + 1);
          }}
        />
      )}

      {/* Medieval II Siege Starvation / 0 Turns Left Decision Modal */}
      {state.pendingSiegeDecision && !state.activeBattle && (() => {
        const dec = state.pendingSiegeDecision!;
        const s = state.settlements.find((st) => st.id === dec.settlementId);
        const besieger = state.armies.find((a) => a.id === dec.besiegerArmyId);
        if (!s || !besieger) {
          state.pendingSiegeDecision = null;
          return null;
        }
        const enemyFac = state.factions[besieger.ownerId];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-md rounded-xl bg-[#18120e] border-2 border-[#c49e5c]/75 shadow-2xl p-4 space-y-3 text-[#f5ecd9]">
              <div className="flex items-center gap-2 border-b border-[#c49e5c]/25 pb-2">
                <Shield className="w-5 h-5 text-[#f87171]" />
                <div>
                  <h2 className="font-display text-base font-bold text-[#fca5a5]">
                    {s.name} — Out of Provisions!
                  </h2>
                  <p className="text-[11px] text-[#cbbda2]">
                    {dec.reason === 'no_food' ? 'Realm Granary Empty' : '0 Turns Remaining Until Surrender'}
                  </p>
                </div>
              </div>
              <p className="text-xs text-[#e6d8be] leading-relaxed">
                <strong>{enemyFac?.name ?? 'The besieger'}</strong> ({besieger.name}) has starved{' '}
                <strong>{s.name}</strong> dry. Your garrison can no longer hold the walls — choose to{' '}
                <strong>sally out and fight in the open field</strong>, or <strong>accept surrender</strong>.
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  onClick={() => {
                    const res = sallyOutFromSettlement(state, s.id);
                    if (res.ok) {
                      sound.playWarHorn();
                      showToast(res.message);
                    } else {
                      sound.playReject();
                      showToast(res.message);
                    }
                    setUiTick((t) => t + 1);
                  }}
                  className="px-3 py-2.5 rounded-lg bg-[#7c2d12] hover:bg-[#9a3412] border border-[#fb923c]/80 text-[#ffedd5] text-xs font-bold"
                >
                  Sally Out (Open Field)
                </button>
                <button
                  onClick={() => {
                    const res = acceptSiegeSurrender(state, s.id);
                    sound.playClick();
                    showToast(res.message);
                    setSelectedSettlementId(null);
                    setUiTick((t) => t + 1);
                  }}
                  className="px-3 py-2.5 rounded-lg bg-[#2a1f1c] hover:bg-[#3a2824] border border-[#b86a6a]/70 text-[#f3b8b5] text-xs font-bold"
                >
                  Accept Surrender
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Real-Time Isometric Tactical Battle View */}
      {state.activeBattle && (
        <BattleView
          state={state}
          battle={state.activeBattle}
          onOpenCheats={() => setCheatsOpen(true)}
          onFinishBattle={() => {
            if (state.activeBattle) {
              applyBattleOutcomeToCampaign(state, state.activeBattle);
            }
            state.activeBattle = null;
            autosaveGame();
            setUiTick((t) => t + 1);
          }}
        />
      )}

      {/* Campaign Victory / Defeat Screen */}
      {(state.phase === 'victory' || state.phase === 'defeat') && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md p-6 rounded-xl bg-[#1d1813] border border-[#dfb85d] text-center shadow-2xl">
            <Crown className="w-10 h-10 text-[#dfb85d] mx-auto mb-2" />
            <h2 className="font-display text-2xl font-bold text-[#f7efde]">
              {state.phase === 'victory' ? 'Imperial Hegemony' : 'House Fallen'}
            </h2>
            <p className="mt-2 text-sm text-[#ddd0b6] font-serif-body leading-relaxed">
              {state.victoryReason}
            </p>
            <div className="mt-4 grid grid-cols-4 gap-2 py-3 border-y border-[#c49e5c]/25 text-xs tabular-nums">
              <div>
                <div className="text-[#a89a82]">Treaties</div>
                <div className="font-bold text-[#89cfa2]">{state.totalTreatiesSigned}</div>
              </div>
              <div>
                <div className="text-[#a89a82]">Vassals</div>
                <div className="font-bold text-[#f0cb72]">{state.totalVassalsGained}</div>
              </div>
              <div>
                <div className="text-[#a89a82]">Bribes</div>
                <div className="font-bold text-[#c084fc]">{state.totalBribes}</div>
              </div>
              <div>
                <div className="text-[#a89a82]">Battles Won</div>
                <div className="font-bold text-[#f5ecd9]">{state.totalBattlesWon}</div>
              </div>
            </div>
            <div className="mt-5 flex flex-col gap-2">
              {(state.phase === 'victory' || !state.factions[state.playerFactionId].isEliminated) && (
                <button
                  onClick={() => {
                    sound.playClick();
                    state.campaignWonContinued = true;
                    state.phase = 'playing';
                    autosaveGame();
                    setUiTick((t) => t + 1);
                  }}
                  className="w-full py-3 min-h-[46px] rounded-lg bg-[#2b231b] hover:bg-[#3a2f24] border border-[#c49e5c]/55 text-[#f5d78c] text-sm font-bold"
                >
                  Continue Campaign
                </button>
              )}
              <button
                onClick={() => startNewCampaign(state.playerFactionId, state.campaignMode ?? 'long')}
                className="w-full py-3 min-h-[46px] rounded-lg bg-[#b88934] hover:bg-[#cfa046] text-[#17120a] text-sm font-bold"
              >
                Play New Campaign
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

void MAP_COLS;
