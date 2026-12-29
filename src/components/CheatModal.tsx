import { useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Crown,
  Flame,
  Footprints,
  Handshake,
  HeartHandshake,
  ShieldPlus,
  Skull,
  Sparkles,
  Swords,
  Terminal,
  Wheat,
  X,
} from 'lucide-react';
import { ActiveBattle, GameState } from '../game/types';
import { createRegiment, UNIT_STATS } from '../game/worldData';
import { getRelation } from '../game/diplomacyEngine';
import { finalizeBuildingUpgrade, GRANARY_CAP, spawnTrainedUnit } from '../game/simulation';
import { getFactionFoodBalance } from '../game/foodEconomy';
import { sound } from '../game/audioEngine';

interface CheatModalProps {
  state: GameState;
  selectedSettlementId: string | null;
  activeBattle?: ActiveBattle | null;
  onClose: () => void;
  onMutate: (message: string) => void;
}

export function CheatModal({
  state,
  selectedSettlementId,
  activeBattle,
  onClose,
  onMutate,
}: CheatModalProps) {
  const player = state.factions[state.playerFactionId];
  const foreignSettlements = state.settlements
    .filter((s) => s.ownerId !== player.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  const [cmd, setCmd] = useState('');
  const [targetSettlementId, setTargetSettlementId] = useState<string>(
    selectedSettlementId && state.settlements.some((s) => s.id === selectedSettlementId && s.ownerId !== player.id)
      ? selectedSettlementId
      : foreignSettlements[0]?.id ?? ''
  );
  const [log, setLog] = useState<string[]>([
    activeBattle
      ? 'Royal Console ready (Battle Mode). Use Battle Cheats below or type win_battle / break_enemy / breach_all.'
      : 'Royal Console ready. Commands: add_money 50000, unlock_gunpowder, process_cq, process_rq, fill_food, max_farms, annex, love_all.',
  ]);

  const pushLog = (msg: string) => {
    setLog((prev) => [msg, ...prev].slice(0, 10));
    sound.playSeal();
    onMutate(msg);
  };

  // --- Campaign Cheats ---
  const addMoney = (amount: number) => {
    player.gold += amount;
    pushLog(`+${amount.toLocaleString()} Florins added (Total: ${player.gold.toLocaleString()}g).`);
  };

  const fillFoodAndManpower = (amount?: number) => {
    if (typeof amount === 'number') {
      player.food = Math.max(0, Math.min(GRANARY_CAP, player.food + amount));
      const bal = getFactionFoodBalance(state, player.id);
      pushLog(`Granary adjusted to ${player.food}/${GRANARY_CAP} (Net ${bal.net >= 0 ? '+' : ''}${bal.net}/turn).`);
      return;
    }
    player.food = GRANARY_CAP;
    player.manpower += 3000;
    const bal = getFactionFoodBalance(state, player.id);
    pushLog(`Granary filled (${GRANARY_CAP}/${GRANARY_CAP}, Net ${bal.net >= 0 ? '+' : ''}${bal.net}/t) & +3,000 Manpower granted.`);
  };

  const maxAllFarms = () => {
    let upgraded = 0;
    let totalSettlements = 0;
    for (const s of state.settlements) {
      if (s.ownerId !== player.id) continue;
      totalSettlements++;
      if (s.buildings.farms < 3) {
        finalizeBuildingUpgrade(s, 'farms', 3);
        upgraded++;
      }
      // Also complete any queued farm upgrade so it doesn't linger
      if (s.constructionQueue) {
        s.constructionQueue = s.constructionQueue.filter((q) => q.key !== 'farms');
      }
    }
    const bal = getFactionFoodBalance(state, player.id);
    pushLog(
      upgraded > 0
        ? `Upgraded Granary & Fields to Lv.3 in ${upgraded}/${totalSettlements} holdings (Food ${bal.net >= 0 ? '+' : ''}${bal.net}/turn).`
        : `All ${totalSettlements} holdings already have Lv.3 Granary & Fields (Food ${bal.net >= 0 ? '+' : ''}${bal.net}/turn).`
    );
  };

  const triggerFoodShortage = () => {
    player.food = 0;
    const bal = getFactionFoodBalance(state, player.id);
    pushLog(`Granary emptied to 0/${GRANARY_CAP} (Status: ${bal.statusLabel}, Net ${bal.net >= 0 ? '+' : ''}${bal.net}/turn).`);
  };

  const refreshMovement = () => {
    let count = 0;
    for (const a of state.armies) {
      if (a.ownerId === player.id) {
        a.movePoints = a.maxMovePoints ?? 100;
        count++;
      }
    }
    pushLog(`Movement points restored to 100% for ${count} royal armies.`);
  };

  const healAndVeteranize = () => {
    let regs = 0;
    for (const a of state.armies) {
      if (a.ownerId !== player.id) continue;
      for (const r of a.regiments) {
        r.men = r.maxMen;
        r.morale = (UNIT_STATS[r.type] ?? UNIT_STATS.spear_militia).morale;
        r.experience = Math.min(9, r.experience + 2);
        regs++;
      }
      a.supply = 100;
    }
    for (const s of state.settlements) {
      if (s.ownerId !== player.id) continue;
      for (const g of s.garrison) {
        g.men = g.maxMen;
        g.experience = Math.min(9, g.experience + 1);
      }
    }
    pushLog(`Restored & veteranized ${regs} field regiments (+2 stars).`);
  };

  const processConstructionQueue = () => {
    let built = 0;
    let cities = 0;
    for (const s of state.settlements) {
      if (s.ownerId !== player.id) continue;
      if (s.constructionQueue && s.constructionQueue.length > 0) {
        cities++;
        for (const item of s.constructionQueue) {
          finalizeBuildingUpgrade(s, item.key, item.targetLevel);
          built++;
        }
        s.constructionQueue = [];
      }
    }
    pushLog(
      built > 0
        ? `process_cq: Finished ${built} building${built > 1 ? 's' : ''} across ${cities} holding${cities > 1 ? 's' : ''}!`
        : 'process_cq: No buildings currently in any construction queue.'
    );
  };

  const processRecruitmentQueue = () => {
    let trained = 0;
    let cities = 0;
    for (const s of state.settlements) {
      if (s.ownerId !== player.id) continue;
      if (s.recruitmentQueue && s.recruitmentQueue.length > 0) {
        cities++;
        for (const rq of s.recruitmentQueue) {
          spawnTrainedUnit(state, s, rq.unitType);
          trained++;
        }
        s.recruitmentQueue = [];
      }
    }
    pushLog(
      trained > 0
        ? `process_rq: Mustered ${trained} regiment${trained > 1 ? 's' : ''} across ${cities} holding${cities > 1 ? 's' : ''}!`
        : 'process_rq: No regiments currently in any recruitment queue.'
    );
  };

  const processAllQueues = () => {
    let built = 0;
    let trained = 0;
    for (const s of state.settlements) {
      if (s.ownerId !== player.id) continue;
      if (s.constructionQueue && s.constructionQueue.length > 0) {
        for (const item of s.constructionQueue) {
          finalizeBuildingUpgrade(s, item.key, item.targetLevel);
          built++;
        }
        s.constructionQueue = [];
      }
      if (s.recruitmentQueue && s.recruitmentQueue.length > 0) {
        for (const rq of s.recruitmentQueue) {
          spawnTrainedUnit(state, s, rq.unitType);
          trained++;
        }
        s.recruitmentQueue = [];
      }
    }
    pushLog(
      built + trained > 0
        ? `Completed ${built} building${built === 1 ? '' : 's'} & ${trained} regiment${trained === 1 ? '' : 's'} instantly!`
        : 'No buildings or regiments currently queued.'
    );
  };

  const maxPublicOrder = () => {
    let n = 0;
    for (const s of state.settlements) {
      if (s.ownerId === player.id) {
        s.publicOrder = 100;
        s.maxFortHp = Math.max(s.maxFortHp, 600 + s.buildings.walls * 350);
        s.fortHp = s.maxFortHp;
        n++;
      }
    }
    pushLog(`Public order & fortifications restored to 100% in ${n} provinces.`);
  };

  const maxPopeFavor = () => {
    player.popeFavor = 100;
    player.excommunicated = false;
    player.authority = Math.max(player.authority, 250);
    pushLog('Papal favor set to 100. Excommunication lifted.');
  };

  const forcePeaceAll = () => {
    let wars = 0;
    for (const f of Object.values(state.factions)) {
      if (f.id === player.id || f.id === 'rebels') continue;
      const rel = getRelation(state, player.id, f.id);
      if (rel && rel.status === 'war') {
        rel.status = 'neutral';
        rel.warStartYear = null;
        rel.attitude = Math.max(rel.attitude, 10);
        rel.lastActionNote = 'Royal edict sealed instant peace.';
        wars++;
      }
    }
    player.warExhaustion = 0;
    pushLog(wars > 0 ? `Instant peace sealed across ${wars} active wars.` : 'No active wars to end.');
  };

  const loveAllFactions = () => {
    let n = 0;
    for (const f of Object.values(state.factions)) {
      if (f.id === player.id || f.id === 'rebels' || f.isEliminated) continue;
      const rel = getRelation(state, player.id, f.id);
      if (rel) {
        rel.attitude = 100;
        rel.recentGrievance = 0;
        rel.trustMemory = 40;
        rel.lastActionNote = 'Court charmed by royal splendor.';
        n++;
      }
    }
    player.trustworthiness = 100;
    player.chivalry = 100;
    pushLog(`All ${n} realms now hold +100 devotion toward ${player.shortName}.`);
  };

  const annexTarget = (explicitId?: string) => {
    const id = explicitId || targetSettlementId || selectedSettlementId;
    const s = id ? state.settlements.find((st) => st.id === id) : null;
    if (!s) {
      pushLog('No foreign settlement available to annex.');
      return;
    }
    if (s.ownerId === player.id) {
      pushLog(`${s.name} already belongs to your realm.`);
      return;
    }
    const prevOwner = s.ownerId;
    s.ownerId = player.id;
    s.publicOrder = 95;
    s.siegedByArmyId = null;
    s.siegeProgress = 0;
    s.fortHp = s.maxFortHp;
    // Remove foreign armies stationed inside the annexed city
    state.armies = state.armies.filter((a) => !(a.settlementId === s.id && a.ownerId !== player.id));
    s.garrison = [
      createRegiment(player.roster[0] ?? 'spear_militia', player.id, 2),
      createRegiment(player.roster[1] ?? 'spear_militia', player.id, 2),
    ];
    // Pick next foreign settlement in dropdown automatically
    const next = state.settlements.find((st) => st.ownerId !== player.id);
    if (next) setTargetSettlementId(next.id);
    // Check if campaign victory reached
    const ownedCount = state.settlements.filter((st) => st.ownerId === player.id).length;
    if (ownedCount >= state.victoryTarget) {
      state.phase = 'victory';
      state.victoryReason = `Annexed ${ownedCount} provinces to fulfill Imperial Mastery.`;
    }
    pushLog(`Annexed ${s.name} from ${state.factions[prevOwner].shortName}!`);
  };

  const maxCredAndChivalry = () => {
    player.trustworthiness = 100;
    player.chivalry = 100;
    player.authority = 250;
    pushLog('Credibility (100), Chivalry (100), and Authority (250) maxed.');
  };

  const maxDread = () => {
    player.dread = 100;
    player.chivalry = 10;
    pushLog('Royal Dread set to 100 — enemies fear your standards.');
  };

  const unlockGunpowderEra = () => {
    state.year = Math.max(state.year, 1470);
    state.gunpowderUnlocked = true;
    state.artilleryEra = 3;
    state.plateEra = 3;
    let updated = 0;
    for (const s of state.settlements) {
      if (s.ownerId === player.id) {
        s.buildings.gunsmith = 3;
        s.buildings.armourer = 6;
        updated++;
      }
    }
    pushLog(`Renaissance unlocked (1470 AD): Royal Cannon Foundry Lv.3 & Armour Foundry Lv.6 in ${updated} holdings!`);
  };

  const spawnRoyalHost = () => {
    const cap =
      state.settlements.find((s) => s.id === player.capitalId && s.ownerId === player.id) ??
      state.settlements.find((s) => s.ownerId === player.id);
    if (!cap) {
      pushLog('No owned settlement available to muster reinforcements.');
      return;
    }
    const roster = player.roster.length > 0 ? player.roster : ['spear_militia'];
    const picks = [0, 1, 2, 3, 4, roster.length - 1].map((i) => roster[i % roster.length]);
    state.armies.push({
      id: `a_cheat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${player.shortName} Royal Guard`,
      ownerId: player.id,
      generalName: `${player.rulerName} (Guard)`,
      x: cap.x,
      y: cap.y,
      settlementId: cap.id,
      targetSettlementId: null,
      path: [],
      segmentProgress: 0,
      fromX: cap.x,
      fromY: cap.y,
      toX: cap.x,
      toY: cap.y,
      facing: 1,
      stance: 'balanced',
      regiments: picks.map((u) => createRegiment(u, player.id, 3)),
      inBattleId: null,
      isMarching: false,
      supply: 100,
      movePoints: 100,
      maxMovePoints: 100,
    });
    pushLog(`Mustered a veteran 6-regiment Royal Guard at ${cap.name}.`);
  };

  const triggerCampaignVictory = () => {
    state.phase = 'victory';
    state.victoryReason = 'Declared supreme dominion over Europe and the Holy Land by Royal Edict.';
    pushLog('Campaign Victory declared!');
    onClose();
  };

  // --- Battle Cheats (work directly on live activeBattle!) ---
  const healBattlePlayer = () => {
    if (!activeBattle) return;
    let n = 0;
    for (const u of activeBattle.units) {
      if (u.side === activeBattle.playerSide) {
        u.men = u.maxMen;
        u.morale = u.maxMorale;
        u.fatigue = 0;
        u.routing = false;
        u.rallyCooldown = 0;
        n++;
      }
    }
    pushLog(`Healed & rallied ${n} player regiments to full strength.`);
  };

  const breakEnemyMorale = () => {
    if (!activeBattle) return;
    let n = 0;
    for (const u of activeBattle.units) {
      if (u.side !== activeBattle.playerSide && u.men > 0) {
        u.morale = 0;
        u.routing = true;
        u.targetY = u.side === 'attacker' ? 1280 : -60;
        n++;
      }
    }
    sound.playWarHorn();
    pushLog(`Shattered morale across ${n} enemy regiments — mass rout!`);
  };

  const breachAllWalls = () => {
    if (!activeBattle || !activeBattle.wallSections) {
      pushLog('No siege fortifications on this battlefield.');
      return;
    }
    for (const ws of activeBattle.wallSections) ws.hp = 0;
    activeBattle.wallHp = 0;
    activeBattle.gateHp = 0;
    sound.playBreach();
    pushLog('Every wall curtain and gatehouse instantly breached!');
  };

  const winBattleNow = () => {
    if (!activeBattle) return;
    const pSide = activeBattle.playerSide ?? 'attacker';
    const attWon = pSide === 'attacker';
    for (const u of activeBattle.units) {
      if (u.side !== pSide) {
        u.men = 0;
        u.morale = 0;
        u.routing = true;
      }
    }
    activeBattle.outcome = {
      winnerSide: pSide,
      winnerFactionId: attWon ? activeBattle.attackerFactionId : activeBattle.defenderFactionId,
      attackerLosses: attWon ? 0 : 400,
      defenderLosses: attWon ? 400 : 0,
      lootGold: 1500,
      capturedSettlement: attWon && activeBattle.isSiege,
      summary: 'Decisive royal victory seized by overwhelming tactical fiat.',
    };
    sound.playFanfare();
    pushLog('Instant Decisive Victory triggered!');
    onClose();
  };

  const runConsoleCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = cmd.trim();
    if (!raw) return;
    const parts = raw.toLowerCase().split(/\s+/);
    const name = parts[0];
    const arg = parts[1];

    switch (name) {
      case 'add_money':
      case 'money':
      case 'gold':
        addMoney(Math.max(100, Math.min(999999, parseInt(arg ?? '50000', 10) || 50000)));
        break;
      case 'process_cq':
      case 'cq':
        processConstructionQueue();
        break;
      case 'process_rq':
      case 'rq':
        processRecruitmentQueue();
        break;
      case 'process_all':
      case 'queues':
        processAllQueues();
        break;
      case 'heal':
      case 'heal_all':
        if (activeBattle) healBattlePlayer();
        else healAndVeteranize();
        break;
      case 'max_mp':
      case 'mp':
      case 'move':
        refreshMovement();
        break;
      case 'max_order':
      case 'order':
        maxPublicOrder();
        break;
      case 'peace':
      case 'peace_all':
        forcePeaceAll();
        break;
      case 'love_all':
      case 'friendly':
        loveAllFactions();
        break;
      case 'max_pope':
      case 'pope':
        maxPopeFavor();
        break;
      case 'annex':
        annexTarget(arg);
        break;
      case 'spawn':
      case 'spawn_army':
        spawnRoyalHost();
        break;
      case 'resources':
      case 'food':
      case 'fill_food':
        fillFoodAndManpower();
        break;
      case 'add_food':
        fillFoodAndManpower(Math.max(-1200, Math.min(1200, parseInt(arg ?? '400', 10) || 400)));
        break;
      case 'max_farms':
      case 'farms':
        maxAllFarms();
        break;
      case 'empty_food':
      case 'starve':
        triggerFoodShortage();
        break;
      case 'chivalry':
      case 'cred':
        maxCredAndChivalry();
        break;
      case 'dread':
        maxDread();
        break;
      case 'win_battle':
        winBattleNow();
        break;
      case 'break_enemy':
        breakEnemyMorale();
        break;
      case 'breach_all':
        breachAllWalls();
        break;
      case 'win_campaign':
        triggerCampaignVictory();
        break;
      case 'unlock_gunpowder':
      case 'gunpowder':
      case 'plate':
        unlockGunpowderEra();
        break;
      default:
        setLog((prev) =>
          [`Unknown "${raw}". Try: add_money 50000, process_cq, process_rq, fill_food, max_farms, empty_food, heal_all, max_mp, peace_all, love_all, annex.`, ...prev].slice(0, 10)
        );
        sound.playReject();
        break;
    }
    setCmd('');
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-xl bg-[#19140f] border-2 border-[#c49e5c]/75 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#110d09] border-b border-[#c49e5c]/35">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-[#dfb85d]" />
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-[#f5d78c]">
                Royal Cheat Console {activeBattle ? '· Battle Mode' : ''}
              </h2>
              <p className="text-[11px] text-[#bba98a]">
                {player.name} · {player.gold.toLocaleString()}g · Turn {state.turnNumber ?? 1} · Press ~ to toggle
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close cheat console"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#d9ccb2] hover:bg-[#2a2219]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Classic M2TW Command Bar */}
        <form onSubmit={runConsoleCommand} className="flex items-center gap-2 px-4 py-2.5 bg-[#120e0a] border-b border-[#c49e5c]/20">
          <input
            type="text"
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            placeholder="Command: process_cq, process_rq, fill_food, max_farms, add_money 50000..."
            className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0d0a07] border border-[#c49e5c]/35 text-xs sm:text-sm text-[#f5ecd9] placeholder:text-[#7c705d] focus:outline-none focus:border-[#dfb85d]"
          />
          <button type="submit" className="px-4 py-2 rounded-lg bg-[#b88934] hover:bg-[#cfa046] text-[#140f08] text-xs font-bold shrink-0">
            Run
          </button>
        </form>

        {/* Scrollable Cheats */}
        <div className="p-4 overflow-y-auto scroll-medieval space-y-4">
          {/* Active Battle Cheats */}
          {activeBattle && (
            <div className="space-y-2 pb-3 border-b border-[#c49e5c]/25">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#fbbf24]">
                Active Battle Cheats
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button onClick={winBattleNow} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#42231c] hover:bg-[#572c22] border border-[#f59e0b]/50 text-left">
                  <Crown className="w-5 h-5 text-[#fde047] shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-[#fef3c7]">Instant Decisive Victory</div>
                    <div className="text-[10.5px] text-[#e0c7a4]">Annihilate enemy & claim spoils</div>
                  </div>
                </button>
                <button onClick={healBattlePlayer} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#1d3426] hover:bg-[#264532] border border-[#6ee7b7]/40 text-left">
                  <ShieldPlus className="w-5 h-5 text-[#86efac] shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-[#ecfdf5]">Heal & Rally My Army</div>
                    <div className="text-[10.5px] text-[#b4e0c8]">100% men, morale & stamina</div>
                  </div>
                </button>
                <button onClick={breakEnemyMorale} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#381d22] hover:bg-[#4c262d] border border-[#f87171]/40 text-left">
                  <Skull className="w-5 h-5 text-[#fca5a5] shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-[#fee2e2]">Mass Rout Enemy</div>
                    <div className="text-[10.5px] text-[#f2b8b8]">Break all hostile morale to zero</div>
                  </div>
                </button>
                {activeBattle.isSiege && (
                  <button onClick={breachAllWalls} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#33271a] hover:bg-[#463623] border border-[#f59e0b]/40 text-left">
                    <Flame className="w-5 h-5 text-[#fb923c] shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-[#ffedd5]">Breach All Walls & Gate</div>
                      <div className="text-[10.5px] text-[#e2c6a6]">Collapse enemy fortifications</div>
                    </div>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Annex Any Foreign Settlement (with inline dropdown!) */}
          <div className="p-3 rounded-lg bg-[#2a1a18] border border-[#e08b63]/45 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#fca5a5]">
              Instant Annexation
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={targetSettlementId}
                onChange={(e) => setTargetSettlementId(e.target.value)}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#140e0c] border border-[#c49e5c]/40 text-xs text-[#f5ecd9] focus:outline-none focus:border-[#dfb85d]"
              >
                {foreignSettlements.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({state.factions[s.ownerId].shortName})
                  </option>
                ))}
              </select>
              <button
                onClick={() => annexTarget()}
                disabled={!targetSettlementId}
                className="px-4 py-2 rounded-lg bg-[#b84a4b] hover:bg-[#d15c5d] disabled:opacity-45 text-white text-xs font-bold shrink-0"
              >
                Annex Now
              </button>
            </div>
          </div>

          {/* Campaign Cheats Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button onClick={() => addMoney(5000)} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Coins className="w-5 h-5 text-[#e5be63] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">+5,000 Florins</div>
                <div className="text-[10.5px] text-[#b4a489]">Quick treasury boost</div>
              </div>
            </button>
            <button onClick={() => addMoney(50000)} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Coins className="w-5 h-5 text-[#fbbf24] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">+50,000 Florins</div>
                <div className="text-[10.5px] text-[#b4a489]">Imperial gold reserve</div>
              </div>
            </button>
            <button onClick={() => fillFoodAndManpower()} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#89cfa2]/35 text-left">
              <Wheat className="w-5 h-5 text-[#98c15e] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Fill Granary &amp; +3,000 Manpower</div>
                <div className="text-[10.5px] text-[#b4a489]">fill_food · Set reserve {GRANARY_CAP}/{GRANARY_CAP}</div>
              </div>
            </button>
            <button onClick={maxAllFarms} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#1d2b1f] hover:bg-[#273a29] border border-[#89cfa2]/40 text-left">
              <Wheat className="w-5 h-5 text-[#86efac] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#ecfdf5]">Max All Farms (Lv.3)</div>
                <div className="text-[10.5px] text-[#b4d9bc]">max_farms · Boost Food/turn everywhere</div>
              </div>
            </button>
            <button onClick={unlockGunpowderEra} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#382315] hover:bg-[#4a2e1c] border border-[#f59e0b]/50 text-left">
              <Flame className="w-5 h-5 text-[#fbbf24] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#fef3c7]">Unlock Gunpowder &amp; Plate (1470 AD)</div>
                <div className="text-[10.5px] text-[#e5cfa0]">unlock_gunpowder · Foundry Lv.3 &amp; Armour Lv.6</div>
              </div>
            </button>
            <button onClick={triggerFoodShortage} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#2d2118] hover:bg-[#3d2d20] border border-[#f59e0b]/35 text-left">
              <Wheat className="w-5 h-5 text-[#f0b95a] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#fef3c7]">Empty Granary (Test Shortage)</div>
                <div className="text-[10.5px] text-[#d6be9c]">empty_food · Drop reserve to 0/{GRANARY_CAP}</div>
              </div>
            </button>
            <button onClick={processConstructionQueue} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#6ee7b7]/35 text-left">
              <CheckCircle2 className="w-5 h-5 text-[#6ee7b7] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Finish Construction (process_cq)</div>
                <div className="text-[10.5px] text-[#b4a489]">Complete all queued buildings now</div>
              </div>
            </button>
            <button onClick={processRecruitmentQueue} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#7dd3fc]/35 text-left">
              <ShieldPlus className="w-5 h-5 text-[#7dd3fc] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Finish Recruitment (process_rq)</div>
                <div className="text-[10.5px] text-[#b4a489]">Muster all queued regiments now</div>
              </div>
            </button>
            <button onClick={processAllQueues} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#1d2c28] hover:bg-[#263b36] border border-[#6ee7b7]/45 text-left">
              <Sparkles className="w-5 h-5 text-[#6ee7b7] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#ecfdf5]">Finish All Queues (process_all)</div>
                <div className="text-[10.5px] text-[#b4ded2]">Build &amp; recruit everything at once</div>
              </div>
            </button>
            <button onClick={refreshMovement} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Footprints className="w-5 h-5 text-[#7dd3fc] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Refresh Army Movement</div>
                <div className="text-[10.5px] text-[#b4a489]">Restore 100 MP to all hosts</div>
              </div>
            </button>
            <button onClick={healAndVeteranize} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <ShieldPlus className="w-5 h-5 text-[#86efac] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Heal & Veteranize Armies</div>
                <div className="text-[10.5px] text-[#b4a489]">Full men + 2 XP chevrons</div>
              </div>
            </button>
            <button onClick={spawnRoyalHost} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Swords className="w-5 h-5 text-[#f59e0b] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Spawn Royal Guard Host</div>
                <div className="text-[10.5px] text-[#b4a489]">Veteran {player.shortName} army at capital</div>
              </div>
            </button>
            <button onClick={maxPublicOrder} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Sparkles className="w-5 h-5 text-[#fde68a] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Max Order & Repair Walls</div>
                <div className="text-[10.5px] text-[#b4a489]">100% order & full fort HP</div>
              </div>
            </button>
            <button onClick={forcePeaceAll} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Handshake className="w-5 h-5 text-[#93c5fd] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Force Peace With All</div>
                <div className="text-[10.5px] text-[#b4a489]">End every active war immediately</div>
              </div>
            </button>
            <button onClick={loveAllFactions} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <HeartHandshake className="w-5 h-5 text-[#f9a8d4] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Make All Realms Friendly</div>
                <div className="text-[10.5px] text-[#b4a489]">+100 attitude with every faction</div>
              </div>
            </button>
            <button onClick={maxPopeFavor} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Crown className="w-5 h-5 text-[#f0cb72] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Max Papal Favor</div>
                <div className="text-[10.5px] text-[#b4a489]">100 favor & lift excommunication</div>
              </div>
            </button>
            <button onClick={maxCredAndChivalry} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Sparkles className="w-5 h-5 text-[#a7f3d0] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Max Cred & Chivalry</div>
                <div className="text-[10.5px] text-[#b4a489]">100 Cred · 100 Chivalry · 250 Auth</div>
              </div>
            </button>
            <button onClick={maxDread} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#241d16] hover:bg-[#31271e] border border-[#c49e5c]/30 text-left">
              <Flame className="w-5 h-5 text-[#f87171] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#f5ecd9]">Max Dread (100)</div>
                <div className="text-[10.5px] text-[#b4a489]">Terrify diplomatic & battle foes</div>
              </div>
            </button>
            <button onClick={triggerCampaignVictory} className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#382d16] hover:bg-[#4b3c1d] border border-[#e5c26b]/55 text-left">
              <Crown className="w-5 h-5 text-[#fde047] shrink-0" />
              <div>
                <div className="text-xs font-bold text-[#fef3c7]">Instant Campaign Victory</div>
                <div className="text-[10.5px] text-[#e5cfa0]">Complete the campaign now</div>
              </div>
            </button>
          </div>
        </div>

        {/* Console Output Feed */}
        <div className="px-4 py-2.5 bg-[#0f0c08] border-t border-[#c49e5c]/25 max-h-24 overflow-y-auto scroll-medieval space-y-0.5 text-[11px] font-mono">
          {log.map((entry, idx) => (
            <div key={idx} className={idx === 0 ? 'text-[#f5d78c]' : 'text-[#8e806b]'}>
              &gt; {entry}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
