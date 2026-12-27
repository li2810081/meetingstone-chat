"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {itemInfo}=require("../loot.js");
const item={name:"开会免疫披风",description:"免疫临时开会。",icon:"tank"};
test("fixed-size custom pixels contain no paths, URLs or arbitrary metadata",()=>{
 const art=Buffer.alloc(44*44*4,127).toString("base64");
 assert.deepEqual(itemInfo({...item,art,file:"secret",link:"url"}),{...item,art});
 for(const bad of ["http://test.invalid/a","file:/a","a".repeat(10328),art.slice(3),{},null])assert.equal(itemInfo({...item,art:bad}),null);
});
test("custom item has a bounded, visible label and a built-in icon",()=>{
 for(const change of [{name:" "},{name:"\u202eabc"},{icon:"../image"},{icon:"constructor"},{name:"书".repeat(25)},{description:"界".repeat(81)}]){
  assert.equal(itemInfo({...item,...change}),null);
 }
 assert.deepEqual(itemInfo(item),item);
});
