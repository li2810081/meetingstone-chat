"use strict";

// Direction and recipient are authoritative in the main process. This window
// only renders its selection and forwards local pointer coordinates.
const actions = [
  ["order", "临时需求", "领导的临时需求", "item-order"],
  ["watch", "下班怀表", "永不加班的怀表", "item-watch"],
  ["roll", "掷骰子", "掷骰子", "dice-need"],
  ["drop", "小队分配", "小队分配", "wheel-chest"],
  ["friend", "切换好友", "切换好友", "wheel-party"],
  ["wave", "挥手", "挥手", "wheel-wave"],
  ["cup", "最后一杯", "满蓝的最后一杯", "item-cup"],
  ["random", "随机橙装", "随机橙装", "wheel-satchel"],
];
const colors = ["#457992", "#8a563b", "#564784", "#487650", "#913c51", "#8b7343", "#366b74", "#68515c"];
// The controller disambiguates equal names with the final four ID digits.
// Keep this visible even when the nickname itself needs to be shortened.
const tagOf = name => name.match(/ · ([a-f0-9]{4})$/i)?.[1];
const $ = id => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";
const polar = (r, a) => [r * Math.sin(a), -r * Math.cos(a)].map(n => +n.toFixed(3));
let signature,loadout={};

function cut(r1, r2, angle, space) {
  if (angle === Math.PI) {
    return [r2, r1].map(r => "M 0 " + -r + "a " + r + " " + r + " 0 1 1 0 " +
      (r * 2) + "a " + r + " " + r + " 0 1 1 0 " + (-r * 2) + "Z").join(" ");
  }
  const inside = angle - space / r1;
  const outside = angle - space / r2;
  return [
    "M", polar(r2, -outside), "A", r2, r2, 0, 0, 1, polar(r2, outside),
    "L", polar(r1, inside), "A", r1, r1, 0, 0, 0, polar(r1, -inside), "Z",
  ].join(" ");
}
function shape(parent, css, d) {
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("class", css);
  path.setAttribute("d", d);
  path.setAttribute("fill-rule", "evenodd");
  parent.append(path);
}
function segment(i, angle) {
  const group = document.createElementNS(SVG_NS, "g");
  group.setAttribute("class", "sector");
  group.setAttribute("transform", "rotate(" + i * angle * 360 / Math.PI + ")");
  shape(group, "well", cut(61, 206, angle, 1));
  shape(group, "inset", cut(64, 202.5, angle, 4));
  const rim = angle === Math.PI ? 1.35 : angle - .055;
  shape(group, "lipped", ["M", polar(200, -rim), "A 200 200 0 0 1", polar(200, rim)].join(" "));
  shape(group, "carving", "M-30 -195 Q-17 -197 -8 -194 L-16 -194Z M30 -195 Q17 -197 8 -194 L16 -194Z M-6 -195 0 -198 6 -195 0 -192Z");
  $("sectors").append(group);
}
function slot(i, angle, friend) {
  const [x, y] = polar(143, i * angle * 2);
  const node = document.createElement("div");
  node.className = friend ? "slot friend" : "slot";
  node.dataset.id = friend ? (friend.more ? "more" : "peer") : actions[i][0];
  node.style.left = 254 + x + "px";
  node.style.top = 254 + y + "px";
  if (friend) {
    const mark = document.createElement("span");
    const tag = tagOf(friend.name);
    mark.className = tag ? "avatar tagged" : "avatar";
    mark.style.setProperty("--face", colors[i]);
    mark.textContent = friend.more ? "»" : tag || Array.from(friend.name)[0];
    node.append(mark);
  } else {
    const img = document.createElement("img");
    const item=loadout[actions[i][0]];
    img.src = item ? artURL(item.icon,item.art) : actions[i][3] + ".svg";
    img.alt = "";
    img.draggable = false;
    node.append(img);
  }
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = friend ? friend.name.replace(/ · [a-f0-9]{4}$/i, "") : (loadout[actions[i][0]]?.name||actions[i][1]);
  node.append(label);
  $("slots").append(node);
}

function render({index, custom, mode, target, key, message, ok, peers = []}) {
  const result = mode === "result";
  $("result").hidden = !result;
  $("wheel").hidden = result;
  if (result) {
    $("message").textContent = message || (ok ? "已发送" : "未发出");
    $("result").classList.toggle("error", !ok);
    return;
  }
  const friend = mode === "friend";
  const list = friend ? peers.slice(0, 8) : [];
  const count = friend ? list.length : actions.length;
  loadout=custom||{};
  const next = friend ? JSON.stringify(list) : JSON.stringify(loadout);
  if (signature !== next) {
    signature = next;
    $("sectors").replaceChildren();
    $("slots").replaceChildren();
    for (let i = 0; i < count; i++) {
      segment(i, Math.PI / count);
      slot(i, Math.PI / count, list[i]);
    }
  }
  const active = Number.isInteger(index) && index >= 0 && index < count;
  $("wheel").classList.toggle("active", active);
  $("wheel").dataset.mode = mode;
  $("wheel").dataset.index = String(active ? index : -1);
  for (const container of [$("sectors"), $("slots")]) {
    Array.from(container.children).forEach((child, i) => child.classList.toggle("selected", i === index));
  }
  $("needle").setAttribute("visibility", active ? "visible" : "hidden");
  if (active) $("needle").setAttribute("transform", "rotate(" + index * 360 / count + ")");
  const drop = !friend && actions[index]?.[0] === "drop";
  const change = !friend && actions[index]?.[0] === "friend";
  const who = friend ? (active ? list[index].name : (message || "选择好友")) :
    (drop ? "全体队友" : target || "选择好友");
  const tag = tagOf(who);
  const letters = Array.from(tag ? who.slice(0, -7) : who);
  $("target").textContent = tag
    ? (letters.length > 7 ? letters.slice(0, 6).join("") + "…" : letters.join("")) + "\n· " + tag
    : who;
  $("target").classList.toggle("long", Array.from(who).length > 5);
  $("hint").textContent = mode === "hold" ? "松开 " + (key || "F8") :
    (friend && active ? (list[index].more ? "点击翻页" : "点击选择") : "单击选择");
  $("action").textContent = !active ? "移回中心取消" :
    (friend ? (list[index].more ? "下一页" : message || "切换好友") :
      (change && who === "选择好友" ? "好友名单" : loadout[actions[index][0]]?.name||actions[index][2]));
}

window.wheel.onState(render);
window.addEventListener("click", event => {
  if (!$("wheel").hidden && event.button === 0) window.wheel.pick(event.clientX, event.clientY);
});
window.addEventListener("contextmenu", event => {
  event.preventDefault();
  window.wheel.cancel();
});
