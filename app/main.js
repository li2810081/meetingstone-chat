"use strict";

const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, session, Tray } = require("electron");
const { randomInt, randomUUID } = require("node:crypto");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { RoomClient } = require("./room-stack.cjs");
const { LootEngine, PREFIX, itemInfo } = require("./loot.js");
const { makeWheel, KEYS } = require("./wheel-controller.js");
const collection = require("./renderer/collection.js");

const arg = key => process.argv.find(x => x.startsWith("--" + key + "="))?.split("=").slice(1).join("=");
const loopback = process.argv.includes("--loopback-only");
const hideOnBlur = !loopback || process.argv.includes("--office-blur");
const multi = process.argv.includes("--multi");
const renderer = path.join(__dirname, "renderer");
const iconPath = path.join(renderer, "assets", "nf-portrait-badge.png");
const profile = arg("user-data-dir") || path.join(app.getPath("appData"), "MeetingStone-Private");
mkdirSync(path.resolve(profile), { recursive: true });
app.setPath("userData", path.resolve(profile));
app.setPath("sessionData", path.resolve(profile));
const markerFile = path.join(app.getPath("userData"), "marker-position.json");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-http-cache");
app.commandLine.appendSwitch("disable-sync");

const MAX_MESSAGES = 200;
const MAX_BYTES = 36 * 1024;
const LOOT_CONTROL = "\u001eMS-LOOT/";
const GIFT_PREFIX = "[MS-GIFT/1]";
const GIFTS = new Set(["watch", "cup", "boots", "scroll", "ring", "gem", "order"]);
const CUSTOM_PREFIX="[MS-GIFT/2]";
const SLOTS=["order","watch","cup"];
const forgeFile=path.join(app.getPath("userData"),"wheel-items.json");
let custom={};
try{
  const saved=JSON.parse(readFileSync(forgeFile,"utf8"));
  for(const slot of SLOTS){
    const item=itemInfo(saved?.[slot]);
    if(item)custom[slot]=item;
  }
}catch{ /* First use, or an invalid local file. */ }
function saveItem(payload){
  if(!state.room||!SLOTS.includes(payload?.slot))return failed("请选择要替换的轮盘位置。");
  const next={...custom};
  if(payload.item===null)delete next[payload.slot];
  else{
    const item=itemInfo(payload.item);
    if(!item)return failed("请核对装备名、效果和图标。");
    next[payload.slot]=item;
  }
  try{writeFileSync(forgeFile,JSON.stringify(next))}catch{return failed("未能保存至本机，请检查写入权限。")}
  wheel?.close();
  state.custom=custom=next;publish();return {ok:true};
}
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CLASSES = new Set([
  "warrior", "paladin", "hunter", "rogue", "priest", "deathknight", "shaman",
  "mage", "warlock", "monk", "druid", "demonhunter", "evoker",
]);
const characterClass = cls => CLASSES.has(cls) ? cls : "mage";
const failed = error => ({ ok: false, error });
const changed = () => failed("房间已切换，请重新操作。");
const emptyState = () => ({
  room: null, lan: "off", internet: "off", peers: [], messages: [], loot: [],
  custom, target: "", hotkey: false, quiet: quietEnabled, session: randomUUID(),
});

let main, overlay, mark, surprise, dice, tray, privateSession;
let wheel, wheelWindow, echo;
let wheelKey="F8", wheelRegistered="", echoEnabled=true;
const FADE_MS=loopback && Number(arg("test-fade-ms"))>=2500 ? Math.min(120000,Number(arg("test-fade-ms"))) : 120000;
let echoTimer, echoUntil=0;
let recentMessages=[], recentLoot=[];
let quitting = false;
let f10 = false;
let f10Enabled = true;
let mainKey = false;
let flashEnabled = false;
let markerEnabled = true;
let surpriseEnabled = true;
let quietEnabled = false;
let surpriseTimer;
let banner = null;
let diceTimer;
let diceExpanded = false;
let diceFrame = { session: "", items: [] };
let lastSurprise = -Infinity;
// Persist only presentation choices and the marker position. No room data.
const prefsFile = path.join(app.getPath("userData"), "display-settings.json");
try {
  const flags = JSON.parse(readFileSync(prefsFile, "utf8"));
  if (typeof flags.marker === "boolean") markerEnabled = flags.marker;
  if (typeof flags.shortcut === "boolean") f10Enabled = flags.shortcut;
  if (typeof flags.flash === "boolean") flashEnabled = flags.flash;
  if (typeof flags.surprise === "boolean") surpriseEnabled = flags.surprise;
  if (typeof flags.quiet === "boolean") quietEnabled = flags.quiet;
  if (typeof flags.echo === "boolean") echoEnabled = flags.echo;
  if (KEYS.includes(flags.wheelKey) || flags.wheelKey==="") wheelKey=flags.wheelKey;
} catch { /* use the quiet defaults */ }
function saveDisplay() {
  try {
    writeFileSync(prefsFile, JSON.stringify({
      marker: markerEnabled, shortcut: f10Enabled, flash: flashEnabled,
      surprise: surpriseEnabled, quiet: quietEnabled, echo: echoEnabled, wheelKey,
    }));
  } catch { /* keep the selection in memory for this session */ }
}
let pickingFile = false;
let blurTimer;
const unread = new Set();
const unreadLoot = new Set();
let state = emptyState();
let active = null;
let closing = Promise.resolve();

