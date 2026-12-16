# ADR-003 — The desktop app keeps its folders and identity

Status: Accepted 2026-12-16 (plan approved by the project owner).

## Context

The desktop app shows "FUXA" in its windows and product name. Its own configuration lives in
`<appData>/fuxa-app` (a fixed path in `app/electron/main.js`), and projects live in folders the user
chose. But Electron's profile folder (`app.getPath('userData')`: the renderer's local storage with the
session and editor preferences, cache) is derived from the app name, which electron-builder sets from
`productName` (`FUXA` packaged, the package `name` `fuxa` when started with `electron .`). The installer
identifies the app by `appId` (`com.frangoteam.fuxa`).

## Decision

- `productName` becomes `bSCADA`; window titles, dialogs and the Help menu say bSCADA.
- Before the app is ready, `main.js` pins `userData` to the folder the app used so far
  (`<appData>/FUXA` packaged, `<appData>/fuxa` unpackaged), so nothing is moved or lost.
- `appId` stays, so the new installer replaces the old installation; `fuxa-app` and the project
  folders stay.

## Consequences

An updated desktop app starts signed in, with its preferences and its project list. The Windows install
folder takes the new product name on a fresh install. The profile folder keeps its old name; a later
spec may move it once if wanted.
