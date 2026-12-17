"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const src=fs.readFileSync(__dirname+"/index.js","utf8");
const start=src.indexOf("function taskDescription(value)");
const end=src.indexOf("\n});",src.indexOf("exports.arrangementCommitteeUpdate=",start))+4;
const event={id:"event",open:true,tasks:[{id:"existing",text:"Original task",done:true}],messages:[],notes:[]};
const snapshot={exists:true,data:()=>({events:[event],revision:1})};
const ctx=vm.createContext({
 exports:{},HttpsError:Error,onCall:(_opts,fn)=>fn,requireCommittee:async()=>{},
 arrangementStore:{},db:{runTransaction:fn=>fn({get:async()=>snapshot,update:()=>{}})},
 fullCommitteeAccess:e=>e.open,findCommitteeEvent:(events,slot)=>events.findIndex(e=>e.id===slot),
 evaluationHasEnded:()=>false,admin:{firestore:{FieldValue:{serverTimestamp:()=>0}}},
 crypto:{randomUUID:()=>"new-task"},console
});
vm.runInContext(src.slice(start,end),ctx);
const call=data=>ctx.exports.arrangementCommitteeUpdate({data:{slot:"event",...data},auth:{uid:"committee"}});
(async()=>{
 for(const [v,out] of [[undefined,""],[null,""],["",""],["  Linje 1\nLinje 2  ","Linje 1\nLinje 2"],["x".repeat(2000),"x".repeat(2000)]])assert.equal(ctx.taskDescription(v),out);
 assert.throws(()=>ctx.taskDescription(42));assert.throws(()=>ctx.taskDescription("x".repeat(2001)));
 await call({action:"task-add",sender:"Test",text:"New task",description:"  Details  "});
 assert.equal(event.tasks[1].description,"Details");
 await call({action:"task-description",taskId:"existing",description:"Shared detail"});
 assert.equal(event.tasks[0].description,"Shared detail");
 assert.equal(event.tasks[0].text,"Original task");assert.equal(event.tasks[0].done,true);
 await call({action:"task-description",taskId:"existing",description:""});assert.equal(event.tasks[0].description,"");
 await assert.rejects(call({action:"task-description",taskId:"missing",description:"x"}));
 await assert.rejects(call({action:"task-description",taskId:"existing",description:"x".repeat(2001)}));
 event.open=false;
 await assert.rejects(call({action:"task-description",taskId:"existing",description:"No access"}));
 assert.equal(event.tasks[0].description,"");
 console.log("Task description tests passed.");
})().catch(err=>{console.error(err);process.exitCode=1});
