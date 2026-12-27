"use strict";
/**
 * 集合石房间客户端。沿用现有房间封包、成员签名和密语库。
 * v2 只处理有签名的在线成员。旧版未确认收件人的密语不再兼容。
 */
import { randomBytes, type KeyObject } from "node:crypto";
import {
  deriveRoomKeys, makeIdentity, seal, open, whisperKey, sealWhisper, openWhisper,
  peerIdOf, publicKeyOf, signBody, verifyBody, xPublicKeyOf,
  type RoomKeys, type RoomIdentity,
} from "./main/roomCrypto";
import { LanTransport } from "./main/lanTransport";
import { RelayTransport } from "./main/relayTransport";
import type { TransportStatus } from "./main/transport";

export interface RoomProfile {
  name: string;
  cls: string;
  role: string;
}

export interface RoomClientOptions {
  internet?: boolean;
  relayUrls?: readonly string[];
  /** 测试隔离：false 只绑定回环，不能连接公共中继。 */
  broadcast?: boolean;
  loopbackPort?: number;
  loopbackPeers?: readonly number[];
}

type Path = "lan" | "internet";
type Status = Record<Path, TransportStatus>;
type Contact = RoomProfile & { mid: string; path: Path };
type Delivery = { ok: true; id: string } | { ok: false; error: string };
type Incoming =
  | { type: "chat" | "whisper"; mid: string; id: string; from: RoomProfile; text: string; ts: number }
  | { type: "receipt"; mid: string; id: string };

interface Peer {
  mid: string;
  profile: RoomProfile;
  pk: KeyObject;
  xpk: KeyObject | null;
  lan?: string;
  lanSeen: number;
  internetSeen: number;
  clockOffset: number;
  cutoff: number;
}

interface PartialMessage {
  at: number;
  ts: number;
  type: string;
  chunks: Buffer[];
  received: number;
}

const ONLINE_MS = 35_000;
const MAX_AGE = 5 * 60_000;
const PARTIAL_MS = 20_000;
const MAX_MEMBERS = 128;
const MAX_BYTES = 36 * 1024; // 包含图片 data URL 的前缀及 base64。
const CHUNK = 672;           // 签名及密封后仍小于传输层的 1200 字节上限。
const MAX_PARTS = Math.ceil((MAX_BYTES + 28) / CHUNK);
const MID = /^[0-9a-f]{16}$/;
const ID = /^[0-9a-f]{24}$/;

function profileOf(input: any): RoomProfile | null {
  const name = typeof input?.name === "string" ? input.name.trim().normalize("NFC") : "";
  if (!name || [...name].length > 16 || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name)
    || !/[^\p{Cf}\s]/u.test(name)) return null;
  const field = (v: unknown, fallback: string) =>
    typeof v === "string" && /^[a-zA-Z0-9_-]{1,24}$/.test(v) ? v : fallback;
  return { name, cls: field(input.cls, "none"), role: field(input.role, "dps") };
}

function remember<T>(map: Map<string, T>, key: string, value: T, limit: number): void {
  if (map.size >= limit) map.delete(map.keys().next().value!);
  map.set(key, value);
}

function fresh(peer: Peer, now: number): boolean {
  return now - Math.max(peer.lanSeen, peer.internetSeen) < ONLINE_MS;
}

function localPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("本机测试端口无效");
  return port;
}

export class RoomClient {
  code = "";
  mid = "";
  onPacket: (packet: Incoming) => void | boolean = () => {};
  onPeers: (peers: Contact[]) => void = () => {};
  onStatus: (status: Status) => void = () => {};

  private keys: RoomKeys | null = null;
  private identity: RoomIdentity | null = null;
  private profile: RoomProfile = { name: "", cls: "none", role: "dps" };
  private lan: LanTransport | null = null;
  private relay: RelayTransport | null = null;
  private status: Status = { lan: "off", internet: "off" };
  private generation = 0;
  private closing: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private peers = new Map<string, Peer>();
  private departed = new Map<string, number>();
  private seen = new Map<string, number>();
  private partial = new Map<string, PartialMessage>();
  private sent = new Map<string, { at: number; waiting: Set<string> }>();
  private lastSend = 0;
  private load = 0;

