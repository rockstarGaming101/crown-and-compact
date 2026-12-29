import {
  Army,
  BuildingKey,
  DiplomaticRelation,
  Faction,
  FactionId,
  GameState,
  Regiment,
  Settlement,
  TileData,
  UnitStats,
  UnitType,
} from './types';
import {
  MAP_COLS as M2_MAP_COLS,
  MAP_ROWS as M2_MAP_ROWS,
  buildM2Settlements,
  generateGeoWorldMap,
} from './medieval2Map';

export const MAP_COLS = M2_MAP_COLS;
export const MAP_ROWS = M2_MAP_ROWS;

export const TITLE_BACKDROP_URL =
  '/src/assets/images/title_epic_medieval_war_v2_1798365074014.jpg';

export const RULER_PORTRAITS: Record<FactionId, string> = {
  england: '/src/assets/images/m2_england_king_1797700395308.jpg',
  scotland: '/src/assets/images/ruler_nordhaven_1797699668232.jpg',
  france: '/src/assets/images/m2_france_king_1797700396352.jpg',
  hre: '/src/assets/images/m2_hre_emperor_1797700396673.jpg',
  byzantine: '/src/assets/images/m2_byzantine_emperor_1797700395774.jpg',
  turks: '/src/assets/images/m2_turk_sultan_1797700395915.jpg',
  spain: '/src/assets/images/m2_spain_king_1797700397151.jpg',
  portugal: '/src/assets/images/m2_spain_king_1797700397151.jpg',
  venice: '/src/assets/images/ruler_ironmark_1797699664592.jpg',
  milan: '/src/assets/images/ruler_ostland_1797699666883.jpg',
  sicily: '/src/assets/images/ruler_valois_1797699667130.jpg',
  papal: '/src/assets/images/m2_byzantine_emperor_1797700395774.jpg',
  poland: '/src/assets/images/ruler_ironmark_1797699664592.jpg',
  hungary: '/src/assets/images/ruler_ostland_1797699666883.jpg',
  denmark: '/src/assets/images/ruler_nordhaven_1797699668232.jpg',
  rus: '/src/assets/images/ruler_nordhaven_1797699668232.jpg',
  egypt: '/src/assets/images/ruler_alqamar_1797699667991.jpg',
  moors: '/src/assets/images/ruler_alqamar_1797699667991.jpg',
  rebels: '/src/assets/images/ruler_nordhaven_1797699668232.jpg',
};

