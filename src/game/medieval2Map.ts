import {
  BiomeType,
  CultureStyle,
  FactionId,
  Settlement,
  SpecialtyType,
  TileData,
  UnitType,
} from './types';

export const MAP_COLS = 96;
export const MAP_ROWS = 60;

// Geographic projection bounds matching the full Total War: Medieval II Old World map
// West: Arguin & Ireland (-17.5°W) -> East: Merv & Persia (+63.5°E)
// North: Norway/Sweden/Novgorod (+62.0°N) -> South: Timbuktu & Dongola (+15.5°N)
export const LON_MIN = -17.5;
export const LON_MAX = 63.5;
export const LAT_MAX = 62.0;
export const LAT_MIN = 15.5;

export function geoToGrid(lon: number, lat: number): { x: number; y: number } {
  const x = ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * (MAP_COLS - 1);
  const y = ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * (MAP_ROWS - 1);
  return { x, y };
}

export function gridToGeo(x: number, y: number): { lon: number; lat: number } {
  const lon = LON_MIN + (x / (MAP_COLS - 1)) * (LON_MAX - LON_MIN);
  const lat = LAT_MAX - (y / (MAP_ROWS - 1)) * (LAT_MAX - LAT_MIN);
  return { lon, lat };
}

// High-resolution real-world coastline polygons in [lon, lat] degrees
export const POLY_MAIN_EUROPE: Array<[number, number]> = [
  // Iberia Atlantic -> Biscay -> France -> Channel -> Low Countries
  [-9.3, 38.7], [-8.9, 37.0], [-7.5, 37.2], [-6.2, 36.5], [-5.4, 36.1],
  [-4.4, 36.7], [-2.1, 36.8], [-0.5, 38.4], [0.1, 39.5], [0.8, 40.9],
  [2.2, 41.4], [3.2, 42.4], [3.0, 43.3], [5.4, 43.3], [7.3, 43.7],
  // Italy Liguria -> West Coast -> Boot (Calabria -> Apulia) -> Adriatic
  [8.9, 44.4], [10.3, 43.7], [11.9, 42.0], [12.6, 41.5], [14.2, 40.8],
  [15.8, 38.2], [16.6, 38.9], [17.2, 40.4], [18.5, 40.1], [16.9, 41.1],
  [15.8, 41.9], [14.2, 42.5], [12.6, 44.1], [12.3, 45.4], [13.8, 45.6],
  // Dalmatia -> Greece -> Peloponnese -> Aegean -> Thrace -> Bosporus
  [15.2, 44.1], [16.4, 43.5], [18.1, 42.6], [19.4, 41.3], [20.0, 39.8],
  [21.4, 38.3], [22.0, 36.9], [23.3, 36.6], [23.8, 37.9], [22.8, 39.3],
  [23.0, 40.6], [24.2, 40.3], [26.0, 40.9], [27.5, 41.1], [29.0, 41.2],
  // Black Sea West & North -> Crimea -> Azov -> Caucasus
  [27.9, 42.5], [28.6, 44.2], [29.8, 45.4], [30.7, 46.5], [32.7, 46.1],
  [33.5, 44.5], [36.5, 45.3], [35.4, 46.1], [38.9, 47.1], [37.9, 45.0],
  [39.7, 43.6], [41.5, 41.7],
  // Eastern landmass continuing north to Ural/Volga/Novgorod/Baltic
  [63.5, 41.5], [63.5, 62.0], [21.6, 62.0], [21.2, 60.6], [24.8, 60.0], [29.2, 60.0],
  [29.0, 59.4], [24.0, 59.4], [24.2, 57.0],
  [21.0, 56.5], [19.9, 54.7], [18.6, 54.4], [14.2, 53.9], [11.0, 54.4],
  // Jutland (Denmark) -> North Sea -> English Channel -> Brittany -> Biscay
  [10.2, 55.6], [10.6, 57.7], [8.5, 56.8], [8.2, 54.9], [8.6, 53.6],
  [6.0, 53.2], [4.5, 52.0], [3.2, 51.3], [1.8, 50.9], [0.1, 49.5],
  [-1.6, 48.6], [-4.5, 48.4], [-3.0, 47.4], [-1.3, 45.8], [-1.6, 43.5],
  [-4.2, 43.4], [-8.8, 43.4], [-9.3, 42.1], [-8.8, 41.1],
];

export const POLY_SCANDINAVIA: Array<[number, number]> = [
  [5.0, 62.0], [18.5, 62.0], [18.8, 60.5], [18.1, 59.2], [16.5, 56.8],
  [14.2, 55.4], [12.9, 55.6], [12.5, 56.5], [11.2, 58.6], [10.5, 59.9],
  [8.2, 58.1], [5.8, 59.0], [5.0, 60.8],
];

export const POLY_BRITAIN: Array<[number, number]> = [
  [-5.7, 50.1], [-3.0, 50.6], [-0.2, 50.8], [1.4, 51.3], [1.7, 52.6],
  [0.2, 53.2], [-0.4, 54.2], [-1.6, 55.5], [-2.9, 56.0], [-1.8, 57.6],
  [-3.8, 58.6], [-5.2, 58.4], [-5.7, 56.5], [-4.8, 55.0], [-3.6, 54.2],
  [-3.0, 53.4], [-4.6, 53.2], [-5.1, 51.8], [-3.1, 51.5], [-4.2, 51.1],
];

export const POLY_IRELAND: Array<[number, number]> = [
  [-9.8, 51.6], [-6.9, 52.1], [-6.1, 53.3], [-5.5, 54.6], [-7.5, 55.3],
  [-9.1, 54.4], [-10.0, 53.5], [-9.9, 52.5],
];

export const POLY_ANATOLIA_ASIA: Array<[number, number]> = [
  [26.2, 38.4], [26.3, 40.0], [28.0, 40.4], [29.2, 41.1], [31.5, 41.4],
  [35.2, 42.0], [38.0, 41.0], [41.5, 41.6], [63.5, 41.6], [63.5, 15.5],
  [48.5, 15.5], [47.5, 29.8], [48.2, 30.2], [44.2, 24.5], [39.5, 22.0],
  [36.5, 29.5], [34.9, 29.6], [34.3, 31.3], [35.1, 32.8], [35.8, 34.4],
  [36.1, 36.6], [34.6, 36.7], [32.4, 36.1], [30.6, 36.8], [28.4, 36.6],
  [27.1, 37.3],
];

export const POLY_NORTH_AFRICA: Array<[number, number]> = [
  [-17.5, 15.5], [-17.5, 21.0], [-14.0, 27.0], [-9.6, 30.5], [-9.2, 32.5],
  [-6.8, 34.2], [-5.9, 35.8], [-3.0, 35.2], [-0.6, 35.7], [3.1, 36.8],
  [7.8, 36.9], [10.4, 37.1], [11.0, 35.8], [10.1, 33.9], [13.2, 32.9],
  [16.0, 31.3], [20.1, 32.1], [22.8, 32.8], [25.2, 31.6], [29.9, 31.2],
  [32.5, 31.2], [33.8, 29.9], [34.5, 27.8], [36.9, 24.0], [39.5, 15.5],
];

export const POLY_CORSICA: Array<[number, number]> = [
  [8.6, 42.9], [9.5, 42.9], [9.4, 41.4], [8.6, 41.5],
];
export const POLY_SARDINIA: Array<[number, number]> = [
  [8.2, 41.1], [9.7, 41.0], [9.7, 39.1], [8.4, 39.0],
];
export const POLY_SICILY: Array<[number, number]> = [
  [12.4, 38.2], [15.6, 38.3], [15.2, 36.7], [13.7, 37.0], [12.4, 37.6],
];
export const POLY_BALEARICS: Array<[number, number]> = [
  [2.3, 39.9], [3.5, 39.8], [3.2, 39.2], [2.2, 39.4],
];
export const POLY_CRETE: Array<[number, number]> = [
  [23.6, 35.6], [26.3, 35.3], [26.1, 34.9], [23.7, 35.2],
];
export const POLY_RHODES: Array<[number, number]> = [
  [27.6, 36.5], [28.4, 36.4], [28.1, 35.8], [27.5, 35.9],
];
export const POLY_CYPRUS: Array<[number, number]> = [
  [32.3, 35.1], [34.5, 35.7], [34.1, 34.7], [32.4, 34.7],
];

