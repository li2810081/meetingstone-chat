"use strict";

// Run after npm run build. No LAN broadcasts, public relays, user data or real contacts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { RoomClient } = require("../room-stack.cjs");

const profile = { name: "旅人", cls: "mage", role: "dps" };
const isolated = { broadcast: false, relayUrls: [], internet: false };

async function waitFor(check, message, timeout = 3000) {
  const end = Date.now() + timeout;
  while (!check()) {
    if (Date.now() >= end) assert.fail(message);
    await delay(10);
  }
}

async function ports(count) {
  const sockets = Array.from({ length: count }, () => dgram.createSocket("udp4"));
  try {
    return await Promise.all(sockets.map(async socket => {
      socket.bind(0, "127.0.0.1");
      await once(socket, "listening");
      return socket.address().port;
    }));
  } finally {
    await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));
  }
}

function client(t) {
  const room = new RoomClient();
  room.inbox = [];
  room.members = [];
  room.onPacket = packet => { room.inbox.push(packet); };
  room.onPeers = peers => { room.members = peers; };
  t.after(async () => { room.stop(); await room.whenClosed(); });
  return room;
}

async function group(t, names = ["发信人", "旅人"]) {
  const local = await ports(names.length);
  const rooms = names.map(() => client(t));
  await Promise.all(rooms.map((room, i) => room.start("room-test", { ...profile, name: names[i] }, {
    ...isolated, loopbackPort: local[i], loopbackPeers: local.filter(p => p !== local[i]),
  })));
  await waitFor(() => rooms.every(r => r.members.length === rooms.length - 1), "首轮上线未互相发现");
  return rooms;
}

test("loopback only, same-name selection by mid, 300 Chinese characters, genuine receipts", async t => {
  const [a, b, c] = await group(t, ["发信人", "小石头", "小石头"]);
  assert.equal(a.relay, null);
  assert.notEqual(b.mid, c.mid);
  assert.deepEqual(a.members.find(p => p.mid === b.mid), {
    mid: b.mid, name: "小石头", cls: "mage", role: "dps", path: "lan",
  });
  const text = "聊".repeat(300) + " 👩🏽‍💻🎈";
  const first = a.sendChat("whisper", text, b.mid);
  assert.equal(first.ok, true);
  assert.equal(a.inbox.length, 0);
  await waitFor(() => a.inbox.length === 1, "密语无回执");
  assert.deepEqual(a.inbox[0], { type: "receipt", id: first.id, mid: b.mid });
  assert.equal(b.inbox.length, 1);
  assert.equal(b.inbox[0].type, "whisper");
  assert.equal(b.inbox[0].mid, a.mid);
  assert.equal(b.inbox[0].text, text);
  assert.equal(b.inbox[0].from.name, "发信人");
  assert.equal(c.inbox.length, 0);
  const second = a.sendChat("room", text);
  assert.equal(second.ok, true);
  await waitFor(() => a.inbox.length === 3, "房间消息未收到两端回执");
  assert.deepEqual(new Set(a.inbox.slice(1).map(p => p.mid)), new Set([b.mid, c.mid]));
  assert.equal(c.inbox.length, 1);
  assert.equal(c.inbox[0].text, text);
  assert.equal(c.inbox[0].type, "chat");
  assert.equal(c.inbox[0].id, second.id);
  assert.equal(b.inbox.length, 2);
});

test("missing key, stale peer, unknown recipient and channel never fall back to room", async t => {
  const [a, b] = await group(t);
  const output = [];
  a.lan.sendTo = (...args) => output.push(args);
  a.lan.broadcast = (...args) => output.push(args);
  const peer = a.peers.get(b.mid);
  peer.xpk = null;
  for (const attempt of [
    a.sendChat("whisper", "私密", b.mid), a.sendChat("whisper", "私密", profile.name),
    a.sendChat("whisper", "私密"), a.sendChat("room", "私密", b.mid),
    a.sendChat("invalid", "私密"), a.sendChat("room", "  "),
  ]) {
    assert.equal(attempt.ok, false);
    assert.ok(attempt.error);
  }
  peer.lanSeen -= 40_000;
  assert.equal(a.sendChat("whisper", "私密", b.mid).ok, false);
  assert.equal(a.sendChat("room", "房内无人").ok, false);
  assert.deepEqual(output, []);
});

test("out-of-order duplicate packets, incomplete clear and duplicate receipts", async t => {
  const [a, b] = await group(t);
  const packets = [];
  const receipts = [];
  const address = b.peers.get(a.mid).lan;
  a.lan.sendTo = (_address, packet) => { packets.push(packet); };
  b.lan.sendTo = (_address, packet) => { receipts.push(packet); };
  const text = "岩石🪨".repeat(400);
  const sent = a.sendChat("whisper", text, b.mid);
  assert.ok(sent.ok && packets.length > 2);
  assert.equal(a.inbox.length, 0);
  assert.equal(b.inbox.length, 0);
  for (const packet of packets.reverse()) {
    assert.ok(packet.length <= 1200);
    b.lan.emit("packet", address, packet);
    b.lan.emit("packet", address, packet);
  }
  assert.equal(b.inbox.length, 1);
  assert.equal(b.inbox[0].text, text);
  assert.equal(receipts.length, 1);
  assert.equal(a.inbox.length, 0);
  a.lan.emit("packet", a.peers.get(b.mid).lan, receipts[0]);
  a.lan.emit("packet", a.peers.get(b.mid).lan, receipts[0]);
  assert.deepEqual(a.inbox, [{ type: "receipt", id: sent.id, mid: b.mid }]);
  packets.length = 0;
  assert.ok(a.sendChat("room", text).ok);
  b.lan.emit("packet", address, packets[0]);
  b.clearPending();
  for (const packet of packets) b.lan.emit("packet", address, packet);
  assert.equal(b.inbox.length, 1);
  assert.equal(receipts.length, 1);
});