function flashTaskbar(on) {
  if (!main || main.isDestroyed()) return;
  if (on && !allowNotices()) return;
  main.flashFrame(on);
  tray?.setToolTip(on ? "集合石 · 有新消息" : "集合石");
}

function publish() {
  syncDice();
  for (const win of [main, overlay]) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send("stone:state", state);
    }
  }
}

function disconnect() {
  wheel?.reset();
  forgetEcho();
  const previous = active;
  const wasJoined = !!state.room;
  active = null;  // Drop callbacks before stop(), including synchronous status changes.
  state = emptyState();
  clearTimeout(blurTimer);
  pickingFile = false;
  unread.clear();
  unreadLoot.clear();
  hideSurprise();
  overlay?.hide();
  if (wasJoined && !quitting) fitMain(false);
  syncMarker();
  flashTaskbar(false);
  updateShortcuts();
  publish();
  if (previous) {
    // Cancel hosted rolls over the old room before closing the transport.
    previous.loot?.clear();
    previous.receipts.clear();
    previous.client.stop();
    closing = Promise.allSettled([closing, previous.client.whenClosed()]).then(() => {});
  }
}

function normalize(input) {
  const name = typeof input?.name === "string" ? input.name.trim().normalize("NFC") : "";
  if (!name || [...name].length > 16 || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name)
      || !/[^\p{Cf}\s]/u.test(name)) {
    return failed("昵称需要 1 至 16 个可见字符。");
  }
  if (input.code != null && typeof input.code !== "string") return failed("房间码格式不正确。");
  const raw = (input.code || "").trim();
  const code = raw ? raw.replace(/[-\s]/g, "").toUpperCase()
    : Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  if (/[^\sa-zA-Z2-9-]/.test(raw) || code.length !== 16 || [...code].some(c => !ALPHABET.includes(c))) {
    return failed("请填 16 位房间码，不含 0、1、I、O。");
  }
  return { name, code, cls: characterClass(input.cls), internet: !loopback && input.internet === true };
}

function networkOptions(internet) {
  if (!loopback) return internet ? { internet: true } : { internet: false, relayUrls: [] };
  const port = Number(arg("test-port"));
  const valid = n => Number.isInteger(n) && n > 0 && n < 65536;
  return {
    broadcast: false, internet: false, relayUrls: [],
    loopbackPort: valid(port) ? port : undefined,
    loopbackPeers: (arg("test-peers") || "").split(",").map(Number).filter(valid),
  };
}

function appendMessage(message) {
  state.messages.push(message);
  recordEcho(message);
  if (!message.self && (!(main.isFocused() || overlay.isFocused()) ||
      (state.target && (!message.private || message.mid !== state.target)))) unread.add(message);
  if (state.messages.length > MAX_MESSAGES) {
    const removed = state.messages.shift();
    unread.delete(removed);
    if (removed.self) active.receipts.delete(removed.id);
  }
  notifyMarker();
  publish();
}

function lootFor(current, name, cls) {
  const { client } = current;
  return new LootEngine({
    mid: client.mid, name, cls,
    peers: () => client.peerList,
    send: text => client.sendChat("room", text),
    onChange(items, addedId) {
      if (active !== current || current.clearing) return;
      const added = addedId && !state.loot.some(item => item.id === addedId) &&
        items.find(item => item.id === addedId);
      const updated = items.filter(item=>{
        const old=state.loot.find(x=>x.id===item.id);
        return !old||item.status!==old.status||item.members.some((m,i)=>m.choice!==old.members[i]?.choice);
      });
      state.loot = items;
      if(updated.length)recordEcho(null,updated);
      for (const id of unreadLoot) {
        if (!items.some(item => item.id === id)) unreadLoot.delete(id);
      }
      if (added && added.hostMid !== client.mid) {
        const away = !main.isFocused() && !overlay.isFocused();
        if (away || state.target) unreadLoot.add(added.id);
        if (away && flashEnabled) flashTaskbar(true);
      }
      notifyMarker();
      publish();
    },
  });
}

function lootAction(action, data) {
  if (!active?.loot || !state.room) return failed("请先进入房间。");
  if (state.target || data?.toMid) return failed("请先切回小队频道，密语中不能分配物品。");
  if (!data || typeof data !== "object") return failed("请检查物品或掷骰选项。");
  return action === "drop" ? active.loot.share(data) : active.loot.vote(data);
}

function receive(current, packet) {
  if (current !== active || !packet || !packet.mid || !packet.id) return false;
  const { type, id, mid, text, ts } = packet;
  if (type === "receipt") {
    const seen = current.receipts.get(id);
    if (!seen || seen.has(mid)) return;
    const item = state.messages.find(m => m.self && m.id === id);
    if (!item || (item.private && mid !== item.toMid)) return;
    seen.add(mid);
    item.recipients = seen.size;
    publish();
    return;
  }
  if ((type !== "chat" && type !== "whisper") || mid === current.client.mid ||
      typeof text !== "string" || !text.trim() || Buffer.byteLength(text) > MAX_BYTES ||
      typeof packet.from?.name !== "string" || !Number.isSafeInteger(ts) ||
      state.messages.some(m => m.mid === mid && m.id === id)) return false;
  // Keep even malformed, private and unsupported protocol frames out of chat.
  if (text.includes(LOOT_CONTROL)) {
    if (type !== "chat" || !text.startsWith(PREFIX) || !current.loot) return false;
    try { return current.loot.receive(packet) === true; } catch { return false; }
  }
  let gift="",item;
  if(text.startsWith("[MS-GIFT/")){
    if(type!=="whisper")return false;
    if(text.startsWith(CUSTOM_PREFIX)){
      try{item=itemInfo(JSON.parse(text.slice(CUSTOM_PREFIX.length)))}catch{return false}
      if(!item)return false;
      gift=item.icon;
    }else{
      gift=text.slice(GIFT_PREFIX.length);
      if(!text.startsWith(GIFT_PREFIX)||!GIFTS.has(gift))return false;
    }
  }
  appendMessage({
    id, mid, name: packet.from.name, cls: characterClass(packet.from.cls), text, ts,
    self: false, private: type === "whisper", recipients: 0,
    ...(gift && { gift, item }),
  });
  if (gift && (!current.trial || surpriseEnabled)) showSurprise(gift, !!current.trial,item);
  if (flashEnabled && !main.isFocused() && !overlay.isFocused()) flashTaskbar(true);
  return true;
}

