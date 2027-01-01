const fs=require('node:fs'),crypto=require('node:crypto'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').join(__dirname,'index.js'),'utf8');
class HttpsError extends Error{constructor(code,message){super(message);this.code=code;}}
const store=new Map(),ref=path=>({path,get:async()=>({data:()=>structuredClone(store.get(path))})});
const db={doc:ref,runTransaction:async fn=>{const pending=[];const result=await fn({get:r=>r.get(),set:(r,v,o)=>pending.push([r,v,o])});for(const [r,v,o] of pending)store.set(r.path,structuredClone(o?.merge?{...store.get(r.path),...v}:v));return result;}};
let secret=crypto.randomBytes(32).toString('base64');
const c={crypto,Buffer,HttpsError,db,committeePasswordSecret:{value:()=>secret},exports:{},onCall:(_opts,fn)=>fn,arrangementStore:ref('arrangementData/main')};
vm.createContext(c);
vm.runInContext(source.slice(source.indexOf('const base ='),source.indexOf('async function throttle')),c);
vm.runInContext(source.slice(source.indexOf('async function requireBoard('),source.indexOf('exports.arrangementInitialize=')),c);
vm.runInContext(source.slice(source.indexOf('async function requireAdminSession('),source.indexOf('exports.arrangementCreateAdminPassword=')),c);
vm.runInContext(source.slice(source.indexOf('function committeeCredentialSlot('),source.indexOf('exports.arrangementSetOpen=')),c);
const sealed=pw=>vm.runInContext('sealed('+JSON.stringify(pw)+')',c);
const credentials=slot=>'arrangementAccess/credentials/entries/'+slot,session=id=>'arrangementAccess/sessions/entries/'+id;
const expiresAt={toMillis:()=>Date.now()+100000}; // snapshots have a Firestore-style Timestamp.
store.set(credentials('board'),{...sealed('board-test-password'),version:1});
store.set(credentials('admin'),{...sealed('admin-test-password'),version:1});
store.set(credentials('a0'),{...sealed('old-test-password'),version:5});
store.set('arrangementData/main',{events:[{id:'a0'},{id:'a1'},{id:'board'},{id:'admin'}]});
const rawDoc=db.doc;db.doc=path=>{const r=rawDoc(path);if(path.includes('/sessions/'))r.get=async()=>({data:()=>({role:(path.endsWith('/boarduser')||path.endsWith('/expireduser'))?'board':path.endsWith('/adminuser')?'admin':'committee',version:1,expiresAt:path.endsWith('/expireduser')?{toMillis:()=>Date.now()-1000}:expiresAt})});return r;};
const req=(uid,slot,password)=>({auth:uid?{uid}:null,data:{slot,password}});
const status=c.exports.arrangementCommitteePasswordStatus,reveal=c.exports.arrangementRevealCommitteePassword,set=c.exports.arrangementSetPassword;
(async()=>{
 const legacy=await status(req('boarduser','a0'));assert.equal(legacy.configured,true);assert.equal(legacy.canReveal,false);
 await assert.rejects(reveal(req('boarduser','a0')),e=>e.code==='failed-precondition');
 assert.equal((await status(req('boarduser','a1'))).configured,false);
 for(const fn of [status,reveal,set])for(const slot of ['board','admin']){
  if(fn===set&&slot==='board'){await assert.rejects(fn(req('boarduser',slot,'test-1234')),e=>e.code==='permission-denied');continue;}
  await assert.rejects(fn(req('boarduser',slot,'test-1234')),e=>e.code==='invalid-argument');
 }
 for(const fn of [status,reveal,set]){await assert.rejects(fn(req('committeeuser','a0','test-1234')),e=>e.code==='permission-denied');await assert.rejects(fn(req(null,'a0','test-1234')),e=>e.code==='unauthenticated');await assert.rejects(fn(req('expireduser','a0','test-1234')),e=>e.code==='permission-denied');await assert.rejects(fn(req('boarduser','missing','test-1234')),e=>e.code==='not-found');}
 const result=await set(req('boarduser','a0','old-test-password'));assert.equal(result.changed,false);assert.equal(store.get(credentials('a0')).version,5);
 assert.equal((await status(req('boarduser','a0'))).canReveal,true);
 assert.equal((await reveal(req('boarduser','a0'))).password,'old-test-password');
 assert(!JSON.stringify(store.get(credentials('a0'))).includes('old-test-password'));
 assert.deepEqual(Object.keys(await status(req('boarduser','a0'))).sort(),['canReveal','configured']);
 assert.equal((await set(req('boarduser','a0','new-test-password'))).changed,true);assert.equal(store.get(credentials('a0')).version,6);
 assert.equal(store.get('arrangementFileAccess/a0').version,6);
 assert.equal((await reveal(req('boarduser','a0'))).password,'new-test-password');
 store.set(credentials('a1'),structuredClone(store.get(credentials('a0'))));
 await assert.rejects(reveal(req('boarduser','a1')),e=>e.code==='failed-precondition'); // AAD binds to slot.
 secret=crypto.randomBytes(32).toString('base64');await assert.rejects(reveal(req('boarduser','a0')),e=>e.code==='failed-precondition');
 secret='invalid';await assert.rejects(set(req('boarduser','a0','other-test-password')),e=>e.code==='failed-precondition');assert.equal(store.get(credentials('a0')).version,6);
 await set(req('adminuser','board','updated-board-test-password'));assert(!store.get(credentials('board')).encryptedPassword);
 console.log('PASS: existing hash status, only board reads, no board/admin reveal, same password preserves version, changed password revokes old version, encrypted storage, wrong key/slot rejected, secret failure leaves old password intact.');
})().catch(e=>{console.error(e);process.exit(1)});
