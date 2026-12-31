export interface Release {
  version: string
  changes: string[]
}

/** Newest first, in the user's words. A test checks that the first one is this version. */
export const CHANGELOG: Release[] = [
  {
    version: '0.12.0',
    changes: [
      'New: find mods from Nexus Mods in the Mods tab, with pictures, what they need and all their files.',
      'Add your own key for Nexus Mods under Settings in the Mods tab, and download mods in the app. With a free account, you still click once on the site. The key is stored encrypted on your PC.',
      'See when a mod has a newer version, update it, and go back if you do not like it.',
      'Mods that ask what you want to install (FOMOD) show their choices in the app.',
      'Mods in .rar files work too.',
      'The Mods tab is now a full mod manager. Search your mods, filter them by category, source, updates, conflicts and problems, sort and group them, and see how much space they take.',
      'Give your mods categories. They come from Nexus Mods, and you can make your own with a name and a colour.',
      'Choose several mods at once to turn them on or off, update them, give them a category, put them in a set or remove them. The app shows first what will happen, and then how it went for each mod. Undo takes back the last change of what is on and in which order.',
      'Each mod has its own view, with its files, what it replaces, what it needs, your notes and its history.',
      'Drag mods to change which one wins. Conflicts shows which mods want the same files, who wins, and lets you swap them. It warns only when the files are not the same.',
      'Check looks for changed or missing files, missing mods, mods for an older version of the game and empty folders, and offers to fix what it can.',
      'Browse Nexus Mods by category, tags, language, date, size, downloads, likes and author, and sort as you like, also by chance. Your filters stay for each game. Show mods as a grid or a list.',
      'Save mods for later, see the ones that you looked at, and look into collections. Get all mods that a mod needs, or all updates, one after another. With a free account, you still click on the site for each one.',
      'Skip a version of a mod, or do not hear about a mod at all.',
      'Sets: rename, duplicate and compare them, save them to a file to share, and add one from a file. The app shows which mods you have and can get the rest.',
      'Mods that you put into a game by hand can be turned off and on, deleted, or made one of your mods.',
      'Skyrim Special Edition and Fallout 4: change which plugins load and in which order. The app keeps masters first, says when something is missing, and can undo it. For other Bethesda games, you can look at the list.',
      'New: a switch for HDR in the sidebar, under Add game. It shows whether HDR is on for your main monitor, and turns it on or off when you want. Games leave what you choose there alone.',
      'The list of games in Mods has filters and sorting too.',
      'The prices of a game now have a button for its price history on IsThereAnyDeal, in your browser. It takes the place of the chart in the app. The prices that the app kept for the chart, and a key for IsThereAnyDeal, are deleted.',
      'Deals on Steam open in the Steam app, if you have it, and no longer in your browser. The other stores still open in your browser.',
      'Fixed: prices on Steam were those of the US for people in Guatemala and many other countries. The app now takes the region of Windows there, says which one it uses, and puts Steam first when it is cheaper for you. You can change it in Settings.',
      'The wishlist and Compare prices have a button to the store too, and each deal has a link to its game on CheapShark.',
      'Storage: click a drive to go into it. The list, the total, the share of each store and Make room are then only of that drive. Click it again or press Escape for all drives.',
      'Drag a tab at the top to put the tabs in your own order. Or right-click a tab and choose Move left, Move right or Usual order.',
      'Ctrl+1, Ctrl+2 and so on open the tab in that place, in your order. Settings is the last one.',
      'Fixed: closing Game Pass in the sidebar closes all of it, also the catalogue.'
    ]
  },
  {
    version: '0.11.1',
    changes: [
      'New: tabs at the top. Library, Deals, Storage, Mods, Emulators, Saves, Overlay and Settings each have their own, so the sidebar is only for your games. With a controller, the shoulder buttons switch tabs.',
      'New: Deals, in its own tab. See what is on sale in more than ten stores, with filters for store, discount and price. Games you have are hidden, and games in Game Pass are marked.',
      'Games in Game Pass show it in the list of stores. Say once that you have Game Pass, and they show as free, with an Install button.',
      'Deals also shows games that are free for now, with the day they end.',
      'The search for prices understands typing errors, missing words, another order, and short forms such as gta 5, re4 or bg3.',
      'Compare prices: search for any game to see what each store asks and the lowest price it ever had. It is also in the details of a Game Pass game that you do not have.',
      'For you, in Deals: games on sale that fit what you play, your favourites and your wishlist, each with the reason. Not interested takes one out. This is worked out on your PC, and nobody gets your library.',
      'Price history: the prices of a game now have a chart, with the lowest price, the average of a year and how today compares. The app keeps the prices that it sees for your wishlist and the games you open. With your own free key for IsThereAnyDeal, you see every store over the years.',
      'Wishlist: select the heart on a game to follow its price, and set what you would pay. The Deals tab counts the ones with a good price. You can also bring in your Steam wishlist.',
      'Deals has its own Settings, next to the wishlist: choose the region for prices and a currency. Prices that are worked out from US dollars have the sign ≈ and show what the store asks.',
      'Many more countries to choose from for Game Pass and for prices, such as Guatemala, Costa Rica and Peru. Prices on Steam can be much lower there than in the US.',
      'New: Storage, in its own tab. See how full each drive is, how much the games of each store take, and all installed games by size.',
      'Make room, in Storage: choose a drive and how much space you want, and see which large games you finished or have not played for months. You still uninstall them in the store.',
      'Leftovers, in Storage, finds what Steam left behind: shader caches, unfinished downloads and game folders that no installed game uses. You choose what goes, and it goes to the Recycle Bin.',
      'New: Mods, in its own tab, and in the details of an installed game. See which games have mods, also from the Steam Workshop, and add a mod from a .zip or .7z file. The app first shows what goes where and which files of the game it replaces.',
      'Turn a mod off, and the game is as it was: the app keeps every file that a mod replaces. If two mods have the same file, you choose which one wins. Save sets of mods to switch between them.',
      'Games with an anti-cheat, and online games that watch for changed files, get no mods from the app, so that you do not get banned.',
      'New: Emulators, in its own tab. The app finds the emulators on this PC, and you can add any other. Choose the folders with your own games, and they show in your library with playtime, collections, HDR, Now running and Close game.',
      'The app tidies the names of these games, puts the discs of one game together, and adds new files in your folders by itself. It only reads your files. Use your own copies.',
      'Choose which emulator plays a system, and change it for a single game, with your own arguments and notes. Check, in the same tab, says what is missing, such as an emulator, a folder or a system file, and finds games that are there twice.',
      'Give these games a name, a cover and details of your own, or take them from the same game in your library. You can also see which saves a game has and open them in Explorer.',
      'To hide these games, turn off Emulators in Settings, under Stores.',
      'New: Saves, in its own tab. After you close a game, the app backs up its saves if they changed. It finds the saves of most games by itself, also those of emulators, and you can add a folder or file, or paste its path. Turn it off for one game or for all.',
      'Go back to an earlier save, in the details of a game or in Saves. The app first shows which files change, and backs up your present saves, so that you can undo it.',
      'Backups are normal .zip files in a folder that you choose. In OneDrive, Google Drive or Dropbox, they are on your other PCs too. The app keeps the last 10 for each game and up to 10 GB, and you can change both to what you like. The ones you keep for good stay. You can add a note to a backup, also later.',
      'Back up by hand with a note, for one game or for all. When you add a mod, the app offers to back up the saves of that game first.',
      'New: Automations, in Settings under While you play. Let your own programs and scripts run before a game starts and after it closes. Set them up once with a name, and they become a switch for any game, for several games, for a collection or for all games.',
      'An automation can wait for a program to end, open one next to the game, and close again what it opened. While it runs, you can skip a step or start the game at once. The last runs show what worked and what a program said.',
      'You choose each file yourself. If it has changed since, it does not run until you say so, and nothing runs as administrator without the question from Windows.',
      'A step can run as administrator, if you turn that on for it. Windows asks you each time. The app then cannot see what the program writes, and may not be able to close it.',
      'EA games that you bought on Epic now start through Epic, so the EA app does not keep asking for your password. They show as Epic games, and keep their hours, favourites, collections and HDR.',
      'An open game cannot be started a second time. Its Play button is now Close game. Force quit ends it at once, as Task Manager does.',
      'Now running, above Add game, shows the open game and lets you close it.',
      'After a game closes, a 3-second countdown lets you keep HDR on, or turn it off at once. It shows while the window is open. Otherwise HDR turns off right away, as before. Missed it? For a minute, one button turns HDR back on. Both count only once: after your next HDR game, it turns off as usual.',
      'Covers keep their size when you open a game, if they fit next to its details.',
      'Fix: search did not find titles such as S.T.A.L.K.E.R. when you typed them without the dots.',
      'Fix: HDR stayed off when Steam counted a launcher or tool as an open game, such as the EA app started from Steam. The app now follows the game itself.'
    ]
  },
  {
    version: '0.11.0',
    changes: [
      'Use the app with an Xbox or PlayStation controller. Move with the D-pad or the left stick, open a game with A or Cross, and press it again to play. The bottom of the window shows what the buttons do, with the icons of your controller, and so do the search box, Play and other places.',
      'It only listens while the app is in front, so never during a game. You can turn it off in Settings, under Controller.',
      'Performance overlay: the page now shows clearly whether it is on, with a row for each game that is open. Can’t see it? next to a game goes through the usual causes.',
      'Some games, such as Dota 2, did not show the overlay because RivaTuner took them for DirectX 10. The app now notices that, and Fix it puts it right. Windows asks for permission, and you can undo it.'
    ]
  },
  {
    version: '0.10.1',
    changes: [
      'Performance overlay: your changes wait until you press Save, or Ctrl + S. Until then, games and your saved looks stay as they were. Save as new keeps the old look, and leaving with unsaved changes asks first.',
      'Performance overlay page: click a number in the preview to go straight to its setting. Pointing at a number also marks its setting, and the other way round.',
      'Covers light up when you point at them. Settings, under Appearance, has four animations to try and choose from: Colour glow, Light sweep, Tilt and Edge light. You can also turn it off.',
      'Fix: the performance overlay made games stutter a little, about four times a second. It now uses the font that you choose in RivaTuner, so Bold text is gone.',
      'Fix: turning the performance overlay on during a game made the game stop for a moment. That happens much less often now, unless you show the graphics card’s time per frame.',
      'Performance overlay: Look is tidier. Style and Colours show small pictures, with the one in use marked, and everything else stands in one list below them.',
      'A game’s details show when it was released. The date comes from Steam, so games that are not there have none.',
      'Focus mode can be turned off for single games. Right-click an installed game, or open its details.',
      'HDR turns off sooner after a game closes: about 2 to 3 seconds with Steam, and up to 8 seconds with other stores.',
      'Fix: a thin line of the still picture could show below the moving preview in a game’s details.',
      'Fix: in focus mode, a thin line of the background showed around the apps that stay visible.',
      'Fix: in focus mode, videos froze or went black in an app that stays visible when its window was maximised or full screen.'
    ]
  },
  {
    version: '0.10.0',
    changes: [
      'Focus mode, in Settings: your other monitors go black while a game from your library fills one. Alt + Tab out of the game, or move the cursor onto a black monitor, to see them again.',
      'Ctrl + Shift + F10 turns focus mode on and off, also during a game. You can choose other keys, and turn off the fade.',
      'Apps can stay visible in focus mode, for example a chat. Only their windows show, and the rest of the monitor is black.',
      'Settings has a search box, and categories that open and close.',
      'The Performance overlay page has one line for each group. Open a group to choose its numbers. The sliders icon has decimals, refresh rate and more.',
      'The sidebar is shorter. Game Pass and Collections fold away, and Hidden and Tools and extras are under Put away.',
      'The performance overlay no longer slows games down. RivaTuner Statistics Server, which is free, now draws it inside the game instead of a window above it. RivaTuner must be open, and the overlay page helps you get it.',
      'Performance overlay: Session playtime, under Time, shows how long the game has been open.',
      'Fix: the shortcuts for the overlay and focus mode did nothing in games that block other programs, for example DOOM: The Dark Ages.',
      'After an update, the app shows once what is new.'
    ]
  },
  {
    version: '0.9.0',
    changes: [
      'New stores: GOG, Ubisoft, EA and Battle.net. Their installed games show by themselves. Connect, in Settings, signs you in on the store’s own page to add the rest, after it tells you the risks. Disconnect deletes the saved sign-in.',
      'Each store has a switch in Settings, to hide the ones you do not use. Nothing is deleted.',
      'Moving pictures in game details are now on from the start. You can turn them off in Settings.',
      'Fixed: with frame generation on, the 1% low in the overlay followed the real frame rate instead of the frame rate on the screen.',
      'Performance overlay: Where the numbers come from now shows each number with its source and whether it works. A PC without MSI Afterburner, HWiNFO or Core Temp no longer gets a warning about the processor’s temperature, and the overlay leaves that number out.'
    ]
  },
  {
    version: '0.8.2',
    changes: [
      'Add a game, in the sidebar, adds any game that is not from Steam, Epic or Xbox. Choose its program, and the app works out which game it is, asks you if that is right, and gets the cover and details. It counts the hours itself.',
      'Double-click an installed game to play it.',
      'A new icon: a cat asleep on a shelf of games.',
      'Game details can show a few moving seconds of the game at the top. Turn on Moving pictures in game details in Settings. They stop while a game is open or you use another window.',
      'HDR cannot be turned on for a game or a collection when your main monitor does not support it. The app tells you so, and HDR stays off.'
    ]
  },
  {
    version: '0.8.1',
    changes: [
      'You can turn off the Game Pass catalogue if you do not have Game Pass, in Settings under Stores. Xbox games on your PC still show.',
      'Random game is no longer in the Game Pass section.'
    ]
  },
  {
    version: '0.8.0',
    changes: [
      'The app can update itself. When there is a new version, Update available appears in the sidebar and shows what is new. One click downloads and installs it.',
      'It looks for updates once a day. You can turn that off, or look yourself, in Settings under About.'
    ]
  },
  {
    version: '0.7.2',
    changes: [
      'The performance overlay leaves its window alone while you play. It moved itself to the front twice a second and changed its size with the numbers, which could interrupt dragging with the mouse.'
    ]
  },
  {
    version: '0.7.1',
    changes: [
      'The performance overlay stays on after you restart the PC or the app, until you turn it off yourself.'
    ]
  },
  {
    version: '0.7.0',
    changes: [
      'Each view and collection keeps its own filters, also after you close the app. Clear all takes them away. The search box still starts empty.',
      'Random game, next to Select, spins the covers and picks one of the installed games shown. Play it or spin again. Filters narrow down what it picks from.'
    ]
  },
  {
    version: '0.6.3',
    changes: [
      'The performance overlay no longer ends up behind a game that opens, or that changes from full screen to borderless. You do not need to turn it off and on again.'
    ]
  },
  {
    version: '0.6.2',
    changes: [
      'The sliders for how see-through the overlay is are now called Background alpha and Text alpha. You find them under Look. At 0% background, only the text shows.'
    ]
  },
  {
    version: '0.6.1',
    changes: [
      'PC latency now includes the wait until the game begins its next frame, as NVIDIA’s number does. It was much too low at low frame rates.',
      'PC latency can come from the game itself without RivaTuner, in games that report it.'
    ]
  },
  {
    version: '0.6.0',
    changes: [
      'Save performance overlay layouts under a name, and switch, change, rename, sort and share them in the layout manager.',
      'With frame generation on, the overlay shows the real frame rate next to the one on the screen. With DLSS, that needs RivaTuner.',
      'PC latency uses NVIDIA’s own timings in more games, so the estimate marked with ≈ is needed less often.',
      'The overlay measures frames without RivaTuner, reads AMD and Intel graphics cards, and has more sources for the processor’s temperature.',
      'When a number cannot be read, the overlay page says why and how to fix it.',
      'Right-click a number to give it its own refresh rate.'
    ]
  },
  {
    version: '0.5.5',
    changes: [
      'The frame rate in the performance overlay comes straight from RivaTuner while that is open, so it no longer runs behind. Without RivaTuner, the overlay measures it itself as before.',
      'That own measurement, the latency and the use of the graphics card are fresher too, and the overlay updates four times a second. Choose another refresh rate under Groups.',
      'Right-click a number in the overlay editor for its own decimals, colour and unit. For the frame rate, latency and 1% low, also choose how many seconds they look back.'
    ]
  },
  {
    version: '0.5.4',
    changes: [
      'The performance overlay can show the processor’s temperature. Select Temperature in the Processor group. It comes from MSI Afterburner, which must be open.'
    ]
  },
  {
    version: '0.5.3',
    changes: [
      'Preview on screen shows the performance overlay with example numbers where it would be in a game, and follows your changes. You do not need a game for it.'
    ]
  },
  {
    version: '0.5.2',
    changes: [
      'Undo and redo your changes to the performance overlay, with the arrows next to its preview or with Ctrl + Z and Ctrl + Y.'
    ]
  },
  {
    version: '0.5.1',
    changes: [
      'The performance overlay is now one thin line, for example FPS: 118 | GPU: 92% 66°C | CPU: 38%. It replaces the grid. Your shortcut and its place on the screen stay.',
      'GPU, CPU, memory and frame rate are ready-made groups. Each has its own colour and order, or colour all titles and all numbers at once.',
      'The background and the text each have their own strength, and the spaces adjust themselves.'
    ]
  },
  {
    version: '0.5.0',
    changes: [
      'New: a performance overlay above your games, with frame rate, 1% low, latency, graphics card, processor and memory. Ctrl + Shift + F9 turns it on and off.',
      'Arrange it under Performance overlay: drag the boxes on a grid, drag it to a corner, and choose colours, see-through, shape and size.'
    ]
  },
  { version: '0.4.6', changes: ['Fixed: a middle click in a collection often did nothing, because the wheel moved a little.', 'Hold the middle button and drag to scroll in collections too.'] },
  {
    version: '0.4.5',
    changes: [
      'Make collections inside the Game Pass catalogue, with rules, exclusions and everything else that collections have.',
      'Open store page is now a button with an arrow, next to the star in the details of a game.'
    ]
  },
  {
    version: '0.4.4',
    changes: [
      'Games that are open now are marked Running, however you started them.',
      'Just start typing to search, without clicking the search box first.',
      'In a collection, middle-click a game to remove it. Undo brings it back.',
      'HDR turns off within seconds after a Steam game closes, instead of up to a minute and a half.',
      'Fixed: Open store page showed the front page of the Epic Games Launcher instead of the game.'
    ]
  },
  { version: '0.4.3', changes: ['Right-click a game under Excluded games to see which rules leave it out, and why.'] },
  { version: '0.4.2', changes: ['Rules no longer have to leave out games whose value is not known: choose Include them under the rules of a collection.'] },
  {
    version: '0.4.1',
    changes: [
      'Excluded games: browse the games that are not in a collection, and click one to force it in.',
      'Open store page opens Steam, the Epic Games Launcher or the Microsoft Store instead of the website.',
      'Click the version number to see what changed.'
    ]
  },
  { version: '0.4.0', changes: ['Filter by VR, VR only and not VR, also in the rules of a collection.', 'See and change which games are excluded from a collection or always in it.'] },
  { version: '0.3.1', changes: ['Open DLSS 5 Manager from the sidebar.', 'Fixed: HDR stayed on after pressing Play on a tool that never closes, such as Wallpaper Engine.'] },
  { version: '0.3.0', changes: ['Start with Windows.', 'Keep running in the tray after the window is closed or minimised.'] },
  { version: '0.2.1', changes: ['Fixed: HDR stayed on after Game Library was closed and opened again.', 'Fixed: HDR stayed on when a game was started again right away.'] },
  {
    version: '0.2.0',
    changes: [
      'Themes and accent colours.',
      'Ctrl and the scroll wheel change the cover size.',
      'See about how long a game is, and filter by it.',
      'Hours and last played for games whose store gives none, such as Game Pass games.',
      'See which games start with HDR, and filter by it.',
      'Find games that have all of the genres you pick.',
      'Tools, test versions and bonus content have their own view.',
      'The playtime filter shows how many games it cannot place.',
      'Fixed: installed Steam games that were never started count as not played.'
    ]
  },
  {
    version: '0.1.5',
    changes: ['Remove a game from a collection that fills itself, and it stays out.', 'Turn on HDR for a whole collection.', 'Move games from one collection to another.', 'Change the size of the covers.']
  },
  { version: '0.1.4 and earlier', changes: ['Steam, Epic and PC Game Pass games in one place.', 'Filters, and collections that fill themselves by rules.', 'HDR for the games you choose.'] }
]

/** Counts the lines too, because a version that is not published yet can grow. */
export const newsKey = ({ version, changes }: Release): string => `${version}:${changes.length}`

/** What the user has not read yet, the newest first. `seen`: the last `newsKey` they read, empty for a copy from before this was kept, and missing for a new one. */
export function newsSince(seen: string | undefined, version: string | undefined, log = CHANGELOG): Release[] {
  const [newest] = log
  if (seen === undefined || !newest || newest.version !== version || newsKey(newest) === seen) return []
  const last = log.findIndex((release) => release.version === seen.split(':')[0])
  return log.slice(0, Math.max(1, last))
}
