const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("fx", { state: (s) => ipcRenderer.send("state", s) });
