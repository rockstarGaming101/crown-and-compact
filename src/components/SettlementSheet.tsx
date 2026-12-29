import React, { useState } from 'react';
import { ArrowLeftRight, Bot, Coins, Crown, Flag, Hammer, Handshake, Shield, Ship, Swords, UserMinus, Wrench, X } from 'lucide-react';
import { BuildingKey, GameState, NavalShipType, Settlement, SettlementPolicy, TaxLevel } from '../game/types';
import {
  ARMOUR_TIERS,
  BUILDING_INFO,
  GUNSMITH_TIERS,
  UNIT_STATS,
  getArmorTierInfo,
  getArmyMen,
  getCampaignEraLabel,
  getUnitBaseArmorTier,
  getUnitMaxArmorTier,
  getUnitUnlockStatus,
} from '../game/worldData';
import {
  SETTLEMENT_POLICY_INFO,
  SHIP_INFO,
  TAX_INFO,
  acceptSiegeSurrender,
  assignGovernorToSettlement,
  canLaunchSiegeAssault,
  cancelCampaignSiegeBuild,
  cancelConstructionItem,
  cancelRecruitmentItem,
  convertSettlementType,
  disembarkArmyFromFleet,
  embarkArmyOnFleet,
  ensureFactionFamily,
  getArmySiegeBuildPoints,
  getBuildingUpgradeStatus,
  getEffectiveBuildingCost,
  getGovernorBonuses,
  getRegimentArmorUpgradeInfo,
  getRegimentRetrainCost,
  getSettlementFreeUpkeepSlots,
  getSettlementGovernor,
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
  runAutoManageForSettlement,
  sallyOutFromSettlement,
  setAllSettlementsAutoManage,
  setSettlementAutoManage,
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
const POLICY_LIST: SettlementPolicy[] = ['balanced', 'financial', 'military', 'growth'];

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
  const governor = getSettlementGovernor(state, settlement);
  const govBonus = getGovernorBonuses(governor);
  const autoManage = settlement.autoManage;
  const eligibleGovernors = isMine
    ? ensureFactionFamily(state, player.id).filter(
        (c) => c.isAlive && c.role !== 'princess' && c.role !== 'consort'
      )
    : [];

  return (
    <div className="fixed bottom-16 left-0 right-0 sm:left-4 sm:bottom-20 sm:w-[440px] z-30 mx-2 sm:mx-0 rounded-xl bg-[#191511]/97 border border-[#c49e5c]/45 shadow-2xl backdrop-blur-md overflow-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 px-3.5 py-2.5 bg-[#120f0c] border-b border-[#c49e5c]/25">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-2.5 h-2.5 rounded-[1px] shrink-0" style={{ backgroundColor: owner.color }} />
            <h3 className="font-display text-sm font-bold text-[#f7efde] truncate">{settlement.name}</h3>
            <span className="text-[10.5px] font-semibold text-[#d8b054]">
              {settlement.isCastle ? 'Castle' : 'City'} T{settlement.tier}
            </span>
            {isMine && autoManage?.enabled && (
              <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-[#1f3b4d] border border-[#7dd3fc]/50 text-[#bae6fd] flex items-center gap-0.5">
                <Bot className="w-2.5 h-2.5" />
                AI · {SETTLEMENT_POLICY_INFO[autoManage.policy].label}
              </span>
            )}
          </div>
          <div className="text-[10.5px] text-[#b9ab92] mt-0.5 tabular-nums">
            {owner.shortName} · Gar {getArmyMen(settlement.garrison)} · Order {Math.round(settlement.publicOrder)}% · Grain{' '}
            <span style={{ color: foodNet >= 0 ? '#89cfa2' : '#f0b95a' }}>
              {foodNet >= 0 ? `+${foodNet}` : foodNet}
            </span>{' '}
            · Walls {Math.round(settlement.fortHp)}/{settlement.maxFortHp}
            {governor ? ` · Gov ${governor.name.split(' ')[0]}` : ''}
          </div>
          <div className="text-[9.5px] text-[#d8b054]/90 mt-0.5 flex items-center gap-1.5 flex-wrap">
            <span>{getCampaignEraLabel(state)}</span>
            <span className="text-[#8e8270]">·</span>
            <span className="text-[#cbd5e1]">
              Armour: {getArmorTierInfo(settlement.buildings.armourer ?? 0).shortName} (Lv.{settlement.buildings.armourer ?? 0})
            </span>
            {(settlement.buildings.gunsmith ?? 0) > 0 && (
              <>
                <span className="text-[#8e8270]">·</span>
                <span className="text-[#fbbf24]">
                  {GUNSMITH_TIERS.find((g) => g.level === settlement.buildings.gunsmith)?.name ?? `Gunsmith Lv.${settlement.buildings.gunsmith}`}
                </span>
              </>
            )}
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
            {/* Under Siege: Defending Sally Out (Open Field) or Surrender */}
            {settlement.siegedByArmyId && (() => {
              const besieger = state.armies.find((a) => a.id === settlement.siegedByArmyId);
              const holdout = settlement.siegeHoldoutTurns ?? 5;
              const garrisonMen = settlement.garrison.reduce((sum, r) => sum + Math.round(r.men), 0);
              const stationedMen = state.armies
                .filter((a) => a.ownerId === player.id && a.settlementId === settlement.id && !a.inBattleId)
                .reduce((sum, a) => sum + getArmyMen(a.regiments), 0);
              return (
                <div className="mb-2.5 p-2.5 rounded-lg bg-[#2d1a16] border border-[#f87171]/60 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-display font-bold text-[#fca5a5] uppercase tracking-wide flex items-center gap-1">
                      <Swords className="w-3.5 h-3.5" /> Under Siege · Turn {(settlement.siegeTurns ?? 0) + 1}
                    </span>
                    <span className={`font-bold tabular-nums ${holdout <= 1 ? 'text-[#f87171]' : 'text-[#fbbf24]'}`}>
                      {holdout <= 0 ? '0T — Starved!' : `Holdout: ${holdout}T`}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#e6d6c3]">
                    Besieged by <strong>{besieger?.name ?? 'Enemy Army'}</strong> ({besieger ? getArmyMen(besieger.regiments) : '?'} men).
                    Your force: <strong>{garrisonMen + stationedMen} men</strong>.
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => {
                        const res = sallyOutFromSettlement(state, settlement.id);
                        if (res.ok) {
                          sound.playWarHorn();
                          onMutate(res.message);
                        } else {
                          sound.playReject();
                          onMutate(res.message);
                        }
                      }}
                      className="flex items-center justify-center gap-1 px-2 py-2 rounded bg-[#7c2d12] hover:bg-[#9a3412] border border-[#fb923c]/70 text-[#ffedd5] text-[11px] font-bold min-h-[38px]"
                    >
                      <Swords className="w-3.5 h-3.5" /> Sally Out (Field)
                    </button>
                    <button
                      onClick={() => {
                        const res = acceptSiegeSurrender(state, settlement.id);
                        if (res.ok) {
                          sound.playClick();
                          onMutate(res.message);
                          onClose();
                        } else {
                          sound.playReject();
                          onMutate(res.message);
                        }
                      }}
                      className="flex items-center justify-center gap-1 px-2 py-2 rounded bg-[#2a1f1c] hover:bg-[#3a2824] border border-[#b86a6a]/60 text-[#f3b8b5] text-[11px] font-bold min-h-[38px]"
                    >
                      <Flag className="w-3.5 h-3.5" /> Surrender
                    </button>
                  </div>
                </div>
              );
            })()}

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
                  const armourerLv = settlement.buildings.armourer ?? 0;
                  const stationed = state.armies.filter(
                    (a) => a.ownerId === player.id && a.settlementId === settlement.id && !a.inBattleId
                  );
                  const needsService = stationed.filter((a) =>
                    a.regiments.some(
                      (r) => r.men < r.maxMen || getRegimentArmorUpgradeInfo(r, armourerLv).canUpgrade
                    )
                  );
                  if (needsService.length === 0 || settlement.siegedByArmyId) return null;
                  return needsService.map((arm) => {
                    const missing = arm.regiments.reduce((sum, r) => sum + Math.max(0, Math.round(r.maxMen - r.men)), 0);
                    const armorUpgrades = arm.regiments.filter(
                      (r) => getRegimentArmorUpgradeInfo(r, armourerLv).canUpgrade
                    ).length;
                    const gold = arm.regiments.reduce(
                      (sum, r) => sum + getRegimentRetrainCost(r, settlement.buildings.barracks, armourerLv).gold,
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
                            {missing > 0 ? `${missing} men depleted` : 'Full strength'}
                            {armorUpgrades > 0 ? ` · ${armorUpgrades} armour upgrade${armorUpgrades > 1 ? 's' : ''}` : ''}
                            {` · Barracks Lv.${settlement.buildings.barracks}`}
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
                          {armorUpgrades > 0 ? `Retrain +Armour (${gold}g)` : `Retrain (${gold}g)`}
                        </button>
                      </div>
                    );
                  });
                })()}

                <div className="space-y-1 max-h-44 overflow-y-auto scroll-medieval">
                  {player.roster.map((ut) => {
                    const s = UNIT_STATS[ut];
                    if (!s) return null;
                    const unlock = getUnitUnlockStatus(state, settlement, ut);
                    const cost =
                      player.id === 'milan' && (s.role === 'missile' || s.role === 'siege')
                        ? Math.round(s.costGold * 0.85)
                        : s.costGold;
                    const turns = s.type === 'catapult' ? 1 : s.role === 'siege' ? 2 : 1;
                    const afford = player.gold >= cost && player.manpower >= s.costManpower;
                    const baseTier = getUnitBaseArmorTier(ut);
                    const maxTier = getUnitMaxArmorTier(ut);
                    const trainTier = Math.max(baseTier, Math.min(maxTier, settlement.buildings.armourer ?? 0));
                    const armorBadge = getArmorTierInfo(trainTier);
                    return (
                      <button
                        key={ut}
                        onClick={() => {
                          const res = recruitRegimentIntoArmy(state, settlement.id, null, ut);
                          if (res.ok) sound.playMarch();
                          else sound.playReject();
                          onMutate(res.message);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded border text-left min-h-[44px] ${
                          unlock.unlocked
                            ? 'bg-[#221c16] hover:bg-[#2d251d] border-[#c49e5c]/20'
                            : 'bg-[#181410] border-[#c49e5c]/10 opacity-60'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="text-xs font-bold text-[#f4ebda] flex items-center gap-1.5 flex-wrap">
                            <span>{s.name}</span>
                            {s.gunpowder && (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-[#4a2b14] border border-[#f59e0b]/50 text-[#fde68a]">
                                Gunpowder
                              </span>
                            )}
                            {trainTier > 0 && (
                              <span
                                className="text-[9px] font-bold px-1 py-0.5 rounded border inline-flex items-center gap-0.5"
                                style={{
                                  borderColor: `${armorBadge.badgeColor}66`,
                                  color: armorBadge.badgeColor,
                                  backgroundColor: `${armorBadge.badgeColor}18`,
                                }}
                                title={`${armorBadge.name} (Max tier ${maxTier})`}
                              >
                                <Shield className="w-2.5 h-2.5" />
                                {armorBadge.shortName}
                              </span>
                            )}
                            <span className="text-[#b5a78e] font-normal">
                              · {s.maxMen} · {turns}T
                            </span>
                          </div>
                          <div className="text-[10px] text-[#b5a78e] truncate">
                            {unlock.unlocked ? s.description : unlock.reason}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-bold tabular-nums shrink-0 ${
                            !unlock.unlocked ? 'text-[#9ca3af]' : afford ? 'text-[#f0cb72]' : 'text-[#df8683]'
                          }`}
                        >
                          {!unlock.unlocked ? 'Locked' : `${cost}g`}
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
                    const lvl = settlement.buildings[key] ?? 0;
                    const queuedCount = cQueue.filter((q) => q.key === key).length;
                    const nextLvl = lvl + queuedCount + 1;
                    const maxed = nextLvl > info.maxLevel;
                    const gate = maxed ? { unlocked: true } : getBuildingUpgradeStatus(state, key, nextLvl);
                    const cost = maxed ? info.baseCost * nextLvl : getEffectiveBuildingCost(state, settlement, key, nextLvl);
                    const turns = nextLvl === 1 ? 1 : nextLvl === 2 ? 2 : 3;
                    const tierLabel =
                      key === 'armourer' && !maxed
                        ? ARMOUR_TIERS[nextLvl]?.buildingName
                        : key === 'gunsmith' && !maxed
                        ? GUNSMITH_TIERS.find((g) => g.level === nextLvl)?.name
                        : undefined;
                    const curTierLabel =
                      key === 'armourer' && lvl > 0
                        ? ARMOUR_TIERS[lvl]?.buildingName
                        : key === 'gunsmith' && lvl > 0
                        ? GUNSMITH_TIERS.find((g) => g.level === lvl)?.name
                        : undefined;
                    return (
                      <button
                        key={key}
                        disabled={maxed || !gate.unlocked}
                        onClick={() => {
                          const res = upgradeSettlementBuilding(state, settlement.id, key);
                          if (res.ok) sound.playBuild();
                          else sound.playReject();
                          onMutate(res.message);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded bg-[#221c16] hover:bg-[#2d251d] border border-[#c49e5c]/20 text-left disabled:opacity-50 min-h-[44px]"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="text-xs font-bold text-[#f4ebda] truncate">
                            {tierLabel ? `${tierLabel}` : info.name}{' '}
                            <span className="text-[#d8b054]">
                              Lv.{lvl}/{info.maxLevel}
                            </span>
                            {!maxed && gate.unlocked && (
                              <span className="text-[#a89a82] font-normal ml-1.5">({turns}T)</span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#b5a78e] truncate">
                            {!gate.unlocked
                              ? `${gate.reason ?? 'Era locked'}${tierLabel ? ` · ${info.effectLabel}` : ''}`
                              : key === 'farms'
                              ? `Food +${foodOut} / City -${foodUse} (${state.season}) · +24/lvl`
                              : key === 'armourer'
                              ? `${curTierLabel ? `Current: ${curTierLabel} · ` : ''}${info.effectLabel}`
                              : key === 'gunsmith' && !maxed
                              ? `Unlocks: ${GUNSMITH_TIERS.find((g) => g.level === nextLvl)?.unlocks ?? info.effectLabel}`
                              : info.effectLabel}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-bold tabular-nums shrink-0 ${
                            maxed ? 'text-[#89cfa2]' : !gate.unlocked ? 'text-[#9ca3af]' : 'text-[#f0cb72]'
                          }`}
                        >
                          {maxed ? 'Max' : !gate.unlocked ? 'Locked' : `${cost}g`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {subTab === 'govern' && (
              <div className="space-y-2.5 max-h-[268px] overflow-y-auto scroll-medieval pr-0.5">
                {/* Governor Appointment (Medieval II Character Governance) */}
                <div className="p-2.5 rounded-lg bg-[#221b14] border border-[#c49e5c]/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-[#f0cb72]">
                      <Crown className="w-3.5 h-3.5" /> Governor
                    </span>
                    {governor && (
                      <button
                        onClick={() => {
                          const res = assignGovernorToSettlement(state, settlement.id, null);
                          sound.playClick();
                          onMutate(res.message);
                        }}
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#3b2121] hover:bg-[#4e2a2a] text-[#f3a6a2] text-[9.5px] font-bold"
                      >
                        <UserMinus className="w-3 h-3" /> Remove
                      </button>
                    )}
                  </div>

                  {governor ? (
                    <div className="flex items-center gap-2 text-[10.5px]">
                      <img
                        src={governor.portraitUrl}
                        alt={governor.name}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded object-cover object-top border border-[#d8b054]/50 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-[#f5ecd9] truncate">{governor.name}</div>
                        <div className="text-[#9fc79d] text-[9.5px] tabular-nums">
                          +{govBonus.taxBonusPct}% Tax · +{govBonus.orderBonus} Order · +{govBonus.growthBonusPct}% Growth · -{govBonus.buildDiscountPct}% Build
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[10px] text-[#a89a82]">
                      No governor appointed. Appoint a noble to boost taxes, order, growth, and lower building costs.
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Select governor"
                      value={governor?.id ?? ''}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        const res = assignGovernorToSettlement(state, settlement.id, val);
                        sound.playSeal();
                        onMutate(res.message);
                      }}
                      className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#14100c] border border-[#c49e5c]/35 text-[11px] text-[#f4ebda]"
                    >
                      <option value="">-- Unassigned (No Governor) --</option>
                      {eligibleGovernors.map((ch) => {
                        const otherCity =
                          ch.assignedSettlementId && ch.assignedSettlementId !== settlement.id
                            ? state.settlements.find((st) => st.id === ch.assignedSettlementId)
                            : undefined;
                        return (
                          <option key={ch.id} value={ch.id}>
                            {ch.name} (★{ch.command} · Chv {ch.chivalry} · Drd {ch.dread}
                            {otherCity ? ` · Gov ${otherCity.name}` : ''})
                          </option>
                        );
                      })}
                    </select>
                    <button
                      disabled={player.gold < 350}
                      onClick={() => {
                        const res = recruitGeneral(state, player.id, settlement.id);
                        if (res.ok && res.character) {
                          const app = assignGovernorToSettlement(state, settlement.id, res.character.id);
                          sound.playSeal();
                          onMutate(app.message);
                        } else {
                          sound.playReject();
                          onMutate(res.message);
                        }
                      }}
                      className="px-2 py-1.5 rounded bg-[#362b1b] hover:bg-[#493a23] border border-[#d8b054]/50 text-[#f7e2a8] text-[10px] font-bold whitespace-nowrap disabled:opacity-45"
                    >
                      +New (350g)
                    </button>
                  </div>
                </div>

                {/* AI Auto-Management (Per-Settlement or All Settlements!) */}
                <div className="p-2.5 rounded-lg bg-[#162028] border border-[#7dd3fc]/35 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-[#bae6fd]">
                      <Bot className="w-3.5 h-3.5" /> AI Auto-Manage
                    </span>
                    <button
                      onClick={() => {
                        const enableAll = !player.autoManageAll;
                        const res = setAllSettlementsAutoManage(
                          state,
                          player.id,
                          enableAll,
                          autoManage?.policy ?? player.defaultPolicy ?? 'balanced'
                        );
                        sound.playClick();
                        onMutate(res.message);
                      }}
                      className={`px-2 py-0.5 rounded border text-[9.5px] font-bold ${
                        player.autoManageAll
                          ? 'bg-[#2c5d87] border-[#7dd3fc]/70 text-white'
                          : 'bg-[#1c2a36] border-[#7dd3fc]/35 text-[#bae6fd]'
                      }`}
                    >
                      {player.autoManageAll ? 'AI All: ON' : 'Apply to All'}
                    </button>
                  </div>

                  {/* Quick Mode Selector */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => {
                        const res = setSettlementAutoManage(state, settlement.id, { enabled: false });
                        sound.playClick();
                        onMutate(res.message);
                      }}
                      className={`py-1.5 rounded text-[10.5px] font-bold border ${
                        !autoManage?.enabled
                          ? 'bg-[#b38632] border-[#f0cb72] text-[#140f08]'
                          : 'bg-[#1b242c] border-[#7dd3fc]/20 text-[#cbd5e1]'
                      }`}
                    >
                      Manual Control
                    </button>
                    <button
                      onClick={() => {
                        const res = setSettlementAutoManage(state, settlement.id, { enabled: true });
                        sound.playClick();
                        onMutate(res.message);
                      }}
                      className={`py-1.5 rounded text-[10.5px] font-bold border ${
                        autoManage?.enabled
                          ? 'bg-[#25638b] border-[#7dd3fc] text-white'
                          : 'bg-[#1b242c] border-[#7dd3fc]/20 text-[#cbd5e1]'
                      }`}
                    >
                      AI Manage Everything
                    </button>
                  </div>

                  {/* Individual Sub-Toggles */}
                  <div className="grid grid-cols-3 gap-1">
                    {([
                      ['autoTax', 'Auto Tax'],
                      ['autoBuild', 'Auto Build'],
                      ['autoRecruit', 'Auto Recruit'],
                    ] as const).map(([field, label]) => {
                      const active = Boolean(autoManage?.[field]);
                      return (
                        <button
                          key={field}
                          onClick={() => {
                            const res = setSettlementAutoManage(state, settlement.id, { [field]: !active });
                            sound.playClick();
                            onMutate(res.message);
                          }}
                          className={`py-1 rounded text-[10px] font-bold border ${
                            active
                              ? 'bg-[#1f4d3b] border-[#6ee7b7]/60 text-[#d1fae5]'
                              : 'bg-[#131b22] border-[#c49e5c]/15 text-[#94a3b8]'
                          }`}
                        >
                          {active ? '✓ ' : ''}{label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Policy Presets */}
                  <div className="grid grid-cols-4 gap-1">
                    {POLICY_LIST.map((pol) => {
                      const active = (autoManage?.policy ?? player.defaultPolicy ?? 'balanced') === pol;
                      return (
                        <button
                          key={pol}
                          onClick={() => {
                            const res = setSettlementAutoManage(state, settlement.id, {
                              policy: pol,
                              ...(autoManage?.enabled ? {} : { enabled: true }),
                            });
                            sound.playClick();
                            onMutate(res.message);
                          }}
                          title={SETTLEMENT_POLICY_INFO[pol].shortDesc}
                          className={`py-1 rounded text-[9.5px] font-bold border ${
                            active
                              ? 'bg-[#364d63] border-[#93c5fd] text-[#e0f2fe]'
                              : 'bg-[#131b22] border-[#7dd3fc]/15 text-[#94a3b8]'
                          }`}
                        >
                          {SETTLEMENT_POLICY_INFO[pol].label}
                        </button>
                      );
                    })}
                  </div>

                  {autoManage?.enabled && (
                    <button
                      onClick={() => {
                        const log: string[] = [];
                        const count = runAutoManageForSettlement(state, settlement, log);
                        sound.playClick();
                        onMutate(
                          log.length > 0
                            ? log.join(' · ')
                            : count > 0
                            ? `AI updated ${settlement.name}.`
                            : `${settlement.name} AI: all queues & taxes already optimal.`
                        );
                      }}
                      className="w-full py-1.5 rounded bg-[#234358] hover:bg-[#2c546e] border border-[#7dd3fc]/45 text-[#e0f2fe] text-[10px] font-bold"
                    >
                      Apply AI Orders Now
                    </button>
                  )}
                </div>

                {/* Tax Rate */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="font-semibold text-[#dfd2b8]">
                      Tax Rate {autoManage?.autoTax ? <span className="text-[#7dd3fc] font-normal">(AI)</span> : null}
                    </span>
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
                          if (settlement.autoManage?.autoTax) {
                            setSettlementAutoManage(state, settlement.id, { autoTax: false });
                          }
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