function practice() {
  if (active || state.room) return failed("先离开当前队伍再试玩。");
  disconnect();
  const client = require("./trial.js").createTrial(p => receive(current, p), GIFT_PREFIX);
  const current = { client, receipts:new Map(), trial:true };
  active = current;
  state.room = { mid:client.mid, name:"小北", cls:"mage", trial:true, internet:false };
  state.peers = client.peerList;
  current.loot = lootFor(current,state.room.name,state.room.cls);
  fitMain(true);
  syncMarker();
  updateShortcuts();
  publish();
  client.greet();
  return { ok:true };
}

async function join(payload) {
  const input = normalize(payload);
  if (input.error) return input;
  disconnect();
  const { code, name, cls, internet } = input;
  const client = new RoomClient();
  const current = { client, receipts: new Map() };
  active = current;
  state.lan = "starting";
  state.internet = internet ? "starting" : "off";
  publish();
  client.onPacket = packet => receive(current, packet);
  client.onPeers = peers => {
    if (current !== active) return;
    state.peers = peers.map(({ mid, name, path, cls }) => ({ mid, name, path, cls: characterClass(cls) }));
    current.loot?.syncPeers();
    publish();
  };
  client.onStatus = status => {
    if (current !== active) return;
    state.lan = status.lan;
    state.internet = internet ? status.internet : "off";
    publish();
  };
  try {
    await closing;
    if (current !== active) return changed();
    await client.start(code, { name, cls, role: "dps" }, networkOptions(internet));
    if (current !== active) return changed();
    if (state.lan !== "ok" && (!internet || ["off", "unavailable"].includes(state.internet))) {
      disconnect();
      return failed("无法连接聊天网络，请检查网络或本机端口后重试。");
    }
    state.room = { code: code.match(/.{4}/g).join("-"), mid: client.mid, name, cls, internet };
    current.loot = lootFor(current, name, cls);
    fitMain(true);
    syncMarker();
    updateShortcuts();
    publish();
    return { ok: true };
  } catch {
    if (current !== active) return changed();
    disconnect();
    return failed("未能进入房间，请重试。");
  }
}

function selectTarget(mid) {
  if (!active || !state.room) return failed("请先进入房间。");
  if (typeof mid !== "string") return failed("私聊目标无效。");
  if (mid && mid !== state.target && !state.peers.some(peer => peer.mid === mid) &&
      !state.messages.some(m => m.private && (m.self ? m.toMid : m.mid) === mid)) {
    return failed("该成员已离开。");
  }
  state.target = mid;
  if(mid)wheel?.follow(mid);
  if (main.isFocused() || overlay.isFocused()) readTarget();
  publish();
  return { ok: true };
}

function sendSurprise(payload) {
  if(payload?.item!==undefined){
    const item=itemInfo(payload.item);
    if(!item||typeof payload.toMid!=="string")return failed("请核对装备信息和收件人。");
    const peers=active?.client.peerList||[];
    const intended=payload.toMid||(peers.length===1?peers[0].mid:"");
    if(!intended||intended!==payload.recipient)return failed("收件人已更改，请重新选择。");
    return send({text:CUSTOM_PREFIX+JSON.stringify(item),toMid:payload.toMid},item.icon,item);
  }
  if (!GIFTS.has(payload?.icon)) return failed("请先选择一件物品。");
  if (typeof payload.toMid !== "string") return failed("请先确认聊天对象。");
  return send({ text: GIFT_PREFIX + payload.icon, toMid: payload.toMid }, payload.icon);
}

function send(payload, gift, item) {
  if (!active || !state.room) return failed("请先进入房间。");
  const { client } = active;
  const text = typeof payload?.text === "string" ? payload.text.trim() : "";
  if (!text) return failed("请输入消息。");
  if (text.includes(LOOT_CONTROL)) return failed("请通过物品分配面板发起掷骰。");
  if (!gift && text.startsWith("[MS-GIFT/")) return failed("请通过好友掉落面板发送物品。");
  if (Buffer.byteLength(text) > MAX_BYTES) return failed("消息超过 36 KiB，请分开发送。");
  let toMid = payload.toMid ?? "";
  if (typeof toMid !== "string") return failed("私聊目标无效。");
  if (toMid !== state.target) return failed("聊天对象已切换，请核对后重新发送。");
  return deliverTo(client, text, toMid, gift,item);
}

