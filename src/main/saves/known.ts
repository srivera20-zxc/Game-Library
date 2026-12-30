import { normalise } from '../../shared/collections'

/**
 * Where some well-known games keep their saves. The list comes from GameIndex: see THIRD_PARTY_NOTICES.md.
 * Places on Linux and those of cracked copies are left out, and those that pointed to a wrong folder of the user are put right.
 */
interface Known {
  steam?: string
  names: string[]
  /** From one of the user's folders, as `portable` in homes.ts writes them. */
  paths: string[]
}

const KNOWN: Known[] = [
  { steam: '292030', names: ['The Witcher 3', 'The Witcher 3 Wild Hunt'], paths: ['%Documents%\\The Witcher 3\\gamesaves'] },
  { steam: '1245620', names: ['Elden Ring'], paths: ['%AppData%\\EldenRing'] },
  { steam: '374320', names: ['Dark Souls III', 'Dark Souls 3'], paths: ['%AppData%\\DarkSoulsIII'] },
  { steam: '570940', names: ['Dark Souls Remastered'], paths: ['%Documents%\\NBGI\\DARK SOULS REMASTERED', '%AppData%\\DarkSoulsRemastered'] },
  { steam: '814380', names: ['Sekiro Shadows Die Twice', 'Sekiro'], paths: ['%AppData%\\Sekiro'] },
  { steam: '489830', names: ['The Elder Scrolls V Skyrim Special Edition', 'Skyrim Special Edition'], paths: ['%Documents%\\My Games\\Skyrim Special Edition\\Saves'] },
  { steam: '377160', names: ['Fallout 4'], paths: ['%Documents%\\My Games\\Fallout4\\Saves'] },
  { steam: '1086940', names: ['Baldurs Gate 3'], paths: ["%LocalAppData%\\Larian Studios\\Baldur's Gate 3\\PlayerProfiles"] },
  { steam: '435150', names: ['Divinity Original Sin 2', 'Divinity Original Sin 2 Definitive Edition'], paths: ['%LocalAppData%\\Larian Studios\\Divinity Original Sin 2', '%Documents%\\Larian Studios\\Divinity Original Sin 2', '%Documents%\\Larian Studios\\Divinity Original Sin 2 Definitive Edition'] },
  { steam: '1091500', names: ['Cyberpunk 2077'], paths: ['%Saved Games%\\CD Projekt Red\\Cyberpunk 2077'] },
  { steam: '271590', names: ['Grand Theft Auto V', 'GTA V'], paths: ['%Documents%\\Rockstar Games\\GTA V\\Profiles'] },
  { steam: '1174180', names: ['Red Dead Redemption 2'], paths: ['%Documents%\\Rockstar Games\\Red Dead Redemption 2\\Profiles'] },
  { steam: '413150', names: ['Stardew Valley'], paths: ['%AppData%\\StardewValley'] },
  { steam: '105600', names: ['Terraria'], paths: ['%Documents%\\My Games\\Terraria'] },
  { steam: '427520', names: ['Factorio'], paths: ['%AppData%\\Factorio\\saves'] },
  { steam: '294100', names: ['RimWorld'], paths: ['%LocalLow%\\Ludeon Studios\\RimWorld by Ludeon Studios\\Saves'] },
  { steam: '367520', names: ['Hollow Knight'], paths: ['%LocalLow%\\Team Cherry\\Hollow Knight'] },
  { steam: '1145360', names: ['Hades'], paths: ['%Saved Games%\\Hades'] },
  { steam: '632470', names: ['Disco Elysium', 'Disco Elysium The Final Cut'], paths: ['%LocalLow%\\ZAUM Studio\\Disco Elysium'] },
  { steam: '391540', names: ['Undertale'], paths: ['%LocalAppData%\\UNDERTALE', '%AppData%\\UNDERTALE'] },
  { steam: '892970', names: ['Valheim'], paths: ['%LocalLow%\\IronGate\\Valheim'] },
  { steam: '1623730', names: ['Palworld'], paths: ['%LocalAppData%\\Pal\\Saved\\SaveGames'] },
  { steam: '1326470', names: ['Sons of the Forest'], paths: ['%LocalLow%\\Endnight\\SonsOfTheForest'] },
  { steam: '255710', names: ['Cities Skylines'], paths: ['%LocalAppData%\\Colossal Order\\Cities_Skylines\\Saves', '%LocalLow%\\Colossal Order\\Cities_Skylines'] },
  { steam: '582010', names: ['Monster Hunter World'], paths: ['%Saved Games%\\Monster Hunter World'] },
  { steam: '1222670', names: ['The Sims 4'], paths: ['%Documents%\\Electronic Arts\\The Sims 4\\saves'] },
  { names: ['Minecraft', 'Minecraft Java Edition', 'Minecraft Launcher'], paths: ['%AppData%\\.minecraft\\saves'] }
]

export function knownPlaces(steam: string | undefined, titles: string[]): string[] {
  const byId = steam && KNOWN.find((one) => one.steam === steam)
  const names = titles.map(normalise)
  return (byId || KNOWN.find((one) => one.names.some((name) => names.includes(normalise(name)))))?.paths ?? []
}