// Major seas cut out of landmass polygons (Caspian Sea, Persian Gulf, Red Sea, Black Sea)
export const SEA_CASPIAN: Array<[number, number]> = [
  [47.0, 46.8], [52.2, 46.4], [54.0, 42.0], [53.2, 36.8], [49.4, 37.0],
  [48.5, 40.5], [47.2, 43.2],
];
export const SEA_PERSIAN_GULF: Array<[number, number]> = [
  [47.6, 30.3], [49.6, 29.8], [56.2, 26.8], [58.0, 24.5], [52.0, 24.0], [47.8, 28.0],
];
export const SEA_BLACK: Array<[number, number]> = [
  [27.8, 41.4], [28.1, 43.6], [30.4, 46.2], [33.0, 45.8], [34.0, 44.3],
  [36.5, 45.1], [38.2, 44.8], [41.7, 41.7], [37.8, 41.0], [34.8, 42.0], [29.2, 41.2],
];
export const SEA_RED: Array<[number, number]> = [
  [32.5, 29.9], [33.8, 29.6], [35.0, 27.9], [39.1, 21.8], [43.2, 15.5],
  [39.6, 15.5], [36.9, 22.5], [34.2, 27.2], [32.3, 29.5],
];

// Major historical rivers in real [lon, lat] polylines (rendered onto the world canvas)
export const WORLD_RIVERS: Array<{ name: string; pts: Array<[number, number]>; width?: number }> = [
  { name: 'Thames', pts: [[-1.8, 51.7], [-0.9, 51.4], [0.2, 51.5], [1.1, 51.5]], width: 1.4 },
  { name: 'Seine', pts: [[4.5, 47.7], [3.0, 48.5], [2.3, 48.9], [1.1, 49.4], [0.1, 49.4]], width: 1.7 },
  { name: 'Loire', pts: [[4.1, 45.5], [2.5, 47.1], [0.7, 47.4], [-0.6, 47.4], [-2.2, 47.3]], width: 1.7 },
  { name: 'Rhone', pts: [[8.2, 46.5], [6.2, 46.1], [4.8, 45.7], [4.8, 44.2], [4.8, 43.3]], width: 1.8 },
  { name: 'Rhine', pts: [[8.6, 46.6], [7.6, 47.6], [8.3, 49.4], [6.9, 51.2], [4.5, 51.9]], width: 2.1 },
  { name: 'Elbe', pts: [[15.6, 50.6], [13.7, 51.1], [11.6, 52.1], [9.9, 53.6], [8.7, 53.9]], width: 1.8 },
  { name: 'Danube', pts: [[8.5, 48.0], [11.5, 48.8], [13.5, 48.6], [16.4, 48.2], [19.0, 47.5], [20.5, 44.8], [24.0, 43.8], [27.9, 44.4], [29.7, 45.2]], width: 2.6 },
  { name: 'Po', pts: [[7.6, 45.0], [9.6, 45.0], [11.6, 44.9], [12.4, 44.9]], width: 1.6 },
  { name: 'Vistula', pts: [[19.5, 49.9], [20.0, 50.1], [21.0, 52.2], [18.6, 53.0], [18.6, 54.3]], width: 1.9 },
  { name: 'Dnieper', pts: [[33.4, 55.6], [32.0, 54.8], [30.5, 50.4], [35.0, 48.4], [32.6, 46.5]], width: 2.4 },
  { name: 'Don', pts: [[38.3, 53.9], [39.2, 51.7], [43.5, 48.9], [39.4, 47.2]], width: 2.0 },
  { name: 'Volga', pts: [[35.5, 56.8], [44.0, 56.3], [49.1, 55.7], [48.4, 51.5], [44.5, 48.7], [48.0, 46.2]], width: 2.7 },
  { name: 'Tigris', pts: [[40.2, 37.9], [43.1, 36.3], [44.4, 33.3], [47.8, 30.5]], width: 2.0 },
  { name: 'Euphrates', pts: [[39.0, 38.5], [38.0, 36.2], [40.2, 35.3], [43.8, 33.2], [47.8, 30.5]], width: 2.1 },
  { name: 'Nile', pts: [[31.8, 16.0], [31.5, 19.2], [32.9, 24.1], [31.2, 30.0], [30.4, 31.3]], width: 2.8 },
  { name: 'NileEast', pts: [[31.2, 30.0], [32.3, 31.2]], width: 1.8 },
  { name: 'Tagus', pts: [[-1.7, 40.3], [-4.0, 39.8], [-7.5, 39.6], [-9.2, 38.7]], width: 1.5 },
  { name: 'Ebro', pts: [[-4.0, 43.0], [-1.6, 42.1], [-0.9, 41.6], [0.8, 40.7]], width: 1.5 },
  { name: 'AmuDarya', pts: [[63.5, 38.2], [62.0, 39.2], [60.2, 41.5], [58.8, 43.5]], width: 1.8 },
  { name: 'Niger', pts: [[-6.5, 15.5], [-4.2, 16.0], [-3.0, 16.7], [-0.5, 16.3]], width: 2.0 },
];