// Only the main process chooses the target for a radial action. No window is
// allowed to supply an arbitrary action payload or change an existing draft.
function performWheel(action,mid){
  if(!active||!state.room)return changed();
  const {client}=active;
  const peers=client.peerList;
  if(action==="drop"){
    if(!peers.length)return failed("等队友加入再分配");
    const pool=[...GIFTS];
    const icon=pool[randomInt(pool.length)], [name,description]=collection[icon];
    const r=active.loot.share({icon,name,description});
    return r.ok?{ok:true,message:"小队分配 · "+name}:r;
  }
  const peer=peers.find(p=>p.mid===mid);
  if(!mid||!peer)return failed("好友已离开，未发送");
  let text, gift, message,item;
  if(action==="roll"){
    const n=randomInt(1,101);
    text="掷出了 "+n+" 点（1–100）";
    message="向 "+peer.name+" 掷出 "+n+" 点";
  }else if(action==="wave"){
    text="向大家挥了挥手。";message="向 "+peer.name+" 挥手";
  }else{
    const pool=[...GIFTS];
    gift=action==="random"?pool[randomInt(pool.length)]:action;
    if(!GIFTS.has(gift))return failed("物品已失效");
    item=custom[action];
    if(item){
      gift=item.icon;text=CUSTOM_PREFIX+JSON.stringify(item);message="已送出 · "+item.name;
    }else{
      text=GIFT_PREFIX+gift;message="已送出 · "+collection[gift][0];
    }
  }
  const r=deliverTo(client,text,mid,gift,item);
  return r.ok?{ok:true,message}:r;
}

function deliverTo(client,text,toMid,gift,item){
  const peers = client.peerList;
  if (gift && !toMid) {
    if (!peers.length) return failed("等好友进房后再发送掉落。");
    if (peers.length !== 1) return failed("有多位好友在线，请先选择一位好友。");
    toMid = peers[0].mid;
  }
  const peer = toMid ? peers.find(p => p.mid === toMid) : null;
  if (toMid && !peer) return failed("对方已离开，私聊未发送。");
  const result = client.sendChat(toMid ? "whisper" : "room", text, toMid || undefined);
  if (!result?.ok || !result.id) return failed(result?.error || "消息未发送，请重试。");
  active.receipts.set(result.id, new Set());
  appendMessage({
    id: result.id, mid: client.mid, name: state.room.name, cls: state.room.cls, text, ts: Date.now(),
    self: true, private: !!peer, recipients: 0,
    ...(gift && { gift, item }),
    ...(peer && { toMid: peer.mid, toName: peer.name }),
  });
  return { ok: true, id: result.id, ...(gift && { toMid }) };
}

function clearMessages() {
  wheel?.reset();
  forgetEcho();
  hideSurprise();
  if (active) {
    active.clearing = true;
    try { active.loot?.clear(); } finally { active.clearing = false; }
    active.receipts.clear();
    // The transport knows the peer clock offsets and discards pre-clear packets.
    active.client.clearPending();
  }
  state.messages = [];
  state.loot = [];
  unread.clear();
  unreadLoot.clear();
  notifyMarker();
  flashTaskbar(false);
  state.target = "";
  state.session = randomUUID();
  publish();
  return { ok: true };
}

function trusted(event) {
  return event.senderFrame && event.senderFrame === event.sender.mainFrame &&
    [main, overlay].some(win => win && !win.isDestroyed() && win.webContents === event.sender);
}

function installIPC() {
  const from = (e, win) => !quitting && win && !win.isDestroyed() && e.sender === win.webContents &&
    e.senderFrame && e.senderFrame === e.sender.mainFrame;
  ipcMain.handle("echo:get", e => from(e,echo) ? echoPayload() : null);
  ipcMain.on("wheel:pick", (e,x,y) => {
    if(from(e,wheelWindow)&&wheelWindow.isVisible()&&Number.isFinite(x)&&Number.isFinite(y))wheel.pick(x,y);
  });
  ipcMain.on("wheel:cancel", e => { if(from(e,wheelWindow))wheel.close() });
  ipcMain.on("surprise:hide", e => {
    if (from(e, surprise)) hideSurprise();
  });
  ipcMain.on("surprise:hover", (e, over) => {
    if (from(e, surprise)) hoverSurprise(over === true);
  });
  ipcMain.handle("dice:get", e => from(e, dice) ? diceFrame : null);
  ipcMain.on("dice:hover", (e, over) => {
    if (!from(e, dice) || !dice.isVisible() || !diceFrame.items.length) return;
    diceExpanded = over === true;
    sizePopup(dice, diceExpanded);
  });
  ipcMain.handle("dice:roll", (e, data, expected) => {
    if (!from(e, dice) || !allowNotices() || !active?.loot || !dice.isVisible() ||
        expected !== state.session || expected !== diceFrame.session) return changed();
    if (!diceFrame.items.some(item => item.id === data?.id && item.endsAt > Date.now())) {
      return failed("此项分配已结束或已选择。");
    }
    // This is an explicit party action. Do not switch the active private conversation.
    return active.loot.vote({ id: data.id, choice: data.choice });
  });
  ipcMain.handle("mark:get", e => from(e, mark) ? markerState() : null);
  ipcMain.on("mark:action", (e, action) => {
    if (!from(e, mark) || !mark.isVisible()) return;
    if (action === "open") openOverlay();
    if (action === "wheel") openWheel();
    if (action === "hide") {
      markerEnabled = false;
      syncMarker();
      updateShortcuts();
    }
  });
  ipcMain.on("stone:picker", (e, opened) => {
    if (trusted(e) && e.sender === main.webContents) pickingFile = opened === true;
  });
  ipcMain.handle("stone:get", event => trusted(event) ? state : null);
  ipcMain.handle("stone:room", async (event, action, data, expected) => {
    if (quitting || !trusted(event) || (expected && expected !== state.session)) return changed();
    try {
      switch (action) {
        case "trial": return practice();
        case "join": return await join(data);
        case "select": return selectTarget(data);
        case "send": return send(data);
        case "surprise": return sendSurprise(data);
        case "forge": return saveItem(data);
        case "demoGift": return showSurprise(data, true);
        case "quiet": return setQuiet(data);
        case "echo": return setEcho(data);
        case "drop":
        case "roll": return lootAction(action, data);
        case "leave": disconnect(); return { ok: true };
        case "clear": return clearMessages();
        default: return failed("未知操作。");
      }
    } catch {
      return failed("操作未完成，请重试。");
    }
  });
  ipcMain.on("stone:window", (event, action) => {
    if (!trusted(event) || quitting) return;
    switch (action) {
      case "openMain": openMain(); break;
      case "minimize": main.minimize(); break;
      case "hideMain": main.hide(); break;
      case "openOverlay": openOverlay(); break;
      case "openWheel": openWheel(); break;
      case "hideOverlay": overlay.hide(); break;
      case "quit": app.quit(); break;
    }
  });
}

