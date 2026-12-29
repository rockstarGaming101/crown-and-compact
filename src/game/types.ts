export type FactionId =
  | 'england'
  | 'scotland'
  | 'france'
  | 'hre'
  | 'spain'
  | 'portugal'
  | 'venice'
  | 'milan'
  | 'sicily'
  | 'papal'
  | 'byzantine'
  | 'poland'
  | 'hungary'
  | 'denmark'
  | 'rus'
  | 'turks'
  | 'egypt'
  | 'moors'
  | 'rebels';

export type ReligionType = 'catholic' | 'orthodox' | 'islamic' | 'independent';

export type CultureStyle = 'western' | 'imperial' | 'italian' | 'byzantine' | 'islamic' | 'nordic' | 'eastern';

export type PersonalityTrait =
  | 'Honorable'
  | 'Expansionist'
  | 'Mercantile'
  | 'Scheming'
  | 'Defensive'
  | 'Zealous';

export type Season = 'Spring' | 'Summer' | 'Autumn' | 'Winter';

export type BiomeType = 'meadow' | 'forest' | 'highland' | 'arid' | 'coastal' | 'river' | 'steppe';

export type SettlementTier = 1 | 2 | 3 | 4;

export type SpecialtyType = 'grain' | 'timber' | 'iron' | 'silver' | 'relic' | 'silk' | 'horses';

export type UnitRole = 'infantry' | 'polearm' | 'missile' | 'cavalry' | 'horse_archer' | 'siege';

export type UnitType = string; // Faction-specific unit IDs!

export type BattleFormation =
  | 'line'
  | 'wedge'
  | 'square'
  | 'loose'
  | 'shield_wall'
  | 'pike_wall'
  | 'schiltrom';

export type DiplomaticStatus =
  | 'war'
  | 'neutral'
  | 'nap'
  | 'defensive_ally'
  | 'military_ally';

export type MapOverlayMode = 'political' | 'faction' | 'diplomacy' | 'religion' | 'trade';

export type BuildingKey = 'farms' | 'market' | 'barracks' | 'walls' | 'abbey' | 'armourer' | 'gunsmith';

export type TaxLevel = 'low' | 'normal' | 'high' | 'very_high';

export interface ConstructionItem {
  key: BuildingKey;
  targetLevel: number;
  turnsLeft: number;
  costGold: number;
}

export interface RecruitmentItem {
  unitType: UnitType;
  turnsLeft: number;
  costGold: number;
  costManpower: number;
}

export interface SaveSlotMeta {
  slotId: string;
  label: string;
  isAutosave: boolean;
  factionId: FactionId;
  factionName: string;
  rulerName: string;
  portraitUrl: string;
  turnNumber: number;
  year: number;
  season: Season;
  gold: number;
  provinces: number;
  savedAt: string;
}

export interface UnitStats {
  type: UnitType;
  name: string;
  role: UnitRole;
  costGold: number;
  costManpower: number;
  upkeepGold: number;
  upkeepFood: number;
  maxMen: number;
  attack: number;
  apDamage: number; // armor piercing
  armor: number; // physical protection
  defense: number;
  range: number;
  speed: number;
  morale: number;
  chargeBonus: number;
  antiCavalry: boolean;
  siegePower: number;
  weapon:
    | 'sword'
    | 'axe'
    | 'spear'
    | 'halberd'
    | 'bow'
    | 'crossbow'
    | 'lance'
    | 'horse_bow'
    | 'trebuchet'
    | 'catapult'
    | 'handgun'
    | 'arquebus'
    | 'musket'
    | 'pistol'
    | 'bombard'
    | 'cannon'
    | 'culverin'
    | 'basilisk'
    | 'ribault'
    | 'mortar'
    | 'grand_bombard';
  gunpowder?: boolean;
  fireByRank?: boolean;
  maxArmorTier?: number; // 0..6 Medieval II armour progression ceiling
  baseArmorTier?: number; // innate starting armour tier (e.g. Gothic Knights start at 5)
  requiredGunsmithLevel?: number;
  requiredYear?: number;
  shieldColor?: string;
  description: string;
}

