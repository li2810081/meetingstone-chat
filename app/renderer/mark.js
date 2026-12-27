"use strict";
function draw({unread, hotkey}) {
 const n=Math.max(0,Number(unread)||0);
 document.body.classList.toggle("waiting",n>0);
 document.getElementById("count").textContent=n?(n>99?"99+":String(n)):(hotkey===false?"···":"F10");
}
let ready=false;
window.mark.onState(state=>{ready=true;draw(state)});
window.mark.getState().then(state=>{if(!ready&&state)draw(state)});
document.getElementById("open").onclick=()=>window.mark.open();
document.getElementById("wheel").onclick=()=>window.mark.wheel();
document.oncontextmenu=e=>{e.preventDefault();window.mark.hide()};
