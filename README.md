# Aer

A browser with a development environment built in: tabs, spaces and split view, terminals and coding agents in tabs, and an agent that works in your pages using your own Claude Code or an Anthropic API key.

This is an early build. It is developed on Windows; the macOS port compiles but has not yet been run on a Mac.

## Run it

You need Node 22 or later and Git.

```
npm install
npm start
```

## Build an installer

Windows (on Windows):

```
npm run installer
```

macOS (on a Mac):

```
npm run installer:mac
```

The result is in `release/`. Neither installer is signed with a developer certificate.

- Windows shows "Windows protected your PC": choose More info, then Run anyway.
- macOS refuses an app from an unidentified developer on first launch: right-click the app, choose Open, then Open again. If it says the app is damaged, run `xattr -cr /Applications/Aer.app` and try again.

## Layout

Settings (the sliders button at the foot of the sidebar) take the page's place, gathered by what they are about. Under **Look** there are three choices about the window:

- **Tabs**: in a sidebar, or in a row across the top.
- **Sidebar on the**: left or right.
- **Address**: in a bar on top, or at the head of the sidebar with no bar above the page. Off a Mac a slim row stays for the window's buttons.

With the sidebar put away, the tabs are a list that comes out over the page from the sidebar's side. With the address in a bar, the bar stays on top. With the address in the sidebar nothing does: the page has the whole window but for a slim margin, which moves the window, and touching the margin on the sidebar's side brings out the sidebar with the address and the window's buttons at its head.

## A new tab

A new tab opens on a page of Aer's own, and a window with no tab in front shows the same page: the time and the day, a greeting, a field to say where to go, and the ten sites gone to most as a row of tiles. Nothing joins the list of tabs until the person goes somewhere, and Escape leads back to the tab they came from. The field offers what the command bar offers once something is written in it, or at the arrow keys.

- **The sites** are counted by the browser's own history. A visit counts when its address was written or picked, not when a link led there or words were searched for. A right click on a tile leaves its site out.
- **The picture** behind the page is the photograph of the day, out of focus, with the name of who took it in the corner. The cog across from it has another photograph, the same one sharp, or a picture of your own in its place, which can also be dropped on the page. Settings has a painted place instead: of a kind that goes with the space's colour, another spot of it each day, and nothing fetched.
- **The name** in the greeting is the first name the computer has for the person. It can be changed where it stands, or taken away.
- **What you left unfinished** stands under the field: up to three things you began to watch or listen to and left before their end, the last one first, each with a picture, a line for how far you got and how much is left. A press opens it again and it goes on from a little before where you left it. What plays this minute is in its card at the foot of the sidebar and is not offered here as well.

Aer keeps this for anything five minutes long or more that you were half a minute into: a film, a talk, a long video, not a song and not a broadcast. It notes the page's address, the name, a small picture and the place, in a file of its own on your computer (`begun.json`, beside the host's other things), a dozen at most and none for longer than a month. Played to its end, a thing is forgotten. A right click forgets one or all of them, clearing the history forgets all, and Settings turns the keeping off, which also forgets what was kept. If you come to such a page another way, the card of what plays offers the place you left it at for a moment ("From 21:30").

