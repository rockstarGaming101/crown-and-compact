import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Coins,
  Crown,
  Handshake,
  Mail,
  Scale,
  ShieldAlert,
  Sparkles,
  Swords,
  UserX,
  X,
} from 'lucide-react';
import { DiplomaticDeal, FactionId, GameState, PendingEnvoy } from '../game/types';
import {
  assassinateGeneral,
  bribeArmyToDefect,
  bribeSettlementGovernor,
  buildCityBuyDeal,
  buildClauseObject,
  createEmptyDeal,
  declareWarDirect,
  estimateSettlementValue,
  estimateTradeValue,
  evaluateDeal,
  executeDeal,
  getAttitudeBreakdown,
  getAvailableClauses,
  getCredibilityTier,
  getFactionMilitaryPower,
  getFactionSettlements,
  getPersonalityHint,
  getQuickDeals,
  getQuickDealScore,
  getRelation,
  inciteRevolt,
  isAtWar,
  makeDealWork,
  QuickDealFilter,
  requestPapalAction,
  sabotageSettlement,
  sowDiscord,
} from '../game/diplomacyEngine';
import {
  castPapalVote,
  CRUSADE_CANDIDATE_IDS,
  ensurePapacyState,
  getPapalDispositionLabel,
  getPreferati,
  joinCrusadeWithArmy,
  proclaimCrusade,
} from '../game/papacyAndEvents';
import { getFactionFoodBalance } from '../game/foodEconomy';
import { sound } from '../game/audioEngine';

interface DiplomacyModalProps {
  state: GameState;
  initialPartnerId?: FactionId | null;
  onClose: () => void;
  onMutate: (message?: string) => void;
}

type ModalTab = 'quick' | 'treaty' | 'territory' | 'covert' | 'papacy' | 'matrix' | 'envoys';

