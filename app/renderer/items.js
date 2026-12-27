"use strict";
function initItems({api,notify,el,$,get,bottom,insert}){
 const labels={need:"需求",greed:"贪婪",pass:"放弃"};
 const picker=$("dropper"),detail=$("item-detail"),err=$("loot-error"),fly=$("floating-tip");
 const hint=err.textContent;
 let current="order",shown=null,starting=false,busy=false,lastGift="",pointing=null;
 const pending=new Set();
 function art(id,custom){
  const img=el("img","treasure");img.alt="";
  img.src=artURL(id,custom);return img;
 }
 function choose(id){
  current=id;err.textContent=hint;
  $("loot-name").value=collection[id][0];$("loot-note").value=collection[id][1];
  for(const b of $("loot-icons").children)b.setAttribute("aria-pressed",b.dataset.kind===id);
 }
 function open(){
  const s=get();
  if(!s.room||s.target){notify("输入 /p 回到小队，再发起分配。");return}
  if(!s.peers.length){notify("等队友加入，就能一起分装备。");return}
  choose(current);if(!picker.open)picker.showModal();
 }
 $("drop").onclick=open;
 $("drop-cancel").onclick=()=>picker.close();
 $("item-close").onclick=()=>detail.close();
 $("loot-form").onsubmit=async e=>{
  e.preventDefault();
  if(starting)return;
  const name=$("loot-name").value.trim(),description=$("loot-note").value.trim();
  if(!name){err.textContent="先给这件装备起个名字。";return}
  starting=true;$("drop-confirm").disabled=true;
  try{
   const r=await api.drop({name,description,icon:current});
   if(!r.ok){err.textContent=r.error;return}
   picker.close();bottom();
  }catch{err.textContent="掉落未发出，请检查房间连接。"}
  finally{starting=false;$("drop-confirm").disabled=false}
 };
 function hideTip(){
  pointing=null;fly.hidden=true;fly.replaceChildren();
 }
 function tooltipOn(node,icon,data){
  node.onmouseenter=()=>{
   if(document.querySelector("dialog[open]"))return;
   pointing=node;
   fly.replaceChildren(createGearTooltip(icon,data));fly.hidden=false;
   const b=(node.closest("#gifts")||node).getBoundingClientRect(),w=fly.offsetWidth,h=fly.offsetHeight;
   fly.style.left=Math.max(3,b.right+w+8<innerWidth?b.right+6:b.left-w-6)+"px";
   fly.style.top=Math.max(2,Math.min(b.top-25,innerHeight-h-4))+"px";
  };
  node.onmouseleave=()=>{if(pointing===node)hideTip()};
 }
 window.addEventListener("blur",hideTip);
 $("messages").addEventListener("scroll",hideTip);
 new MutationObserver(()=>{if(pointing&&!pointing.isConnected)hideTip()}).observe($("messages"),{childList:true});
 function nick(d,m){
  return d.members.some(p=>p!==m&&p.name===m.name)?m.name+" · "+m.mid.slice(-4):m.name;
 }
 function tally(d){
  if(d.status==="cancelled")return "分配已取消";
  if(d.status==="done"){
   const m=d.members.find(m=>m.mid===d.winnerMid);
   if(!m)return "所有人都放弃了。";
   return nick(d,m)+" 获得了这件物品！"+labels[m.choice]+" "+m.roll+" 点"+(m.bonus?.length?"（加掷胜出）":"");
  }
  const mine=d.members.find(m=>m.mid===get().room.mid);
  return (mine?.choice?"你选择了"+labels[mine.choice]+"。":"等待掷骰。")+" "+d.members.filter(m=>m.choice).length+"/"+d.members.length+" 已选择";
 }
 async function vote(d,choice){
  if(pending.has(d.id))return;
  pending.add(d.id);
  try{
   const r=await api.roll({id:d.id,choice});
   if(!r.ok){detail.close();notify(r.error)}
  }catch{detail.close();notify("未收到分配结果，请检查连接。")}
  finally{pending.delete(d.id)}
 }
 function showDetails(d){
  const box=$("item-content");shown=d.id;hideTip();
  box.replaceChildren();
  const head=el("div","loot-head");
  head.append(art(d.icon,d.art),el("b","orange",d.name));
  box.append(head,el("div","effect",d.description),el("p","rule-title",tally(d)));
  const mine=d.members.find(m=>m.mid===get().room.mid);
  if(d.status==="open"&&mine&&!mine.choice){
   const bar=el("div","loot-actions");
   for(const [choice,title] of Object.entries(labels)){
    const btn=el("button","vote "+choice,title);
    btn.onclick=()=>vote(d,choice);bar.append(btn);
   }
   box.append(bar);
  }
  const list=el("div","results");
  for(const m of d.members){
   const line=el("div","result-line"+(d.winnerMid===m.mid?" winner":""));
   const values=[m.roll,...(m.bonus||[])].filter(Boolean).join(" → ");
   const player=el("span",m.cls,nick(d,m));player.title=player.textContent;
   line.append(player,el("span","",labels[m.choice]||"待选择"),el("b","",values||"—"));list.append(line);
  }
  box.append(list,el("small","muted","需求优先于贪婪。同档最高点得，平点自动加掷。"));
  if(!detail.open)detail.showModal();
 }
 detail.onclose=()=>{shown=null;$("item-content").replaceChildren()};
 function link(icon,d,m){
  const name=d?.name||m?.item?.name||collection[icon][0],b=el("button","loot-link","["+name+"]");
  b.setAttribute("aria-label",name+"，单击查看，Shift 加单击贴到聊天");
  tooltipOn(b,icon,d||m?.item);
  b.onclick=e=>{
   hideTip();
   if(e.shiftKey)return insert(b.textContent);
   if(d)return showDetails(d);
   shown=null;
   const content=$("item-content");
   content.replaceChildren(createGearTooltip(icon,m?.item));
   if(m&&!m.self){
    const back=el("button","primary","回敬一件");
    back.onclick=async()=>{
     detail.close();
     if(!get().peers.some(peer=>peer.mid===m.mid))return notify("队友已经离开。");
     if(get().target!==m.mid){
      const r=await api.select(m.mid);
      if(!r.ok||get().target!==m.mid){notify(r.error||"请点队友名字后再试。");return}
     }
     await prank();
    };
    const actions=el("div","dialog-actions");
    actions.append(el("span","source","来自 "+m.name),back);content.append(actions);
   }
   detail.showModal();
  };
  return b;
 }
 function line(d){
  const row=el("div","loot-entry");row.dataset.dropId=d.id;
  row.append(d.hostName+" 开出了 ",link(d.icon,d),"。");
  const record=el("button","loot-inspect",tally(d));record.title="查看分配和点数";
  record.onclick=()=>showDetails(d);row.append(record);
  return row;
 }
 // A chat link is plain text on the wire. Only locally known items can become links.
 function renderText(target,text){
  const matches=new Map(Object.entries(collection).map(([k,[n]])=>[n,{icon:k}]));
  for(const d of get().loot||[])if(!matches.has(d.name))matches.set(d.name,{icon:d.icon,d});
  for(const m of get().messages||[])if(m.item&&!matches.has(m.item.name))matches.set(m.item.name,{icon:m.gift,m:{item:m.item,self:true}});
  let end=0;
  for(const hit of text.matchAll(/\[([^\[\]\r\n]{1,24})\]/gu)){
   const entry=matches.get(hit[1]);if(!entry)continue;
   target.append(text.slice(end,hit.index),link(entry.icon,entry.d,entry.m));end=hit.index+hit[0].length;
  }
  target.append(text.slice(end));
 }
 function refresh(){
  if(get().target){if(shown&&detail.open)detail.close();if(picker.open)picker.close();return}
  if(!shown||!detail.open)return;
  const d=get().loot?.find(x=>x.id===shown);
  if(d)showDetails(d);else detail.close();
 }
 function clear(){
  if(detail.open)detail.close();if(picker.open)picker.close();
  hideTip();artCache.clear();shown=null;pending.clear();$("item-content").replaceChildren();$("loot-form").reset();err.textContent=hint;
 }
 const menu=$("gifts");
 function chooseGift(){
  const show=menu.hidden;menu.hidden=true;
  if(!show)return;
  $("commands").hidden=$("faces").hidden=true;
  menu.hidden=false;
 }
 async function prank(id){
  menu.hidden=true;hideTip();
  const s=get();
  if(!s?.room||busy)return;
  if(!s.target&&s.peers.length>1){notify("先点一位队友的名字，再单独送给他。");return}
  if(!s.peers.length){notify("队友还没进来。可以用 /demo 在本机预览。");return}
  const pool=giftPool.filter(k=>k!==lastGift);
  const gift=id||pool[Math.floor(Math.random()*pool.length)];
  busy=true;
  try{
   const r=await api.surprise({toMid:s.target,icon:gift});
   if(!r.ok)notify(r.error);
   else {lastGift=gift;bottom()}
  }catch{notify("未能发出掉落，请检查房间连接。")}
  finally{busy=false}
 }
 $("prank").onclick=()=>prank();
 $("prank").oncontextmenu=e=>{e.preventDefault();chooseGift()};
 $("pick-prank").onclick=chooseGift;
 for(const id of giftPool){
  const [name]=collection[id];
  const b=el("button","");b.dataset.gift=id;
  b.append(art(id),el("span","orange",name));tooltipOn(b,id);
  b.onclick=e=>{menu.hidden=true;hideTip();if(e.shiftKey)insert("["+name+"]");else prank(id)};
  menu.append(b);
  const c=el("button","");c.type="button";c.dataset.kind=id;
  c.append(art(id));c.title=name;c.setAttribute("aria-label",name);c.onclick=()=>choose(id);$("loot-icons").append(c);
 }
 menu.append(el("small","","点击赠送　Shift + 点击贴链接"));
 menu.onmouseleave=hideTip;
 function giftLine(m){
  const box=el("span","gift-line");
  box.append(m.self?"你送给 ["+m.toName+"] ":"你获得了物品：",link(m.gift,undefined,m),"。");
  return box;
 }
 return {line,clear,open,refresh,prank,giftLine,renderText,hideTip};
}