function openMain() {
  if (!main || quitting) return;
  clearTimeout(blurTimer);
  mark?.hide();
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  overlay?.hide();
}

function toggleMain() {
  if (main?.isVisible() && !main.isMinimized()) main.hide();
  else openMain();
}

function fit(area, width, height, left, top) {
  width = Math.min(width, area.width);
  height = Math.min(height, area.height);
  const x = Math.max(area.x, Math.min(Math.round(left), area.x + area.width - width));
  const y = Math.max(area.y, Math.min(Math.round(top), area.y + area.height - height));
  return { x, y, width, height };
}

function fitMain(joined) {
  clearTimeout(blurTimer);
  if (main.isMaximized()) main.unmaximize();
  const b = main.getNormalBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const [w, h] = joined ? [800, 570] : [410, 548];
  main.setMinimumSize(Math.min(joined ? 720 : 410, area.width), Math.min(520, area.height));
  main.setBounds(fit(area, w, h, b.x + (b.width - w) / 2, b.y + (b.height - h) / 2));
}

const markerState = () => ({ unread: unread.size + unreadLoot.size, hotkey: f10 });
function notifyMarker() {
  if (mark && !mark.isDestroyed()) mark.webContents.send("mark:state", markerState());
}

function readTarget() {
  if (!state.target) {
    unread.clear();
    unreadLoot.clear();
  } else {
    for (const msg of unread) if (msg.private && msg.mid === state.target) unread.delete(msg);
  }
  notifyMarker();
}

function markerBounds(saved) {
  const area = (saved ? screen.getDisplayMatching(saved) : screen.getPrimaryDisplay()).workArea;
  return fit(area, 102, 32, saved?.x ?? area.x + 18, saved?.y ?? area.y + area.height - 56);
}

function loadPosition() {
  try {
    const { x, y } = JSON.parse(readFileSync(markerFile, "utf8"));
    if (Number.isInteger(x) && Number.isInteger(y) && Math.abs(x) < 1e6 && Math.abs(y) < 1e6) {
      return markerBounds({ x, y, width: 102, height: 32 });
    }
  } catch { /* first launch or invalid position */ }
  return markerBounds();
}

function savePosition() {
  const { x, y } = mark.getBounds();
  try { writeFileSync(markerFile, JSON.stringify({ x, y })); } catch { /* read-only profile */ }
}