// Authentic Faction-Specific Medieval II Unit Rosters
export const UNIT_STATS: Record<UnitType, UnitStats> = {
  // --- SHARED / BASE ---
  spear_militia: {
    type: 'spear_militia', name: 'Spear Militia', role: 'polearm',
    costGold: 85, costManpower: 120, upkeepGold: 9, upkeepFood: 6, maxMen: 120,
    attack: 9, apDamage: 2, armor: 5, defense: 11, range: 30, speed: 56, morale: 62,
    chargeBonus: 3, antiCavalry: true, siegePower: 1, weapon: 'spear',
    description: 'Citizen spear levy. Braces effectively against mounted flankers.',
  },
  armored_sergeants: {
    type: 'armored_sergeants', name: 'Armored Sergeants', role: 'polearm',
    costGold: 135, costManpower: 120, upkeepGold: 14, upkeepFood: 7, maxMen: 120,
    attack: 12, apDamage: 4, armor: 10, defense: 16, range: 32, speed: 54, morale: 76,
    chargeBonus: 4, antiCavalry: true, siegePower: 1, weapon: 'halberd',
    description: 'Disciplined professional pikemen and sergeants anchoring the main battle line.',
  },
  catapult: {
    type: 'catapult', name: 'Mangonel Catapult', role: 'siege',
    costGold: 220, costManpower: 20, upkeepGold: 20, upkeepFood: 5, maxMen: 20,
    attack: 34, apDamage: 24, armor: 3, defense: 4, range: 430, speed: 30, morale: 58,
    chargeBonus: 0, antiCavalry: false, siegePower: 16, weapon: 'catapult',
    description: 'Torsion stone-thrower enabling immediate wall assaults without waiting to build ladders.',
  },
  trebuchet: {
    type: 'trebuchet', name: 'Counterweight Trebuchet', role: 'siege',
    costGold: 360, costManpower: 24, upkeepGold: 32, upkeepFood: 6, maxMen: 24,
    attack: 48, apDamage: 38, armor: 3, defense: 4, range: 520, speed: 24, morale: 58,
    chargeBonus: 0, antiCavalry: false, siegePower: 26, weapon: 'trebuchet',
    description: 'Heavy medieval stone-thrower shattering curtain walls and packed squares.',
  },
  bombard: {
    type: 'bombard', name: 'Royal Bombard', role: 'siege',
    costGold: 460, costManpower: 24, upkeepGold: 40, upkeepFood: 6, maxMen: 24,
    attack: 62, apDamage: 52, armor: 4, defense: 4, range: 480, speed: 20, morale: 62,
    chargeBonus: 0, antiCavalry: false, siegePower: 38, weapon: 'bombard',
    gunpowder: true, requiredGunsmithLevel: 1, requiredYear: 1290, maxArmorTier: 2,
    description: 'Heavy iron siege cannon blasting stone ramparts to rubble in seconds.',
  },
  // --- MEDIEVAL II GUNPOWDER INFANTRY, CAVALRY & ARTILLERY ---
  handgunners: {
    type: 'handgunners', name: 'Handgunners', role: 'missile',
    costGold: 185, costManpower: 84, upkeepGold: 20, upkeepFood: 5, maxMen: 84,
    attack: 22, apDamage: 18, armor: 5, defense: 7, range: 235, speed: 54, morale: 66,
    chargeBonus: 1, antiCavalry: false, siegePower: 0.6, weapon: 'handgun',
    gunpowder: true, requiredGunsmithLevel: 1, requiredYear: 1290, maxArmorTier: 3, baseArmorTier: 1,
    description: 'Early match-lit hand-cannon tubes piercing heavy mail and shattering morale with smoke and thunder.',
  },
  arquebusiers: {
    type: 'arquebusiers', name: 'Arquebusiers', role: 'missile',
    costGold: 225, costManpower: 90, upkeepGold: 24, upkeepFood: 5, maxMen: 90,
    attack: 26, apDamage: 22, armor: 6, defense: 8, range: 265, speed: 55, morale: 74,
    chargeBonus: 1, antiCavalry: false, siegePower: 0.7, weapon: 'arquebus',
    gunpowder: true, requiredGunsmithLevel: 2, requiredYear: 1340, maxArmorTier: 4, baseArmorTier: 2,
    description: 'Disciplined matchlock arquebusiers firing armor-piercing lead shot down flat sightlines.',
  },
  musketeers: {
    type: 'musketeers', name: 'Musketeers', role: 'missile',
    costGold: 275, costManpower: 96, upkeepGold: 28, upkeepFood: 6, maxMen: 96,
    attack: 31, apDamage: 27, armor: 8, defense: 10, range: 300, speed: 55, morale: 82,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.8, weapon: 'musket',
    gunpowder: true, fireByRank: true, requiredGunsmithLevel: 3, requiredYear: 1470, maxArmorTier: 4, baseArmorTier: 3,
    description: 'Elite Renaissance musketeers unleashing continuous fire-by-rank volleys that defeat plate armor.',
  },
  janissary_musketeers: {
    type: 'janissary_musketeers', name: 'Janissary Musketeers', role: 'missile',
    costGold: 300, costManpower: 96, upkeepGold: 31, upkeepFood: 6, maxMen: 96,
    attack: 33, apDamage: 28, armor: 10, defense: 13, range: 310, speed: 56, morale: 92,
    chargeBonus: 3, antiCavalry: false, siegePower: 0.9, weapon: 'musket',
    gunpowder: true, fireByRank: true, requiredGunsmithLevel: 2, requiredYear: 1400, maxArmorTier: 5, baseArmorTier: 3,
    description: 'Feared Ottoman household musketeers combining lethal fire-by-rank with staunch melee defense.',
  },
  pistoliers: {
    type: 'pistoliers', name: 'Reiters & Pistoliers', role: 'horse_archer',
    costGold: 295, costManpower: 60, upkeepGold: 31, upkeepFood: 10, maxMen: 60,
    attack: 25, apDamage: 21, armor: 11, defense: 12, range: 195, speed: 128, morale: 84,
    chargeBonus: 14, antiCavalry: false, siegePower: 0.4, weapon: 'pistol',
    gunpowder: true, requiredGunsmithLevel: 3, requiredYear: 1470, maxArmorTier: 6, baseArmorTier: 4,
    description: 'Armored cavalry wielding wheellock pistols — wheeling close to shatter knights with AP volleys.',
  },
  cannon: {
    type: 'cannon', name: 'Field Cannon', role: 'siege',
    costGold: 520, costManpower: 24, upkeepGold: 44, upkeepFood: 6, maxMen: 24,
    attack: 68, apDamage: 60, armor: 4, defense: 4, range: 520, speed: 24, morale: 66,
    chargeBonus: 0, antiCavalry: false, siegePower: 46, weapon: 'cannon',
    gunpowder: true, requiredGunsmithLevel: 2, requiredYear: 1340, maxArmorTier: 2,
    description: 'Accurate cast-bronze cannon smashing walls, gates, and dense infantry squares.',
  },
  culverin: {
    type: 'culverin', name: 'Culverin', role: 'siege',
    costGold: 580, costManpower: 24, upkeepGold: 48, upkeepFood: 6, maxMen: 24,
    attack: 72, apDamage: 66, armor: 4, defense: 4, range: 640, speed: 22, morale: 68,
    chargeBonus: 0, antiCavalry: false, siegePower: 44, weapon: 'culverin',
    gunpowder: true, requiredGunsmithLevel: 2, requiredYear: 1400, maxArmorTier: 2,
    description: 'Long-barrel high-velocity gun prized for extreme range and counter-battery fire.',
  },
  ribault: {
    type: 'ribault', name: 'Ribault Organ Gun', role: 'siege',
    costGold: 490, costManpower: 24, upkeepGold: 42, upkeepFood: 5, maxMen: 24,
    attack: 44, apDamage: 38, armor: 4, defense: 5, range: 295, speed: 28, morale: 68,
    chargeBonus: 0, antiCavalry: true, siegePower: 14, weapon: 'ribault',
    gunpowder: true, requiredGunsmithLevel: 3, requiredYear: 1400, maxArmorTier: 2,
    description: 'Multi-barrel organ cart unleashing a hail of deadly grapeshot into charging ranks.',
  },
  mortar: {
    type: 'mortar', name: 'Siege Mortar', role: 'siege',
    costGold: 620, costManpower: 24, upkeepGold: 52, upkeepFood: 6, maxMen: 24,
    attack: 74, apDamage: 58, armor: 4, defense: 4, range: 540, speed: 18, morale: 68,
    chargeBonus: 0, antiCavalry: false, siegePower: 36, weapon: 'mortar',
    gunpowder: true, requiredGunsmithLevel: 3, requiredYear: 1400, maxArmorTier: 2,
    description: 'Short high-angle bomb mortar lobbing explosive shells right over tall castle walls.',
  },
  basilisk: {
    type: 'basilisk', name: 'Basilisk', role: 'siege',
    costGold: 740, costManpower: 28, upkeepGold: 62, upkeepFood: 7, maxMen: 28,
    attack: 92, apDamage: 84, armor: 5, defense: 4, range: 590, speed: 16, morale: 74,
    chargeBonus: 0, antiCavalry: false, siegePower: 72, weapon: 'basilisk',
    gunpowder: true, requiredGunsmithLevel: 3, requiredYear: 1453, maxArmorTier: 3,
    description: 'Colossal late-medieval siege gun capable of leveling stone curtain walls and citadels.',
  },
  grand_bombard: {
    type: 'grand_bombard', name: 'Grand Bombard', role: 'siege',
    costGold: 780, costManpower: 30, upkeepGold: 66, upkeepFood: 8, maxMen: 30,
    attack: 98, apDamage: 88, armor: 6, defense: 5, range: 560, speed: 15, morale: 76,
    chargeBonus: 0, antiCavalry: false, siegePower: 82, weapon: 'grand_bombard',
    gunpowder: true, requiredGunsmithLevel: 2, requiredYear: 1453, maxArmorTier: 3,
    description: 'Monumental Ottoman bronze cannon — the thunder that broke the Theodosian Walls of Constantinople.',
  },

  // --- ENGLAND ---
  english_longbowmen: {
    type: 'english_longbowmen', name: 'English Longbowmen', role: 'missile',
    costGold: 155, costManpower: 100, upkeepGold: 16, upkeepFood: 5, maxMen: 100,
    attack: 15, apDamage: 6, armor: 4, defense: 7, range: 340, speed: 60, morale: 68,
    chargeBonus: 1, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Yew longbow yeomanry unleashing armor-piercing bodkin volleys at extreme range.',
  },
  english_billmen: {
    type: 'english_billmen', name: 'Heavy Billmen', role: 'polearm',
    costGold: 150, costManpower: 110, upkeepGold: 15, upkeepFood: 7, maxMen: 110,
    attack: 14, apDamage: 9, armor: 9, defense: 14, range: 34, speed: 55, morale: 78,
    chargeBonus: 5, antiCavalry: true, siegePower: 1.1, weapon: 'halberd',
    description: 'Hooked billhook infantry built to pull armored knights from their saddles.',
  },
  dismounted_feudal: {
    type: 'dismounted_feudal', name: 'Dismounted Feudal Knights', role: 'infantry',
    costGold: 220, costManpower: 96, upkeepGold: 22, upkeepFood: 8, maxMen: 96,
    attack: 19, apDamage: 6, armor: 15, defense: 18, range: 26, speed: 52, morale: 90,
    chargeBonus: 7, antiCavalry: false, siegePower: 1.5, weapon: 'sword',
    description: 'Noble heavy footmen in full hauberk and great helm who refuse to break.',
  },
  mailed_knights: {
    type: 'mailed_knights', name: 'Mailed Knights', role: 'cavalry',
    costGold: 260, costManpower: 60, upkeepGold: 28, upkeepFood: 11, maxMen: 60,
    attack: 23, apDamage: 6, armor: 13, defense: 15, range: 30, speed: 116, morale: 88,
    chargeBonus: 26, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Heavy Norman cavalry capable of devastating shock wedge charges.',
  },

  // --- FRANCE ---
  french_chivalric: {
    type: 'french_chivalric', name: 'Chivalric Knights', role: 'cavalry',
    costGold: 320, costManpower: 60, upkeepGold: 34, upkeepFood: 12, maxMen: 60,
    attack: 28, apDamage: 8, armor: 16, defense: 17, range: 30, speed: 120, morale: 95,
    chargeBonus: 34, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Flower of French chivalry. Unrivaled lance impact shattering exposed lines.',
  },
  french_voulgiers: {
    type: 'french_voulgiers', name: 'Voulgiers', role: 'polearm',
    costGold: 160, costManpower: 110, upkeepGold: 16, upkeepFood: 7, maxMen: 110,
    attack: 16, apDamage: 9, armor: 9, defense: 14, range: 34, speed: 56, morale: 78,
    chargeBonus: 6, antiCavalry: true, siegePower: 1.2, weapon: 'halberd',
    description: 'Gleaming cleaver-polearms tearing through heavy mail and cavalry alike.',
  },
  crossbowmen: {
    type: 'crossbowmen', name: 'Crossbow Militia', role: 'missile',
    costGold: 145, costManpower: 96, upkeepGold: 15, upkeepFood: 5, maxMen: 96,
    attack: 16, apDamage: 10, armor: 6, defense: 8, range: 295, speed: 56, morale: 66,
    chargeBonus: 1, antiCavalry: false, siegePower: 0.4, weapon: 'crossbow',
    description: 'Steel-prod arbalests whose flat bolts pierce heavy plate armor.',
  },

  // --- HRE ---
  imperial_knights: {
    type: 'imperial_knights', name: 'Imperial Knights', role: 'cavalry',
    costGold: 310, costManpower: 60, upkeepGold: 32, upkeepFood: 12, maxMen: 60,
    attack: 26, apDamage: 9, armor: 17, defense: 18, range: 30, speed: 112, morale: 94,
    chargeBonus: 30, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Plate-armored German nobles crushing foes with steel hammers and lances.',
  },
  teutonic_foot: {
    type: 'teutonic_foot', name: 'Dismounted Imperial Knights', role: 'infantry',
    costGold: 245, costManpower: 96, upkeepGold: 24, upkeepFood: 8, maxMen: 96,
    attack: 20, apDamage: 10, armor: 16, defense: 19, range: 26, speed: 50, morale: 92,
    chargeBonus: 8, antiCavalry: false, siegePower: 1.6, weapon: 'axe',
    description: 'Black-iron clad infantry wielding heavy war-hammers against armor.',
  },
  zweihanders: {
    type: 'zweihanders', name: 'Imperial Halberdiers', role: 'polearm',
    costGold: 170, costManpower: 110, upkeepGold: 17, upkeepFood: 7, maxMen: 110,
    attack: 17, apDamage: 10, armor: 10, defense: 15, range: 36, speed: 54, morale: 82,
    chargeBonus: 6, antiCavalry: true, siegePower: 1.2, weapon: 'halberd',
    description: 'Long-reach German halberds forming an impenetrable steel hedge.',
  },

  // --- BYZANTINE ---
  varangian_guard: {
    type: 'varangian_guard', name: 'Varangian Guard', role: 'infantry',
    costGold: 265, costManpower: 96, upkeepGold: 26, upkeepFood: 9, maxMen: 96,
    attack: 24, apDamage: 13, armor: 14, defense: 17, range: 28, speed: 58, morale: 98,
    chargeBonus: 11, antiCavalry: false, siegePower: 1.8, weapon: 'axe',
    description: 'Elite Norse-axe bodyguards of the Emperor. Terrifying armor-piercing fury.',
  },
  cataphracts: {
    type: 'cataphracts', name: 'Byzantine Cataphracts', role: 'cavalry',
    costGold: 300, costManpower: 60, upkeepGold: 31, upkeepFood: 12, maxMen: 60,
    attack: 25, apDamage: 8, armor: 18, defense: 19, range: 32, speed: 108, morale: 93,
    chargeBonus: 26, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Fully armored heavy horse descending in disciplined Roman wedges.',
  },
  vardariotai: {
    type: 'vardariotai', name: 'Vardariotai Horse Archers', role: 'horse_archer',
    costGold: 215, costManpower: 60, upkeepGold: 21, upkeepFood: 9, maxMen: 60,
    attack: 15, apDamage: 5, armor: 8, defense: 11, range: 255, speed: 134, morale: 78,
    chargeBonus: 8, antiCavalry: false, siegePower: 0.3, weapon: 'horse_bow',
    description: 'Swift imperial mounted archers capable of feigned retreats and kiting.',
  },
  skutatoi: {
    type: 'skutatoi', name: 'Skutatoi Spearmen', role: 'polearm',
    costGold: 130, costManpower: 120, upkeepGold: 13, upkeepFood: 6, maxMen: 120,
    attack: 12, apDamage: 3, armor: 9, defense: 16, range: 32, speed: 54, morale: 78,
    chargeBonus: 3, antiCavalry: true, siegePower: 1, weapon: 'spear',
    description: 'Disciplined kite-shielded spear wall forged in Roman tactical doctrine.',
  },

  // --- TURKS / ISLAMIC ---
  turk_horse_archers: {
    type: 'turk_horse_archers', name: 'Turkish Horse Archers', role: 'horse_archer',
    costGold: 195, costManpower: 64, upkeepGold: 19, upkeepFood: 8, maxMen: 64,
    attack: 16, apDamage: 6, armor: 6, defense: 10, range: 270, speed: 142, morale: 76,
    chargeBonus: 7, antiCavalry: false, siegePower: 0.3, weapon: 'horse_bow',
    description: 'Steppe composite-bow raiders executing ruthless Parthian shots and encirclements.',
  },
  sipahi_lancers: {
    type: 'sipahi_lancers', name: 'Sipahi Lancers', role: 'cavalry',
    costGold: 275, costManpower: 60, upkeepGold: 28, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 7, armor: 13, defense: 15, range: 30, speed: 124, morale: 89,
    chargeBonus: 28, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Noble Anatolian shock cavalry striking hard down open desert flanks.',
  },
  ghulam_heavy: {
    type: 'ghulam_heavy', name: 'Ghulam Heavy Infantry', role: 'infantry',
    costGold: 215, costManpower: 100, upkeepGold: 21, upkeepFood: 8, maxMen: 100,
    attack: 19, apDamage: 8, armor: 13, defense: 17, range: 26, speed: 56, morale: 86,
    chargeBonus: 7, antiCavalry: false, siegePower: 1.5, weapon: 'sword',
    description: 'Lamellar-armored veteran household infantry steady under heavy fire.',
  },
  mamluks: {
    type: 'mamluks', name: 'Mamluk Royal Cavalry', role: 'cavalry',
    costGold: 305, costManpower: 60, upkeepGold: 32, upkeepFood: 12, maxMen: 60,
    attack: 27, apDamage: 9, armor: 15, defense: 17, range: 30, speed: 122, morale: 94,
    chargeBonus: 31, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Elite Egyptian warrior horsemen armed with Damascus steel and lances.',
  },
  saracen_archers: {
    type: 'saracen_archers', name: 'Desert Archers', role: 'missile',
    costGold: 130, costManpower: 100, upkeepGold: 13, upkeepFood: 5, maxMen: 100,
    attack: 14, apDamage: 4, armor: 4, defense: 8, range: 295, speed: 66, morale: 68,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Rapid-firing composite bowmen maneuvering quickly across arid ridges.',
  },

  // --- ITALIAN / SPAIN / NORTH / EAST ---
  genoese_crossbow: {
    type: 'genoese_crossbow', name: 'Genoese Pavise Crossbows', role: 'missile',
    costGold: 190, costManpower: 96, upkeepGold: 19, upkeepFood: 5, maxMen: 96,
    attack: 18, apDamage: 12, armor: 11, defense: 13, range: 320, speed: 54, morale: 80,
    chargeBonus: 1, antiCavalry: false, siegePower: 0.5, weapon: 'crossbow',
    description: 'Tower-shielded master marksmen impervious to return arrow fire.',
  },
  jinetes: {
    type: 'jinetes', name: 'Castilian Jinetes', role: 'horse_archer',
    costGold: 185, costManpower: 64, upkeepGold: 18, upkeepFood: 8, maxMen: 64,
    attack: 14, apDamage: 6, armor: 7, defense: 10, range: 230, speed: 138, morale: 76,
    chargeBonus: 12, antiCavalry: false, siegePower: 0.3, weapon: 'horse_bow',
    description: 'Agile Iberian light cavalry skirmishing with javelins and flanking charges.',
  },
  almogavars: {
    type: 'almogavars', name: 'Almogavars', role: 'infantry',
    costGold: 165, costManpower: 108, upkeepGold: 16, upkeepFood: 7, maxMen: 108,
    attack: 18, apDamage: 7, armor: 7, defense: 13, range: 28, speed: 68, morale: 84,
    chargeBonus: 10, antiCavalry: false, siegePower: 1.3, weapon: 'sword',
    description: 'Fierce Reconquista mountain raiders excelling in ambush and forest assault.',
  },
  huscarls: {
    type: 'huscarls', name: 'Norse Huscarls', role: 'infantry',
    costGold: 225, costManpower: 96, upkeepGold: 22, upkeepFood: 8, maxMen: 96,
    attack: 22, apDamage: 12, armor: 12, defense: 16, range: 28, speed: 58, morale: 92,
    chargeBonus: 10, antiCavalry: false, siegePower: 1.6, weapon: 'axe',
    description: 'Bearded great-axe sworn men who carve open shield walls.',
  },
  polish_nobles: {
    type: 'polish_nobles', name: 'Polish Noble Lancers', role: 'cavalry',
    costGold: 265, costManpower: 60, upkeepGold: 27, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 6, armor: 12, defense: 14, range: 30, speed: 128, morale: 90,
    chargeBonus: 30, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Thunderous Eastern European shock lancers dominating open plains.',
  },
  boyar_druzhina: {
    type: 'boyar_druzhina', name: 'Boyar Druzhina', role: 'cavalry',
    costGold: 270, costManpower: 60, upkeepGold: 28, upkeepFood: 11, maxMen: 60,
    attack: 24, apDamage: 8, armor: 14, defense: 16, range: 30, speed: 116, morale: 91,
    chargeBonus: 26, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Hardened princely retinue of Rus armored against steppe arrows.',
  },
  magyar_archers: {
    type: 'magyar_archers', name: 'Magyar Horse Archers', role: 'horse_archer',
    costGold: 190, costManpower: 64, upkeepGold: 19, upkeepFood: 8, maxMen: 64,
    attack: 16, apDamage: 5, armor: 6, defense: 10, range: 265, speed: 140, morale: 78,
    chargeBonus: 8, antiCavalry: false, siegePower: 0.3, weapon: 'horse_bow',
    description: 'Veteran Danubian steppe horsemen tearing formations apart from afar.',
  },
  // --- SCOTLAND ---
  highland_pikemen: {
    type: 'highland_pikemen', name: 'Highland Pikemen', role: 'polearm',
    costGold: 155, costManpower: 120, upkeepGold: 15, upkeepFood: 6, maxMen: 120,
    attack: 14, apDamage: 5, armor: 8, defense: 17, range: 38, speed: 55, morale: 86,
    chargeBonus: 4, antiCavalry: true, siegePower: 1.0, weapon: 'halberd',
    description: 'Unbreakable Scottish schiltron pikemen designed to shatter English knight charges.',
  },
  highland_nobles: {
    type: 'highland_nobles', name: 'Highland Nobles', role: 'infantry',
    costGold: 215, costManpower: 96, upkeepGold: 21, upkeepFood: 8, maxMen: 96,
    attack: 22, apDamage: 11, armor: 10, defense: 14, range: 28, speed: 62, morale: 91,
    chargeBonus: 12, antiCavalry: false, siegePower: 1.5, weapon: 'axe',
    description: 'Fierce greatsword clansmen charging downhill with devastating shock impact.',
  },
  // --- PORTUGAL ---
  portuguese_knights: {
    type: 'portuguese_knights', name: 'Portuguese Knights', role: 'cavalry',
    costGold: 280, costManpower: 60, upkeepGold: 29, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 7, armor: 14, defense: 16, range: 30, speed: 122, morale: 90,
    chargeBonus: 28, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Atlantic crusader cavalry forged in hard border warfare against the Moors.',
  },
  aventuros: {
    type: 'aventuros', name: 'Aventuros', role: 'polearm',
    costGold: 160, costManpower: 112, upkeepGold: 16, upkeepFood: 7, maxMen: 112,
    attack: 16, apDamage: 8, armor: 9, defense: 15, range: 36, speed: 58, morale: 82,
    chargeBonus: 6, antiCavalry: true, siegePower: 1.1, weapon: 'halberd',
    description: 'Agile Portuguese pike-and-halberd veterans holding rough Iberian passes.',
  },
  // --- AUTHENTIC MEDIEVAL II SIGNATURE EXPANSION UNITS ---
  yeoman_archers: {
    type: 'yeoman_archers', name: 'Yeoman Archers', role: 'missile',
    costGold: 135, costManpower: 100, upkeepGold: 13, upkeepFood: 5, maxMen: 100,
    attack: 13, apDamage: 5, armor: 3, defense: 6, range: 325, speed: 62, morale: 64,
    chargeBonus: 1, antiCavalry: false, siegePower: 0.3, weapon: 'bow',
    description: 'Freeholder English longbowmen drilled in rural shires with sharp wooden stakes.',
  },
  sherwood_archers: {
    type: 'sherwood_archers', name: 'Sherwood Archers', role: 'missile',
    costGold: 220, costManpower: 80, upkeepGold: 22, upkeepFood: 5, maxMen: 80,
    attack: 19, apDamage: 9, armor: 6, defense: 11, range: 365, speed: 68, morale: 86,
    chargeBonus: 3, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Outlaw forest masters deadly from woodland concealment and short melee.',
  },
  dismounted_english: {
    type: 'dismounted_english', name: 'Dismounted English Knights', role: 'infantry',
    costGold: 270, costManpower: 96, upkeepGold: 27, upkeepFood: 9, maxMen: 96,
    attack: 23, apDamage: 12, armor: 17, defense: 18, range: 28, speed: 50, morale: 94,
    chargeBonus: 8, antiCavalry: false, siegePower: 1.7, weapon: 'halberd',
    description: 'Full-plate halberd nobility chopping apart heavy armor on foot.',
  },
  gallowglass: {
    type: 'gallowglass', name: 'Gallowglass', role: 'infantry',
    costGold: 195, costManpower: 100, upkeepGold: 19, upkeepFood: 8, maxMen: 100,
    attack: 21, apDamage: 11, armor: 9, defense: 13, range: 28, speed: 60, morale: 86,
    chargeBonus: 10, antiCavalry: false, siegePower: 1.5, weapon: 'axe',
    description: 'Gallant Celtic mercenary axemen feared across Britain and Ireland.',
  },
  border_horse: {
    type: 'border_horse', name: 'Border Horse', role: 'cavalry',
    costGold: 175, costManpower: 64, upkeepGold: 17, upkeepFood: 9, maxMen: 64,
    attack: 16, apDamage: 4, armor: 6, defense: 10, range: 28, speed: 138, morale: 74,
    chargeBonus: 15, antiCavalry: false, siegePower: 0.5, weapon: 'lance',
    description: 'Swift Scottish raiders excelling at pursuing routing archers and flanking.',
  },
  dismounted_chivalric: {
    type: 'dismounted_chivalric', name: 'Dismounted Chivalric Knights', role: 'infantry',
    costGold: 255, costManpower: 96, upkeepGold: 25, upkeepFood: 8, maxMen: 96,
    attack: 22, apDamage: 8, armor: 16, defense: 19, range: 26, speed: 52, morale: 93,
    chargeBonus: 8, antiCavalry: false, siegePower: 1.6, weapon: 'sword',
    description: 'Elite French nobility fighting on foot in burnished Gothic plate.',
  },
  french_lancers: {
    type: 'french_lancers', name: 'French Lancers', role: 'cavalry',
    costGold: 340, costManpower: 60, upkeepGold: 35, upkeepFood: 12, maxMen: 60,
    attack: 29, apDamage: 10, armor: 17, defense: 17, range: 30, speed: 118, morale: 95,
    chargeBonus: 36, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Gendarme shock cavalry representing the pinnacle of medieval French arms.',
  },
  gothic_knights: {
    type: 'gothic_knights', name: 'Gothic Knights', role: 'cavalry',
    costGold: 345, costManpower: 60, upkeepGold: 36, upkeepFood: 12, maxMen: 60,
    attack: 28, apDamage: 11, armor: 19, defense: 19, range: 30, speed: 110, morale: 96,
    chargeBonus: 32, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Fluted full-plate German knights virtually impervious to arrow fire.',
  },
  teutonic_knights: {
    type: 'teutonic_knights', name: 'Teutonic Knights', role: 'cavalry',
    costGold: 315, costManpower: 60, upkeepGold: 32, upkeepFood: 12, maxMen: 60,
    attack: 26, apDamage: 10, armor: 17, defense: 18, range: 30, speed: 114, morale: 96,
    chargeBonus: 30, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Monastic crusader order wearing white mantles and black iron crosses.',
  },
  conquistadores: {
    type: 'conquistadores', name: 'Conquistadores', role: 'cavalry',
    costGold: 290, costManpower: 60, upkeepGold: 30, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 9, armor: 15, defense: 17, range: 30, speed: 120, morale: 92,
    chargeBonus: 28, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Hardened Iberian veterans in morion steel pursuing gold and glory.',
  },
  tercio_pikemen: {
    type: 'tercio_pikemen', name: 'Tercio Pikemen', role: 'polearm',
    costGold: 190, costManpower: 120, upkeepGold: 19, upkeepFood: 7, maxMen: 120,
    attack: 17, apDamage: 7, armor: 12, defense: 18, range: 40, speed: 52, morale: 88,
    chargeBonus: 4, antiCavalry: true, siegePower: 1.1, weapon: 'halberd',
    description: 'Impenetrable steel forest of Spanish pikes breaking any cavalry wave.',
  },
  venetian_heavy: {
    type: 'venetian_heavy', name: 'Venetian Heavy Infantry', role: 'infantry',
    costGold: 235, costManpower: 100, upkeepGold: 23, upkeepFood: 8, maxMen: 100,
    attack: 21, apDamage: 11, armor: 14, defense: 17, range: 28, speed: 54, morale: 89,
    chargeBonus: 6, antiCavalry: false, siegePower: 1.5, weapon: 'axe',
    description: 'Hammer-armed maritime legionaries smashing armored knights in tight streets.',
  },
  stradiots: {
    type: 'stradiots', name: 'Stradiots', role: 'cavalry',
    costGold: 210, costManpower: 60, upkeepGold: 21, upkeepFood: 10, maxMen: 60,
    attack: 20, apDamage: 6, armor: 9, defense: 13, range: 30, speed: 138, morale: 82,
    chargeBonus: 21, antiCavalry: false, siegePower: 0.7, weapon: 'lance',
    description: 'Lightning-fast Balkan light lancers employed by the Doge of Venice.',
  },
  famiglia_ducale: {
    type: 'famiglia_ducale', name: 'Famiglia Ducale', role: 'cavalry',
    costGold: 300, costManpower: 60, upkeepGold: 31, upkeepFood: 12, maxMen: 60,
    attack: 25, apDamage: 8, armor: 17, defense: 18, range: 30, speed: 115, morale: 93,
    chargeBonus: 28, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Milanese ducal household horsemen arrayed in gleaming Visconti plate.',
  },
  broken_lances: {
    type: 'broken_lances', name: 'Broken Lances', role: 'cavalry',
    costGold: 265, costManpower: 60, upkeepGold: 27, upkeepFood: 11, maxMen: 60,
    attack: 24, apDamage: 7, armor: 15, defense: 16, range: 30, speed: 118, morale: 88,
    chargeBonus: 26, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Professional Italian condottieri heavy cavalry forged in Lombard wars.',
  },
  norman_knights: {
    type: 'norman_knights', name: 'Norman Knights', role: 'cavalry',
    costGold: 275, costManpower: 60, upkeepGold: 28, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 7, armor: 14, defense: 16, range: 30, speed: 122, morale: 90,
    chargeBonus: 29, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Fierce southern Norman conquerors shattering foes across Sicily and Greece.',
  },
  greek_firethrowers: {
    type: 'greek_firethrowers', name: 'Greek Firethrowers', role: 'missile',
    costGold: 255, costManpower: 72, upkeepGold: 26, upkeepFood: 6, maxMen: 72,
    attack: 24, apDamage: 16, armor: 10, defense: 12, range: 175, speed: 52, morale: 84,
    chargeBonus: 2, antiCavalry: false, siegePower: 4.5, weapon: 'bow',
    description: 'Secret Imperial siphons hurling liquid flame across walls and packed ranks.',
  },
  trebizond_archers: {
    type: 'trebizond_archers', name: 'Trebizond Archers', role: 'missile',
    costGold: 160, costManpower: 100, upkeepGold: 16, upkeepFood: 5, maxMen: 100,
    attack: 16, apDamage: 6, armor: 7, defense: 10, range: 315, speed: 62, morale: 76,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Black Sea mountain bowmen equally skilled in archery and hand-to-hand defense.',
  },
  janissary_heavy: {
    type: 'janissary_heavy', name: 'Janissary Heavy Infantry', role: 'infantry',
    costGold: 255, costManpower: 100, upkeepGold: 25, upkeepFood: 8, maxMen: 100,
    attack: 23, apDamage: 10, armor: 14, defense: 18, range: 28, speed: 56, morale: 95,
    chargeBonus: 9, antiCavalry: false, siegePower: 1.6, weapon: 'halberd',
    description: 'Devoted Sultanate household shock infantry wielding curved blades and poleaxes.',
  },
  janissary_archers: {
    type: 'janissary_archers', name: 'Janissary Archers', role: 'missile',
    costGold: 185, costManpower: 96, upkeepGold: 18, upkeepFood: 5, maxMen: 96,
    attack: 18, apDamage: 8, armor: 8, defense: 12, range: 325, speed: 60, morale: 88,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Disciplined elite bowmen combining high-rate composite fire with solid armor.',
  },
  ottoman_infantry: {
    type: 'ottoman_infantry', name: 'Ottoman Infantry', role: 'missile',
    costGold: 155, costManpower: 104, upkeepGold: 15, upkeepFood: 5, maxMen: 104,
    attack: 15, apDamage: 6, armor: 7, defense: 10, range: 300, speed: 62, morale: 76,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Versatile Turkish archers drawn from Anatolian frontier garrisons.',
  },
  naffatun: {
    type: 'naffatun', name: 'Naffatun', role: 'missile',
    costGold: 225, costManpower: 68, upkeepGold: 22, upkeepFood: 6, maxMen: 68,
    attack: 22, apDamage: 14, armor: 6, defense: 9, range: 170, speed: 58, morale: 78,
    chargeBonus: 2, antiCavalry: false, siegePower: 4.0, weapon: 'bow',
    description: 'Egyptian naphtha bombardiers hurling shattering clay fire-pots into ranks.',
  },
  tabardariyya: {
    type: 'tabardariyya', name: 'Tabardariyya', role: 'infantry',
    costGold: 215, costManpower: 100, upkeepGold: 21, upkeepFood: 8, maxMen: 100,
    attack: 20, apDamage: 12, armor: 12, defense: 15, range: 28, speed: 56, morale: 86,
    chargeBonus: 8, antiCavalry: false, siegePower: 1.5, weapon: 'halberd',
    description: 'Halberd-armed royal guard of Cairo trained to unhorse Frankish crusaders.',
  },
  lamtuna_spearmen: {
    type: 'lamtuna_spearmen', name: 'Lamtuna Spearmen', role: 'polearm',
    costGold: 150, costManpower: 120, upkeepGold: 15, upkeepFood: 6, maxMen: 120,
    attack: 14, apDamage: 5, armor: 9, defense: 16, range: 34, speed: 58, morale: 84,
    chargeBonus: 4, antiCavalry: true, siegePower: 1.0, weapon: 'spear',
    description: 'Veiled Saharan zealots anchoring the Almoravid shield wall.',
  },
  christian_guard: {
    type: 'christian_guard', name: 'Christian Guard', role: 'cavalry',
    costGold: 295, costManpower: 60, upkeepGold: 30, upkeepFood: 11, maxMen: 60,
    attack: 26, apDamage: 8, armor: 16, defense: 17, range: 30, speed: 118, morale: 92,
    chargeBonus: 30, antiCavalry: false, siegePower: 0.9, weapon: 'lance',
    description: 'Heavy Iberian knights sworn to the Moorish Emir of Granada.',
  },
  polish_guard: {
    type: 'polish_guard', name: 'Polish Guard', role: 'cavalry',
    costGold: 290, costManpower: 60, upkeepGold: 30, upkeepFood: 11, maxMen: 60,
    attack: 26, apDamage: 8, armor: 15, defense: 17, range: 30, speed: 122, morale: 93,
    chargeBonus: 31, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Armored royal household lancers protecting the Crown of Krakow.',
  },
  royal_banderium: {
    type: 'royal_banderium', name: 'Royal Banderium', role: 'cavalry',
    costGold: 285, costManpower: 60, upkeepGold: 29, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 8, armor: 15, defense: 17, range: 30, speed: 120, morale: 92,
    chargeBonus: 29, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Elite Hungarian noble banner horsemen answering the King’s summons.',
  },
  obudshaer: {
    type: 'obudshaer', name: 'Obudshaer', role: 'polearm',
    costGold: 165, costManpower: 116, upkeepGold: 16, upkeepFood: 7, maxMen: 116,
    attack: 17, apDamage: 7, armor: 10, defense: 15, range: 35, speed: 56, morale: 82,
    chargeBonus: 6, antiCavalry: true, siegePower: 1.1, weapon: 'halberd',
    description: 'Resolute Danish levy armed with wicked iron-tipped polearms.',
  },
  norse_clerics: {
    type: 'norse_clerics', name: 'Norse War Clerics', role: 'infantry',
    costGold: 235, costManpower: 96, upkeepGold: 23, upkeepFood: 8, maxMen: 96,
    attack: 21, apDamage: 12, armor: 14, defense: 17, range: 26, speed: 56, morale: 95,
    chargeBonus: 9, antiCavalry: false, siegePower: 1.6, weapon: 'axe',
    description: 'Battle-mace priesthood inspiring Nordic armies to fight to the last man.',
  },
  dvor_cavalry: {
    type: 'dvor_cavalry', name: 'Dvor Cavalry', role: 'horse_archer',
    costGold: 245, costManpower: 60, upkeepGold: 25, upkeepFood: 10, maxMen: 60,
    attack: 19, apDamage: 8, armor: 12, defense: 14, range: 265, speed: 126, morale: 88,
    chargeBonus: 16, antiCavalry: false, siegePower: 0.5, weapon: 'horse_bow',
    description: 'Heavily armored Kievan boyar archers deadly both in volley and charge.',
  },
  berdiche_axemen: {
    type: 'berdiche_axemen', name: 'Berdiche Axemen', role: 'infantry',
    costGold: 205, costManpower: 100, upkeepGold: 20, upkeepFood: 8, maxMen: 100,
    attack: 21, apDamage: 12, armor: 11, defense: 14, range: 28, speed: 56, morale: 86,
    chargeBonus: 9, antiCavalry: false, siegePower: 1.5, weapon: 'axe',
    description: 'Crescent-bladed Russian infantry cleaving cleanly through mail hauberks.',
  },
  // --- AUTHENTIC FACTION-SPECIFIC REPLACEMENTS (ZERO CROSS-FACTION LEAKS) ---
  highland_archers: {
    type: 'highland_archers', name: 'Highland Archers', role: 'missile',
    costGold: 135, costManpower: 100, upkeepGold: 13, upkeepFood: 5, maxMen: 100,
    attack: 14, apDamage: 5, armor: 4, defense: 8, range: 310, speed: 64, morale: 74,
    chargeBonus: 3, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Hardy Scottish clan bowmen striking swiftly from heather ridges and glens.',
  },
  norse_archers: {
    type: 'norse_archers', name: 'Norse Archers', role: 'missile',
    costGold: 145, costManpower: 96, upkeepGold: 14, upkeepFood: 5, maxMen: 96,
    attack: 14, apDamage: 5, armor: 6, defense: 10, range: 295, speed: 60, morale: 76,
    chargeBonus: 4, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Baltic sea-raider bowmen who carry stout axes when lines close.',
  },
  rus_spearmen: {
    type: 'rus_spearmen', name: 'Rus Spearmen', role: 'polearm',
    costGold: 135, costManpower: 120, upkeepGold: 13, upkeepFood: 6, maxMen: 120,
    attack: 12, apDamage: 4, armor: 9, defense: 16, range: 34, speed: 54, morale: 78,
    chargeBonus: 3, antiCavalry: true, siegePower: 1.0, weapon: 'spear',
    description: 'Steadfast northern druzhina levy defending Kievan and Novgorod walls.',
  },
  rus_archers: {
    type: 'rus_archers', name: 'Rus Archers', role: 'missile',
    costGold: 140, costManpower: 100, upkeepGold: 14, upkeepFood: 5, maxMen: 100,
    attack: 14, apDamage: 5, armor: 5, defense: 9, range: 300, speed: 62, morale: 72,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Forest hunters of Rus loosing crisp recurve volleys through winter mist.',
  },
  sicilian_muslim_archers: {
    type: 'sicilian_muslim_archers', name: 'Sicilian Muslim Archers', role: 'missile',
    costGold: 160, costManpower: 100, upkeepGold: 16, upkeepFood: 5, maxMen: 100,
    attack: 16, apDamage: 6, armor: 6, defense: 10, range: 315, speed: 64, morale: 78,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Renowned composite bowmen of Lucera serving the Norman Crown of Sicily.',
  },
  venetian_archers: {
    type: 'venetian_archers', name: 'Venetian Archers', role: 'missile',
    costGold: 170, costManpower: 96, upkeepGold: 17, upkeepFood: 5, maxMen: 96,
    attack: 17, apDamage: 8, armor: 8, defense: 12, range: 320, speed: 58, morale: 80,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Disciplined Adriatic bowmen garrisoning the galleys and forts of Venice.',
  },
  andalusian_archers: {
    type: 'andalusian_archers', name: 'Andalusian Archers', role: 'missile',
    costGold: 150, costManpower: 100, upkeepGold: 15, upkeepFood: 5, maxMen: 100,
    attack: 15, apDamage: 5, armor: 5, defense: 9, range: 310, speed: 64, morale: 74,
    chargeBonus: 2, antiCavalry: false, siegePower: 0.4, weapon: 'bow',
    description: 'Swift Moorish composite archers trained across Cordoba and Granada.',
  },
  desert_lancers: {
    type: 'desert_lancers', name: 'Granadine Heavy Lancers', role: 'cavalry',
    costGold: 270, costManpower: 60, upkeepGold: 27, upkeepFood: 11, maxMen: 60,
    attack: 25, apDamage: 7, armor: 13, defense: 15, range: 30, speed: 126, morale: 89,
    chargeBonus: 29, antiCavalry: false, siegePower: 0.8, weapon: 'lance',
    description: 'Armored Almoravid noble lancers striking swiftly across sun-baked ridges.',
  },
  papal_guard: {
    type: 'papal_guard', name: 'Papal Guard', role: 'polearm',
    costGold: 225, costManpower: 100, upkeepGold: 22, upkeepFood: 7, maxMen: 100,
    attack: 18, apDamage: 10, armor: 14, defense: 18, range: 35, speed: 54, morale: 92,
    chargeBonus: 6, antiCavalry: true, siegePower: 1.2, weapon: 'halberd',
    description: 'Sworn halberdiers of St. Peter standing unyielding before the gates of Rome.',
  },
};