  async start(code: string, profile: RoomProfile, opts: RoomClientOptions = {}): Promise<void> {
    this.stop();
    const generation = this.generation;
    const canonical = code.trim().toUpperCase();
    const checked = profileOf(profile);
    if (!canonical || !checked) throw new Error("请输入房间码和 1 到 16 字的昵称");
    const isolated = opts.broadcast === false;
    const lan = new LanTransport(isolated ? {
      broadcast: false, bindAddress: "127.0.0.1",
      port: opts.loopbackPort === undefined ? 0 : localPort(opts.loopbackPort),
      seeds: (opts.loopbackPeers ?? []).map(port => ({ host: "127.0.0.1", port: localPort(port) })),
    } : { broadcast: true });

    const [keys] = await Promise.all([deriveRoomKeys(canonical), this.closing]);
    if (generation !== this.generation) return;
    this.code = canonical;
    this.keys = keys;
    this.profile = checked;
    this.identity = makeIdentity(randomBytes(32));
    this.mid = peerIdOf(this.identity.pk);
    this.lan = lan;
    try {
      // 等端口绑定成功或明确报告失败。stop() 也会发出 off，解除等待。
      const listening = new Promise<void>(resolve => {
        lan.on("status", (status: TransportStatus) => {
          if (status !== "starting") resolve();
          if (generation !== this.generation) return;
          this.setStatus("lan", status);
          if (status === "ok" && this.lan === lan) this.sendPresence();
        });
      });
      lan.on("packet", (address: string, packet: Uint8Array) => {
        if (generation !== this.generation || (isolated && !address.startsWith("lan:127.0.0.1:"))) return;
        this.handle(packet, "lan", address);
      });
      lan.start(keys);
      await listening;
      if (generation !== this.generation) return;

      if (!isolated && opts.internet === true && (!opts.relayUrls || opts.relayUrls.length > 0)) {
        const relay = this.relay = new RelayTransport({ urls: opts.relayUrls });
        relay.on("packet", (address: string, packet: Uint8Array) => {
          if (generation === this.generation) this.handle(packet, "internet", address);
        });
        relay.on("status", (status: TransportStatus) => {
          if (generation === this.generation) this.setStatus("internet", status);
        });
        // 中继在收到自身首条事件的回声后才切到 ok。
        relay.on("linkUp", () => {
          if (this.relay === relay) relay.broadcast(this.presence());
        });
        relay.start(keys);
      }
      if (generation !== this.generation) return;
      let ticks = 0;
      this.timer = setInterval(() => {
        this.expire();
        if (++ticks % 5 === 0) this.sendPresence();
      }, 2_000);
      this.timer.unref?.();
    } catch (error) {
      if (generation === this.generation) this.stop();
      throw error;
    }
  }

  stop(): void {
    ++this.generation;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const { lan, relay } = this;
    if (this.identity && this.keys) {
      const bye = this.packet({ type: "bye" });
      if (lan?.status === "ok") lan.broadcast(bye);
      if (relay?.status === "ok") relay.broadcast(bye);
    }
    lan?.stop();
    relay?.stop();
    lan?.removeAllListeners();
    relay?.removeAllListeners();
    this.closing = Promise.all([this.closing, lan?.whenClosed(), relay?.whenClosed()]).then(() => {});
    this.lan = this.relay = null;
    this.keys = this.identity = null;
    this.mid = this.code = "";
    this.profile = { name: "", cls: "none", role: "dps" };
    this.lastSend = this.load = 0;
    this.clearPending();
    this.seen.clear();
    this.departed.clear();
    this.peers.clear();
    this.status = { lan: "off", internet: "off" };
    if (lan || relay) {
      this.onPeers([]);
      this.onStatus({ ...this.status });
    }
  }

  whenClosed(): Promise<void> {
    return this.closing;
  }

  clearPending(): void {
    // 以每台设备上线时的时差估算该设备的清屏时刻，忽略清屏前的迟到包。
    const now = Date.now();
    for (const peer of this.peers.values()) peer.cutoff = Math.max(peer.cutoff, now + peer.clockOffset);
    for (const key of this.partial.keys()) remember(this.seen, key, now, 2048);
    this.partial.clear();
    this.sent.clear();
  }

  get peerList(): Contact[] {
    const now = Date.now();
    return [...this.peers.values()].filter(p => fresh(p, now)).map(p => ({
      ...p.profile, mid: p.mid, path: now - p.lanSeen < ONLINE_MS ? "lan" : "internet",
    }));
  }

  private setStatus(path: Path, state: TransportStatus): void {
    this.status[path] = state;
    this.onStatus({ ...this.status });
  }

  private expire(): void {
    const now = Date.now();
    let changed = false;
    for (const [mid, peer] of this.peers) {
      if (!fresh(peer, now)) {
        this.peers.delete(mid);
        changed = true;
      } else if (peer.lan && now - peer.lanSeen >= ONLINE_MS) {
        peer.lan = undefined;
        changed = true;
      }
    }
    for (const map of [this.seen, this.departed]) {
      for (const [id, at] of map) if (now - at > 2 * MAX_AGE) map.delete(id);
    }
    for (const [id, group] of this.partial) if (now - group.at > PARTIAL_MS) this.partial.delete(id);
    for (const [id, message] of this.sent) if (now - message.at > MAX_AGE) this.sent.delete(id);
    if (changed) this.onPeers(this.peerList);
  }

