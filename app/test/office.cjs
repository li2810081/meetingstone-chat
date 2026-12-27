const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{_electron}=require('playwright'),{setTimeout:wait}=require('timers/promises');
const root=path.resolve(__dirname,'..');
const output=path.resolve(process.env.STONE_UI_TEMP||'work');
fs.mkdirSync(output,{recursive:true});
const base=fs.mkdtempSync(path.join(output,'focus-'));
console.log('PROOF',base);
const errors=[];
const appExe=process.env.STONE_EXE,apps=[];
const port=54000+Math.floor(Math.random()*3000);
const setup=async (i,extra=[])=>{
 const a=await _electron.launch({executablePath:appExe||path.join(root,'node_modules/electron/dist/electron.exe'),cwd:root,
 args:[...(appExe?[]:[root]),...extra,'--multi','--loopback-only',...(i?[]:['--office-blur']),'--test-port='+(port+i),'--test-peers='+(port+1-i),'--user-data-dir='+path.join(base,String(i))],timeout:15000});
 apps.push(a);
 for(let k=0;k<100&&a.windows().filter(w=>w.url().includes('renderer/')).length<7;k++)await wait(100);
 const w=Object.fromEntries(a.windows().map(p=>[p.url().endsWith('echo.html')?'echo':p.url().endsWith('wheel.html')?'wheel':p.url().endsWith('dice.html')?'dice':p.url().endsWith('mark.html')?'mark':p.url().endsWith('surprise.html')?'gift':p.url().split('mode=')[1],p]));
 for(const p of a.windows()){p.setDefaultTimeout(4000);p.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',e.message)})}
 await w.main.waitForSelector('#lobby');
 await w.mark.waitForFunction(()=>!!window.mark);
 return {a,...w};
};
async function focusWork(client){
 return client.a.evaluate(async ({BrowserWindow,app})=>{
  const w=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='模拟工作区')||new BrowserWindow({show:false,title:'模拟工作区',width:460,height:250,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  if(!w.webContents.getURL())await w.loadURL('data:text/html;charset=utf8,<title>模拟工作区</title><input autofocus>');
  w.show();w.focus();w.webContents.focus();return [app.isReady(),w.isFocused()];
 });
}
const visible=async client=>client.a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().filter(x=>x.isVisible()&&x.webContents.getURL().includes("renderer/")).map(x=>x.webContents.getURL().split('renderer/')[1]).sort());
const expectVisible=async(client,v)=>{
 for(let i=0;i<40;i++){if((await visible(client)).join(',')===v)return;await wait(70)}
 assert.deepEqual(await visible(client),v.split(","));
};
async function shot(p,label){
 await p.evaluate(()=>document.fonts.ready);await wait(180);
 await p.screenshot({path:path.join(base,label+'.png'),omitBackground:true});
}
async function send(p,t){
 if(await p.isHidden('#draft'))await p.keyboard.press('Enter');await p.fill('#draft',t);await p.press('#draft','Enter');await p.waitForFunction(()=>!document.getElementById('draft').value);await wait(120);
}
async function run(){
 const A=await setup(0),p=A.main;
 await shot(p,'office-login');
 await p.click('#demo');
 await A.gift.locator('#item').filter({hasText:'领导的临时需求'}).waitFor();
 await A.gift.mouse.move(1,1);await wait(680);await shot(A.gift,'legend');
 await A.gift.hover('#take');await A.gift.waitForFunction(()=>innerWidth>=675);await A.gift.mouse.move(155,75);
 await A.gift.waitForSelector('#details .gear-tip');await shot(A.gift,'legend-detail');
 assert.equal(await p.evaluate(async()=>(await desktop.getState()).messages.length),0);
 assert(await A.gift.isVisible('#details .gear-tip'));
 await A.gift.click('#take');await expectVisible(A,'index.html?mode=main');
 console.log('PASS preview, hover gear tooltip and dismissal');
 await p.click('#join');await shot(p,'office-join');
 await p.click('#create');await p.fill('#name','小北');await p.click('#go');await p.waitForSelector('#room');
 await shot(p,'office-room');
 const code=await p.evaluate(async()=> (await desktop.getState()).room.code);
 assert.equal(await A.mark.evaluate(()=>typeof desktop),'undefined');
 console.log('work focus',await focusWork(A));
 const B=await setup(1),q=B.main;
 await expectVisible(A,'mark.html');
 await shot(A.mark,'office-idle');
 await q.click('#join');await q.fill('#name','秋林');await q.selectOption('#class-pick','paladin');
 await q.fill('#code',code);await q.click('#go');await q.waitForSelector('#room');
 await q.waitForFunction(async()=> (await desktop.getState()).peers.length===1);
 await focusWork(A);
 const silent=async text=>{assert.ok((await q.evaluate(text=>desktop.send({text,toMid:""}),text)).ok)};
 await silent('法师在吗？来个门！');await silent('向大家挥了挥手。');
 await A.mark.waitForFunction(()=>document.getElementById('count').textContent==='2');
 assert.deepEqual((await A.mark.evaluate(async()=>Object.keys(await mark.getState()))).sort(),['hotkey','unread']);
 assert.ok(await A.a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.getTitle()==='模拟工作区'&&w.isFocused())),'角标不应抢走焦点');
 await shot(A.mark,'office-unread');
 console.log('PASS blur then mark and new text, 2 unread, focus stays on other window, restricted bridge');
 await q.evaluate(()=>document.querySelector('#pick-prank').click());
 await q.evaluate(()=>document.querySelector('[data-gift="watch"]').click());
 await A.gift.waitForFunction(()=>document.querySelector('#item').textContent.includes('永不加班'));
 assert.ok((await visible(A)).includes('surprise.html'));
 assert.equal(await A.gift.evaluate(()=>typeof desktop),'undefined');
 assert.ok(await A.a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.getTitle()==='模拟工作区'&&w.isFocused())),'掉落不应抢走焦点');
 await A.gift.mouse.move(1,1);await wait(800);await shot(A.gift,'office-gift');
 await A.gift.hover('#take');await A.gift.waitForFunction(()=>innerWidth>=675);await A.gift.mouse.move(155,75);
 await wait(4850);assert((await visible(A)).includes('surprise.html'));
 assert.ok(await A.a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.getTitle()==='模拟工作区'&&w.isFocused())),'悬停不能抢焦点');
 await A.gift.mouse.move(2,2);
 await wait(5100);await expectVisible(A,'echo.html,mark.html');
 await q.evaluate(()=>document.querySelector('#prank').click());await wait(220);
 assert.equal(await A.mark.evaluate(async()=> (await mark.getState()).unread),4);
 await expectVisible(A,'echo.html,mark.html');
 console.log('PASS gift without stealing focus, hover pauses fade, second gift silent');
 await A.mark.click('#open');await expectVisible(A,'index.html?mode=overlay');
 await send(A.overlay,'来了。今晚还是老时间？');
 await q.evaluate(()=>desktop.send({text:'八点集合，来晚的人请奶茶。',toMid:''}));
 await send(A.overlay,'/roll');await send(A.overlay,'/cheer');
 await A.overlay.mouse.move(140,39);await wait(250);await shot(A.overlay,'office-chat');
 await A.overlay.keyboard.press('r');
 await A.overlay.waitForFunction(async()=>!!(await desktop.getState()).target);
 await A.overlay.fill('#draft','这个能分解吗？');await shot(A.overlay,'office-input');
 await A.overlay.press('#draft','Enter');
 await q.waitForFunction(async()=>(await desktop.getState()).messages.some(m=>m.text==='这个能分解吗？'&&m.private));
 await A.overlay.click('#party-tab');
 await A.overlay.locator('.gift-line .loot-link').first().click({modifiers:['Shift']});
 assert((await A.overlay.inputValue('#draft')).startsWith('['));
 await A.overlay.press('#draft','Enter');await q.locator('.bubble .loot-link').waitFor();
 await A.overlay.waitForSelector('#draft',{state:'hidden'});
 console.log('PASS R replies privately, Shift-click shares an item link');
 await A.overlay.keyboard.press('Escape');await expectVisible(A,'echo.html,mark.html');
 assert.equal(await A.mark.evaluate(async()=> (await mark.getState()).unread),0);
 await A.mark.click('#open');await expectVisible(A,'index.html?mode=overlay');
 await A.overlay.click('#expand');await expectVisible(A,'index.html?mode=main');
 await shot(p,'office-main');
 await p.click('#tools-menu');await shot(p,'chat-menu');await p.click('#drop');await shot(p,'loot-pick');await p.click('#drop-confirm');
 await B.dice.waitForSelector('.greed');await A.dice.waitForSelector('.need');
 await A.dice.mouse.move(1,1);await shot(A.dice,'loot-start');
 await A.dice.hover('.equipment');await A.dice.waitForFunction(()=>innerWidth>=638);await shot(A.dice,'loot-gear');
 await B.dice.click('.greed');
 await p.waitForFunction(async()=> (await desktop.getState()).loot.at(-1)?.members.some(m=>m.choice==='greed'));
 await A.dice.click('.need');
 await q.waitForFunction(async()=> (await desktop.getState()).loot.at(-1)?.status==='done');
 const qstate=await q.evaluate(()=>desktop.getState()),pstate=await p.evaluate(()=>desktop.getState());
 assert.equal(qstate.loot[0].winnerMid,pstate.room.mid);assert.equal(pstate.loot[0].winnerMid,pstate.room.mid);
 await p.click('.loot-entry .loot-link');await shot(p,'loot-end');await p.click('#item-close');
 await p.click('#loot-tab');await shot(p,'loot-log');await p.click('#party-tab');
 console.log("PASS synchronized party loot, need beats greed");
 await p.click('#quiet');await p.waitForFunction(async()=>(await desktop.getState()).quiet);
 await q.evaluate(()=>desktop.surprise({icon:'order',toMid:''}));
 await p.waitForFunction(async()=>(await desktop.getState()).messages.at(-1)?.gift==='order');
 await expectVisible(A,'index.html?mode=main');
 await q.evaluate(()=>desktop.drop({icon:'ring',name:'早退指环',description:'少开半个小时的会。'}));
 await p.locator('.loot-entry').nth(1).waitFor();await expectVisible(A,'index.html?mode=main');
 await p.locator('.loot-entry').nth(1).locator('.loot-link').click();
 await p.click('#item-content .pass');await p.click('#item-close');
 await B.dice.click('.pass');await p.waitForFunction(async()=> (await desktop.getState()).loot.at(-1)?.status==='done');
 await p.click('#quiet');await p.waitForFunction(async()=>!(await desktop.getState()).quiet);
 console.log("PASS quiet suppresses both kinds, voting in log, all pass");
 await p.click('#work');await expectVisible(A,'mark.html');
 await A.mark.click('#open');await expectVisible(A,'index.html?mode=overlay');
 await focusWork(A);
 await expectVisible(A,'mark.html');
 console.log('PASS focus, open marker, reply, Esc, restore, return to work, blur hides overlay');
 await send(q,'/w 小北 记得带上次的蛋糕。');
 await A.mark.waitForFunction(()=>document.getElementById('count').textContent==='1');
 await A.mark.click('#open');await expectVisible(A,'index.html?mode=overlay');
 await A.overlay.click('#whisper-tab');await A.overlay.locator('#choices button').first().click();
 await A.overlay.getByText('记得带上次的蛋糕。').waitFor();await send(A.overlay,'/r 收到，交给我。');
 await shot(A.overlay,'office-dm');
 await A.overlay.click('#tools-menu');await A.overlay.click('#pick-prank');
 await A.overlay.click('[data-gift="scroll"]');
 await q.waitForFunction(async()=> (await desktop.getState()).messages.at(-1).gift==='scroll');
 await q.locator('.gift-line .loot-link').last().click();
 await q.click('#item-content .primary');
 await A.overlay.waitForFunction(async()=>{const last=(await desktop.getState()).messages.at(-1);return last?.private&&!last.self&&!!last.gift});
 console.log('PASS a private gift and returning another gift');
 await A.gift.evaluate(()=>surprise.hide());await p.evaluate(()=>desktop.openOverlay());
 await expectVisible(A,'index.html?mode=overlay');
 await A.overlay.keyboard.press('Escape');await expectVisible(A,'echo.html,mark.html');
 assert.equal(await A.mark.evaluate(async()=> (await mark.getState()).unread),0);
 console.log('PASS unread private session, whisper switch, /r and re-hide');
 await A.mark.click('#open',{button:'right'});await wait(160);assert.deepEqual(await visible(A),[]);
 await A.a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='模拟工作区')?.destroy());await A.a.close();await B.a.close();
 const C=await setup(0);
 assert.ok(await C.main.evaluate(async()=>{const s=await desktop.getState();return !s.room&&!s.messages.length&&!document.querySelector('#code').value&&!document.querySelector('#name').value}));
 await C.a.close();let n=0;
 for(const file of fs.readdirSync(base,{recursive:true})){
  const f=path.join(base,file);if(file.endsWith('.png')||!fs.statSync(f).isFile())continue;n++;
  const buf=fs.readFileSync(f);
  for(const t of [code,code.replaceAll('-',''),'记得带上次的蛋糕','八点集合，来晚的人请奶茶。','收到，交给我。'])for(const enc of ['utf8','utf16le'])assert(!buf.includes(Buffer.from(t,enc)),file);
 }
 assert.deepEqual(errors,[]);console.log('PASS hide marker, restart, clean temporary profile text scan',n);
}
async function cleanup(){for(const a of apps)try{if(a.process().exitCode===null)await a.close()}catch{}}
module.exports={setup,focusWork,visible,expectVisible,shot,send,cleanup,base,errors};
if(require.main===module)run().catch(e=>{console.log(e.stack);process.exitCode=1}).finally(cleanup);