export const BUILDING_INFO: Record<
  BuildingKey,
  { name: string; baseCost: number; maxLevel: number; effectLabel: string }
> = {
  farms: { name: 'Granary & Fields', baseCost: 150, maxLevel: 3, effectLabel: '+Food & Pop Growth' },
  market: { name: 'Merchant Guild', baseCost: 185, maxLevel: 3, effectLabel: '+Gold & Trade Power' },
  barracks: { name: 'Muster Barracks', baseCost: 200, maxLevel: 3, effectLabel: '+Manpower & Veterans' },
  walls: { name: 'Stone Curtain Walls', baseCost: 240, maxLevel: 3, effectLabel: '+Fort HP & Garrison' },
  abbey: { name: 'Abbey / Mosque / Basilica', baseCost: 210, maxLevel: 3, effectLabel: '+Authority & Order' },
  armourer: { name: 'Smith & Armourer', baseCost: 220, maxLevel: 6, effectLabel: 'Armour Tiers (Tanner → Foundry)' },
  gunsmith: { name: 'Alchemist & Gunsmith', baseCost: 340, maxLevel: 3, effectLabel: 'Unlocks Guns & Cannons (1290+)' },
};

export interface ArmorTierInfo {
  level: number;
  name: string;
  shortName: string;
  badgeColor: string;
  bonusArmor: number;
  shieldKind: 'none' | 'bronze' | 'silver' | 'gold';
  buildingName: string;
  requiredYear: number;
}

