"use strict";
const collection={
  tank:["铁壁","装备：帮队友挡下一轮追问。","盾牌"],
  heal:["回春术","使用：全队恢复一个午休。","饰品"],
  dps:["最后一击","装备：对过期工单造成双倍伤害。","武器"],
  watch:["永不加班的怀表","装备：每天下班前五分钟，自动抵抗一次「临时开会」。","饰品"],
  cup:["满蓝的最后一杯","使用：恢复 100% 法力值，代价是今晚两点还在看天花板。","副手"],
  boots:["踩点之靴","装备：距离打卡机越近，移动速度越快。","脚部"],
  scroll:["一稿过的神圣卷轴","使用：使下一条「再改一版」沉默 24 小时。","消耗品"],
  ring:["消失的已读指环","装备：潜行时不再被群里的「在吗」打断。","手指"],
  gem:["周五的炉心","使用：将全队传送到周五下午。冷却时间为七天。","宝石"],
  order:["领导的临时需求","装备：每当你准备下班时，有 100% 的几率触发一次紧急会议。","饰品"]
 };
// Keep the original seven-item random pool separate from the role artwork.
const giftPool=Object.keys(collection).filter(k=>!["tank","heal","dps"].includes(k));
const artSize=44;
async function importArt(file) {
 if(!file||file.size>2097152||!["image/png","image/jpeg","image/webp"].includes(file.type))throw Error("format");
 const bitmap=await createImageBitmap(file);
 try{
  const side=Math.min(bitmap.width,bitmap.height);
  if(!side||Math.max(bitmap.width,bitmap.height)>4096)throw Error("size");
  const c=document.createElement("canvas");c.width=c.height=artSize;
  const ctx=c.getContext("2d");ctx.imageSmoothingQuality="high";
  ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,artSize,artSize);
  return btoa(String.fromCharCode(...ctx.getImageData(0,0,artSize,artSize).data));
 }finally{bitmap.close()}
}
// Reconstruct only a fixed-size pixel buffer. No network requests or file paths from peers.
const artCache=new Map();
function artURL(id,art) {
 if(typeof art==="string"&&art.length===10328&&/^[A-Za-z0-9+/]{10326}==$/.test(art)){
  if(artCache.has(art))return artCache.get(art);
  const c=document.createElement("canvas");c.width=c.height=artSize;
  const pixels=Uint8ClampedArray.from(atob(art),ch=>ch.charCodeAt(0));
  c.getContext("2d").putImageData(new ImageData(pixels,artSize,artSize),0,0);
  const img=c.toDataURL();
  if(artCache.size>=24)artCache.delete(artCache.keys().next().value);
  artCache.set(art,img);return img;
 }
 if(id==="tank"||id==="dps"||id==="heal")return "assets/eui-"+(id==="heal"?"healer":id)+".png";
 return "item-"+(giftPool.includes(id)?id:"gem")+".svg";
}
if(typeof module !== "undefined")module.exports=collection;