  private packet(fields: Record<string, unknown>): Buffer {
    const body = { v: 2, mid: this.mid, ts: Date.now(), ...fields };
    const sig = signBody(this.identity!, Buffer.from(JSON.stringify(body)));
    return seal(this.keys!.msgKey, Buffer.from(JSON.stringify({ ...body, sig })));
  }

  private presence(): Buffer {
    return this.packet({ type: "presence", from: this.profile,
      pk: this.identity!.pk.toString("base64"), xpk: this.identity!.xpk.toString("base64") });
  }

  sendPresence(): void {
    if (!this.identity) return;
    const packet = this.presence();
    if (this.lan?.status === "ok") this.lan.broadcast(packet);
    this.relay?.broadcast(packet);
  }

  private handle(packet: Uint8Array, path: Path, address: string): void {
    if (!this.keys) return;
    const plain = open(this.keys.msgKey, packet);
    if (!plain) return;
    let msg: any;
    try { msg = JSON.parse(plain.toString()); } catch { return; }
    if (!msg || msg.v !== 2 || typeof msg.mid !== "string" || !MID.test(msg.mid)
      || msg.mid === this.mid || this.departed.has(msg.mid) || typeof msg.sig !== "string"
      || !Number.isSafeInteger(msg.ts) || Math.abs(Date.now() - msg.ts) > MAX_AGE) return;
    const { sig, ...body } = msg;
    const peer = this.peers.get(msg.mid);
    if (msg.type === "presence") {
      if (typeof msg.pk !== "string" || typeof msg.xpk !== "string") return;
      const pk = Buffer.from(msg.pk, "base64");
      const key = publicKeyOf(pk);
      const profile = profileOf(msg.from);
      if (!profile || !key || peerIdOf(pk) !== msg.mid || !verifyBody(key, Buffer.from(JSON.stringify(body)), sig)) return;
      if (!peer && this.peers.size >= MAX_MEMBERS) return;
      const now = Date.now();
      const current: Peer = peer ?? {
        mid: msg.mid, profile, pk: key, xpk: xPublicKeyOf(Buffer.from(msg.xpk, "base64")),
        lanSeen: 0, internetSeen: 0, clockOffset: msg.ts - now, cutoff: msg.ts,
      };
      const newPath = now - (path === "lan" ? current.lanSeen : current.internetSeen) >= ONLINE_MS;
      if (path === "lan") {
        current.lanSeen = now;
        current.lan = address;
      } else {
        current.internetSeen = now;
      }
      this.peers.set(current.mid, current);
      // 只在首次遇见或重新上线时回应，避免双方互相触发心跳。
      if (newPath) {
        if (path === "lan") this.lan?.sendTo(address, this.presence());
        else this.relay?.broadcast(this.presence());
        this.onPeers(this.peerList);
      }
      return;
    }
    if (!peer || !fresh(peer, Date.now()) || !verifyBody(peer.pk, Buffer.from(JSON.stringify(body)), sig)) return;
    if (msg.type === "bye") {
      this.peers.delete(peer.mid);
      remember(this.departed, peer.mid, Date.now(), 512);
      for (const key of this.partial.keys()) if (key.startsWith(peer.mid + ":")) this.partial.delete(key);
      this.onPeers(this.peerList);
      return;
    }
    if (typeof msg.id !== "string" || !ID.test(msg.id)) return;
    if (msg.type === "receipt" && msg.to === this.mid) {
      const pending = this.sent.get(msg.id);
      if (!pending || !pending.waiting.delete(peer.mid)) return;
      if (!pending.waiting.size) this.sent.delete(msg.id);
      this.onPacket({ type: "receipt", mid: peer.mid, id: msg.id });
      return;
    }
    if (msg.ts < peer.cutoff) return;
    if (msg.type === "whisper") {
      if (msg.to !== this.mid) return;
    } else if (msg.type !== "chat" || msg.to !== "") return;
    this.acceptChunk(msg, peer);
  }