export const ARMOUR_TIERS: ArmorTierInfo[] = [
  { level: 0, name: 'Unarmoured / Cloth', shortName: 'Cloth', badgeColor: '#9ca3af', bonusArmor: 0, shieldKind: 'none', buildingName: 'None', requiredYear: 1080 },
  { level: 1, name: 'Padded / Leather', shortName: 'Leather', badgeColor: '#b08968', bonusArmor: 2, shieldKind: 'bronze', buildingName: 'Leather Tanner', requiredYear: 1080 },
  { level: 2, name: 'Light Mail / Brigandine', shortName: 'Mail', badgeColor: '#a8b0bc', bonusArmor: 4, shieldKind: 'bronze', buildingName: 'Blacksmith', requiredYear: 1080 },
  { level: 3, name: 'Heavy Mail / Lamellar', shortName: 'Heavy Mail', badgeColor: '#cbd5e1', bonusArmor: 6, shieldKind: 'silver', buildingName: 'Armourer', requiredYear: 1080 },
  { level: 4, name: 'Partial Plate / Splint', shortName: 'Plate', badgeColor: '#dbeafe', bonusArmor: 8, shieldKind: 'silver', buildingName: 'Heavy Armourer', requiredYear: 1340 },
  { level: 5, name: 'Full Gothic Plate', shortName: 'Gothic', badgeColor: '#fde68a', bonusArmor: 11, shieldKind: 'gold', buildingName: 'Master Armourer', requiredYear: 1400 },
  { level: 6, name: 'Advanced Renaissance Plate', shortName: 'Adv. Plate', badgeColor: '#f59e0b', bonusArmor: 14, shieldKind: 'gold', buildingName: 'Armour Foundry', requiredYear: 1470 },
];

