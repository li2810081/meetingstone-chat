"use strict";
const stage = document.getElementById("stage");
const zone = document.getElementById("zone");
const details = document.getElementById("details");
const bridge = document.getElementById("bridge");
const sparks = document.getElementById("sparks");
const api = window.surprise;
let inspecting = false;

// Leave the two lines of text clear, including during the first burst.
function mote(x, y, index, flare) {
  const star = document.createElement("i");
  if (flare) star.className = "flare";
  const style = star.style;
  style.left = x + "px";
  style.top = y + "px";
  style.setProperty("--size", (flare ? 3 : 1.1 + (index % 4) * .4) + "px");
  style.setProperty("--period", (flare ? 3.1 : 1.7 + (index % 5) * .36) + "s");
  style.setProperty("--delay", -(index * .67 % 2.95) + "s");
  style.setProperty("--drift", ((index * 17 % 23) - 11) + "px");
  sparks.append(star);
}
for (let i = 0; i < 24; i++) {
  const theta = i * Math.PI / 12;
  mote(82 + Math.cos(theta) * (59 + i % 8), 88 + Math.sin(theta) * (56 + i % 7), i, false);
}
for (let i = 0; i < 12; i++) {
  mote(128 + (i * 73 % 221), (i % 2 ? 43 : 131) + i % 7, i, false);
}
[[42, 45], [99, 30], [106, 105], [156, 41], [266, 118], [349, 57]].forEach(
  ([x, y], i) => mote(x, y, i + 1, true)
);

function inspect(value) {
  if (stage.hidden || inspecting === value) return;
  inspecting = value;
  if (value && stage.classList.contains("leaving")) {
    // Cancel any current fade without replaying the entry motion.
    stage.classList.remove("leaving");
    stage.getAnimations().forEach(anim => anim.finish());
  }
  bridge.hidden = details.hidden = !value;
  api.hover(value);
}

api.onShow(({ icon,item }) => {
  if (!Object.hasOwn(collection, icon)) return;
  clearTimeout(outTimer);
  stage.hidden = true;
  stage.classList.remove("leaving");
  bridge.hidden = details.hidden = true;
  inspecting = false;
  document.getElementById("item").textContent = item?.name||collection[icon][0];
  document.getElementById("art").src = artURL(icon,item?.art);
  details.replaceChildren(window.createGearTooltip(icon,item));
  // The main process reuses this window between drops.
  void stage.offsetWidth;
  stage.hidden = false;
  if (zone.matches(":hover")) inspect(true);
});
api.onFade(() => {
  if (!stage.hidden && !inspecting) stage.classList.add("leaving");
});
let outTimer;
zone.addEventListener("pointerenter", () => {clearTimeout(outTimer);inspect(true)});
zone.addEventListener("pointerleave", () => {
  clearTimeout(outTimer);
  outTimer = setTimeout(() => inspect(false), 120);
});
document.getElementById("take").onclick = () => {
  stage.hidden = true;
  inspecting = false;
  api.hide();
};
