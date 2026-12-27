"use strict";

// 只通过 RoomClient 验证过的房间消息分发。用户身份只取 packet.mid，
// 客户端只能报自己的选择。发起人进程维护本件物品的名单、骰子和结果。
const crypto = require("node:crypto");
const PREFIX = "\u001eMS-LOOT/1:";
const DURATION = 60_000;
const MAX_MEMBERS = 20;
const MAX_ITEMS = 64;
const MAX_TIES = 12;
const ICONS = new Set(Object.keys(require("./renderer/collection.js")));
const CHOICES = new Set(["need", "greed", "pass"]);
const isLootText = text => typeof text === "string" && text.startsWith(PREFIX);
const fail = error => ({ ok: false, error });
const validMid = mid => typeof mid === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(mid);
const validRoll = n => Number.isInteger(n) && n >= 1 && n <= 100;
const validId = id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}\.[a-f0-9]{24}$/.test(id);

function label(raw, max, optional = false) {
  if (typeof raw !== "string") return null;
  const value = raw.trim().normalize("NFC");
  if ([...value].length > max || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(value)
      || (!optional && !/[^\p{Cf}\s]/u.test(value))) return null;
  return value;
}

function itemInfo(data) {
  const name = label(data?.name, 24);
  const description = label(data?.description ?? "", 80, true);
  if (!name || description === null || !ICONS.has(data?.icon)) return null;
  const art=data.art;
  if(art!==undefined && (typeof art!=="string" || art.length!==10328 ||
     !/^[A-Za-z0-9+/]{10326}==$/.test(art)))return null;
  return { name, description, icon: data.icon, ...(art && {art}) };
}

function member(person) {
  const name = label(person?.name, 16);
  if (!name || !validMid(person.mid)) return null;
  const cls = typeof person.cls === "string" && /^[a-z]{1,24}$/.test(person.cls) ? person.cls : "mage";
  return { mid: person.mid, name, cls, choice: "", roll: 0, bonus: [] };
}

// 主持端调用时传入掷骰函数。接收端仅按相同规则核对已公开的骰子，不再掷骰。
function winner(members, dice) {
  const tier = members.some(m => m.choice === "need") ? "need" : "greed";
  let candidates = members.filter(m => m.choice === tier);
  const top = (list, score) => {
    const high = Math.max(...list.map(score));
    return list.filter(m => score(m) === high);
  };
  candidates = top(candidates, m => m.roll);
  const used = new Map();
  for (let round = 0; candidates.length > 1; ++round) {
    if (round === MAX_TIES) return null; // 结果无法确定时不分配。
    for (const m of candidates) {
      if (dice) m.bonus.push(dice());
      if (!validRoll(m.bonus[round])) return null;
      used.set(m, round + 1);
    }
    candidates = top(candidates, m => m.bonus[round]);
  }
  if (members.some(m => m.bonus.length !== (used.get(m) || 0))) return null;
  return candidates[0]?.mid || "";
}

function decodeRoster(rows) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > MAX_MEMBERS) return null;
  const members = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5 || row.length > 5 + MAX_TIES) return null;
    const [mid, name, cls, choice, roll, ...bonus] = row;
    const m = member({ mid, name, cls });
    if (!m || members.some(p => p.mid === mid) || (choice !== "" && !CHOICES.has(choice))) return null;
    if (choice === "need" || choice === "greed") {
      if (!validRoll(roll) || !bonus.every(validRoll)) return null;
    } else if (roll !== 0 || bonus.length) return null;
    members.push({ ...m, choice, roll, bonus });
  }
  return members;
}

class LootEngine {
  constructor({ mid, name, cls, peers, send, onChange, now = Date.now }) {
    this.self = member({ mid, name, cls });
    if (!this.self) throw new Error("无效的小队成员");
    this.peers = peers;
    this.send = send;
    this.onChange = onChange;
    this.now = now;
    this.records = new Map();
    this.retired = new Set();
    this.timer = null;
    this.clearedAt = 0;
  }

  get items() {
    return [...this.records.values()].map(r => {
      const item = structuredClone(r.item);
      if (r.pending && item.status === "open") {
        const own = item.members.find(m => m.mid === this.self.mid);
        if (!own.choice) own.choice = r.pending;
      }
      return item;
    }).sort((a, b) => a.ts - b.ts);
  }

  _notify(addedId = "") {
    this.onChange(this.items, addedId);
    if (!this.timer && this.records.size) {
      this.timer = setInterval(() => this.tick(), 500);
      this.timer.unref?.();
    }
  }

  _retire(id) {
    if (this.retired.size >= 512) this.retired.delete(this.retired.values().next().value);
    this.retired.add(id);
  }

  _space() {
    if (this.records.size < MAX_ITEMS) return true;
    const finished = [...this.records.values()].find(r => r.item.status !== "open");
    if (!finished) return false;
    this.records.delete(finished.item.id);
    this._retire(finished.item.id);
    return true;
  }

