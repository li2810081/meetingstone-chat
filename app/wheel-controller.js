"use strict";
const { spawn } = require("node:child_process");

const SECTORS = ["order", "watch", "roll", "drop", "friend", "wave", "cup", "random"];
const KEYS = ["F6","F7","F8","F9"];
const WIDTH = 508;
const CENTER = WIDTH/2;
const BASE = 60;
function sector(x, y, count = 8, hold = false) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !count) return -1;
  const dx = x-CENTER, dy = y-CENTER;
  const radius = Math.hypot(dx,dy);
  if (radius < BASE || radius > (hold ? 520 : 234)) return -1;
  return (Math.floor(Math.atan2(dx,-dy)/(2*Math.PI)*count+0.5)+count)%count;
}
function placement(area, anchor) {
  const size = Math.min(WIDTH,area.width,area.height);
  const x = Math.round(Math.max(area.x,Math.min(area.x+area.width-size,anchor.x-size/2)));
  const y = Math.round(Math.max(area.y,Math.min(area.y+area.height-size,anchor.y-size/2)));
  return {x,y,width:size,height:size};
}
function people(peers) {
  return peers.map(p=>({mid:p.mid,name:peers.some(o=>o.mid!==p.mid&&o.name===p.name)
    ?p.name+" · "+p.mid.slice(-4):p.name}));
}
function pageFor(peers,page) {
  if(peers.length<=8)return peers;
  const pages=Math.ceil(peers.length/7);
  const start=(page%pages)*7;
  return [...peers.slice(start,start+7),{name:"更多好友",more:true}];
}

// Each activation freezes the intended recipient. An offline player is never
// replaced by the next person in the room, even if both nicknames are identical.
function makeWheel({win,screen,shortcuts,get,perform,helper,launch=spawn}){
  let current=null, pinned="",timer, tick, release, escape=false;
  const sendUI=()=>{
    if(!current)return;
    const {mode,index,key,peers,target,message,ok}=current;
    win.webContents.send("wheel:state",{mode,index,key,custom:current.custom,peers:peers.map(({name,more})=>({name,more})),target,message,ok});
  };
  function stop(){
    clearTimeout(timer);clearInterval(tick);
    if(escape){shortcuts.unregister("Escape");escape=false}
    if(release){const old=release;release=null;if(old.exitCode===null)old.kill()}
  }
  function close(){
    stop();current=null;
    if(!win.isDestroyed()&&win.isVisible())win.hide();
  }
  function reset(){close();pinned=""}
  function feedback(message,ok=false){
    stop();
    Object.assign(current,{mode:"result",message,index:-1,ok,peers:[]});
    win.setIgnoreMouseEvents(true);
    sendUI();timer=setTimeout(close,ok?1150:1850);
  }
  function guard(){
    if(!current||current.session!==get().session||!get().room){close();return false}
    return current.mode!=="result";
  }
  function selectIndex(){
    const pos=screen.getCursorScreenPoint(),{bounds,anchor,mode,peers}=current;
    const scale=WIDTH/bounds.width;
    // At a display edge the wheel is clamped inward. Lifting without moving
    // must cancel instead of activating the sector under the original pointer.
    if(Math.hypot(anchor.x-pos.x,anchor.y-pos.y)<14)return -1;
    return sector((pos.x-bounds.x)*scale,(pos.y-bounds.y)*scale,mode==="friend"?peers.length:8,mode==="hold");
  }
  function poll(){
    if(!guard())return;
    const index=selectIndex();
    if(index!==current.index){current.index=index;sendUI()}
  }
  function pickFriend(action="",page=0){
    if(!current.roster.length)return feedback("暂无在线好友");
    current.mode="friend";current.page=page;
    current.message=action?"发送给谁":"切换好友";
    current.peers=pageFor(current.roster,page);
    current.index=-1;current.pending=action;
    current.anchor=screen.getCursorScreenPoint();sendUI();
    clearTimeout(timer);timer=setTimeout(close,12000);
  }
  function submit(action,mid){
    const online=get().peers;
    if(action!=="drop"){
      if(!mid)return pickFriend(action);
      if(!online.some(p=>p.mid===mid))return feedback("好友已离开，未发送");
    }else if(!online.length)return feedback("等队友加入再分配");
    try{
      const r=perform(action,mid);
      feedback(r.ok?r.message:(r.error||"未能发送"),r.ok);
    }catch{feedback("未能发送，请重试")}
  }
  function commit(index){
    if(!guard())return;
    if(index<0)return close();
    if(current.mode==="friend"){
      const friend=current.peers[index];
      if(!friend)return close();
      if(friend.more)return pickFriend(current.pending,current.page+1);
      if(!get().peers.some(p=>p.mid===friend.mid))return feedback("好友已离开，未发送");
      pinned=friend.mid;current.target=friend.name;
      if(current.pending)return submit(current.pending,pinned);
      return feedback("已选中 "+friend.name,true);
    }
    const action=SECTORS[index];
    if(!action)return close();
    if(action==="friend")return pickFriend();
    submit(action,current.mid);
  }
  function pick(x,y){
    if(!guard()||current.mode==="hold")return;
    const n=current.mode==="friend"?current.peers.length:8;
    commit(sector(x,y,n));
  }
  function watchKey(key){
    let child,buffer="",down=false;
    const fallback=()=>{
      if(current?.mode==="hold"){current.mode="click";sendUI()}
    };
    if(!KEYS.includes(key))return fallback();
    try{
      child=launch(helper,[key],{windowsHide:true,stdio:["ignore","pipe","ignore"]});
    }catch{return fallback()}
    release=child;
    const end=()=>{
      if(child!==release)return;
      release=null;
      if(down&&current?.mode==="hold")close();else fallback();
    };
    child.once("error",end);
    child.once("close",end);
    child.stdout?.on("data",chunk=>{
      buffer+=String(chunk);
      const lines=buffer.split(/\r?\n/);buffer=lines.pop();
      for(const line of lines){
        if(release!==child||!guard()||current.mode!=="hold")return;
        if(line==="down"){down=true;continue}
        release=null;
        if(line==="tap")fallback();
        else if(line==="up"&&down)commit(selectIndex());
        else close();
      }
    });
  }
  function open(key="",hold=false){
    const s=get();
    if(!s.room||win.isDestroyed())return;
    if(current?.mode==="hold")return; // Windows hotkey autorepeat
    if(current&&current.mode!=="result"){close();return}
    close();
    const anchor=screen.getCursorScreenPoint(),area=screen.getDisplayNearestPoint(anchor).workArea;
    const bounds=placement(area,anchor);
    const roster=people(s.peers);
    const preferred=pinned||s.target;
    const target=preferred?roster.find(p=>p.mid===preferred):roster.length===1?roster[0]:null;
    current={mode:hold?"hold":"click",index:-1,key,peers:[],roster,anchor,bounds,custom:s.custom,session:s.session,
      mid:target?.mid||"",target:target?.name||(roster.length?"选择好友":"暂无好友"),message:"",ok:false};
    win.setBounds(bounds);
    win.webContents.setZoomFactor(bounds.width/WIDTH);
    win.setIgnoreMouseEvents(false);
    sendUI();win.showInactive();win.moveTop();
    try{escape=shortcuts.register("Escape",close)}catch{escape=false}
    timer=setTimeout(close,hold?10500:12000);
    tick=setInterval(poll,16);
    if(hold)watchKey(key);
  }
  return {open,pick,close,reset,follow(mid){if(mid)pinned=mid}};
}
module.exports={makeWheel,sector,placement,people,pageFor,SECTORS,KEYS};
