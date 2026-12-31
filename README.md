# Game Library

<a href="https://github.com/srivera20-zxc/Game-Library/releases/latest/download/Game-Library-Setup.exe"><img src="docs/download.svg" alt="Download for Windows" width="340" height="64"></a>

The button always gets the newest version, for Windows 10 and 11. Open the downloaded file and the app installs itself. If Windows says **Windows protected your PC**, that is because the installer is not code-signed: choose **More info**, then **Run anyway**.

A Windows app that shows your Steam, Epic, PC Game Pass, GOG, Ubisoft, EA and Battle.net games in one list. You can search, filter and sort them, mark favourites and finished games, and group them in collections that fill themselves by rules. Filters and rules include single-player, co-op, indie and about how long a game takes, to help you choose what to play next. A page of its own shows deals, free games and prices over many stores, with a wishlist. Another shows how full your drives are, which games take the space, and what you could remove. A third finds mods on Nexus Mods, adds them to games and takes them out again. A fourth adds your own games for consoles, which emulators on your PC play. A fifth backs up your saves and puts them back. Play, install and uninstall open the store's own app, which does the work. Play can also turn on HDR first, for the games you choose.

## Run, test and build

You need Windows 10 or 11 and Node.js 22.12 or later.

```
npm install
npm run dev         # with live reload
npm start           # builds, then runs without installing
npm test
npm run typecheck
npm run dist        # builds the installer in release/
```

`npm run dist` needs a project folder with a path of 173 characters or fewer. In a deeper folder the installer tool stops with `could not open file: ...allowOnlyOneInstallerInstance.nsh`.

The first `npm run dist` downloads Electron and the installer tools. The installer is for one user and does not ask for administrator rights. It is not code-signed, so Windows SmartScreen may warn about it.

`node scripts/make-icon.mjs` packs the PNG files in `build/icon` into `build/icon.ico`. `cat.svg` is the drawing for large sizes and `cat-small.svg` the one up to 40 pixels, where the PNG files are fitted to whole pixels.

## Updates

The installed app asks GitHub once a day for the newest release of this repository, and shows **Update available** at the top when there is one. Nothing is downloaded until you choose **Update now**. The app then compares the installer's size and SHA-256 with what GitHub says, closes, installs it and opens again. A switch in Settings turns the daily check off.

A release needs the tag `v<version>` and the file `Game-Library-Setup-<version>.exe`. The first list in its notes is what the app shows as new. Add the same installer again as `Game-Library-Setup.exe`: the download button at the top of this page needs that name.

## Filters

Start typing anywhere in the library to search it. New text replaces the last search.

Each choice under Filters shows how many games it would leave. Games that a choice cannot place, because the value is missing, are counted as "not known". Without a Steam key, that includes the playtime of most Steam games.

Each view and collection keeps its own filters, also after you close the app. **Clear all** takes them away. The search box starts empty.

**Random game** picks one of the installed games shown, so filters narrow it down too. It shows every game once before any comes back while its window is open. Nothing starts until you choose **Play**.

Next to Genre, **Any of these** shows games with at least one of the ticked genres, and **All of these** only games that have every one. With "All", the number next to a genre is what would be left after ticking it.

**VR** shows every game that can be played in VR, **VR only** those that need a headset, and **Not VR** those without a VR mode. It comes from Steam. When Steam says that VR is optional, the same game from Epic or Game Pass stays "not known", because that version may lack it.

## Without Game Pass

**Show the Game Pass catalogue** in Settings, under Stores and then PC Game Pass, takes the catalogue and its collections out of the app and stops its download. Xbox games on this PC still show. Turning it on again brings everything back.

## Collections inside Game Pass

**New collection** under Game Pass catalogue makes a collection that holds only games from that catalogue, on this PC or not. It has the same rules, exclusions and HDR switch as any other. Saving a filter while you look at the catalogue also makes one of these. Games from other stores cannot be added. Version 0.4.4 and older cannot read these collections.

## Values that are not known

When a rule cannot place a game because its value is missing, the window with the rules says so. **Include them** lets those games in, and the rule then ends in "or not known". Select that to leave them out again. Version 0.4.1 and older cannot read a collection with such a rule.

## Games excluded from a collection

A collection with rules has an **Excluded games** link next to **Edit rules**. It shows the games you removed and those that the rules leave out. Click a game and save to force it in, whatever the rules say. Right-click it to see which rules leave it out, next to what is known about the game. **Always included** shows the games you forced in; click one there to let the rules decide again. Game Pass games that are not on this PC are listed only for collections inside Game Pass. For the others, right-click one and choose **Add to collection**.

## Where your data is

Everything is in `%APPDATA%\Game Library`, for the installed app and for `npm start`. Uninstalling keeps it. Delete the folder to remove it.

| File | Contents |
| --- | --- |
| `user-data.json` | Favourites, hidden and finished games, what you called a game or not a game, collections and the games excluded from them, HDR choices |
| `settings.json` | Theme and accent colour, Game Pass region and language, region and currency for Deals, HDR, focus mode, playtime and game length switches, the performance overlay |
| `added-games.json` | The games you added from a program: where it is, the name and the details from Steam |
| `playtime.json` | Hours and last played dates that the app counted itself |
| `wishlist.json` | Your wishlist, the prices you would pay, the last prices seen, and the games that you do not want recommended |
| `overlay-games.json` | Games that may not show the overlay, and what was changed for them |
| `sign-in-steam.bin` | Your Steam key, encrypted for your Windows account |
| `sign-in-nexus.bin` | Your key for Nexus Mods and whether the account has Premium, encrypted the same way |
| `sign-in-gog.bin`, `sign-in-ubisoft.bin`, `sign-in-ea.bin`, `sign-in-battlenet.bin` | Your sign-in at that store, if you connected it, encrypted the same way |
| `library-*.json`, `gamepass-catalogue.json`, `steam-lookups.json`, `steam-lengths.json`, `xbox-sizes.json` | Copies of the last sync |
| `deals.json` | Answers about prices from the last week, with what you searched for |
| `storage-sizes.json` | How large game folders are that their store gives no size for |
| `mods.json`, `mods` | The mods you added, a copy of each file of a game that a mod replaced, your categories, sets and notes, lists of plugins from before a change, and what is in which game. Turn all mods off before you delete these |
| `nexus.json` | Which game is which on Nexus Mods, newer versions of your mods, mods that you saved for later or looked at, and whether mods for adults show |
| `downloads` | Files from Nexus Mods that you have not added yet. The app empties it when it closes |
| `emulators.json` | Your emulators and game folders, the games found there, and what you chose for them |
| `emulators` | Games that the app unpacked, and lists of discs. An emulator can put saves next to an unpacked game, so look inside before you delete it |
| `saves.json`, `saves` | Your choices for backups of saves, and files that a restore is working with. The backups themselves are in the folder that you see in **Saves**, usually `Game Library Saves` in your user folder |
| `automations.json` | Your automations: which files run, how, and the last runs. Which game has which is in `user-data.json` |
| `window.json` | Window position |
| `hdr.json` | Which display to turn HDR off on, while the app has it turned on |