  private acceptChunk(msg: any, peer: Peer): void {
    const { type, ts, count, index, id, data } = msg;
    const key = peer.mid + ":" + id;
    if (this.seen.has(key) || !Number.isInteger(count) || count < 1 || count > MAX_PARTS
      || !Number.isInteger(index) || index < 0 || index >= count || typeof data !== "string") return;
    const piece = Buffer.from(data, "base64");
    if (!piece.length || piece.length > CHUNK || (index !== count - 1 && piece.length !== CHUNK)
      || piece.toString("base64") !== data) return;
    let group = this.partial.get(key);
    if (!group) {
      group = { at: Date.now(), type, ts, chunks: new Array(count), received: 0 };
      remember(this.partial, key, group, 32);
    }
    if (group.chunks.length !== count || group.type !== type || group.ts !== ts || group.chunks[index]) return;
    group.chunks[index] = piece;
    if (++group.received !== count) return;
    this.partial.delete(key);
    const bytes = Buffer.concat(group.chunks);
    let text: string | null;
    if (type === "whisper") {
      if (!this.identity || !peer.xpk) return;
      try {
        const secret = whisperKey(this.identity.xkey, peer.xpk);
        text = openWhisper(secret, bytes, [peer.mid, this.mid, id].join(":"));
      } catch {
        return; // 无效密语绝不按房间文本展示，也不回执。
      }
    } else {
      text = bytes.toString("utf8");
    }
    if (!text?.trim() || Buffer.byteLength(text) > MAX_BYTES) return;
    remember(this.seen, key, Date.now(), 2048);
    const generation = this.generation;
    const accepted = this.onPacket({ type, mid: peer.mid, from: { ...peer.profile }, id, ts, text });
    if (accepted !== false && generation === this.generation) {
      this.deliver([this.packet({ type: "receipt", to: peer.mid, id })], [peer]);
    }
  }

  /** 局域网按已发现的地址单播，避免多张网卡的重复广播。互联网每片只发布一次。 */
  private deliver(packets: Buffer[], peers: Peer[]): Set<string> {
    const now = Date.now();
    const delivered = new Set<string>();
    const viaRelay: string[] = [];
    for (const peer of peers) {
      if (this.lan?.status === "ok" && peer.lan && now - peer.lanSeen < ONLINE_MS) {
        for (const packet of packets) this.lan.sendTo(peer.lan, packet);
        delivered.add(peer.mid);
      } else if (this.relay?.status === "ok" && now - peer.internetSeen < ONLINE_MS) {
        viaRelay.push(peer.mid);
      }
    }
    if (this.relay && viaRelay.length) {
      for (const packet of packets) this.relay.broadcast(packet);
      for (const mid of viaRelay) delivered.add(mid);
    }
    return delivered;
  }

  sendChat(chan: "room" | "whisper", text: string, toMid?: string): Delivery {
    if (!this.keys || !this.identity) return { ok: false, error: "请先加入房间" };
    if (chan !== "room" && chan !== "whisper") return { ok: false, error: "请选择房间或密语" };
    if (typeof text !== "string" || !text.trim()) return { ok: false, error: "请输入消息" };
    if (Buffer.byteLength(text) > MAX_BYTES) return { ok: false, error: "消息超过 36 KiB，请缩短文字或压缩图片" };
    const ts = Date.now();
    const id = randomBytes(12).toString("hex");
    let recipients: Peer[];
    let payload: Buffer;
    if (chan === "whisper") {
      const target = toMid && this.peers.get(toMid);
      if (!target || !fresh(target, ts)) return { ok: false, error: "密语对象未在线，请重新选择" };
      if (!target.xpk) return { ok: false, error: "对方未提供密语公钥，未发送" };
      try {
        const secret = whisperKey(this.identity.xkey, target.xpk);
        payload = sealWhisper(secret, text, [this.mid, target.mid, id].join(":"));
      } catch {
        return { ok: false, error: "无法加密密语，未发送" };
      }
      recipients = [target];
    } else {
      if (toMid) return { ok: false, error: "指定收件人时请使用密语" };
      recipients = [...this.peers.values()].filter(p => fresh(p, ts));
      if (!recipients.length) return { ok: false, error: "房内暂无其他在线成员" };
      payload = Buffer.from(text);
    }

    const count = Math.ceil(payload.length / CHUNK);
    // 传输层每 IP 每秒 100 个包，预留心跳、回执和重复包的空间。
    this.load = Math.max(0, this.load - Math.max(0, ts - this.lastSend) * 0.07);
    this.lastSend = ts;
    if (this.load + count > 80) return { ok: false, error: "发送过快，请稍等一秒再试" };
    try {
      const packets: Buffer[] = [];
      for (let index = 0; index < count; ++index) {
        packets.push(this.packet({
          type: chan === "room" ? "chat" : "whisper", ts, id, to: toMid || "", index, count,
          data: payload.subarray(index * CHUNK, (index + 1) * CHUNK).toString("base64"),
        }));
      }
      const waiting = this.deliver(packets, recipients);
      if (!waiting.size) return { ok: false, error: "当前没有可用的连接，请检查网络" };
      this.load += count;
      remember(this.sent, id, { at: ts, waiting }, 512);
      return { ok: true, id };
    } catch {
      return { ok: false, error: "未能将消息完整送入通道，请检查连接" };
    }
  }
}