export const GUNSMITH_TIERS: Array<{ level: number; name: string; requiredYear: number; unlocks: string }> = [
  { level: 1, name: 'Alchemist / Gunsmith', requiredYear: 1290, unlocks: 'Handgunners, Bombard' },
  { level: 2, name: 'Cannon Maker', requiredYear: 1340, unlocks: 'Arquebusiers, Cannon, Culverin' },
  { level: 3, name: 'Royal Cannon Foundry', requiredYear: 1400, unlocks: 'Musketeers, Pistoliers, Ribault, Mortar, Basilisk' },
];

export function getArmorTierInfo(level = 0): ArmorTierInfo {
  const clamped = Math.max(0, Math.min(6, Math.round(level)));
  return ARMOUR_TIERS[clamped];
}

export function getUnitMaxArmorTier(type: UnitType): number {
  const s = UNIT_STATS[type];
  if (!s) return 2;
  if (s.maxArmorTier !== undefined) return s.maxArmorTier;
  if (s.role === 'siege') return 2;
  if (s.role === 'missile') return s.armor >= 10 ? 5 : s.armor >= 6 ? 4 : 3;
  if (s.role === 'cavalry') return s.armor >= 16 ? 6 : 5;
  if (s.role === 'horse_archer') return s.armor >= 10 ? 5 : 4;
  if (s.armor >= 14) return 6;
  if (s.armor >= 9) return 4;
  return 3;
}

export function getUnitBaseArmorTier(type: UnitType): number {
  const s = UNIT_STATS[type];
  if (!s) return 0;
  if (s.baseArmorTier !== undefined) return s.baseArmorTier;
  if (s.armor >= 18) return 5; // Gothic Knights / Cataphracts start in Gothic Plate!
  if (s.armor >= 15) return 4; // Heavy chivalric / imperial plate
  if (s.armor >= 11) return 3; // Heavy mail
  if (s.armor >= 7) return 2;  // Light mail / lamellar
  if (s.armor >= 4) return 1;  // Padded / leather
  return 0;
}

export function getEffectiveUnitArmor(type: UnitType, armorLevel = 0): number {
  const s = UNIT_STATS[type] ?? UNIT_STATS.spear_militia;
  const baseTier = getUnitBaseArmorTier(type);
  const effTier = Math.max(baseTier, Math.min(getUnitMaxArmorTier(type), armorLevel));
  // Reward upgrades above the unit's starting tier with authentic Medieval II armor jumps
  const deltaTiers = Math.max(0, effTier - baseTier);
  return s.armor + deltaTiers * 2.4;
}

export function isGunpowderWeapon(weapon: UnitStats['weapon']): boolean {
  return (
    weapon === 'handgun' ||
    weapon === 'arquebus' ||
    weapon === 'musket' ||
    weapon === 'pistol' ||
    weapon === 'bombard' ||
    weapon === 'cannon' ||
    weapon === 'culverin' ||
    weapon === 'basilisk' ||
    weapon === 'ribault' ||
    weapon === 'mortar' ||
    weapon === 'grand_bombard'
  );
}

export function isFirearmWeapon(weapon: UnitStats['weapon']): boolean {
  return weapon === 'handgun' || weapon === 'arquebus' || weapon === 'musket' || weapon === 'pistol';
}