To move to another PC, copy `user-data.json`, `settings.json`, `playtime.json`, `added-games.json`, `emulators.json` and `wishlist.json`. The Steam key and the sign-ins cannot be decrypted there, so add them again. Copy `automations.json` too if the other PC has the same programs in the same folders. If not, use **Export** and **Import** in **Automations**, and choose the files again. For backups of saves, copy their folder and choose it there in **Saves**, under **Settings**.

## Where the games come from

- **Steam.** Installed games come from Steam's files on this PC. For your whole library, add a free Steam Web API key in Settings. The app sends it only to `api.steampowered.com`. Anyone with the key can use it in your name, so do not share it. You can revoke it on Steam's key page.
- **Epic.** Epic has no official way to read a library. The app reads the list that the Epic Games Launcher keeps on this PC, for the account that used the launcher last. It does not sign in to Epic or read the launcher's sign-in files. Open the launcher to update the list.
- **PC Game Pass.** The app shows the public PC Game Pass catalogue for your region, and Xbox games installed on this PC. It does not sign in to Microsoft.
- **GOG, Ubisoft, EA and Battle.net.** Installed games show by themselves. **Connect** in Settings adds the ones that are not installed.
- **Emulators.** Your own games for consoles, from folders that you choose. See [Emulators](#emulators).
- **EA games bought on Epic.** They show as Epic games and start through Epic, which tells the EA app who you are. Epic's own list says which games these are. Games that Steam, Epic or another store installed are never listed twice.

Each store has a switch in Settings. Off hides its games, and the app stops asking that store for anything. Nothing is deleted.

### Connecting GOG, Ubisoft, EA or Battle.net

These stores have no official way for an app like this to read a library, so the app reads it as their websites do. That can stop working at any time, and a store may not allow it in its terms. The app says so before it opens anything.

- You sign in on the store's own page, in a separate window with the address of that page at the top. The app does not read or save your password.
- Afterwards the app keeps the store's cookies, or for Ubisoft its sign-in ticket, encrypted by Windows for your account. They go only to that store. Cookies of other sites, such as a Google sign-in, are not kept.
- **Disconnect** deletes them, and the list of games from that account.
- A program that runs under your Windows account could misuse a saved sign-in, so do not connect on a PC that you share.
- Tick a box like **Remember me** on the page, or the sign-in ends soon. Signing in through Google can fail in that window.

Games that you own on Steam or Epic are not listed a second time under Ubisoft, and a copy that Steam, Epic or Xbox installed shows only there.

### Adding any other game

**Add a game** in the sidebar takes a program (`.exe`) on this PC, for a game that is not from one of the stores above. The app reads the title from the files beside the program, from the program itself and from the name of its folder. Then it looks the title up in Steam's public store and asks you whether the game is right. You can choose another match, search for another name, or keep only a name without a cover.

- Steam gets the title, or the game's number on Steam, and nothing about you or your files.
- Play starts the program itself. HDR, Running, collections and the overlay work as for other games, and the app counts the hours of games that you start with Play.
- If you move the game, choose **Find the program** in its details. **Remove from library** leaves the game on your PC.
- A program that must run as administrator makes Windows ask you first.

### Leaving a game out of a collection

Removing a game that the rules added also excludes it, so the rules do not add it again. Edit the rules of the collection to see its excluded games and let them back in. Adding an excluded game by hand puts it back too. You can also middle-click a game in the collection to remove it, and **Undo** brings it back. Holding the middle button and dragging scrolls instead. **Move to another collection** adds a game to one collection and removes it from the one on screen in a single step.

### Tools and extras

Programs, tools, test versions, films and extra content are in **Tools and extras**, and in no other view, count or collection. The app decides in this order:

1. **Your own choice.** Right-click and choose **This is a game** or **Not a game**. It stays that way after every sync.
2. **What you did with it.** Favourites, finished games and games that you added to a collection by hand stay with your games.
3. **What Steam calls it.** Demos and mods count as games. If Steam calls something a game, the title is not looked at, so some betas and servers stay with your games.
4. **The end of its title**, when no store says what it is: Benchmark, Bonus Content, Artbook, Dedicated Server, Playtest or Beta. The list is in `src/shared/extras.ts`.

### Release date

A game's details show the day it came out, as Steam gives it, also for games from other stores. The other stores often give the day they began to sell a game, so their dates are not used. Games that Steam does not know, or has not released yet, show no date.

### Player modes and indie

Player modes are what each store lists for a game. **Single-player only** means that the store lists no way to play with others.

| Shown as | When |
| --- | --- |
| Indie | Many Steam players tag it Indie. Or no large company made it, and the developer lists it as Indie on Steam or Epic gives it the Indie tag. |
| Not indie | A large company made or published it, and few or no players call it indie. The companies are listed in `src/main/providers/indie.ts`. |
| Not known | There is no evidence either way. Filters and rules leave these games out, and say how many. |

After a sync, the app looks up the titles of your Epic, GOG, Ubisoft, EA and Battle.net games and of the public Game Pass catalogue on Steam. Epic marks few indie games, Microsoft marks none, and the other stores give no cover or genre for an installed game. It needs the same title and a company in common. The first time takes several minutes in the background, and the answers are then kept for weeks. Steam gets only the titles, without your name or any account. The app never sends the titles of Xbox games outside that catalogue to anyone.

### Game length

No store says how long a game takes, so the app works it out from what players report. The details show a range, such as “3 to 5 hours”: the middle half of the latest 100 public Steam reviews, by the hours that each reviewer had played when they wrote it. A quarter had played less and a quarter more. The middle value decides which length choice the game fits in filters and rules. It is not a time to finish the story. People who write reviews often play more than others, some write before they finish, and open-ended games run high.

- **Not known** means that Steam has fewer than 20 usable reviews, that the game has no single-player mode, or that the app has not found the game on Steam yet. Refunded copies do not count. Filters and rules leave these games out.
- The source is Steam's documented `IUserReviewsService/GetAppReviews` on `api.steampowered.com`. The app sends only Steam's number of the game, and Steam sees your internet address as with any request. It sends no name, key, account or cookie. For Epic and Game Pass games it uses the match from the lookup above.
- The answers also contain texts and account numbers of reviewers. The app drops them on arrival, and saves only three figures and a date for each game.
- It works in the background, one game about every 2 seconds, installed games first, and asks again after about 6 months. When Steam limits requests, it pauses for 5 minutes.
- To stop these requests, turn off **Look up how long games take** in Settings. It is on by default. Lengths that the app already has stay.

### Deals, free games and prices

The **Deals** tab shows what is on sale, games that are free for now, the price of a game in each store, and a wishlist. The app asks these services without an account and without a key. None of them gets your library, your name or an account, except for the Steam wishlist below. Each sees your internet address, as with any request.

| Service | What it is for | What it gets |
| --- | --- | --- |
| `www.cheapshark.com` ([CheapShark](https://www.cheapshark.com/)) | Deals, prices in each store, the lowest price ever | What you type in the search box, the filters, and its numbers of the games that you look at or that are on your wishlist |
| `www.gamerpower.com` ([GamerPower](https://www.gamerpower.com/)) | Free games | Nothing but the question |
| `api.nexusmods.com` ([Nexus Mods](https://www.nexusmods.com/)) | Games, mods, files, newer versions and links for downloads, when you use **Nexus Mods** in the Mods tab | The names of the games you open there, what you search for, the numbers of mods and files, and checksums of archives. Your key goes along only for what needs it: checking the key, trending mods, changes, and links for downloads |
| `*.nexusmods.com` and the servers that Nexus Mods names | Pictures of mods, and the files you download | Which picture or file, never your key |
| `www.ecb.europa.eu` (European Central Bank) | Exchange rates, only if you chose another currency | Nothing but the question |
| `api.steampowered.com` | Prices on Steam in your region, and pictures | Steam's numbers of the games shown and of those on your wishlist, and your two-letter region |

- **Region.** Under **Settings** in the Deals tab, you choose the region for prices. Until then it is the one for Game Pass. Only Steam gives a real price for it. CheapShark knows only what stores ask in the US, in US dollars.
- **Currency.** Choose another one there, and amounts in US dollars show in it with ≈, because they are worked out and not what the store asks. The price in dollars stays next to it. The rates are the euro foreign exchange reference rates of the [European Central Bank](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html), which are free without a key and have to name the bank as their source. They are new on working days, and the app keeps them for 12 hours. Without another currency, the bank is not asked.
- **Open** on a deal at Steam shows the game in the Steam app, if Steam is on this PC. The other stores open in your browser: CheapShark does not say which number a game has there, so the app cannot name a page to their launchers. That way goes through CheapShark or GamerPower to the store. CheapShark asks for links of that kind as the only condition for its prices, so it gets nothing from a visit in the Steam app. **On CheapShark**, next to each deal, opens the page of the game there. The app adds nothing of its own to a link and earns nothing. It opens only addresses that it builds itself, for these two sites, IsThereAnyDeal and Steam.
- **For you** recommends games that are on sale. The app asks CheapShark for up to three pages each of the best and the most popular deals, which are the same for everybody, and Steam for the genres of those games. Which of them fit you is worked out on this PC, from the genres, ways to play, hours, last played dates, favourites, finished and hidden games in your library, and your wishlist. None of that is sent. **Not interested** takes a game out for good, and you can undo it there or under **Settings** in the Deals tab.
- **Price history on IsThereAnyDeal**, in the prices of a game, opens the page of that game on [IsThereAnyDeal](https://isthereanydeal.com/) in your browser, with what each store asked over the years. For a game without a number on Steam, it opens a search for the title there. The app itself asks that site for nothing, and has no connection to it.
- **Compare prices** forgives typing errors, missing words, another order and short forms such as gta 5. The app puts the name right with a list of well-known games in the app, the Game Pass catalogue, your wishlist and games it has shown prices for, never with your library. If the name as typed finds nothing good, it asks CheapShark up to two more times, with the corrected name and with one word of it.
- **Hide games I have** compares titles and Steam numbers on this PC. Your library is not sent.
- **Wishlist.** It stays on this PC. The app looks at its prices when you open it, and twice a day while the app runs. **Set my price** marks a game once it costs that or less, and the tab counts the games that are on sale or at your price.
- **Get my Steam wishlist** asks Steam for the public wishlist of the account that is signed in to Steam on this PC. It sends the public number of that account, only to Steam, only when you press it, and does not use your Steam key. A wishlist that your Steam privacy settings hide cannot be read.
- Pictures come from the servers that these answers name, over https: mostly Steam's, else the store's or GamerPower's. They are not told which page asks.
- Answers are kept for an hour, and each service gets one request at a time. Without an answer, the page shows the last one and says how old it is.
- A deal of another edition, or with another name, is not recognised as a game you have.

### Undocumented sources

These can change or stop without notice. If a sync fails, the app keeps the last good list.

- The Epic launcher's cache files
- The lists of installed games that the other launchers leave in the Windows registry and in their games' folders
- For connected stores: `www.gog.com` and `menu.gog.com`, `account.battle.net`, `accounts.ea.com` and `service-aggregation-layer.juno.ea.com`, `connect.ubisoft.com` and `public-ubiservices.ubi.com`
- `catalog.gamepass.com` and `displaycatalog.mp.microsoft.com`, for the Game Pass catalogue
- `IStoreBrowseService`, `IStoreQueryService` and `IStoreService/GetTagList` on Steam, for names, art, prices, genres, player modes, release dates and tags
- `store.steampowered.com/api/appdetails`, for whether a developer lists a game as Indie
- Steam's and Xbox's local files, for installed games

## Storage

The **Storage** tab shows each drive that holds games: how full it is, and how much the games of each store take. A drive counts as nearly full with less than 10% and less than 100 GB free. Below are all installed games, by size, drive, store or last played.

Click a drive to go into it. The list, the total, the share of each store and **Make room** are then only of that drive. Click it again, or press Escape or B on a controller, to see all drives.

Steam, Epic, EA and Xbox games have a size already. The app measures the folders of the others itself, one at a time, only while no game is open, and keeps the result for a week. **Stop** ends it.

**Make room** suggests what to uninstall on a drive: large games that you finished, never played, or last played more than 3 months ago. It leaves out favourites, open games and games that you added yourself. Games without a last played date are in a list of their own. **Uninstall** opens the store or Windows settings, as everywhere in the app.

**Leftovers** looks in the folders of Steam for what no installed game uses: folders in `common`, shader caches, and parts of downloads. It lists nothing where it cannot be sure, for example when a manifest cannot be read, and says so. It does not look at workshop content, saves outside the game folders, or other stores.

What you choose there goes to the Recycle Bin after you confirm it, and is checked again right before. The app stops when something changed, when a game is open, or when it does not fit in the Recycle Bin, because Windows would then delete it for good. The space is free once you empty the bin.

**Move** opens the place where the store moves a game. Steam and the Xbox app can do that. The other stores need the game installed again on the other drive. The app never moves game files itself.

The idea comes from [GameIndex](https://github.com/atxoxx/GameIndex). The code is our own.

## Mods

The **Mods** tab lists the installed games and says which have mods. **Mods** in the details of a game goes straight to that game.

**What is there already.** The app shows Steam Workshop items that are on this PC, and mods in folders that games and mod loaders often use, such as `BepInEx\plugins`, `Mods` and `~mods`. You can turn the ones in folders off and on, delete them to the Recycle Bin, or make one of them your own mod without changing its files. When it is off, the app keeps its files and puts them back later. It leaves a mod alone, and says why, when it is not clear which files belong to it. Steam manages the Workshop, so a button opens each item there. The names of Workshop items come from Steam's public service, which gets their numbers and nothing else.

**Adding a mod.** Get it from Nexus Mods inside the app, or choose a `.zip`, `.7z` or `.rar` file that you have. The app unpacks it in its own folder, checks it, and shows where each file goes, which files of the game it replaces and which other mods have the same files. You choose the folder. `.7z` and `.rar` use the `tar.exe` that comes with Windows 11, after the app has checked the list of files itself. Archives with a password or in several parts are refused.

**Mods with choices.** Many mods come with a FOMOD installer that asks questions. The app shows them step by step in its own window, with the pictures from the mod, and then shows where the chosen files go. It never runs a script from a mod, and says so when a mod has one. It cannot check which version of the game a mod asks for, and says that too.

**On, off and order.** The app keeps its own copy of each mod. Before a file of the game is replaced, it keeps that one too, and puts it back when you turn the mod off or remove it. If two mods have the same file, the lower one in the list wins, and you can drag them. **Conflicts** shows which mods want the same files and who wins, and swaps two of them. Files that are identical do not count. **Undo** takes back the last change of what is on and in which order, until you close the app or add, update or remove a mod.

**Finding your way.** Search, filter, sort and group your mods. Categories come from Nexus Mods, and you can make your own. With **Select**, or Ctrl or Shift and a click, you change several at once: the app shows what will happen first, and if one of them does not work, what happened to each. Click a mod for its files, what it needs, your notes and its history.

**Check** compares the files of all mods with the game, and looks for needed mods that are missing or off, mods for an older version of the game, wrong plugins and empty folders. It changes nothing by itself. It knows the version of a game only when its program says so and the page of a mod names versions.

**Sets.** A set remembers which mods are on, in which order. Rename, duplicate and compare them, or save one to a file for somebody else. The file has names, versions, numbers on Nexus Mods, the order and your notes on these mods, and no folders or anything else about you. When you add such a file, the app shows which mods you have and can get the others from Nexus Mods.

**Plugins.** Some games from Bethesda keep a list of plugins (`plugins.txt`). For Skyrim Special Edition and Fallout 4, you can turn plugins on and off and move them. Masters stay before the others and before what needs them, and the app keeps the list from before for an undo. For Skyrim, Skyrim VR, Fallout 3, New Vegas, Fallout 4 VR, Oblivion and Starfield, it only shows the list, because these keep the order in another way or it is not certain.

- If something else changed a file in the meantime, such as an update of the game, nothing happens until you choose to leave that file or to change it anyway. The app keeps a copy of what it replaces.
- The app writes down each change before it starts. If it is cut short, by an error or a power cut, everything goes back to how it was, right away or the next time the app starts.
- Nothing changes while a game is open, in folders that Windows protects, or through links to other folders. The app never asks for administrator rights.
- Archives with paths that lead out of the folder, links, names that Windows reads differently, or far too much content are refused. Nothing in an archive is run, and the app says when one holds programs or scripts.
- Removed mods go to the Recycle Bin. When you uninstall a game, the app keeps its mods and the kept files until you remove them.

**Anti-cheat.** The app adds no mods to a game when it finds an anti-cheat in its folder, by names of files, or when the game is on a short list of online games that check players on their own servers. It looks again before every change, and leaves the anti-cheat alone. The list cannot know every game, so turn mods off before you play online.

### Nexus Mods

**Nexus Mods** on the page of a game shows mods for it, with a search by name, categories, and filters for tags, language, date, size, downloads, likes and author. Sort them, or let chance decide. The filters stay for each game. If the app chose the wrong game, or is not sure, you choose it. The page of a mod shows its description as plain text, what it needs, its files and what changed. **Save for later** keeps a mod in a list, and **Recently viewed** has the ones that you looked at. Both stay on this PC. Mods for adults only are hidden until you turn them on.

**Several at once.** **Get all needed mods**, **Update all** and the mods of a **collection** go into a list, and the app gets them one after another. Each one goes through the same preview and checks, and free members still click on the site for each file. From a collection, only its mods come, and not the settings that its author made for other mod managers.

**Your key.** Looking around works without one. To add one, sign in on Nexus Mods, open [the page for keys](https://www.nexusmods.com/settings/api-keys), copy the **Personal API Key** at the bottom, and paste it under **Settings** in the Mods tab. The app checks it with Nexus Mods, stores it encrypted for your Windows account and does not show it again. It keeps whether you have Premium, and not your name or email. Do not give your key to anybody. If somebody has it, revoke it on that page.

**Downloads.**

- With Premium, the app downloads a file directly.
- Free members have to click on the site for each file. The app opens the right page. With a key and **Take links from Nexus Mods** turned on, the click sends the file to the app. Otherwise, download it in the browser and choose it in the app.
- **Take links from Nexus Mods** is off at first. It makes this app the program for `nxm://` links, in place of Vortex or Mod Organizer. The app says who has them now, and gives them back when you turn it off or uninstall. A link that you did not ask for in the app is used only after you say yes.
- The app checks the size of each file, and its checksum when Nexus Mods has it. It loads only over secure connections, and only from the servers that Nexus Mods names. Then everything goes through the same checks and preview as a file of your own, and games with an anti-cheat stay closed.

**Newer versions.** The app remembers which file a mod came from. It looks for newer ones when you open the game in the Mods tab, at most once a day, or when you choose **Look for newer versions**. In the settings of the Mods tab, you can make that once a week or never. You can skip a version, or not hear about a mod. An update shows what changes first, and **Go back** brings back the version from before. For a mod that you added yourself, choose **Find it on Nexus Mods**.

**Limits.** Nexus Mods lets each account ask only so often. Settings shows how much is left, and the app says when nothing is.

**The rules for this app.** Nexus Mods allows personal keys for [testing and personal use](https://help.nexusmods.com/article/114-api-acceptable-use-policy). An app for the public has to be registered there first. Game Library is not registered, is not made or checked by Nexus Mods, and has no key in its code.

The idea comes from [GameIndex](https://github.com/atxoxx/GameIndex) here too, and the code is our own.

## Emulators

The **Emulators** tab puts your own games for consoles into the library and starts them in the emulators that you have. The app contains no games, system files or emulators, does not download any, and does not say where to get them. Use your own copies.

**Emulators.** The app looks for 36 well-known emulators in Windows' list of installed programs, in the usual folders, and one or two folders deep in places such as `Emulators` on each drive. It never searches a whole drive. **Add emulator** takes any other program. For each one you can change the name, the systems it plays, the arguments, full screen and notes, and choose its folders for system files and saves. RetroArch plays the systems that it has a core for.

**Folders.** Choose a folder and the system its games are for. **Several systems** sorts them by the names of the folders inside and by types of files that only one system has. The app tidies the names, puts the discs of one game together, and leaves out what is not a game, or what it is not sure about. It looks again when something in the folder changes, or only when you ask. Looking waits while a game is open. The app only reads these files. It never changes, moves, renames or deletes them, and does not follow links that lead out of the folder.

**In the library.** The games show with the name of their console. Filters, collections, favourites, HDR, playtime, **Now running** and **Close game** work as for other games. The switch under Stores in Settings hides them all. **Leave out** hides single ones. When a drive is not connected, its games show as not installed and keep everything.

**Play** starts the emulator with the file. You choose the emulator for a system, and for a single game. Arguments go to the program one by one and never through a command line, so a file name cannot turn into an option. `%GAME%` stands for the file, `%FOLDER%` for its folder, `%NAME%` for its name without the ending, and `%CORE%` for the RetroArch core.

- A game with several discs starts with all of them where the emulator takes a list, and otherwise with the first. You can also start another disc.
- An emulator that cannot open `.zip` or `.7z` gets the unpacked game. The app keeps the last five in its own folder, and never deletes files there that it did not unpack, such as saves.
- One program plays many games, so the app remembers which game it started in which process. A game that you open in the emulator yourself is not counted.
- FinalBurn Neo finds games only in the folders that are set in FinalBurn Neo itself.

**Check** lists what keeps games from starting: an emulator or a folder that is gone, a system without an emulator, a system file that is missing, an empty file. For system files the app looks at the names in the folder where the emulator looks, and for some at a checksum. It only says what is there. **Compare files** finds games that are there twice.

**Covers and details.** Without a cover, a game has a coloured one with its title. **Fill in** takes the cover and details from a game in your library with exactly the same title. You can also type them, with the address of a picture on the web. For these games the app sends nothing to anyone, neither titles nor systems. A cover loads from the address that it has.

**Saves.** The details of a game list its saves, and open them in Explorer. The **Saves** tab backs them up. See [Saves](#saves).

**Export setup** writes your emulators, folders and choices to a file, and **Import setup** reads one. The file holds no games, but it says where your folders are.

Version 0.11.0 and older ignore these games and keep what you chose for them. They cannot read a collection with a rule for the store Emulators.

The list of systems, types of files, program names and system files comes in part from [GameIndex](https://github.com/atxoxx/GameIndex), under the MIT licence. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Saves

The **Saves** tab backs up the saves of your games and puts them back. It is on from the start. You can turn it off for one game or for all.

**When.** After a game closes, the app compares its saves with the last backup and copies them if they changed. It does not matter how the game was started. Nothing is copied while any game is open. What changed while the app was closed is caught up later. **Back up now** and **Back up all** do it by hand, with a note if you like, and adding a mod offers it too.

**Finding saves.** The app looks in Steam's folder for Steam Cloud, in the folders of Ubisoft Connect, GOG Galaxy and the Xbox app, in the places that Unreal, Unity, Godot and Ren'Py games use, for folders with the name of the game in the usual places, for save folders inside the game, in a list of known games, and at the saves of your emulators. It fetches nothing from the internet for this. Each place shows where it is and why the app chose it. You can turn a place off, name it, or add a folder or file yourself. Choose it in a window, or select **Enter a path** and paste it. Online games keep your progress on their servers, so there is nothing to back up.

**Never copied:** sign-ins, tokens and cookies, browser data, programs, logs, caches, shaders and crash reports, and what is behind links. You can add more to leave out. A place with far more than saves need stays off until you turn it on, and one backup holds up to 20,000 files or 2 GB.

**The backups** are normal `.zip` files, one for each backup, in a folder that you choose. Each one says which game it is of and when it was made, so another PC, or a new copy of the app, finds them in the same folder. If the folder is in OneDrive, Google Drive or Dropbox, that app uploads it. Game Library itself sends nothing. A backup that is only in the cloud shows in the list, and arrives when you open it. The files are not encrypted.

**Entering a path.** This works for a place with saves, for the folder with the backups, and when a restore asks for a folder. Quotes, forward slashes and names such as `%AppData%`, `%LocalAppData%`, `%UserProfile%` and `%ProgramData%` are fine. The folder or file has to be there, and the same rules count as for one that you choose in a window. The app refuses paths of a server (`\\server\share`) without opening them, because Windows can send your sign-in to such a server.

**Notes.** A backup can have a note of up to 200 characters. Add, change or remove it later in the menu of the backup. The note is in the `.zip` file, so your other PCs see it. The app writes a new file next to the old one, reads all of it, and only then puts it in the place of the old one.

**Keeping.** The app keeps the last 10 backups of each game and up to 10 GB for all. You can change both, and keep any number up to 1,000, or all. If a lower number or less space deletes backups, the page first says how many. The oldest go first. The last one of a game and those that you **keep for good** are never deleted by themselves. What you delete by hand goes to the Recycle Bin.

**Restoring.** The app first shows which files are replaced, added or came later, and you choose what happens to the later ones. Then:

1. It checks that no game and no program from the folder of the game is open, that nothing changed since you looked, that no link leads elsewhere, and that there is enough space.
2. It makes a full backup of the present saves and checks it. Without that, nothing is restored.
3. It unpacks and checks the backup in its own folder, keeps a copy of each file that changes, and writes down what it is going to do.
4. It writes each file next to its target and then swaps it in.

If any step fails, everything goes back to how it was, right away or the next time the app starts, also after a power cut. Until then the app does not start that game.

- A backup never decides where files go. The place comes from what this PC knows about the game, or you choose it.
- Saves of the Xbox app are tied to your account, and some games keep progress in the Windows registry. The app backs up both, but does not put them back.
- After a restore, Steam can ask which saves to keep. Choose the ones on this PC.
- Backups that are damaged, or that somebody changed, are refused.

The idea and a part of the list of known games come from [GameIndex](https://github.com/atxoxx/GameIndex), under the MIT licence. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Playing a game

Press Play in a game's details, or double-click an installed game in the grid or the list. A double click on a game that is not installed only opens its details.

## Automations

An automation is one or more of your own programs or scripts that run before a game starts, after it closes, or both. You set it up once and give it a name. From then on it is a switch, so you never choose the files again for the next game. Open it in Settings, under **While you play**, or from the details of a game.

**Which games.** The switch is in the details of an installed game, in its right-click menu, in the bar for several selected games, in the editor and at the top of a collection, and under **Choose games** in Automations. It can also be on for all games, including those that you add later. A choice for a single game always wins. **Tools and extras** follow only their own switch, because a tool can stay open for days. Version 0.11.0 and older cannot read a collection that has an automation.

**Steps.** Each side has up to 10, in the order that you choose. A step can be a program (`.exe`, `.com`), a batch file (`.bat`, `.cmd`), a PowerShell script (`.ps1`), a script for Windows (`.vbs`, `.js`, `.wsf`), or one for AutoHotkey (`.ahk`) or Python (`.py`) if those are on this PC. A shortcut to one of these works too: the app keeps the file that it leads to, without the arguments of the shortcut. For each step you choose:

- its arguments and the folder that it runs in. `%TITLE%`, `%FOLDER%` and `%STORE%` stand for the title, folder and store of the game,
- whether to wait until it has ended, to go on at once, or to start it right after the game,
- when to stop it if it takes too long, from 10 seconds to an hour,
- a pause before it,
- its window: hidden, minimised or normal. Scripts start hidden. Programs with a window start minimised and do not take the focus,
- what happens if it does not work: start the game anyway, or do not start it,
- whether to run it as administrator. This is off at first.

After a game there is one more: **Close what was started**. It asks the programs that the steps before the game left open to close, as the X of a window does, and ends what is still open 5 seconds later. It never closes a program that was open before, or one in the folder of a game.

**When you press Play**, the steps run first, then HDR turns on, and then the game opens. A panel in the app shows the step, with **Skip this step**, **Start the game now** and **Do not play**. If you choose the last one, or a step says that the game may not start, the steps after the game run at once, to put things back.

**After the game.** The app waits until the game itself has closed, not its launcher, in the same way as for hours. That takes about 10 to 20 seconds, up to 90 for a game that was open only briefly, and 5 minutes if it never started. Force quit counts too. While you play, the app looks at Windows' list of programs every 10 seconds, also for a game with hours from its store, and does nothing else.

- **Two games at once with the same automation.** The steps before run for the first game only, and those after when the last one has closed.
- **The app closes or crashes during a game.** The steps after it run the next time the app is open, once. If the game closed more than 12 hours ago, the app asks first.
- **Quitting the app, or turning off the PC, while steps run.** Quitting waits up to 30 seconds for a step after a game. What is left runs at the next start. A step that had begun does not run again.
- **A game that the app cannot see closing**, as with some Xbox games. The app asks you to say when you have finished.
- **A game that you start elsewhere**, such as in Steam. Nothing runs, because it is too late for the steps before it. An automation can be set to run its steps after such a game. The app notices the game only while its window shows.

**Your files.** Only you choose them, in the file window of Windows. The app remembers the size, time and content of each one. If a file has changed since, it does not run until you select **Use the changed file**, unless you said that it may change. Arguments go to the program one by one, never as a command. A batch file gets them so that no character in them can start something else. For a PowerShell script, the app lifts the rule against script files for that one run and changes no setting of Windows. A step gets no sign-ins from the app.

**Run as administrator.** The app never does this by itself. You can turn it on for a step, and Windows then shows its own question each time. The app cannot answer it or remember your answer, and never runs as administrator itself. Choose it only for files that you trust.

- If you say no, the step did not work, and what you chose for that happens. The time for the question does not count for the time limit. If you skip the step while Windows asks, answer the question first.
- The app cannot see what such a program writes. Windows may not let the app end it at its time limit, when you skip it, or with **Close what was started**. **Last runs** then says that it is still open. It can also start in another folder than the one you chose.
- The app checks the file right before the question, and keeps others from changing it while the question is open. It cannot check other files that yours uses, so it warns you if other programs can change the file without asking.
- A file that may change cannot have this, because whatever it has become would run with full rights, unchecked.
- For a script, the question names the program that runs it, such as Windows Command Processor.

If a program asks for administrator rights by itself, Windows shows the same question, and the app cannot see what the program writes either.

**Last runs** shows the last 60 steps with their result, code, time and last lines. **Try the steps** in the menu of an automation runs them now, without a game. **Export** saves names, arguments and choices to a file. What you import arrives turned off, without files and without **Run as administrator**, so nothing runs before you have chosen each one.

Some online games do not start, or ban you, while an AutoHotkey script or PowerShell is open. Let such a step end before the game, or leave it out for those games.

The idea comes from [GameIndex](https://github.com/atxoxx/GameIndex). The code is our own.

## Moving pictures

The top of a game's details plays a few silent seconds of its trailer. The clips come from Steam, also for games from other stores that Steam has. The app asks for a clip only when you open a game, and each one is 1 to 3 MB. **Moving pictures in game details** in Settings turns them off. Clips never play while a game is open or while you use another window.

## Running games

A game that is open is marked **Running**, whoever started it. The app checks every 5 seconds while its window shows, using Steam's own answer and Windows' list of programs. A program name that is very common, or that two of your games share, does not count, so an Epic or Game Pass game can lack the mark. Games outside your library are never marked.

An open game cannot be started again. Its Play button becomes **Close game**: the app asks the game's window to close, as its X does. If the game is still open after 8 seconds, the app offers to end it. **Force quit** does that at once, as Task Manager does, and what the game has not saved is lost. The open games are also under **Now running** at the bottom of the sidebar, with both buttons. The app closes only programs in the game's own folder.

## HDR

HDR is off for every game until you choose it. Right-click an installed game or open its details to turn it on; Select does this for many games at once. The switch at the top of a collection turns it on for every installed game in it, including games that join later. A choice for a single game always wins over its collections. Settings lists what you chose. If your main monitor does not support HDR, the app says so and HDR stays off.

An installed game that starts with HDR has an "HDR" mark on its cover and in the list, and Filters can show only the games that start with it or without it. Saving that filter as a collection copies the games shown: a rule cannot ask about HDR, because a collection can turn it on.

When you press Play on one of them, the app turns on HDR on your main monitor, waits up to 3 seconds for Windows to confirm, and then opens the store's app. A problem with HDR never stops the game. After the last game you started here closes, the app turns HDR off again.

- **The HDR switch** in the sidebar, under **Add game**, shows whether HDR is on for your main monitor and turns it on or off. It also follows a change that you make with Win+Alt+B or in Windows settings. What you choose there is yours: HDR that you turned on stays on after a game, HDR that you turned off stays off until you press Play on a game with HDR, and a countdown ends. If your main monitor does not support HDR, the switch cannot be used and says why.
- HDR that was already on is never turned off. If you change HDR yourself during a game, the app leaves it alone.
- While the app's window is open, a countdown of 3 seconds starts as soon as the app sees that the game is gone, with **Keep HDR on** and **Turn off now**. It stops when the game opens again. With the app in the tray or minimised, HDR turns off without it.
- For a minute after that, the app offers **Turn HDR back on**.
- **Keep HDR on** and **Turn HDR back on** count once. HDR then stays on until the next game that starts with HDR closes, also when you restart the app.
- To always keep HDR on after a game closes, use the switch in Settings.
- HDR turns off about 2 to 3 seconds after a Steam game closes, because Steam says so. For games from other stores it takes up to 8 seconds. If the game ran for less than 30 seconds, it takes about 10 seconds with Steam and up to 35 with other stores: that can be a launcher which is still opening the game. A game that closes and starts itself again after a longer pause runs without HDR until you press Play. If the game never starts, HDR turns off after 5 minutes.
- If the app was closed or crashed during a game, it turns HDR off at the next start. After 12 hours it leaves HDR as it is.

HDR stays on, or is not turned on, in these cases:

- **The app does not know a game's install folder or program files.** HDR turns on and stays on, and the app says so. This can happen with some Xbox games.
- **The game was already open when you pressed Play.** HDR stays as it is, because switching blanks the screen.
- **The game takes more than 5 minutes to start.** HDR is turned off before it opens.
- **The game was started outside this app.** The app does not follow it.
- **Another program with the same file name starts at the same time as the game.** HDR stays on until that program closes.
- **Wallpaper Engine or a similar program is started with Play.** HDR stays on until it closes, so do not choose HDR for it.

The app's own helper switches HDR, in a fraction of a second, and ends before the game opens. It does not matter what Steam counts as an open game, so a launcher or tool that you started from Steam does not get in the way. It also runs for a moment when you open or come back to the app's window, to read whether HDR is on. While a game runs, the app only checks Windows' list of programs, every few seconds. The helper opens no game and needs no rights.

Syncing uses Windows PowerShell: the app asks it for the list of installed Xbox games at every start, at every sync, and when an Xbox game folder changes. [Steam asks players to close PowerShell](https://help.steampowered.com/en/faqs/view/22C0-03D0-AE4B-04E8) while they play games with Valve Anti-Cheat. While Steam has a game open, or a game that the app counts the time of, the app keeps the last list instead and asks again after that game closes.

## Performance overlay

The **Overlay** tab sets up the performance overlay. It puts one thin line of text in the game, for example `FPS: 118 | GPU: 92% 66°C | CPU: 38%`. **Ctrl + Shift + F9** turns it on and off, and you can choose another shortcut. It also works in games that switch off the shortcuts of other programs: while a window fills the screen, the app asks Windows 50 times a second whether the keys of its own shortcuts are down, and no other keys than those and Ctrl, Alt, Shift and Windows. It stays on after a restart until you turn it off. The numbers are in ready-made groups. Each has a switch. Open a group to choose what it shows, drag the groups into another order, and colour each one or all of them at once. Click a number in the preview to go straight to its setting. The sliders icon next to a number, or a right-click on it, opens its own decimals, period, refresh rate, colour and unit. The background and the text each have their own alpha (see-through) slider under **Look**, and all spaces follow the size of the text. **Preview on screen** shows it with example numbers, also without a game. The arrows next to the preview undo and redo your changes, and so do **Ctrl + Z** and **Ctrl + Y**.

Changes to the look, the numbers and the place wait until you press **Save** or **Ctrl + S**. Until then, games keep the saved overlay, and only the preview and **Preview on screen** show the change. A game that starts ends that preview. **Save** also changes the saved look that you are using, whose name is at the top, and **Save as new** keeps that one as it was. **Discard** goes back, and undo brings the changes back again. Leaving the page or choosing another saved look with unsaved changes asks first. Nothing asks when the app closes or updates: the changes are there, still unsaved, when you open the page again. The shortcut and the other switches work at once.

- **RivaTuner Statistics Server**, which is free, must be open. It draws the line inside the game. This app gives it only the text and puts no window above the game, because Windows then has to put every frame together, and that costs many frames. Without RivaTuner nothing shows, and the overlay page has the steps to get it or start it.
- The line uses the font that you choose in RivaTuner, at the size that you choose here. If the app named a font, RivaTuner would make it anew at every change of the line, and the game would wait about 8 ms each time.
- A game that has just opened shows the line after about 15 seconds. RivaTuner cannot go into some online games that stop cheating, and the overlay does not show in those.
- **Each open game has a row** at the top of the page, which says how the overlay stands there. **Showing** means that RivaTuner draws in that game and nothing speaks against it; the app cannot see your screen. **Can't see it?** goes through the usual causes.
- **DirectX 10 by mistake.** Some DirectX 11 games, such as Dota 2, also answer to DirectX 10. RivaTuner then draws where nobody can see it. The app notices that in RivaTuner's own list, without touching the game, and says once that the overlay may not show. **Fix it** turns RivaTuner's DirectX 10 part off for that game, with two lines in `Profiles\<game>.exe.cfg` in RivaTuner's folder. Windows copies the file itself and asks for permission, so nothing of this app runs as an administrator. Then restart the game. A real DirectX 10 game would lose the overlay by it; the app notices that at the next start and offers to undo it. **Fixed games**, at the end of the page, undoes it too, and keeps everything else in the file.
- RivaTuner's on-screen display is on while the overlay shows, and goes off again after if it was off before. What you show with RivaTuner or MSI Afterburner themselves appears in that time too.
- **The frame rate** comes from RivaTuner too, which times every frame.
- **PresentMon**, by Intel, comes with the app. It runs only during a game, and only while the overlay shows latency, the real frame rate or the time per frame of the graphics card or processor. With the overlay already on, it starts while the game still loads. It never follows the keyboard or the mouse, and it follows the graphics card's work only for the time per frame of the graphics card. It needs a Windows account in the group Performance Log Users, also when it is an administrator's. The overlay page has a button that adds your account, and says what it does first.
- **Real frame rate:** while DLSS, FSR or similar makes up frames, the overlay shows the rate that the game itself renders next to the one on the screen, when the game or the driver says it. With DLSS, that needs RivaTuner.
- **1% low** is about the frames on the screen, as the frame rate is, so you can compare the two. Generated frames count together with the real one that they came with.
- **Latency** is the time from a click until its frame is on the screen, without the mouse and the screen themselves. It comes from the game itself or from NVIDIA Reflex, through RivaTuner, in games that have it. In others it is an estimate, marked with ~. When the game does not say when the click came, the app adds the average wait for the next frame, which is half a frame.
- **The graphics card** is read through NVIDIA's own tool, MSI Afterburner or Windows, so AMD and Intel cards work too. Windows gives no power or fan speed.
- **The processor's temperature** comes from MSI Afterburner, HWiNFO or Core Temp, one of which must be open, because Windows gives none to normal programs. Without one, the overlay leaves this number out and everything else works.
- **Session playtime**, under Time, is how long the game has been open, whoever started it, and also when the overlay came later. Time while the PC sleeps counts too.
- **Where the numbers come from**, on the overlay page, shows the source of each number, and steps for one that is missing.
- **Saved looks** keep how the overlay looks and where it is under a name. Select one to use it at once. You can copy one as text to share it.
- Nothing is measured while the overlay is off.

## Focus mode

**Focus mode**, in Settings under **While you play**, covers every other monitor with black while an installed game from your library fills one. It is off until you turn it on. **Ctrl + Shift + F10** switches it, also during a game, and so does the tray icon's menu. You can choose other keys, or none. The black fades in and out; **Fade in and out** turns that off.

- The black comes a second after the game is in front. It goes away as soon as another window is, for example with **Alt + Tab**.
- Move the cursor onto a black monitor, and that one comes back. It turns black again a second after the cursor has left.
- The black is a plain window that never takes the focus. Nothing is changed in the game or in Windows' display settings, and the programs behind it go on.
- On an OLED monitor, black turns the pixels off. Other monitors keep their backlight on.
- It does not start for a game in a window, for a browser or video player, or for a game that is not in the library. **Add a game** helps with the last one.
- **Choose apps**, under **Apps that stay visible**, keeps the windows of some apps on the screen, for example a chat or a browser. The rest of their monitor is black, also where another window is in front of them. You can use these apps without ending the black. Move the cursor onto the black next to them to see the whole monitor. It is black again a second after the cursor is on the app or has left.
- To leave a game out, right-click it and choose **No focus mode for this game**, or use the switch in its details. Both are there for installed games while focus mode is on. Settings lists the games that are left out.
- To know which program is in front, the app asks Windows five times a second. It does so only while focus mode is on and there is a second monitor. While apps stay visible on a black monitor, it also asks where their windows are, 25 times a second, so that the opening follows a window that you drag.

## Playtime that the app counts itself

Some games have no hours from a store: Game Pass games, games you added yourself, and Steam games without a key. When you start such a game with Play, the app counts how long it runs. The game gets a last played date when the app first sees it running, and its hours when it closes. Its details say "Counted by this app since" and the date. As soon as the store gives its own hours, those are shown instead. The two are never added up.

- To see whether the game is still open, the app checks Windows' list of programs every 10 seconds, as for HDR. It does not use PowerShell for this and does not touch the game.
- Time while the PC sleeps does not count.
- If you close the app during a game, the time until then counts. If the game still runs when you open the app again, it goes on from there. After a crash of the app, up to 2 minutes are missing.
- Settings has a switch to turn this off, and a button that deletes the counted numbers.

## Themes

**Appearance**, at the top of Settings, has six themes: Graphite, Black for OLED screens, Midnight, Plum, Ember and Light. **Match Windows** uses Graphite or Light, and changes when Windows does. Each theme has its own accent colour, and you can choose another. The colours are in `src/renderer/src/themes.css`. A test checks that text is easy to read in every combination.

**Cover animation**, also there, is what a cover does when you point at it: Colour glow, Light sweep, Tilt, Edge light or nothing. Only the cover under the pointer is animated.

## Startup and tray

Closing the window leaves the app running in the tray, the icons near the clock. Click its icon to open the window again, or right-click it for **Quit**. In Settings, under **Startup and tray**, you can turn that off, start the app with Windows, start it in the tray, and minimise to the tray. `"Game Library.exe" --quit` ends a running copy.

## DLSS 5 Manager

When [DLSS 5 Manager](https://github.com/NODIX-TECH/DLSS-5-MANAGER) is on this PC, a button at the bottom of the sidebar opens it, or brings its window to the front. It is a separate app by another developer with its own updates. Game Library does not read or change its files.

## Sidebar

Game Pass, Collections and Put away in the sidebar fold with one click on their heading. A closed section still shows the view that you are in.

## Tabs

Drag a tab at the top to move it. The app keeps your order. Without a mouse, right-click a tab (or press Menu on a controller) and choose **Move left**, **Move right** or **Usual order**. Settings stays at the right. A tab that comes with a later version goes next to the tab that it usually follows.

Ctrl+1, Ctrl+2 and so on open the tab in that place, in your order. Settings is the last one. The digits of the number pad work too. LB and RB on a controller follow the same order.

## Cover size

Use the slider above the grid, or hold Ctrl and scroll over the games. One notch of the wheel is one step, and the game under the pointer stays in view.

## Controller

An Xbox or PlayStation controller can use the app while its window is in front. The D-pad or the left stick moves, A (Cross) presses, B (Circle) goes back, X (Square) marks a favourite, Y (Triangle) searches, Menu (Options) opens the right-click menu, LB and RB (L1 and R1) switch between the tabs at the top, and the right stick scrolls. A row at the bottom shows the buttons that work right now, drawn as on the controller that is used, and the things they work on carry the same icons. While steps run before a game, B goes to the button that stops them. Typing, choosing a colour, dragging and signing in to a store still need the keyboard and mouse. The code is in `controller.ts`, `controller-focus.ts` and `components/Controller.tsx`. Chromium looks for controllers all the time while a page listens for one, so the page only listens in front, and only when Windows has a controller connected.

Steam can also turn a controller into a keyboard and mouse on the desktop. The app then drops the key that comes with a press, and keeps the row when Steam moves the mouse, but Steam’s mouse movement and clicks stay. Its desktop layout can be changed in Steam’s settings.

## Known limits

- The app cannot tell whether you have a Game Pass subscription, and does not list Xbox games that you bought but have not installed.
- Microsoft does not offer playtime for Xbox games. The app counts it only for games that you start with Play in this app, from the day you first do so. Games started elsewhere are not counted.
- Some Xbox games hide their program files, so the app cannot see when they close. They get a last played date from pressing Play, but no hours.
- "Never" as the last-played date of an installed Steam game means that Steam has no play on record on this PC. If you played it on another PC, a Steam key brings in the date.
- Epic playtime and last-played dates appear only when the launcher has saved them.
- Epic marks few games as indie, so many small Epic games are "not known".
- Epic's store button opens a search for the game's title.
- Ubisoft Connect opens without going to the game when you choose Install, and so does Battle.net for games newer than this version of the app. EA's and Battle.net's store buttons open the front page of their shops.
- Games that only Battle.net has, such as World of Warcraft, have no cover.

## The factory

New work goes through `factory/`: agents use the app and write requests, the requests become backlog items with mockups, and only the items that the owner approves are built. See `factory/README.md`.
