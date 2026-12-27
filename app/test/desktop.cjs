"use strict";
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {setTimeout:wait}=require("node:timers/promises");
const {setup,focusWork,visible,expectVisible,shot,cleanup,errors}=require("./office.cjs");
const actualTime=process.argv.includes("--realtime");
const keyFrame=async w=>w.a.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(x=>x.getTitle()==="模拟工作区")?.isFocused());
const state=p=>p.evaluate(()=>desktop.getState());
async function inspectPassive(A){
 const style=await A.a.evaluate(({BrowserWindow})=>{
   const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith("/echo.html"));
   return {handle:win.getNativeWindowHandle().readBigUInt64LE().toString(),focusable:win.isFocusable(),focused:win.isFocused()};
 });
 assert.equal(style.focusable,false);assert.equal(style.focused,false);
 if(process.platform==="win32"){
  const script="Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class EchoProbe{[DllImport(\"user32.dll\",EntryPoint=\"GetWindowLongW\")]public static extern int Style(IntPtr window,int index);}';[EchoProbe]::Style([IntPtr][long]$env:PROBE_HWND,-20)";
  const exStyle=Number(execFileSync("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command",script],{windowsHide:true,encoding:"utf8",env:{...process.env,PROBE_HWND:style.handle}}).trim());
  console.log("Native echo style",exStyle.toString(16));
  assert(exStyle&0x20,"Windows 文本窗口缺少 WS_EX_TRANSPARENT");
  assert(exStyle&0x80000,"Windows 文本窗口缺少 WS_EX_LAYERED");
 }
}
async function run(){
 const A=await setup(0,actualTime?[]:["--test-fade-ms=7800"]),p=A.main;
 await p.fill('#name','小北');await p.click('#go');await p.waitForSelector('#room');
 const code=(await state(p)).room.code;
 const B=await setup(1),q=B.main;
 await q.click('#join');await q.fill('#name','秋林');await q.selectOption('#class-pick','paladin');
 await q.fill('#code',code);await q.click('#go');await q.waitForSelector('#room');
 await p.waitForFunction(async()=> (await desktop.getState()).peers.length===1);
 // Focus transfer alone need not emit blur when the first client was already in
 // the background. Use its normal collapse control before opening the work area.
 await p.evaluate(()=>document.getElementById("work").click());
 await expectVisible(A,"mark.html");
 await focusWork(A);await expectVisible(A,'mark.html');
 const send=async text=>{assert((await q.evaluate(text=>desktop.send({text,toMid:""}),text)).ok)};
 await send('下班前的最后一个 BOSS，开不开？');
 await A.echo.waitForSelector('.message');
 assert.equal(await A.echo.evaluate(()=>typeof desktop),"undefined");
 assert.equal(await A.echo.evaluate(async()=>Object.hasOwn((await echo.getState()).room,"code")),false);
 await inspectPassive(A);
 assert(await keyFrame(A));
 if(actualTime)await shot(A.echo,"realtime-echo");
 console.log("PASS 客户端收起后新消息只浮文字，原生窗口鼠标穿透，无输入焦点，不提供房间码");
 if(!actualTime){
  // Set a deterministic test cursor within this test process only. OS cursor never moves.
  await A.a.evaluate(({screen})=>{
   const area=screen.getPrimaryDisplay().workArea;
   globalThis.testOrigin={x:Math.round(area.x+area.width/2),y:Math.round(area.y+area.height/2)};
   globalThis.testPoint=globalThis.testOrigin;
   screen.getCursorScreenPoint=()=>globalThis.testPoint;
  });
  const move=async(dx,dy)=>A.a.evaluate((_,{dx,dy})=>{const o=globalThis.testOrigin;globalThis.testPoint={x:o.x+dx,y:o.y+dy}},{dx,dy});
  const open=async()=>{
   await move(0,0);
   await A.mark.click('#wheel');
   await A.wheel.waitForSelector('#wheel[data-mode="click"]');
   assert(!(await visible(A)).some(x=>x.includes("index.html")));
   assert(await keyFrame(A));
  };
  await open();await shot(A.wheel,"wheel");
  await move(0,-142);await A.wheel.waitForSelector('#wheel[data-index="0"]');
  assert.equal(await A.wheel.innerText("#target"),"秋林");
  await shot(A.wheel,"wheel-gift");await A.wheel.mouse.click(254,112);
  await B.gift.waitForSelector("#take");await B.gift.mouse.move(2,2);
  await q.waitForFunction(async()=> (await desktop.getState()).messages.at(-1)?.gift==="order");
  assert((await state(q)).messages.at(-1).private);
  await shot(A.wheel,"wheel-result");await shot(B.gift,"wheel-arrival");
  assert(await keyFrame(A));
  await open();await move(140,0);await A.wheel.waitForSelector('#wheel[data-index="2"]');
  await shot(A.wheel,"wheel-roll");
  await A.wheel.mouse.click(394,254);
  await q.waitForFunction(async()=> (await desktop.getState()).messages.at(-1)?.text.startsWith("掷出了"));
  const roll=(await state(q)).messages.at(-1);assert(roll.private);
  assert.equal(roll.text,(await state(p)).messages.at(-1).text);
  await send("收到！点数低的去拿咖啡。");
  await A.echo.getByText(/去拿咖啡/).waitFor();
  await shot(A.echo,"echo-talk");
  const size=(await state(q)).messages.length;
  await open();await A.wheel.mouse.click(254,254);await wait(130);
  assert(!(await visible(A)).includes("wheel.html"));assert.equal((await state(q)).messages.length,size);
  await open();await A.wheel.mouse.click(254,399);
  await A.wheel.waitForSelector('#wheel[data-mode="friend"]');await shot(A.wheel,"wheel-friend");
  await A.wheel.mouse.click(254,113);await A.wheel.waitForSelector("#result");
  await open();await A.wheel.mouse.click(355,355);
  await B.dice.waitForSelector(".need");await A.dice.waitForSelector(".greed");
  await B.dice.click(".need");await A.dice.click(".greed");
  await p.waitForFunction(async()=> (await desktop.getState()).loot.at(-1)?.status==='done');
  assert.equal((await state(p)).loot.at(-1).winnerMid,(await state(q)).room.mid);
  assert.equal((await state(p)).target,"");assert(await keyFrame(A));
  await shot(A.echo,"echo-loot");
  assert(!(await visible(A)).some(x=>x.includes("index.html")));
  console.log("PASS 桌面轮盘单击、取消、选择好友、橙装送达、定向掷骰、小队分配与结算，全程不打开聊天框");
 }
 const {until,fadeMs}=await A.echo.evaluate(()=>echo.getState());
 const start=until-fadeMs;
 if(actualTime)assert.equal(fadeMs,120000);
 // Observe the whole transition rather than relying on a single compositor frame.
 await wait(Math.max(0,until-Date.now()-2300));
 const samples=[];
 let captured=false;
 while(Date.now()<until-90){
  const sample=await A.echo.evaluate(deadline=>{
   const feed=document.getElementById("messages");
   const anim=feed.getAnimations()[0];
   return {left:deadline-Date.now(),opacity:Number(getComputedStyle(feed).opacity),
    visibility:document.visibilityState,clock:Math.round(anim?.currentTime||0),state:anim?.playState};
  },until);
  samples.push(sample);
  if(actualTime&&!captured&&sample.left>450&&sample.opacity>0&&sample.opacity<0.8){
   await shot(A.echo,"realtime-fade");captured=true;
  }
  await wait(115);
 }
 console.log("fade samples",JSON.stringify(samples));
 const fading=samples.filter(s=>s.opacity>0&&s.opacity<1);
 assert(fading.length>=2 && fading.at(-1).opacity<fading[0].opacity,"未观察到渐隐");
 await wait(Math.max(0,until-Date.now()+200));await expectVisible(A,"mark.html");
 await send("回来啦");await A.echo.getByText(/回来啦/).waitFor();
 await expectVisible(A,"echo.html,mark.html");
 assert.equal(await A.echo.evaluate(()=>Number(getComputedStyle(document.getElementById("messages")).opacity)),1);
 console.log("PASS 计时淡出、完全隐藏和新消息重新点亮",Date.now()-start,"ms");
 await p.evaluate(()=>desktop.setQuiet(true));await expectVisible(A,"mark.html");
 await send("免打扰测试");await wait(200);await expectVisible(A,"mark.html");
 await p.evaluate(()=>desktop.setQuiet(false));await expectVisible(A,"mark.html");
 await send("单独关闭测试");await A.echo.waitForSelector('.message');
 assert(!(await A.echo.innerText('#messages')).includes("免打扰测试"));
 await p.evaluate(()=>desktop.setEcho(false));await expectVisible(A,"mark.html");
 await send("仅角标");await wait(150);await expectVisible(A,"mark.html");
 await p.evaluate(()=>desktop.setEcho(true));await send("再次开启");
 await A.echo.waitForSelector(".message");
 await p.evaluate(()=>desktop.clear());await expectVisible(A,"mark.html");
 assert.equal(await A.echo.innerText('#messages'),"");
 assert.deepEqual(errors,[]);
 console.log("PASS 免打扰或单关文字均隐藏，恢复后不重播，清屏销毁文字");
}
run().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(cleanup);
