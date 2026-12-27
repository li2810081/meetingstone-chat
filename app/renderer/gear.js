"use strict";
// Each window renders equipment locally. A sender controls only the optional name and effect.
const itemLore = {
 tank: ["+100 护甲","+75 格挡","“我先上。”"],
 heal: ["+90 精神","+80 智力","“先把血抬一下。”"],
 dps: ["+120 暴击","+30 急速","“别急，马上打完。”"],
 watch: ["+65 急速", "+135 闪避", "“到点了，炉石亮了。”"],
 cup: ["+88 智力", "+60 精神", "“再来一杯，我还能打。”"],
 boots: ["+135 敏捷", "+77 加速", "“电梯！等一下！”"],
 scroll: ["需要等级 60", "冷却时间 7 天", "“就按第一版来。”"],
 ring: ["+45 敏捷", "+160 闪避", "“刚才在忙，才看到。”"],
 gem: ["+52 全能", "+88 精神", "“周一到周四的事，周五再说。”"],
 order: ["+999 耐力", "+500 急速", "“这个应该很简单吧？”"]
};
window.createGearTooltip = function (icon, data = {}) {
 if (!Object.hasOwn(collection,icon)) icon = "gem";
 const [name,effect,slot] = collection[icon];
 const [stat1,stat2,flavor] = itemLore[icon];
 const tip = document.createElement("section");
 tip.className="gear-tip";
 const add = (cls,value) => {
  const line=document.createElement("div");
  line.className="gear-"+cls;
  line.textContent=value;
  tip.append(line);
 };
 add("name",data.name||name);
 add("level","物品等级 895");
 add("bind","拾取后绑定");
 add("slot",slot);
 add("stat",stat1);
 add("stat",stat2);
 add("use",data.description??effect);
 if((!data.name||data.name===name) && (!data.description||data.description===effect))add("flavor",flavor);
 return tip;
};
