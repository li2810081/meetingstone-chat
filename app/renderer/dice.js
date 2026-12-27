"use strict";

const list = document.getElementById("items");
const template = document.getElementById("roll-item");
const peek = document.getElementById("peek");
const hints = {
  need: ["需求", "优先掷骰。需求者中点数最高的人获得。"],
  greed: ["贪婪", "无人需求时，贪婪者中点数最高的人获得。"],
  pass: ["放弃", "不参与这件物品的分配。选定后无法更改。"],
};
let expanded = false;
let anchor = null;
let closeTimer;
let switchTimer;
let ticker;
let revision = 0;
const sending = new Set();

function cancelTimers() {
  clearTimeout(switchTimer);
  clearTimeout(closeTimer);
}

function hideTip() {
  cancelTimers();
  anchor?.removeAttribute("aria-describedby");
  anchor = null;
  peek.hidden = true;
  peek.replaceChildren();
  if (expanded) window.dice.hover(false);
  expanded = false;
}

function alignTip() {
  if (!anchor) return;
  const top = anchor.getBoundingClientRect().top;
  const limit = Math.max(320, innerHeight) - peek.offsetHeight - 7;
  peek.style.top = Math.round(Math.max(7, Math.min(top, limit))) + "px";
}

function reveal(button, item, error) {
  if (!button.isConnected || button.disabled) return;
  cancelTimers();
  anchor?.removeAttribute("aria-describedby");
  anchor = button;
  anchor.setAttribute("aria-describedby", "peek");
  const hint = hints[button.dataset.choice];
  if (error || hint) {
    const box = document.createElement("section");
    box.className = "dice-hint" + (error ? " error" : "");
    const title = document.createElement("b");
    title.textContent = error ? "未能提交" : hint[0];
    const note = document.createElement("span");
    note.textContent = error || hint[1];
    box.append(title, note);
    peek.replaceChildren(box);
  } else {
    peek.replaceChildren(window.createGearTooltip(item.icon, { name: item.name, description: item.description }));
  }
  peek.hidden = false;
  if (!expanded) window.dice.hover(true);
  expanded = true;
  alignTip();
  if (error) closeTimer = setTimeout(hideTip, 2600);
}

function deferClose() {
  cancelTimers();
  if (anchor) closeTimer = setTimeout(hideTip, 260);
}

function attachTip(button, item) {
  button.addEventListener("pointerenter", () => {
    cancelTimers();
    // 从物品向右移动时会经过骰子。短暂穿过按钮不切换已展开的属性。
    if (anchor && anchor !== button) switchTimer = setTimeout(() => reveal(button, item), 170);
    else reveal(button, item);
  });
  button.addEventListener("pointerleave", deferClose);
  button.addEventListener("focus", () => {
    if (button.matches(":focus-visible")) reveal(button, item);
  });
  button.addEventListener("blur", deferClose);
}

function updateRow(row, item) {
  const time = Math.max(0, Math.min(60_000, item.endsAt - Date.now()));
  const seconds = Math.ceil(time / 1000);
  row.querySelector(".timer").value = time;
  const clock = row.querySelector(".clock");
  const value = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  if (clock.textContent !== value) clock.textContent = value;
  row.classList.toggle("urgent", seconds <= 10);
  for (const button of row.querySelectorAll("[data-choice]")) {
    button.disabled = time === 0 || sending.has(item.id);
  }
}

async function submit(row, item, button) {
  if (button.disabled || sending.has(item.id) || Date.now() >= item.endsAt) return;
  sending.add(item.id);
  hideTip();
  updateRow(row, item);
  let result;
  try {
    result = await window.dice.roll({ id: item.id, choice: button.dataset.choice });
  } catch {
    result = { ok: false, error: "请检查小队连接后重试。" };
  }
  if (result?.ok) return; // 主进程刷新待选队列，移除这一件后补进下一件。
  sending.delete(item.id);
  if (!row.isConnected) return;
  updateRow(row, item);
  reveal(button, item, result?.error || "未收到分配结果，请重新选择。");
}

function makeRow(item) {
  const row = template.content.firstElementChild.cloneNode(true);
  row.dataset.id = item.id;
  row.setAttribute("aria-label", item.name);

  const icon = Object.hasOwn(collection, item.icon) ? item.icon : "gem";
  row.querySelector("img").src = artURL(icon,item.art);
  const label = row.querySelector(".item-name");
  label.textContent = item.name;
  label.classList.toggle("long", [...item.name].length > 20);
  const equipment = row.querySelector(".equipment");
  equipment.setAttribute("aria-label", "查看物品属性 " + item.name);
  equipment.onclick = () => reveal(equipment, item);
  attachTip(equipment, item);
  for (const button of row.querySelectorAll("[data-choice]")) {
    attachTip(button, item);
    button.onclick = event => {
      if (event.detail <= 1) submit(row, item, button);
    };
  }
  updateRow(row, item);
  return row;
}

function render(items) {
  ++revision;
  clearInterval(ticker);
  hideTip();
  const current = items.slice(0, 4);
  for (const id of sending) if (!current.some(i => i.id === id)) sending.delete(id);
  const rows = current.map(makeRow);
  list.replaceChildren(...rows);
  if (current.length) {
    ticker = setInterval(() => rows.forEach((row, index) => updateRow(row, current[index])), 160);
  }
}

peek.addEventListener("pointerenter", cancelTimers);
peek.addEventListener("pointerleave", deferClose);
window.addEventListener("resize", alignTip);
window.addEventListener("blur", hideTip);
window.addEventListener("keydown", event => {
  if (event.key === "Escape") hideTip();
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
});
window.dice.onState(render);
window.dice.getState().then(items => {
  if (!revision) render(items);
});
