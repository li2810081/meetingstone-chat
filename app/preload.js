"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

if (process.argv.includes("--stone-wheel")) {
  let latest;
  ipcRenderer.on("wheel:state", (_e, frame) => { latest = frame; });
  contextBridge.exposeInMainWorld("wheel", {
    onState(callback) {
      const remove = subscribe("wheel:state",callback);
      if(latest)callback(latest);
      return remove;
    },
    pick: (x,y) => ipcRenderer.send("wheel:pick", x, y),
    cancel: () => ipcRenderer.send("wheel:cancel"),
  });
} else if (process.argv.includes("--stone-echo")) {
  contextBridge.exposeInMainWorld("echo",{
    onState: callback => subscribe("echo:state",callback),
    getState: () => ipcRenderer.invoke("echo:get"),
  });
} else if (process.argv.includes("--stone-surprise")) {
  contextBridge.exposeInMainWorld("surprise", {
    onShow: callback => subscribe("surprise:show", callback),
    onFade: callback => subscribe("surprise:fade", callback),
    hover: over => ipcRenderer.send("surprise:hover", over === true),
    hide: () => ipcRenderer.send("surprise:hide"),
  });
} else if (process.argv.includes("--stone-dice")) {
  let frame;
  ipcRenderer.on("dice:state", (_event, next) => { frame = next; });
  contextBridge.exposeInMainWorld("dice", {
    async getState() {
      const before = frame;
      const next = await ipcRenderer.invoke("dice:get");
      if (before === frame) frame = next;
      return frame?.items || [];
    },
    onState: callback => subscribe("dice:state", next => callback(next.items)),
    hover: over => ipcRenderer.send("dice:hover", over === true),
    roll: data => ipcRenderer.invoke("dice:roll", data, frame?.session),
  });
} else if (process.argv.includes("--stone-mark")) {
  // No chat channel subscription, session or nickname in the marker process.
  contextBridge.exposeInMainWorld("mark", {
    getState: () => ipcRenderer.invoke("mark:get"),
    onState: callback => subscribe("mark:state", callback),
    open: () => ipcRenderer.send("mark:action", "open"),
    wheel: () => ipcRenderer.send("mark:action", "wheel"),
    hide: () => ipcRenderer.send("mark:action", "hide"),
  });
} else {
  // A native file chooser temporarily takes focus from its owner window.
  const picker = open => ipcRenderer.send("stone:picker", open);
  document.addEventListener("click", event => {
    if (event.target?.matches?.('input[type="file"]')) picker(true);
  }, true);
  for (const event of ["change", "cancel"]) {
    document.addEventListener(event, e => {
      if (e.target?.matches?.('input[type="file"],select')) picker(false);
    }, true);
  }
  window.addEventListener("blur", () => {
    if (document.querySelector("select:open")) picker(true);
  });
  window.addEventListener("focus", () => picker(false));

  let latest;
  ipcRenderer.on("stone:state", (_event, state) => { latest = state; });
  const control = action => () => ipcRenderer.send("stone:window", action);
  const room = (action, data) => ipcRenderer.invoke("stone:room", action, data, latest?.session);
  contextBridge.exposeInMainWorld("desktop", {
    isElectron: true,
    async getState() {
      const before = latest;
      const state = await ipcRenderer.invoke("stone:get");
      if (before === latest) latest = state;
      return latest;
    },
    onState: callback => subscribe("stone:state", callback),
    onFocusChat: callback => subscribe("stone:focus", callback),
    trial: () => room("trial"),
    join: payload => room("join", payload),
    leave: () => room("leave"),
    select: mid => room("select", mid),
    send: payload => room("send", payload),
    surprise: payload => room("surprise", payload),
    forge: payload => room("forge",payload),
    demoGift: icon => room("demoGift", icon),
    setQuiet: enabled => room("quiet", enabled),
    drop: payload => room("drop", payload),
    roll: payload => room("roll", payload),
    clear: () => room("clear"),
    hideMain: control("hideMain"),
    minimize: control("minimize"),
    openMain: control("openMain"),
    hideOverlay: control("hideOverlay"),
    openOverlay: control("openOverlay"),
    openWheel: control("openWheel"),
    setEcho: value => room("echo",value),
    quit: control("quit"),
  });
}