// Text only, on a separate non-focusable window. Never forward a room code,
// image data, long chat history or messages written while quiet mode is on.
function echoPayload(){
  if(!state.room || !echoEnabled || !allowNotices() || !markerEnabled || echoUntil<=Date.now())return null;
  const {mid,name,cls}=state.room;
  return {room:{mid,name,cls},session:state.session,peers:state.peers.map(({mid,name,cls})=>({mid,name,cls})),
    messages:recentMessages,loot:recentLoot,until:echoUntil,fadeMs:FADE_MS};
}
function forgetEcho(){
  clearTimeout(echoTimer);
  echoUntil=0;recentMessages=[];recentLoot=[];
  if(echo&&!echo.isDestroyed()){
    echo.hide();
    echo.webContents.send("echo:state",null);
  }
}
function recordEcho(message,items=[]){
  if(!echoEnabled||!markerEnabled||!allowNotices()||!state.room)return;
  if(message){
    const {mid,name,id,text,private:dm,self,toName,toMid,gift,ts,cls}=message;
    recentMessages.push({mid,name,id,giftName:message.item?.name,text:gift?"":/^data:image\//i.test(text)?"[图片]":text.slice(0,1024),private:dm,self,toName,toMid,gift,ts,cls});
    recentMessages=recentMessages.slice(-12);
  }
  for(const d of items){
    recentLoot=recentLoot.filter(old=>old.id!==d.id);
    const {description,art,...display}=d;
    recentLoot.push(display);recentLoot=recentLoot.slice(-12);
  }
  echoUntil=Date.now()+FADE_MS;
  clearTimeout(echoTimer);
  echoTimer=setTimeout(forgetEcho,FADE_MS);
  syncEcho(true);
}
function syncEcho(changed=false){
  if(!echo||echo.isDestroyed()||!mark)return;
  const data=echoPayload();
  const show=data && (!main.isVisible() || main.isMinimized()) && !overlay.isVisible();
  if(!show){
    if(echo.isVisible())echo.hide();
    return;
  }
  const b=mark.getBounds(),area=screen.getDisplayMatching(b).workArea;
  const top=b.y-area.y>=270?b.y-270:b.y+b.height;
  echo.setBounds(fit(area,586,270,b.x,top));
  if(changed||!echo.isVisible())echo.webContents.send("echo:state",data);
  if(!echo.isVisible())echo.showInactive();
}
function setEcho(value){
  if(typeof value!=="boolean")return failed("请确认桌面文字设置");
  echoEnabled=value;
  if(!value)forgetEcho();
  saveDisplay();updateShortcuts();syncMarker();publish();
  return {ok:true};
}
function syncMarker() {
  if (!mark || mark.isDestroyed()) return;
  if(!markerEnabled||!allowNotices())forgetEcho();
  syncEcho();
  if (!allowNotices()) {
    hideSurprise();
    flashTaskbar(false);
  }
  syncDice();
  const needed = !quitting && markerEnabled && state.room &&
    (!main.isVisible() || main.isMinimized()) && !overlay.isVisible();
  if (needed && !mark.isVisible()) {
    mark.setBounds(markerBounds(mark.getBounds()));
    mark.showInactive();
  } else if (!needed && mark.isVisible()) mark.hide();
  notifyMarker();
}

function overlayBounds() {
  const b = mark ? mark.getBounds() : markerBounds();
  return fit(screen.getDisplayMatching(b).workArea, 586, 315, b.x, b.y + b.height - 315);
}

function openOverlay() {
  if (!state.room || quitting || !overlay) return;
  clearTimeout(blurTimer);
  mark.hide();
  if (!overlay.isVisible()) overlay.setBounds(overlayBounds());
  overlay.show();
  main.hide();
  overlay.focus();
  overlay.webContents.focus();
  overlay.webContents.send("stone:focus");
}

function register(key, handler) {
  if (loopback && !(process.argv.includes("--test-wheel-key") && KEYS.includes(key))) return false;
  try { return globalShortcut.register(key, handler); } catch { return false; }
}

function openWheel(){
  if(state.room&&!quitting)wheel?.open(wheelRegistered,false);
}
function registerWheel(){
  const enabled=state.room&&!quitting?wheelKey:"";
  if(wheelRegistered&&wheelRegistered!==enabled){
    wheel?.close();globalShortcut.unregister(wheelRegistered);wheelRegistered="";
  }
  if(enabled&&!wheelRegistered&&register(enabled,()=>wheel?.open(enabled,true)))wheelRegistered=enabled;
  state.wheelKey=wheelRegistered;
  state.wheelRequested=wheelKey;
  state.echo=echoEnabled;
}

function updateShortcuts() {
  if (!tray) return;
  registerWheel();
  if (f10Enabled && state.room && !f10) f10 = register("F10", openOverlay);
  if ((!state.room || !f10Enabled) && f10) {
    globalShortcut.unregister("F10");
    f10 = false;
  }
  state.hotkey = f10;
  notifyMarker();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: mainKey ? "打开集合石   Ctrl+Alt+M" : "打开集合石", click: openMain },
    { label: f10 ? "显示浮窗   F10" : "显示浮窗", enabled: !!state.room, click: openOverlay },
    { label: "互动轮盘"+(wheelRegistered?"   "+wheelRegistered:""),enabled:!!state.room,click:openWheel },
    { label:"轮盘快捷键"+(state.room&&wheelKey&&!wheelRegistered?"（被占用）":""),submenu:
      [...KEYS,""].map(key=>({label:key||"停用按键",type:"radio",checked:wheelKey===key,
        click(){wheelKey=key;saveDisplay();updateShortcuts();publish()}})) },
    { label:"桌面聊天文字（两分钟后淡出）",type:"checkbox",checked:echoEnabled,
      click(item){setEcho(item.checked)} },
    { label: "显示桌面标记", type: "checkbox", checked: markerEnabled,
      click(item) { markerEnabled = item.checked; saveDisplay(); syncMarker(); } },
    { label: "免打扰", type: "checkbox", checked: quietEnabled,
      click(item) { setQuiet(item.checked); } },
    { label: "允许好友掉落提示", type: "checkbox", checked: surpriseEnabled,
      click(item) {
        surpriseEnabled = item.checked;
        if (!surpriseEnabled) hideSurprise();
        saveDisplay();
      } },
    { label: "使用 F10 快捷键", type: "checkbox", checked: f10Enabled,
      click(item) { f10Enabled = item.checked; saveDisplay(); updateShortcuts(); publish(); } },
    {
      label: "收到消息时闪烁任务栏", type: "checkbox", checked: flashEnabled,
      click(item) {
        flashEnabled = item.checked; saveDisplay();
        if (!flashEnabled) flashTaskbar(false);
      },
    },
    { type: "separator" },
    { label: "退出集合石", click: () => app.quit() },
  ]));
}

