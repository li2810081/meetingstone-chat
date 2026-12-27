"use strict";
const api = window.desktop;
document.body.classList.add("lobby");
const $ = id => document.getElementById(id);
const overlay = new URLSearchParams(location.search).get("mode")==="overlay";
document.body.classList.toggle("overlay",overlay);if(overlay)document.body.classList.remove("lobby");
const paths = {
 float:"M3 4h18v16H3zM12 12h7v6h-7zm-3-2L5 6m0 4V6h4",
 minus:"M5 12h14", x:"M6 6l12 12M18 6L6 18", expand:"M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6",
 more:"M5 12h.3M12 12h.3M19 12h.3", arrow:"M4 12h16m-6-6 6 6-6 6", back:"M20 12H4m6-6-6 6 6 6",
 image:"M3 4h18v16H3zM3 17l6-6 6 6m-2-2 4-4 4 4M15 8a1 1 0 1 0 0 .1",
 key:"M14.5 12a5.5 5.5 0 1 0-3-3L3 17v4h4v-3h3v-2Zm2.5-5h.01",
 eye:"M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0",
 info:"M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M12 8h.01M12 11v5",
 logout:"M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
 lock:"M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3M12 14v3",
 person:"M16 8a4 4 0 1 0-8 0 4 4 0 0 0 8 0M5 20a7 6 0 0 1 14 0",
 copy:"M9 9h12v12H9ZM6 15H3V3h12v3",
 trash:"M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
 room:"M21 11c0 5-4 8-9 8H9l-5 3 1-6C0 9 5 3 12 3c5 0 9 3 9 8ZM8 11h.1m3.8 0h.1m3.9 0h.1",
 send:"M3 4l18 8-18 8 3-8ZM6 12h15",
 down:"M5 9l7 7 7-7",smile:"M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M8 14q4 5 8 0M9 9h.1m5.9 0h.1"
};
function icon(name) {
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),path=document.createElementNS(ns,"path");
 for (const [k,v] of Object.entries({viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":name==="more"?3:1.65,"stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"})) svg.setAttribute(k,v);
 path.setAttribute("d",paths[name]);svg.append(path);return svg;
}
function el(tag,cls,text){
 const node=document.createElement(tag);node.className=cls;
 if(text!==undefined)node.textContent=text;
 return node;
}
document.querySelectorAll("[data-icon]").forEach(n=>{
 n.prepend(icon(n.dataset.icon));
 if(n.title)n.setAttribute("aria-label",n.title);
});
let noticeTimer, codeTimer, joining=false, sending=false, selecting=false, choosingImage=false;
let state, dst="", image=null, chats=new Map(), drafts=new Map(), unread=new Map();
let lastList="",lastThread="",action=null;
const CLASSES = {
  warrior:     { label: "战士",     color: "#C79C6E" },
  paladin:     { label: "圣骑士",   color: "#F58CBA" },
  hunter:      { label: "猎人",     color: "#ABD473" },
  rogue:       { label: "潜行者",   color: "#FFF569" },
  priest:      { label: "牧师",     color: "#FFFFFF" },
  deathknight: { label: "死亡骑士", color: "#C41F3B" },
  shaman:      { label: "萨满祭司", color: "#0070DE" },
  mage:        { label: "法师",     color: "#69CCF0" },
  warlock:     { label: "术士",     color: "#9482C9" },
  monk:        { label: "武僧",     color: "#00FF96" },
  druid:       { label: "德鲁伊",   color: "#FF7D0A" },
  demonhunter: { label: "恶魔猎手", color: "#A330C9" },
  evoker:      { label: "唤魔师",   color: "#33937F" },
  none:        { label: "无职业",   color: "#e9dfc9" }
};
function classOf(key){
 const cls=state.peers.find(p=>p.mid===key)?.cls||state.messages.find(m=>m.mid===key)?.cls;
 return CLASSES[cls]?cls:"mage";
}
for(const [cls,info] of Object.entries(CLASSES)){
 if(cls==="none")continue;
 const opt=el("option",cls,info.label);opt.value=cls;$("class-pick").append(opt);
}
$("class-pick").value="mage";
$("class-pick").onchange=()=>{$("class-pick").className=$("class-pick").value};
$("class-pick").onchange();
const emotes={
 wave:"向大家挥了挥手。",cheer:"发出一阵欢呼！",dance:"跳起了舞。",bow:"深深地鞠了一躬。",
 hug:"送出一个拥抱。",laugh:"忍不住大笑起来。",salute:"向队友敬了个礼。",chicken:"咯咯地学起了小鸡叫。"
};
const namedActions={wave:"挥手",cheer:"欢呼",dance:"跳舞",bow:"鞠躬",hug:"拥抱",laugh:"大笑",salute:"敬礼",chicken:"小鸡"};
const speech=document.querySelector(".speech");
let logOnly=false;
const popNames=["choices","commands","faces","gifts","chat-menu","player-menu","menu"];
function hidePops(){
 for(const name of popNames)$(name).hidden=true;
 items.hideTip();
}
function togglePop(id){
 const open=$(id).hidden;
 hidePops();if(open)$(id).hidden=false;
 return open;
}
function editChat(on=true){
 speech.hidden=!on;
 document.body.classList.toggle("editing",on);
 $("start-chat").hidden=on;
 if(on){
  hidePops();$("draft").focus();
  const box=$("messages");if(box.scrollHeight-box.scrollTop-box.clientHeight<60)scrollEnd();
 }else{
  $("draft").blur();
  $("start-chat").textContent=$("draft").value||image?"按 Enter 键继续草稿":"按 Enter 键聊天";
 }
}
$("start-chat").onclick=()=>editChat();
$("messages").onclick=e=>{if(e.target===$("messages"))editChat()};
document.addEventListener("click",e=>{
 if(!e.target.closest(".pop,#whisper-tab,#tools-menu,#more,.speaker,.hint-link,#try-gift"))hidePops();
 if(e.target.closest("#chat-menu button"))$("chat-menu").hidden=true;
});
function setLog(on){
 logOnly=on;
 $("loot-tab").classList.toggle("on",on);
 $("party-tab").classList.toggle("on",!on&&!dst);
 if(state?.room)renderThread(true);
}
$("party-tab").onclick=async()=>{await select("",false);setLog(false)};
$("loot-tab").onclick=async()=>{if(dst)await select("",false);if(!dst)setLog(!logOnly)};
$("whisper-tab").onclick=()=>{
 const menu=$("choices");
 if(!togglePop("choices"))return;
 menu.replaceChildren(el("small","","选择密语对象"));
 if(!state.peers.length)menu.append(el("div","","暂无在线队友"));
 for(const p of state.peers){
  const b=el("button",p.cls,label(p.mid)+(unread.get(p.mid)?"  ("+unread.get(p.mid)+")":""));
  b.onclick=()=>{hidePops();select(p.mid)};menu.append(b);
 }
};
function playerMenu(e,mid){
 e.preventDefault();hidePops();
 const menu=$("player-menu");
 menu.replaceChildren(el("strong",classOf(mid),label(mid)));
 const actions=[
  ["发送密语",()=>select(mid)],
  ["送一件橙装",async()=>{await select(mid,false);if(dst===mid)$("pick-prank").click()}],
  ["向对方挥手",async()=>{await select(mid,false);if(dst===mid)send("wave")}]
 ];
 for(const [title,run] of actions){
  const b=el("button","",title);b.onclick=()=>{hidePops();run()};menu.append(b);
 }
 menu.hidden=false;
 menu.style.left=Math.max(6,Math.min(e.clientX,innerWidth-menu.offsetWidth-6))+"px";
 menu.style.top=Math.max(6,Math.min(e.clientY,innerHeight-menu.offsetHeight-6))+"px";
}
$("earlier").onclick=()=>$("messages").scrollBy(0,-$("messages").clientHeight*.8);
$("later").onclick=()=>$("messages").scrollBy(0,$("messages").clientHeight*.8);
$("end").onclick=()=>scrollEnd();
function help(){
 ask("聊天命令","Enter  发言或发送　Esc  收起　R  回复密语\nTab  轮换密语对象　/p  切回小队\n/w 昵称 内容　发送密语　/r 内容　回复\n/皮　随机赠送橙装　/礼物　选择橙装\n/roll　掷 1–100 点　/drop　小队分配\n/loot　查看分配　/demo　本机预览掉落\n/wave　挥手　/dance　跳舞　/小鸡　学鸡叫\n右键昵称可送橙装。Shift + 点击物品可贴到聊天。","知道了");
}
function showActions(){
 const show=$("commands").hidden;hidePops();if(!show)return;
 const c=$("commands");c.replaceChildren();
 for(const [cmd,title] of Object.entries({...namedActions,help:"命令帮助"})){
  const b=el("button","",title);b.title="/"+cmd;
  b.onclick=()=>{hidePops();if(cmd==="help")help();else send(cmd)};
  c.append(b);
 }
 c.hidden=false;
}
$("actions").onclick=showActions;
$("tools-menu").onclick=()=>togglePop("chat-menu");
$("tools-menu").oncontextmenu=e=>{e.preventDefault();togglePop("gifts")};
$("help").onclick=help;
$("roll").onclick=()=>send("roll");
$("party-speak").onclick=()=>select("");
function lastWhisper(){return state.messages.findLast(m=>!m.self&&m.private)?.mid}
$("reply").onclick=()=>{
 const mid=lastWhisper();if(!mid){notify("还没有收到密语。");return}
 select(mid);
};
async function demo(){
 const r=await api.demoGift("order");
 if(!r?.ok)notify(r?.error||"请先关闭免打扰再预览。");
}
$("demo").onclick=demo;
$("wheel-toggle").onclick=api.openWheel;
$("echo-toggle").onclick=async()=>{
 const value=!state.echo;
 const result=await api.setEcho(value);
 $("menu").hidden=true;
 notify(result.ok?(value?"新消息将在桌面显示两分钟。":"桌面文字已关闭。"):result.error);
};
$("trial").onclick=async()=>{
 const r=await api.trial();
 if(!r.ok)$("entry-error").textContent=r.error;
};
$("try-drop").onclick=async()=>{if(dst)await select("",false);items.open()};
$("try-roll").onclick=()=>send("roll");
$("try-gift").onclick=()=>togglePop("gifts");
$("quiet").onclick=async()=>{
 const next=!state.quiet;
 await api.setQuiet(next);
 notify(next?"免打扰已开启。掉落和分配只记入聊天。":"免打扰已关闭。");
};
function formatCommand(cmd){
 if(cmd==="roll"){
  const buf=new Uint8Array(1);
  do{crypto.getRandomValues(buf)}while(buf[0]>=200);
  return "掷出了 "+(buf[0]%100+1)+" 点（1–100）";
 }
 return Object.hasOwn(emotes,cmd)?emotes[cmd]:"";
}
function isAction(text){
 return Object.values(emotes).includes(text)||/^掷出了 (?:[1-9][0-9]?|100) 点（1–100）$/.test(text);
}
async function whisperCommand(text){
 const [type,...parts]=text.split(/\s+/);
 let mid;
 if(type==="/r")mid=lastWhisper();
 else{
  const name=parts.shift();
  const matches=state.peers.filter(p=>p.name===name);
  if(matches.length>1){notify("有同名队友，请点击具体成员再密语。");return}
  mid=matches[0]?.mid;
 }
 if(!mid||!state.peers.some(p=>p.mid===mid)){notify("没有可用的密语对象，请从在线成员中选择。");return}
 if(mid!==dst&&drafts.get(mid)?.text){notify("对方的会话有未发送的草稿，请先点昵称查看。");return}
 const body=parts.join(" "),session=state.session;
 $("draft").value="";
 if(mid!==dst)await select(mid);
 if(session!==state.session)return;
 if(mid!==dst){$("draft").value=text;return}
 if(body){$("draft").value=body;if(image){notify("请先处理待发送的小图。");return}await send(null,true)}
}

const items=initItems({api, notify, el, $, get:()=>state, bottom:()=>scrollEnd(),insert:prepare});
initForge({api,notify,get:()=>state,bottom:()=>scrollEnd()});
function notify(message) {
 $("toast").textContent=message;$("toast").hidden=false;
 clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$("toast").hidden=true,3100);
}
function ask(title,detail,yes,fn){
 action=fn;
 const d=$("dialog");
 d.querySelector("h2").textContent=title;d.querySelector("p").textContent=detail;
 $("ok").textContent=yes;$("cancel").hidden=!fn;
 d.showModal();
}
$("cancel").onclick=()=>$("dialog").close();
$("ok").onclick=()=>{const fn=action;$("dialog").close();if(fn)fn()};
$("dialog").onclose=()=>{action=null};
function setMode(useCode) {
 joining=useCode;
 $("create").setAttribute("aria-pressed",!joining);$("join").setAttribute("aria-pressed",joining);
 $("code-field").hidden=!joining;$("code").required=joining;
 $("go").replaceChildren(icon("arrow"),joining?"加入房间":"创建房间");
 $("entry-error").textContent="";
 if(!joining)$("code").value="";
}
function showNetwork(){
 $("netnote").textContent=$("relay").checked?"会同时连接公共中继。中继可看到你的 IP 和连接时间。请双方都开启。":"默认仅限同一局域网。与朋友使用同一个房间码即可聊天。";
}
setMode(false);showNetwork();
$("create").onclick=()=>setMode(false);$("join").onclick=()=>setMode(true);
$("relay").onchange=showNetwork;
$("enter").onsubmit=async e=>{
 e.preventDefault();
 if($("go").disabled)return;
 const code=joining?$("code").value.trim():"";
 if(joining&&!code){$("entry-error").textContent="请填入对方发来的房间码。";return}
 $("go").disabled=true;$("entry-error").textContent="正在连接…";
 try{
  const result=await api.join({name:$("name").value.trim(),cls:$("class-pick").value,code,internet:$("relay").checked});
  $("entry-error").textContent=result.ok?"":result.error;
  if(result.ok){$("name").value="";$("code").value="";editChat(false)}
 }catch{$("entry-error").textContent="未能进入房间，请重试。"}
 finally{$("go").disabled=false}
};
function conceal(){
 clearTimeout(codeTimer);$("secret").hidden=true;$("secret").textContent="";
 $("reveal").replaceChildren(icon("eye"),"查看房间码");
}
$("reveal").onclick=()=>{
 if(!$("secret").hidden){conceal();return}
 $("secret").textContent=state.room.code;$("secret").hidden=false;
 $("reveal").replaceChildren(icon("eye"),"隐藏房间码");
 codeTimer=setTimeout(conceal,15000);
};
async function copyCode(){
 try{
  await navigator.clipboard.writeText(state.room.code);
  notify("已复制房间码。请只发给可信的人，留意剪贴板历史。");
 }catch{notify("复制未成功，请点「查看房间码」手动复制。")}
}
$("copy").onclick=copyCode;
$("work").onclick=api.hideMain;$("min").onclick=api.minimize;$("hide").onclick=api.hideMain;
$("float").onclick=api.openOverlay;$("fold").onclick=api.hideOverlay;$("expand").onclick=api.openMain;
$("quit").onclick=()=>state?.room?ask("退出集合石？","会断开连接，清空本机本次会话和草稿。","退出",api.quit):api.quit();
$("leave").onclick=()=>state.room?.trial?api.leave():ask("离开房间？","将清空本机聊天记录和草稿。对方已收到的内容仍会保留。再次加入需要房间码。","离开",()=>api.leave());
$("clear").onclick=()=>ask("清空本机会话？","房间消息、私聊和两扇窗口的草稿都会清空。你仍在房间内，对方不受影响。","清空",async()=>{
 const res=await api.clear();notify(res.ok?"本机聊天记录已清空":res.error);
});
const statusNames={off:"关闭",starting:"连接中",ok:"已连接",unavailable:"不可用"};
$("info").onclick=()=>ask("连接详情","局域网　"+statusNames[state.lan]+"\n公共中继　"+statusNames[state.internet]+"\n\n持码者可以进入房间。昵称由对方自行填写，私聊前请确认身份。\n本次会话仅显示最近 200 条消息。送达表示对方客户端回执，不代表已读。","知道了");
$("more").onclick=()=>togglePop("menu");
$("emoji").onclick=()=>togglePop("faces");
window.addEventListener("blur",()=>{hidePops();conceal()});
window.addEventListener("keydown",e=>{
 if(e.isComposing||e.repeat||document.querySelector("dialog[open]"))return;
 if(e.key==="Escape"){
  if(popNames.some(k=>!$(k).hidden)){hidePops();return}
  if(!speech.hidden){editChat(false);return}
  if(overlay)api.hideOverlay();else api.hideMain();
  return;
 }
 if(!state?.room||e.altKey||e.ctrlKey||e.metaKey)return;
 if(e.key==="Tab"&&e.target===$("draft")&&dst){
  const recent=[...new Set([...state.messages].reverse().filter(m=>m.private).map(channelOf).concat(state.peers.map(p=>p.mid)))].filter(id=>state.peers.some(p=>p.mid===id));
  if(recent.length>1){
   e.preventDefault();select(recent[(recent.indexOf(dst)+(e.shiftKey?-1:1)+recent.length)%recent.length]);
  }
  return;
 }
 if(e.target.closest("input,textarea,select"))return;
 if(e.key==="Enter"&&(!e.target.closest("button")||!e.target.closest(".pop"))){
  e.preventDefault();editChat();
 }else if(e.key.toLowerCase()==="r"){e.preventDefault();$("reply").click()}
 else if(e.key==="/"){e.preventDefault();prepare("/")}
});
function avatar(name,key,me){
 let i=0;for(const c of key)i+=c.codePointAt(0);
 const first=Array.from(name)[0]||"客";
 return el("span","avatar "+(me?"mine":"c"+(i%5)),first.toUpperCase());
}
const channelOf=m=>m.private?(m.self?m.toMid:m.mid):"";
function label(mid){
 const name=chats.get(mid)||"已离开";
 const same=[...chats.values(),state.room.name].filter(n=>n===name).length;
 return same>1?name+" · "+mid.slice(-4):name;
}
async function select(mid,write=true){
 if(selecting||sending||!state?.room)return;
 selecting=true;
 try{
  const r=await api.select(mid);
  if(!r.ok)notify(r.error);
  else {if(logOnly)setLog(false);if(write)editChat();else editChat(false)}
 }
 finally{selecting=false}
}
$("back").onclick=()=>select("");
function renderList(){
 if(overlay)return;
 const list=$("people");
 const ids=new Set(state.peers.map(p=>p.mid));
 const old=[...chats.keys()].filter(k=>!ids.has(k));
 const key=JSON.stringify([[...ids],[...chats],[...unread],dst]);
 if(key===lastList)return;
 lastList=key;
 const saved=list.scrollTop;
 function item(mid,who){
  const n=el("button","who"+(mid===dst?" selected":""));
  if(mid)n.append(avatar(who,mid));
  else {const a=el("span","avatar all");a.append(icon("room"));n.append(a)}
  n.append(el("span","person-name",who));
  n.title=mid?"私聊 · "+who:who;
  if(unread.get(mid))n.append(el("span","count",unread.get(mid)));
  else if(mid)n.append(el("span",ids.has(mid)?"status":"status off"));
  n.onclick=()=>select(mid);
  if(mid){
   const cls=classOf(mid);
   n.querySelector(".person-name").classList.add(cls);
   n.querySelector(".avatar").textContent=CLASSES[cls].label.slice(0,1);
   n.querySelector(".avatar").classList.add(cls);
   n.title+=" · "+CLASSES[cls].label;n.oncontextmenu=e=>playerMenu(e,mid);
  }
  return n;
 }
 const self=el("div","me");
 self.append(avatar(state.room.name,"",true),el("span","person-name",state.room.name),el("small","","我"));
 self.querySelector(".person-name").classList.add(state.room.cls);
 self.querySelector(".avatar").textContent=CLASSES[state.room.cls].label[0];
 self.querySelector(".avatar").classList.add(state.room.cls);
 self.title=CLASSES[state.room.cls].label;
 list.replaceChildren(item("","综合频道"),el("h3","","队伍成员　"+(ids.size+1)),self);
 for(const id of ids)list.append(item(id,label(id)));
 if(old.length)list.append(el("h3","","已离开"));
 for(const id of old)list.append(item(id,label(id)));
 list.scrollTop=saved;
}
function scrollEnd(){
 const box=$("messages");box.scrollTop=box.scrollHeight;$("newmsg").hidden=true;
}
$("newmsg").onclick=scrollEnd;
$("messages").onscroll=()=>{
 const box=$("messages");if(box.scrollHeight-box.clientHeight-box.scrollTop<16)$("newmsg").hidden=true;
};
function messageNode(m){
 const row=el("div",m.self?"message self":"message"),card=el("div","note"),head=el("div","message-head");
 const time=new Date(m.ts).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false});
 const actor=m.self?m.name:(chats.has(m.mid)?label(m.mid):m.name);
 const role=el("button","speaker "+m.cls,"["+actor+"]");
 if(!m.self){role.title="点击密语，右键互动";role.onclick=()=>select(m.mid);role.oncontextmenu=e=>playerMenu(e,m.mid)}
 else role.disabled=true;
 const act=isAction(m.text);
 if(act)row.classList.add(m.text.startsWith("掷出了")?"rolled":"emote");
 if(m.private)row.classList.add("is-whisper");
 if(m.gift&&Object.hasOwn(collection,m.gift)){
  row.classList.add("received");
  if(!m.self)head.append(role," 的掉落　");
  card.append(head,items.giftLine(m));
 }else{
  if(act){
   if(m.private)head.append(m.self?"[对 "+label(m.toMid)+"] ":"[密语] ");
   head.append(role," ");
  }else if(m.private&&m.self){
   const to=el("button","speaker "+classOf(m.toMid),"["+label(m.toMid)+"]");
   to.onclick=()=>select(m.toMid);to.oncontextmenu=e=>playerMenu(e,m.toMid);
   head.append("你悄悄地对 ",to," 说：");
  }else if(m.private)head.append(role," 悄悄地说：");
  else head.append("[小队] ",role,"：");
  card.append(head);
  if(/^data:image\/webp;base64,[a-zA-Z0-9+/]+={0,2}$/.test(m.text)){
   const img=el("img","attachment");img.alt="聊天图片";img.src=m.text;
   img.onclick=()=>{$("photo-view").querySelector("img").src=m.text;$("photo-view").showModal()};
   card.append(img);
  }else{
   const line=el("div","bubble");items.renderText(line,m.private&&m.text==="向大家挥了挥手。"?(m.self?"挥了挥手。":"向你挥了挥手。"):m.text);card.append(line);
  }
 }
 const ack=m.self?(m.recipients?(m.private?"已送达":"已送达 "+m.recipients+" 人"):"未收到回执"):"";
 row.title=time+(ack?" · "+ack:"");row.dataset.receipt=ack;
 row.append(card);
 return row;
}
function renderThread(switched){
 const thread=state.messages.filter(m=>dst?channelOf(m)===dst:!logOnly||m.gift||m.text.startsWith("掷出了 ")),box=$("messages");
 const online=state.peers.some(p=>p.mid===dst);
 const loot=dst?[]:(state.loot||[]);
 const key=JSON.stringify([logOnly,dst,state.peers.length,online,thread.map(m=>[m.id,m.recipients]),loot]);
 if(!switched&&key===lastThread)return;
 lastThread=key;
 const stick=switched||box.scrollHeight-box.scrollTop-box.clientHeight<32;
 const position=box.scrollTop;
 if(!thread.length&&!loot.length){
  const empty=el("div","start-log");
  const hint=(text,cls="system")=>empty.append(el("div",cls,text));
  if(logOnly){
   hint("还没有战利品。输入 /drop 发起分配，或输入 /roll 掷骰。");
  }else if(dst){
   hint(online?"正在与 ["+label(dst)+"] 密语。":"对方已离开，密语不会发送。","whisper-line");
   if(online)hint("右键左侧聊天气泡，选一件橙装送给对方。");
  }else{
   hint("你加入了小队。");
   if(!state.peers.length){
    const copy=el("button","hint-link","[复制房间码]");copy.onclick=copyCode;
    empty.append("等待其他队员加入。 ",copy);
    const preview=el("button","hint-link","[预览传说掉落]");preview.onclick=demo;
    empty.append(el("br",""),preview);
   }else{
    for(const p of state.peers)hint("["+p.name+"] 加入了小队。");
    const gift=el("button","hint-link","[挑一件橙装]");gift.onclick=()=>togglePop("gifts");
    const drop=el("button","hint-link","[分配战利品]");drop.onclick=()=>items.open();
    empty.append(gift,"    ",drop);
   }
   hint("输入 /help 查看命令。","tip-line");
  }
  box.replaceChildren(empty);
 }else{
  const lines=thread.map(m=>({ts:m.ts,node:messageNode(m)}));
  for(const drop of loot)lines.push({ts:drop.ts,node:items.line(drop)});
  lines.sort((a,b)=>a.ts-b.ts);
  if(!dst&&!logOnly)lines.unshift({node:el("div","system-first",state.room.trial?"本机试玩。秋林为模拟队友。":"你加入了小队。")});
  box.replaceChildren(...lines.map(x=>x.node));
 }
 if(stick){scrollEnd();box.querySelectorAll(".attachment").forEach(img=>img.onload=scrollEnd)}
 else{box.scrollTop=position;if(thread.at(-1)?.id!==box.dataset.last)$("newmsg").hidden=false}
 box.dataset.last=thread.at(-1)?.id||"";
}
function showImage(data){
 image=data||null;
 const img=$("preview").querySelector("img");
 $("preview").hidden=!image;
 if(image){img.src=image;$("preview-note").textContent=Math.ceil(image.length*.75/1024)+" KB · 已压缩"}
 else img.removeAttribute("src");

}
function forget(){
 items.clear();logOnly=false;$("loot-tab").classList.remove("on");editChat(false);
 conceal();hidePops();$("choices").replaceChildren();$("prefix").textContent="";$("prefix").title="";$("draft").placeholder="";drafts.clear();unread.clear();chats.clear();lastList=lastThread="";dst="";
 $("draft").value="";$("file").value="";showImage(null);
 $("messages").replaceChildren();$("people").replaceChildren();$("messages").removeAttribute("data-last");
 $("target").textContent=$("presence").textContent="";$("faces").hidden=$("menu").hidden=true;
 $("toast").hidden=$("newmsg").hidden=true;
 $("photo-view").close();$("photo-view").querySelector("img").removeAttribute("src");
 $("dialog").close();action=null;
}
function update(next){
 if(!next)return;
 const before=state,reset=before?.session!==next.session;
 if(reset)forget();
 state=next;
 $("quiet").setAttribute("aria-pressed",!!state.quiet);
 $("quiet").textContent=state.quiet?"免打扰 · 开":"免打扰";
 $("quiet").title=state.quiet?"允许桌面文字、掉落和分配提示":"关闭桌面文字、掉落和分配提示";
 document.body.classList.toggle("lobby",!state.room&&!overlay);
 $("work").hidden=$("echo-toggle").hidden=!state.room;
 $("echo-toggle").textContent=state.echo?"关闭桌面文字":"开启桌面文字";
 $("wheel-toggle").querySelector("kbd").textContent=state.wheelKey||"";
 $("wheel-toggle").querySelector("kbd").hidden=!state.wheelKey;
 $("wheel-note").textContent=state.wheelKey?"按住滑选，松开发送":(state.wheelRequested?"快捷键不可用，点骰子":"点击桌面角标上的骰子");
 if(!state.room)document.querySelector(".brand .subtle").textContent="小队聊天";
 $("float").querySelector("kbd").hidden=state.hotkey===false;
 $("float").title=state.hotkey?"唤出悬浮窗 (F10)":"唤出悬浮窗";
 $("work").title=state.echo&&!state.quiet?"收起后桌面文字保留两分钟，免打扰可隐藏":"收起到桌面角标或系统托盘";
 $("menu").firstElementChild.hidden=!state.hotkey;
 $("lobby").hidden=!!state.room||overlay;$("room").hidden=$("float").hidden=!state.room;
 if(!state.room){
  if(before?.room){setMode(false);$("relay").checked=false;showNetwork();$("name").value="";$("code").value=""}
  return;
 }
 const switched=reset||!before?.room||state.target!==dst;
 if(switched){
  if(!reset&&before?.room){
   if($("draft").value||image)drafts.set(dst,{text:$("draft").value,image});
   else drafts.delete(dst);
  }
  dst=state.target||"";logOnly=false;$("loot-tab").classList.remove("on");
  $("draft").value=drafts.get(dst)?.text||"";
  showImage(drafts.get(dst)?.image);
  $("faces").hidden=true;
 }
 const oldIds=new Set(reset?[]:before.messages.map(m=>m.id));
 const previous=chats;
 chats=new Map();
 for(const p of state.peers)chats.set(p.mid,p.name);
 for(const m of state.messages){
  const key=channelOf(m);
  if(m.private)chats.set(key,m.self?m.toName:m.name);
  if(dst&&!m.self&&key!==dst&&!oldIds.has(m.id))unread.set(key,(unread.get(key)||0)+1);
 }
 if(dst){
  const prev=new Set((before?.loot||[]).map(d=>d.id));
  for(const d of state.loot||[])if(!prev.has(d.id)&&d.hostMid!==state.room.mid)unread.set("",(unread.get("")||0)+1);
 }
 if(dst&&!chats.has(dst))chats.set(dst,previous.get(dst)||"已离开");
 if(!dst)unread.clear();else unread.delete(dst);
 const online=state.peers.some(p=>p.mid===dst);
 const netOk=state.lan==="ok"||state.internet==="ok";
 $("network").textContent=netOk?(state.room.internet?(state.internet==="ok"?"跨网络聊天":"中继未连接"):"仅局域网"):"网络未就绪";
 const trial=!!state.room.trial;
 $("practice-panel").hidden=!trial;
 $("info").hidden=trial;
 document.querySelector(".invite").hidden=trial;
 $("leave").textContent=trial?"结束试玩":"离开房间";
 if(trial)$("network").textContent="本机试玩";
 document.querySelector(".brand .subtle").textContent=trial?"本机试玩":"小队聊天";
 $("network").classList.toggle("bad",!trial&&(!netOk||(state.room.internet&&state.internet!=="ok")));
 $("back").hidden=!dst;
 document.querySelector(".chat").dataset.private=!!dst;
 $("target").textContent=dst?label(dst):"";
 $("party-tab").classList.toggle("on",!dst&&!logOnly);
 $("whisper-tab").classList.toggle("on",!!dst);
 const whispers=[...unread].reduce((sum,[k,v])=>k?sum+v:sum,0);
 $("whisper-tab").textContent="密语"+(whispers?" ("+whispers+")":"");
 $("party-tab").textContent="综合"+(unread.get("")?" ("+unread.get("")+")":"");
 $("prefix").textContent=dst?"发送给 ["+label(dst)+"]：":"[小队]：";
 $("prefix").title=$("prefix").textContent;
 $("presence").textContent=state.room.trial?"本机试玩":dst?(online?"仅发给此人":"对方已离开"):(state.peers.length+1)+" 人在线";
 $("draft").placeholder=dst?(online?"只发给 "+label(dst)+"…":"对方已离开，消息不会发送"):"";
 $("drop").hidden=!!dst;
 items.refresh();
 renderList();renderThread(switched);
}
function prepare(text){
 editChat();const box=$("draft");
 if(box.value.length+text.length-(box.selectionEnd-box.selectionStart)>box.maxLength)return;
 box.setRangeText(text,box.selectionStart,box.selectionEnd,"end");box.focus();
}
for(const face of ["😀","😂","🥳","😎","🤔","😅","👍","👏","🤝","👌","✌️","🙌","☕","🍻","🌙","🎉","❤️","🐱"]){
 const btn=el("button","",face);btn.onclick=()=>prepare(face);$("faces").append(btn);
}
async function send(quick,literal=false){
 if(!state?.room||sending||selecting||choosingImage)return;
 const box=$("draft"),recipient=dst,session=state.session;
 let text=quick?formatCommand(quick):(image||box.value.trim());
 if(!quick&&!image&&!literal&&text.startsWith("/")){
  if(/^\/(?:w|r)(?:\s|$)/.test(text)){await whisperCommand(text);return}
  if(["/皮","/gift","/礼物","/drop","/掉落","/help","/demo","/loot","/p"].includes(text)){
   box.value="";editChat(false);
   if(text==="/皮"||text==="/gift")await items.prank();
   else if(text==="/礼物")togglePop("gifts");
   else if(text==="/drop"||text==="/掉落")items.open();
   else if(text==="/help")help();
   else if(text==="/demo")await demo();
   else if(text==="/loot")$("loot-tab").click();
   else await select("");
   return;
  }
  if(/^\/p\s+/.test(text)){
   if(dst){
    if(drafts.get("")?.text||drafts.get("")?.image){notify("小队还有草稿。请先切回综合查看。");return}
    box.value="";await select("");
    if(session!==state.session||dst)return;
    box.value=text.replace(/^\/p\s+/,"");return send(null,true);
   }
   text=text.replace(/^\/p\s+/,"");
  }else{
   text=formatCommand(text==="/小鸡"?"chicken":text.slice(1));
   if(!text){notify("未知命令，输入 /help 查看用法。");return}
  }
 }
 if(!text){editChat(false);return}
 if(logOnly&&!text.startsWith("掷出了 "))setLog(false);
 const isImage=!!image;
 sending=true;box.readOnly=true;
 try{
  const r=await api.send({text,toMid:recipient});
  if(session!==state.session)return;
  if(!r.ok){notify(r.error);return}
  if(quick){scrollEnd();return}
  if(recipient===dst){if(isImage)showImage(null);else box.value="";editChat(false);scrollEnd()}
  else if(drafts.has(recipient)){
   if(isImage)drafts.get(recipient).image=null;else drafts.get(recipient).text="";
  }
 }catch{notify("未确认发送结果，请检查会话。")}
 finally{sending=false;box.readOnly=false}
}

