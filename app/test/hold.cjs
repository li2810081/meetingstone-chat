"use strict";

// A targeted keyboard event is safe for a shared desktop. It deliberately does
// not modify the OS key state, so this test supplies the release probe's two
// lines in-process. The registered hotkey callback and trial client are real.
const assert = require("node:assert/strict");
const path=require("node:path");
const {execFileSync} = require("node:child_process");
const {setTimeout: wait} = require("node:timers/promises");
const {setup, focusWork, visible, shot, cleanup, errors, base} = require("./office.cjs");

const workTitle = "模拟工作区";
const probe = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Foreground {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  public static bool Ready(IntPtr expected, uint process) {
    uint actual;
    if (GetForegroundWindow() != expected || GetWindowThreadProcessId(expected, out actual) == 0 || actual != process)
      return false;
    // Shift, Control, Alt, both Windows keys, Escape and a physical F8.
    foreach (int key in new[] {16,17,18,91,92,27,119}) if (GetAsyncKeyState(key) < 0) return false;
    return GetForegroundWindow() == expected;
  }
}
'@
[Foreground]::Ready([IntPtr][long]$env:WHEEL_TEST_HWND,[uint32]$env:WHEEL_TEST_PID)
`;

function ready({handle,pid}) {
  return execFileSync("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command",probe],{
    windowsHide:true,encoding:"utf8",timeout:5000,
    env:{...process.env,WHEEL_TEST_HWND:handle,WHEEL_TEST_PID:String(pid)},
  }).trim()==="True";
}

const skip = reason => {console.log("SKIP",reason);};

async function run() {
  if (process.platform!=="win32") return skip("仅在 Windows 下运行");
  const A=await setup(0,["--test-wheel-key"]);
  const state=()=>A.main.evaluate(()=>desktop.getState());
  await A.a.evaluate(({globalShortcut,screen})=>{
    if (!process.argv.includes("--loopback-only") || !process.argv.includes("--test-wheel-key"))
      throw Error("拒绝非隔离实例");
    const register=globalShortcut.register;
    const area=screen.getPrimaryDisplay().workArea;
    const point={x:Math.round(area.x+area.width/2),y:Math.round(area.y+area.height/2)};
    const t=globalThis.holdTest={point,origin:point,handler:null,signal:null};
    screen.getCursorScreenPoint=()=>t.point;
    globalShortcut.register=function(key,fn){
      const ok=register.call(this,key,fn);
      if (ok && key==="F8") t.handler=fn;
      return ok;
    };
  });
  await A.main.click("#trial");
  await A.main.waitForFunction(async()=> (await desktop.getState()).messages.length===3);
  await A.gift.evaluate(()=>window.surprise.hide());
  const initial=await state();
  assert(initial.room.trial && !initial.room.code && initial.lan==="off" && initial.internet==="off");
  if (initial.wheelKey!=="F8") return skip("未能注册 F8");
  await A.main.evaluate(()=>document.getElementById("work").click());
  await focusWork(A);
  await wait(250);
  const work=await A.a.evaluate(({BrowserWindow,globalShortcut,app},title)=>{
    const win=BrowserWindow.getAllWindows().find(w=>w.getTitle()===title);
    const t=globalThis.holdTest;
    if(!win || !win.isFocused() || !globalShortcut.isRegistered("F8") || !t.handler)
      return {notReady:{exists:!!win,focused:!!win?.isFocused(),registered:globalShortcut.isRegistered("F8"),handler:!!t.handler}};
    t.win=win;
    const Child=process.getBuiltinModule("child_process").ChildProcess;
    const {EventEmitter}=process.getBuiltinModule("events");
    win.webContents.on("before-input-event",(event,input)=>{
      if (input.key!=="F8" || input.isAutoRepeat || !win.isFocused() || !globalShortcut.isRegistered("F8"))return;
      event.preventDefault();
      if (input.type==="keyDown" && !t.signal) {
        const spawn=Child.prototype.spawn;
        // Only intercept this synchronous invocation and the one allowed helper.
        Child.prototype.spawn=function(options){
          if(!/[\\/]WheelRelease\.exe$/i.test(options.file) || options.args.length!==2 || options.args[1]!=="F8")
            return spawn.call(this,options);
          const pipe=t.signal=new EventEmitter();
          this.stdout=pipe;
          this.kill=()=>{pipe.removeAllListeners();t.signal=null;return true;};
          return 0;
        };
        try { t.handler(); } finally { Child.prototype.spawn=spawn; }
        t.running=t.signal?.emit("data","down\n")===true;
      }
    });
    return {handle:win.getNativeWindowHandle().readBigUInt64LE().toString(),pid:process.pid,
      parent:process.ppid,main:app.getAppMetrics().find(m=>m.type==="Browser")?.pid,
      profile:app.getPath("userData")};
  },workTitle);
  if (work.notReady) return skip("测试工作区未就绪 "+JSON.stringify(work.notReady));
  // Playwright on Windows can launch Electron through a parent wrapper.
  if (work.pid!==work.main || ![work.pid,work.parent].includes(A.a.process().pid) ||
    path.resolve(work.profile)!==path.join(base,"0")) return skip("测试实例 PID 或隔离目录不一致");

  async function key(type) {
    if (!ready(work))return false;
    return A.a.evaluate(({globalShortcut},{work,type,title})=>{
      const w=globalThis.holdTest.win;
      if(!globalShortcut.isRegistered("F8") || !w.isFocused() || w.getTitle()!==title ||
        w.getNativeWindowHandle().readBigUInt64LE().toString()!==work.handle || process.pid!==work.pid)return false;
      w.webContents.sendInputEvent({type,keyCode:"F8",modifiers:[]});
      // Chromium can suppress the paired keyUp after before-input-event
      // prevents keyDown. The production release helper is independent of
      // renderer keyboard events too. Drive that pipe directly in this test.
      if(type==="keyUp"){
        const t=globalThis.holdTest;
        const signal=t.signal;
        if(!t.running || !signal)throw Error("测试辅助管道未接收 down");
        t.signal=null;t.running=false;
        if(!signal.emit("data","up\n"))throw Error("测试辅助管道未接收 up");
      }
      return true;
    },{work,type,title:workTitle});
  }
  const point=dx=>A.a.evaluate((_,dx)=>{
    const t=globalThis.holdTest;t.point={x:t.origin.x+dx,y:t.origin.y};
  },dx);
  const focused=()=>A.a.evaluate(()=>globalThis.holdTest.win.isFocused());
  const outgoing=async()=> (await state()).messages.filter(m=>m.self);
  const panel=A.wheel.locator('#wheel[data-mode="hold"]');
  const unsafe="前台 HWND、F8 注册或修饰键条件不满足，未向桌面发送输入";
  if(!await key("keyDown"))return skip(unsafe);
  await panel.waitFor();
  await point(140);
  await A.wheel.waitForSelector('#wheel[data-mode="hold"][data-index="2"]');
  assert.equal(await A.wheel.innerText("#target"),"秋林");
  await shot(A.wheel,"hold-roll");
  assert(await focused());
  if(!await key("keyUp"))return skip(unsafe);
  await A.wheel.waitForSelector("#result");
  await shot(A.wheel,"hold-result");
  const messages=await outgoing();
  assert.equal(messages.length,1);
  assert(messages[0].private && messages[0].toMid==="practice-friend");
  assert.match(messages[0].text,/^掷出了 ([1-9][0-9]?|100) 点（1–100）$/);
  console.log("PASS 真实注册 F8，测试窗口内按住、右移、松开，仅向试玩队友发出一次掷点");
  await wait(1300);
  await point(0);
  if(!await key("keyDown"))return skip(unsafe);
  await panel.waitFor();
  await point(140);
  await A.wheel.waitForSelector('#wheel[data-mode="hold"][data-index="2"]');
  await point(0);
  await A.wheel.waitForSelector('#wheel[data-mode="hold"][data-index="-1"]');
  await shot(A.wheel,"hold-center");
  if(!await key("keyUp"))return skip(unsafe);
  await wait(180);
  assert(!(await visible(A)).some(page=>page.includes("wheel.html")||page.includes("index.html")));
  assert.deepEqual(await outgoing(),messages);
  assert(await focused());
  assert.deepEqual(errors,[]);
  console.log("PASS 回到中心再松开，未发送第二条，模拟工作区仍有焦点。系统按键与辅助进程信号为隔离模拟。");
}

run().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(cleanup);
