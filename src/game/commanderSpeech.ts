import { ActiveBattle, Faction, FactionId, GameState } from './types';

export type CommanderTemperament = 'valor' | 'dread' | 'balanced';

export interface CommanderSpeech {
  commanderName: string;
  commanderTitle: string;
  portraitUrl: string;
  temperament: CommanderTemperament;
  temperamentLabel: string;
  badgeColor: string;
  commandStars: number;
  chivalry: number;
  dread: number;
  factionName: string;
  enemyName: string;
  contextLabel: string;
  oddsLabel: string;
  lines: string[];
  battleCry: string;
}

/** Historic Total War: Medieval II faction rivalry lines tailored to WHO the army is facing. */
function getEnemyRivalryLine(
  playerId: FactionId,
  enemy: Faction,
  player: Faction,
  temperament: CommanderTemperament
): string {
  const key = `${playerId}_vs_${enemy.id}`;
  const isValor = temperament === 'valor';
  const isDread = temperament === 'dread';

  const specific: Record<string, [string, string, string]> = {
    england_vs_scotland: [
      'Those Scots come down from the highlands claiming our borderlands — meet their pikes with steady steel and longbow rain!',
      'Send these screaming highland savages back to their heather in chains, and leave no thistle standing!',
      'The Scots have fought us for generations. Today English discipline decides the north.',
    ],
    england_vs_france: [
      'The French herald boasts of chivalry while plotting behind gilded walls. Prove to Europe that English grit still breaks their knights!',
      'Strip the lilies from their surcoats and hang their broken banners from the nearest gibbet!',
      'France fields proud cavalry — brace our stakes, loose our arrows, and take the day.',
    ],
    scotland_vs_england: [
      'Once more the English crown marches to bind free men. Hold the line, stand shoulder to shoulder, and win Scotland her liberty!',
      'They think us rebels? Break their shields, run down their archers, and teach England to fear the claymore!',
      'English armor is heavy and their pride is heavier. Let our schiltrons hold firm and break them.',
    ],
    france_vs_england: [
      'The islanders trespass upon the fair realm of France! Ride beneath the Oriflamme and cast them back into the sea!',
      'Show no mercy to the English bowmen — cut off their draw-fingers and trample their pride into the mud!',
      'Defend the Fleur-de-lis. Close swiftly on their archers and let French steel finish the fight.',
    ],
    france_vs_hre: [
      'The Emperor’s eagle covets our eastern marches. Stand tall, sons of France, and prove whose banner commands Christendom!',
      'Shatter the Imperial iron line and let their bishops count the dead until dawn!',
      'The Reich relies on heavy spear walls. Flank cleanly and break their center.',
    ],
    hre_vs_france: [
      'French arrogance challenges the Holy Roman crown. Form ranks beneath the black eagle and restore order to the West!',
      'Burn their vineyards from memory — ride over their knights and leave their proud banners in the dust!',
      'Discipline and iron win against French fury. Keep formation and press the advantage.',
    ],
    spain_vs_moors: [
      'For the Reconquista and the honor of Castile! Today we push back the Moorish host and reclaim what our fathers bled for!',
      'Drive the Moor from every valley — take no ransom, spare no standard, strike like thunder!',
      'The Moors bring swift horsemen and javelins. Keep shields raised and let our cavalry choose the moment.',
    ],
    moors_vs_spain: [
      'The northern kings march upon our gardens and palaces. Stand with courage, and defend our homes with honor!',
      'Let the desert wind swallow their heavy armor — surround them, bleed them, and scatter their bones!',
      'Castile brings steel; we bring speed and wisdom. Strike their flanks and shatter their resolve.',
    ],
    venice_vs_byzantine: [
      'Byzantium guards old glory while denying our rightful trade. Fight cleanly, men of the Republic — fortune favors the bold!',
      'Sack their gilded pride! Take every banner, every purse, and every inch of harbor!',
      'The Greeks trust in heavy cataphracts and thick walls. Outmaneuver them and seize the day.',
    ],
    byzantine_vs_venice: [
      'These Venetian merchants trade gold for honor and come like crows to the Empire. Remind them Rome still bears a sword!',
      'Sink their pride beneath our boots and show these greedy islanders the wrath of the Emperor!',
      'They fight for profit; we fight for the legacy of Constantinople. Hold firm and prevail.',
    ],
    byzantine_vs_turks: [
      'The Seljuk riders surge against the gates of Christendom. Raise the double-headed eagle — we do not yield Anatolia!',
      'Hunt down every horse archer on this field and send their severed standards to the Sultan!',
      'Stay tight against their swift arrows. When our heavy cavalry strikes, they will break.',
    ],
    turks_vs_byzantine: [
      'The old empire clings to its fading crown. Ride swift as hawks, honor our lineage, and take what destiny grants!',
      'Weep, Byzantium — the crescent rises over your walls tonight, and none shall spare your garrison!',
      'Feint, circle, and wear down their heavy steel with arrows before the final charge.',
    ],
    egypt_vs_turks: [
      'Our Mamluk brothers face fellow riders of the East. Let discipline and honor prove who is worthy to lead!',
      'Break their pride and ride them down until not a single bow remains strung!',
      'Meet their speed with steadier ranks and sharper steel.',
    ],
    hungary_vs_turks: [
      'The eastern tide tests the shield of Hungary once more! Hold the passes, for Europe watches our courage today!',
      'Give their raiders a taste of Magyar iron — let none ride back across the river!',
      'Match their horsemen maneuver for maneuver and break their line when they tire.',
    ],
    poland_vs_hre: [
      'The Imperial host thinks Poland weak and divided. Show them the thunder of our winged riders and noble heart!',
      'Smash their armored blocks and scatter their knights like chaff before the scythe!',
      'Watch their heavy infantry carefully — strike their exposed flanks with our cavalry.',
    ],
    denmark_vs_hre: [
      'The southern princes march on the northern seas. Grip your axes tightly — today our name echoes in song!',
      'Hew through their shields like firewood and leave the crows well fed!',
      'Heavy axes split heavy plate. Hold steady and close the distance fast.',
    ],
    rus_vs_turks: [
      'Riders from the steppe darken our horizons. Defend our timber halls and stand unshaken as ancient oaks!',
      'Let the frost claim their bones and break every bow in their hands!',
      'Guard our archers and brace our spears against their circling horsemen.',
    ],
    papal_vs_hre: [
      'The Emperor defies the authority of the Holy See! Fight righteously, for Heaven watches every blade drawn today!',
      'Cast down the usurper’s eagle and humble his defiant captains in the dust!',
      'Stand firm under the crossed keys and turn back the Imperial host.',
    ],
  };

  if (specific[key]) {
    return isValor ? specific[key][0] : isDread ? specific[key][1] : specific[key][2];
  }

  // Fallback driven by religion clash or enemy trait/faction name
  if (player.religion !== enemy.religion && enemy.religion !== 'independent') {
    if (isValor) {
      return `Before us stands the banner of ${enemy.name}. Though we differ in creed, let us fight with honor so every bard remembers our valor!`;
    }
    if (isDread) {
      return `Those infidels of ${enemy.name} dare march against us! Show them neither pity nor quarter — break their spirit before the sun sets!`;
    }
    return `The host of ${enemy.name} marches beneath a rival faith. Keep steady ranks and let steel decide this field.`;
  }

  if (enemy.id === 'rebels') {
    if (isValor) {
      return `These desperate men of ${enemy.name} have lost their way. Break their line swiftly so peace and order return to the land.`;
    }
    if (isDread) {
      return `Traitors and brigands! Hang their ringleaders from the walls and remind every peasant who rules here!`;
    }
    return `Disorganized ${enemy.name} block our road. Strike cleanly and disperse them.`;
  }

  if (isValor) {
    return `We face the brave host of ${enemy.name} today. Respect their steel, stand firm beside your brothers, and win a victory worthy of legend!`;
  }
  if (isDread) {
    return `${enemy.name} stands between us and glory! Crush their front line, hunt down the fleeing, and make their name a warning to all kings!`;
  }
  return `Across the field stands ${enemy.name}. Watch their cavalry, hold your formation, and obey every drumbeat.`;
}