export interface Regiment {
  id: string;
  type: UnitType;
  factionId: FactionId;
  men: number;
  maxMen: number;
  experience: number;
  morale: number;
  armorLevel?: number; // 0..6 Medieval II armour upgrade level
  weaponLevel?: number; // 0..3
}

export interface BuildingLevels {
  farms: number;
  market: number;
  barracks: number;
  walls: number;
  abbey: number;
  armourer?: number; // 0..6: Tanner -> Blacksmith -> Armourer -> Heavy -> Master -> Armour Foundry
  gunsmith?: number; // 0..3: Alchemist/Gunsmith -> Cannon Maker -> Royal Foundry
}

export interface Settlement {
  id: string;
  name: string;
  region: string;
  ownerId: FactionId;
  x: number; // grid col (0..54)
  y: number; // grid row (0..36)
  tier: SettlementTier;
  biome: BiomeType;
  specialty: SpecialtyType;
  isCapital: boolean;
  isCastle: boolean;
  hasPort: boolean;
  population: number;
  maxPopulation: number;
  publicOrder: number; // 0-100
  garrison: Regiment[];
  buildings: BuildingLevels;
  neighbors: string[];
  siegedByArmyId: string | null;
  siegeProgress: number;
  siegeTurns?: number;
  siegeHoldoutTurns?: number;
  siegeEquipment?: {
    rams: number;
    ladders: number;
    towers: number;
    building?: 'ram' | 'ladder' | 'tower' | null;
    buildTurnsLeft?: number;
    buildProgress?: number;
    buildCost?: number;
    queued?: Array<'ram' | 'ladder' | 'tower'>;
  };
  fortHp: number;
  maxFortHp: number;
  culture: CultureStyle;
  taxLevel?: TaxLevel;
  constructionQueue?: ConstructionItem[];
  recruitmentQueue?: RecruitmentItem[];
  governorId?: string | null;
  autoManage?: SettlementAutoManage;
}

export type SettlementPolicy = 'balanced' | 'financial' | 'military' | 'growth';

export interface SettlementAutoManage {
  enabled: boolean;
  policy: SettlementPolicy;
  autoBuild: boolean;
  autoRecruit: boolean;
  autoTax: boolean;
}

export interface Army {
  id: string;
  name: string;
  ownerId: FactionId;
  generalName: string;
  x: number;
  y: number;
  settlementId: string | null;
  targetSettlementId: string | null;
  path: string[];
  segmentProgress: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  facing: number;
  stance: 'balanced' | 'forced' | 'fortify';
  regiments: Regiment[];
  inBattleId: string | null;
  isMarching: boolean;
  supply: number;
  warCoordTargetId?: string | null;
  movePoints?: number;
  maxMovePoints?: number;
  queuedDestinationId?: string | null;
  queuedPath?: string[];
  embarkedOnFleetId?: string | null;
  commanderId?: string | null;
  isCrusading?: boolean;
  crusadeStagnation?: number;
}

export type CharacterRole = 'leader' | 'heir' | 'general' | 'prince' | 'princess' | 'consort';

export interface Character {
  id: string;
  name: string;
  title: string;
  role: CharacterRole;
  age: number;
  isAlive: boolean;
  command: number; // 1-10 Command Stars
  chivalry: number; // 0-10
  dread: number; // 0-10
  piety: number; // 0-10
  loyalty: number; // 1-10
  traits: string[];
  portraitUrl: string;
  assignedArmyId?: string | null;
  assignedSettlementId?: string | null;
  spouseName?: string | null;
  fatherId?: string | null;
}

export type NavalShipType = 'cog' | 'galley' | 'carrack';

export interface NavalFleet {
  id: string;
  name: string;
  ownerId: FactionId;
  shipType: NavalShipType;
  ships: number;
  x: number;
  y: number;
  portSettlementId: string | null;
  embarkedArmyId: string | null;
  targetSettlementId: string | null;
  path: string[];
  segmentProgress: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  facing: number;
  isSailing: boolean;
  movePoints: number;
  maxMovePoints: number;
}

