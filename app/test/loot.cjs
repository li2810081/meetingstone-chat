"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { LootEngine, PREFIX } = require("../loot.js");
const item = { name: "永不加班的怀表", icon: "watch", description: "临时会议免疫一次" };

// 全部消息均在内存里传递。可按来源/目标丢包，模拟乱序和重复。
function party(t, count = 3) {
  const players = new Map();
  const p = {
    time: 1_900_000_000_000, wire: [], muted: new Set(), blocked: new Set(),
    add(mid) {
      const person = { mid, name: mid === "A" ? "领队" : "同名旅人", cls: "mage" };
      const user = { person, added: [], list: [] };
      user.room = new LootEngine({
        ...person, now: () => p.time,
        peers: () => [...players.values()].filter(v => v !== user).map(v => v.person),
        send(text) {
          if (p.blocked.has(mid)) return { ok: false, error: "发送失败" };
          const packet = { text, mid, type: "chat", from: person, ts: p.time };
          p.wire.push(packet);
          for (const [id, target] of players) {
            if (id !== mid && !p.muted.has(mid + id)) target.room.receive(packet);
          }
          return { ok: true, id: String(p.wire.length) };
        },
        onChange(items, added) {
          user.list = items;
          if (added) user.added.push(added);
        },
      });
      players.set(mid, user);
      p[mid] = user.room;
      t.after(() => { players.delete(mid); user.room.clear(); });
    },
    leave(mid) {
      players.delete(mid);
      for (const player of players.values()) player.room.syncPeers();
    },
    advance(ms) {
      p.time += ms;
      for (const user of players.values()) user.room.tick();
    },
    seen(mid) { return players.get(mid).added; },
    get(mid, id) { return players.get(mid).list.find(d => d.id === id); },
  };
  for (let i = 0; i < count; i++) p.add(String.fromCharCode(65 + i));
  return p;
}

function dice(t, numbers) {
  return t.mock.method(crypto, "randomInt", (min, max) => {
    assert.deepEqual([min, max], [1, 101]);
    assert.ok(numbers.length, "重复掷骰");
    return numbers.shift();
  });
}

test("按 mid 区分同名成员，一人一次，需求高于贪婪，立即结算", t => {
  const p = party(t, 4);
  const rng = dice(t, [100, 13, 1]);
  const { id } = p.A.share(item);
  assert.equal(p.B.items[0].endsAt - p.B.items[0].ts, 60_000);
  assert.ok(p.A.vote({ id, choice: "greed" }).ok);
  assert.ok(p.B.vote({ id, choice: "need", roll: 100, mid: "A" }).ok);
  assert.equal(p.B.vote({ id, choice: "greed" }).ok, false);
  assert.ok(p.C.vote({ id, choice: "need" }).ok);
  assert.equal(p.get("D", id).status, "open");
  assert.ok(p.D.vote({ id, choice: "pass" }).ok);
  assert.equal(rng.mock.callCount(), 3);
  for (const mid of "ABCD") {
    const result = p.get(mid, id);
    assert.equal(result.status, "done");
    assert.equal(result.winnerMid, "B");
    assert.deepEqual(result.members.map(m => m.roll), [100, 13, 1, 0]);
    assert.deepEqual(p.seen(mid), [id]);
  }
});

test("平点按同档最高者逐轮加掷，贪婪与较低点不参与", t => {
  const p = party(t, 5);
  dice(t, [88, 88, 88, 87, 100, 20, 50, 50, 37, 99]);
  const { id } = p.A.share(item);
  for (const mid of "ABCDE") assert.ok(p[mid].vote({ id, choice: mid === "E" ? "greed" : "need" }).ok);
  for (const mid of "ABCDE") {
    const result = p.get(mid, id);
    assert.equal(result.winnerMid, "C");
    assert.deepEqual(result.members.map(m => m.bonus), [[20], [50, 37], [50, 99], [], []]);
  }
});

test("发起人按时结算未响应者，平行掉落互相隔离，全放弃时无人拾取", t => {
  const p = party(t);
  const one = p.A.share(item).id;
  p.advance(25);
  const two = p.A.share({ ...item, icon: "boots", name: "踩点之靴" }).id;
  const three = p.B.share({ ...item, icon: "gem" }).id;
  assert.deepEqual(p.C.items.map(i => i.id), [one, two, three]);
  assert.ok(p.B.vote({ id: one, choice: "greed" }).ok);
  for (const mid of "BCA") p[mid].vote({ id: two, choice: "pass" });
  assert.equal(p.get("C", two).status, "done");
  assert.equal(p.get("C", two).winnerMid, "");
  p.advance(59_974);
  assert.equal(p.get("A", one).status, "open");
  p.advance(1);
  assert.equal(p.get("A", one).status, "done");
  assert.equal(p.get("C", one).winnerMid, "B");
  assert.deepEqual(p.get("B", one).members.map(m => m.choice), ["pass", "greed", "pass"]);
  assert.equal(p.get("B", three).status, "open");
  p.advance(25);
  assert.equal(p.get("B", three).winnerMid, "");
  assert.equal(p.get("B", three).status, "done");
  assert.equal(p.B.vote({ id: one, choice: "need" }).ok, false);
});

