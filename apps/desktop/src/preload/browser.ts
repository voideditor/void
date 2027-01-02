import { webFrame } from "electron";

/*
 * A browser tab's page never moves the app's window. A header of its own with `app-region: drag` (a desktop app's page has one)
 * would: Electron takes such regions from every page in the window. Set here, before the page has anything in it, as CSS added
 * once Electron has a region doesn't take it back. `initial`, not `none`: Chromium reads that as `no-drag`, a region for every
 * element.
 */
webFrame.insertCSS("*, ::before, ::after { app-region: initial !important }", { cssOrigin: "user" });
