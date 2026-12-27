"use strict";
const { randomUUID, randomInt } = require("node:crypto");
const { PREFIX } = require("./loot.js");

// A local practice partner. No socket, room key, saved conversation or connection fallback.
function createTrial(deliver, giftPrefix) {
  const friend = { mid: "practice-friend", name: "秋林", cls: "paladin" };
  const timers = new Set();
  function later(ms, fn) {
    const task = setTimeout(() => { timers.delete(task); fn(); }, ms);
    timers.add(task);
  }
  function clearPending() {
    for (const t of timers) clearTimeout(t);
    timers.clear();
  }
  function reply(text, type = "chat") {
    deliver({ id: randomUUID(), mid: friend.mid, type, from: friend, text, ts: Date.now() });
  }
  function sendChat(channel, text) {
    const id = randomUUID();
    if (text.startsWith(PREFIX)) {
      const event = JSON.parse(text.slice(PREFIX.length));
      if (event.type === "state" && event.rev === 1) {
        later(850, () => reply(PREFIX + JSON.stringify({ type:"vote", id:event.id, choice:"greed" })));
      }
    } else {
      later(80, () => deliver({ id, type:"receipt", mid:friend.mid }));
      if (text.startsWith(giftPrefix)||text.startsWith("[MS-GIFT/2]")) {
        later(750, () => reply(giftPrefix + (text.endsWith("cup") ? "boots" : "cup"), "whisper"));
      } else if (/^掷出了 [0-9]+ 点（1–100）$/.test(text)) {
        later(640, () => reply("掷出了 " + randomInt(1,101) + " 点（1–100）", channel === "room" ? "chat" : "whisper"));
      } else if (text === "向大家挥了挥手。") {
        later(500, () => reply("向大家挥了挥手。", channel === "room" ? "chat" : "whisper"));
      }
    }
    return { ok:true, id };
  }
  return {
    mid: "practice-self", peerList: [friend], sendChat, clearPending,
    stop: clearPending, whenClosed: async () => {},
    greet() {
      reply("下班前最后一个 BOSS，出橙了！");
      later(500, () => reply(giftPrefix + "order", "whisper"));
      later(1900, () => reply("来，/roll 一下。点数小的去拿咖啡。"));
    },
  };
}
module.exports = { createTrial };
