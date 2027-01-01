"use strict";
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {defineSecret} = require("firebase-functions/params");
const admin = require("firebase-admin");
const crypto = require("node:crypto");
admin.initializeApp();
const db = admin.firestore();
const bootstrap = defineSecret("SSML_ARRANGEMENT_BOOTSTRAP");
const committeePasswordSecret = defineSecret("SSML_COMMITTEE_PASSWORD_KEY");
const base = "arrangementAccess";
const credential=id=>db.doc(base+"/credentials/entries/"+id);
const session=id=>db.doc(base+"/sessions/entries/"+id);
const limit=id=>db.doc(base+"/limits/entries/"+id);
const slots = new Set(["a0","a1","a2","a3"]);
const validEventId=id=>typeof id==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(id);
function hash(value,salt){return crypto.scryptSync(value,salt,64).toString("hex");}
function validPassword(value){return typeof value==="string" && value.length>=10 && value.length<=128;}
function check(value,record){if(!record?.salt||!record?.hash)return false;const candidate=Buffer.from(hash(value,record.salt),"hex"),expected=Buffer.from(record.hash,"hex");return candidate.length===expected.length&&crypto.timingSafeEqual(candidate,expected);}
function sealed(password){const salt=crypto.randomBytes(24).toString("hex");return {salt,hash:hash(password,salt)};}
async function throttle(key){const ref=limit(crypto.createHash("sha256").update(key).digest("hex"));await db.runTransaction(async tx=>{const doc=await tx.get(ref),now=Date.now(),data=doc.data()||{};const fresh=now-(data.start||0)>15*60*1000;const count=fresh?1:(data.count||0)+1;if(count>12)throw new HttpsError("resource-exhausted","For mange forsÃ¸k. Vent 15 minutt.");tx.set(ref,{start:fresh?now:data.start,count,updatedAt:admin.firestore.FieldValue.serverTimestamp()});});}
async function login(slot,password){if(typeof password!=="string"||password.length>128)throw new HttpsError("invalid-argument","Ugyldig passord");const id=slot||"board";if(id!=="board"&&!validEventId(id))throw new HttpsError("invalid-argument","Ukjend komitÃ©");const ownerRecord=id==="board"?(await credential("admin").get()).data():null;const owner=id==="board"&&check(password,ownerRecord);const snap=await credential(id).get();const record=snap.data();if(!owner&&!check(password,record))throw new HttpsError("permission-denied","Feil kode");if(id!=="board"){const store=await db.doc("arrangementData/main").get();const match=(store.data()?.events||[]).find(e=>e.id===id);if(!match||(!match.open&&!evaluationHasEnded(match)&&!deadlinePassed(match)))throw new HttpsError("permission-denied","Komiteen er stengd");}const uid="arr_"+crypto.randomUUID();if(id!=="board"){await db.runTransaction(async tx=>{const current=await tx.get(credential(id));const eventSnap=await tx.get(arrangementStore);const event=(eventSnap.data()?.events||[]).find(e=>e.id===id);if(!event||(!event.open&&!evaluationHasEnded(event)&&!deadlinePassed(event)))throw new HttpsError("permission-denied","Komiteen er stengd");if(!check(password,current.data()))throw new HttpsError("permission-denied","Feil kode");const version=current.data()?.version||1;tx.set(db.doc("arrangementFileAccess/"+id),{version,...fileAccessFields(event)},{merge:true});tx.set(session(uid),{role:"committee",slot:id,version,createdAt:admin.firestore.FieldValue.serverTimestamp(),expiresAt:admin.firestore.Timestamp.fromMillis(Date.now()+8*60*60*1000)});});}else{await session(uid).set({role:owner?"admin":"board",slot:id,version:owner?(ownerRecord.version||1):(record.version||1),createdAt:admin.firestore.FieldValue.serverTimestamp(),expiresAt:admin.firestore.Timestamp.fromMillis(Date.now()+8*60*60*1000)});}const token=await admin.auth().createCustomToken(uid,{ssmlArrangement:true,role:owner?"admin":id==="board"?"board":"committee",slot:id,sessionExpiresAt:Date.now()+8*60*60*1000});return {token};}
exports.arrangementLogin=onCall({region:"europe-west1",enforceAppCheck:false},async request=>{const slot=request.data?.slot||"board";await throttle("login:"+slot+":"+(request.rawRequest.ip||"unknown"));return login(slot,request.data?.password);});
async function requireBoard(request){if(!request.auth?.uid)throw new HttpsError("unauthenticated","Logg inn");const snap=await session(request.auth.uid).get();const s=snap.data();const cred=await credential(s?.role==="admin"?"admin":"board").get();if(!["board","admin"].includes(s?.role)||!s.expiresAt||s.expiresAt.toMillis()<=Date.now()||s.version!==cred.data()?.version)throw new HttpsError("permission-denied","Ingen styretilgang");}
exports.arrangementInitialize=onCall({region:"europe-west1",secrets:[bootstrap]},async request=>{const initial=request.data?.password;if(!validPassword(initial))throw new HttpsError("invalid-argument","Bruk minst 10 teikn");if(request.data?.bootstrapSecret!==bootstrap.value())throw new HttpsError("permission-denied","Feil oppsettnÃ¸kkel");const ref=credential("board");await db.runTransaction(async tx=>{if((await tx.get(ref)).exists)throw new HttpsError("already-exists","Styrekoden er allereie sett");tx.create(ref,{...sealed(initial),version:1});});return {ok:true};});
// Only the board may query or recover a committee credential. Board/admin
// credentials are never eligible for reversible storage or retrieval.
function committeeCredentialSlot(slot){
 if(!validEventId(slot)||slot==="board"||slot==="admin")throw new HttpsError("invalid-argument","Ukjend komité");
 return slot;
}
function requireCommitteeEvent(snapshot,slot){
 if(!(snapshot.data()?.events||[]).some(event=>event.id===slot))throw new HttpsError("not-found","Arrangementet finst ikkje");
}
function committeeKey(){
 const encoded=String(committeePasswordSecret.value()||"").trim();
 const key=Buffer.from(encoded,"base64");
 if(key.length!==32||key.toString("base64")!==encoded)throw new HttpsError("failed-precondition","Krypteringsnøkkelen er ikkje konfigurert");
 return key;
}
function committeePasswordAad(slot,version){return Buffer.from(JSON.stringify(["ssml-committee-password",slot,version]),"utf8");}
function encryptCommitteePassword(password,slot,version,key){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",key,iv,{authTagLength:16});
 cipher.setAAD(committeePasswordAad(slot,version));
 const ciphertext=Buffer.concat([cipher.update(password,"utf8"),cipher.final()]);
 return {format:1,iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")};
}
function hasRecoverablePassword(record){
 const encrypted=record?.encryptedPassword;
 return !!(record?.salt&&record?.hash&&encrypted?.format===1&&typeof encrypted.iv==="string"&&typeof encrypted.tag==="string"&&typeof encrypted.ciphertext==="string");
}
function decryptCommitteePassword(record,slot,key){
 const encrypted=record.encryptedPassword;
 const decipher=crypto.createDecipheriv("aes-256-gcm",key,Buffer.from(encrypted.iv,"base64"),{authTagLength:16});
 decipher.setAAD(committeePasswordAad(slot,record.version));
 decipher.setAuthTag(Buffer.from(encrypted.tag,"base64"));
 const password=Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext,"base64")),decipher.final()]).toString("utf8");
 if(!check(password,record))throw Error("Credential mismatch");
 return password;
}
exports.arrangementCommitteePasswordStatus=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const slot=committeeCredentialSlot(request.data?.slot);
 const [arrangements,stored]=await Promise.all([arrangementStore.get(),credential(slot).get()]);
 requireCommitteeEvent(arrangements,slot);
 const record=stored.data();
 return {configured:!!(record?.salt&&record?.hash),canReveal:hasRecoverablePassword(record)};
});
exports.arrangementRevealCommitteePassword=onCall({region:"europe-west1",secrets:[committeePasswordSecret]},async request=>{
 await requireBoard(request);
 const slot=committeeCredentialSlot(request.data?.slot);
 const [arrangements,stored]=await Promise.all([arrangementStore.get(),credential(slot).get()]);
 requireCommitteeEvent(arrangements,slot);
 const record=stored.data();
 if(!hasRecoverablePassword(record))throw new HttpsError("failed-precondition","Passordet må registrerast på nytt før det kan visast");
 try{
  const password=decryptCommitteePassword(record,slot,committeeKey());
  return {password};
 }catch{
  throw new HttpsError("failed-precondition","Passordet kan ikkje visast. Registrer det på nytt.");
 }
});
exports.arrangementSetPassword=onCall({region:"europe-west1",secrets:[committeePasswordSecret]},async request=>{
 await requireBoard(request);
 const slot=request.data?.slot,password=request.data?.password,board=slot==="board";
 if(board)await requireAdminSession(request);else committeeCredentialSlot(slot);
 if(board?!validPassword(password):!(typeof password==="string"&&password.length>=6&&password.length<=128))throw new HttpsError("invalid-argument",board?"Bruk minst 10 teikn":"Bruk minst 6 teikn");
 const key=board?null:committeeKey(),ref=credential(slot);
 return db.runTransaction(async tx=>{
  const old=await tx.get(ref),record=old.data();
  if(!board)requireCommitteeEvent(await tx.get(arrangementStore),slot);
  // Re-entering the existing committee password only adds its encrypted
  // representation. It must not invalidate committee sessions.
  const same=!board&&check(password,record);
  const nextVersion=same?(record.version||1):(record?.version||0)+1;
  if(board)tx.set(ref,{...sealed(password),version:nextVersion});
  else{
   const credentials=same?{salt:record.salt,hash:record.hash}:sealed(password);
   tx.set(ref,{...credentials,version:nextVersion,encryptedPassword:encryptCommitteePassword(password,slot,nextVersion,key)});
   tx.set(db.doc("arrangementFileAccess/"+slot),{version:nextVersion},{merge:true});
  }
  return {ok:true,changed:!same,canReveal:!board};
 });
});