export function isGunpowderArtilleryWeapon(weapon: UnitStats['weapon']): boolean {
  return (
    weapon === 'bombard' ||
    weapon === 'cannon' ||
    weapon === 'culverin' ||
    weapon === 'basilisk' ||
    weapon === 'ribault' ||
    weapon === 'mortar' ||
    weapon === 'grand_bombard'
  );
}

export function getCampaignEraLabel(state: Pick<GameState, 'year' | 'gunpowderUnlocked' | 'artilleryEra' | 'plateEra'>): string {
  if (state.year >= 1470 || (state.plateEra ?? 0) >= 3) return 'Renaissance · Muskets & Plate';
  if (state.year >= 1400 || (state.artilleryEra ?? 0) >= 3) return 'Late Medieval · Gothic & Cannon';
  if (state.year >= 1340 || (state.artilleryEra ?? 0) >= 2) return 'Artillery & Partial Plate Era';
  if (state.year >= 1290 || state.gunpowderUnlocked || (state.artilleryEra ?? 0) >= 1) return 'Gunpowder Age';
  return 'High Middle Ages';
}

export function isGunpowderUnlocked(state: Pick<GameState, 'year' | 'gunpowderUnlocked'>): boolean {
  return Boolean(state.gunpowderUnlocked) || state.year >= 1290;
}

export function getRequiredGunsmithYear(lvl: number): number {
  return GUNSMITH_TIERS.find((g) => g.level === lvl)?.requiredYear ?? 1290;
}

export function getRequiredArmourerYear(lvl: number): number {
  return ARMOUR_TIERS.find((a) => a.level === lvl)?.requiredYear ?? 1080;
}

export function getUnitUnlockStatus(
  state: Pick<GameState, 'year' | 'gunpowderUnlocked' | 'artilleryEra' | 'plateEra'>,
  settlement: Pick<Settlement, 'buildings'>,
  unitType: UnitType
): { unlocked: boolean; reason?: string } {
  const s = UNIT_STATS[unitType];
  if (!s) return { unlocked: false, reason: 'Unknown unit' };
  const reqYear = s.requiredYear ?? (s.gunpowder ? 1290 : 1080);
  const reqGun = s.requiredGunsmithLevel ?? 0;
  const gunLvl = settlement.buildings.gunsmith ?? 0;

  // Check historical era unlock (allowing cheats/events to unlock early via flags)
  if (s.gunpowder) {
    const eraOk =
      state.year >= reqYear ||
      (reqYear <= 1290 && isGunpowderUnlocked(state)) ||
      (reqYear <= 1340 && (state.artilleryEra ?? 0) >= 2) ||
      (reqYear <= 1453 && (state.artilleryEra ?? 0) >= 3) ||
      (reqYear <= 1470 && (state.plateEra ?? 0) >= 3 && (state.artilleryEra ?? 0) >= 3);
    if (!eraOk) {
      return { unlocked: false, reason: `Discovered ${reqYear} AD` };
    }
  }
  if (reqGun > 0 && gunLvl < reqGun) {
    const tierName = GUNSMITH_TIERS.find((g) => g.level === reqGun)?.name ?? `Gunsmith Lv.${reqGun}`;
    return { unlocked: false, reason: `Need ${tierName}` };
  }
  return { unlocked: true };
}

export function createRegiment(type: UnitType, factionId: FactionId, experience = 0, armorLevel?: number): Regiment {
  const s = UNIT_STATS[type] ?? UNIT_STATS.spear_militia;
  const baseArmor = getUnitBaseArmorTier(s.type);
  const finalArmor = Math.max(baseArmor, Math.min(getUnitMaxArmorTier(s.type), armorLevel ?? baseArmor));
  return {
    id: `reg_${type}_${Math.random().toString(36).slice(2, 9)}`,
    type: s.type,
    factionId,
    men: s.maxMen,
    maxMen: s.maxMen,
    experience,
    morale: s.morale,
    armorLevel: finalArmor,
  };
}

export function getArmyPower(regiments: Regiment[]): number {
  let total = 0;
  for (const r of regiments) {
    const s = UNIT_STATS[r.type] ?? UNIT_STATS.spear_militia;
    const effArmor = getEffectiveUnitArmor(r.type, r.armorLevel ?? 0);
    const ratio = r.maxMen > 0 ? r.men / r.maxMen : 0;
    const weight =
      (s.attack * 1.3 + s.apDamage * 1.2 + effArmor * 0.9 + s.defense * 1.1 + s.chargeBonus * 0.55 + s.siegePower * 1.4) *
      (1 + r.experience * 0.08);
    total += weight * (s.role === 'siege' ? 3.2 : s.role === 'cavalry' || s.role === 'horse_archer' ? 2.1 : 1.0) * ratio;
  }
  return Math.round(total);
}

export function getArmyMen(regiments: Regiment[]): number {
  return regiments.reduce((sum, r) => sum + Math.round(Math.max(0, r.men)), 0);
}