test("已收到的选择不能重掷，旧状态、非发起人、迟到者及私聊事件不生效", t => {
  const p = party(t);
  const { id } = p.A.share(item);
  const opening = p.wire[0];
  p.add("D");
  assert.equal(p.D.receive(opening), false);
  assert.equal(p.D.vote({ id, choice: "need" }).ok, false);
  const expected = p.B.items;
  for (const bad of [
    { ...opening, type: "whisper" },
    { ...opening, text: "普通聊天" },
    { ...opening, text: PREFIX + "{" },
    { ...opening, text: PREFIX + "null" },
    { ...opening, mid: "X" },
    { ...opening, mid: "C" },
  ]) assert.equal(p.B.receive(bad), false);
  assert.deepEqual(p.B.items, expected);
  p.B.vote({ id, choice: "greed" });
  const vote = p.wire[1];
  const before = p.A.items;
  assert.equal(p.A.receive(vote), false);
  assert.equal(p.A.receive({ ...vote, mid: "D" }), false);
  assert.deepEqual(p.A.items, before);
  assert.equal(p.B.receive(opening), false);
  assert.equal(p.D.items.length, 0);
  const changed = JSON.parse(p.wire[2].text.slice(PREFIX.length));
  changed.rev++;
  changed.roster[1][4] = changed.roster[1][4] === 100 ? 99 : 100;
  assert.equal(p.B.receive({ ...opening, text: PREFIX + JSON.stringify(changed) }), false);
  p.A.vote({ id, choice: "pass" });
  p.C.vote({ id, choice: "pass" });
  assert.equal(p.get("B", id).winnerMid, "B");
  assert.equal(p.B.receive(opening), false);
  assert.equal(p.get("B", id).status, "done");
});

test("清屏、房主离线与参加者离线不把物品分给已经离开的人", t => {
  const p = party(t);
  const { id } = p.A.share(item);
  p.B.vote({ id, choice: "need" });
  p.leave("B");
  p.C.vote({ id, choice: "greed" });
  p.A.vote({ id, choice: "pass" });
  assert.equal(p.get("C", id).winnerMid, "C");
  const second = p.A.share(item).id;
  const late = p.wire.at(-1);
  p.A.clear();
  assert.equal(p.get("C", second).status, "cancelled");
  assert.equal(p.C.receive(late), false);
  assert.equal(p.C.vote({ id: second, choice: "need" }).ok, false);
  const after = p.A.share(item).id;
  assert.equal(p.get("C", after).status, "open");
  p.leave("A");
  assert.equal(p.get("C", after).status, "cancelled");
});

test("访客清屏撤回参与，后续快照不恢复旧卡片，随后可正常加入新掉落", t => {
  const p = party(t);
  const { id } = p.A.share(item);
  p.B.vote({ id, choice: "need" });
  p.B.clear();
  p.B.clear();
  p.A.vote({ id, choice: "greed" });
  p.C.vote({ id, choice: "pass" });
  assert.deepEqual(p.B.items, []);
  assert.equal(p.get("C", id).winnerMid, "A");
  assert.equal(p.get("A", id).members[1].choice, "pass");
  p.advance(100);
  const later = p.C.share(item).id;
  assert.ok(p.B.vote({ id: later, choice: "need" }).ok);
  assert.equal(p.get("C", later).members.find(m => m.mid === "B").choice, "need");
});

test("丢失首次选择和最终结果时可按原选择恢复，重传不重复提醒或掷骰", t => {
  const p = party(t, 2);
  const rng = dice(t, [64]);
  const { id } = p.A.share(item);
  p.muted.add("BA");
  assert.ok(p.B.vote({ id, choice: "need" }).ok);
  assert.equal(p.B.vote({ id, choice: "pass" }).ok, false);
  p.muted.clear();
  p.advance(1600);
  assert.equal(p.get("A", id).members[1].roll, 64);
  p.muted.add("AB");
  p.A.vote({ id, choice: "pass" });
  assert.equal(p.get("B", id).status, "open");
  p.muted.clear();
  p.advance(1600);
  assert.equal(p.get("B", id).status, "done");
  assert.equal(p.get("B", id).winnerMid, "B");
  assert.deepEqual(p.seen("B"), [id]);
  assert.equal(rng.mock.callCount(), 1);
});

test("错误信息、人数限制与发送失败可恢复", t => {
  const p = party(t, 1);
  assert.equal(p.A.share(item).ok, false);
  p.add("B");
  for (const update of [
    { name: "" }, { name: "过".repeat(25) }, { description: "长".repeat(81) },
    { icon: "missing" }, { name: "宝\u202e物" },
  ]) assert.equal(p.A.share({ ...item, ...update }).ok, false);
  p.blocked.add("A");
  assert.equal(p.A.share(item).ok, false);
  assert.deepEqual(p.A.items, []);
  p.blocked.clear();
  const { id } = p.A.share(item);
  p.blocked.add("B");
  assert.equal(p.B.vote({ id, choice: "need" }).ok, false);
  p.blocked.clear();
  assert.ok(p.B.vote({ id, choice: "need" }).ok);
  for (let i = 2; i < 20; i++) p.add("P" + i);
  assert.ok(p.A.share(item).ok);
  p.add("P20");
  assert.equal(p.A.share(item).ok, false);
});
