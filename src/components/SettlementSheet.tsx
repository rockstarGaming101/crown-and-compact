import React, { useState } from 'react';
import { ArrowLeftRight, Coins, Crown, Flag, Hammer, Handshake, Shield, Ship, Swords, Wrench, X } from 'lucide-react';
import { BuildingKey, GameState, NavalShipType, Settlement, TaxLevel } from '../game/types';
import { BUILDING_INFO, UNIT_STATS, getArmyMen } from '../game/worldData';
import {
  SHIP_INFO,
  TAX_INFO,
  canLaunchSiegeAssault,
  cancelCampaignSiegeBuild,
  cancelConstructionItem,
  cancelRecruitmentItem,
  convertSettlementType,
  disembarkArmyFromFleet,
  embarkArmyOnFleet,
  getArmySiegeBuildPoints,
  getRegimentRetrainCost,
  getSettlementFreeUpkeepSlots,
  getSiegeBuildEtaTurns,
  hasSiegeArtillery,
  launchSiegeAssault,
  liftSiege,
  marchOutGarrison,
  queueCampaignSiegeBuild,
  recruitGeneral,
  recruitNavalFleet,
  recruitRegimentIntoArmy,
  repairSettlementWalls,
  retrainArmy,
  setSettlementTaxLevel,
  upgradeSettlementBuilding,
} from '../game/simulation';
import { isAtWar } from '../game/diplomacyEngine';
import { getSettlementFoodConsumption, getSettlementFoodOutput } from '../game/foodEconomy';
import { sound } from '../game/audioEngine';

interface SettlementSheetProps {
  state: GameState;
  settlement: Settlement;
  selectedArmyId: string | null;
  onClose: () => void;
  onOpenDiplomacy: (factionId: Settlement['ownerId']) => void;
  onMarchHere: () => void;
  onSelectArmy?: (armyId: string, msg?: string) => void;
  onMutate: (msg?: string) => void;
}

const TAX_LEVELS: TaxLevel[] = ['low', 'normal', 'high', 'very_high'];

