"use strict";

// This window only accepts state. It never opens attachments or links.
const feed = document.getElementById("messages");
const classes = new Set([
  "warrior", "paladin", "hunter", "rogue", "priest", "deathknight", "shaman",
  "mage", "warlock", "monk", "druid", "demonhunter", "evoker",
]);
const emotes = new Set([
  "向大家挥了挥手。", "发出一阵欢呼！", "跳起了舞。", "深深地鞠了一躬。",
  "送出一个拥抱。", "忍不住大笑起来。", "向队友敬了个礼。", "咯咯地学起了小鸡叫。",
]);
const choices = { need: "需求", greed: "贪婪", pass: "放弃" };
let session, animation;
let timeline = new Map();
let sequence = 0;
let revision = 0;
let deadline = 0;

function span(cls, text) {
  const node = document.createElement("span");
  node.className = cls;
  node.textContent = text;
  return node;
}

function makeRoster(state) {
  const people = new Map();
  function add(mid, name, cls) {
    if (mid && name) people.set(mid, { name, cls: cls || people.get(mid)?.cls });
  }
  for (const m of state.messages) {
    add(m.mid, m.name, m.cls);
    if (m.self && m.private) add(m.toMid, m.toName);
  }
  for (const drop of state.loot) for (const p of drop.members) add(p.mid, p.name, p.cls);
  for (const p of state.peers) add(p.mid, p.name, p.cls);
  add(state.room.mid, state.room.name, state.room.cls);
  const counts = new Map();
  for (const { name } of people.values()) counts.set(name, (counts.get(name) || 0) + 1);
  return (mid, name, cls) => {
    const person = people.get(mid);
    const display = name || person?.name || "队友";
    const suffix = mid && counts.get(display) > 1 ? " · " + mid.slice(-4) : "";
    const color = cls || person?.cls;
    return span("speaker " + (classes.has(color) ? color : "none"), "[" + display + suffix + "]");
  };
}