export interface Faction {
  id: FactionId;
  name: string;
  shortName: string;
  rulerName: string;
  rulerTitle: string;
  portraitUrl: string;
  religion: ReligionType;
  culture: CultureStyle;
  emblem: string;
  color: string;
  accentColor: string;
  bannerDark: string;
  personality: PersonalityTrait;
  secondaryTrait: PersonalityTrait;
  motto: string;
  description: string;
  bonusLabel: string;
  roster: UnitType[];
  gold: number;
  food: number;
  authority: number;
  manpower: number;
  trustworthiness: number; // 0-100 Credibility
  chivalry: number; // 0-100 honorable diplomacy vs dread
  dread: number; // 0-100 ultimatum & routing fear
  popeFavor: number; // 0-100 (Catholic)
  excommunicated: boolean;
  warExhaustion: number; // 0-100
  isEliminated: boolean;
  isPlayable: boolean;
  capitalId: string;
  vassalOf: FactionId | null;
  coalitionId: string | null;
  family?: Character[];
  autoManageAll?: boolean;
  defaultPolicy?: SettlementPolicy;
}

export interface DiplomaticRelation {
  a: FactionId;
  b: FactionId;
  status: DiplomaticStatus;
  attitude: number; // -100 to +100
  tradeAgreement: boolean;
  militaryAccessAB: boolean;
  militaryAccessBA: boolean;
  marriageAlliance: boolean;
  hostageFrom: FactionId | null; // prevents betrayal for hostageSeasons!
  hostageSeasons: number;
  guaranteeBy: FactionId | null;
  tributeFrom: FactionId | null;
  tributeAmount: number;
  tributeRemaining: number;
  foodTributeFrom?: FactionId | null;
  foodTributeAmount?: number;
  foodTributeRemaining?: number;
  trustMemory: number;
  recentGrievance: number;
  warStartYear: number | null;
  warScoreA: number;
  treatyAgeSeasons: number;
  lastActionNote: string;
}

export interface Coalition {
  id: string;
  name: string;
  leaderId: FactionId;
  members: FactionId[];
  targetId: FactionId | null;
}

export type DealClauseKind =
  | 'peace'
  | 'nap'
  | 'trade'
  | 'military_access'
  | 'defensive_ally'
  | 'military_ally'
  | 'marriage'
  | 'exchange_hostage'
  | 'make_vassal'
  | 'become_vassal'
  | 'liberate_vassal'
  | 'support_independence'
  | 'form_coalition'
  | 'join_coalition'
  | 'give_settlement'
  | 'demand_settlement'
  | 'declare_war_on'
  | 'invite_war_against'
  | 'war_coord'
  | 'annex_vassal'
  | 'confederate'
  | 'guarantee_independence'
  | 'broker_peace';

export interface DealClause {
  id: string;
  kind: DealClauseKind;
  settlementId?: string;
  targetFactionId?: FactionId;
  secondaryFactionId?: FactionId;
  marriageCharacterId?: string;
  label: string;
}

export interface DiplomaticDeal {
  fromId: FactionId;
  toId: FactionId;
  clauses: DealClause[];
  offerGold: number;
  demandGold: number;
  offerFood: number;
  demandFood: number;
  offerTribute: number;
  demandTribute: number;
  offerFoodPerTurn?: number;
  demandFoodPerTurn?: number;
  tributeSeasons: number;
  isUltimatum: boolean;
}

export interface DealFactor {
  label: string;
  value: number;
}

export interface DealEvaluation {
  score: number;
  threshold: number;
  verdict: 'accept' | 'close' | 'reject';
  ultimatumSuccessChance: number;
  factors: DealFactor[];
  trustImpactOnFrom: number;
  summaryText: string;
}

export interface PendingEnvoy {
  id: string;
  fromId: FactionId;
  toId: FactionId;
  deal: DiplomaticDeal;
  message: string;
  tone: 'friendly' | 'neutral' | 'urgent' | 'threatening';
  createdAtDay: number;
  expiresAtDay: number;
}

export interface ChronicleEvent {
  id: string;
  year: number;
  season: Season;
  day: number;
  category: 'diplomacy' | 'war' | 'economy' | 'betrayal' | 'espionage' | 'papacy' | 'victory';
  headline: string;
  detail: string;
  factionIds: FactionId[];
  focusSettlementId?: string;
}