exports.arrangementSetOpen=onCall({region:"europe-west1"},async request=>{
  await requireBoard(request);
  const slot=request.data?.slot;
  if(!slots.has(slot)||typeof request.data?.open!=="boolean")throw new HttpsError("invalid-argument","Ugyldig komitÃ©");
  const ref=db.doc("arrangementEvents/"+slot);
  await db.runTransaction(async tx=>{
   const snap=await tx.get(arrangementStore),events=snap.data()?.events||[];
   const event=events.find(e=>e.id===slot);
   if(event){event.open=request.data.open;tx.update(arrangementStore,{events,revision:snap.data().revision+1,updatedAt:admin.firestore.FieldValue.serverTimestamp()});}
   tx.set(ref,{open:request.data.open},{merge:true});
   tx.set(db.doc("arrangementFileAccess/"+slot),event?fileAccessFields(event):{open:false},{merge:true});
  });
  return {ok:true};
});
exports.arrangementImport=onCall({region:"europe-west1"},async request=>{
  await requireBoard(request);
  const events=request.data?.events;
  if(!Array.isArray(events)||events.length>100)throw new HttpsError("invalid-argument","Ugyldig sikkerheitskopi");
  const normalized=events.map((event,i)=>{
    if(!event||typeof event.name!=="string"||event.name.length>200||!Array.isArray(event.tasks)||!Array.isArray(event.people)||!Array.isArray(event.messages))throw new HttpsError("invalid-argument","Ugyldig arrangement");
    if(event.tasks.length+event.people.length+event.messages.length>400)throw new HttpsError("invalid-argument","For mange oppfÃ¸ringar");
    const id=slots.has(event.id)?event.id:"extra_"+i+"_"+crypto.randomBytes(6).toString("hex");
    return {id,event};
  });
  const exists=await Promise.all(normalized.map(({id})=>db.doc("arrangementEvents/"+id).get()));
  if(exists.some(x=>x.exists))throw new HttpsError("already-exists","Eitt eller fleire arrangement finst allereie. Ingen data er endra.");
  for(const {event} of normalized){
    if(event.tasks.some(t=>typeof t?.text!=="string"||t.text.length>1000))throw new HttpsError("invalid-argument","Ugyldig oppgÃ¥ve");
  }
  for(const {id,event} of normalized){
    const ref=db.doc("arrangementEvents/"+id);
    const batch=db.batch();
    batch.create(ref,{name:event.name,year:String(event.year||""),date:String(event.date||""),open:false,importedAt:admin.firestore.FieldValue.serverTimestamp()});
    for(const task of event.tasks){if(typeof task.text!=="string"||task.text.length>1000)throw new HttpsError("invalid-argument","Ugyldig oppgÃ¥ve");batch.create(ref.collection("tasks").doc(),{text:task.text,done:!!task.done});}
    for(const person of event.people){batch.create(ref.collection("members").doc(),{name:String(person.name||"").slice(0,150),phone:String(person.phone||"").slice(0,80),email:String(person.email||"").slice(0,180)});}
    for(const message of event.messages){batch.create(ref.collection("messages").doc(),{sender:String(message.sender||"").slice(0,100),text:String(message.text||"").slice(0,2000),createdAt:admin.firestore.FieldValue.serverTimestamp()});}
    await batch.commit();
  }
  return {ok:true,imported:normalized.length};
});

