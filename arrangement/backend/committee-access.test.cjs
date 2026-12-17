"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync(__dirname+"/index.js","utf8");
const start=source.indexOf("function evaluationTodayOslo()");
const end=source.indexOf("exports.arrangementEvaluation=",start);
const context=vm.createContext({Intl,Date,admin:{firestore:{Timestamp:{fromMillis:x=>x}}}});
vm.runInContext(source.slice(start,end),context);
function test(today, assertions){
 vm.runInContext("evaluationTodayOslo=()=>"+JSON.stringify(today),context);
 for(const [expression,expected] of assertions)assert.equal(vm.runInContext(expression,context),expected,expression);
}
test("2026-12-18",[
 ["accessDeadline({date:'2026-12-17',open:true})","2026-12-31"],
 ["fullCommitteeAccess({date:'2026-12-17',open:true})",true],
 ["fullCommitteeAccess({date:'2026-12-17',open:false})",false],
 ["fullCommitteeAccess({date:'2026-11-01',open:true})",false],
 ["fullCommitteeAccess({date:'2026-11-01',open:true,accessUntil:'2026-12-18'})",true],
 ["fullCommitteeAccess({date:'2026-12-17',open:true,accessUntil:'2026-12-17'})",false],
 ["fullCommitteeAccess({open:true})",true],
 ["evaluationIsOpen({date:'2026-12-18',open:true},{})",false],
 ["evaluationIsOpen({date:'2026-12-17',open:true},{})",true],
 ["evaluationIsOpen({date:'2026-12-17',open:true,accessUntil:'2026-12-17'},{})",false],
 ["osloEndExclusive('2026-12-18')",Date.parse("2026-12-18T23:00:00Z")],
 ["osloEndExclusive('2026-08-15')",Date.parse("2026-08-15T22:00:00Z")],
 ["osloEndExclusive('2026-03-28')",Date.parse("2026-03-28T23:00:00Z")],
 ["osloEndExclusive('2026-03-29')",Date.parse("2026-03-29T22:00:00Z")],
 ["osloEndExclusive('2026-10-24')",Date.parse("2026-10-24T22:00:00Z")],
 ["osloEndExclusive('2026-10-25')",Date.parse("2026-10-25T23:00:00Z")]
]);
console.log("Committee access deadline tests passed.");
