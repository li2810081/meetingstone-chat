"use strict";

// npm run build && node test/ui.cjs
// Set STONE_EXE to the unpacked application (not the installer) for a release check.
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { _electron: electron } = require("playwright");

const root = path.resolve(__dirname, "..");
const binary = process.env.STONE_EXE && path.resolve(process.env.STONE_EXE);
const names = ["青石", "白帆", "远山"];
const errors = [];
const instances = [];
const state = page => page.evaluate(() => window.desktop.getState());
const participant = (page, name) => page.locator("#people .who:not(:has(.status.off))").filter({ hasText: name });
const bubble = (page, text) => page.locator("#messages .bubble").filter({ hasText: text });

async function until(check, message, limit = 15000) {
  const end = Date.now() + limit;
  do {
    const result = await check();
    if (result) return result;
    await delay(60);
  } while (Date.now() < end);
  assert.fail(message);
}

async function reservePorts() {
  const sockets = names.map(() => dgram.createSocket("udp4"));
  try {
    return await Promise.all(sockets.map(async socket => {
      socket.bind(0, "127.0.0.1");
      await once(socket, "listening");
      return socket.address().port;
    }));
  } finally {
    await Promise.all(sockets.map(s => new Promise(resolve => s.close(resolve))));
  }
}

async function launch(base, ports, index) {
  const userData = path.join(base, String(index));
  const app = await electron.launch({
    executablePath: binary || require("electron"),
    cwd: root, timeout: 30000,
    args: [
      ...(binary ? [] : [root]), "--multi", "--loopback-only", "--user-data-dir=" + userData,
      "--test-port=" + ports[index], "--test-peers=" + ports.filter(p => p !== ports[index]).join(","),
    ],
  });
  instances.push(app);
  const isolated = await app.evaluate(({ app }) => ({
    loopback: process.argv.includes("--loopback-only"), profile: app.getPath("userData"),
  }));
  assert.ok(isolated.loopback && path.resolve(isolated.profile) === userData, "测试未处于本机隔离模式");
  async function windowFor(mode) {
    const page = await until(() => app.windows().find(w => w.url().endsWith("?mode=" + mode)), mode + " 窗口未打开");
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.waitForFunction(() => !!window.desktop);
    return page;
  }
  const main = await windowFor("main");
  const overlay = await windowFor("overlay");
  await main.locator("#lobby").waitFor();
  return { app, main, overlay, name: names[index] };
}

