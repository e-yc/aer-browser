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

Settings (the sliders button at the foot of the sidebar) has three choices:

- **Tabs**: in a sidebar, or in a row across the top.
- **Sidebar on the**: left or right.
- **Address**: in a bar on top, or at the head of the sidebar with no bar above the page. Off a Mac a slim row stays for the window's buttons.

With the sidebar put away the window is the same in every layout: the bar on top, and the tabs as a list that peeks out from the sidebar's side.

## Update without reinstalling

Once a build with this feature is installed and has been started, changes to Aer's own code reach it with:

```
npm run hot-update
```

That builds and puts the result in the `hot` folder of Aer's data folder. A running Aer shows "Restart to update" beside the build number; otherwise the next start runs it. An update that fails to start is skipped and the installed build runs instead. Deleting the `hot` folder goes back to the installed build.

A hot update carries only what is in `dist/`. A change to the dependencies (Electron, node-pty and the rest) still needs a full installer, and the command says so.

## The agent

Press Ctrl+E (Command+E on a Mac). It runs on Claude Code if that is installed and signed in, and otherwise asks for an Anthropic API key, which is kept encrypted on your computer. It opens tabs of its own, asks before anything it cannot undo, and keeps notes between conversations as markdown files you can read and edit.

Other coding agents can drive Aer too: `aer` on the PATH of Aer's terminals, and an MCP server that Settings can connect to Claude Code.

## What differs on macOS

- Attaching another program's window to a tab is Windows only.
- Shortcuts use Command. History is Command+Y, back and forward are Command+[ and Command+].

## Layout

- `src/main` — the engine (Electron main process), the agent, the MCP server and the `aer` command.
- `src/shell` — the window's interface (Preact).
- `src/chromium`, `src/host` — the same shell hosted inside a Chromium fork, in progress. The fork itself is not in this repository.
- `test/chromium` — tests for the Chromium build.