test("24 KiB image payload, explicit size cap and local burst guard", async t => {
  const [a, b] = await group(t);
  const payload = "data:image/png;base64," + Buffer.alloc(24 * 1024, 123).toString("base64");
  const sent = a.sendChat("whisper", payload, b.mid);
  assert.ok(sent.ok);
  assert.match(a.sendChat("room", "长".repeat(12 * 1024 + 1)).error, /36 KiB/);
  assert.match(a.sendChat("room", payload).error, /发送过快/);
  await waitFor(() => a.inbox.length === 1, "大消息未到达");
  assert.equal(b.inbox[0].text, payload);
  assert.equal(a.inbox[0].id, sent.id);
  const maxText = "长".repeat(12 * 1024);
  const full = b.sendChat("room", maxText);
  assert.equal(full.ok, true);
  await waitFor(() => a.inbox.length === 2, "36 KiB 上限消息未到达");
  assert.equal(a.inbox[1].text, maxText);
});

test("explicit rejection by recipient is never reported as delivered", async t => {
  const [a, b] = await group(t);
  let gotMessage = false;
  b.onPacket = () => { gotMessage = true; return false; };
  assert.ok(a.sendChat("whisper", "已清空的旧消息", b.mid).ok);
  await waitFor(() => gotMessage, "未收到消息");
  await delay(40);
  assert.deepEqual(a.inbox, []);
  a.clearPending();
  assert.equal(a.sent.size, 0);
});

test("late complete messages from before a clear or a new join do not reappear", async t => {
  const [a, b] = await group(t);
  const address = b.peers.get(a.mid).lan;
  const wire = [];
  const send = a.lan.sendTo.bind(a.lan);
  a.lan.sendTo = (_address, packet) => { wire.push(packet); };
  assert.ok(a.sendChat("room", "清空前的消息").ok);
  assert.equal(wire.length, 1);
  await delay(80);
  b.clearPending();
  b.lan.emit("packet", address, wire[0]);
  assert.equal(b.inbox.length, 0);
  a.lan.sendTo = send;
  b.peers.delete(a.mid);
  a.sendPresence();
  await waitFor(() => b.peers.has(a.mid), "重新上线失败");
  b.lan.emit("packet", address, wire[0]);
  assert.equal(b.inbox.length, 0);
  assert.ok(a.sendChat("room", "新消息").ok);
  await waitFor(() => b.inbox.length === 1, "清空后的消息没收到");
  assert.equal(b.inbox[0].text, "新消息");
});

test("nickname and distinct room isolation", async t => {
  const [x, y] = await ports(2);
  const a = client(t);
  const b = client(t);
  for (const invalid of ["", "超".repeat(17), "假\u202e名", "假\u0000名", "\u200b"]) {
    await assert.rejects(a.start("PRIVATE", { ...profile, name: invalid }, isolated), /昵称/);
  }
  await a.start("PRIVATE", profile, { ...isolated, loopbackPort: x, loopbackPeers: [y] });
  await b.start("ANOTHER", profile, { ...isolated, loopbackPort: y, loopbackPeers: [x] });
  a.sendPresence();
  await delay(80);
  assert.deepEqual(a.peerList, []);
  assert.deepEqual(b.peerList, []);
  assert.equal(b.sendChat("room", "分开的房间").ok, false);
});

test("bye removes a member immediately and missed heartbeat expires automatically", async t => {
  const [a, b, c] = await group(t, ["甲", "乙", "丙"]);
  const old = b.mid;
  b.stop();
  await b.whenClosed();
  await waitFor(() => a.members.length === 1 && a.members[0].mid === c.mid, "离开通知未生效");
  assert.equal(a.sendChat("whisper", "旧收件人", old).ok, false);
  a.peers.get(c.mid).lanSeen -= 40_000;
  await waitFor(() => a.members.length === 0, "过期成员未移除", 4000);
  assert.equal(a.peers.size, 0);
});

test("stop cancels an in-flight join and rapid rejoin releases the old socket", async t => {
  const [port] = await ports(1);
  const a = client(t);
  const opts = { ...isolated, loopbackPort: port };
  const pending = a.start("first", profile, opts);
  a.stop();
  await pending;
  assert.equal(a.code, "");
  assert.equal(a.lan, null);
  assert.equal(a.sendChat("room", "未加入").ok, false);
  const earlier = a.start("second", profile, opts);
  const later = a.start("third", profile, opts);
  await Promise.all([earlier, later]);
  assert.equal(a.code, "THIRD");
  assert.equal(a.lan.status, "ok");
  const mid = a.mid;
  await a.start("fourth", profile, opts);
  assert.notEqual(a.mid, mid);
  assert.equal(a.lan.status, "ok");
  const other = client(t);
  await other.start("FOURTH", profile, opts);
  assert.equal(other.lan.status, "unavailable");
  assert.equal(other.sendChat("room", "端口占用").ok, false);
});