async function enter({ main, name }, code) {
  if (code) {
    await main.locator("#join").click();
    await main.locator("#code").fill(code);
  } else {
    assert.equal(await main.locator("#create").getAttribute("aria-pressed"), "true");
  }
  assert.equal(await main.locator("#relay").isChecked(), false);
  await main.locator("#name").fill(name);
  await main.locator("#go").click();
  await main.locator("#room").waitFor().catch(async error => {
    console.error("进房提示", await main.locator("#entry-error").textContent(), errors);
    throw error;
  });
  const now = await state(main);
  assert.equal(now.room.name, name);
  assert.equal(now.internet, "off");
  assert.equal(now.room.internet, false);
  assert.match(now.room.code, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  if (code) assert.equal(now.room.code, code);
  return now.room.code;
}

async function connected(users) {
  for (const { main, name } of users) {
    const others = names.filter(n => n !== name);
    await until(async () => {
      const { peers } = await state(main);
      return peers.length === others.length && others.every(n => peers.some(p => p.name === n));
    }, name + " 未找到另外两端");
    for (const n of others) await participant(main, n).waitFor();
  }
}

async function whisper(page, name) {
  const mid = (await state(page)).peers.find(peer => peer.name === name)?.mid;
  assert.ok(mid);
  await participant(page, name).click();
  await until(async () => (await state(page)).target === mid, "尚未切换到私聊");
  await page.locator("#back").waitFor();
  return mid;
}

async function compose(page){
  if(await page.locator("#draft").isHidden())await page.keyboard.press("Enter");
  await page.locator("#draft").waitFor();
}
async function send(page, text, count, toMid = "") {
  await compose(page);
  await page.locator("#draft").fill(text);
  await page.locator("#draft").press("Enter");
  await bubble(page, text).waitFor();
  const message = await until(async () => (await state(page)).messages.find(
    m => m.text === text && m.self && m.recipients === count
  ), "未收到预期的 " + count + " 个回执");
  assert.equal(message.private, !!toMid);
  assert.equal(message.toMid || "", toMid);
  const ack=page.locator("#messages .message.self").filter({hasText:text});
  await until(async()=>(await ack.getAttribute("data-receipt"))===(toMid?"已送达":"已送达 "+count+" 人"),"回执未显示");
  assert.equal(await page.locator("#draft").inputValue(), "");
}

async function confirm(page, selector) {
  await page.locator(selector).click();
  await page.locator("#ok").click();
  await page.locator("#dialog").waitFor({ state: "hidden" });
}

async function empty({ main, overlay }, left) {
  for (const page of [main, overlay]) {
    const now = await state(page);
    assert.equal(!now.room, left);
    assert.equal(now.target, "");
    assert.equal(now.messages.length, 0);
    await until(async () => !(await page.locator("#messages .bubble").count()) &&
      !(await page.locator("#draft").inputValue()), "清空或退房后窗口仍留有消息或草稿");
  }
}

async function exercise([a, b, c]) {
  const code = await enter(a);
  await enter(b, code);
  await enter(c, code);
  await connected([a, b, c]);
  console.log("PASS 三个独立客户端创建、加入同一房间，均未启用中继");

  const group = "集合完毕 <b>这行按原文显示</b>";
  await send(a.main, group, 2);
  for (const { main } of [b, c]) {
    await bubble(main, group).waitFor();
    assert.equal((await state(main)).messages[0].private, false);
  }
  console.log("PASS 房间消息有两端回执，双方均看到原文");

  const toB = await whisper(a.main, b.name);
  const secret = "只给白帆的消息";
  await send(a.main, secret, 1, toB);
  await whisper(b.main, a.name);
  await bubble(b.main, secret).waitFor();
  assert.equal(await bubble(b.main, group).count(), 0);
  await a.main.bringToFront();
  await a.main.locator("#float").click();
  await until(() => a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(
    w => w.webContents.getURL().endsWith("?mode=overlay") && w.isVisible()
  )), "悬浮窗未弹出");
  await bubble(a.overlay, secret).waitFor();
  const floated = "这条从悬浮窗发送";
  await send(a.overlay, floated, 1, toB);
  await bubble(a.main, floated).waitFor();
  await bubble(b.main, floated).waitFor();
  await a.overlay.locator("#expand").click();
  await a.main.locator("#file").setInputFiles(path.join(root, "renderer", "assets", "nf-portrait-badge.png"));
  await a.main.locator("#preview img").waitFor();
  await a.main.locator("#draft").press("Enter");
  const image = b.main.locator("#messages .attachment");
  await image.waitFor();
  assert.ok(await image.evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
  await image.click();
  await b.main.locator("#photo-view img").waitFor();
  await b.main.locator("#dismiss").click();
  await until(async () => (await state(a.main)).messages.some(m =>
    m.text.startsWith("data:image/webp;base64,") && m.private && m.toMid === toB && m.recipients === 1
  ), "私聊图片未收到回执");
  assert.deepEqual((await state(c.main)).messages.map(m => m.text), [group]);
  assert.equal(await c.main.locator("#messages .bubble").count(), 1);
  console.log("PASS 主窗口和悬浮窗同步，私聊文字和图片只到指定客户端，收到图片后可打开");

  await compose(a.main);await a.main.locator("#draft").fill("清空前的私聊草稿");
  await confirm(a.main, "#clear");
  await empty(a, false);
  assert.equal((await state(b.main)).messages.length, 4, "清空不应影响别人的记录");
  assert.equal(await whisper(a.main, b.name), toB);
  assert.equal(await a.main.locator("#draft").inputValue(), "");
  await send(a.main, "再见", 1, toB);
  console.log("PASS 清空后两个窗口均无记录，重新选中私聊也没有旧草稿");

  await compose(b.main);await b.main.locator("#draft").fill("退房前的私聊草稿");
  await confirm(b.main, "#leave");
  await b.main.locator("#lobby").waitFor();
  await empty(b, true);
  await until(async () => !(await state(a.main)).peers.some(p => p.mid === toB), "发件端未发现收件人下线");
  assert.equal((await state(a.main)).target, toB, "离线后不可自动切换到群聊");
  const stale = { toMid: toB, text: "绝不能转发到房间" };
  await compose(a.main);
  if (await a.main.locator("#draft").isEditable()) {
    await a.main.locator("#draft").fill(stale.text);
    await a.main.locator("#draft").press("Enter");
  }
  const rejected = await a.main.evaluate(payload => window.desktop.send(payload), stale);
  assert.equal(rejected.ok, false);
  await enter(b, code);
  await connected([a, b, c]);
  await empty(b, false);
  await whisper(b.main, a.name);
  assert.equal(await b.main.locator("#draft").inputValue(), "");
  assert.notEqual((await state(a.main)).peers.find(p => p.name === b.name).mid, toB);
  assert.equal((await a.main.evaluate(payload => window.desktop.send(payload), stale)).ok, false);
  await send(c.main, "重新会合", 2);
  assert.deepEqual((await state(c.main)).messages.map(m => m.text), [group, "重新会合"]);
  assert.deepEqual((await state(b.main)).messages.map(m => m.text), ["重新会合"]);
  assert.deepEqual((await state(a.main)).messages.map(m => m.text), ["再见", "重新会合"]);
  assert.deepEqual(errors, []);
  console.log("PASS 退房及重新加入不恢复旧草稿，离线私聊未误发到群聊或同名新身份");
}

async function exerciseCommands([a, b, c]) {
  const jobs = [
    [a, "paladin", "rgb(245, 140, 186)"],
    [b, "hunter", "rgb(171, 212, 115)"],
    [c, "mage", "rgb(105, 204, 240)"],
  ];
  const color = locator => locator.evaluate(el => getComputedStyle(el).color);
  let code;
  for (const [user, job] of jobs) {
    await confirm(user.main, "#leave");
    await user.main.locator("#lobby").waitFor();
    await user.main.locator("#class-pick").selectOption(job);
    code = await enter(user, code);
    assert.equal((await state(user.main)).room.cls, job);
  }
  await connected([a, b, c]);
  for (const [user, job, expected] of jobs) {
    for (const { main } of [a, b, c]) {
      const row = main === user.main ? main.locator("#people .me") : participant(main, user.name);
      assert.equal(await color(row.locator(".person-name." + job)), expected);
    }
  }
  console.log("PASS 三人自主选择职业，成员列表的自己和队友均显示正确职业色");

  async function command(user, line, recipient) {
    const page = user.main;
    const before = (await state(page)).messages.length;
    await compose(page);await page.locator("#draft").fill(line);
    await page.locator("#draft").press("Enter");
    const item = await until(async () => {
      const m = (await state(page)).messages[before];
      return m?.self && m.recipients === (recipient ? 1 : 2) && m;
    }, line + " 未按目标频道发出并收到回执");
    assert.equal(item.private, !!recipient);
    assert.equal(item.toName, recipient?.name);
    assert.equal(await page.locator("#draft").inputValue(), "");
    return item.text;
  }

  const wave = await command(a, "/wave");
  assert.equal(wave, "向大家挥了挥手。");
  const roll = await command(b, "/roll");
  assert.match(roll, /^掷出了 (?:[1-9][0-9]?|100) 点（1–100）$/);
  for (const { main } of [a, b, c]) {
    for (const text of [wave, roll]) {
      const row = main.locator(text===wave?"#messages .message.emote":"#messages .message.rolled").filter({ hasText: text });
      await row.waitFor();
    }
  }
  console.log("PASS /wave 与 /roll 显示为动作，三端点数一致且为 1 到 100");

  const ask = "桥头集合吗？";
  const answer = "收到，马上到";
  assert.equal(await command(a, "/w " + b.name + " " + ask, b), ask);
  assert.equal((await state(b.main)).target, "");
  await b.main.locator("#messages .is-whisper").filter({hasText:ask}).waitFor();
  assert.equal(await bubble(c.main,ask).count(),0,"综合视图不展示别人的密语");
  assert.equal(await command(b, "/r " + answer, a), answer);
  for (const { main } of [a, b]) {
    await bubble(main, ask).waitFor();
    await bubble(main, answer).waitFor();
    assert.equal(await main.locator("#messages .bubble").count(), 2);
    for (const [text, expected] of [[ask, jobs[0][2]], [answer, jobs[1][2]]]) {
      const speaker = main.locator("#messages .message").filter({ hasText: text }).locator(".speaker");
      const other=main===a.main?jobs[1][2]:jobs[0][2];
      assert.equal(await color(speaker),other,"密语中显示的对方昵称与职业一致");
      assert.equal(await color(speaker.locator("..").locator("..").locator("..")), "rgb(255, 128, 255)");
    }
  }
  assert.deepEqual((await state(c.main)).messages.map(m => m.text), [wave, roll]);
  assert.deepEqual(errors, []);
  const aId=(await state(a.main)).room.mid;
  const bId=(await state(b.main)).room.mid;
  await c.main.keyboard.press("Enter");
  await c.main.fill("#draft","草稿甲");
  await c.main.press("#draft","Escape");
  assert.equal((await c.main.evaluate(()=>desktop.surprise({icon:"watch",toMid:""}))).ok,false);
  await whisper(c.main,a.name);
  await c.main.fill("#draft","留给青石");await c.main.press("#draft","Tab");
  await until(async()=>(await state(c.main)).target===bId,"Tab 没有切换到白帆");
  assert.equal(await c.main.inputValue("#draft"),"");
  await c.main.press("#draft","Tab");
  await until(async()=>(await state(c.main)).target===aId,"Tab 没有切回青石");
  assert.equal(await c.main.inputValue("#draft"),"留给青石");
  assert.ok((await c.main.evaluate(toMid=>desktop.surprise({toMid,icon:"order"}),aId)).ok);
  await until(async()=>(await state(a.main)).messages.at(-1).gift==="order","未收到定向礼物");
  assert.equal((await state(b.main)).messages.some(m=>m.gift),false);
  await c.main.click("#party-tab");
  await until(async()=>(await c.main.inputValue("#draft"))==="草稿甲","综合草稿错位");
  console.log("PASS 多人房间拒绝无目标送礼，定向掉落仅一人收到，Tab 切换密语且各窗口草稿分开");
  console.log("PASS /w 按昵称切入密语，/r 从小队频道回复最近的密语，两条消息均未发给第三人");
}

async function run() {
  const work = path.resolve(process.env.STONE_UI_TEMP || "work");
  fs.mkdirSync(work, { recursive: true });
  const base = fs.mkdtempSync(path.join(work, "stone-ui-"));
  try {
    const ports = await reservePorts();
    const users = [];
    for (const index of names.keys()) users.push(await launch(base, ports, index));
    await exercise(users);
    await exerciseCommands(users);
  } finally {
    await Promise.all(instances.map(app => app.close()));
    if (path.dirname(base) === work && path.basename(base).startsWith("stone-ui-")) {
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