export const DiplomacyModal: React.FC<DiplomacyModalProps> = ({
  state,
  initialPartnerId,
  onClose,
  onMutate,
}) => {
  const playerId = state.playerFactionId;
  const otherFactions = useMemo(
    () =>
      (Object.keys(state.factions) as FactionId[]).filter(
        (id) => id !== 'rebels' && id !== playerId && !state.factions[id].isEliminated
      ),
    [state.factions, playerId]
  );

  const [partnerId, setPartnerId] = useState<FactionId>(
    initialPartnerId && initialPartnerId !== 'rebels' && initialPartnerId !== playerId && !state.factions[initialPartnerId].isEliminated
      ? initialPartnerId
      : otherFactions[0] ?? 'france'
  );
  const [tab, setTab] = useState<ModalTab>(
    state.envoys.length > 0 && !initialPartnerId ? 'envoys' : initialPartnerId ? 'treaty' : 'quick'
  );
  const [quickFilter, setQuickFilter] = useState<QuickDealFilter>('buy_city');
  const [deal, setDeal] = useState<DiplomaticDeal>(() => createEmptyDeal(playerId, partnerId));
  const [marriageCharId, setMarriageCharId] = useState<string>('');
  const [discordTarget, setDiscordTarget] = useState<FactionId>(otherFactions[1] ?? 'hre');
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);

  const switchPartner = (fid: FactionId) => {
    sound.playClick();
    setPartnerId(fid);
    setDeal(createEmptyDeal(playerId, fid));
    setFeedback(null);
  };

  const player = state.factions[playerId];
  const partner = state.factions[partnerId];
  const rel = getRelation(state, playerId, partnerId);
  const evaluation = evaluateDeal(state, deal);
  const clauses = getAvailableClauses(state, playerId, partnerId);
  const myCities = getFactionSettlements(state, playerId);
  const theirCities = getFactionSettlements(state, partnerId);
  const attitudeFactors = getAttitudeBreakdown(state, playerId, partnerId);

  const credTier = getCredibilityTier(player.trustworthiness);
  const playerFood = getFactionFoodBalance(state, playerId);
  const partnerFood = getFactionFoodBalance(state, partnerId);
  const quickOffers = useMemo(
    () => (tab === 'quick' ? getQuickDeals(state, playerId, quickFilter) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab, quickFilter, state.settlements.length, state.relations.length, state.season, player.gold, player.food, playerId]
  );

  const toggleClause = (
    kind: Parameters<typeof buildClauseObject>[0],
    label: string,
    settlementId?: string,
    targetFactionId?: FactionId
  ) => {
    sound.playClick();
    const cl = buildClauseObject(
      kind,
      label,
      settlementId,
      targetFactionId,
      kind === 'marriage' && marriageCharId ? marriageCharId : undefined
    );
    setDeal((prev) => ({
      ...prev,
      clauses: prev.clauses.some((c) => c.id === cl.id)
        ? prev.clauses.filter((c) => c.id !== cl.id)
        : [...prev.clauses, cl],
    }));
    setFeedback(null);
  };

  const handlePropose = () => {
    if (
      deal.clauses.length === 0 &&
      deal.offerGold === 0 &&
      deal.offerFood === 0 &&
      deal.offerTribute === 0 &&
      (deal.offerFoodPerTurn ?? 0) === 0
    ) {
      setFeedback({ text: 'Add a treaty clause, territory, hostage, grain, or purse first.', ok: false });
      return;
    }
    const res = executeDeal(state, deal);
    if (res.accepted) {
      sound.playSeal();
      setDeal(createEmptyDeal(playerId, partnerId));
    } else sound.playReject();
    setFeedback({ text: res.message, ok: res.accepted });
    onMutate(res.message);
  };

  const respondEnvoy = (envoy: PendingEnvoy, accept: boolean) => {
    state.envoys = state.envoys.filter((e) => e.id !== envoy.id);
    if (accept) {
      const res = executeDeal(state, { ...envoy.deal, isUltimatum: false }, true);
      sound.playSeal();
      setFeedback({ text: res.message, ok: true });
      onMutate(res.message);
    } else {
      sound.playReject();
      onMutate();
    }
  };

  const meterPct = Math.max(0, Math.min(100, 50 + evaluation.score * 0.85));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/76 backdrop-blur-sm p-0 sm:p-4">
      <div className="flex flex-col w-full max-w-6xl h-[95dvh] sm:h-[90dvh] bg-[#191511] border border-[#c49e5c]/45 rounded-t-xl sm:rounded-lg overflow-hidden shadow-2xl">
        {/* Top Chancery Header */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#120f0c] border-b border-[#c49e5c]/30 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Handshake className="w-5 h-5 text-[#d8b054] shrink-0" />
            <h2 className="font-display text-sm sm:text-base font-bold text-[#f7efde] truncate">
              Imperial Chancery
            </h2>
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-bold border border-black/30 shrink-0"
              style={{ color: credTier.color, backgroundColor: 'rgba(255,255,255,0.06)' }}
              title={credTier.note}
            >
              {credTier.label} ({player.trustworthiness})
            </span>
            <span className="hidden md:inline text-[11px] text-[#cbbda2] tabular-nums truncate">
              Gold {Math.round(player.gold)}g · Food{' '}
              <span style={{ color: playerFood.statusColor }} className="font-bold">
                {playerFood.net >= 0 ? '+' : ''}{playerFood.net}/t ({playerFood.statusLabel})
              </span>{' '}
              · Chiv {player.chivalry} · Dread {player.dread}
              {player.religion === 'catholic' ? ` · Pope ${player.popeFavor}` : ''}
            </span>
          </div>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded text-[#d6c9b0] hover:bg-[#2a221b]">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 15+ Factions Scroll Strip */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#15120e] border-b border-[#c49e5c]/20 overflow-x-auto scroll-medieval shrink-0">
          {otherFactions.map((fid) => {
            const f = state.factions[fid];
            const r = getRelation(state, playerId, fid);
            const active = partnerId === fid && tab !== 'quick' && tab !== 'envoys' && tab !== 'matrix' && tab !== 'papacy';
            const war = r?.status === 'war';
            const fFood = getFactionFoodBalance(state, fid);
            return (
              <button
                key={fid}
                onClick={() => {
                  switchPartner(fid);
                  if (tab === 'quick' || tab === 'envoys' || tab === 'matrix' || tab === 'papacy') setTab('treaty');
                }}
                className={`flex items-center gap-1.5 px-2 py-1 rounded border shrink-0 min-h-[40px] ${
                  active ? 'bg-[#2d251c] border-[#d8b054]' : 'bg-[#1e1913] border-[#c49e5c]/18 hover:border-[#c49e5c]/45'
                }`}
              >
                <span className="w-2.5 h-6 rounded-[1px] shrink-0" style={{ backgroundColor: f.color }} />
                <div className="text-left leading-tight">
                  <div className="text-[11px] font-bold text-[#f4ebda] flex items-center gap-1">
                    {f.shortName}
                    {(fFood.status === 'famine' || fFood.status === 'deficit') && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: fFood.statusColor }}
                        title={`Food Balance: ${fFood.net >= 0 ? '+' : ''}${fFood.net}/t (${fFood.statusLabel})`}
                      />
                    )}
                  </div>
                  <div className="text-[9.5px] tabular-nums" style={{ color: war ? '#f08080' : f.excommunicated ? '#e0a94b' : (r?.attitude ?? 0) >= 20 ? '#89cfa2' : '#c0b29a' }}>
                    {war ? 'War' : f.vassalOf === playerId ? 'Vassal' : `${(r?.attitude ?? 0) >= 0 ? '+' : ''}${r?.attitude ?? 0}`}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-3 py-1.5 bg-[#14100d] border-b border-[#c49e5c]/20 shrink-0 overflow-x-auto">
          {(
            [
              ['quick', 'Quick Deals'],
              ['treaty', 'Treaties'],
              ['territory', 'Territory'],
              ['covert', 'Espionage'],
              ['matrix', 'Power Blocs'],
              ['papacy', 'Papal Curia'],
              ['envoys', `Envoys (${state.envoys.length})`],
            ] as Array<[ModalTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap min-h-[34px] ${
                tab === id ? 'bg-[#362b1f] text-[#f5d78c] border border-[#c49e5c]/45' : 'text-[#bcae96] hover:text-[#f2e8d4]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Main Content */}
        <div className="flex-1 overflow-y-auto scroll-medieval p-3 sm:p-4">
          {tab === 'quick' && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    ['buy_city', 'Buy Cities'],
                    ['trade', 'Trade Charters'],
                    ['buy_grain', 'Buy Grain'],
                    ['sell_grain', 'Sell Grain'],
                    ['vassal', 'Vassalize'],
                    ['confederate', 'Unify / Confederate'],
                    ['ally', 'Alliances'],
                    ['coalition', 'Coalitions'],
                    ['peace', 'Peace'],
                  ] as Array<[QuickDealFilter, string]>
                ).map(([fid, label]) => (
                  <button
                    key={fid}
                    onClick={() => { sound.playClick(); setQuickFilter(fid); }}
                    className={`px-3 py-1.5 rounded text-[11px] font-bold border min-h-[34px] ${
                      quickFilter === fid
                        ? 'bg-[#b88934] border-[#f0cb72] text-[#140f08]'
                        : 'bg-[#211b15] border-[#c49e5c]/25 text-[#dfd2b8] hover:border-[#c49e5c]/55'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {feedback && (
                <div className={`px-3 py-2 rounded text-xs font-semibold ${feedback.ok ? 'bg-[#1c3d2d] text-[#9de0b5] border border-[#2f7d5b]' : 'bg-[#461d1d] text-[#f4b0ad] border border-[#9e2a2b]'}`}>
                  {feedback.text}
                </div>
              )}
              {quickOffers.length === 0 ? (
                <div className="text-center py-10 text-xs text-[#b9ab92] font-serif-body">
                  No qualifying offers under this filter right now.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {quickOffers.map((off) => {
                    const pf = state.factions[off.partnerId];
                    const ready = Boolean(off.balancedDeal);
                    return (
                      <div key={off.id} className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25">
                        <span className="w-2.5 h-10 rounded-[2px] shrink-0" style={{ backgroundColor: pf.color }} />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-[#f5ecd9] truncate">{off.label}</div>
                          <div className="text-[10px] text-[#b9ab92] truncate">{off.sublabel}</div>
                          <div className="text-[10px] font-bold tabular-nums mt-0.5" style={{ color: ready ? '#89cfa2' : '#d89b78' }}>
                            {off.valueHint}
                          </div>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          {off.balancedDeal && (
                            <button
                              onClick={() => {
                                const res = executeDeal(state, off.balancedDeal!);
                                if (res.accepted) sound.playSeal(); else sound.playReject();
                                setFeedback({ text: res.message, ok: res.accepted });
                                onMutate(res.message);
                              }}
                              className="px-2.5 py-1.5 rounded bg-[#2f7d5b] hover:bg-[#38946c] text-white text-[10.5px] font-bold min-h-[34px]"
                            >
                              Seal
                            </button>
                          )}
                          <button
                            onClick={() => {
                              sound.playClick();
                              setPartnerId(off.partnerId);
                              setDeal(off.balancedDeal ?? off.deal);
                              setTab(quickFilter === 'buy_city' ? 'territory' : 'treaty');
                            }}
                            className="px-2.5 py-1.5 rounded bg-[#2d251c] border border-[#c49e5c]/40 text-[#f3d78a] text-[10.5px] font-semibold min-h-[34px]"
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'matrix' && (
            <div className="space-y-4">
              {/* Active Coalitions & Vassal Chains */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                  <h4 className="font-display text-xs font-bold text-[#d8b054]">Coalitions &amp; Vassal Chains</h4>
                  {state.coalitions.length === 0 && !Object.values(state.factions).some((f) => f.vassalOf && !f.isEliminated) && (
                    <div className="text-[11px] text-[#b9ab92]">No grand coalitions or vassal blocs formed yet.</div>
                  )}
                  {state.coalitions.map((c) => (
                    <div key={c.id} className="text-[11px] bg-[#1a1510] px-2.5 py-1.5 rounded border border-[#c49e5c]/20">
                      <span className="font-bold text-[#f5d78c]">{c.name}: </span>
                      <span className="text-[#dfd2b8]">{c.members.map((id) => state.factions[id]?.shortName).join(', ')}</span>
                    </div>
                  ))}
                  {Object.values(state.factions).filter((f) => f.vassalOf && !f.isEliminated).map((vf) => (
                    <div key={vf.id} className="text-[11px] flex justify-between bg-[#1a1510] px-2.5 py-1.5 rounded border border-[#c49e5c]/15">
                      <span className="text-[#f5ecd9] font-semibold">{vf.shortName}</span>
                      <span className="text-[#89cfa2]">Vassal of {state.factions[vf.vassalOf!]?.shortName}</span>
                    </div>
                  ))}
                </div>
                <div className="p-3 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                  <h4 className="font-display text-xs font-bold text-[#f08080]">Active Wars (Broker Peace)</h4>
                  {(() => {
                    const wars = state.relations.filter((r) => r.status === 'war' && !state.factions[r.a].isEliminated && !state.factions[r.b].isEliminated).slice(0, 8);
                    if (wars.length === 0) return <div className="text-[11px] text-[#89cfa2]">Christendom &amp; the Levant are at peace.</div>;
                    return wars.map((r) => {
                      const fa = state.factions[r.a];
                      const fb = state.factions[r.b];
                      const canBroker = r.a !== playerId && r.b !== playerId;
                      return (
                        <div key={`${r.a}_${r.b}`} className="flex items-center justify-between gap-2 text-[11px] bg-[#1a1510] px-2.5 py-1.5 rounded border border-[#9e2a2b]/30">
                          <span className="text-[#f5ecd9] truncate">{fa.shortName} vs {fb.shortName}</span>
                          {canBroker ? (
                            <button
                              onClick={() => {
                                const d = createEmptyDeal(playerId, r.a);
                                d.clauses.push(buildClauseObject('broker_peace', `Broker Peace w/ ${fb.shortName}`, undefined, r.b));
                                setPartnerId(r.a);
                                setDeal(makeDealWork(state, d) ?? d);
                                setTab('treaty');
                              }}
                              className="px-2 py-0.5 rounded bg-[#2f7d5b] text-white text-[10px] font-bold shrink-0"
                            >
                              Broker
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                const opp = r.a === playerId ? r.b : r.a;
                                setPartnerId(opp);
                                const d = createEmptyDeal(playerId, opp);
                                d.clauses.push(buildClauseObject('peace', 'Peace Treaty'));
                                setDeal(makeDealWork(state, d) ?? d);
                                setTab('treaty');
                              }}
                              className="px-2 py-0.5 rounded bg-[#6b4f1d] text-[#fef3c7] text-[10px] font-bold shrink-0"
                            >
                              Peace
                            </button>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums border-collapse">
                <thead>
                  <tr className="border-b border-[#c49e5c]/30 text-[#d8b054] font-display text-left">
                    <th className="py-2 pr-3">Realm</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 px-2">Attitude</th>
                    <th className="py-2 px-2">Trade</th>
                    <th className="py-2 px-2">Alliance</th>
                    <th className="py-2 px-2">Vassal</th>
                    <th className="py-2 pl-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#c49e5c]/12">
                  {otherFactions.map((fid) => {
                    const f = state.factions[fid];
                    const r = getRelation(state, playerId, fid);
                    const trS = getQuickDealScore(state, playerId, fid, 'trade');
                    const alS = getQuickDealScore(state, playerId, fid, 'defensive_ally');
                    const vaS = getQuickDealScore(state, playerId, fid, 'make_vassal');
                    return (
                      <tr key={fid} className="hover:bg-[#241d17]">
                        <td className="py-2 pr-3 font-semibold text-[#f5ecd9] whitespace-nowrap">
                          <span className="inline-block w-2 h-2 mr-1.5" style={{ backgroundColor: f.color }} />
                          {f.name}
                        </td>
                        <td className="py-2 px-2 text-[#cbbda2] capitalize">{r?.status.replace('_', ' ')}</td>
                        <td className="py-2 px-2 font-bold" style={{ color: (r?.attitude ?? 0) >= 15 ? '#89cfa2' : (r?.attitude ?? 0) <= -15 ? '#f08080' : '#d8cbb2' }}>
                          {(r?.attitude ?? 0) >= 0 ? '+' : ''}{r?.attitude ?? 0}
                        </td>
                        <td className="py-2 px-2" style={{ color: r?.tradeAgreement ? '#d8b054' : trS >= 0 ? '#89cfa2' : '#f08080' }}>
                          {r?.tradeAgreement ? 'Active' : trS >= 0 ? `+${trS}` : trS}
                        </td>
                        <td className="py-2 px-2" style={{ color: alS >= 0 ? '#89cfa2' : '#d49a96' }}>{alS >= 0 ? `+${alS}` : alS}</td>
                        <td className="py-2 px-2" style={{ color: vaS >= 0 ? '#89cfa2' : '#a89a82' }}>{vaS >= 0 ? `+${vaS}` : vaS}</td>
                        <td className="py-2 pl-2">
                          <button
                            onClick={() => { switchPartner(fid); setTab('treaty'); }}
                            className="px-2.5 py-1 rounded bg-[#2d251c] border border-[#c49e5c]/40 text-[#f3d78a] font-semibold"
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {tab === 'papacy' && (() => {
            const papacy = ensurePapacyState(state);
            const popeFaction = state.factions[papacy.popeFactionId];
            const preferati = getPreferati(state);
            const myCardinals = papacy.cardinals.filter((c) => c.factionId === playerId);
            const crusadeTarget = state.crusadeTargetId
              ? state.settlements.find((s) => s.id === state.crusadeTargetId)
              : undefined;
            const crusadeTurnsLeft = state.crusade
              ? Math.max(0, state.crusade.expiresTurn - (state.turnNumber ?? 1))
              : 0;
            const eligibleArmies = state.armies.filter(
              (a) => a.ownerId === playerId && !a.inBattleId && !a.isCrusading && a.regiments.length >= 4
            );
            const sortedCardinals = [...papacy.cardinals].sort(
              (a, b) => Number(b.isPreferati) - Number(a.isPreferati) || b.piety - a.piety || b.age - a.age
            );
            return (
              <div className="max-w-4xl mx-auto space-y-4">
                {/* Sitting Pope Header */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-lg bg-[#231d17] border border-[#d8b054]/45">
                  <img
                    src={state.factions.papal.portraitUrl}
                    alt={papacy.currentPopeName}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded object-cover object-top border-2 border-[#d8b054]/70 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-bold text-[#f7efde]">
                        {papacy.currentPopeName}
                      </h3>
                      <span className="px-2 py-0.5 rounded bg-[#14100c] border border-[#d8b054]/45 text-[10px] font-bold text-[#f0cb72]">
                        {getPapalDispositionLabel(papacy.popeDisposition)}
                      </span>
                    </div>
                    <p className="text-xs text-[#cbbda2] mt-0.5 font-serif-body">
                      Origin: <strong className="text-[#f5ecd9]">{popeFaction?.name ?? 'Papal States'}</strong> · Age {papacy.popeAge} · Reigned since {papacy.popeReignStartYear} AD
                    </p>
                    <p className="text-xs text-[#cbbda2] mt-0.5 tabular-nums">
                      {player.religion === 'catholic' ? (
                        <>
                          Papal Favor: <strong className={player.popeFavor >= 60 ? 'text-[#89cfa2]' : player.popeFavor >= 35 ? 'text-[#f0cb72]' : 'text-[#f08080]'}>{player.popeFavor}/100</strong>
                          {' '}· Your Cardinals: <strong className="text-[#f5d78c]">{myCardinals.length}/12</strong>
                          {' '}· Status: <strong className={player.excommunicated ? 'text-[#f08080]' : 'text-[#89cfa2]'}>{player.excommunicated ? 'EXCOMMUNICATED' : 'In Good Standing'}</strong>
                        </>
                      ) : (
                        'Non-Catholic realm — Rome watches your borders closely.'
                      )}
                    </p>
                  </div>
                </div>

                {/* Pending Conclave Voting Banner */}
                {papacy.pendingConclave && player.religion === 'catholic' && !player.excommunicated && (
                  <div className="p-3.5 rounded-lg bg-[#2e2414] border-2 border-[#e5c26b] space-y-2.5">
                    <div className="font-display text-sm font-bold text-[#fde68a] flex items-center gap-2">
                      <Crown className="w-4 h-4" /> Papal Conclave Open — Cast Your Royal Vote!
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(papacy.conclaveCandidates ?? preferati).map((cand) => {
                        const fac = state.factions[cand.factionId];
                        return (
                          <button
                            key={cand.id}
                            onClick={() => {
                              const r = castPapalVote(state, cand.id);
                              if (r.ok) sound.playFanfare(); else sound.playReject();
                              setFeedback({ text: r.message, ok: r.ok });
                              onMutate(r.message);
                            }}
                            className="p-2.5 rounded bg-[#1b150e] hover:bg-[#2a2015] border border-[#d8b054]/50 text-left"
                          >
                            <div className="text-xs font-bold text-[#f7efde]">{cand.name}</div>
                            <div className="text-[10.5px] text-[#cbbda2]">
                              {fac?.shortName ?? cand.factionId} · Piety {cand.piety}/10 · Age {cand.age}
                            </div>
                            <div className="text-[10px] font-bold text-[#89cfa2] mt-1">Endorse →</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Active Crusade Panel */}
                {crusadeTarget && state.crusade && (
                  <div className="p-3.5 rounded-lg bg-[#2d1b18] border border-[#e5c26b]/65 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-display text-sm font-bold text-[#fde68a] flex items-center gap-1.5">
                        <Swords className="w-4 h-4 text-[#f59e0b]" /> Active Crusade: {crusadeTarget.name}
                      </h4>
                      <span className="text-[10.5px] font-bold text-[#f0cb72] tabular-nums">
                        {crusadeTurnsLeft} turn{crusadeTurnsLeft === 1 ? '' : 's'} left · +{state.crusade.rewardGold.toLocaleString()}g spoils
                      </span>
                    </div>
                    <p className="text-[11px] text-[#e0cdb2]">
                      Held by <strong>{state.factions[crusadeTarget.ownerId].name}</strong>. Crusader armies get <strong>+40% Movement</strong>, <strong>Free Gold Upkeep</strong>, and up to <strong>2 free Zealot regiments</strong>!
                    </p>
                    {player.religion === 'catholic' && !player.excommunicated && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {eligibleArmies.length > 0 ? (
                          eligibleArmies.map((arm) => (
                            <button
                              key={arm.id}
                              onClick={() => {
                                const r = joinCrusadeWithArmy(state, arm.id);
                                if (r.ok) sound.playWarHorn(); else sound.playReject();
                                setFeedback({ text: r.message, ok: r.ok });
                                onMutate(r.message);
                              }}
                              className="px-2.5 py-1.5 rounded bg-[#4f2121] hover:bg-[#692b2b] border border-[#e5c26b]/55 text-xs font-bold text-[#fef3c7]"
                            >
                              Take the Cross: {arm.name} ({arm.regiments.length} reg)
                            </button>
                          ))
                        ) : (
                          <span className="text-[11px] text-[#cbbda2]">
                            {state.armies.some((a) => a.ownerId === playerId && a.isCrusading)
                              ? 'Your Crusader host marches under the Cross! Lead it to the target.'
                              : 'Muster an army with 4+ regiments to Take the Cross.'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Papal Missions */}
                {player.religion === 'catholic' && papacy.papalMissions.length > 0 && (
                  <div className="space-y-1.5">
                    {papacy.papalMissions.map((m) => (
                      <div key={m.id} className="p-3 rounded-lg bg-[#1d221c] border border-[#89cfa2]/35 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#d9f5e1]">{m.title}</div>
                          <div className="text-[10.5px] text-[#b4ccb9]">{m.description}</div>
                        </div>
                        <div className="text-[10.5px] font-bold text-[#f0cb72] tabular-nums shrink-0">
                          +{m.rewardGold}g · +{m.rewardFavor} Favor · T{m.deadlineTurn}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Papal Actions (Excommunicate / Call Crusade / Reconcile) */}
                {player.religion === 'catholic' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                      <h4 className="font-display text-xs font-bold text-[#d8b054] flex items-center gap-1.5">
                        <Crown className="w-4 h-4" /> Excommunicate Rival Catholic
                      </h4>
                      <p className="text-[11px] text-[#b9ab92]">Costs 450g &amp; 55 Favor. Strips legitimacy so neighbors attack without dishonor.</p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {otherFactions.filter((id) => state.factions[id].religion === 'catholic' && !state.factions[id].excommunicated).map((fid) => (
                          <button
                            key={fid}
                            onClick={() => {
                              const r = requestPapalAction(state, playerId, 'excommunicate', fid);
                              if (r.ok) sound.playSeal(); else sound.playReject();
                              setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                            }}
                            className="px-2.5 py-1.5 rounded bg-[#4f2020] hover:bg-[#662929] text-xs text-[#fae8e8] font-semibold"
                          >
                            {state.factions[fid].shortName}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                      <h4 className="font-display text-xs font-bold text-[#d8b054]">
                        Call Crusade (600g · 60 Favor{papacy.crusadeCooldownTurns > 0 ? ` · CD ${papacy.crusadeCooldownTurns}T` : ''})
                      </h4>
                      <p className="text-[11px] text-[#b9ab92]">Rallies Christendom toward a strategic city. Capturing it yields +2,500g, 100 Favor &amp; +2 XP.</p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {CRUSADE_CANDIDATE_IDS.map((cid) => {
                          const c = state.settlements.find((s) => s.id === cid);
                          if (!c || (state.factions[c.ownerId].religion === 'catholic' && !state.factions[c.ownerId].excommunicated)) return null;
                          return (
                            <button
                              key={cid}
                              disabled={Boolean(state.crusadeTargetId) || papacy.crusadeCooldownTurns > 0}
                              onClick={() => {
                                const r = proclaimCrusade(state, playerId, cid);
                                if (r.ok) sound.playWarHorn(); else sound.playReject();
                                setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                              }}
                              className="px-2.5 py-1.5 rounded bg-[#3b2e19] hover:bg-[#4d3c20] disabled:opacity-40 border border-[#c49e5c]/40 text-xs text-[#f5d78c] font-semibold"
                            >
                              {c.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {player.excommunicated && (
                      <button
                        onClick={() => {
                          const r = requestPapalAction(state, playerId, 'reconcile', playerId);
                          if (r.ok) sound.playSeal(); else sound.playReject();
                          setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                        }}
                        className="sm:col-span-2 py-2.5 rounded-lg bg-[#2f7d5b] text-white text-xs font-bold"
                      >
                        Pay Penance (500g) &amp; Lift Excommunication
                      </button>
                    )}
                  </div>
                )}

                {/* College of Cardinals (12 Seats) */}
                <div className="p-3.5 rounded-lg bg-[#1d1813] border border-[#c49e5c]/30 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-display text-xs font-bold text-[#f5d78c]">
                      College of Cardinals ({papacy.cardinals.length}/12 Seats) · Preferati Highlighted
                    </h4>
                    {papacy.lastElection && (
                      <span className="text-[10.5px] text-[#cbbda2]">
                        Last Conclave ({papacy.lastElection.year} AD): {papacy.lastElection.popeName} ({state.factions[papacy.lastElection.popeFactionId]?.shortName})
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 max-h-56 overflow-y-auto scroll-medieval">
                    {sortedCardinals.map((c) => {
                      const fac = state.factions[c.factionId];
                      return (
                        <div
                          key={c.id}
                          className={`px-2.5 py-1.5 rounded border flex items-center justify-between gap-2 text-[11px] ${
                            c.isPreferati
                              ? 'bg-[#2e2516] border-[#e5c26b]/65'
                              : c.factionId === playerId
                              ? 'bg-[#1f2920] border-[#89cfa2]/40'
                              : 'bg-[#16120e] border-[#c49e5c]/18'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-[1px] shrink-0" style={{ backgroundColor: fac?.color ?? '#d8b054' }} />
                              <span className="font-semibold text-[#f5ecd9] truncate">{c.name}</span>
                            </div>
                            <div className="text-[9.5px] text-[#b9ab92]">
                              {fac?.shortName ?? c.factionId}{c.isPreferati ? ' · Preferato' : ''}
                            </div>
                          </div>
                          <div className="text-right tabular-nums shrink-0 text-[10px] text-[#f0cb72]">
                            P{c.piety} · {c.age}y
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {feedback && (
                  <div className={`px-3 py-2 rounded text-xs font-semibold ${feedback.ok ? 'bg-[#1c3d2d] text-[#9de0b5]' : 'bg-[#461d1d] text-[#f4b0ad]'}`}>
                    {feedback.text}
                  </div>
                )}
              </div>
            );
          })()}

          {tab === 'envoys' && (
            <div className="max-w-2xl mx-auto space-y-3">
              {state.envoys.length === 0 ? (
                <div className="text-center py-12 text-[#b9ab92] font-serif-body">No envoys currently await audience.</div>
              ) : (
                state.envoys.map((env) => {
                  const s = state.factions[env.fromId];
                  return (
                    <div key={env.id} className="flex gap-3 p-4 rounded-lg bg-[#241d17] border border-[#c49e5c]/35">
                      <img src={s.portraitUrl} alt={s.rulerName} referrerPolicy="no-referrer" className="w-14 h-14 rounded object-cover object-top border border-[#c49e5c]/45 shrink-0" />
                      <div className="flex-1">
                        <div className="font-display text-sm font-bold text-[#f7efde]">{s.rulerName} · {s.shortName}</div>
                        <p className="text-xs text-[#dfd2b8] font-serif-body mt-1">“{env.message}”</p>
                        <div className="mt-3 flex gap-2">
                          <button onClick={() => respondEnvoy(env, true)} className="px-4 py-1.5 rounded bg-[#2f7d5b] text-white text-xs font-bold">Accept</button>
                          <button onClick={() => respondEnvoy(env, false)} className="px-4 py-1.5 rounded bg-[#362c22] text-[#dfd2b8] text-xs font-semibold">Decline</button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {(tab === 'treaty' || tab === 'territory' || tab === 'covert') && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left Partner Dossier & Deal Balance */}
              <div className="lg:col-span-4 space-y-3">
                <div className="p-3.5 rounded-lg bg-[#231d17] border border-[#c49e5c]/30">
                  <div className="flex items-center gap-3">
                    <img src={partner.portraitUrl} alt={partner.rulerName} referrerPolicy="no-referrer" className="w-16 h-16 rounded object-cover object-top border border-[#c49e5c]/50 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-display text-sm font-bold text-[#f7efde] truncate">{partner.rulerName}</div>
                      <div className="text-xs text-[#cbbda2] truncate">{partner.name}</div>
                      <div className="text-[10.5px] text-[#d8b054] mt-0.5 capitalize">{partner.religion} · {partner.personality}</div>
                      <div className="text-[10.5px] text-[#b9ab92] tabular-nums">
                        Power {getFactionMilitaryPower(state, partnerId)} · {theirCities.length} holdings
                      </div>
                      <div className="text-[10.5px] tabular-nums mt-0.5 flex items-center gap-1.5">
                        <span className="text-[#b9ab92]">Food</span>
                        <span style={{ color: partnerFood.statusColor }} className="font-bold">
                          {partnerFood.net >= 0 ? '+' : ''}{partnerFood.net}/t · {partnerFood.statusLabel}
                        </span>
                      </div>
                      {rel?.foodTributeFrom && (rel.foodTributeRemaining ?? 0) > 0 && (rel.foodTributeAmount ?? 0) > 0 && (
                        <div className="text-[10px] tabular-nums mt-0.5 text-[#89cfa2]">
                          {rel.foodTributeFrom === playerId
                            ? `Active: You send ${rel.foodTributeAmount}/t (${rel.foodTributeRemaining}t left)`
                            : `Active: Receiving +${rel.foodTributeAmount}/t (${rel.foodTributeRemaining}t left)`}
                        </div>
                      )}
                      {(!rel?.foodTributeFrom || (rel.foodTributeRemaining ?? 0) <= 0) && (partnerFood.status === 'famine' || partnerFood.status === 'deficit') && (
                        <div className="text-[10px] mt-0.5 text-[#f0b95a]">
                          High leverage: Offer Food/turn for treaties or cities
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="mt-2.5 text-[10.5px] text-[#d6c7aa] font-serif-body italic border-t border-[#c49e5c]/15 pt-2">
                    “{getPersonalityHint(partner.personality)}”
                  </div>
                  {(() => {
                    const myPow = Math.max(1, getFactionMilitaryPower(state, playerId));
                    const thPow = Math.max(1, getFactionMilitaryPower(state, partnerId));
                    const myPct = Math.round((myPow / (myPow + thPow)) * 100);
                    return (
                      <div className="mt-2">
                        <div className="flex justify-between text-[9.5px] text-[#b8aa90] tabular-nums mb-0.5">
                          <span>You {myPow}</span>
                          <span>Balance of Power</span>
                          <span>{thPow} {partner.shortName}</span>
                        </div>
                        <div className="h-1.5 rounded bg-[#14100d] overflow-hidden flex">
                          <div className="h-full" style={{ width: `${myPct}%`, backgroundColor: player.color }} />
                          <div className="h-full flex-1" style={{ backgroundColor: partner.color }} />
                        </div>
                      </div>
                    );
                  })()}
                  {rel?.lastActionNote && (
                    <div className="mt-2 text-[10px] text-[#cbbda2] bg-[#19140f] px-2 py-1 rounded border border-[#c49e5c]/15">
                      Ledger: {rel.lastActionNote}
                    </div>
                  )}
                  {!isAtWar(state, playerId, partnerId) && (
                    <button
                      onClick={() => {
                        sound.playWarHorn();
                        declareWarDirect(state, playerId, partnerId, 'royal decree');
                        onMutate(`War declared on ${partner.name}`);
                      }}
                      className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 rounded bg-[#6b2021] hover:bg-[#822628] text-[#fdecec] text-xs font-bold"
                    >
                      <Swords className="w-3.5 h-3.5" /> Declare War
                    </button>
                  )}
                </div>

                {/* Parchment Deal Valuation */}
                {tab !== 'covert' && (
                  <div className="p-3.5 rounded-lg bg-[#eee1c7] text-[#261e14] border border-[#a87e2d]">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="font-display flex items-center gap-1"><Scale className="w-3.5 h-3.5" /> Deal Balance</span>
                      <span className="tabular-nums" style={{ color: evaluation.verdict === 'accept' ? '#1f6a45' : evaluation.verdict === 'close' ? '#916010' : '#8f2425' }}>
                        {evaluation.score >= 0 ? '+' : ''}{evaluation.score.toFixed(1)}
                      </span>
                    </div>
                    <div className="relative h-2 mt-1.5 rounded bg-[#cfc0a2] overflow-hidden">
                      <div className="h-full transition-all" style={{ width: `${meterPct}%`, backgroundColor: evaluation.verdict === 'accept' ? '#2b7a56' : evaluation.verdict === 'close' ? '#bf8324' : '#9c2829' }} />
                      <div className="absolute inset-y-0 left-1/2 w-0.5 bg-[#241c13]" />
                    </div>
                    <p className="mt-1.5 text-[11px] font-serif-body text-[#3b2f21]">{evaluation.summaryText}</p>
                    <div className="mt-2 pt-1.5 border-t border-[#c7b38d] max-h-32 overflow-y-auto space-y-0.5 text-[10.5px] tabular-nums">
                      {evaluation.factors.map((f, i) => (
                        <div key={i} className="flex justify-between gap-2">
                          <span className="truncate">{f.label}</span>
                          <span className="font-bold shrink-0" style={{ color: f.value >= 0 ? '#1f6a45' : '#8f2425' }}>
                            {f.value >= 0 ? '+' : ''}{f.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-3 rounded-lg bg-[#221c16] border border-[#c49e5c]/20 text-[11px] space-y-1 max-h-36 overflow-y-auto tabular-nums">
                  <div className="font-display text-[#d8b054] font-bold mb-1">Attitude Modifiers</div>
                  {attitudeFactors.map((f, i) => (
                    <div key={i} className="flex justify-between">
                      <span className="text-[#cbbda2]">{f.label}</span>
                      <span className="font-bold" style={{ color: f.value >= 0 ? '#89cfa2' : '#f08080' }}>{f.value >= 0 ? '+' : ''}{f.value}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Workspace */}
              <div className="lg:col-span-8 space-y-3">
                {tab === 'treaty' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {clauses.map((cl) => {
                        const cid = `cl_${cl.kind}_${cl.settlementId || ''}_${cl.targetFactionId || ''}`;
                        const active = deal.clauses.some((c) => c.id === cid);
                        return (
                          <button
                            key={cid}
                            onClick={() => toggleClause(cl.kind, cl.label, cl.settlementId, cl.targetFactionId)}
                            className={`p-2.5 rounded border text-left ${active ? 'bg-[#3b2f1f] border-[#d8b054]' : 'bg-[#201a14] border-[#c49e5c]/20 hover:border-[#c49e5c]/45'}`}
                          >
                            <div className="flex justify-between items-center text-xs font-bold text-[#f5ecd9]">
                              <span>{cl.label}</span>
                              {cl.kind === 'trade' ? (
                                <span className="text-[10.5px] text-[#89cfa2] tabular-nums">+{estimateTradeValue(state, playerId, partnerId)}g/turn</span>
                              ) : (
                                active && <Check className="w-3.5 h-3.5 text-[#d8b054]" />
                              )}
                            </div>
                            <div className="text-[10.5px] text-[#b8aa90] mt-0.5">{cl.description}</div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Optional Dynasty Member selector for Royal Marriage */}
                    {player.family && player.family.some((c) => c.isAlive && !c.spouseName && c.role !== 'leader') && !rel?.marriageAlliance && (
                      <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg bg-[#221c16] border border-[#c49e5c]/20 text-[11px]">
                        <span className="text-[#d8b054] font-semibold">Royal Marriage Envoy:</span>
                        <select
                          value={marriageCharId}
                          onChange={(e) => setMarriageCharId(e.target.value)}
                          className="bg-[#18140f] border border-[#c49e5c]/35 rounded px-2 py-1 text-[11px] text-[#f4ebda]"
                        >
                          <option value="">Any Noble Scion</option>
                          {player.family
                            .filter((c) => c.isAlive && !c.spouseName && c.role !== 'leader')
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} ({c.role}, {c.age})
                              </option>
                            ))}
                        </select>
                      </div>
                    )}

                    <div className="p-3 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2.5 text-xs tabular-nums">
                      <div className="flex items-center justify-between">
                        <span className="font-display text-[11px] font-bold text-[#d8b054]">Gold &amp; Food Trade</span>
                        <div className="flex items-center gap-1 text-[10px]">
                          {[5, 10, 15].map((sNum) => (
                            <button
                              key={sNum}
                              onClick={() => setDeal({ ...deal, tributeSeasons: sNum })}
                              className={`px-2 py-0.5 rounded border ${
                                deal.tributeSeasons === sNum
                                  ? 'bg-[#b88934] border-[#f0cb72] text-[#140f08] font-bold'
                                  : 'bg-[#18140f] border-[#c49e5c]/25 text-[#d6c7aa]'
                              }`}
                            >
                              {sNum}T
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        <div>
                          <div className="flex justify-between mb-1"><span>Offer Gold</span><span className="text-[#f0cb72] font-bold">{deal.offerGold}g</span></div>
                          <input type="range" min={0} max={Math.max(100, Math.floor(player.gold / 10) * 10)} step={10} value={deal.offerGold} onChange={(e) => setDeal({ ...deal, offerGold: Number(e.target.value) })} className="w-full accent-[#c89c46]" />
                        </div>
                        <div>
                          <div className="flex justify-between mb-1"><span>Demand Gold</span><span className="text-[#89cfa2] font-bold">{deal.demandGold}g</span></div>
                          <input type="range" min={0} max={Math.max(100, Math.min(3000, Math.floor(partner.gold / 10) * 10))} step={10} value={deal.demandGold} onChange={(e) => setDeal({ ...deal, demandGold: Number(e.target.value) })} className="w-full accent-[#2f7d5b]" />
                        </div>
                        <div>
                          <div className="flex justify-between mb-1"><span>Gold / Turn</span><span className="text-[#f0cb72] font-bold">{deal.offerTribute > 0 ? `Pay ${deal.offerTribute}` : deal.demandTribute > 0 ? `Take ${deal.demandTribute}` : 'None'}</span></div>
                          <input type="range" min={-250} max={250} step={10} value={deal.offerTribute - deal.demandTribute} onChange={(e) => { const v = Number(e.target.value); setDeal({ ...deal, offerTribute: v > 0 ? v : 0, demandTribute: v < 0 ? -v : 0 }); }} className="w-full accent-[#c89c46]" />
                        </div>
                        <div>
                          <div className="flex justify-between mb-1"><span>Food / Turn</span><span className="text-[#f0cb72] font-bold">{(deal.offerFoodPerTurn ?? 0) > 0 ? `Give ${deal.offerFoodPerTurn}` : (deal.demandFoodPerTurn ?? 0) > 0 ? `Take ${deal.demandFoodPerTurn}` : 'None'}</span></div>
                          <input type="range" min={-80} max={80} step={5} value={(deal.offerFoodPerTurn ?? 0) - (deal.demandFoodPerTurn ?? 0)} onChange={(e) => { const v = Number(e.target.value); setDeal({ ...deal, offerFoodPerTurn: v > 0 ? v : 0, demandFoodPerTurn: v < 0 ? -v : 0 }); }} className="w-full accent-[#c89c46]" />
                          <div className="text-[9.5px] mt-0.5" style={{ color: partnerFood.statusColor }}>
                            You {playerFood.net >= 0 ? '+' : ''}{playerFood.net}/t · {partner.shortName} {partnerFood.net >= 0 ? '+' : ''}{partnerFood.net}/t (×{partnerFood.urgency.toFixed(2)})
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between mb-1">
                            <span>One-Time Grain</span>
                            <span className="text-[#f0cb72] font-bold">{deal.offerFood}</span>
                          </div>
                          <input type="range" min={0} max={Math.max(100, Math.floor(player.food / 25) * 25)} step={25} value={deal.offerFood} onChange={(e) => setDeal({ ...deal, offerFood: Number(e.target.value) })} className="w-full accent-[#c89c46]" />
                          <div className="text-[9.5px] text-[#b8aa90] mt-0.5">
                            Reserve: {playerFood.stock}
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between mb-1"><span>Demand Grain</span><span className="text-[#89cfa2] font-bold">{deal.demandFood}</span></div>
                          <input type="range" min={0} max={Math.max(100, Math.min(1200, Math.floor(partner.food / 25) * 25))} step={25} value={deal.demandFood} onChange={(e) => setDeal({ ...deal, demandFood: Number(e.target.value) })} className="w-full accent-[#2f7d5b]" />
                          <div className="text-[9.5px] text-[#b8aa90] mt-0.5">
                            Their reserve: {partnerFood.stock}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {tab === 'territory' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-1.5">
                      <h4 className="font-display text-xs font-bold text-[#d8b054]">Cede Your Cities</h4>
                      {myCities.map((s) => {
                        const cid = `cl_give_settlement_${s.id}_`;
                        const active = deal.clauses.some((c) => c.id === cid);
                        return (
                          <button key={s.id} disabled={myCities.length <= 1} onClick={() => toggleClause('give_settlement', `Cede ${s.name}`, s.id)} className={`w-full flex justify-between px-2.5 py-2 rounded border text-xs ${active ? 'bg-[#3b2f1f] border-[#d8b054]' : 'bg-[#1b1611] border-[#c49e5c]/20'}`}>
                            <span>{s.name}</span>
                            <span className="text-[#89cfa2] font-bold tabular-nums">+{estimateSettlementValue(state, s, partnerId)}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="p-3 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-1.5">
                      <h4 className="font-display text-xs font-bold text-[#d8b054]">Buy / Demand {partner.shortName} Cities</h4>
                      {theirCities.map((s) => {
                        const cid = `cl_demand_settlement_${s.id}_`;
                        const active = deal.clauses.some((c) => c.id === cid);
                        const isBorder = s.neighbors.some((nid) => state.settlements.find((ns) => ns.id === nid)?.ownerId === playerId);
                        return (
                          <div key={s.id} className="flex items-center gap-1.5">
                            <button onClick={() => toggleClause('demand_settlement', `Demand ${s.name}`, s.id)} className={`flex-1 flex justify-between items-center px-2.5 py-2 rounded border text-xs ${active ? 'bg-[#3b2f1f] border-[#d8b054]' : 'bg-[#1b1611] border-[#c49e5c]/20'}`}>
                              <span className="truncate">{s.name}{isBorder ? ' · Border' : ''}</span>
                              <span className="text-[#f08e8a] font-bold tabular-nums ml-2">-{Math.round(estimateSettlementValue(state, s, partnerId) * 1.2)}</span>
                            </button>
                            {!s.isCapital && theirCities.length > 1 && (
                              <button
                                onClick={() => {
                                  const bid = buildCityBuyDeal(state, playerId, partnerId, s.id);
                                  if (bid) {
                                    sound.playCoin();
                                    setDeal(bid);
                                    setFeedback({ text: `Loaded best peaceful offer for ${s.name}.`, ok: true });
                                  } else {
                                    sound.playReject();
                                    setFeedback({ text: `Need more gold, grain, or a city swap for ${s.name}.`, ok: false });
                                  }
                                }}
                                className="px-2 py-2 rounded bg-[#3b2e19] border border-[#c49e5c]/45 text-[10px] font-bold text-[#f5d78c] shrink-0"
                              >
                                Bid
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {tab === 'covert' && (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                      <h4 className="font-display text-xs font-bold text-[#d8b054] flex items-center gap-1.5">
                        <Coins className="w-4 h-4" /> Bribe Settlement Governor (or Incite Revolt)
                      </h4>
                      <div className="space-y-1.5">
                        {theirCities.map((s) => {
                          const bribeCost = Math.round(estimateSettlementValue(state, s, playerId) * 26);
                          return (
                            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded bg-[#1a1510] border border-[#c49e5c]/18 text-xs">
                              <div>
                                <span className="font-bold text-[#f4ebda]">{s.name}</span>
                                <span className="text-[#b8aa90] ml-2">Order {Math.round(s.publicOrder)}%</span>
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  disabled={s.isCapital}
                                  onClick={() => {
                                    const r = bribeSettlementGovernor(state, playerId, s.id);
                                    if (r.ok) sound.playCoin(); else sound.playReject();
                                    setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                                  }}
                                  className="px-2.5 py-1 rounded bg-[#614a1e] hover:bg-[#785c25] text-[#f7e2a8] font-bold disabled:opacity-35 tabular-nums"
                                >
                                  {s.isCapital ? 'Capital' : `Bribe ${bribeCost}g`}
                                </button>
                                <button
                                  onClick={() => {
                                    const r = sabotageSettlement(state, playerId, s.id);
                                    if (r.ok) sound.playBoulderHit(); else sound.playReject();
                                    setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                                  }}
                                  className="px-2.5 py-1 rounded bg-[#3b2c1d] hover:bg-[#523d28] text-[#f5d78c] font-bold border border-[#c49e5c]/30"
                                >
                                  Sabotage 350g
                                </button>
                                <button
                                  onClick={() => {
                                    const r = inciteRevolt(state, playerId, s.id);
                                    if (r.ok) sound.playWarHorn(); else sound.playReject();
                                    setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                                  }}
                                  className="px-2.5 py-1 rounded bg-[#592323] hover:bg-[#702c2c] text-[#f7dada] font-bold"
                                >
                                  Revolt 420g
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Grand Strategy Covert Ops: Assassinate General & Defect Entire Army */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                        <h4 className="font-display text-xs font-bold text-[#fca5a5]">Assassinate Field General (450g)</h4>
                        <p className="text-[10.5px] text-[#b8aa90]">Eliminate {partner.shortName}&apos;s leading commander to shatter field morale &amp; authority.</p>
                        <button
                          onClick={() => {
                            const r = assassinateGeneral(state, playerId, partnerId);
                            if (r.ok) sound.playSwordClash(); else sound.playReject();
                            setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                          }}
                          className="w-full py-2 rounded bg-[#5c1e1e] hover:bg-[#752626] text-[#ffe4e4] text-xs font-bold"
                        >
                          Dispatch Assassin
                        </button>
                      </div>
                      <div className="p-3.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                        <h4 className="font-display text-xs font-bold text-[#f5d78c]">Bribe Army to Defect</h4>
                        <p className="text-[10.5px] text-[#b8aa90]">Buy the loyalty of an entire {partner.shortName} field host to fight under your banner.</p>
                        <button
                          onClick={() => {
                            const r = bribeArmyToDefect(state, playerId, partnerId);
                            if (r.ok) sound.playCoin(); else sound.playReject();
                            setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                          }}
                          className="w-full py-2 rounded bg-[#6b501a] hover:bg-[#856421] text-[#fef3c7] text-xs font-bold"
                        >
                          Buy Commander&apos;s Loyalty
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-[#221c16] border border-[#c49e5c]/25 space-y-2">
                      <h4 className="font-display text-xs font-bold text-[#d8b054] flex items-center gap-1.5">
                        <UserX className="w-4 h-4" /> Sow Discord Between {partner.shortName} &amp; Rival (350g)
                      </h4>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={discordTarget}
                          onChange={(e) => setDiscordTarget(e.target.value as FactionId)}
                          className="bg-[#18140f] border border-[#c49e5c]/40 rounded px-2.5 py-1.5 text-xs text-[#f4ebda]"
                        >
                          {otherFactions.filter((id) => id !== partnerId).map((fid) => (
                            <option key={fid} value={fid}>{state.factions[fid].name}</option>
                          ))}
                        </select>
                        <button
                          onClick={() => {
                            const r = sowDiscord(state, playerId, partnerId, discordTarget);
                            if (r.ok) sound.playSeal(); else sound.playReject();
                            setFeedback({ text: r.message, ok: r.ok }); onMutate(r.message);
                          }}
                          className="px-3.5 py-1.5 rounded bg-[#4a2b1c] hover:bg-[#613825] border border-[#c49e5c]/40 text-xs font-bold text-[#f5d78c]"
                        >
                          Plant Forged Letters
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {feedback && (
                  <div className={`flex items-center gap-2 px-3 py-2 rounded text-xs font-semibold ${feedback.ok ? 'bg-[#1c3d2d] text-[#9de0b5] border border-[#2f7d5b]' : 'bg-[#461d1d] text-[#f4b0ad] border border-[#9e2a2b]'}`}>
                    {feedback.ok ? <Check className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                    <span>{feedback.text}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Proposal Footer */}
        {(tab === 'treaty' || tab === 'territory') && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#120f0c] border-t border-[#c49e5c]/30 shrink-0">
            <label className="flex items-center gap-2 text-xs text-[#e0d2b6] cursor-pointer">
              <input type="checkbox" checked={deal.isUltimatum} onChange={(e) => setDeal({ ...deal, isUltimatum: e.target.checked })} className="accent-[#9e2a2b] w-4 h-4" />
              <span className="inline-flex items-center gap-1 font-semibold">
                <ShieldAlert className="w-3.5 h-3.5 text-[#d96966]" /> Ultimatum ({evaluation.ultimatumSuccessChance}%)
              </span>
            </label>
            <div className="flex items-center gap-2 ml-auto">
              <button
                onClick={() => {
                  const bal = makeDealWork(state, deal);
                  if (bal) { sound.playCoin(); setDeal(bal); setFeedback({ text: 'Balanced to secure acceptance.', ok: true }); }
                  else { sound.playReject(); setFeedback({ text: 'Treasury insufficient for these demands.', ok: false }); }
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded bg-[#2d251c] border border-[#c49e5c]/45 text-[#f2d68a] text-xs font-bold"
              >
                <Sparkles className="w-3.5 h-3.5" /> Make This Work
              </button>
              <button
                onClick={handlePropose}
                className={`px-5 py-2 min-h-[42px] rounded text-xs font-bold ${
                  deal.isUltimatum ? 'bg-[#9e2a2b] text-white' : evaluation.verdict === 'accept' ? 'bg-[#2f7d5b] text-white' : 'bg-[#b38632] text-[#140f08]'
                }`}
              >
                {deal.isUltimatum ? 'Send Ultimatum' : 'Seal Compact'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