The photographs are the one thing fetched for this page. For now they come from [Lorem Picsum](https://picsum.photos), which hands out photographs published on Unsplash: Aer asks it for one photograph a day by the photograph's number and size, with no cookie and nothing about you or your browsing, and keeps the last few on your computer, so the day's is there at once and the last one stays where there is no network. Until one has come, and where none can be had, the painted place lies there. `AER_PHOTOS=off` in the environment turns the fetching off altogether.

## Update without reinstalling

Once a build with this feature is installed and has been started, changes to Aer's own code reach it with:

```
npm run hot-update
```

That builds and puts the result in the `hot` folder of Aer's data folder. A running Aer shows "Restart to update" beside the build number; otherwise the next start runs it. An update that fails to start is skipped and the installed build runs instead. Deleting the `hot` folder goes back to the installed build.

A hot update carries only what is in `dist/`. A change to the dependencies (Electron, node-pty and the rest) still needs a full installer, and the command says so.

The Chromium build goes one further. While you work on Aer, keep this running:

```
npm run watch:fork
```

After every change in `src` it gives the result to the Aer that is running on this computer. If only the interface or the cards have changed, it is there at once, and tabs, terminals and agents stay as they are. If the host has changed too, Aer shows "Restart to update". An interface that does not come up makes way for the one before it, and the command says why. `npm run hot-update:fork` does it once.

`npm run publish:live` gives a build to every installed copy, on Windows and macOS alike. It is signed with a key that only the publishing computer has. Copies ask every two minutes and then show "Update", or "Restart to update" where it takes one. Builds are numbered by the time they were made, so the later one is the newer, whichever computer it comes from.

Neither carries Chromium, Aer's own C++ or the small starter: those take a new package. A copy is only given builds of its package's generation, the number in `chromium/GENERATION`. Raise it when the interface or the host comes to need something new of the C++ or the starter, so that older packages are not given what they cannot run.

## The agent

Press Ctrl+E (Command+E on a Mac). It runs on Claude Code if that is installed and signed in, and otherwise asks for an Anthropic API key, which is kept encrypted on your computer. It opens tabs of its own, asks before anything it cannot undo, and keeps notes between conversations as markdown files you can read and edit.

Other coding agents can drive Aer too: `aer` on the PATH of Aer's terminals, and an MCP server that Settings can connect to Claude Code. They reach only the tabs they opened themselves. While one works in a tab, a page that asks is told that something other than a person is at the wheel.

## Cards in the sidebar

On the Chromium build Aer reads the sites you have open and puts what matters in the sidebar, with buttons that press the page's own. A tab's row carries a word or a ring, and opens while the pointer rests on it. What will not wait stands at the foot of the sidebar.

- **Playing and calls**: what plays, with its buttons and a line to go along it by, also while the card is folded; a call, with its time, microphone and camera, and a live picture of it.
- **Assistants**: ChatGPT, Claude, Gemini and eleven more. A ring while an answer is written, its last words, Stop, and a box to reply in.
- **Work**: your open pull requests, which come by themselves; GitHub Actions; unread mail, and the codes that came by it; your next meeting, with the way in.
- **Shopping**: a price and whether it fell, the cart of a shop that offers to tell, parcels, auctions. **Watch** has Aer look again with no tab open.
- **Reading**: search results to step through, a long page's contents, a recipe's steps, news told as it happens.
- **Under way**: flights, scores, quotes, weather, schoolwork, waiting rooms, whether a service is down.

Resting the pointer on a card opens it. What plays is named in full beside its picture, with the site it plays on and the buttons the row has no room for: ten seconds back and on, the video out into a window of its own, the sound off. A call shows as it is at that moment, and a flight or a parcel says what its page says. The row itself stays where it was, under the pointer.

For any other site, right-click its tab and choose **Make a card for this site…**: the agent writes one, and it stays only if you press Keep.

What a card reads stays on your computer. Pages of banks, health and signing in are not read, except for whether they ask for a code. A tab's menu can keep one site quiet, and Settings turns all of it off.

## Video outside its page

On the Chromium build a video shows a corner while the pointer moves over it. Press it, and the video is lifted out of its page and floats over everything else. Where it was there is a hole, with Aer showing through, and a button that puts it back.

What you lift out yourself stays out, whichever tab you go to. What followed you out of its tab comes home when you do. A floating video, or a small window of a site's own, opens where you last had one of the same site.

The window does not come out of nothing. Lifted from a page that is in sight, it starts exactly where the video lies there, as large as it is there, and glides to its place. Put back, it glides home and lands on the hole, and only then does the page have the video again. A video that follows you out of a tab you have just left has no page to rise from and fades in at its place, and one that has been scrolled out of sight is simply back. With less motion asked of the computer, nothing glides.

## Protected video

Netflix and services like it send their video under a protection that the browser has to answer for. Chromium answers through a part of Google's, Widevine, which a browser may only carry under a licence, and Aer has none yet. A Mac has an answer of its own: Apple's protection, FairPlay, is in the web engine that comes with the computer, the one Safari uses.

So on a Mac the Chromium build hands the tabs of such sites to that engine. To you it is a tab like any other. It has its row and its address, goes back and forward, finds words, is made larger and smaller, is light or dark with Aer. What plays in it shows in the sidebar with its buttons, and so does what its site has to say: the readers that work in Chromium's pages work there too. A small mark before the address says that it is a protected tab.

- **Which sites.** The ones named in Settings under "Watching and listening". The known services are there from the start. A tab's menu adds the site it is on, or takes it off again ("Open in a protected tab", "Open in an ordinary tab"), and the tabs that are open follow at once. "Not played" hands nothing over.
- **Sites that are not named.** When a page asks the browser for protected playback and is refused, you had just pressed something there or its address is one of a page to watch on, and nothing plays some seconds later, Aer asks in the address's place: "This video needs a protected tab". Saying yes adds the site. It asks once for a site while Aer runs. Pages that only ask what the browser can do, as Vimeo and Pluto TV do before playing something unprotected, are not asked about.
- **Signing in.** What you sign in to in a protected tab is kept by that engine, apart from Aer's other tabs, for each profile and for each space that keeps its own logins. So such a site asks you to sign in once more, and the passwords Aer has saved are not offered there.
- **Its history.** Where a protected tab goes is written into Aer's history like any visit, so it is found in the command bar and counts among the sites gone to most. Going back from its first page leads to the page the tab had before, and forward again to the protected one.
- **Windows it opens.** A window that such a page opens by itself, as some do for signing in, is a protected tab of its own that stays tied to the page, so the two can speak; it goes when it closes itself. A link followed into a new tab is a tab like any other.
- **A film follows you.** A video that plays there with its sound on goes out into the Mac's own small video window when you go to another tab, and comes home when you are back, as a video does from any tab ("Video follows you out of its tab" in Settings). The card's button lifts it out and puts it back as well, and one you lifted out yourself stays out. The button on that window which sends the video back brings its tab to the front. Closed there by its cross, the video stays in its tab until you have been back. Where the window stands is the Mac's to remember, in one place for every site. Gone again within a couple of seconds of coming back, the video follows a moment later: the Mac takes its window back when asked for it sooner.
- **An agent in one.** The agent's tools work in a protected tab as in any other: it opens one, reads it, presses and types in it, takes its picture and sends it on. A tab an agent opens stays out of sight, and its page then stands in a window nobody sees, so that it draws and plays as it would in front. Presses and keys reach it as from the pointer and the keyboard, and a key the page does not take goes no further: it does not close your tab or reach the menu bar. An agent can ask for a protected tab at a site that is not named (`protected` in `aer_open_page`). A picture has one point for each point of the page, and video under protection is left out of it by the system, so whether a film plays is asked of the film. A list of choices is not pressed open there, where nobody would see it. While a password field has the keyboard, the Mac locks the keyboard against other programs as it does in front, and lets go when the tab closes or the agent has been done for a minute.
- **What does not reach into it.** Extensions and the blocker, the hole and the lift (the Mac's small video window is there instead), the moving picture of a tab on its card, hiding an element, and downloads. Two pages side by side and a peek are always Chromium's own.

The list of known services is a place to start from: each still has to be tried with an account of its own. On Windows there is no such engine. The way there is PlayReady inside Chromium, which is not switched on yet.

## What differs on macOS

- Attaching another program's window to a tab is Windows only.
- Shortcuts use Command. History is Command+Y, back and forward are Command+[ and Command+].
- In the Chromium build a terminal is Control+`, as Command+` is the system's own.

## Layout

- `src/main` — the engine (Electron main process), the agent, the MCP server and the `aer` command.
- `src/shell` — the window's interface (Preact). The rules it is drawn by are in [DESIGN.md](DESIGN.md).
- `src/chromium`, `src/host` — the same shell hosted inside a Chromium fork, in progress.
- `src/sites` — the cards' half that runs in the sites' own pages: one reader for each kind of site. And the hole a lifted video leaves, and what speaks for a page in a protected tab (`protected.ts`).
- `chromium` — Aer's part of the fork: its own C++, the patch to Chromium's files, and what builds and ships it. Chromium itself is not in this repository.
- `test/chromium` — tests for the Chromium build.

## The Chromium build

`chromium/BASE` names the Chromium commit Aer's changes are for.

- **Windows**: in a checkout of that commit, `node chromium/import.mjs [path to chromium/src]` puts Aer's changes in, and `node chromium/export.mjs` brings back what was changed there. Each carries only what was changed on its own side since the two last agreed. Where the same file was changed on both, they stop, touch nothing, and say how to have git merge the two. Compile with `autoninja -C out/Aer chrome`.
- **macOS**: `sh chromium/mac-build.sh` fetches Chromium, puts the changes in and compiles. It needs Xcode, about 50 GB and, the first time, some three hours (on an M3 Pro). Changes to Aer's own C++ take minutes. It leaves out the checks Chromium has for its own developers, any of which closes the browser when it fails. The Windows build still has them; `dcheck_always_on = false` in `out/Aer/args.gn` there takes them out, and all of it is compiled again.

Then `npm run package:fork` makes the app, in `release/fork`.

## Tests

- `npm run test:sites`, `npm run test:photo`, `npm run test:begun`, `npm run test:protected`, `npm run test:carry`, `npm run test:updates` and `npm run test:terminal-activity` need no browser. None of them, nor any below, asks anyone for a photograph: those come from a stand-in.
- `npm run test:chromium` drives a build of the fork; `AER_CHROME` says where that is. With `AER_PACKAGE` set as well, to `Aer.exe` or `Aer.app/Contents/MacOS/Aer`, most of them start the packaged app instead.
- The tests use made-up pages under the names of real sites, which Chromium is told to find on this machine. The computer's own engine cannot be told so, and would go to the sites themselves. So under test no tab is handed to it (`--aer-protected-off`), except in `test/chromium/protected.test.mjs`, which uses pages by this machine's number alone.
- `npm run test:stand-in` is for a Mac without a build. The real host and shell run against ordinary Chrome, which has to be installed, and what needs the fork itself is skipped.

Run `node build.mjs` before the last two, and before `test:updates`.
