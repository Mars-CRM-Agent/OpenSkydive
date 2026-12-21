// Fixture: an invented chat app (search box, chat list, open chat's header, message box) whose page
// reports the search text and each chat's draft to a state file. Used by test/e2e-chat-target.js.
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const out = process.env.FIXTURE_STATE || path.join(__dirname, "state.json");
app.whenReady().then(() => {
  app.setAccessibilitySupportEnabled(true); // expose the page to AX, as QQ does
  const win = new BrowserWindow({ width: 720, height: 480, x: 80, y: 140, show: false, title: "OSD Chat Fixture",
    webPreferences: { preload: path.join(__dirname, "preload.js") } });
  win.loadFile("index.html");
  win.once("ready-to-show", () => win.showInactive());
  ipcMain.on("state", (_e, s) => fs.writeFileSync(out, JSON.stringify(s)));
});