  _send(event) {
    try {
      const result = this.send(PREFIX + JSON.stringify(event));
      if (result?.ok) return result;
      return fail(result?.error || "未能发送分配消息。");
    } catch {
      return fail("小队连接暂不可用。");
    }
  }

  _announce(r) {
    const { id, ts, name, description, icon, art, status, members } = r.item;
    return this._send({
      type: "state", id, rev: r.rev, ts, name, description, icon, art, status,
      roster: members.map(m => [m.mid, m.name, m.cls, m.choice, m.roll, ...m.bonus]),
    });
  }

  share(data) {
    const info = itemInfo(data);
    if (!info) return fail("物品名称限 1 至 24 字，说明限 80 字，请选择有效的图标。");
    const members = [{ ...this.self, bonus: [] }];
    for (const peer of this.peers()) {
      const next = member(peer);
      if (!next || members.some(m => m.mid === next.mid)) continue;
      members.push(next);
    }
    if (members.length < 2) return fail("请等队友加入后再分享。");
    if (members.length > MAX_MEMBERS) return fail("每次分配最多支持 20 人，含发起人。");
    if (!this._space()) return fail("进行中的分配过多，请稍后再试。");
    const id = this.self.mid + "." + crypto.randomBytes(12).toString("hex");
    const ts = this.now();
    const item = {
      id, ...info, ts, endsAt: ts + DURATION, status: "open", winnerMid: "",
      hostMid: this.self.mid, hostName: this.self.name, members,
    };
    const r = { item, rev: 1, next: ts + 3000 };
    this.records.set(id, r);
    const result = this._announce(r);
    if (!result.ok) {
      this.records.delete(id);
      return result;
    }
    this._notify(id);
    return { ok: true, id };
  }

  vote(data) {
    const id = data?.id;
    const choice = data?.choice;
    const r = this.records.get(id);
    if (!r || r.item.status !== "open") return fail("这件物品已结束分配。");
    if (!CHOICES.has(choice)) return fail("请选择需求、贪婪或放弃。");
    if (this.now() >= r.item.endsAt) {
      this.tick();
      return fail("选择时间已结束。");
    }
    const own = r.item.members.find(m => m.mid === this.self.mid);
    if (!own || own.choice || r.pending) return fail("每件物品只能选择一次。");
    if (r.item.hostMid === this.self.mid) {
      this._choose(r, own, choice);
    } else {
      if (!this.peers().some(p => p.mid === r.item.hostMid)) {
        this.syncPeers();
        return fail("发起人已离开。");
      }
      r.pending = choice;
      r.next = this.now() + 1500;
      const result = this._send({ type: "vote", id, choice });
      if (!result.ok) {
        r.pending = "";
        return result;
      }
      this._notify();
    }
    return { ok: true, id };
  }

  _choose(r, target, choice) {
    target.choice = choice;
    target.roll = choice === "pass" ? 0 : crypto.randomInt(1, 101);
    this._update(r, true);
  }

  _update(r, changed = false) {
    const item = r.item;
    const now = this.now();
    const online = new Set([this.self.mid, ...this.peers().map(p => p.mid)]);
    for (const m of item.members) {
      if (m.choice !== "pass" && (!online.has(m.mid) || (now >= item.endsAt && !m.choice))) {
        m.choice = "pass";
        m.roll = 0;
        changed = true;
      }
    }
    if (!changed) return;
    if (item.members.every(m => m.choice)) {
      const result = winner(item.members, () => crypto.randomInt(1, 101));
      item.status = result === null ? "cancelled" : "done";
      item.winnerMid = result || "";
      r.repeats = 2;
    }
    ++r.rev;
    r.next = now + (item.status === "open" ? 5000 : 1200);
    if (!this._announce(r).ok) r.next = now + 1000;
    this._notify();
  }

