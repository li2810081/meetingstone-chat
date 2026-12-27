"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {sector,placement,people,pageFor,makeWheel,SECTORS}=require("../wheel-controller");
function seat(names=["秋林"]){
  let pos={x:640,y:440},frame,proc,escape,visible=false;
  const sent=[];
  const state={session:"live",room:{},target:"",peers:names.map((name,i)=>({name,mid:"user-"+i}))};
  const screen={getCursorScreenPoint:()=>pos,getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:1280,height:880}})};
  const win={webContents:{send:(_,m)=>{frame=m},setZoomFactor(){}},setIgnoreMouseEvents(){},isVisible:()=>visible,
    hide:()=>{visible=false},showInactive:()=>{visible=true},moveTop(){},isDestroyed:()=>false,setBounds(){}};
  const wheel=makeWheel({screen,win,get:()=>state,perform:(action,mid)=>{sent.push([action,mid]);return {ok:true,message:action}},
    shortcuts:{register:(k,cb)=>{escape=cb;return true},unregister(){escape=null}},
    launch:()=>{proc=new EventEmitter();proc.stdout=new EventEmitter();proc.kill=()=>{};return proc}});
  return {wheel,sent,state,open(){wheel.open("F8",true)},move:(dx,dy)=>{pos={x:640+dx,y:440+dy}},
    key:t=>proc.stdout.emit("data",t),visible:()=>visible,frame:()=>frame,escape:()=>escape()};
}
test("eight compass headings, radial dead zone and multi-display fitting",()=>{
 assert.deepEqual(SECTORS,["order","watch","roll","drop","friend","wave","cup","random"]);
 for(let i=0;i<8;i++){const a=i*Math.PI/4;assert.equal(sector(254+150*Math.sin(a),254-150*Math.cos(a)),i)}
 for(const point of [[254,254],[254,205],[0,0],[NaN,90],[3,370]])assert.equal(sector(...point),-1);
 assert.deepEqual(placement({x:-1366,y:0,width:1366,height:750},{x:-2,y:740}),{x:-508,y:242,width:508,height:508});
 assert.equal(placement({x:0,y:0,width:420,height:364},{x:50,y:40}).width,364);
});
test("hold, move, release once to the only friend",()=>{
 const a=seat();a.open();a.key("do");a.key("wn\r\n");a.move(140,0);a.key("up\n");a.key("up\n");
 assert.deepEqual(a.sent,[["roll","user-0"]]);assert.equal(a.frame().mode,"result");a.wheel.reset();
});
test("tap stays open and click selects without changing the current chat",()=>{
 const a=seat();a.open();a.key("tap\n");assert.equal(a.frame().mode,"click");a.wheel.pick(254,96);
 assert.deepEqual(a.sent,[["order","user-0"]]);assert.equal(a.state.target,"");a.wheel.reset();
});
test("return to center, escape, cancel, and stale session all send nothing",()=>{
 for(const k of ["center","escape","cancel","session"]){
  const a=seat();a.open();a.key("down\n");a.move(0,-140);
  if(k==="center")a.move(0,0);
  if(k==="escape")a.escape();
  if(k==="cancel")a.key("cancel\n");
  if(k==="session")a.state.session="changed";
  a.key("up\n");assert(!a.visible());assert.equal(a.sent.length,0);a.wheel.reset();
 }
});
test("same names, choosing a friend, then disconnect mid-gesture",()=>{
 const a=seat(["秋林","秋林"]);a.wheel.open();a.wheel.pick(254,114);
 assert.equal(a.frame().mode,"friend");assert.notEqual(a.frame().peers[0].name,a.frame().peers[1].name);
 assert(!a.sent.length);a.wheel.pick(254,396);assert.deepEqual(a.sent,[["order","user-1"]]);
 a.open();a.key("down\n");a.state.peers.pop();a.move(140,0);a.key("up\n");assert.equal(a.sent.length,1);assert.equal(a.frame().ok,false);
 a.wheel.reset();
});
test("friend pagination and switching without sending",()=>{
 const a=seat(Array.from({length:19},(_,i)=>"队友"+i));const peers=people(a.state.peers);
 assert(pageFor(peers,0)[7].more);assert.equal(pageFor(peers,2).length,6);
 a.wheel.open();a.wheel.pick(254,394);a.wheel.pick(154,154);a.wheel.pick(254,114);
 assert.equal(a.sent.length,0);a.wheel.open();a.wheel.pick(114,254);
 assert.deepEqual(a.sent,[["cup","user-7"]]);a.wheel.reset();
});
test("edge placement cannot trigger a motionless release",()=>{
 const a=seat();a.move(-637, -427);a.open();a.key("down\nup\n");assert(!a.sent.length);assert(!a.visible());
});
test("no peers and no pending choice cannot turn into a public message",()=>{
 const a=seat([]);a.wheel.open();a.wheel.pick(254,114);assert(!a.sent.length);assert.equal(a.frame().ok,false);a.wheel.reset();
});