async function requireAdmin(request){
 if(!request.auth?.uid)throw new HttpsError("unauthenticated","Logg inn som administrator");
 const snap=await db.doc("arrangementAccess/admin/owner").get();
 if(!snap.exists||snap.data().uid!==request.auth.uid||request.auth.token.firebase?.sign_in_provider!=="google.com")throw new HttpsError("permission-denied","Berre administrator");
}
exports.arrangementClaimAdmin=onCall({region:"europe-west1",secrets:[bootstrap]},async request=>{
 if(!request.auth?.uid||request.auth.token.firebase?.sign_in_provider!=="google.com")throw new HttpsError("unauthenticated","Logg inn med Google");
 if(request.data?.bootstrapSecret!==bootstrap.value())throw new HttpsError("permission-denied","Feil administratornÃ¸kkel");
 const ref=db.doc("arrangementAccess/admin/owner");
 await db.runTransaction(async tx=>{
  if((await tx.get(ref)).exists)throw new HttpsError("already-exists","Administrator er allereie registrert");
  tx.create(ref,{uid:request.auth.uid,createdAt:admin.firestore.FieldValue.serverTimestamp()});
 });
 return {ok:true};
});
exports.arrangementAdminSetBoardPassword=onCall({region:"europe-west1"},async request=>{
 await requireAdmin(request);
 const password=request.data?.password;
 if(!validPassword(password))throw new HttpsError("invalid-argument","Bruk minst 10 teikn");
 const ref=credential("board");
 await db.runTransaction(async tx=>{
  const old=await tx.get(ref);
  tx.set(ref,{...sealed(password),version:(old.data()?.version||0)+1});
 });
 return {ok:true};
});

async function requireAdminSession(request){
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError("unauthenticated","Logg inn");
 const record=(await session(uid).get()).data();
 const cred=(await credential("admin").get()).data();
 if(record?.role!=="admin"||!record.expiresAt||record.expiresAt.toMillis()<=Date.now()||record.version!==cred?.version)throw new HttpsError("permission-denied","Berre administrator");
}