export interface BattleUnit {
  id: string;
  regimentId: string;
  side: 'attacker' | 'defender';
  factionId: FactionId;
  type: UnitType;
  role: UnitRole;
  x: number; // tactical world coords (0..1400)
  y: number; // tactical world coords (0..820)
  targetX: number;
  targetY: number;
  facing: number;
  men: number;
  maxMen: number;
  hpPerMan: number;
  morale: number;
  maxMorale: number;
  fatigue: number; // 0..100 (exhausts with forced running & melee!)
  routing: boolean;
  feignedRetreat: boolean;
  feignedTimer: number;
  charging: boolean;
  shieldWall: boolean;
  formation: BattleFormation;
  fireAtWill: boolean;
  guardMode: boolean;
  skirmishMode: boolean;
  concealed: boolean;
  onHighGround: boolean;
  onWall?: boolean;
  manualOrder?: boolean;
  ammo?: number;
  maxAmmo?: number;
  moraleState?: string;
  fatigueState?: string;
  moraleModifiers?: string[];
  volleyReady: number;
  attackCooldown: number;
  targetUnitId: string | null;
  lastHitTime: number;
  experience: number;
  rallyCooldown: number;
  kills: number;
  animSeed: number;
  running?: boolean;
  squadId?: number | null;
  climbTargetWallId?: number | null;
  orderQueueKind?: 'move' | 'attack' | 'climb' | 'hold';
  commanderBodyguard?: boolean;
  timesRouted?: number;
  shattered?: boolean;
  flankedUntil?: number;
  rearAttackedUntil?: number;
  guardAnchorX?: number;
  guardAnchorY?: number;
  stakesRemaining?: number;
  armorLevel?: number; // 0..6 effective Medieval II armour tier
}

export type SquadAiMode = 'manual' | 'balanced' | 'skirmish' | 'defend' | 'attack';

export interface BattleSquad {
  id: number;
  name: string;
  unitIds: string[];
  locked: boolean;
  aiControlled?: boolean;
  aiMode?: SquadAiMode;
}

export interface BattleCommanderSnapshot {
  name: string;
  title: string;
  command: number;
  chivalry: number;
  dread: number;
  piety?: number;
  traits?: string[];
  portraitUrl?: string;
}

export interface StakeTrap {
  id: string;
  side: 'attacker' | 'defender';
  x: number;
  y: number;
  facing: number;
  halfWidth: number;
  hp: number;
  maxHp: number;
  placedByUnitId?: string;
}

export interface Projectile {
  id: string;
  kind: 'arrow' | 'bolt' | 'boulder' | 'bullet' | 'cannonball' | 'grapeshot' | 'shell';
  side: 'attacker' | 'defender';
  startX: number;
  startY: number;
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  progress: number;
  duration: number;
  damage: number;
  apDamage: number;
  splash: number;
  color: string;
  burning?: boolean;
}

export interface BattleDecal {
  x: number;
  y: number;
  kind: 'crater' | 'corpse' | 'arrow_stuck';
  angle: number;
  size: number;
  color: string;
}

export interface BattleParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'dust' | 'spark' | 'smoke' | 'blood' | 'ring';
}