function inPoly(x: number, y: number, pts: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isLandGeo(lon: number, lat: number): boolean {
  if (inPoly(lon, lat, SEA_BLACK)) return false;
  if (inPoly(lon, lat, SEA_CASPIAN)) return false;
  if (inPoly(lon, lat, SEA_PERSIAN_GULF)) return false;
  if (inPoly(lon, lat, SEA_RED)) return false;
  return (
    inPoly(lon, lat, POLY_MAIN_EUROPE) ||
    inPoly(lon, lat, POLY_SCANDINAVIA) ||
    inPoly(lon, lat, POLY_BRITAIN) ||
    inPoly(lon, lat, POLY_IRELAND) ||
    inPoly(lon, lat, POLY_ANATOLIA_ASIA) ||
    inPoly(lon, lat, POLY_NORTH_AFRICA) ||
    inPoly(lon, lat, POLY_CORSICA) ||
    inPoly(lon, lat, POLY_SARDINIA) ||
    inPoly(lon, lat, POLY_SICILY) ||
    inPoly(lon, lat, POLY_BALEARICS) ||
    inPoly(lon, lat, POLY_CRETE) ||
    inPoly(lon, lat, POLY_RHODES) ||
    inPoly(lon, lat, POLY_CYPRUS)
  );
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

interface ProvSpec {
  id: string;
  name: string;
  region: string;
  owner: FactionId;
  lon: number;
  lat: number;
  tier: Settlement['tier'];
  biome: BiomeType;
  specialty: SpecialtyType;
  culture: CultureStyle;
  isCapital: boolean;
  isCastle: boolean;
  hasPort: boolean;
  garrison: UnitType[];
  neighbors: string[];
}

// Complete Total War: Medieval II Grand Campaign Old World Province Set (111 Provinces!)
const PROV_SPECS: ProvSpec[] = [
  // === BRITISH ISLES (7) ===
  { id: 'london', name: 'London', region: 'Wessex', owner: 'england', lon: -0.1, lat: 51.5, tier: 4, biome: 'meadow', specialty: 'silver', culture: 'western', isCapital: true, isCastle: false, hasPort: true, garrison: ['english_longbowmen', 'dismounted_feudal', 'english_billmen'], neighbors: ['nottingham', 'caernarvon', 'caen', 'bruges'] },
  { id: 'nottingham', name: 'Nottingham', region: 'Mercia', owner: 'england', lon: -1.15, lat: 52.95, tier: 3, biome: 'forest', specialty: 'timber', culture: 'western', isCapital: false, isCastle: true, hasPort: false, garrison: ['english_longbowmen', 'english_billmen', 'spear_militia'], neighbors: ['london', 'caernarvon', 'york'] },
  { id: 'caernarvon', name: 'Caernarvon', region: 'Wales', owner: 'rebels', lon: -3.20, lat: 52.90, tier: 2, biome: 'highland', specialty: 'iron', culture: 'western', isCapital: false, isCastle: true, hasPort: true, garrison: ['highland_archers', 'spear_militia'], neighbors: ['london', 'nottingham', 'york', 'dublin'] },
  { id: 'york', name: 'York', region: 'Northumbria', owner: 'rebels', lon: -1.08, lat: 53.96, tier: 2, biome: 'meadow', specialty: 'grain', culture: 'western', isCapital: false, isCastle: false, hasPort: false, garrison: ['crossbowmen', 'spear_militia'], neighbors: ['nottingham', 'caernarvon', 'edinburgh', 'dublin'] },
  { id: 'edinburgh', name: 'Edinburgh', region: 'Lothian', owner: 'scotland', lon: -3.19, lat: 55.95, tier: 3, biome: 'highland', specialty: 'iron', culture: 'western', isCapital: true, isCastle: false, hasPort: true, garrison: ['highland_pikemen', 'highland_nobles', 'highland_archers'], neighbors: ['york', 'inverness', 'dublin'] },
  { id: 'inverness', name: 'Inverness', region: 'Highlands', owner: 'rebels', lon: -3.80, lat: 57.10, tier: 2, biome: 'highland', specialty: 'timber', culture: 'western', isCapital: false, isCastle: true, hasPort: true, garrison: ['highland_pikemen', 'spear_militia'], neighbors: ['edinburgh', 'oslo'] },
  { id: 'dublin', name: 'Dublin', region: 'Leinster', owner: 'rebels', lon: -6.26, lat: 53.35, tier: 2, biome: 'meadow', specialty: 'grain', culture: 'western', isCapital: false, isCastle: false, hasPort: true, garrison: ['gallowglass', 'spear_militia'], neighbors: ['caernarvon', 'york', 'edinburgh', 'rennes'] },

  // === FRANCE & LOW COUNTRIES (11) ===
  { id: 'caen', name: 'Caen', region: 'Normandy', owner: 'england', lon: -0.45, lat: 48.75, tier: 3, biome: 'coastal', specialty: 'horses', culture: 'western', isCapital: false, isCastle: true, hasPort: true, garrison: ['mailed_knights', 'english_longbowmen', 'spear_militia'], neighbors: ['london', 'rennes', 'angers', 'paris', 'bruges'] },
  { id: 'rennes', name: 'Rennes', region: 'Brittany', owner: 'rebels', lon: -1.68, lat: 48.11, tier: 2, biome: 'coastal', specialty: 'timber', culture: 'western', isCapital: false, isCastle: true, hasPort: true, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['dublin', 'caen', 'angers', 'bordeaux'] },
  { id: 'angers', name: 'Angers', region: 'Anjou', owner: 'france', lon: -0.55, lat: 47.47, tier: 2, biome: 'river', specialty: 'grain', culture: 'western', isCapital: false, isCastle: true, hasPort: false, garrison: ['french_voulgiers', 'crossbowmen'], neighbors: ['caen', 'rennes', 'paris', 'bordeaux', 'dijon'] },
  { id: 'bordeaux', name: 'Bordeaux', region: 'Gascony', owner: 'rebels', lon: -0.58, lat: 44.84, tier: 3, biome: 'coastal', specialty: 'grain', culture: 'western', isCapital: false, isCastle: false, hasPort: true, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['rennes', 'angers', 'toulouse', 'pamplona'] },
  { id: 'toulouse', name: 'Toulouse', region: 'Languedoc', owner: 'france', lon: 1.44, lat: 43.60, tier: 3, biome: 'meadow', specialty: 'grain', culture: 'western', isCapital: false, isCastle: true, hasPort: false, garrison: ['french_voulgiers', 'crossbowmen'], neighbors: ['bordeaux', 'dijon', 'marseille', 'pamplona', 'zaragoza'] },
  { id: 'paris', name: 'Paris', region: 'Ile-de-France', owner: 'france', lon: 2.35, lat: 48.86, tier: 4, biome: 'river', specialty: 'silver', culture: 'western', isCapital: true, isCastle: false, hasPort: false, garrison: ['french_chivalric', 'french_voulgiers', 'crossbowmen'], neighbors: ['caen', 'angers', 'bruges', 'rheims', 'dijon'] },
  { id: 'rheims', name: 'Rheims', region: 'Champagne', owner: 'france', lon: 4.03, lat: 49.26, tier: 2, biome: 'meadow', specialty: 'grain', culture: 'western', isCapital: false, isCastle: false, hasPort: false, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['paris', 'bruges', 'antwerp', 'metz', 'dijon'] },
  { id: 'dijon', name: 'Dijon', region: 'Burgundy', owner: 'rebels', lon: 5.04, lat: 47.32, tier: 3, biome: 'forest', specialty: 'iron', culture: 'western', isCapital: false, isCastle: false, hasPort: false, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['paris', 'angers', 'rheims', 'metz', 'bern', 'marseille', 'toulouse'] },
  { id: 'marseille', name: 'Marseille', region: 'Provence', owner: 'france', lon: 5.37, lat: 43.65, tier: 3, biome: 'coastal', specialty: 'silver', culture: 'western', isCapital: false, isCastle: false, hasPort: true, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['toulouse', 'dijon', 'bern', 'genoa', 'ajaccio', 'palma'] },
  { id: 'bruges', name: 'Bruges', region: 'Flanders', owner: 'rebels', lon: 3.40, lat: 50.85, tier: 3, biome: 'coastal', specialty: 'silver', culture: 'western', isCapital: false, isCastle: false, hasPort: true, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['london', 'caen', 'paris', 'rheims', 'antwerp'] },
  { id: 'antwerp', name: 'Antwerp', region: 'Brabant', owner: 'rebels', lon: 4.40, lat: 51.22, tier: 3, biome: 'coastal', specialty: 'silver', culture: 'imperial', isCapital: false, isCastle: false, hasPort: true, garrison: ['zweihanders', 'crossbowmen'], neighbors: ['bruges', 'rheims', 'metz', 'frankfurt', 'hamburg'] },

  // === IBERIA & BALEARICS (9) ===
  { id: 'lisbon', name: 'Lisbon', region: 'Portugal', owner: 'portugal', lon: -9.14, lat: 38.72, tier: 3, biome: 'coastal', specialty: 'silver', culture: 'western', isCapital: true, isCastle: false, hasPort: true, garrison: ['portuguese_knights', 'aventuros', 'crossbowmen'], neighbors: ['leon', 'toledo', 'cordoba'] },
  { id: 'leon', name: 'Leon', region: 'Galicia & Leon', owner: 'spain', lon: -5.57, lat: 42.60, tier: 2, biome: 'highland', specialty: 'iron', culture: 'western', isCapital: false, isCastle: true, hasPort: false, garrison: ['almogavars', 'spear_militia'], neighbors: ['lisbon', 'pamplona', 'toledo'] },
  { id: 'pamplona', name: 'Pamplona', region: 'Navarre', owner: 'portugal', lon: -1.64, lat: 42.81, tier: 2, biome: 'highland', specialty: 'iron', culture: 'western', isCapital: false, isCastle: true, hasPort: false, garrison: ['aventuros', 'jinetes'], neighbors: ['bordeaux', 'toulouse', 'leon', 'toledo', 'zaragoza'] },
  { id: 'toledo', name: 'Toledo', region: 'Castile', owner: 'spain', lon: -4.02, lat: 39.86, tier: 4, biome: 'arid', specialty: 'iron', culture: 'western', isCapital: true, isCastle: true, hasPort: false, garrison: ['almogavars', 'jinetes', 'mailed_knights'], neighbors: ['lisbon', 'leon', 'pamplona', 'zaragoza', 'valencia', 'cordoba'] },
  { id: 'zaragoza', name: 'Zaragoza', region: 'Aragon', owner: 'rebels', lon: -0.88, lat: 41.65, tier: 2, biome: 'river', specialty: 'grain', culture: 'western', isCapital: false, isCastle: true, hasPort: false, garrison: ['almogavars', 'spear_militia'], neighbors: ['toulouse', 'pamplona', 'toledo', 'valencia'] },
  { id: 'valencia', name: 'Valencia', region: 'Valencia', owner: 'rebels', lon: -1.15, lat: 39.45, tier: 3, biome: 'coastal', specialty: 'grain', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['jinetes', 'spear_militia'], neighbors: ['toledo', 'zaragoza', 'granada', 'palma'] },
  { id: 'cordoba', name: 'Cordoba', region: 'Andalusia', owner: 'moors', lon: -4.78, lat: 37.88, tier: 3, biome: 'arid', specialty: 'silk', culture: 'islamic', isCapital: true, isCastle: false, hasPort: false, garrison: ['lamtuna_spearmen', 'jinetes', 'andalusian_archers'], neighbors: ['lisbon', 'toledo', 'granada', 'marrakesh'] },
  { id: 'granada', name: 'Granada', region: 'Granada', owner: 'moors', lon: -3.60, lat: 37.35, tier: 3, biome: 'arid', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: true, hasPort: true, garrison: ['christian_guard', 'jinetes', 'andalusian_archers'], neighbors: ['valencia', 'cordoba', 'algiers', 'marrakesh'] },
  { id: 'palma', name: 'Palma', region: 'Balearics', owner: 'rebels', lon: 2.55, lat: 39.55, tier: 2, biome: 'coastal', specialty: 'silver', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['jinetes', 'saracen_archers'], neighbors: ['marseille', 'valencia', 'algiers', 'cagliari'] },

  // === HOLY ROMAN EMPIRE & SWISS (11) ===
  { id: 'hamburg', name: 'Hamburg', region: 'Saxony', owner: 'hre', lon: 9.99, lat: 53.55, tier: 3, biome: 'coastal', specialty: 'timber', culture: 'imperial', isCapital: false, isCastle: false, hasPort: true, garrison: ['zweihanders', 'crossbowmen'], neighbors: ['antwerp', 'aarhus', 'stettin', 'magdeburg', 'frankfurt'] },
  { id: 'magdeburg', name: 'Magdeburg', region: 'Brandenburg', owner: 'rebels', lon: 11.63, lat: 52.12, tier: 2, biome: 'river', specialty: 'grain', culture: 'imperial', isCapital: false, isCastle: false, hasPort: false, garrison: ['zweihanders', 'spear_militia'], neighbors: ['hamburg', 'stettin', 'breslau', 'prague', 'nuremberg', 'frankfurt'] },
  { id: 'stettin', name: 'Stettin', region: 'Pomerania', owner: 'hre', lon: 14.55, lat: 53.43, tier: 2, biome: 'coastal', specialty: 'timber', culture: 'imperial', isCapital: false, isCastle: true, hasPort: true, garrison: ['teutonic_foot', 'crossbowmen'], neighbors: ['hamburg', 'magdeburg', 'thorn', 'breslau', 'aarhus'] },
  { id: 'frankfurt', name: 'Frankfurt', region: 'Franconia', owner: 'hre', lon: 8.68, lat: 50.11, tier: 4, biome: 'river', specialty: 'iron', culture: 'imperial', isCapital: true, isCastle: false, hasPort: false, garrison: ['imperial_knights', 'teutonic_foot', 'zweihanders'], neighbors: ['antwerp', 'hamburg', 'magdeburg', 'nuremberg', 'metz', 'bern'] },
  { id: 'metz', name: 'Metz', region: 'Lorraine', owner: 'rebels', lon: 6.18, lat: 49.12, tier: 2, biome: 'forest', specialty: 'iron', culture: 'imperial', isCapital: false, isCastle: true, hasPort: false, garrison: ['teutonic_foot', 'crossbowmen'], neighbors: ['antwerp', 'rheims', 'dijon', 'bern', 'frankfurt'] },
  { id: 'nuremberg', name: 'Nuremberg', region: 'Bavaria', owner: 'hre', lon: 11.08, lat: 49.45, tier: 3, biome: 'forest', specialty: 'iron', culture: 'imperial', isCapital: false, isCastle: false, hasPort: false, garrison: ['teutonic_foot', 'crossbowmen'], neighbors: ['frankfurt', 'magdeburg', 'prague', 'vienna', 'innsbruck', 'bern'] },
  { id: 'bern', name: 'Bern', region: 'Helvetia', owner: 'rebels', lon: 7.45, lat: 46.95, tier: 2, biome: 'highland', specialty: 'silver', culture: 'imperial', isCapital: false, isCastle: true, hasPort: false, garrison: ['zweihanders', 'crossbowmen'], neighbors: ['metz', 'dijon', 'marseille', 'genoa', 'milan', 'innsbruck', 'nuremberg', 'frankfurt'] },
  { id: 'innsbruck', name: 'Innsbruck', region: 'Tyrol', owner: 'hre', lon: 11.40, lat: 47.26, tier: 2, biome: 'highland', specialty: 'silver', culture: 'imperial', isCapital: false, isCastle: true, hasPort: false, garrison: ['zweihanders', 'spear_militia'], neighbors: ['bern', 'nuremberg', 'vienna', 'venice', 'milan'] },
  { id: 'prague', name: 'Prague', region: 'Bohemia', owner: 'rebels', lon: 14.43, lat: 50.08, tier: 3, biome: 'meadow', specialty: 'silver', culture: 'imperial', isCapital: false, isCastle: false, hasPort: false, garrison: ['imperial_knights', 'zweihanders'], neighbors: ['magdeburg', 'breslau', 'krakow', 'vienna', 'nuremberg'] },
  { id: 'vienna', name: 'Vienna', region: 'Austria', owner: 'hre', lon: 16.37, lat: 48.21, tier: 3, biome: 'river', specialty: 'grain', culture: 'imperial', isCapital: false, isCastle: false, hasPort: false, garrison: ['teutonic_foot', 'crossbowmen'], neighbors: ['nuremberg', 'prague', 'krakow', 'budapest', 'zagreb', 'venice', 'innsbruck'] },
  { id: 'breslau', name: 'Breslau', region: 'Silesia', owner: 'poland', lon: 17.04, lat: 51.11, tier: 2, biome: 'river', specialty: 'grain', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['polish_nobles', 'spear_militia'], neighbors: ['stettin', 'magdeburg', 'prague', 'krakow', 'thorn'] },

  // === ITALY & MEDITERRANEAN ISLANDS (10) ===
  { id: 'milan', name: 'Milan', region: 'Lombardy', owner: 'milan', lon: 9.19, lat: 45.46, tier: 4, biome: 'river', specialty: 'silver', culture: 'italian', isCapital: true, isCastle: false, hasPort: false, garrison: ['genoese_crossbow', 'armored_sergeants', 'mailed_knights'], neighbors: ['bern', 'innsbruck', 'venice', 'bologna', 'genoa'] },
  { id: 'genoa', name: 'Genoa', region: 'Liguria', owner: 'milan', lon: 8.95, lat: 44.41, tier: 3, biome: 'coastal', specialty: 'silk', culture: 'italian', isCapital: false, isCastle: false, hasPort: true, garrison: ['genoese_crossbow', 'armored_sergeants'], neighbors: ['marseille', 'bern', 'milan', 'florence', 'ajaccio'] },
  { id: 'venice', name: 'Venice', region: 'Venetia', owner: 'venice', lon: 11.95, lat: 45.75, tier: 4, biome: 'coastal', specialty: 'silk', culture: 'italian', isCapital: true, isCastle: false, hasPort: true, garrison: ['venetian_heavy', 'venetian_archers', 'stradiots'], neighbors: ['innsbruck', 'vienna', 'zagreb', 'ragusa', 'bologna', 'milan'] },
  { id: 'bologna', name: 'Bologna', region: 'Emilia', owner: 'hre', lon: 11.34, lat: 44.49, tier: 3, biome: 'meadow', specialty: 'grain', culture: 'italian', isCapital: false, isCastle: false, hasPort: false, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['milan', 'venice', 'florence', 'rome'] },
  { id: 'florence', name: 'Florence', region: 'Tuscany', owner: 'rebels', lon: 11.25, lat: 43.77, tier: 3, biome: 'meadow', specialty: 'silver', culture: 'italian', isCapital: false, isCastle: false, hasPort: true, garrison: ['crossbowmen', 'spear_militia'], neighbors: ['genoa', 'bologna', 'rome', 'ajaccio'] },
  { id: 'rome', name: 'Rome', region: 'Latium', owner: 'papal', lon: 12.50, lat: 41.90, tier: 4, biome: 'meadow', specialty: 'relic', culture: 'italian', isCapital: true, isCastle: false, hasPort: true, garrison: ['papal_guard', 'armored_sergeants', 'crossbowmen'], neighbors: ['florence', 'bologna', 'naples', 'cagliari'] },
  { id: 'naples', name: 'Naples', region: 'Campania', owner: 'sicily', lon: 14.27, lat: 40.85, tier: 3, biome: 'coastal', specialty: 'grain', culture: 'italian', isCapital: false, isCastle: false, hasPort: true, garrison: ['dismounted_feudal', 'sicilian_muslim_archers'], neighbors: ['rome', 'ragusa', 'durazzo', 'palermo'] },
  { id: 'palermo', name: 'Palermo', region: 'Sicily', owner: 'sicily', lon: 13.45, lat: 37.90, tier: 4, biome: 'coastal', specialty: 'grain', culture: 'italian', isCapital: true, isCastle: true, hasPort: true, garrison: ['norman_knights', 'dismounted_feudal', 'sicilian_muslim_archers'], neighbors: ['naples', 'cagliari', 'tunis', 'iraklion'] },
  { id: 'cagliari', name: 'Cagliari', region: 'Sardinia', owner: 'rebels', lon: 8.95, lat: 39.85, tier: 2, biome: 'coastal', specialty: 'silver', culture: 'italian', isCapital: false, isCastle: false, hasPort: true, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['ajaccio', 'rome', 'palermo', 'tunis', 'palma'] },
  { id: 'ajaccio', name: 'Ajaccio', region: 'Corsica', owner: 'rebels', lon: 8.74, lat: 41.92, tier: 2, biome: 'highland', specialty: 'timber', culture: 'italian', isCapital: false, isCastle: true, hasPort: true, garrison: ['spear_militia', 'crossbowmen'], neighbors: ['marseille', 'genoa', 'florence', 'cagliari'] },

  // === SCANDINAVIA & BALTIC (7) ===
  { id: 'aarhus', name: 'Aarhus', region: 'Jutland', owner: 'denmark', lon: 9.55, lat: 56.15, tier: 3, biome: 'coastal', specialty: 'timber', culture: 'nordic', isCapital: true, isCastle: true, hasPort: true, garrison: ['huscarls', 'spear_militia', 'mailed_knights'], neighbors: ['hamburg', 'stettin', 'oslo', 'stockholm'] },
  { id: 'oslo', name: 'Oslo', region: 'Norway', owner: 'rebels', lon: 10.75, lat: 59.91, tier: 2, biome: 'forest', specialty: 'iron', culture: 'nordic', isCapital: false, isCastle: true, hasPort: true, garrison: ['huscarls', 'spear_militia'], neighbors: ['inverness', 'aarhus', 'stockholm'] },
  { id: 'stockholm', name: 'Stockholm', region: 'Sweden', owner: 'rebels', lon: 16.90, lat: 58.90, tier: 2, biome: 'forest', specialty: 'iron', culture: 'nordic', isCapital: false, isCastle: false, hasPort: true, garrison: ['huscarls', 'spear_militia'], neighbors: ['aarhus', 'oslo', 'helsinki', 'riga'] },
  { id: 'helsinki', name: 'Helsinki', region: 'Finland', owner: 'rebels', lon: 25.0, lat: 60.35, tier: 1, biome: 'forest', specialty: 'timber', culture: 'nordic', isCapital: false, isCastle: false, hasPort: true, garrison: ['spear_militia', 'huscarls'], neighbors: ['stockholm', 'novgorod', 'riga'] },
  { id: 'riga', name: 'Riga', region: 'Livonia', owner: 'rebels', lon: 24.11, lat: 56.95, tier: 2, biome: 'coastal', specialty: 'timber', culture: 'eastern', isCapital: false, isCastle: true, hasPort: true, garrison: ['huscarls', 'spear_militia'], neighbors: ['stockholm', 'helsinki', 'novgorod', 'vilnius', 'thorn'] },
  { id: 'thorn', name: 'Thorn', region: 'Prussia', owner: 'rebels', lon: 18.60, lat: 53.01, tier: 2, biome: 'forest', specialty: 'timber', culture: 'eastern', isCapital: false, isCastle: true, hasPort: true, garrison: ['polish_nobles', 'spear_militia'], neighbors: ['stettin', 'breslau', 'krakow', 'vilnius', 'riga'] },
  { id: 'vilnius', name: 'Vilnius', region: 'Lithuania', owner: 'rebels', lon: 25.28, lat: 54.69, tier: 2, biome: 'forest', specialty: 'timber', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['polish_nobles', 'spear_militia'], neighbors: ['riga', 'thorn', 'halych', 'smolensk', 'novgorod'] },

  // === POLAND, HUNGARY & DANUBIAN FRONTIER (7) ===
  { id: 'krakow', name: 'Krakow', region: 'Lesser Poland', owner: 'poland', lon: 19.94, lat: 50.06, tier: 4, biome: 'meadow', specialty: 'horses', culture: 'eastern', isCapital: true, isCastle: false, hasPort: false, garrison: ['polish_nobles', 'armored_sergeants', 'crossbowmen'], neighbors: ['breslau', 'prague', 'vienna', 'budapest', 'halych', 'thorn'] },
  { id: 'halych', name: 'Halych', region: 'Galicia', owner: 'poland', lon: 24.73, lat: 49.12, tier: 2, biome: 'meadow', specialty: 'grain', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['polish_nobles', 'spear_militia'], neighbors: ['krakow', 'vilnius', 'kiev', 'iasi', 'bran', 'budapest'] },
  { id: 'budapest', name: 'Budapest', region: 'Hungary', owner: 'hungary', lon: 19.04, lat: 47.50, tier: 4, biome: 'river', specialty: 'horses', culture: 'eastern', isCapital: true, isCastle: false, hasPort: false, garrison: ['magyar_archers', 'royal_banderium', 'armored_sergeants'], neighbors: ['vienna', 'krakow', 'halych', 'bran', 'bucharest', 'zagreb'] },
  { id: 'zagreb', name: 'Zagreb', region: 'Croatia', owner: 'venice', lon: 15.98, lat: 45.81, tier: 2, biome: 'highland', specialty: 'iron', culture: 'italian', isCapital: false, isCastle: true, hasPort: false, garrison: ['armored_sergeants', 'spear_militia'], neighbors: ['venice', 'vienna', 'budapest', 'ragusa', 'sofia'] },
  { id: 'bran', name: 'Bran', region: 'Transylvania', owner: 'hungary', lon: 25.37, lat: 45.52, tier: 2, biome: 'highland', specialty: 'iron', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['magyar_archers', 'armored_sergeants'], neighbors: ['budapest', 'halych', 'iasi', 'bucharest'] },
  { id: 'bucharest', name: 'Bucharest', region: 'Wallachia', owner: 'rebels', lon: 26.10, lat: 44.43, tier: 2, biome: 'river', specialty: 'grain', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['magyar_archers', 'spear_militia'], neighbors: ['budapest', 'bran', 'iasi', 'constantinople', 'sofia'] },
  { id: 'iasi', name: 'Iasi', region: 'Moldavia', owner: 'rebels', lon: 27.60, lat: 47.16, tier: 2, biome: 'steppe', specialty: 'horses', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['magyar_archers', 'spear_militia'], neighbors: ['halych', 'kiev', 'caffa', 'bucharest', 'bran'] },

  // === RUSSIA & STEPPES (9) ===
  { id: 'novgorod', name: 'Novgorod', region: 'Novgorod', owner: 'rus', lon: 31.27, lat: 58.52, tier: 4, biome: 'forest', specialty: 'timber', culture: 'eastern', isCapital: true, isCastle: false, hasPort: false, garrison: ['boyar_druzhina', 'berdiche_axemen', 'rus_spearmen'], neighbors: ['helsinki', 'riga', 'vilnius', 'smolensk', 'moscow'] },
  { id: 'smolensk', name: 'Smolensk', region: 'Smolensk', owner: 'rebels', lon: 32.05, lat: 54.78, tier: 2, biome: 'forest', specialty: 'timber', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['boyar_druzhina', 'rus_spearmen'], neighbors: ['novgorod', 'vilnius', 'kiev', 'moscow'] },
  { id: 'moscow', name: 'Moscow', region: 'Muscovy', owner: 'rebels', lon: 37.62, lat: 55.75, tier: 2, biome: 'forest', specialty: 'grain', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['boyar_druzhina', 'rus_spearmen'], neighbors: ['novgorod', 'smolensk', 'kiev', 'ryazan', 'bulgar'] },
  { id: 'ryazan', name: 'Ryazan', region: 'Ryazan', owner: 'rebels', lon: 39.74, lat: 54.62, tier: 2, biome: 'steppe', specialty: 'horses', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['rus_archers', 'rus_spearmen'], neighbors: ['moscow', 'bulgar', 'rostov', 'sarkel', 'kiev'] },
  { id: 'bulgar', name: 'Bulgar', region: 'Volga Bulgar', owner: 'rebels', lon: 49.05, lat: 54.99, tier: 2, biome: 'steppe', specialty: 'silk', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['turk_horse_archers', 'spear_militia'], neighbors: ['moscow', 'ryazan', 'rostov'] },
  { id: 'rostov', name: 'Rostov', region: 'Volga Steppe', owner: 'rebels', lon: 45.20, lat: 50.80, tier: 2, biome: 'steppe', specialty: 'horses', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['turk_horse_archers', 'spear_militia'], neighbors: ['bulgar', 'ryazan', 'sarkel', 'tbilisi'] },
  { id: 'kiev', name: 'Kiev', region: 'Ruthenia', owner: 'rus', lon: 30.52, lat: 50.45, tier: 3, biome: 'steppe', specialty: 'grain', culture: 'eastern', isCapital: false, isCastle: false, hasPort: false, garrison: ['boyar_druzhina', 'rus_archers'], neighbors: ['halych', 'smolensk', 'moscow', 'ryazan', 'sarkel', 'caffa', 'iasi'] },
  { id: 'sarkel', name: 'Sarkel', region: 'Don Steppe', owner: 'rebels', lon: 40.20, lat: 47.70, tier: 2, biome: 'steppe', specialty: 'horses', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['turk_horse_archers', 'spear_militia'], neighbors: ['kiev', 'ryazan', 'rostov', 'caffa', 'tbilisi'] },
  { id: 'caffa', name: 'Caffa', region: 'Crimea', owner: 'rebels', lon: 34.30, lat: 45.20, tier: 3, biome: 'coastal', specialty: 'silk', culture: 'byzantine', isCapital: false, isCastle: false, hasPort: true, garrison: ['skutatoi', 'vardariotai'], neighbors: ['iasi', 'kiev', 'sarkel', 'trebizond', 'constantinople'] },

  // === BALKANS, GREECE & AEGEAN (10) ===
  { id: 'ragusa', name: 'Ragusa', region: 'Dalmatia', owner: 'venice', lon: 18.09, lat: 42.65, tier: 2, biome: 'coastal', specialty: 'silver', culture: 'italian', isCapital: false, isCastle: false, hasPort: true, garrison: ['armored_sergeants', 'venetian_archers'], neighbors: ['venice', 'zagreb', 'naples', 'durazzo', 'sofia'] },
  { id: 'durazzo', name: 'Durazzo', region: 'Epirus', owner: 'rebels', lon: 19.45, lat: 41.32, tier: 2, biome: 'coastal', specialty: 'iron', culture: 'byzantine', isCapital: false, isCastle: false, hasPort: true, garrison: ['skutatoi', 'spear_militia'], neighbors: ['ragusa', 'naples', 'sofia', 'thessalonica', 'larissa'] },
  { id: 'sofia', name: 'Sofia', region: 'Bulgaria', owner: 'rebels', lon: 23.32, lat: 42.70, tier: 2, biome: 'highland', specialty: 'iron', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: false, garrison: ['skutatoi', 'vardariotai'], neighbors: ['zagreb', 'ragusa', 'bucharest', 'constantinople', 'thessalonica', 'durazzo'] },
  { id: 'thessalonica', name: 'Thessalonica', region: 'Macedonia', owner: 'byzantine', lon: 22.94, lat: 40.64, tier: 3, biome: 'coastal', specialty: 'silver', culture: 'byzantine', isCapital: false, isCastle: false, hasPort: true, garrison: ['skutatoi', 'cataphracts'], neighbors: ['sofia', 'durazzo', 'larissa', 'constantinople'] },
  { id: 'larissa', name: 'Larissa', region: 'Thessaly', owner: 'byzantine', lon: 22.42, lat: 39.64, tier: 2, biome: 'meadow', specialty: 'grain', culture: 'byzantine', isCapital: false, isCastle: false, hasPort: false, garrison: ['skutatoi', 'spear_militia'], neighbors: ['durazzo', 'thessalonica', 'athens', 'corinth'] },
  { id: 'athens', name: 'Athens', region: 'Attica', owner: 'byzantine', lon: 23.73, lat: 37.98, tier: 3, biome: 'coastal', specialty: 'relic', culture: 'byzantine', isCapital: false, isCastle: false, hasPort: true, garrison: ['skutatoi', 'vardariotai'], neighbors: ['larissa', 'corinth', 'iraklion', 'smyrna'] },
  { id: 'corinth', name: 'Corinth', region: 'Peloponnese', owner: 'byzantine', lon: 22.93, lat: 37.94, tier: 2, biome: 'coastal', specialty: 'grain', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: true, garrison: ['skutatoi', 'spear_militia'], neighbors: ['larissa', 'athens', 'iraklion'] },
  { id: 'iraklion', name: 'Iraklion', region: 'Crete', owner: 'rebels', lon: 25.14, lat: 35.34, tier: 2, biome: 'coastal', specialty: 'silk', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: true, garrison: ['skutatoi', 'crossbowmen'], neighbors: ['palermo', 'corinth', 'athens', 'rhodes', 'alexandria'] },
  { id: 'rhodes', name: 'Rhodes', region: 'Dodecanese', owner: 'rebels', lon: 28.05, lat: 36.38, tier: 2, biome: 'coastal', specialty: 'silver', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: true, garrison: ['armored_sergeants', 'crossbowmen'], neighbors: ['iraklion', 'smyrna', 'nicosia', 'alexandria'] },
  { id: 'nicosia', name: 'Nicosia', region: 'Cyprus', owner: 'rebels', lon: 33.38, lat: 35.18, tier: 2, biome: 'coastal', specialty: 'silk', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: true, garrison: ['skutatoi', 'crossbowmen'], neighbors: ['rhodes', 'adana', 'antioch', 'acre', 'alexandria'] },

  // === BYZANTIUM & ANATOLIA (8) ===
  { id: 'constantinople', name: 'Constantinople', region: 'Thrace', owner: 'byzantine', lon: 27.4, lat: 41.45, tier: 4, biome: 'coastal', specialty: 'silk', culture: 'byzantine', isCapital: true, isCastle: false, hasPort: true, garrison: ['varangian_guard', 'cataphracts', 'skutatoi', 'vardariotai'], neighbors: ['bucharest', 'sofia', 'thessalonica', 'caffa', 'nicaea'] },
  { id: 'nicaea', name: 'Nicaea', region: 'Bithynia', owner: 'byzantine', lon: 29.72, lat: 40.43, tier: 3, biome: 'meadow', specialty: 'grain', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: true, garrison: ['skutatoi', 'vardariotai'], neighbors: ['constantinople', 'smyrna', 'iconium', 'trebizond'] },
  { id: 'smyrna', name: 'Smyrna', region: 'Ionia', owner: 'turks', lon: 27.14, lat: 38.42, tier: 3, biome: 'coastal', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['turk_horse_archers', 'ottoman_infantry'], neighbors: ['athens', 'rhodes', 'nicaea', 'iconium', 'adana'] },
  { id: 'iconium', name: 'Iconium', region: 'Anatolia', owner: 'turks', lon: 32.49, lat: 37.87, tier: 4, biome: 'arid', specialty: 'horses', culture: 'islamic', isCapital: true, isCastle: false, hasPort: false, garrison: ['turk_horse_archers', 'sipahi_lancers', 'ghulam_heavy'], neighbors: ['nicaea', 'smyrna', 'adana', 'caesarea'] },
  { id: 'adana', name: 'Adana', region: 'Cilicia', owner: 'rebels', lon: 35.33, lat: 37.00, tier: 2, biome: 'coastal', specialty: 'timber', culture: 'byzantine', isCapital: false, isCastle: true, hasPort: true, garrison: ['skutatoi', 'trebizond_archers'], neighbors: ['smyrna', 'iconium', 'caesarea', 'antioch', 'nicosia'] },
  { id: 'caesarea', name: 'Caesarea', region: 'Cappadocia', owner: 'turks', lon: 35.48, lat: 38.73, tier: 2, biome: 'arid', specialty: 'iron', culture: 'islamic', isCapital: false, isCastle: true, hasPort: false, garrison: ['turk_horse_archers', 'sipahi_lancers'], neighbors: ['iconium', 'adana', 'aleppo', 'yerevan', 'trebizond'] },
  { id: 'trebizond', name: 'Trebizond', region: 'Pontus', owner: 'rebels', lon: 39.72, lat: 41.00, tier: 2, biome: 'coastal', specialty: 'silver', culture: 'byzantine', isCapital: false, isCastle: false, hasPort: true, garrison: ['skutatoi', 'vardariotai'], neighbors: ['caffa', 'nicaea', 'caesarea', 'yerevan', 'tbilisi'] },
  { id: 'yerevan', name: 'Yerevan', region: 'Armenia', owner: 'turks', lon: 44.51, lat: 40.18, tier: 2, biome: 'highland', specialty: 'iron', culture: 'islamic', isCapital: false, isCastle: true, hasPort: false, garrison: ['sipahi_lancers', 'ghulam_heavy'], neighbors: ['trebizond', 'tbilisi', 'tabriz', 'mosul', 'caesarea'] },

  // === LEVANT, SYRIA & MESOPOTAMIA (9) ===
  { id: 'antioch', name: 'Antioch', region: 'Syria', owner: 'rebels', lon: 36.65, lat: 36.20, tier: 3, biome: 'coastal', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: true, hasPort: true, garrison: ['ghulam_heavy', 'saracen_archers'], neighbors: ['adana', 'nicosia', 'aleppo', 'acre'] },
  { id: 'aleppo', name: 'Aleppo', region: 'Northern Syria', owner: 'turks', lon: 37.16, lat: 36.20, tier: 3, biome: 'arid', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: true, hasPort: false, garrison: ['sipahi_lancers', 'ghulam_heavy'], neighbors: ['caesarea', 'antioch', 'damascus', 'mosul'] },
  { id: 'acre', name: 'Acre', region: 'Galilee', owner: 'rebels', lon: 35.95, lat: 32.85, tier: 3, biome: 'coastal', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: true, hasPort: true, garrison: ['ghulam_heavy', 'saracen_archers'], neighbors: ['nicosia', 'antioch', 'damascus', 'jerusalem'] },
  { id: 'damascus', name: 'Damascus', region: 'Damascus', owner: 'turks', lon: 36.29, lat: 33.51, tier: 3, biome: 'arid', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['sipahi_lancers', 'ottoman_infantry'], neighbors: ['aleppo', 'acre', 'jerusalem', 'baghdad'] },
  { id: 'jerusalem', name: 'Jerusalem', region: 'Judea', owner: 'rebels', lon: 35.22, lat: 31.77, tier: 4, biome: 'arid', specialty: 'relic', culture: 'islamic', isCapital: false, isCastle: true, hasPort: false, garrison: ['ghulam_heavy', 'saracen_archers', 'spear_militia'], neighbors: ['acre', 'damascus', 'gaza'] },
  { id: 'gaza', name: 'Gaza', region: 'Sinai', owner: 'egypt', lon: 34.75, lat: 31.15, tier: 2, biome: 'arid', specialty: 'grain', culture: 'islamic', isCapital: false, isCastle: true, hasPort: true, garrison: ['mamluks', 'saracen_archers'], neighbors: ['jerusalem', 'cairo', 'alexandria'] },
  { id: 'mosul', name: 'Mosul', region: 'Jazira', owner: 'turks', lon: 43.13, lat: 36.34, tier: 3, biome: 'river', specialty: 'iron', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['sipahi_lancers', 'ghulam_heavy'], neighbors: ['yerevan', 'tabriz', 'aleppo', 'baghdad'] },
  { id: 'baghdad', name: 'Baghdad', region: 'Mesopotamia', owner: 'turks', lon: 44.37, lat: 33.31, tier: 4, biome: 'river', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['sipahi_lancers', 'ghulam_heavy', 'janissary_archers'], neighbors: ['damascus', 'mosul', 'isfahan', 'basra'] },
  { id: 'basra', name: 'Basra', region: 'Lower Iraq', owner: 'rebels', lon: 47.82, lat: 30.51, tier: 2, biome: 'coastal', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['ghulam_heavy', 'saracen_archers'], neighbors: ['baghdad', 'isfahan', 'shiraz'] },

  // === CAUCASUS, PERSIA & TRANSOXIANA (5) ===
  { id: 'tbilisi', name: 'Tbilisi', region: 'Georgia', owner: 'rebels', lon: 44.83, lat: 41.72, tier: 2, biome: 'highland', specialty: 'iron', culture: 'eastern', isCapital: false, isCastle: true, hasPort: false, garrison: ['boyar_druzhina', 'spear_militia'], neighbors: ['rostov', 'sarkel', 'trebizond', 'yerevan', 'tabriz'] },
  { id: 'tabriz', name: 'Tabriz', region: 'Azerbaijan', owner: 'turks', lon: 46.29, lat: 38.08, tier: 3, biome: 'highland', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['turk_horse_archers', 'sipahi_lancers'], neighbors: ['tbilisi', 'yerevan', 'mosul', 'isfahan'] },
  { id: 'isfahan', name: 'Isfahan', region: 'Persia', owner: 'rebels', lon: 51.67, lat: 32.65, tier: 3, biome: 'arid', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['sipahi_lancers', 'ghulam_heavy'], neighbors: ['tabriz', 'baghdad', 'basra', 'shiraz', 'merv'] },
  { id: 'shiraz', name: 'Shiraz', region: 'Fars', owner: 'rebels', lon: 52.53, lat: 29.59, tier: 2, biome: 'arid', specialty: 'silver', culture: 'islamic', isCapital: false, isCastle: true, hasPort: true, garrison: ['sipahi_lancers', 'saracen_archers'], neighbors: ['basra', 'isfahan', 'merv'] },
  { id: 'merv', name: 'Merv', region: 'Khwarazm', owner: 'rebels', lon: 60.50, lat: 37.70, tier: 3, biome: 'steppe', specialty: 'horses', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['turk_horse_archers', 'sipahi_lancers'], neighbors: ['isfahan', 'shiraz'] },

  // === EGYPT, NORTH AFRICA, SAHARA & SAHEL (9) ===
  { id: 'alexandria', name: 'Alexandria', region: 'Lower Egypt', owner: 'egypt', lon: 29.92, lat: 30.88, tier: 3, biome: 'coastal', specialty: 'silk', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['mamluks', 'saracen_archers'], neighbors: ['iraklion', 'rhodes', 'nicosia', 'gaza', 'cairo', 'tripoli'] },
  { id: 'cairo', name: 'Cairo', region: 'Egypt', owner: 'egypt', lon: 31.24, lat: 30.04, tier: 4, biome: 'river', specialty: 'silk', culture: 'islamic', isCapital: true, isCastle: false, hasPort: true, garrison: ['mamluks', 'ghulam_heavy', 'saracen_archers'], neighbors: ['gaza', 'alexandria', 'dongola'] },
  { id: 'dongola', name: 'Dongola', region: 'Nubia', owner: 'rebels', lon: 30.75, lat: 18.23, tier: 2, biome: 'arid', specialty: 'silver', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['saracen_archers', 'spear_militia'], neighbors: ['cairo'] },
  { id: 'tripoli', name: 'Tripoli', region: 'Libya', owner: 'rebels', lon: 13.20, lat: 32.40, tier: 2, biome: 'arid', specialty: 'grain', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['jinetes', 'saracen_archers'], neighbors: ['alexandria', 'tunis'] },
  { id: 'tunis', name: 'Tunis', region: 'Ifriqiya', owner: 'rebels', lon: 10.18, lat: 36.81, tier: 3, biome: 'coastal', specialty: 'silver', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['jinetes', 'spear_militia'], neighbors: ['cagliari', 'palermo', 'tripoli', 'algiers'] },
  { id: 'algiers', name: 'Algiers', region: 'Maghreb', owner: 'moors', lon: 3.05, lat: 36.35, tier: 2, biome: 'coastal', specialty: 'grain', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['jinetes', 'andalusian_archers'], neighbors: ['palma', 'granada', 'tunis', 'marrakesh'] },
  { id: 'marrakesh', name: 'Marrakesh', region: 'Morocco', owner: 'moors', lon: -7.98, lat: 31.63, tier: 3, biome: 'arid', specialty: 'horses', culture: 'islamic', isCapital: false, isCastle: true, hasPort: false, garrison: ['desert_lancers', 'lamtuna_spearmen'], neighbors: ['cordoba', 'granada', 'algiers', 'timbuktu', 'arguin'] },
  { id: 'timbuktu', name: 'Timbuktu', region: 'Sahara', owner: 'moors', lon: -3.00, lat: 16.77, tier: 2, biome: 'arid', specialty: 'silver', culture: 'islamic', isCapital: false, isCastle: false, hasPort: false, garrison: ['jinetes', 'andalusian_archers'], neighbors: ['marrakesh', 'arguin'] },
  { id: 'arguin', name: 'Arguin', region: 'West Africa', owner: 'rebels', lon: -16.45, lat: 20.60, tier: 1, biome: 'arid', specialty: 'silver', culture: 'islamic', isCapital: false, isCastle: false, hasPort: true, garrison: ['spear_militia', 'saracen_archers'], neighbors: ['marrakesh', 'timbuktu'] },
];

export function buildM2Settlements(
  makeRegiment: (type: UnitType, factionId: FactionId, exp: number) => Settlement['garrison'][number]
): Settlement[] {
  // Enforce symmetric bidirectional neighbor links automatically so there are zero one-way edges
  const neighborMap = new Map<string, Set<string>>();
  for (const p of PROV_SPECS) neighborMap.set(p.id, new Set(p.neighbors));
  for (const p of PROV_SPECS) {
    for (const n of p.neighbors) {
      neighborMap.get(n)?.add(p.id);
    }
  }

  return PROV_SPECS.map((p) => {
    const g = geoToGrid(p.lon, p.lat);
    const maxPop = p.tier === 4 ? 22000 : p.tier === 3 ? 14000 : p.tier === 2 ? 8500 : 5000;
    const wallsLvl = p.isCastle ? Math.min(3, Math.max(2, p.tier - 1)) : Math.max(1, p.tier - 2);
    const maxFortHp = 650 + wallsLvl * 460 + (p.isCastle ? 380 : 0) + p.tier * 200;
    return {
      id: p.id,
      name: p.name,
      region: p.region,
      ownerId: p.owner,
      x: g.x,
      y: g.y,
      tier: p.tier,
      biome: p.biome,
      specialty: p.specialty,
      culture: p.culture,
      isCapital: p.isCapital,
      isCastle: p.isCastle,
      hasPort: p.hasPort,
      population: Math.round(maxPop * 0.72),
      maxPopulation: maxPop,
      publicOrder: p.isCapital ? 86 : 75,
      garrison: p.garrison.map((u) => makeRegiment(u, p.owner, p.isCapital ? 1 : 0)),
      buildings: {
        farms: Math.min(3, p.isCapital ? 2 : 1),
        market: Math.min(3, p.isCastle ? 1 : p.isCapital ? 2 : 1),
        barracks: Math.min(3, p.isCastle ? 2 : 1),
        walls: wallsLvl,
        abbey: p.isCapital ? 2 : 1,
      },
      neighbors: Array.from(neighborMap.get(p.id) ?? []),
      siegedByArmyId: null,
      siegeProgress: 0,
      fortHp: maxFortHp,
      maxFortHp,
    };
  });
}

// Mountain range check in real [lon, lat] degrees!
function isMountainRange(lon: number, lat: number): boolean {
  // Alps
  if (lon >= 6.0 && lon <= 15.2 && lat >= 45.2 && lat <= 47.4) return true;
  // Pyrenees
  if (lon >= -2.0 && lon <= 3.0 && lat >= 42.3 && lat <= 43.1) return true;
  // Apennines
  if (lon >= 12.2 && lon <= 15.6 && lat >= 40.2 && lat <= 43.6 && Math.abs((lat - 42.0) * 0.9 + (lon - 13.8)) < 1.1) return true;
  // Carpathians
  if (lon >= 21.8 && lon <= 26.8 && lat >= 45.3 && lat <= 49.0 && (lon > 24.4 || lat > 47.5)) return true;
  // Balkans / Dinarics
  if (lon >= 16.5 && lon <= 22.8 && lat >= 41.2 && lat <= 44.2) return true;
  // Caucasus
  if (lon >= 40.5 && lon <= 48.0 && lat >= 41.6 && lat <= 43.5) return true;
  // Taurus & Eastern Anatolia
  if (lon >= 30.5 && lon <= 43.0 && lat >= 36.7 && lat <= 38.0) return true;
  if (lon >= 39.5 && lon <= 44.5 && lat >= 38.6 && lat <= 40.5) return true;
  // Zagros (Persia)
  if (lon >= 46.5 && lon <= 54.0 && lat >= 28.5 && lat <= 36.0 && Math.abs((lon - 48.5) - (35.5 - lat) * 0.72) < 1.6) return true;
  // Atlas Mountains (Morocco/Algeria)
  if (lon >= -8.0 && lon <= 3.0 && lat >= 31.0 && lat <= 34.4 && Math.abs(lat - (31.5 + (lon + 8) * 0.25)) < 1.0) return true;
  // Scandinavian Mountains
  if (lon >= 6.0 && lon <= 16.0 && lat >= 59.5 && lat <= 62.0 && lon < 13.0) return true;
  // Scottish Highlands
  if (lon >= -5.6 && lon <= -3.2 && lat >= 56.6 && lat <= 58.3) return true;
  return false;
}

export function generateGeoWorldMap(settlements: Settlement[]): TileData[][] {
  const grid: TileData[][] = [];
  for (let row = 0; row < MAP_ROWS; row++) {
    const line: TileData[] = [];
    for (let col = 0; col < MAP_COLS; col++) {
      const { lon, lat } = gridToGeo(col, row);
      const n = hash2(col * 1.17, row * 1.43);

      let nearSettlement = 99;
      let nearestBiome: BiomeType = 'meadow';
      for (const s of settlements) {
        const d = Math.hypot(col - s.x, row - s.y);
        if (d < nearSettlement) {
          nearSettlement = d;
          nearestBiome = s.biome;
        }
      }

      const land = isLandGeo(lon, lat) || nearSettlement < 0.75;
      if (!land) {
        // Coastal shallow shelf detection
        let coastal = false;
        for (let dr = -1; dr <= 1 && !coastal; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dc === 0 && dr === 0) continue;
            const g = gridToGeo(col + dc * 0.8, row + dr * 0.8);
            if (isLandGeo(g.lon, g.lat)) {
              coastal = true;
              break;
            }
          }
        }
        line.push({
          col, row,
          elevation: coastal ? 1 : 0,
          terrain: coastal ? 'water' : 'deep_water',
          hasTree: false, treeVariant: 0, hasRock: false, riverMask: 0, decoration: n,
        });
        continue;
      }

      let elevation = 2;
      let terrain: TileData['terrain'] = 'grass';
      let hasTree = false;
      let hasRock = false;

      if (isMountainRange(lon, lat) && nearSettlement > 1.25) {
        elevation = n > 0.34 ? 4 : 3;
        terrain = n > 0.34 ? 'mountain' : 'hills';
        hasRock = true;
      } else if (
        // Sahara, Arabia, Libya, Egypt desert, Southern Iberia, Iran plateau
        lat < 30.8 ||
        (lon > 36.5 && lat < 36.8) ||
        (lon > 48.0 && lat < 39.5) ||
        (lon < 0.0 && lat < 39.5 && n > 0.25)
      ) {
        terrain = n > 0.78 ? 'hills' : 'arid';
        elevation = terrain === 'hills' ? 3 : 2;
        hasTree = n > 0.93 && nearSettlement > 1.3;
      } else if (lat > 58.0) {
        terrain = n > 0.72 ? 'snow' : 'forest';
        hasTree = terrain === 'forest' && nearSettlement > 1.15;
      } else if (lon > 35.0 && lat >= 44.0 && lat <= 54.0) {
        // Eurasian / Pontic / Volga Steppe
        terrain = n > 0.78 ? 'grass' : 'steppe';
        hasTree = n > 0.9 && nearSettlement > 1.3;
      } else if (nearestBiome === 'forest' && n > 0.34 && nearSettlement > 1.05) {
        terrain = 'forest';
        hasTree = true;
      } else if (nearSettlement < 1.9 && nearSettlement > 0.72 && n > 0.56) {
        terrain = 'farm';
      } else if (n > 0.63 && nearSettlement > 1.15) {
        terrain = 'forest';
        hasTree = true;
      } else if (n > 0.42) {
        terrain = 'meadow';
      } else {
        terrain = 'grass';
      }

      line.push({
        col, row,
        elevation, terrain, hasTree,
        treeVariant: lat > 52 ? (n > 0.25 ? 0 : 1) : (n > 0.75 ? 0 : 1),
        hasRock, riverMask: 0, decoration: n,
      });
    }
    grid.push(line);
  }
  return grid;
}