exports.arrangementCreateAdminPassword=onCall({region:"europe-west1",secrets:[bootstrap]},async request=>{
 const password=request.data?.password;
 if(!validPassword(password))throw new HttpsError("invalid-argument","Bruk minst 10 teikn");
 if(request.data?.bootstrapSecret!==bootstrap.value())throw new HttpsError("permission-denied","Feil oppsettnÃ¸kkel");
 const ref=credential("admin");
 await db.runTransaction(async tx=>{
  if((await tx.get(ref)).exists)throw new HttpsError("already-exists","Administratorpassord finst");
  tx.create(ref,{...sealed(password),version:1});
 });
 return {ok:true};
});
exports.arrangementMyRole=onCall({region:"europe-west1"},async request=>{
 if(!request.auth?.uid)return {role:"none"};
 const record=(await session(request.auth.uid).get()).data();
 if(!record?.expiresAt||record.expiresAt.toMillis()<=Date.now())return {role:"none"};
 const cred=(await credential(record.role==="admin"?"admin":record.slot).get()).data();
 return {role:record.version===cred?.version?record.role:"none"};
});

const arrangementStore=db.doc("arrangementData/main");
// Offentleg, avgrensa metadata til innloggingssida. Ingen persondata eller meldingar.
const boardContactsRef=db.doc("arrangementData/boardContacts");
exports.arrangementBoardContacts=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const action=request.data?.action||"read";
 if(action==="read"){const snap=await boardContactsRef.get();return {members:snap.data()?.members||[]};}
 if(!["save","delete"].includes(action))throw new HttpsError("invalid-argument","Ugyldig handling");
 const member=request.data?.member,id=request.data?.id;
 if(action==="save"&&(!member||typeof member.name!=="string"||!member.name.trim()||member.name.length>120||["role","phone","email"].some(k=>typeof member[k]!=="string"||member[k].length>200)))throw new HttpsError("invalid-argument","Ugyldig styremedlem");
 if(action==="delete"&&typeof id!=="string")throw new HttpsError("invalid-argument","Ugyldig ID");
 return db.runTransaction(async tx=>{
  const snap=await tx.get(boardContactsRef);const members=snap.data()?.members||[];
  if(action==="save"){
   const next={id:typeof member.id==="string"&&member.id?member.id:crypto.randomUUID(),name:member.name.trim(),role:member.role.trim(),phone:member.phone.trim(),email:member.email.trim()};
   const i=members.findIndex(m=>m.id===next.id);
   if(i>=0)members[i]=next;else members.push(next);
  }else{const i=members.findIndex(m=>m.id===id);if(i>=0)members.splice(i,1);}
  tx.set(boardContactsRef,{members});return {members};
 });
});
const childrenRef=db.doc("arrangementData/children");
const childKey=v=>String(v||"").trim().normalize("NFKC").toLocaleLowerCase("nb-NO").replace(/\\s+/g," ");
exports.arrangementChildren=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const action=request.data?.action||"read";
 if(action==="read"){const snap=await childrenRef.get();return {children:snap.data()?.children||[]};}
 if(!["save","delete"].includes(action))throw new HttpsError("invalid-argument","Ugyldig handling");
 const child=request.data?.child,id=request.data?.id;
 if(action==="save"&&(!child||!String(child.firstName||"").trim()||!String(child.lastName||"").trim()))throw new HttpsError("invalid-argument","Fornamn og etternamn er pÃ¥kravd");
 return db.runTransaction(async tx=>{
  const snap=await tx.get(childrenRef),children=snap.data()?.children||[];
  if(action==="save"){
   const next={id:String(child.id||crypto.randomUUID()),firstName:String(child.firstName).trim(),lastName:String(child.lastName).trim(),corps:String(child.corps||"").trim(),instrument:String(child.instrument||"").trim(),parent1:String(child.parent1||"").trim(),phone1:String(child.phone1||"").trim(),email1:String(child.email1||"").trim(),parent2:String(child.parent2||"").trim(),phone2:String(child.phone2||"").trim(),email2:String(child.email2||"").trim()};
   if(Object.values(next).some(v=>v.length>200))throw new HttpsError("invalid-argument","For lang tekst");
   if(children.some(c=>c.id!==next.id&&childKey(c.firstName)===childKey(next.firstName)&&childKey(c.lastName)===childKey(next.lastName)))throw new HttpsError("already-exists","Dette barnet er allereie registrert.");
   const index=children.findIndex(c=>c.id===next.id);
   if(index<0)children.push(next);else children[index]=next;
  }else if(action==="delete"){const index=children.findIndex(c=>c.id===id);if(index>=0)children.splice(index,1);}
  tx.set(childrenRef,{children});return {children};
 });
});
exports.arrangementPublicName=onCall({region:"europe-west1"},async request=>{
 const slot=request.data?.slot;
 if(!validEventId(slot))throw new HttpsError("invalid-argument","Ugyldig arrangement");
 const snap=await arrangementStore.get();
 const event=(snap.data()?.events||[]).find(e=>e.id===slot);
 if(!event)return {name:null,accessState:"unavailable"};
 // Only disclose the same public name plus a coarse access state; never credentials or event contents.
 const accessState=fullCommitteeAccess(event)?"open":(evaluationHasEnded(event)||deadlinePassed(event))?"limited":"closed";
 return {name:String(event.name||"").slice(0,150),accessState};
});
// Legacy automatic snapshots remain untouched. Manual snapshots are independent so a move never overwrites an older backup.
const archiveCollection=db.collection("arrangementHistory");
const manualArchiveCollection=db.collection("arrangementManualArchive");
const archiveBucket=admin.storage().bucket();
async function archiveEventFiles(slot){
 const prefix="arrangementFiles/"+slot+"/",destination="arrangementArchiveFiles/"+slot+"/";
 const [originals]=await archiveBucket.getFiles({prefix});
 const files=[];
 for(const source of originals){
  if(source.name===prefix||source.name.endsWith("/"))continue;
  const name=source.name.slice(prefix.length);
  if(!name||name.includes("/"))continue;
  const target=archiveBucket.file(destination+name);
  const [exists]=await target.exists();
  if(!exists)await source.copy(target);
  files.push({name,path:target.name});
 }
 return files;
}
// Include existing archive copies, even if the original file was removed later.
async function archiveInventory(slot){
 const prefix="arrangementArchiveFiles/"+slot+"/";
 const [existing]=await archiveBucket.getFiles({prefix});
 return existing.filter(f=>f.name.startsWith(prefix)&&f.name!==prefix&&!f.name.slice(prefix.length).includes("/")).map(f=>({name:f.name.slice(prefix.length),path:f.name}));
}
async function preserveArchiveFiles(slot){
 await archiveEventFiles(slot);
 return archiveInventory(slot);
}
async function archiveRecord(slot){
 const manual=await manualArchiveCollection.doc(slot).get();
 if(manual.exists)return manual;
 const legacy=await archiveCollection.doc(slot).get();
 return legacy;
}
exports.arrangementArchiveMove=onCall({region:"europe-west1",timeoutSeconds:540},async request=>{
 await requireBoard(request);
 const slot=request.data?.slot,revision=request.data?.revision;
 if(!validEventId(slot)||!Number.isInteger(revision))throw new HttpsError("invalid-argument","Ugyldig arrangement");
 const initial=await arrangementStore.get(),event=(initial.data()?.events||[]).find(e=>e.id===slot);
 if(!event)throw new HttpsError("not-found","Arrangementet finst ikkje");
 if(initial.data().revision!==revision)throw new HttpsError("aborted","Data er endra. Last inn på nytt.");
 if(!evaluationHasEnded(event))throw new HttpsError("failed-precondition","Arrangementet må vere avslutta før arkivering");
 // Never delete original storage objects. If copying fails, the event stays active.
 const files=await preserveArchiveFiles(slot);
 return db.runTransaction(async tx=>{
  const fresh=await tx.get(arrangementStore),ref=manualArchiveCollection.doc(slot),existing=await tx.get(ref);
  const current=fresh.data()?.events||[],latest=current.find(e=>e.id===slot);
  if(!latest||existing.exists)throw new HttpsError("aborted","Arrangementet er allereie flytta eller endra. Last inn på nytt.");
  if(fresh.data().revision!==revision||!evaluationHasEnded(latest))throw new HttpsError("aborted","Data er endra. Last inn på nytt.");
  const remaining=current.filter(e=>e.id!==slot);
  // Snapshot every field, including messages, contacts, committee lead, about text and all task fields.
  tx.create(ref,{event:latest,archivedAt:admin.firestore.FieldValue.serverTimestamp(),files,filesComplete:true});
  tx.update(arrangementStore,{events:remaining,revision:revision+1,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  tx.set(db.doc("arrangementFileAccess/"+slot),{open:false,updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return {events:remaining,revision:revision+1};
 });
});
exports.arrangementArchiveFiles=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const slot=request.data?.slot,action=request.data?.action||"list";
 if(!validEventId(slot))throw new HttpsError("invalid-argument","Ugyldig arrangement");
 const record=await archiveRecord(slot);
 if(!record.exists)throw new HttpsError("not-found","Arrangementet er ikkje arkivert");
 const event=record.data().event;
 if(action==="list"){
  // Reconcile new uploads before returning the file inventory.
  const files=await preserveArchiveFiles(slot);
  await record.ref.set({files,filesComplete:true,filesCheckedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return {files:files.map(f=>({name:f.name.replace(/^[0-9]+_[a-z0-9]+_/,""),key:f.name}))};
 }
 if(action==="url"){
  const key=request.data?.key;
  if(typeof key!=="string"||key.length>220||key.includes("/")||key==="."||key==="..")throw new HttpsError("invalid-argument","Ugyldig fil");
  const target=archiveBucket.file("arrangementArchiveFiles/"+slot+"/"+key);
  const [exists]=await target.exists();if(!exists)throw new HttpsError("not-found","Fila finst ikkje i arkivet");
  const [url]=await target.getSignedUrl({version:"v4",action:"read",expires:Date.now()+5*60*1000});
  return {url};
 }
 throw new HttpsError("invalid-argument","Ukjend handling");
});
// Evaluation is stored separately so that reopening never changes the original archive snapshot.
const evaluationCollection=db.collection("arrangementEvaluations");
function evaluationTodayOslo(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Oslo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function evaluationDate(event){const date=String(event.date||"");if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;const d=new Date(date+"T12:00:00Z");return Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==date?null:date;}
function evaluationHasEnded(event){const date=evaluationDate(event);return date!==null&&date<evaluationTodayOslo();}
function validDate(value){return typeof value==="string"&&evaluationDate({date:value})===value;}
function accessDeadline(event){
 if(validDate(event.accessUntil))return event.accessUntil;
 const date=evaluationDate(event);if(!date)return null;
 const end=new Date(date+"T12:00:00Z");end.setUTCDate(end.getUTCDate()+14);return end.toISOString().slice(0,10);
}
function deadlinePassed(event){const end=accessDeadline(event);return !!end&&evaluationTodayOslo()>end;}
function fullCommitteeAccess(event){return event?.open===true&&!deadlinePassed(event);}
function osloEndExclusive(date){
 const next=new Date(date+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+1);
 const offset=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Oslo",timeZoneName:"shortOffset"}).formatToParts(next).find(p=>p.type==="timeZoneName").value;
 const match=/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(offset);
 if(!match)throw new Error("Kunne ikkje rekne ut norsk tidssone");
 const minutes=(Number(match[2])*60+Number(match[3]||0))*(match[1]==="+"?1:-1);
 return admin.firestore.Timestamp.fromMillis(next.getTime()-minutes*60000);
}
function fileAccessFields(event){
 const end=accessDeadline(event);
 return {open:event.open===true,accessUntil:end?osloEndExclusive(end):null};
}
function accessInfo(event){
 return {fullAccess:fullCommitteeAccess(event),accessUntil:accessDeadline(event),requestPending:!!event.accessRequest};
}
function evaluationIsOpen(event,settings){
 const date=evaluationDate(event);if(!date||!evaluationHasEnded(event))return false;
 return fullCommitteeAccess(event)||(!event.accessUntil&&(settings?.reopenUntil?.toMillis?.()||0)>Date.now());
}
exports.arrangementEvaluation=onCall({region:"europe-west1"},async request=>{
 const slot=request.data?.slot,action=request.data?.action;
 if(!validEventId(slot))throw new HttpsError("invalid-argument","Ugyldig arrangement");
 const board=action==="reopen"||action==="board-read";
 if(board)await requireBoard(request);else await requireCommittee(request,slot);
 const snap=await arrangementStore.get();const event=(snap.data()?.events||[]).find(e=>e.id===slot);
 if(!event)throw new HttpsError("not-found","Arrangementet finst ikkje");
 const ref=evaluationCollection.doc(slot);
 if(action==="reopen"){
  const days=request.data?.days===14?14:null;
  if(!days)throw new HttpsError("invalid-argument","Ugyldig periode");
  if(!evaluationHasEnded(event))throw new HttpsError("failed-precondition","Evaluering kan først opnast dagen etter arrangementet");
  await ref.set({reopenUntil:admin.firestore.Timestamp.fromMillis(Date.now()+days*86400000),updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
 }else if(action==="save"){
  const fields=request.data?.fields;
  if(!fields||typeof fields!=="object"||Array.isArray(fields)||!["good","improve","tips"].every(k=>typeof fields[k]==="string"&&fields[k].length<=4000))throw new HttpsError("invalid-argument","Ugyldig evaluering");
  await db.runTransaction(async tx=>{const existing=await tx.get(ref);const fresh=await tx.get(arrangementStore);const current=(fresh.data()?.events||[]).find(e=>e.id===slot);if(!current||!evaluationIsOpen(current,existing.data()))throw new HttpsError("permission-denied","Evalueringsperioden er avslutta");tx.set(ref,{fields:{good:fields.good.trim(),improve:fields.improve.trim(),tips:fields.tips.trim()},updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});});
 }else if(!["read","board-read"].includes(action))throw new HttpsError("invalid-argument","Ukjend handling");
 const record=(await ref.get()).data()||{};
 return {fields:record.fields||{good:"",improve:"",tips:""},open:evaluationIsOpen(event,record),notStarted:!evaluationHasEnded(event),reopenUntil:record.reopenUntil?.toDate().toISOString()||null,deadline:event.date};
});
exports.arrangementHistoryRead=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const [current,manual,legacy]=await Promise.all([arrangementStore.get(),manualArchiveCollection.get(),archiveCollection.get()]);
 const active=new Set((current.data()?.events||[]).map(e=>e.id));
 const records=new Map();
 // Old snapshots for still-active arrangements are backups, not archive entries.
 for(const doc of legacy.docs)if(!active.has(doc.id))records.set(doc.id,doc);
 for(const doc of manual.docs)if(!active.has(doc.id))records.set(doc.id,doc);
 const events=await Promise.all([...records.values()].map(async d=>{
  const event=d.data().event;
  const evaluation=(await evaluationCollection.doc(d.id).get()).data();
  return {...event,evaluation:evaluation?.fields||null};
 }));
 return {events};
});
exports.arrangementReadAll=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const snap=await arrangementStore.get();
 return {exists:snap.exists,events:snap.exists?snap.data().events:[],revision:snap.exists?snap.data().revision:0};
});
exports.arrangementWriteAll=onCall({region:"europe-west1"},async request=>{
 await requireBoard(request);
 const events=request.data?.events,revision=request.data?.revision;
 if(!Array.isArray(events)||events.length>100||!Number.isInteger(revision)||JSON.stringify(events).length>800000)throw new HttpsError("invalid-argument","Ugyldige arrangementsdata");
 for(const e of events){if(!e||typeof e.id!=="string"||typeof e.name!=="string"||(e.accessUntil!=null&&e.accessUntil!==""&&!validDate(e.accessUntil))||!Array.isArray(e.tasks)||!Array.isArray(e.people)||!Array.isArray(e.messages))throw new HttpsError("invalid-argument","Ugyldig arrangement");}
 return db.runTransaction(async tx=>{
  const old=await tx.get(arrangementStore);
  const current=old.exists?old.data().revision:0;
  if(current!==revision)throw new HttpsError("aborted","Data er endra frå ei anna eining. Last inn på nytt.");
  if((old.data()?.events||[]).some(e=>evaluationHasEnded(e)&&!events.some(next=>next.id===e.id)))throw new HttpsError("failed-precondition","Avslutta arrangement må flyttast til arkivet, ikkje slettast.");
  const existingIds=new Set((old.data()?.events||[]).map(e=>e.id));
  for(const event of events)if(validEventId(event.id)&&!existingIds.has(event.id)&&(await tx.get(manualArchiveCollection.doc(event.id))).exists)throw new HttpsError("failed-precondition","Arkiverte arrangement kan ikkje leggjast tilbake som aktive ved vanleg lagring.");
  tx.set(arrangementStore,{events,revision:current+1,updatedAt:admin.firestore.FieldValue.serverTimestamp()});for(const event of events){if(validEventId(event.id)){tx.set(db.doc("arrangementFileAccess/"+event.id),{...fileAccessFields(event),updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});}}for(const removed of old.data()?.events||[])if(validEventId(removed.id)&&!events.some(e=>e.id===removed.id))tx.set(db.doc("arrangementFileAccess/"+removed.id),{open:false},{merge:true});

  return {revision:current+1};
 });
});

async function requireCommittee(request,slot){
 if(!validEventId(slot)||!request.auth?.uid)throw new HttpsError("unauthenticated","Logg inn");
 const record=(await session(request.auth.uid).get()).data();
 const cred=(await credential(slot).get()).data();
 if(record?.role!=="committee"||record.slot!==slot||record.version!==cred?.version||!record.expiresAt||record.expiresAt.toMillis()<=Date.now())throw new HttpsError("permission-denied","Ugyldig komitÃ©tilgang");
}
function findCommitteeEvent(events,slot){return events.findIndex(e=>e.id===slot);}
exports.arrangementCommitteeRead=onCall({region:"europe-west1"},async request=>{
 const slot=request.data?.slot;await requireCommittee(request,slot);
 const snap=await arrangementStore.get(),events=snap.data()?.events||[];
 const index=findCommitteeEvent(events,slot);
 if(index<0)throw new HttpsError("not-found","Arrangementet finst ikkje");
 const event=events[index];
 if(!fullCommitteeAccess(event)){
  if(!evaluationHasEnded(event)&&!deadlinePassed(event))throw new HttpsError("permission-denied","Komiteen er stengd");
  return {event:{id:event.id,name:event.name,date:event.date,year:event.year},evaluationOnly:true,...accessInfo(event)};
 }
 const boardSnap=await boardContactsRef.get();
 return {event,...accessInfo(event),revision:snap.data().revision,boardMembers:boardSnap.data()?.members||[]};
});
exports.arrangementRequestAccess=onCall({region:"europe-west1"},async request=>{
 const slot=request.data?.slot;await requireCommittee(request,slot);
 return db.runTransaction(async tx=>{
  const snap=await tx.get(arrangementStore),events=snap.data()?.events||[];
  const event=events.find(e=>e.id===slot);
  if(!event)throw new HttpsError("not-found","Arrangementet finst ikkje");
  if(fullCommitteeAccess(event))return {pending:false,open:true};
  if(event.accessRequest)return {pending:true};
  event.accessRequest={requestedAt:new Date().toISOString()};
  tx.update(arrangementStore,{events,revision:snap.data().revision+1,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  return {pending:true};
 });
});
function taskDescription(value){
 if(value==null)return "";
 if(typeof value!=="string"||value.length>2000)throw new HttpsError("invalid-argument","Ugyldig oppgåvebeskriving");
 return value.trim();
}
exports.arrangementCommitteeUpdate=onCall({region:"europe-west1"},async request=>{
 const slot=request.data?.slot;await requireCommittee(request,slot);
 const action=request.data?.action,taskId=request.data?.taskId,done=request.data?.done;
 const sender=request.data?.sender,text=request.data?.text,recipient=request.data?.recipient;
 const description=["task-add","task-description"].includes(action)?taskDescription(request.data?.description):"";
 if(action==="task"&&(typeof taskId!=="string"||typeof done!=="boolean"))throw new HttpsError("invalid-argument","Ugyldig oppgÃ¥ve");
 if(action==="message"&&(typeof sender!=="string"||!sender.trim()||sender.length>100||typeof text!=="string"||!text.trim()||text.length>2000))throw new HttpsError("invalid-argument","Ugyldig melding");
 if(action==="message"&&!["board","committee"].includes(recipient))throw new HttpsError("invalid-argument","Vel mottakar");
 if(action==="task-add"&&(typeof text!=="string"||!text.trim()||text.length>500||typeof sender!=="string"||!sender.trim()||sender.length>100))throw new HttpsError("invalid-argument","Ugyldig oppgÃ¥ve");
 if(["task-delete","task-description"].includes(action)&&typeof taskId!=="string")throw new HttpsError("invalid-argument","Ugyldig oppgÃ¥ve");
 if(!["task","task-add","task-delete","task-description","message","note-add","note-edit","note-delete"].includes(action))throw new HttpsError("invalid-argument","Ukjend handling");
 return db.runTransaction(async tx=>{
  const snap=await tx.get(arrangementStore);
  if(!snap.exists)throw new HttpsError("not-found","Ingen arrangement");
  const events=snap.data().events,index=findCommitteeEvent(events,slot);
  if(index<0||!fullCommitteeAccess(events[index]))throw new HttpsError("permission-denied","Komiteen er stengd");
  const event=events[index];
  if(action==="task"){
   const task=event.tasks.find(t=>t.id===taskId);
   if(!task)throw new HttpsError("not-found","OppgÃ¥va finst ikkje");
   task.done=done;
  }else if(action==="task-add"){
   if(event.tasks.length>=300)throw new HttpsError("resource-exhausted","For mange oppgÃ¥ver");
   event.tasks.push({id:crypto.randomUUID(),text:text.trim(),description,done:false,createdBy:"committee",createdByUid:request.auth.uid,creatorName:sender.trim()});
  }else if(action==="task-description"){
   const task=event.tasks.find(t=>t.id===taskId);
   if(!task)throw new HttpsError("not-found","Oppgåva finst ikkje");
   task.description=description;
  }else if(action==="task-delete"){
   const index=event.tasks.findIndex(t=>t.id===taskId);
   if(index<0)throw new HttpsError("not-found","OppgÃ¥va finst ikkje");
   if(event.tasks[index].createdBy!=="committee"||event.tasks[index].createdByUid!==request.auth.uid)throw new HttpsError("permission-denied","Du kan berre slette eigne oppgÃ¥ver frÃ¥ denne innlogginga");
   event.tasks.splice(index,1);
  }else if(action==="note-delete"){
  const noteId=request.data?.noteId;
  if(typeof noteId!=="string"||!noteId.trim())
    throw new HttpsError("invalid-argument","Ugyldig notat");
  if(!Array.isArray(event.notes))
    throw new HttpsError("not-found","Notatet finst ikkje");
  const index=event.notes.findIndex(n=>n.id===noteId);
  if(index<0)
    throw new HttpsError("not-found","Notatet finst ikkje");
  event.notes.splice(index,1);
}else if(action==="note-edit"){
  const noteId=request.data?.noteId;
  const title=request.data?.title;
  if(typeof noteId!=="string"||
     typeof title!=="string"||!title.trim()||title.length>120||
     typeof sender!=="string"||!sender.trim()||sender.length>100||
     typeof text!=="string"||!text.trim()||text.length>2000)
    throw new HttpsError("invalid-argument","Ugyldig notat");
  event.notes=Array.isArray(event.notes)?event.notes:[];
  const note=event.notes.find(n=>n.id===noteId);
  if(!note)throw new HttpsError("not-found","Notatet finst ikkje");
  note.title=title.trim();
  note.text=text.trim();
  note.author=sender.trim();
  note.updatedAt=new Date().toLocaleString("nn-NO",{timeZone:"Europe/Oslo"});
}else if(action==="note-add"){if(typeof request.data?.title!=="string"||!request.data.title.trim()||request.data.title.length>120)throw new HttpsError("invalid-argument","Ugyldig overskrift");if(typeof sender!=="string"||!sender.trim()||sender.length>100||typeof text!=="string"||!text.trim()||text.length>2000)throw new HttpsError("invalid-argument","Ugyldig notat");event.notes=Array.isArray(event.notes)?event.notes:[];if(event.notes.length>=500)throw new HttpsError("resource-exhausted","For mange notat");event.notes.push({id:crypto.randomUUID(),title:request.data.title.trim(),author:sender.trim(),text:text.trim(),date:new Date().toLocaleString("nn-NO",{timeZone:"Europe/Oslo"})});}else{event.messages.push({id:crypto.randomUUID(),sender:sender.trim(),text:text.trim(),recipient,role:"committee",date:new Date().toLocaleString("nn-NO",{timeZone:"Europe/Oslo"})});
  }
  tx.update(arrangementStore,{events,revision:snap.data().revision+1,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  return {ok:true};
 });
});


