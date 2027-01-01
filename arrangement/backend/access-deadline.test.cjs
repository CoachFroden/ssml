const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),begin=html.indexOf('function eventDay('),end=html.indexOf('function openDeadlineDialog(',begin);
const toggle=html.split('\n').find(line=>line.startsWith("$('#toggle-access').onclick="));
assert(begin>=0&&end>begin&&toggle);const buttons={'#toggle-access':{},'#set-access-deadline':{}};
let selected='true',event={id:'julekonsert',date:'2026-12-17',open:true,accessUntil:'2026-12-31'},dialog=null,saves=0;
const context={$:s=>buttons[s],document:{querySelector:()=>({getAttribute:()=>selected})},window:{ssmlFirebaseReady:true,ssmlSaveEvents:async()=>{saves++}},current:()=>event,events:[event],openDeadlineDialog:id=>{dialog=id},renderDetail:()=>{},renderEvents:()=>{},alert:()=>{}};
vm.createContext(context);vm.runInContext(html.slice(begin,end),context);context.accessToday=()=> '2027-01-01';vm.runInContext(toggle,context);
(async()=>{
 context.renderAccessControls(event);assert.equal(buttons['#toggle-access'].textContent,'Opne for komité');assert.equal(buttons['#set-access-deadline'].hidden,true);
 await buttons['#toggle-access'].onclick();assert.equal(dialog,'julekonsert');assert.equal(saves,0);assert.equal(event.open,true);
 event.accessUntil='2027-01-15';context.renderAccessControls(event);assert.equal(buttons['#toggle-access'].textContent,'Lukk for komité');assert.equal(buttons['#set-access-deadline'].hidden,false);
 selected='false';context.renderAccessControls(event);assert.equal(buttons['#set-access-deadline'].hidden,true);
 await buttons['#toggle-access'].onclick();assert.equal(event.open,false);assert.equal(saves,1);
 assert(html.includes('["set-access-deadline","toggle-access","committee-settings"]'));
 console.log('PASS: expired access opens deadline dialog without changes, active access shows extension, close saves, hidden outside access tab.');
})().catch(e=>{console.error(e);process.exit(1)});