// A non-persistent Chromium partition, no external resources or navigation.
// Network traffic belongs exclusively to the room transports in the main process.
function createSession(kind = "private") {
  const store = session.fromPartition("stone-" + kind, { cache: false });
  const allow = permission => kind === "private" && permission === "clipboard-sanitized-write";
  store.setPermissionRequestHandler((_wc, permission, reply) => reply(allow(permission)));
  store.setPermissionCheckHandler((_wc, permission) => allow(permission));
  store.webRequest.onBeforeRequest(({ url }, done) => {
    let allowed = url.startsWith("data:image/") || url.startsWith("blob:file:");
    if (url.startsWith("file:")) {
      try {
        const rel = path.relative(renderer, fileURLToPath(url));
        allowed = !rel.startsWith("..") && !path.isAbsolute(rel);
      } catch { /* reject malformed URLs */ }
    }
    done({ cancel: !allowed });
  });
  return store;
}

function lockPage(wc) {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const event of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) {
    wc.on(event, e => e.preventDefault());
  }
}

function createMarker() {
  const win = new BrowserWindow({
    ...loadPosition(), title: "集合石", show: false, frame: false, transparent: true,
    backgroundColor: "#00000000", resizable: false, movable: true, focusable: false,
    maximizable: false, minimizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    webPreferences: {
      session: createSession("mark"), preload: path.join(__dirname, "preload.js"),
      additionalArguments: ["--stone-mark"], sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, devTools: loopback,
    },
  });
  lockPage(win.webContents);
  win.on("moved", () => {savePosition();syncEcho()});
  win.on("close", e => {
    if (quitting) return;
    e.preventDefault();
    markerEnabled = false;
    win.hide();
    updateShortcuts();
  });
  win.loadFile(path.join(renderer, "mark.html"));
  return win;
}

function allowNotices() {
  return !quitting && !quietEnabled && (markerEnabled ||
    (main?.isVisible() && !main.isMinimized()) || overlay?.isVisible());
}

function setQuiet(value) {
  if (typeof value !== "boolean") return failed("请确认免打扰设置。");
  state.quiet = quietEnabled = value;
  if(value){wheel?.close();forgetEcho()}
  saveDisplay();
  syncMarker();
  updateShortcuts();
  publish();
  return { ok: true };
}

// Reserve two non-overlapping bands even while both detail panels are expanded.
// Only the current compact width is clickable until the user asks for details.
function sizePopup(win, expanded) {
  const gift = win === surprise;
  const area = screen.getDisplayMatching(mark.getBounds()).workArea;
  const zoom = Math.min(1, (area.width - 16) / 680, (area.height - 24) / (340 + 352));
  const px = n => Math.ceil(n * zoom);
  const width = px(gift ? 390 : 340);
  const height = px(gift ? 160 : diceFrame.items.length * 88);
  const maxW = px(gift ? 680 : 640);
  const maxH = gift ? px(340) : Math.max(height, px(320));
  const giftY = Math.min(area.y + area.height - px(340) - 8, area.y + 0.74 * area.height - px(80));
  const top = gift ? giftY : Math.min(area.y + 0.25 * area.height, giftY - maxH - 8);
  const areaBox = fit(area, maxW, maxH, area.x + (area.width - width) / 2, top);
  const bounds = expanded ? areaBox : { ...areaBox, width, height };
  if (win.webContents.getZoomFactor() !== zoom) win.webContents.setZoomFactor(zoom);
  win.setBounds(bounds);
  if (process.platform === "win32" || process.platform === "linux") {
    win.setShape(expanded ? [
      { x: 0, y: 0, width, height },
      { x: width - 1, y: 0, width: maxW - width + 1, height: maxH },
    ] : []);
  }
}

function hideSurprise() {
  clearTimeout(surpriseTimer);
  banner = null;
  if (surprise && !surprise.isDestroyed()) surprise.hide();
}

function scheduleFade() {
  clearTimeout(surpriseTimer);
  banner.deadline = Date.now() + banner.remaining;
  surpriseTimer = setTimeout(() => {
    surprise.webContents.send("surprise:fade");
    surpriseTimer = setTimeout(hideSurprise, 1500);
  }, banner.remaining);
}

function hoverSurprise(over) {
  if (!banner || banner.over === over) return;
  banner.over = over;
  if (over) {
    clearTimeout(surpriseTimer);
    banner.remaining = Math.max(0, banner.deadline - Date.now());
  } else scheduleFade();
  sizePopup(surprise, over);
}

function showSurprise(icon, demo = false,item) {
  if (!(item ? Object.hasOwn(collection,icon) : GIFTS.has(icon))) return failed("请选择内置物品。");
  if (!allowNotices()) return failed("免打扰或完全隐藏时暂停掉落提示。");
  if (!demo && (!surpriseEnabled || !state.room || Date.now() - lastSurprise < 15_000)) return;
  // Preview never sends a packet, writes a message or consumes the incoming cooldown.
  banner = { over: false, remaining: 4050 };
  sizePopup(surprise, false);
  surprise.webContents.send("surprise:show", { icon,item });
  surprise.showInactive();
  if (!demo) lastSurprise = Date.now();
  scheduleFade();
  return { ok: true };
}

function syncDice() {
  if (!dice || dice.isDestroyed()) return;
  const now = Date.now();
  const items = !state.room || !allowNotices() ? [] : state.loot
    .filter(item => item.status === "open" && item.endsAt > now &&
      item.members.some(m => m.mid === state.room.mid && !m.choice))
    .slice(0, 4)
    .map(({ id, icon, art, name, description, endsAt }) => ({ id, icon, art, name, description, endsAt }));
  if (diceFrame.session === state.session && items.length === diceFrame.items.length &&
      items.every((item, index) => item.id === diceFrame.items[index].id)) return;
  clearTimeout(diceTimer);
  diceFrame = { session: state.session, items };
  diceExpanded = false;
  dice.webContents.send("dice:state", diceFrame);
  if (!items.length) {
    dice.hide();
    return;
  }
  sizePopup(dice, false);
  if (!dice.isVisible()) dice.showInactive();
  const expires = Math.min(...items.map(item => item.endsAt));
  diceTimer = setTimeout(syncDice, Math.max(1, expires - now));
}