function makeBaseFactions(): Record<FactionId, Faction> {
  const f = (
    id: FactionId,
    name: string,
    shortName: string,
    rulerName: string,
    rulerTitle: string,
    religion: Faction['religion'],
    culture: Faction['culture'],
    color: string,
    accentColor: string,
    bannerDark: string,
    personality: Faction['personality'],
    secondaryTrait: Faction['secondaryTrait'],
    motto: string,
    description: string,
    bonusLabel: string,
    roster: UnitType[],
    capitalId: string,
    gold = 1800,
    isPlayable = true,
    extra: Partial<Faction> = {}
  ): Faction => ({
    id, name, shortName, rulerName, rulerTitle,
    portraitUrl: RULER_PORTRAITS[id],
    religion, culture, emblem: id,
    color, accentColor, bannerDark,
    personality, secondaryTrait, motto, description, bonusLabel,
    roster, capitalId,
    gold, food: 1200, authority: 120, manpower: 1100,
    trustworthiness: 86, chivalry: 60, dread: 35,
    popeFavor: religion === 'catholic' ? 68 : 0,
    excommunicated: false,
    warExhaustion: 6,
    isEliminated: false,
    isPlayable,
    vassalOf: null,
    coalitionId: null,
    ...extra,
  });

  return {
    england: f(
      'england', 'Kingdom of England', 'England', 'King William I', 'King of the English & Duke of Normandy',
      'catholic', 'western', '#8f2426', '#d9b252', '#4d1112', 'Expansionist', 'Honorable',
      'Dieu et mon Droit', 'Norman conquerors wielding deadly yew longbows and armored feudal knights.',
      'Longbow Supremacy · +15% Missile Range',
      ['yeoman_archers', 'english_longbowmen', 'sherwood_archers', 'english_billmen', 'dismounted_feudal', 'dismounted_english', 'mailed_knights', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'mortar', 'basilisk'],
      'london', 5000, true, { chivalry: 55, dread: 40, popeFavor: 74 }
    ),
    scotland: f(
      'scotland', 'Kingdom of Scotland', 'Scotland', 'King Malcolm III', 'King of Scots',
      'catholic', 'western', '#1e4b85', '#f2d04e', '#0d2647', 'Defensive', 'Honorable',
      'Nemo me impune lacessit', 'Fierce northern clans and unbreakable schiltron pike formations defending the Highlands.',
      'Schiltron Wall · +20% Anti-Cavalry',
      ['highland_pikemen', 'highland_nobles', 'gallowglass', 'border_horse', 'highland_archers', 'mailed_knights', 'spear_militia', 'handgunners', 'arquebusiers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'basilisk'],
      'edinburgh', 3500, true, { chivalry: 65, dread: 25, popeFavor: 72 }
    ),
    france: f(
      'france', 'Kingdom of France', 'France', 'King Philip I', 'King of the Franks',
      'catholic', 'western', '#21487a', '#dec064', '#10243d', 'Honorable', 'Expansionist',
      'Montjoie Saint Denis', 'Heartland realm of unmatched heavy chivalric cavalry and proud duchies.',
      'Chivalric Charge · +20% Cavalry Shock',
      ['french_chivalric', 'french_lancers', 'dismounted_chivalric', 'french_voulgiers', 'armored_sergeants', 'crossbowmen', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'mortar', 'basilisk'],
      'paris', 5000, true, { chivalry: 70, dread: 25, popeFavor: 76 }
    ),
    hre: f(
      'hre', 'Holy Roman Empire', 'HRE', 'Emperor Henry IV', 'Emperor of the Romans',
      'catholic', 'imperial', '#353430', '#d8b14c', '#1c1b18', 'Expansionist', 'Defensive',
      'A.E.I.O.U.', 'Central imperial power commanding iron-plated knights and deep German halberd walls.',
      'Imperial Steel · +15% Heavy Armor',
      ['gothic_knights', 'teutonic_knights', 'imperial_knights', 'teutonic_foot', 'zweihanders', 'crossbowmen', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'mortar', 'basilisk'],
      'frankfurt', 6000, true, { chivalry: 50, dread: 45, popeFavor: 42 }
    ),
    spain: f(
      'spain', 'Kingdom of Spain', 'Spain', 'King Alfonso VI', 'King of Castile & Leon',
      'catholic', 'western', '#a64d24', '#e4c266', '#5c2810', 'Zealous', 'Honorable',
      'Santiago y Cierra', 'Iberian crusaders fielding agile jinetes and hardened mountain almogavars.',
      'Reconquista Zeal · +15% Morale',
      ['conquistadores', 'tercio_pikemen', 'almogavars', 'jinetes', 'mailed_knights', 'crossbowmen', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'mortar', 'basilisk'],
      'toledo', 4000, true, { chivalry: 65, dread: 35, popeFavor: 78 }
    ),
    portugal: f(
      'portugal', 'Kingdom of Portugal', 'Portugal', 'Count Henry', 'Lord of Lisbon & Navarre',
      'catholic', 'western', '#2864b5', '#eef2f6', '#163869', 'Mercantile', 'Honorable',
      'In Hoc Signo Vinces', 'Atlantic maritime realm blending resilient Iberian pikemen with bold crusader knights.',
      'Atlantic Reach · +15% Port Trade',
      ['portuguese_knights', 'conquistadores', 'aventuros', 'jinetes', 'crossbowmen', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'mortar', 'basilisk'],
      'lisbon', 3500, true, { chivalry: 60, dread: 25, popeFavor: 72 }
    ),
    venice: f(
      'venice', 'Republic of Venice', 'Venice', 'Doge Domenico Selvo', 'Doge of the Serenissima',
      'catholic', 'italian', '#7d2428', '#d9ad4a', '#421114', 'Mercantile', 'Scheming',
      'Pax Tibi Marce', 'Adriatic maritime republic wealthy enough to buy empires and command veteran heavy foot.',
      'Maritime Trade · +30% Trade Income',
      ['venetian_heavy', 'stradiots', 'venetian_archers', 'armored_sergeants', 'mailed_knights', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'mortar', 'basilisk'],
      'venice', 7000, true, { chivalry: 45, dread: 40, popeFavor: 64 }
    ),
    milan: f(
      'milan', 'Duchy of Milan', 'Milan', 'Duke Goffredo', 'Lord of Lombardy',
      'catholic', 'italian', '#2c6b42', '#e0e3e0', '#163822', 'Scheming', 'Mercantile',
      'Virtus et Fortuna', 'Rich northern Italian city-states famed for Pavise crossbowmen and civic militias.',
      'Civic Arsenal · -15% Siege/Missile Cost',
      ['famiglia_ducale', 'broken_lances', 'genoese_crossbow', 'armored_sergeants', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'mortar', 'basilisk'],
      'milan', 5500, true, { chivalry: 40, dread: 45, popeFavor: 60 }
    ),
    sicily: f(
      'sicily', 'Kingdom of Sicily', 'Sicily', 'King Roger I', 'Count of Sicily & Calabria',
      'catholic', 'italian', '#475569', '#d9a441', '#1e293b', 'Expansionist', 'Scheming',
      'Normans of the South', 'Ambitious Mediterranean Norman kingdom eyeing Africa, Italy, and Greece.',
      'Norman Reach · +15% Army Speed',
      ['norman_knights', 'dismounted_feudal', 'sicilian_muslim_archers', 'crossbowmen', 'armored_sergeants', 'handgunners', 'arquebusiers', 'musketeers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'mortar', 'basilisk'],
      'palermo', 4500, true, { chivalry: 55, dread: 40, popeFavor: 68 }
    ),
    papal: f(
      'papal', 'Papal States', 'Papacy', 'Pope Gregory VII', 'Bishop of Rome',
      'catholic', 'italian', '#b89638', '#f5efe0', '#5e4b17', 'Zealous', 'Honorable',
      'Ad Maiorem Dei Gloriam', 'Guardian of Rome wielding Excommunication and Crusade mandates over Europe.',
      'Seat of St. Peter · Papal Authority',
      ['papal_guard', 'armored_sergeants', 'crossbowmen', 'mailed_knights', 'spear_militia', 'arquebusiers', 'cannon'],
      'rome', 5000, false, { chivalry: 85, dread: 20, popeFavor: 100 }
    ),
    byzantine: f(
      'byzantine', 'Byzantine Empire', 'Byzantium', 'Emperor Alexios I', 'Basileus of the Romans',
      'orthodox', 'byzantine', '#5c2459', '#d8b04d', '#30112e', 'Defensive', 'Scheming',
      'King of Kings', 'Ancient bastion of Constantinople defended by Varangian axes, Cataphracts, and Skutatoi.',
      'Roman Doctrine · +20% Fort Defense',
      ['varangian_guard', 'cataphracts', 'greek_firethrowers', 'vardariotai', 'trebizond_archers', 'skutatoi', 'handgunners', 'arquebusiers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'mortar'],
      'constantinople', 7000, true, { chivalry: 55, dread: 45, popeFavor: 0 }
    ),
    poland: f(
      'poland', 'Kingdom of Poland', 'Poland', 'King Boleslaw II', 'King of Poland',
      'catholic', 'eastern', '#9e262b', '#e5e7eb', '#521114', 'Honorable', 'Expansionist',
      'Pro Fide, Lege et Rege', 'Proud northern plains kingdom fielding thunderous noble lancer hosts.',
      'Winged Tradition · +15% Lancer Charge',
      ['polish_guard', 'polish_nobles', 'armored_sergeants', 'crossbowmen', 'spear_militia', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'basilisk'],
      'krakow', 4000, true, { chivalry: 65, dread: 30, popeFavor: 70 }
    ),
    hungary: f(
      'hungary', 'Kingdom of Hungary', 'Hungary', 'King Ladislaus I', 'Apostolic King of Hungary',
      'catholic', 'eastern', '#356639', '#c93c3c', '#1a331c', 'Defensive', 'Honorable',
      'Regnum Marianum', 'Danubian realm blending Catholic chivalry with swift Magyar horse archery.',
      'Magyar Steppe · Horse Archers & Knights',
      ['royal_banderium', 'magyar_archers', 'mailed_knights', 'armored_sergeants', 'spear_militia', 'handgunners', 'arquebusiers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault'],
      'budapest', 4500, true, { chivalry: 60, dread: 30, popeFavor: 68 }
    ),
    denmark: f(
      'denmark', 'Kingdom of Denmark', 'Denmark', 'King Sweyn II', 'King of the Danes',
      'catholic', 'nordic', '#8c2d2d', '#e5e1d5', '#471515', 'Expansionist', 'Honorable',
      'For Fædreland', 'Baltic sea-lords sending feared great-axe Huscarls south across the Jutland mark.',
      'Huscarl Axes · +15% Melee AP',
      ['huscarls', 'norse_clerics', 'obudshaer', 'norse_archers', 'spear_militia', 'mailed_knights', 'handgunners', 'arquebusiers', 'musketeers', 'pistoliers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'mortar', 'basilisk'],
      'aarhus', 4000, true, { chivalry: 50, dread: 50, popeFavor: 62 }
    ),
    rus: f(
      'rus', 'Principality of Rus', 'Rus', 'Grand Prince Vsevolod', 'Prince of Kiev & Novgorod',
      'orthodox', 'eastern', '#2d526b', '#d9c48c', '#162936', 'Defensive', 'Mercantile',
      'With God & Iron', 'Northern river realm of armored Boyar Druzhina cavalry and hardy axemen.',
      'Northern Rivers · Winter Attrition Immunity',
      ['boyar_druzhina', 'dvor_cavalry', 'berdiche_axemen', 'rus_spearmen', 'rus_archers', 'handgunners', 'arquebusiers', 'musketeers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'ribault', 'basilisk'],
      'novgorod', 4000, true, { chivalry: 55, dread: 40, popeFavor: 0 }
    ),
    turks: f(
      'turks', 'Seljuk Turks', 'Turks', 'Sultan Malik-Shah I', 'Great Sultan of the Seljuks',
      'islamic', 'islamic', '#30706b', '#d8a642', '#173836', 'Expansionist', 'Scheming',
      'Victory by the Bow', 'Anatolian empire sweeping Byzantium and the Levant with deadly horse archers.',
      'Parthian Mastery · +20% Horse Archers',
      ['janissary_heavy', 'janissary_archers', 'janissary_musketeers', 'turk_horse_archers', 'sipahi_lancers', 'ottoman_infantry', 'ghulam_heavy', 'handgunners', 'catapult', 'trebuchet', 'bombard', 'grand_bombard', 'cannon', 'culverin', 'mortar', 'basilisk'],
      'iconium', 5500, true, { chivalry: 45, dread: 55, popeFavor: 0 }
    ),
    egypt: f(
      'egypt', 'Fatimid Egypt', 'Egypt', 'Caliph al-Mustansir', 'Commander of the Faithful',
      'islamic', 'islamic', '#a67b24', '#1c1814', '#523c10', 'Mercantile', 'Zealous',
      'Nile & Crescent', 'Wealthy Cairo caliphate fielding royal Mamluk cavalry and rich Mediterranean trade.',
      'Nile Wealth · +25% Gold Revenue',
      ['mamluks', 'tabardariyya', 'naffatun', 'ghulam_heavy', 'saracen_archers', 'spear_militia', 'handgunners', 'arquebusiers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin', 'mortar'],
      'cairo', 7000, true, { chivalry: 50, dread: 45, popeFavor: 0 }
    ),
    moors: f(
      'moors', 'Almoravid Moors', 'Moors', 'Emir Yusuf ibn Tashfin', 'Emir of the Maghreb & Al-Andalus',
      'islamic', 'islamic', '#9e5c2c', '#f0e2be', '#4f2c13', 'Defensive', 'Zealous',
      'Crescent of the West', 'North African and Andalusian power contesting Iberia with desert horsemen.',
      'Desert Mobility · +15% Speed in Arid',
      ['christian_guard', 'desert_lancers', 'lamtuna_spearmen', 'jinetes', 'ghulam_heavy', 'andalusian_archers', 'handgunners', 'arquebusiers', 'catapult', 'trebuchet', 'bombard', 'cannon', 'culverin'],
      'granada', 4500, true, { chivalry: 55, dread: 40, popeFavor: 0 }
    ),
    rebels: f(
      'rebels', 'Independent / Rebels', 'Rebels', 'Local Governor', 'Free City Council',
      'independent', 'western', '#5c584f', '#bfb8a8', '#2e2c27', 'Defensive', 'Defensive',
      'No Master', 'Unclaimed free towns and defiant barons awaiting conquest or diplomacy.',
      'Independent Garrison',
      ['spear_militia', 'crossbowmen'],
      'jerusalem', 900, false
    ),
  };
}

function makeInitialSettlements(): Settlement[] {
  return buildM2Settlements(createRegiment);
}

function makeInitialArmies(settlements: Settlement[]): Army[] {
  const specs: Array<{
    id: string; name: string; ownerId: FactionId; generalName: string; at: string; units: UnitType[];
  }> = [
    { id: 'a_eng_1', name: 'Royal Norman Host', ownerId: 'england', generalName: 'Prince Robert Curthose', at: 'caen', units: ['english_longbowmen', 'english_longbowmen', 'dismounted_feudal', 'english_billmen', 'mailed_knights', 'trebuchet'] },
    { id: 'a_eng_2', name: 'London Muster', ownerId: 'england', generalName: 'Earl of Wessex', at: 'london', units: ['english_longbowmen', 'english_billmen', 'mailed_knights', 'spear_militia'] },
    { id: 'a_sco_1', name: 'Royal Highland Host', ownerId: 'scotland', generalName: 'Prince Duncan', at: 'edinburgh', units: ['highland_pikemen', 'highland_pikemen', 'highland_nobles', 'border_horse', 'highland_archers'] },
    { id: 'a_fra_1', name: 'Oriflamme Vanguard', ownerId: 'france', generalName: 'Marshal Geoffrey', at: 'paris', units: ['french_chivalric', 'french_chivalric', 'french_voulgiers', 'armored_sergeants', 'crossbowmen', 'trebuchet'] },
    { id: 'a_hre_1', name: 'Imperial Diet Host', ownerId: 'hre', generalName: 'Duke Rudolf', at: 'frankfurt', units: ['imperial_knights', 'teutonic_foot', 'zweihanders', 'zweihanders', 'crossbowmen', 'trebuchet'] },
    { id: 'a_hre_2', name: 'Danubian March', ownerId: 'hre', generalName: 'Margrave Leopold', at: 'vienna', units: ['imperial_knights', 'teutonic_foot', 'zweihanders', 'crossbowmen'] },
    { id: 'a_spa_1', name: 'Army of Castile', ownerId: 'spain', generalName: 'Rodrigo Diaz (El Cid)', at: 'toledo', units: ['almogavars', 'almogavars', 'jinetes', 'conquistadores', 'crossbowmen'] },
    { id: 'a_por_1', name: 'Atlantic Crusade Host', ownerId: 'portugal', generalName: 'Lord Afonso Henriques', at: 'lisbon', units: ['portuguese_knights', 'aventuros', 'aventuros', 'jinetes', 'crossbowmen'] },
    { id: 'a_ven_1', name: 'Lion Guard', ownerId: 'venice', generalName: 'Captain Contarini', at: 'venice', units: ['venetian_heavy', 'venetian_archers', 'stradiots', 'armored_sergeants'] },
    { id: 'a_mil_1', name: 'Lombard League', ownerId: 'milan', generalName: 'Count Visconti', at: 'milan', units: ['genoese_crossbow', 'famiglia_ducale', 'armored_sergeants', 'armored_sergeants'] },
    { id: 'a_sic_1', name: 'Norman South Host', ownerId: 'sicily', generalName: 'Robert Guiscard', at: 'palermo', units: ['norman_knights', 'dismounted_feudal', 'sicilian_muslim_archers', 'armored_sergeants'] },
    { id: 'a_byz_1', name: 'Imperial Tagma', ownerId: 'byzantine', generalName: 'General George Palaiologos', at: 'constantinople', units: ['varangian_guard', 'cataphracts', 'cataphracts', 'vardariotai', 'skutatoi', 'trebuchet'] },
    { id: 'a_tur_1', name: 'Anatolian Horde', ownerId: 'turks', generalName: 'Atabeg Suleiman', at: 'iconium', units: ['turk_horse_archers', 'turk_horse_archers', 'sipahi_lancers', 'ghulam_heavy', 'ottoman_infantry', 'trebuchet'] },
    { id: 'a_tur_2', name: 'Mesopotamian Guard', ownerId: 'turks', generalName: 'Emir Aq Sunqur', at: 'baghdad', units: ['sipahi_lancers', 'turk_horse_archers', 'ghulam_heavy', 'janissary_archers'] },
    { id: 'a_egy_1', name: 'Cairo Caliphate Guard', ownerId: 'egypt', generalName: 'Vizier Badr al-Jamali', at: 'cairo', units: ['mamluks', 'mamluks', 'ghulam_heavy', 'saracen_archers', 'saracen_archers'] },
    { id: 'a_moo_1', name: 'Al-Andalus Host', ownerId: 'moors', generalName: 'General Abu Bakr', at: 'cordoba', units: ['jinetes', 'jinetes', 'desert_lancers', 'lamtuna_spearmen', 'andalusian_archers'] },
    { id: 'a_pol_1', name: 'Crown Banner', ownerId: 'poland', generalName: 'Voivode Sieciech', at: 'krakow', units: ['polish_guard', 'polish_nobles', 'armored_sergeants', 'crossbowmen'] },
    { id: 'a_hun_1', name: 'Danubian Host', ownerId: 'hungary', generalName: 'Palatine Kalman', at: 'budapest', units: ['magyar_archers', 'magyar_archers', 'royal_banderium', 'armored_sergeants'] },
    { id: 'a_den_1', name: 'Raven Guard', ownerId: 'denmark', generalName: 'Jarl Harald', at: 'aarhus', units: ['huscarls', 'obudshaer', 'norse_clerics', 'norse_archers'] },
    { id: 'a_rus_1', name: 'Boyar Host', ownerId: 'rus', generalName: 'Prince Vladimir Monomakh', at: 'kiev', units: ['boyar_druzhina', 'dvor_cavalry', 'berdiche_axemen', 'rus_archers'] },
  ];

  return specs.map((sp) => {
    const s = settlements.find((st) => st.id === sp.at)!;
    return {
      id: sp.id,
      name: sp.name,
      ownerId: sp.ownerId,
      generalName: sp.generalName,
      x: s.x, y: s.y,
      settlementId: s.id,
      targetSettlementId: null,
      path: [],
      segmentProgress: 0,
      fromX: s.x, fromY: s.y, toX: s.x, toY: s.y,
      facing: 1,
      stance: 'balanced',
      regiments: sp.units.map((u) => createRegiment(u, sp.ownerId, 1)),
      inBattleId: null,
      isMarching: false,
      supply: 100,
      movePoints: 100,
      maxMovePoints: 100,
    };
  });
}

function makeInitialRelations(factions: Record<FactionId, Faction>): DiplomaticRelation[] {
  const ids = Object.keys(factions).filter((id) => id !== 'rebels') as FactionId[];
  const list: DiplomaticRelation[] = [];

  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i];
      const b = ids[j];
      const fa = factions[a];
      const fb = factions[b];

      let status: DiplomaticRelation['status'] = 'neutral';
      let attitude = fa.religion === fb.religion ? 10 : -14;
      let trade = false;
      let note = 'Envoys have not yet reached formal terms.';

      // Historical 1080 AD rivalries & ties!
      const pair = [a, b].sort().join('_');
      if (pair === 'england_france') {
        status = 'war'; attitude = -48; note = 'Norman claim over France and Normandy ignites war.';
      } else if (pair === 'byzantine_turks') {
        status = 'war'; attitude = -62; note = 'After Manzikert, Seljuk armies press deep into Anatolia.';
      } else if (pair === 'moors_spain') {
        status = 'war'; attitude = -56; note = 'Reconquista rages across Toledo and Granada.';
      } else if (pair === 'hre_papal') {
        attitude = -36; note = 'The Investiture Controversy strains Rome and Frankfurt.';
      } else if (pair === 'milan_venice') {
        attitude = -22; trade = true; note = 'Bitter commercial rivalry across Lombardy and the Adriatic.';
      } else if (pair === 'england_papal' || pair === 'france_papal' || pair === 'papal_spain') {
        attitude = 32; note = 'Cordial relations with the Holy See.';
      } else if (pair === 'egypt_venice') {
        trade = true; attitude = 18; note = 'Lucrative silk & spice galley trade across Alexandria.';
      } else if (pair === 'byzantine_venice') {
        trade = true; attitude = 14; note = 'Golden Bull maritime trading privileges.';
      } else if (pair === 'byzantine_rus') {
        trade = true; status = 'nap'; attitude = 30; note = 'Shared Orthodox faith and Varangian ties.';
      } else if (pair === 'hungary_poland') {
        status = 'defensive_ally'; trade = true; attitude = 42; note = 'Historic Catholic brotherhood across the Carpathians.';
      } else if (pair === 'england_scotland') {
        status = 'neutral'; attitude = -28; note = 'Border raids simmer along the Scottish Marches.';
      } else if (pair === 'france_scotland') {
        status = 'nap'; attitude = 26; note = 'Shared suspicion of Norman England binds Edinburgh and Paris.';
      } else if (pair === 'moors_portugal') {
        status = 'war'; attitude = -42; note = 'Portuguese knights contest the western frontier against the Almoravids.';
      } else if (pair === 'portugal_spain') {
        attitude = 14; trade = true; note = 'Iberian Christian cousins share tenuous trade and rival claims.';
      } else if (pair === 'egypt_turks') {
        attitude = -24; note = 'Shia-Sunni rivalry for Damascus and Jerusalem.';
      }

      list.push({
        a, b, status, attitude,
        tradeAgreement: trade,
        militaryAccessAB: false,
        militaryAccessBA: false,
        marriageAlliance: false,
        hostageFrom: null,
        hostageSeasons: 0,
        guaranteeBy: null,
        tributeFrom: null,
        tributeAmount: 0,
        tributeRemaining: 0,
        trustMemory: Math.round(attitude * 0.45),
        recentGrievance: attitude < -20 ? Math.abs(Math.round(attitude * 0.4)) : 0,
        warStartYear: status === 'war' ? 1080 : null,
        warScoreA: 0,
        treatyAgeSeasons: trade || status === 'nap' || status === 'defensive_ally' ? 4 : 0,
        lastActionNote: note,
      });
    }
  }
  return list;
}

export function generateWorldMap(settlements: Settlement[]): TileData[][] {
  return generateGeoWorldMap(settlements);
}

export function createInitialGameState(
  playerFactionId: FactionId = 'england',
  campaignMode: 'long' | 'short' = 'long'
): GameState {
  const factions = makeBaseFactions();
  const settlements = makeInitialSettlements();
  const armies = makeInitialArmies(settlements);
  const relations = makeInitialRelations(factions);

  return {
    phase: 'playing',
    playerFactionId,
    campaignMode,
    day: 1,
    season: 'Summer',
    year: 1080,
    seasonIndex: 0,
    speed: 1,
    factions,
    settlements,
    armies,
    relations,
    coalitions: [],
    envoys: [],
    chronicle: [
      {
        id: 'chr_1080_1',
        year: 1080,
        season: 'Summer',
        day: 1,
        category: 'war',
        headline: 'Europe Enters the High Middle Ages (1080 AD)',
        detail: 'England and France clash over Normandy, the Seljuks press Byzantium in Anatolia, and Spain fights the Reconquista.',
        factionIds: ['england', 'france', 'byzantine', 'turks', 'spain', 'moors'],
        focusSettlementId: 'caen',
      },
      {
        id: 'chr_1080_2',
        year: 1080,
        season: 'Summer',
        day: 1,
        category: 'papacy',
        headline: 'Investiture Crisis in Rome',
        detail: 'Pope Gregory VII eyes the Holy Roman Emperor closely. Catholic kings may lobby Rome for Excommunication or Crusades.',
        factionIds: ['papal', 'hre'],
        focusSettlementId: 'rome',
      },
    ],
    activeBattle: null,
    pendingMapBattleId: null,
    callouts: [],
    crusadeTargetId: null,
    victoryTarget: campaignMode === 'short' ? (playerFactionId === 'denmark' || playerFactionId === 'turks' ? 20 : 15) : 45,
    victoryReason: '',
    lastSaveDay: 1,
    diplomacyCooldowns: {},
    aiDiplomaticTimer: 16,
    totalTreatiesSigned: 0,
    totalVassalsGained: 0,
    totalLandBought: 0,
    totalBattlesWon: 0,
    totalBribes: 0,
    turnNumber: 1,
    lastTurnSummary: ['Turn 1 · Summer 1080 AD — Medieval II Grand Campaign (1080–1530 AD · 225 turns, 2 years per turn).'],
    pendingEvent: null,
    campaignWonContinued: false,
  };
}
