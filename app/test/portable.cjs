"use strict";
// Smoke test for our own Windows portable launcher, using an isolated temporary profile.
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fileURLToPath}=require('node:url');
const {setTimeout:delay}=require('node:timers/promises');
const sha=p=>require('node:crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex');
async function verify(){
 const portable=path.resolve(process.argv[2]),expected=path.resolve(process.argv[3]);
 const root=path.resolve(process.env.STONE_UI_TEMP||'work');
 fs.mkdirSync(root,{recursive:true});
 const dir=fs.mkdtempSync(path.join(root,'portable-'));
 const args=['--loopback-only','--multi','--remote-debugging-port=0','--user-data-dir='+dir];
 console.log("Portable",portable,sha(portable));
 const app=spawn(portable,args,{cwd:dir,windowsHide:true,stdio:'ignore'});
 const done=new Promise(resolve=>app.on('exit',resolve));
 let browser,main;
 try{
  const file=path.join(dir,'DevToolsActivePort');
  for(let i=0;i<240&&!fs.existsSync(file)&&app.exitCode===null;i++)await delay(125);
  const [port,endpoint]=fs.readFileSync(file,'utf8').trim().split(/\r?\n/);
  browser=await chromium.connectOverCDP('ws://127.0.0.1:'+port+endpoint,{timeout:6000});
  const find=name=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().endsWith(name));
  for(let i=0;i<120&&!find('mode=main');i++)await delay(100);
  main=find('mode=main');main.setDefaultTimeout(7000);
  const asar=path.resolve(path.dirname(fileURLToPath(main.url())),'..');
  console.log("Runtime",asar,sha(asar));assert.equal(sha(asar),sha(expected));
  assert.equal(sha(path.join(path.dirname(asar),"WheelRelease.exe")),sha(path.join(path.dirname(expected),"WheelRelease.exe")));
  await main.waitForSelector('#trial');
  assert.equal(await main.locator('#menu kbd').last().innerText(),'0.5.0');
  await main.click('#trial');
  await main.waitForFunction(async()=>{const s=await desktop.getState();return s.room?.trial&&s.messages.some(m=>m.gift==='order')});
  const gift=find('surprise.html');
  await gift.waitForSelector('#take',{timeout:3500});await gift.click('#take');
  await main.click('#tools-menu');await main.click('#forge-open');
  await main.fill('#forge-name','便携版测试盾');await main.click('[data-icon-id="tank"]');
  await main.click('#forge-save');await main.waitForFunction(async()=>!!(await desktop.getState()).custom.order);
  await main.click('#forge-close');await main.click('#work');
  const mark=find("mark.html"),wheel=find("wheel.html");
  await mark.click("#wheel");await wheel.waitForSelector('#wheel[data-mode="click"]');
  assert.equal(await wheel.innerText('[data-id="order"] .label'),"便携版测试盾");
  await wheel.mouse.click(394,254);
  await main.waitForFunction(async()=> (await desktop.getState()).messages.some(m=>m.self&&m.private&&m.text.startsWith("掷出了")));
  await main.evaluate(()=>desktop.openMain());
  console.log("PASS runtime helper, forge, desktop wheel and private roll");
  await main.click('#try-drop');await main.click('#drop-confirm');
  const dice=find('dice.html');await dice.click('.need',{timeout:4000});
  await main.waitForFunction(async()=>{const s=await desktop.getState();return s.loot[0].winnerMid===s.room.mid});
  await main.click('#leave');await main.waitForSelector('#lobby');
  console.log("PASS portable version, same loaded asar, offline gift, roll won, leave");
 }finally{
  if(main)await main.evaluate(()=>desktop.quit()).catch(()=>{});
  if(browser)await browser.close().catch(()=>{});
  const exit=await Promise.race([done,delay(5000).then(()=>null)]);
  console.log('launcher exit',exit);
  if(exit===null)app.unref();
 }
}
verify().catch(e=>{console.error(e.message);process.exitCode=1});