function createPopup(kind, title, width, height) {
  const win = new BrowserWindow({
    width, height, title, show: false, frame: false, transparent: true,
    backgroundColor: "#00000000", resizable: false, movable: false, focusable: false,
    maximizable: false, minimizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    webPreferences: {
      session: createSession(kind), preload: path.join(__dirname, "preload.js"),
      additionalArguments: ["--stone-" + kind], sandbox: true, contextIsolation: true,
      backgroundThrottling: kind!=="echo",
      nodeIntegration: false, spellcheck: false, devTools: loopback,
    },
  });
  lockPage(win.webContents);
  win.on("close", e => {
    if (!quitting) {
      e.preventDefault();
      if (kind === "surprise") hideSurprise();
      else if (kind === "wheel") wheel?.close();
      else win.hide();
    }
  });
  win.loadFile(path.join(renderer, kind + ".html"));
  return win;
}

function createWindow(floating) {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    title: "集合石",
    frame: false,
    show: false,
    autoHideMenuBar: true,
    fullscreenable: false,
    icon: iconPath,
    backgroundColor: floating ? "#00000000" : "#11171c",
    transparent: floating,
    ...(floating ? {
      ...overlayBounds(),
      resizable: false, movable: true, maximizable: false, minimizable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    } : { width: Math.min(410, area.width), height: Math.min(548, area.height),
          minWidth: Math.min(410, area.width), minHeight: Math.min(520, area.height) }),
    webPreferences: {
      session: privateSession, preload: path.join(__dirname, "preload.js"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
      devTools: loopback, backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  lockPage(wc);
  wc.on("before-input-event", (e, key) => {
    if (key.type !== "keyDown" || key.isComposing) return;
    // The renderer handles Esc after closing its own dialogs and menus.
    if (key.key === "F10" && f10Enabled && !f10 && state.room) {
      e.preventDefault();
      openOverlay();
    } else if (key.control && key.alt && key.code === "KeyM" && !mainKey && !key.isAutoRepeat) {
      e.preventDefault();
      toggleMain();
    }
  });
  for (const event of ["show", "hide", "minimize", "restore"]) win.on(event, syncMarker);
  win.on("focus", () => {
    clearTimeout(blurTimer);
    flashTaskbar(false);
    readTarget();
    syncMarker();
  });
  win.on("close", event => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  if (floating) {
    win.setAlwaysOnTop(true, "screen-saver");
    win.on("blur", () => win.hide());
    win.on("moved", () => {
      if (!mark || !win.isVisible()) return;
      const b = win.getBounds();
      mark.setBounds(markerBounds({ x: b.x, y: b.y + b.height - 32, width: 102, height: 32 }));
    });
  } else {
    win.once("ready-to-show", openMain);
    if (hideOnBlur) win.on("blur", () => {
      if (!state.room || quitting) return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (state.room && !quitting && !pickingFile && win.isEnabled() &&
            win.isVisible() && !win.isFocused() && !win.isMinimized()) win.hide();
      }, 180);
    });
  }
  win.loadFile(path.join(renderer, "index.html"), { query: { mode: floating ? "overlay" : "main" } });
  return win;
}

if (!multi && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", openMain);
  app.on("activate", openMain);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    privateSession = createSession();
    installIPC();
    main = createWindow(false);
    overlay = createWindow(true);
    mark = createMarker();
    surprise = createPopup("surprise", "传说掉落", 390, 160);
    dice = createPopup("dice", "小队分配", 340, 88);
    echo=createPopup("echo","桌面聊天文字",586,270);
    echo.setIgnoreMouseEvents(true);
    echo.webContents.setBackgroundThrottling(false);
    wheelWindow=createPopup("wheel","集合石轮盘",508,508);
    wheelWindow.setAlwaysOnTop(true,"screen-saver");
    const helper=app.isPackaged?path.join(process.resourcesPath,"WheelRelease.exe"):path.join(__dirname,"build","WheelRelease.exe");
    wheel=makeWheel({win:wheelWindow,screen,shortcuts:loopback?{register:()=>false}:globalShortcut,get:()=>state,perform:performWheel,helper});
    const relocate = () => {
      wheel.close();
      syncEcho();
      mark.setBounds(markerBounds(mark.getBounds()));
      if (banner) sizePopup(surprise, banner.over);
      if (dice.isVisible()) sizePopup(dice, diceExpanded);
    };
    screen.on("display-removed", relocate);
    screen.on("display-metrics-changed", relocate);
    const img = nativeImage.createFromPath(iconPath);
    tray = new Tray(img.resize({ width: 16, height: 16 }));
    tray.setToolTip("集合石");
    tray.on("double-click", openMain);
    mainKey = register("Control+Alt+M", toggleMain);
    updateShortcuts();
  });

  app.on("before-quit", event => {
    if (quitting) return;
    quitting = true;
    wheel?.close();
    forgetEcho();
    main?.hide();
    if (active) {
      event.preventDefault();
      disconnect();
      closing.finally(() => app.quit());
    }
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    tray?.destroy();
  });
}