function chatText(input, itemNames) {
  if (/data:image\//i.test(input)) return span("attachment", "[图片]");
  const text = input.slice(0, 1024).replace(/\r\n?/g, "\n");
  const bubble = span("bubble", "");
  let last = 0;
  for (const hit of text.matchAll(/\[([^\[\]\r\n]{1,24})\]/gu)) {
    if (itemNames.has(hit[1])) {
      bubble.append(text.slice(last, hit.index), span("loot-link", hit[0]));
      last = hit.index + hit[0].length;
    }
  }
  bubble.append(text.slice(last));
  return bubble;
}

function messageNode(m, speaker, itemNames) {
  const row = document.createElement("div");
  row.className = "message";
  if (m.private) row.classList.add("is-whisper");
  const actor = speaker(m.mid, m.name, m.cls);
  const target = () => speaker(m.toMid, m.toName);
  const text = m.text || "";
  if (m.gift && Object.hasOwn(collection, m.gift)) {
    row.classList.add("received");
    if (m.self) row.append("你送给 ", target(), " ");
    else row.append(actor, " 的掉落　你获得了物品：");
    row.append(span("loot-link", "[" + (m.giftName||collection[m.gift][0]) + "]"), "。");
    return row;
  }
  const rolled = /^掷出了 (?:[1-9][0-9]?|100) 点（1–100）$/.test(text);
  if (rolled || emotes.has(text)) {
    row.classList.add(rolled ? "rolled" : "emote");
    if (m.private) {
      const tag = span("whisper-tag", "");
      if (m.self) tag.append("对 ", target(), " ");
      else tag.append("[密语] ");
      row.append(tag);
    }
    row.append(actor, " ");
  } else if (m.private && m.self) row.append("你悄悄地对 ", target(), " 说：");
  else if (m.private) row.append(actor, " 悄悄地说：");
  else row.append("[小队] ", actor, "：");
  row.append(chatText(m.private&&text==="向大家挥了挥手。"?(m.self?"挥了挥手。":"向你挥了挥手。"):text,itemNames));
  return row;
}

function lootNode(d, speaker, self) {
  const row = document.createElement("div");
  row.className = "loot-entry";
  const link = span("loot-link", "[" + d.name + "]");
  if (d.status === "cancelled") row.append(link, " 分配已取消。");
  else if (d.status === "done") {
    const winner = d.members.find(m => m.mid === d.winnerMid);
    if (!winner) row.append(link, " 所有人都放弃了。");
    else {
      const points = [winner.roll, ...(winner.bonus || [])].join(" → ");
      row.append(speaker(winner.mid, winner.name, winner.cls), " 获得了 ", link, "！",
        span("loot-inspect", choices[winner.choice] + " " + points + " 点"));
    }
  } else {
    const own = d.members.find(m => m.mid === self);
    const selected = d.members.filter(m => m.choice).length;
    const mine = own?.choice ? "你选择了" + choices[own.choice] + "。" : "等待掷骰。";
    row.append(speaker(d.hostMid, d.hostName), " 开出了 ", link, "。",
      span("loot-inspect", mine + " " + selected + "/" + d.members.length + " 已选择"));
  }
  return row;
}

function recent(state) {
  // Preserve local arrival order across machines. A roll result moves to the end once.
  const events = state.messages.map(m => ({ key: "m:" + m.mid + ":" + m.id, m, ts: m.ts }));
  for (const drop of state.loot) {
    const count = drop.members.filter(m => m.choice).length;
    events.push({ key: "d:" + drop.id, drop, ts: drop.ts, version: drop.status + count });
  }
  const next = new Map();
  const pending = [];
  for (const event of events) {
    const prior = timeline.get(event.key);
    if (prior && prior.version === event.version) {
      next.set(event.key, prior);
      continue;
    }
    const pos = event.drop && !prior ? pending.findIndex(other => other.m && other.ts > event.ts) : -1;
    if (pos >= 0) pending.splice(pos, 0, event);
    else pending.push(event);
  }
  for (const event of pending) {
    next.set(event.key, { seq: ++sequence, version: event.version });
  }
  timeline = next;
  return events.sort((a, b) => next.get(a.key).seq - next.get(b.key).seq).slice(-12);
}

function fit() {
  while (feed.firstChild && feed.offsetHeight > innerHeight - 10) feed.firstChild.remove();
}

function fade(until) {
  if (until === deadline) return;
  clearTimeout(animation);
  deadline = until;
  // The Chromium animation timeline can pause while a transparent window is occluded.
  // Sleep until the last two seconds, then follow the same wall clock as the main process.
  function step(){
    if(deadline!==until)return;
    const remaining = until - Date.now();
    const ratio = Math.max(0, Math.min(1,remaining/2000));
    feed.style.opacity = String(ratio*ratio);
    if(remaining<=0){feed.replaceChildren();return}
    animation = setTimeout(step, remaining>2000 ? remaining-2000 : 33);
  }
  step();
}

function receive(state) {
  ++revision;
  if (!state?.room || state.session !== session || !(state.until > Date.now())) {
    clearTimeout(animation);
    timeline.clear();
    sequence = deadline = 0;
    feed.replaceChildren();
    session = state?.session;
    if (!state?.room || !(state.until > Date.now())) return;
  }
  const speaker = makeRoster(state);
  const itemNames = new Set([...Object.values(collection).map(v => v[0]), ...state.loot.map(d => d.name)]);
  const rows = recent(state).map(e => e.m
    ? messageNode(e.m, speaker, itemNames)
    : lootNode(e.drop, speaker, state.room.mid));
  feed.replaceChildren(...rows);
  fit();
  fade(state.until);
}

window.addEventListener("resize", fit);
window.echo.onState(receive);
window.echo.getState().then(state => {
  if (!revision) receive(state);
});