export const SettlementSheet: React.FC<SettlementSheetProps> = ({
  state,
  settlement,
  selectedArmyId,
  onClose,
  onOpenDiplomacy,
  onMarchHere,
  onSelectArmy,
  onMutate,
}) => {
  const [subTab, setSubTab] = useState<'recruit' | 'build' | 'govern' | 'fleet'>('recruit');
  const owner = state.factions[settlement.ownerId];
  const isMine = settlement.ownerId === state.playerFactionId;
  const player = state.factions[state.playerFactionId];
  const selArmy = selectedArmyId ? state.armies.find((a) => a.id === selectedArmyId) : undefined;
  const canMarchHere =
    selArmy &&
    selArmy.ownerId === state.playerFactionId &&
    selArmy.settlementId !== settlement.id;
  const hostile = isAtWar(state, state.playerFactionId, settlement.ownerId);

  const taxLevel: TaxLevel = settlement.taxLevel ?? 'normal';
  const freeSlots = getSettlementFreeUpkeepSlots(settlement);
  const cQueue = settlement.constructionQueue ?? [];
  const rQueue = settlement.recruitmentQueue ?? [];
  const missingFort = Math.max(0, settlement.maxFortHp - settlement.fortHp);
  const repairCost = missingFort > 0 ? Math.max(40, Math.round(missingFort * 0.22)) : 0;
  const foodOut = getSettlementFoodOutput(settlement, state.season);
  const foodUse = getSettlementFoodConsumption(settlement);
  const foodNet = foodOut - foodUse;

  return (
    <div className="fixed bottom-16 left-0 right-0 sm:left-4 sm:bottom-20 sm:w-[440px] z-30 mx-2 sm:mx-0 rounded-xl bg-[#191511]/97 border border-[#c49e5c]/45 shadow-2xl backdrop-blur-md overflow-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 px-3.5 py-2.5 bg-[#120f0c] border-b border-[#c49e5c]/25">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-[1px] shrink-0" style={{ backgroundColor: owner.color }} />
            <h3 className="font-display text-sm font-bold text-[#f7efde] truncate">{settlement.name}</h3>
            <span className="text-[10.5px] font-semibold text-[#d8b054]">
              {settlement.isCastle ? 'Castle' : 'City'} T{settlement.tier}
            </span>
          </div>
          <div className="text-[10.5px] text-[#b9ab92] mt-0.5 tabular-nums">
            {owner.shortName} · Gar {getArmyMen(settlement.garrison)} · Order {Math.round(settlement.publicOrder)}% · Grain{' '}
            <span style={{ color: foodNet >= 0 ? '#89cfa2' : '#f0b95a' }}>
              {foodNet >= 0 ? `+${foodNet}` : foodNet}
            </span>{' '}
            · Walls {Math.round(settlement.fortHp)}/{settlement.maxFortHp}
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close settlement panel"
          className="w-8 h-8 flex items-center justify-center rounded text-[#cfc2a8] hover:bg-[#2a221b]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3">
        {isMine ? (
          <>
            {/* Quick Garrison March & Recruit Commander Action Bar */}
            {!settlement.siegedByArmyId && (() => {
              const stationedArmies = state.armies.filter(
                (a) => a.ownerId === player.id && a.settlementId === settlement.id && !a.inBattleId
              );
              const moveableRegs = Math.max(0, settlement.garrison.length > 1 ? settlement.garrison.length - 1 : settlement.garrison.length);
              const canMarchGarrison = moveableRegs > 0;
              const canAffordGen = player.gold >= 350;
              const hasUnledArmy = stationedArmies.some((a) => !a.commanderId);
              return (
                <div className="grid grid-cols-2 gap-1.5 mb-2">
                  <button
                    onClick={() => {
                      const res = marchOutGarrison(state, settlement.id, settlement.garrison.length > 1);
                      if (res.ok && res.armyId) {
                        sound.playMarch();
                        if (onSelectArmy) onSelectArmy(res.armyId, res.message);
                        else onMutate(res.message);
                      } else {
                        sound.playReject();
                        onMutate(res.message);
                      }
                    }}
                    disabled={!canMarchGarrison}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded border text-[11px] font-bold min-h-[38px] ${
                      canMarchGarrison
                        ? 'bg-[#253628] hover:bg-[#314835] border-[#72c77d]/50 text-[#e4f9e6]'
                        : 'bg-[#1e1a15] border-[#c49e5c]/15 text-[#7c7161] opacity-60'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      March Garrison {moveableRegs > 0 ? `(${moveableRegs})` : ''}
                    </span>
                  </button>
                  <button
                    onClick={() => {
                      const res = recruitGeneral(state, player.id, settlement.id, {
                        attachToArmy: true,
                        raiseBodyguardIfNone: true,
                      });
                      if (res.ok) {
                        sound.playSeal();
                        if (res.armyId && onSelectArmy) onSelectArmy(res.armyId, res.message);
                        else onMutate(res.message);
                      } else {
                        sound.playReject();
                        onMutate(res.message);
                      }
                    }}
                    disabled={!canAffordGen}
                    title={hasUnledArmy ? 'Assign new commander to stationed army' : 'Knight a commander with a noble bodyguard host'}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded border text-[11px] font-bold min-h-[38px] ${
                      canAffordGen
                        ? 'bg-[#362b1b] hover:bg-[#493a23] border-[#d8b054]/55 text-[#f7e2a8]'
                        : 'bg-[#1e1a15] border-[#c49e5c]/15 text-[#7c7161] opacity-60'
                    }`}
                  >
                    <Crown className="w-3.5 h-3.5 shrink-0 text-[#f0cb72]" />
                    <span className="truncate">Commander (350g)</span>
                  </button>
                </div>
              );
            })()}

            {/* Sub-tabs */}
            <div className={`grid ${settlement.hasPort ? 'grid-cols-4' : 'grid-cols-3'} gap-1.5 mb-2`}>
              <button
                onClick={() => setSubTab('recruit')}
                className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-bold min-h-[36px] ${
                  subTab === 'recruit'
                    ? 'bg-[#362b1f] text-[#f5d78c] border border-[#c49e5c]/45'
                    : 'bg-[#221c16] text-[#bcae96]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Recruit {rQueue.length > 0 && `(${rQueue.length})`}
              </button>
              <button
                onClick={() => setSubTab('build')}
                className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-bold min-h-[36px] ${
                  subTab === 'build'
                    ? 'bg-[#362b1f] text-[#f5d78c] border border-[#c49e5c]/45'
                    : 'bg-[#221c16] text-[#bcae96]'
                }`}
              >
                <Hammer className="w-3.5 h-3.5" />
                Build {cQueue.length > 0 && `(${cQueue.length})`}
              </button>
              <button
                onClick={() => setSubTab('govern')}
                className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-bold min-h-[36px] ${
                  subTab === 'govern'
                    ? 'bg-[#362b1f] text-[#f5d78c] border border-[#c49e5c]/45'
                    : 'bg-[#221c16] text-[#bcae96]'
                }`}
              >
                <Coins className="w-3.5 h-3.5" />
                Govern
              </button>
              {settlement.hasPort && (
                <button
                  onClick={() => setSubTab('fleet')}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-bold min-h-[36px] ${
                    subTab === 'fleet'
                      ? 'bg-[#1f3445] text-[#bae6fd] border border-[#7dd3fc]/50'
                      : 'bg-[#221c16] text-[#bcae96]'
                  }`}
                >
                  <Ship className="w-3.5 h-3.5" />
                  Fleet
                </button>
              )}
            </div>

            {subTab === 'recruit' && (
              <div className="space-y-2">
                {rQueue.length > 0 && (
                  <div className="p-2 rounded bg-[#1f1912] border border-[#c49e5c]/30 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#d8b054]">
                      Training Queue ({rQueue.length}/4)
                    </div>
                    {rQueue.map((item, idx) => (
                      <div key={`${item.unitType}_${idx}`} className="flex items-center justify-between text-[11px] text-[#f4ebda]">
                        <span className="truncate">
                          {UNIT_STATS[item.unitType]?.name ?? item.unitType}
                          <span className="text-[#a89a82] ml-1.5 tabular-nums">({item.turnsLeft}T)</span>
                        </span>
                        <button
                          onClick={() => {
                            const res = cancelRecruitmentItem(state, settlement.id, idx);
                            sound.playClick();
                            onMutate(res.message);
                          }}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-[#3b2121] text-[#f3a6a2] hover:bg-[#522929]"
                        >
                          Cancel
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {!settlement.isCastle && (
                  <div className="text-[10px] text-[#9fc79d] px-1">
                    Free militia upkeep slots in this City: {freeSlots}
                  </div>
                )}

                {(() => {
                  const stationed = state.armies.filter(
                    (a) => a.ownerId === player.id && a.settlementId === settlement.id && !a.inBattleId
                  );
                  const damaged = stationed.filter((a) => a.regiments.some((r) => r.men < r.maxMen));
                  if (damaged.length === 0 || settlement.siegedByArmyId) return null;
                  return damaged.map((arm) => {
                    const missing = arm.regiments.reduce((sum, r) => sum + Math.max(0, Math.round(r.maxMen - r.men)), 0);
                    const gold = arm.regiments.reduce(
                      (sum, r) => sum + getRegimentRetrainCost(r, settlement.buildings.barracks).gold,
                      0
                    );
                    return (
                      <div
                        key={arm.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#1b2419] border border-[#5ea86b]/40 text-[10.5px]"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-[#c7ebc5] truncate">{arm.name}</div>
                          <div className="text-[9.5px] text-[#9fc79d] tabular-nums">
                            {missing} men depleted · Barracks Lv.{settlement.buildings.barracks}
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            const res = retrainArmy(state, settlement.id, arm.id);
                            if (res.ok) sound.playBuild();
                            else sound.playReject();
                            onMutate(res.message);
                          }}
                          className="px-2.5 py-1 rounded bg-[#2d5d36] hover:bg-[#377543] border border-[#72c77d]/50 text-[#ecfdf5] text-[10px] font-bold shrink-0"
                        >
                          Retrain ({gold}g)
                        </button>
                      </div>
                    );
                  });
                })()}

                <div className="space-y-1 max-h-44 overflow-y-auto scroll-medieval">
                  {player.roster.map((ut) => {
                    const s = UNIT_STATS[ut];
                    if (!s) return null;
                    const cost =
                      player.id === 'milan' && (s.role === 'missile' || s.role === 'siege')
                        ? Math.round(s.costGold * 0.85)
                        : s.costGold;
                    const turns = s.type === 'catapult' ? 1 : s.role === 'siege' ? 2 : 1;
                    const afford = player.gold >= cost && player.manpower >= s.costManpower;
                    return (
                      <button
                        key={ut}
                        onClick={() => {
                          const res = recruitRegimentIntoArmy(state, settlement.id, null, ut);
                          if (res.ok) sound.playMarch();
                          else sound.playReject();
                          onMutate(res.message);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded bg-[#221c16] hover:bg-[#2d251d] border border-[#c49e5c]/20 text-left min-h-[44px]"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="text-xs font-bold text-[#f4ebda]">
                            {s.name}{' '}
                            <span className="text-[#b5a78e] font-normal">
                              · {s.maxMen} men · {turns}T
                            </span>
                          </div>
                          <div className="text-[10px] text-[#b5a78e] truncate">{s.description}</div>
                        </div>
                        <span
                          className={`text-xs font-bold tabular-nums shrink-0 ${
                            afford ? 'text-[#f0cb72]' : 'text-[#df8683]'
                          }`}
                        >
                          {cost}g
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {subTab === 'build' && (
              <div className="space-y-2">
                {cQueue.length > 0 && (
                  <div className="p-2 rounded bg-[#1f1912] border border-[#c49e5c]/30 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#d8b054]">
                      Construction Queue ({cQueue.length}/3)
                    </div>
                    {cQueue.map((item, idx) => (
                      <div key={`${item.key}_${idx}`} className="flex items-center justify-between text-[11px] text-[#f4ebda]">
                        <span className="truncate">
                          {BUILDING_INFO[item.key].name} Lv.{item.targetLevel}
                          <span className="text-[#a89a82] ml-1.5 tabular-nums">({item.turnsLeft}T)</span>
                        </span>
                        <button
                          onClick={() => {
                            const res = cancelConstructionItem(state, settlement.id, idx);
                            sound.playClick();
                            onMutate(res.message);
                          }}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-[#3b2121] text-[#f3a6a2] hover:bg-[#522929]"
                        >
                          Cancel
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1 max-h-44 overflow-y-auto scroll-medieval">
                  {(Object.keys(BUILDING_INFO) as BuildingKey[]).map((key) => {
                    const info = BUILDING_INFO[key];
                    const lvl = settlement.buildings[key];
                    const queuedCount = cQueue.filter((q) => q.key === key).length;
                    const nextLvl = lvl + queuedCount + 1;
                    const maxed = nextLvl > info.maxLevel;
                    const cost = info.baseCost * nextLvl;
                    const turns = nextLvl === 1 ? 1 : nextLvl === 2 ? 2 : 3;
                    return (
                      <button
                        key={key}
                        disabled={maxed}
                        onClick={() => {
                          const res = upgradeSettlementBuilding(state, settlement.id, key);
                          if (res.ok) sound.playBuild();
                          else sound.playReject();
                          onMutate(res.message);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded bg-[#221c16] hover:bg-[#2d251d] border border-[#c49e5c]/20 text-left disabled:opacity-50 min-h-[44px]"
                      >
                        <div>
                          <div className="text-xs font-bold text-[#f4ebda]">
                            {info.name}{' '}
                            <span className="text-[#d8b054]">
                              Lv.{lvl}/{info.maxLevel}
                            </span>
                            {!maxed && (
                              <span className="text-[#a89a82] font-normal ml-1.5">({turns}T)</span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#b5a78e]">
                            {key === 'farms'
                              ? `Food +${foodOut} / City -${foodUse} (${state.season}) · +24/lvl`
                              : info.effectLabel}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-bold tabular-nums shrink-0 ${
                            maxed ? 'text-[#89cfa2]' : 'text-[#f0cb72]'
                          }`}
                        >
                          {maxed ? 'Max' : `${cost}g`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {subTab === 'govern' && (
              <div className="space-y-3">
                {/* Tax Rate */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="font-semibold text-[#dfd2b8]">Tax Rate</span>
                    <span className="text-[#b5a78e] tabular-nums">
                      Income ×{TAX_INFO[taxLevel].goldMult.toFixed(2)} · Order{' '}
                      {TAX_INFO[taxLevel].orderDelta >= 0 ? '+' : ''}
                      {TAX_INFO[taxLevel].orderDelta}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {TAX_LEVELS.map((lvl) => (
                      <button
                        key={lvl}
                        onClick={() => {
                          const res = setSettlementTaxLevel(state, settlement.id, lvl);
                          sound.playClick();
                          onMutate(res.message);
                        }}
                        className={`py-2 rounded text-[10.5px] font-bold border min-h-[36px] ${
                          taxLevel === lvl
                            ? 'bg-[#b38632] border-[#f0cb72] text-[#140f08]'
                            : 'bg-[#221c16] border-[#c49e5c]/25 text-[#d6c8ae]'
                        }`}
                      >
                        {TAX_INFO[lvl].label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Settlement Actions */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      const res = convertSettlementType(state, settlement.id);
                      if (res.ok) sound.playBuild();
                      else sound.playReject();
                      onMutate(res.message);
                    }}
                    className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg bg-[#272019] hover:bg-[#332a20] border border-[#c49e5c]/40 text-[#f3d78a] text-[11px] font-bold min-h-[42px]"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                    <span>To {settlement.isCastle ? 'City' : 'Castle'} (450g)</span>
                  </button>

                  <button
                    disabled={missingFort === 0}
                    onClick={() => {
                      const res = repairSettlementWalls(state, settlement.id);
                      if (res.ok) sound.playBuild();
                      else sound.playReject();
                      onMutate(res.message);
                    }}
                    className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg bg-[#272019] hover:bg-[#332a20] border border-[#c49e5c]/40 text-[#dce7d6] text-[11px] font-bold disabled:opacity-45 min-h-[42px]"
                  >
                    <Wrench className="w-3.5 h-3.5 shrink-0" />
                    <span>{missingFort > 0 ? `Repair (${repairCost}g)` : 'Walls Intact'}</span>
                  </button>
                </div>

                <div className="text-[10.5px] text-[#b8aa90] flex justify-between px-1 tabular-nums">
                  <span>Pop: {settlement.population.toLocaleString()} / {settlement.maxPopulation.toLocaleString()}</span>
                  <span>Specialty: {settlement.specialty}</span>
                </div>
              </div>
            )}

            {subTab === 'fleet' && settlement.hasPort && (() => {
              const docked = (state.fleets ?? []).filter(
                (f) => f.ownerId === player.id && f.portSettlementId === settlement.id
              );
              const stationedArmies = state.armies.filter(
                (a) => a.ownerId === player.id && a.settlementId === settlement.id && !a.embarkedOnFleetId
              );
              return (
                <div className="space-y-2 max-h-52 overflow-y-auto scroll-medieval">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#7dd3fc]">
                    Commission Naval Transport
                  </div>
                  {(['cog', 'galley', 'carrack'] as NavalShipType[]).map((st) => {
                    const info = SHIP_INFO[st];
                    const afford = player.gold >= info.costGold;
                    return (
                      <button
                        key={st}
                        onClick={() => {
                          const res = recruitNavalFleet(state, settlement.id, st);
                          if (res.ok) sound.playBuild();
                          else sound.playReject();
                          onMutate(res.message);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded bg-[#1b242c] hover:bg-[#24323d] border border-[#7dd3fc]/30 text-left min-h-[44px]"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="text-xs font-bold text-[#e0f2fe]">
                            {info.name} <span className="text-[#93c5fd] font-normal">· {info.capacity}</span>
                          </div>
                          <div className="text-[10px] text-[#a5b4c4] truncate">{info.desc}</div>
                        </div>
                        <span className={`text-xs font-bold tabular-nums shrink-0 ${afford ? 'text-[#f0cb72]' : 'text-[#df8683]'}`}>
                          {info.costGold}g
                        </span>
                      </button>
                    );
                  })}
                  {docked.length > 0 && (
                    <div className="pt-1.5 space-y-1 border-t border-[#7dd3fc]/20">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#d8b054]">
                        Docked Fleets ({docked.length})
                      </div>
                      {docked.map((flt) => (
                        <div key={flt.id} className="p-2 rounded bg-[#1c2329] border border-[#c49e5c]/25 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-bold text-[#f4ebda]">
                            <span>{flt.name}</span>
                            <span className="text-[#7dd3fc] tabular-nums">{flt.ships} ships</span>
                          </div>
                          {flt.embarkedArmyId ? (
                            <button
                              onClick={() => {
                                const res = disembarkArmyFromFleet(state, flt.id);
                                sound.playMarch();
                                onMutate(res.message);
                              }}
                              className="w-full py-1.5 rounded bg-[#2c5d87] text-white text-[10.5px] font-bold"
                            >
                              Disembark Army at {settlement.name}
                            </button>
                          ) : stationedArmies.length > 0 ? (
                            <button
                              onClick={() => {
                                const res = embarkArmyOnFleet(state, flt.id, stationedArmies[0].id);
                                sound.playMarch();
                                onMutate(res.message);
                              }}
                              className="w-full py-1.5 rounded bg-[#362b1f] border border-[#d8b054]/50 text-[#f5d78c] text-[10.5px] font-bold"
                            >
                              Embark {stationedArmies[0].name}
                            </button>
                          ) : (
                            <div className="text-[10px] text-[#a5b4c4]">Tap ship on map to sail.</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        ) : (() => {
          const besieger = settlement.siegedByArmyId
            ? state.armies.find((a) => a.id === settlement.siegedByArmyId)
            : undefined;
          const playerBesieging = besieger && besieger.ownerId === state.playerFactionId;
          const eq = settlement.siegeEquipment ?? { rams: 0, ladders: 0, towers: 0, building: null, buildTurnsLeft: 0 };
          const canAssault = playerBesieging ? canLaunchSiegeAssault(besieger, settlement) : false;

          return (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2.5 text-xs text-[#d6c8ae]">
                <img
                  src={owner.portraitUrl}
                  alt={owner.rulerName}
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded object-cover object-top border border-[#c49e5c]/40"
                />
                <div>
                  <div className="font-semibold text-[#f5ecd9]">{owner.rulerName}</div>
                  <div className="text-[11px] text-[#b8aa90]">
                    Walls {Math.round(settlement.fortHp)}/{settlement.maxFortHp} · {owner.religion}
                  </div>
                </div>
              </div>

              {playerBesieging && (() => {
                const hasArt = hasSiegeArtillery(besieger);
                const buildPts = getArmySiegeBuildPoints(besieger);
                const progress = eq.buildProgress ?? 0;
                const cost = eq.buildCost ?? (eq.building === 'tower' ? 38 : eq.building === 'ram' ? 22 : 15);
                const pct = eq.building ? Math.min(100, Math.round((progress / Math.max(1, cost)) * 100)) : 0;
                const queued = eq.queued ?? [];
                return (
                <div className="p-2.5 rounded-lg bg-[#231912] border border-[#d8b054]/55 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-display font-bold text-[#f5d78c] uppercase tracking-wide">
                      Siege Camp · Turn {(settlement.siegeTurns ?? 0) + 1}
                    </span>
                    <span className="text-[#fbbf24] font-bold tabular-nums">
                      Holdout: {settlement.siegeHoldoutTurns ?? 5}T · {buildPts} pts/T
                    </span>
                  </div>
                  <div
                    className={`px-2 py-1 rounded text-[10.5px] font-semibold border ${
                      hasArt
                        ? 'bg-[#1a3322] border-[#4ade80]/40 text-[#9df0b8]'
                        : canAssault
                        ? 'bg-[#2a2b18] border-[#e5c15f]/40 text-[#f5df93]'
                        : 'bg-[#361c1c] border-[#f87171]/40 text-[#f6b1b1]'
                    }`}
                  >
                    {hasArt
                      ? 'Artillery Present — Immediate Wall Assault Ready'
                      : canAssault
                      ? 'Siege Equipment Ready — Assault Unlocked'
                      : 'No Artillery — Build Ladders, Ram, or Tower to Assault'}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[10px] text-center tabular-nums">
                    <div className="py-1 rounded bg-[#18120d] border border-[#c49e5c]/20 text-[#efe3c8]">
                      Rams: <strong className="text-[#f5d78c]">{eq.rams}</strong>
                    </div>
                    <div className="py-1 rounded bg-[#18120d] border border-[#c49e5c]/20 text-[#efe3c8]">
                      Ladders: <strong className="text-[#f5d78c]">{eq.ladders}</strong>
                    </div>
                    <div className="py-1 rounded bg-[#18120d] border border-[#c49e5c]/20 text-[#efe3c8]">
                      Towers: <strong className="text-[#f5d78c]">{eq.towers}</strong>
                    </div>
                  </div>
                  {eq.building && (
                    <div className="space-y-1 p-1.5 rounded bg-[#17110d] border border-[#c49e5c]/25">
                      <div className="flex items-center justify-between text-[10.5px] text-[#9fc79d] font-semibold">
                        <span>
                          Building {eq.building === 'ram' ? 'Battering Ram' : eq.building === 'ladder' ? 'Scaling Ladders' : 'Siege Tower'} ({eq.buildTurnsLeft}T · {progress}/{cost})
                        </span>
                        <button
                          onClick={() => {
                            const res = cancelCampaignSiegeBuild(state, settlement.id);
                            sound.playClick();
                            onMutate(res.message);
                          }}
                          className="text-[10px] text-[#e09c98] hover:underline"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#0d0a07] overflow-hidden">
                        <div className="h-full bg-[#d8b054]" style={{ width: `${pct}%` }} />
                      </div>
                      {queued.length > 0 && (
                        <div className="text-[9.5px] text-[#c7b89c]">
                          Queued: {queued.map((q) => (q === 'ram' ? 'Ram' : q === 'ladder' ? 'Ladders' : 'Tower')).join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['ladder', 'ram', 'tower'] as const).map((k) => {
                      const eta = getSiegeBuildEtaTurns(besieger, k);
                      return (
                        <button
                          key={k}
                          onClick={() => {
                            const res = queueCampaignSiegeBuild(state, settlement.id, k);
                            if (res.ok) sound.playBuild();
                            else sound.playReject();
                            onMutate(res.message);
                          }}
                          className="py-1.5 px-1 rounded bg-[#33271c] hover:bg-[#423223] border border-[#c49e5c]/40 text-[10px] font-bold text-[#f3e6ca]"
                        >
                          {k === 'ram' ? `Ram (${eta}T)` : k === 'ladder' ? `Ladders (${eta}T)` : `Tower (${eta}T)`}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2">
                    <button
                      disabled={!canAssault}
                      onClick={() => {
                        const res = launchSiegeAssault(state, settlement.id);
                        if (res.ok) {
                          sound.playWarHorn();
                          onClose();
                          onMutate(res.message);
                        } else {
                          sound.playReject();
                          onMutate(res.message);
                        }
                      }}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded bg-[#8f292a] hover:bg-[#a83233] disabled:opacity-45 text-white text-xs font-bold"
                    >
                      <Swords className="w-3.5 h-3.5" /> {canAssault ? 'Launch Assault' : 'Need Siege Gear'}
                    </button>
                    <button
                      onClick={() => {
                        const res = liftSiege(state, settlement.id);
                        sound.playClick();
                        onMutate(res.message);
                      }}
                      className="px-3 py-2 rounded bg-[#2d251d] hover:bg-[#3d3227] border border-[#c49e5c]/30 text-[#d8cbb0] text-[11px] font-bold"
                    >
                      Lift
                    </button>
                  </div>
                </div>
                );
              })()}

              <div className="flex gap-2">
                {settlement.ownerId !== 'rebels' && (
                  <button
                    onClick={() => onOpenDiplomacy(owner.id)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded bg-[#342a1e] border border-[#c49e5c]/45 text-[#f3d78a] text-xs font-bold"
                  >
                    <Handshake className="w-4 h-4" /> Diplomacy / Bribe
                  </button>
                )}
                {canMarchHere && !playerBesieging && (
                  <button
                    onClick={onMarchHere}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded text-xs font-bold ${
                      hostile ? 'bg-[#8f292a] text-white' : 'bg-[#2c5d87] text-white'
                    }`}
                  >
                    <Swords className="w-4 h-4" /> {hostile ? 'Lay Siege' : 'March Here'}
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
