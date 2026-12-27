"use strict";

function initForge({api, notify, get, bottom}) {
  const byId = id => document.getElementById(id);
  const box = byId("forge"), name = byId("forge-name"), note = byId("forge-note");
  const file = byId("forge-file"), send = byId("forge-send"), drop = byId("forge-drop");
  const status = byId("forge-status"), slots = byId("forge-slots"), icons = byId("forge-icons");
  const directions = {order:"正上方", watch:"右上方", cup:"正左方"};
  const fallback = id => ({icon:id, name:collection[id][0], description:collection[id][1]});
  const fileHint = "请选择不超过 2 MB 的 PNG、JPG 或 WebP 图片。";
  const drafts = {}, saved = {};
  let current = "order", busy = false, recipient, session, generation = 0;
  const same = (a, b) => a.icon === b.icon && a.name === b.name &&
    a.description === b.description && a.art === b.art;

  function button(title) {
    const b = document.createElement("button");
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    return b;
  }
  function art(item) {
    const img = document.createElement("img");
    img.className = "treasure";
    img.alt = "";
    img.draggable = false;
    img.src = artURL(item.icon, item.art);
    return img;
  }
  function say(text, error = false) {
    status.textContent = text;
    status.classList.toggle("error", error);
  }
  function selectedPeer(s) {
    return s.target ? s.peers.find(p => p.mid === s.target) : s.peers.length === 1 ? s.peers[0] : null;
  }
  function destinations(s) {
    const person = selectedPeer(s);
    const valid = !!recipient && person?.mid === recipient;
    const duplicate = valid && s.peers.some(p => p.mid !== recipient && p.name === person.name);
    const nick = valid ? person.name + (duplicate ? " · " + recipient.slice(-4) : "") : "";
    send.disabled = busy || !valid;
    send.textContent = valid ? "私送给 " + nick : recipient ? "收件人已变更" : "请先选择队友";
    send.title = valid ? "仅发送给 " + nick : "关闭工坊，点击队友的名字，再打开工坊私送。";
    drop.disabled = busy || !s.peers.length || !!s.target;
    drop.title = s.target ? "请先切回小队频道" : "全队成员都会看到物品并可参与掷骰";
  }
  function preview() {
    const item = drafts[current];
    const visible = {...item, name:item.name.trim() || "未命名橙装", description:item.description.trim()};
    const tip = window.createGearTooltip(item.icon, visible);
    tip.prepend(art(item));
    byId("forge-preview").replaceChildren(tip);
    byId("forge-name-length").textContent = name.value.length + " / 24";
    byId("forge-note-length").textContent = note.value.length + " / 80";
    byId("forge-kind").textContent = item.art ? "已导入" : collection[item.icon][2];
    byId("forge-changed").textContent = !same(item, saved[current]) ? "尚未保存" :
      same(item, fallback(current)) ? "默认物品" : "已保存";
    const active = slots.querySelector('[data-slot="' + current + '"]');
    active.firstElementChild.replaceWith(art(item));
    for (const b of icons.children) {
      b.setAttribute("aria-pressed", !item.art && b.dataset.iconId === item.icon);
    }
    say(item.art ? "图标只在本机保存。送出时，对方会收到图标和文字。" : "保存只修改本机轮盘。直接送出不会覆盖已保存的物品。");
  }
  function edit(slot) {
    current = slot;
    for (const b of slots.children) b.setAttribute("aria-pressed", b.dataset.slot === slot);
    name.value = drafts[slot].name;
    note.value = drafts[slot].description;
    preview();
  }
  function open() {
    const s = get();
    if (!s?.room || box.open) return;
    generation++;
    byId("gifts").hidden = byId("chat-menu").hidden = byId("floating-tip").hidden = true;
    session = s.session;
    recipient = selectedPeer(s)?.mid;
    for (const b of slots.children) {
      const id = b.dataset.slot;
      const item = s.custom?.[id] || fallback(id);
      saved[id] = {...item};
      drafts[id] = {...item};
      b.firstElementChild.replaceWith(art(item));
    }
    edit(current);
    lock(false);
    box.showModal();
    slots.querySelector('[aria-pressed="true"]').focus();
  }
  function lock(value) {
    busy = value;
    for (const control of box.querySelectorAll("button,input,textarea")) control.disabled = value;
    destinations(get());
  }
  function alive(ticket) {
    return ticket === generation && box.open && get()?.room && get().session === session;
  }
  async function run(kind) {
    const ticket = generation;
    if (busy || !alive(ticket)) return;
    const s = get(), item = {...drafts[current], name:name.value.trim(), description:note.value.trim()};
    if (kind !== "reset" && !item.name) {
      say("先给物品起一个名字。", true);
      name.focus();
      return;
    }
    if (kind === "send" && (!recipient || selectedPeer(s)?.mid !== recipient)) {
      say("收件人已变更，请重新选择队友。", true);
      destinations(s);
      return;
    }
    lock(true);
    try {
      const save = kind === "save" || kind === "reset";
      const result = save ? await api.forge({slot:current, item:kind === "reset" ? null : item}) :
        kind === "send" ? await api.surprise({toMid:s.target,recipient,item}) : await api.drop(item);
      if (!alive(ticket)) return;
      if (!result?.ok) return say(result?.error || "操作未完成，请重试。", true);
      if (save) {
        saved[current] = kind === "reset" ? fallback(current) : item;
        drafts[current] = {...saved[current]};
        edit(current);
        say("轮盘" + directions[current] + (kind === "reset" ? "已恢复默认物品。" : "已保存，未发送给队友。"));
      } else {
        box.close();
        bottom();
        notify(kind === "send" ? "已私送「" + item.name + "」" : "已向全队发起「" + item.name + "」分配");
      }
    } catch {
      if (alive(ticket)) say("操作未完成，请检查当前房间后重试。", true);
    } finally {
      if (alive(ticket)) lock(false);
    }
  }

  for (const [id, direction] of Object.entries(directions)) {
    const b = button(direction + " · " + collection[id][0]);
    b.dataset.slot = id;
    b.append(art(fallback(id)), direction);
    b.onclick = () => edit(id);
    slots.append(b);
  }
  for (const [id, [title]] of Object.entries(collection)) {
    const b = button("使用图标 · " + title);
    b.dataset.iconId = id;
    b.append(art(fallback(id)));
    b.onclick = () => {
      drafts[current].icon = id;
      delete drafts[current].art;
      preview();
    };
    icons.append(b);
  }
  name.oninput = note.oninput = () => {
    Object.assign(drafts[current], {name:name.value, description:note.value});
    preview();
  };
  byId("forge-import").onclick = () => file.click();
  file.onchange = async () => {
    const selected = file.files[0], ticket = generation;
    file.value = "";
    if (!selected || busy || !alive(ticket)) return;
    if (!/^image\/(png|jpeg|webp)$/.test(selected.type) || selected.size > 2 * 1024 * 1024) return say(fileHint, true);
    lock(true);
    try {
      const data = await importArt(selected);
      if (!alive(ticket)) return;
      if (!data) return say(fileHint, true);
      drafts[current].art = data;
      preview();
    } catch {
      if (alive(ticket)) say(fileHint, true);
    } finally {
      if (alive(ticket)) lock(false);
    }
  };
  for (const id of ["save", "reset", "send", "drop"]) byId("forge-" + id).onclick = () => run(id);
  byId("forge-close").onclick = () => box.close();
  box.oncancel = event => { if (busy) event.preventDefault(); };
  box.onclose = () => {
    generation++;
    name.value = note.value = file.value = "";
    send.textContent = send.title = "";
    recipient = session = null;
    for (const b of slots.children) b.firstElementChild.replaceWith(art(fallback(b.dataset.slot)));
    byId("forge-preview").replaceChildren();
    for (const id of Object.keys(directions)) { delete drafts[id]; delete saved[id]; }
  };
  api.onState(next => {
    if (!box.open) return;
    if (!next.room || next.session !== session) box.close();
    else destinations(next);
  });
  const shortcut = button("自定义橙装");
  shortcut.id = "forge-gift";
  shortcut.textContent = "自定义橙装";
  shortcut.onclick = byId("forge-open").onclick = open;
  byId("gifts").prepend(shortcut);
}