/** Builds a rich, reactive Total War: Medieval II pre-battle speech tailored to the commanding general. */
export function buildCommanderSpeech(state: GameState, battle: ActiveBattle): CommanderSpeech {
  const playerSide = battle.playerSide ?? 'attacker';
  const enemySide = playerSide === 'attacker' ? 'defender' : 'attacker';
  const playerFaction = state.factions[playerSide === 'attacker' ? battle.attackerFactionId : battle.defenderFactionId];
  const enemyFaction = state.factions[enemySide === 'attacker' ? battle.attackerFactionId : battle.defenderFactionId];
  const cmd = playerSide === 'attacker' ? battle.attackerCommander : battle.defenderCommander;
  const enemyCmd = enemySide === 'attacker' ? battle.attackerCommander : battle.defenderCommander;

  const chivalry = cmd?.chivalry ?? 2;
  const dread = cmd?.dread ?? 1;
  const commandStars = cmd?.command ?? 3;
  const commanderName = cmd?.name ?? playerFaction.rulerName;
  const commanderTitle = cmd?.title ?? playerFaction.rulerTitle;
  const portraitUrl = cmd?.portraitUrl ?? playerFaction.portraitUrl;

  let temperament: CommanderTemperament = 'balanced';
  let temperamentLabel = 'Seasoned Captain';
  let badgeColor = '#d8b054';
  if (chivalry >= dread + 1 && chivalry >= 2) {
    temperament = 'valor';
    temperamentLabel = `Chivalrous Valor (${chivalry})`;
    badgeColor = '#60a5fa';
  } else if (dread >= chivalry + 1 && dread >= 2) {
    temperament = 'dread';
    temperamentLabel = `Dread & Terror (${dread})`;
    badgeColor = '#f87171';
  }

  const ourMen = battle.units.filter((u) => u.side === playerSide).reduce((s, u) => s + Math.round(u.men), 0);
  const foeMen = battle.units.filter((u) => u.side === enemySide).reduce((s, u) => s + Math.round(u.men), 0);
  const ratio = ourMen / Math.max(1, foeMen);
  const place = battle.settlementName ?? 'this ground';

  const oddsLabel =
    ratio >= 1.35 ? 'Favorable Odds'
    : ratio >= 0.8 ? 'Evenly Matched'
    : 'Outnumbered';

  const contextLabel = battle.isSiege
    ? playerSide === 'attacker'
      ? `Assault on ${place}`
      : `Defense of ${place}`
    : `Field Battle at ${place}`;

  // Opening line: driven by Valor vs Dread vs Balanced + Siege/Field
  let opening: string;
  if (battle.isSiege && playerSide === 'attacker') {
    opening =
      temperament === 'valor'
        ? `Men of ${playerFaction.shortName}! The walls of ${place} rise before us — fight with honor, protect the weak inside, and claim a noble triumph!`
        : temperament === 'dread'
        ? `Look upon ${place}! Tonight its gates shatter, its defenders kneel, and every banner in the realm will tremble at our name!`
        : `Prepare the ladders and shield walls, soldiers of ${playerFaction.shortName}. Beyond the walls of ${place} waits victory.`;
  } else if (battle.isSiege && playerSide === 'defender') {
    opening =
      temperament === 'valor'
        ? `Hold the ramparts of ${place}! Behind these stones stand our families and our honor — let not a single foe pass unchallenged!`
        : temperament === 'dread'
        ? `They dare lay siege to my walls? Pour boiling oil upon their heads and hang their broken banners from the battlements!`
        : `Man the walls and guard the gatehouse of ${place}. Make them pay in blood for every stone they try to climb.`;
  } else {
    opening =
      temperament === 'valor'
        ? `Proud warriors of ${playerFaction.shortName}! Stand tall beneath a clean sky — today courage and brotherhood weigh heavier than iron!`
        : temperament === 'dread'
        ? `Hear me, dogs of war! Today we butcher our foes where they stand, and the crows will sing our praises for a winter!`
        : `Draw your ranks tight, ${playerFaction.shortName}. Wait for the horn, hold your lines, and trust the steel beside you.`;
  }

  // Line 2: Who they are fighting against (faction rivalry + enemy general name if known)
  let enemyLine = getEnemyRivalryLine(playerFaction.id, enemyFaction, playerFaction, temperament);
  if (enemyCmd && enemyCmd.name) {
    if (temperament === 'valor') {
      enemyLine += ` Their leader, ${enemyCmd.name}, commands ${foeMen} men — let us meet him squarely and honorably.`;
    } else if (temperament === 'dread') {
      enemyLine += ` Bring me the standard — or the head — of ${enemyCmd.name}!`;
    } else {
      enemyLine += ` Expect ${enemyCmd.name} to lead their best troops personally.`;
    }
  }

  // Line 3: Odds & Tactical wisdom (command stars / weather / outnumbered courage)
  let oddsLine: string;
  if (ratio < 0.8) {
    oddsLine =
      temperament === 'valor'
        ? `Yes, they outnumber us (${foeMen} to ${ourMen})! So much the brighter shall our courage shine when we stand unbroken!`
        : temperament === 'dread'
        ? `They think numbers save them? Fear cuts deeper than swords — break their front rank and watch the cowards run!`
        : `We are outnumbered ${foeMen} to ${ourMen}. Hold firm ground, shield your flanks, and make every volley count.`;
  } else if (ratio >= 1.35) {
    oddsLine =
      temperament === 'valor'
        ? `Victory favors us (${ourMen} against ${foeMen}). Win decisively, yet keep your discipline and waste no good soldier’s life.`
        : temperament === 'dread'
        ? `We have the stronger host (${ourMen} to ${foeMen})! Crush them without pause and chase down every routing coward!`
        : `We hold the advantage in numbers. Advance steadily, lock their center, and finish cleanly.`;
  } else if (battle.weather === 'mist') {
    oddsLine = `The highland mist conceals their approach — keep scouts sharp and wait for the trumpets before breaking formation.`;
  } else if (commandStars >= 6) {
    oddsLine = `You march under a seasoned commander (${commandStars} Stars). Obey every order at once, hold where you are bid, and the field is ours!`;
  } else {
    oddsLine = `The hosts are evenly matched. Hold your assigned ground, obey the horn, and strike when the enemy falters!`;
  }

  // Closing battle cry
  const battleCry =
    temperament === 'valor'
      ? `For honor and ${playerFaction.shortName}! Forward!`
      : temperament === 'dread'
      ? `No mercy! Break them all!`
      : `Hold steady — sound the horns!`;

  return {
    commanderName,
    commanderTitle,
    portraitUrl,
    temperament,
    temperamentLabel,
    badgeColor,
    commandStars,
    chivalry,
    dread,
    factionName: playerFaction.name,
    enemyName: enemyFaction.name,
    contextLabel,
    oddsLabel,
    lines: [opening, enemyLine, oddsLine],
    battleCry,
  };
}