  receive(packet) {
    if (packet?.type !== "chat" || !isLootText(packet.text)) return false;
    const sender = packet.mid;
    if (sender === this.self.mid || !validMid(sender)) return false;
    const peer = this.peers().find(p => p.mid === sender);
    if (!peer || packet.text.length > 16_384) return false;
    let event;
    try { event = JSON.parse(packet.text.slice(PREFIX.length)); } catch { return false; }
    if (event?.type === "clear") {
      if (!Array.isArray(event.ids) || event.ids.length > MAX_ITEMS || !event.ids.every(validId)) return false;
      for (const id of event.ids) {
        if (id.startsWith(sender + ".")) this._retire(id);
        const r = this.records.get(id);
        if (!r || r.item.status !== "open") continue;
        if (sender === r.item.hostMid) this._cancel(r);
        else if (r.item.hostMid === this.self.mid) {
          const m = r.item.members.find(p => p.mid === sender);
          if (m && m.choice !== "pass") this._choose(r, m, "pass");
        }
      }
      return true;
    }
    if (!validId(event?.id) || this.retired.has(event.id)) return false;
    const r = this.records.get(event.id);
    if (event.type === "vote") {
      if (!r || r.item.hostMid !== this.self.mid || r.item.status !== "open" || !CHOICES.has(event.choice)) return false;
      if (this.now() >= r.item.endsAt) {
        this._update(r);
        return false;
      }
      const target = r.item.members.find(m => m.mid === sender);
      if (!target || target.choice) return false;
      this._choose(r, target, event.choice);
      return true;
    }
    if (event.type !== "state" || !event.id.startsWith(sender + ".")) return false;
    if (!Number.isSafeInteger(event.rev) || event.rev < 1 || event.rev > 2 * MAX_MEMBERS + 2
        || (r && (r.item.status !== "open" || event.rev <= r.rev))) return false;
    const info = itemInfo(event);
    const members = decodeRoster(event.roster);
    const own = members?.find(m => m.mid === this.self.mid);
    if (!info || !own || own.name !== this.self.name || members[0].mid !== sender
        || members[0].name !== peer.name || !Number.isSafeInteger(event.ts)) return false;
    const { id, status } = event;
    const now = this.now();
    const elapsed = Math.max(0, (packet.ts ?? now) - event.ts);
    if (!Number.isFinite(elapsed) || elapsed > DURATION + 6000) return false;
    const ts = r ? r.item.ts : now - elapsed;
    if (!r && ts < this.clearedAt) return false;
    if (r) {
      const old = r.item;
      if (r.hostTs !== event.ts || info.name !== old.name || info.icon !== old.icon || info.art !== old.art
          || info.description !== old.description || old.members.length !== members.length) return false;
      for (const [index, before] of old.members.entries()) {
        const m = members[index];
        if (m.mid !== before.mid || m.name !== before.name || m.cls !== before.cls) return false;
        if (before.choice && m.choice !== "pass" && (before.choice !== m.choice || before.roll !== m.roll)) return false;
      }
    }
    const confirmed = r?.item.members.find(m => m.mid === this.self.mid)?.choice;
    if (own.choice && own.choice !== "pass" && own.choice !== (confirmed || r?.pending)) return false;
    let winnerMid = "";
    if (status === "done") {
      if (!members.every(m => m.choice)) return false;
      winnerMid = winner(members);
      if (winnerMid === null) return false;
    } else if (status === "open") {
      if (members.every(m => m.choice) || members.some(m => m.bonus.length)) return false;
    } else if (status !== "cancelled") return false;

    if (!r && !this._space()) return false;
    const item = {
      id, ...info, ts, endsAt: ts + DURATION, status, winnerMid,
      hostMid: sender, hostName: members[0].name, members,
    };
    this.records.set(id, {
      item, rev: event.rev, hostTs: event.ts,
      pending: !own.choice && status === "open" ? r?.pending : "",
      next: r?.next,
    });
    this._notify(r ? "" : id);
    return true;
  }

  _cancel(r) {
    r.item.status = "cancelled";
    r.item.winnerMid = "";
    r.pending = "";
    this._notify();
  }

  syncPeers() {
    const online = new Set(this.peers().map(p => p.mid));
    for (const r of this.records.values()) {
      if (r.item.status !== "open") continue;
      if (r.item.hostMid === this.self.mid) this._update(r);
      else if (!online.has(r.item.hostMid)) this._cancel(r);
    }
  }

  // 超时由发起人裁决。访客只重发尚未确认的选择，不依据自己的倒计时发奖。
  tick() {
    const now = this.now();
    let active = false;
    for (const r of this.records.values()) {
      const item = r.item;
      if (item.hostMid === this.self.mid) {
        if (item.status === "open") this._update(r);
        if (item.status !== "open" && !r.repeats) continue;
        active = true;
        if (now >= r.next) {
          this._announce(r);
          if (r.repeats) --r.repeats;
          r.next = now + (item.status === "open" ? 10_000 : 1500);
        }
      } else if (item.status === "open") {
        active = true;
        if (now >= item.endsAt + 5000) this._cancel(r);
        else if (r.pending && now < item.endsAt && now >= r.next) {
          r.next = now + 3000;
          this._send({ type: "vote", id: item.id, choice: r.pending });
        }
      }
    }
    if (!active) this._stopTimer();
  }

  _stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  clear() {
    this._stopTimer();
    const ids = [];
    for (const r of this.records.values()) {
      this._retire(r.item.id);
      if (r.item.status === "open") ids.push(r.item.id);
    }
    this.records.clear();
    this.clearedAt = this.now();
    if (ids.length) this._send({ type: "clear", ids });
    this.onChange([], "");
  }
}

module.exports = { LootEngine, PREFIX, isLootText, itemInfo };
