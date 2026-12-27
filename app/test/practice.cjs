"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const { _electron }=require("playwright"),{setTimeout:wait}=require("node:timers/promises");
const root=path.resolve(__dirname,"..");
const temp=path.resolve(process.env.STONE_UI_TEMP||"work");
fs.mkdirSync(temp,{recursive:true});
const profile=fs.mkdtempSync(path.join(temp,"demo-"));
const binary=process.env.STONE_EXE;
async function testPractice(){
 const a=await _electron.launch({executablePath:binary||path.join(root,"node_modules/electron/dist/electron.exe"),cwd:root,
  args:[...(binary?[]:[root]),'--loopback-only','--multi','--user-data-dir='+profile],timeout:18000});
 const errors=[];
 console.log("Proof",profile);
 try{
  for(let i=0;i<100&&a.windows().filter(w=>w.url().includes("renderer/")).length<7;i++)await wait(100);
  for(const w of a.windows()){w.setDefaultTimeout(5000);w.on('pageerror',err=>errors.push(err.message))}
  const config=await a.evaluate(({app})=>[app.getVersion(),app.getPath("userData"),process.execPath]);
  console.log("Version and binary",config[0],config[2]);assert.equal(config[0],"0.5.0");assert.equal(config[1],profile);
  const surf=end=>a.windows().find(w=>w.url().endsWith(end));
  const p=surf('mode=main'),gift=surf('surprise.html'),dice=surf('dice.html');
  const snap=async(w,f)=>{await wait(240);await w.screenshot({path:path.join(profile,f+'.png'),omitBackground:true})};
  await p.waitForSelector('#trial');await snap(p,"lobby");
  await p.click("#trial");await p.waitForSelector("#practice-panel");
  await p.waitForFunction(async()=>{const s=await desktop.getState();return s.room.trial&&s.lan==='off'&&s.internet==='off'&&!s.room.code&&s.messages.length===3});
  await gift.waitForSelector('#take');
  await gift.click('#take');
  await p.click("#try-roll");await p.waitForFunction(()=>document.querySelectorAll('.rolled').length===2);
  await p.click('#try-drop');await snap(p,"drop");await p.click('#drop-confirm');
  await dice.waitForSelector('.need');await wait(1100);await snap(dice,"offer");await dice.click('.need');
  await p.waitForFunction(async()=>{const s=await desktop.getState();return s.loot[0].status==='done'&&s.loot[0].winnerMid===s.room.mid});
  await p.locator('.speaker.paladin').first().click({button:"right"});await snap(p,"player");
  await p.locator('#player-menu').getByText('送一件橙装').click();
  await p.waitForSelector('#gifts');await p.hover('[data-gift="boots"]');await snap(p,"picker");
  await p.click('[data-gift="boots"]');
  await p.waitForFunction(async()=> (await desktop.getState()).messages.at(-1)?.gift==='cup');
  await gift.click('#take');
  await p.click('#party-tab');
  await p.keyboard.press('Enter');await p.fill('#draft','这个能分解吗？');await snap(p,'chat');
  await p.press('#draft','Escape');assert(await p.isHidden('#draft'));
  await p.keyboard.press('Enter');assert.equal(await p.inputValue('#draft'),'这个能分解吗？');
  await p.press('#draft','Enter');await p.waitForSelector('#draft',{state:"hidden"});
  await p.click('#leave');await p.waitForSelector('#lobby');
  const clear=await p.evaluate(()=>desktop.getState());assert(!clear.room&&!clear.loot.length&&!clear.messages.length);
  assert.deepEqual(errors,[]);
  console.log("PASS 单人试玩标识与断网状态、模拟好友回礼、右键菜单、双方掷点、独立分配窗、草稿恢复和离开清空");
 }finally{await a.close()}
}
testPractice().catch(e=>{console.error(e.stack);process.exitCode=1});