$("draft").onkeydown=e=>{
 if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&!e.repeat){e.preventDefault();send()}
};
$("photo").onclick=()=>$("file").click();
$("cancel-img").onclick=()=>showImage(null);
$("file").onchange=()=>{const file=$("file").files[0];$("file").value="";if(file)picture(file)};
$("draft").onpaste=e=>{
 const file=e.clipboardData.files[0];if(!file)return;
 e.preventDefault();picture(file);
};
async function picture(file){
 if(choosingImage||sending||!state.room)return;
 if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>12*1024*1024){
  notify("请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。");return;
 }
 const target=dst,session=state.session;
 choosingImage=true;
 let source;
 try{
  source=await createImageBitmap(file);
  if(source.width*source.height>40000000)throw Error();
  const c=document.createElement("canvas"),ctx=c.getContext("2d");
  for(let edge of [900,720,540,400,280,200]){
   const scale=Math.min(1,edge/Math.max(source.width,source.height));
   c.width=Math.max(1,Math.round(source.width*scale));c.height=Math.max(1,Math.round(source.height*scale));
   ctx.drawImage(source,0,0,c.width,c.height);
   for(let quality of [.85,.68,.46]){
    const data=c.toDataURL("image/webp",quality);
    if(data.length>32768)continue;
    if(target===dst&&session===state.session){showImage(data);editChat()}
    return;
   }
  }
  throw Error();
 }catch{notify("无法压缩为小图，请换一张尺寸更小的图片。")}
 finally{source?.close();choosingImage=false}
}
$("dismiss").onclick=()=>$("photo-view").close();
$("photo-view").onclose=()=>$("photo-view").querySelector("img").removeAttribute("src");
api.onState(update);
api.getState().then(s=>{if(!state)update(s)});
let fadeControls;
function resetFloatIdle(ms=120000){
 if(!overlay)return;
 clearTimeout(fadeControls);
 fadeControls=setTimeout(()=>{
  if(document.hidden)return;
  if(!speech.hidden||document.querySelector("dialog[open]")||popNames.some(n=>!$(n).hidden)){
   resetFloatIdle(4000);return;
  }
  api.hideOverlay();
 },ms);
}
if(overlay){
 document.documentElement.addEventListener("mouseleave",()=>resetFloatIdle(320));
 window.addEventListener("mousemove",()=>resetFloatIdle());
 window.addEventListener("keydown",()=>resetFloatIdle());
}
api.onFocusChat(()=>{editChat(false);scrollEnd();resetFloatIdle()});