export interface BattleTerrainFeature {
  kind: 'forest' | 'hill' | 'rock';
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export type BattleMapId =
  | 'square_city'
  | 'square_castle'
  | 'river_ford'
  | 'meadow_ridge'
  | 'forest_ambush'
  | 'highland_pass'
  | 'arid_oasis'
  | 'coastal_cliff'
  | 'steppe_plains';

export type BattlePhase = 'setup' | 'speech' | 'deploy' | 'fighting';

export type ArmyLayoutPreset =
  | 'balanced'
  | 'cavalry_flanks'
  | 'archer_screen'
  | 'spear_wall'
  | 'refused_right'
  | 'triple_line'
  | 'wedge_charge'
  | 'circle_defense';

export type ArmyStancePreset = 'defensive' | 'skirmish' | 'aggressive' | 'anti_cavalry';

export type ArmyGroupPreset = 'none' | 'role_groups' | 'ai_wings' | 'ai_full';

export interface ActiveBattle {
  id: string;
  settlementId: string;
  biome: BiomeType;
  culture: CultureStyle;
  isSiege: boolean;
  attackerArmyId: string;
  defenderArmyId: string | null;
  attackerFactionId: FactionId;
  defenderFactionId: FactionId;
  wallHp: number;
  maxWallHp: number;
  gateHp?: number;
  maxGateHp?: number;
  wallSections?: Array<{ id: number; x1: number; x2: number; hp: number; maxHp: number; isGate?: boolean }>;
  towers?: Array<{ id: number; x: number; y: number; cooldown: number; range: number }>;
  townSquare?: { x: number; y: number; radius: number; captureProgress: number; heldBy: 'attacker' | 'defender' | 'contested' };
  siegeRam?: { x: number; y: number; hp: number; maxHp: number; active: boolean } | null;
  siegeRams?: Array<{ id: string; x: number; y: number; hp: number; maxHp: number; active: boolean; docked: boolean }>;
  siegeTowers?: Array<{ id: string; x: number; y: number; targetX: number; hp: number; maxHp: number; active: boolean; docked: boolean; bridgeProgress: number }>;
  siegeLadders?: Array<{ id: string; x: number; y: number; targetX: number; deployed: boolean; active: boolean }>;
  siegePoints?: number;
  prepPhase?: boolean;
  weather: 'clear' | 'golden' | 'mist' | 'rain';
  features: BattleTerrainFeature[];
  units: BattleUnit[];
  projectiles: Projectile[];
  particles: BattleParticle[];
  decals: BattleDecal[];
  elapsed: number;
  paused: boolean;
  speed: 1 | 2 | 4 | 6;
  selectedUnitIds: string[];
  outcome: null | {
    winnerSide: 'attacker' | 'defender';
    winnerFactionId: FactionId;
    attackerLosses: number;
    defenderLosses: number;
    lootGold: number;
    capturedSettlement: boolean;
    summary: string;
  };
  playerSide: 'attacker' | 'defender' | null;
  resolvedOnMap: boolean;
  screenShake?: number;
  fireArrows?: boolean;
  battleEvents?: Array<{ id: string; x: number; y: number; text: string; color: string; age: number; maxAge: number }>;
  squads?: Record<number, BattleSquad>;
  attackerCommander?: BattleCommanderSnapshot | null;
  defenderCommander?: BattleCommanderSnapshot | null;
  timeLimitSec?: number; // 0 = unlimited; default 1200 (20:00 field) or 1500 (25:00 siege)
  attackerGeneralSlain?: boolean;
  defenderGeneralSlain?: boolean;
  speechDismissed?: boolean;
  battlePhase?: BattlePhase;
  deploymentZone?: { minX: number; maxX: number; minY: number; maxY: number };
  armyLayoutPreset?: ArmyLayoutPreset;
  armyStancePreset?: ArmyStancePreset;
  armyGroupPreset?: ArmyGroupPreset;
  settlementName?: string;
  settlementBuildings?: BuildingLevels;
  wallLevel?: number;
  settlementTier?: SettlementTier;
  hasPort?: boolean;
  isSallyOut?: boolean;
  stakeTraps?: StakeTrap[];
  battleMapId?: BattleMapId;
  battleMapName?: string;
  isCastleSiege?: boolean;
  river?: {
    y: number;
    halfWidth: number;
    bridgeX: number;
    bridgeHalfW: number;
    fordXs: number[];
    fordHalfW: number;
  };
  oasis?: { x: number; y: number; radius: number };
  coastSide?: 'west' | 'east';
}

export interface FloatingCallout {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  maxAge: number;
}

export interface Cardinal {
  id: string;
  name: string;
  factionId: FactionId;
  piety: number; // 1–10
  age: number;
  isPreferati: boolean;
}

export interface PapalElectionTally {
  candidateId: string;
  candidateName: string;
  factionId: FactionId;
  votes: number;
}

export interface PapalElectionResult {
  year: number;
  popeName: string;
  popeFactionId: FactionId;
  popeAge: number;
  runnerUpName: string;
  runnerUpFactionId: FactionId;
  tallies: PapalElectionTally[];
  playerVotedForId?: string | null;
}

export interface PapalMission {
  id: string;
  kind: 'ceasefire' | 'build_church' | 'join_crusade';
  title: string;
  description: string;
  targetFactionId?: FactionId;
  deadlineTurn: number;
  rewardGold: number;
  rewardFavor: number;
  penaltyFavor: number;
}

export interface PapalState {
  currentPopeName: string;
  popeFactionId: FactionId;
  popeAge: number;
  popeReignStartYear: number;
  popePiety: number;
  popeDisposition: 'crusader' | 'strict' | 'lenient' | 'political';
  cardinals: Cardinal[];
  lastElection?: PapalElectionResult;
  pendingConclave?: boolean;
  conclaveCandidates?: Cardinal[];
  crusadeCooldownTurns: number;
  papalMissions: PapalMission[];
}

export interface CrusadeState {
  targetSettlementId: string;
  calledByFactionId: FactionId;
  calledYear: number;
  expiresTurn: number;
  joinedArmyIds: string[];
  joinedFactionIds: FactionId[];
  rewardGold: number;
}

export interface PendingEventData {
  id: string;
  title: string;
  subtitle: string;
  body: string;
  artUrl: string;
  tone: 'victory' | 'diplomacy' | 'siege' | 'warning';
  kind?: 'standard' | 'conclave' | 'crusade' | 'historical';
  effectsSummary?: string[];
  conclaveCandidates?: Cardinal[];
  crusadeTargetId?: string;
}

export interface GameState {
  phase: 'title' | 'playing' | 'battle' | 'victory' | 'defeat';
  playerFactionId: FactionId;
  day: number;
  season: Season;
  year: number;
  seasonIndex: number;
  speed: 0 | 1 | 2 | 4;
  factions: Record<FactionId, Faction>;
  settlements: Settlement[];
  armies: Army[];
  fleets?: NavalFleet[];
  relations: DiplomaticRelation[];
  coalitions: Coalition[];
  envoys: PendingEnvoy[];
  chronicle: ChronicleEvent[];
  activeBattle: ActiveBattle | null;
  pendingMapBattleId: string | null;
  callouts: FloatingCallout[];
  crusadeTargetId: string | null;
  crusade?: CrusadeState | null;
  papacy?: PapalState;
  triggeredEvents?: string[];
  eventQueue?: PendingEventData[];
  victoryTarget: number;
  victoryReason: string;
  lastSaveDay: number;
  diplomacyCooldowns: Record<string, number>;
  aiDiplomaticTimer: number;
  totalTreatiesSigned: number;
  totalVassalsGained: number;
  totalLandBought: number;
  totalBattlesWon: number;
  totalBribes: number;
  turnNumber?: number;
  lastTurnSummary?: string[];
  campaignMode?: 'long' | 'short';
  campaignWonContinued?: boolean;
  pendingEvent?: PendingEventData | null;
  pendingSiegeDecision?: {
    settlementId: string;
    besiegerArmyId: string;
    reason: 'starvation' | 'no_food';
  } | null;
  gunpowderUnlocked?: boolean; // 1290 AD: Gunpowder is Discovered
  artilleryEra?: 0 | 1 | 2 | 3; // 0=pre, 1=1290 early, 2=1340 cannon/arquebus, 3=1400+ culverin/ribault/mortar/musket
  plateEra?: 0 | 1 | 2 | 3; // 0=mail, 1=1340 partial plate, 2=1400 gothic plate, 3=1470 advanced renaissance plate
}

export interface TileData {
  col: number;
  row: number;
  elevation: number; // 0 deep sea, 1 coastal water, 2 land, 3 hill, 4 mountain
  terrain:
    | 'deep_water'
    | 'water'
    | 'sand'
    | 'grass'
    | 'meadow'
    | 'forest'
    | 'hills'
    | 'mountain'
    | 'arid'
    | 'steppe'
    | 'snow'
    | 'farm';
  hasTree: boolean;
  treeVariant: number;
  hasRock: boolean;
  riverMask: number;
  decoration: number;
}
