import {auth,loginBoard,setPassword,logout,listenEvents,getMyRole} from "./firebase-client.js";
import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
const $=s=>document.querySelector(s);
let verified=false,stop=null,adminMode=false;
function lock(){verified=false;adminMode=false;if($("#password-form"))clearPasswordDialogs();if(window.adminResetButton)window.adminResetButton.hidden=true;if($("#share-board"))$("#share-board").hidden=true;document.body.classList.add("locked");$("#access-gate").hidden=false;}
function unlock(){verified=true;document.body.classList.remove("locked");$("#access-gate").hidden=true;loadFirebaseEvents();}
async function verify(){
  if(!auth.currentUser||auth.currentUser.getIdTokenResult===undefined){lock();return;}
  const claims=(await auth.currentUser.getIdTokenResult()).claims;
  if(claims.ssmlArrangement!==true){lock();return;}
  stop?.();
  const role=await getMyRole();if(role!=="admin"&&role!=="board"){lock();return;}adminMode=role==="admin";if(window.adminResetButton)window.adminResetButton.hidden=!adminMode;if($("#share-board"))$("#share-board").hidden=!adminMode;
  if(adminMode){unlock();return;}
  stop=listenEvents(()=>unlock(),()=>{lock();$("#access-error").textContent="Økta er ikkje gyldig. Logg inn på nytt.";});
}
onAuthStateChanged(auth,()=>{if(!auth.currentUser){lock();return;}verify().catch(err=>{$("#access-error").textContent="Kunne ikkje kontrollere økta: "+(err.code||err.message);lock();});});
$("#access-form").addEventListener("submit",async e=>{
 e.preventDefault();const b=$("#access-form button");b.disabled=true;$("#access-error").textContent="Kontrollerer passord …";
 try{await loginBoard($("#access-code").value);$("#access-code").value="";$("#access-error").textContent="Innlogga. Kontrollerer tilgang …";await Promise.race([verify(),new Promise((_,reject)=>setTimeout(()=>reject(new Error("Tidsavbrot ved tilgangskontroll")),12000))]);if(!verified)await new Promise((resolve,reject)=>{let n=0;const check=()=>{if(verified)return resolve();if(++n>=40)return reject(new Error("Tilgangen kunne ikkje stadfestast"));setTimeout(check,250);};check();});$("#access-error").textContent="";}
 catch(err){const code=String(err?.code||"");const messages={"functions/permission-denied":"Passordet vart ikkje godkjent.","functions/resource-exhausted":"For mange forsøk. Vent 15 minutt.","functions/internal":"Firebase har ein intern feil. Vi må sjå funksjonsloggen.","auth/invalid-custom-token":"Firebase avviste innloggingstokenet.","auth/operation-not-allowed":"Firebase Auth må aktiverast for innlogging."};$("#access-error").textContent=(messages[code]||"Innlogging feila: "+(code||err?.message||"ukjend feil"));console.error(err);}
 finally{b.disabled=false;}
});
const dialog=document.createElement("dialog");
dialog.innerHTML='<form id="password-form" class="fields"><h2 id="password-dialog-heading">Passord og komitétilgang</h2><select id="password-slot" hidden aria-hidden="true" tabindex="-1"></select><div id="committee-password-tools"><p class="pw-state" id="password-configured" role="status">Kontrollerer passord …</p><p id="password-state-hint"></p><div id="password-actions" class="pw-actions"><button type="button" class="secondary" id="password-show" disabled>Vis passord</button><button type="button" class="primary" id="password-edit">Endre passord</button></div><div id="password-reveal" hidden><output id="password-revealed" aria-label="Komitépassord"></output><button type="button" id="password-copy" class="secondary">Kopier passord</button></div><p id="password-link"></p><div class="pw-actions"><button type="button" class="secondary" id="open-share-committee">Del lenkje og passord</button><button type="button" class="secondary" id="copy-committee-link">Kopier lenkje</button></div></div><div id="password-edit-fields" hidden><label>Nytt passord<input id="password-new" type="password" minlength="6" maxlength="128" autocomplete="new-password" required disabled></label><label>Gjenta passord<input id="password-repeat" type="password" minlength="6" maxlength="128" autocomplete="new-password" required disabled></label><p id="password-edit-hint"></p><div class="pw-actions"><button class="primary" type="submit" disabled>Lagre passord</button><button class="secondary" type="button" id="password-edit-cancel">Avbryt</button></div></div><p id="password-status" role="status" aria-live="polite"></p><button class="secondary pw-close" type="button" id="password-cancel">Lukk</button></form>';
dialog.classList.add("committee-password-dialog");
dialog.setAttribute("aria-label","Passord og komitétilgang");
document.body.appendChild(dialog);
$("#copy-committee-link").onclick=async()=>{const url=$("#copy-committee-link").dataset.url;if(!url)return;try{await navigator.clipboard.writeText(url);$("#copy-committee-link").textContent="✓ Lenka er kopiert";}catch{const field=document.createElement("textarea");field.value=url;document.body.appendChild(field);field.select();const copied=document.execCommand("copy");field.remove();$("#copy-committee-link").textContent=copied?"✓ Lenka er kopiert":"Kunne ikkje kopiere";}};
const shareDialog=document.createElement("dialog");
shareDialog.className="committee-share-dialog";
shareDialog.innerHTML='<form id="share-committee-form" class="fields"><h2 style="margin:0 0 6px">Del med komiteen</h2><p style="margin:0 0 12px;color:#536f7b">Ferdig melding med lenkje og passord.</p><label>Komitépassord (skriv inn det gjeldande)<input id="share-password" type="text" required autocomplete="off" spellcheck="false" placeholder="Passordet de har valt"></label><label>Melding<textarea id="share-message" rows="8" readonly style="width:100%;min-height:165px"></textarea></label><p id="share-status" role="status" style="font-size:12px;color:#526f7b"></p><div class="stack"><button type="button" class="primary" id="share-native">Del melding</button><button type="button" class="secondary" id="share-copy">Kopier heile meldinga</button><button type="button" class="secondary" id="share-close">Lukk</button></div></form>';
document.body.appendChild(shareDialog);
let shareEventName="",shareUrl="",shareTicket=0;
function shareText(){const pw=$("#share-password").value;return "Hei!\n\nDu er invitert til komitéarbeidet for "+shareEventName+" i Samnanger Skulemusikklag.\n\nOpne komitésida her:\n"+shareUrl+"\n\nPassord: "+(pw||"[skriv inn passord]")+"\n\nHelsing styret i Samnanger Skulemusikklag";}
function updateShareText(){$("#share-message").value=shareText();$("#share-status").textContent="";}
$("#share-password").addEventListener("input",updateShareText);
$("#share-close").onclick=()=>shareDialog.close();
shareDialog.addEventListener("close",()=>{shareTicket++;$("#share-password").value="";$("#share-message").value="";});
$("#share-copy").onclick=async()=>{if(!$("#share-password").value){$("#share-status").textContent="Skriv inn komitépassordet først.";return;}try{await navigator.clipboard.writeText(shareText());$("#share-status").textContent="✓ Heile meldinga er kopiert."; }catch(err){$("#share-message").focus();$("#share-message").select();$("#share-status").textContent="Kopier den markerte meldinga med Ctrl+C."; }};
$("#share-native").onclick=async()=>{if(!$("#share-password").value){$("#share-status").textContent="Skriv inn komitépassordet først.";return;}const msg=shareText();if(navigator.share){try{await navigator.share({title:"Komité – "+shareEventName,text:msg});}catch(err){if(err.name!=="AbortError")$("#share-status").textContent="Deling feila. Bruk «Kopier heile meldinga».";}}else{try{await navigator.clipboard.writeText(msg);$("#share-status").textContent="Meldinga er kopiert. Lim ho inn i SMS, Messenger eller e-post.";}catch{$("#share-message").select();$("#share-status").textContent="Marker teksten og kopier med Ctrl+C.";}}};
let passwordState={configured:null,canReveal:false},passwordTicket=0,passwordStatusTicket=0,revealTimer=null,passwordSaving=false,revealPending=false;
function hidePassword(){
 clearTimeout(revealTimer);revealTimer=null;
 $("#password-revealed").textContent="";
 $("#password-reveal").hidden=true;
 $("#password-show").textContent="Vis passord";
}
function clearPasswordDialogs(){
 passwordTicket++;shareTicket++;hidePassword();
 $("#password-new").value="";$("#password-repeat").value="";
 $("#share-password").value="";$("#share-message").value="";
 if(dialog.open)dialog.close();if(shareDialog.open)shareDialog.close();
}
function editPassword(open){
 const board=$("#password-slot").value==="board";
 $("#password-edit-fields").hidden=!open;
 $("#password-new").disabled=!open;$("#password-repeat").disabled=!open;
 $("#password-form button[type=submit]").disabled=!open||passwordSaving;
 $("#password-edit").disabled=open||passwordSaving;$("#password-show").disabled=open||!passwordState.canReveal||revealPending;
 $("#password-new").minLength=board?10:6;
 $("#password-repeat").minLength=board?10:6;
 $("#password-edit-cancel").hidden=board;
 $("#password-edit-hint").textContent=board?"Bruk minst 10 teikn.":"Bruk minst 6 teikn. Eit nytt passord fører til at komiteen må logge inn på nytt. Etter Firebase-oppdateringa kan det same passordet registrerast utan å stengje ute komiteen.";
 if(open){hidePassword();$("#password-new").focus();}
 else{$("#password-new").value="";$("#password-repeat").value="";}
}
function renderPasswordState(info){
 passwordState=info;hidePassword();
 const configured=$("#password-configured"),hint=$("#password-state-hint");
 configured.dataset.state=info.configured===true?"set":info.configured===false?"unset":"unknown";
 configured.textContent=info.configured===true?"✓ Passord er sett":info.configured===false?"Passord er ikkje sett":"Passordstatus er ikkje stadfesta";
 hint.textContent=info.configured===true&&!info.canReveal?"Passordet er lagra, men kan ikkje visast enno. Registrer det same passordet via «Endre passord» etter at Firebase er oppdatert.":info.configured===null?"Status og visning krev oppdaterte Firebase-funksjonar. Du kan framleis endre passordet.":"";
 $("#password-show").disabled=!info.canReveal||!$("#password-edit-fields").hidden||revealPending;
 $("#password-edit").textContent=info.configured===false?"Set passord":"Endre passord";
 $("#open-share-committee").disabled=info.configured===false;
}
async function refreshPasswordState(slot,ticket,fallback=null){
 const statusTicket=++passwordStatusTicket;
 try{
  const info=await invoke("arrangementCommitteePasswordStatus",{slot});
  if(dialog.open&&ticket===passwordTicket&&statusTicket===passwordStatusTicket&&$("#password-slot").value===slot)renderPasswordState({configured:info.configured===true,canReveal:info.canReveal===true});
 }catch{
  if(dialog.open&&ticket===passwordTicket&&statusTicket===passwordStatusTicket&&$("#password-slot").value===slot)renderPasswordState(fallback||{configured:null,canReveal:false});
 }
}
$("#password-show").onclick=async()=>{
 if(!$("#password-reveal").hidden){hidePassword();return;}
 if(!passwordState.canReveal||revealPending||!verified||!$("#password-edit-fields").hidden)return;
 const slot=$("#password-slot").value,ticket=passwordTicket,button=$("#password-show");
 if(slot==="board"||slot==="admin")return;
 revealPending=true;button.disabled=true;$("#password-status").textContent="";
 try{
  const result=await invoke("arrangementRevealCommitteePassword",{slot});
  if(ticket!==passwordTicket||!dialog.open||!verified||$("#password-slot").value!==slot)return;
  if(typeof result.password!=="string"||!result.password)throw Error("Passordet kunne ikkje hentast");
  $("#password-revealed").textContent=result.password;
  $("#password-reveal").hidden=false;button.textContent="Skjul passord";
  revealTimer=setTimeout(hidePassword,30000);
 }catch(err){if(ticket===passwordTicket&&dialog.open)$("#password-status").textContent="Kunne ikkje vise passordet. "+(err.message||"Prøv igjen.");}
 finally{revealPending=false;if(ticket===passwordTicket)button.disabled=!passwordState.canReveal||!$("#password-edit-fields").hidden;}
};
$("#password-copy").onclick=async()=>{
 const password=$("#password-revealed").textContent;if(!password||$("#password-reveal").hidden)return;
 try{await navigator.clipboard.writeText(password);$("#password-status").textContent="Passordet er kopiert.";}
 catch{$("#password-status").textContent="Kunne ikkje kopiere. Marker det synlege passordet.";}
};
$("#password-edit").onclick=()=>{if(revealPending)return;$("#password-status").textContent="";editPassword(true);};
$("#password-edit-cancel").onclick=()=>{$("#password-status").textContent="";editPassword(false);};
$("#open-share-committee").onclick=async()=>{
 const event=window.ssmlCurrentEvent?.();if(!event||event.id!==$("#password-slot").value)return;
 shareEventName=event.name;shareUrl=new URL("./komite/?id="+encodeURIComponent(event.id)+"&namn="+encodeURIComponent(event.name),location.href).href;
 $("#share-password").value="";updateShareText();hidePassword();const ticket=++shareTicket;shareDialog.showModal();
 if(passwordState.canReveal){
  try{const result=await invoke("arrangementRevealCommitteePassword",{slot:event.id});if(shareDialog.open&&ticket===shareTicket&&verified&&!$("#share-password").value){$("#share-password").value=result.password;updateShareText();}}
  catch{if(shareDialog.open&&ticket===shareTicket)$("#share-status").textContent="Skriv inn passordet sjølv dersom du kjenner det.";}
 }
};
$("#password-cancel").onclick=()=>{if(!passwordSaving)dialog.close();};
dialog.addEventListener("cancel",ev=>{if(passwordSaving)ev.preventDefault();});
dialog.addEventListener("close",()=>{passwordTicket++;hidePassword();editPassword(false);$("#password-status").textContent="";});
$("#committee-settings").onclick=()=>{
 const event=window.ssmlCurrentEvent?.();if(!event||!verified||passwordSaving)return;
 const slot=event.id,ticket=++passwordTicket;
 $("#password-dialog-heading").textContent="Passord og komitétilgang";
 $("#committee-password-tools").hidden=false;
 $("#password-slot").innerHTML="";
 $("#password-status").textContent="";
 const option=document.createElement("option");option.value=slot;option.textContent=event.name;$("#password-slot").appendChild(option);
 const url=new URL("./komite/",location.href);url.searchParams.set("id",slot);
 $("#password-link").textContent="Komitélenkje: "+url.href;
 $("#copy-committee-link").dataset.url=url.href;
 $("#copy-committee-link").textContent="Kopier lenkje";
 editPassword(false);renderPasswordState({configured:null,canReveal:false});
 $("#password-configured").textContent="Kontrollerer passord …";$("#password-state-hint").textContent="";
 dialog.showModal();refreshPasswordState(slot,ticket);
};
$("#password-form").addEventListener("submit",async e=>{
 e.preventDefault();if(passwordSaving||$("#password-edit-fields").hidden)return;
 const slot=$("#password-slot").value,password=$("#password-new").value,ticket=passwordTicket;
 if(password!==$("#password-repeat").value){$("#password-status").textContent="Passorda er ikkje like.";return;}
 const button=$("#password-form button[type=submit]");passwordSaving=true;button.disabled=true;
 $("#password-edit-cancel").disabled=true;$("#password-cancel").disabled=true;
 try{
  const result=await setPassword(slot,password);
  if(ticket!==passwordTicket||!dialog.open)return;
  $("#password-status").textContent=slot==="board"?"Styrepassordet er endra.":result?.canReveal?"Passordet er lagra. Det kan no visast.":"Passordet er lagra. Visning krev oppdatert Firebase.";
  if(slot!=="board"){renderPasswordState({configured:true,canReveal:result?.canReveal===true});await refreshPasswordState(slot,ticket,{configured:true,canReveal:result?.canReveal===true});}
  editPassword(false);
 }catch(err){if(ticket===passwordTicket&&dialog.open)$("#password-status").textContent="Kunne ikkje lagre passordet: "+(err.message||"ukjend feil");}
 finally{passwordSaving=false;button.disabled=$("#password-edit-fields").hidden;$("#password-edit-cancel").disabled=false;$("#password-cancel").disabled=false;$("#password-edit").disabled=!$("#password-edit-fields").hidden;}
});
const resetButton=document.createElement("button");
resetButton.type="button";
resetButton.textContent="Tilbakestill styrepassord";
resetButton.className="secondary";
resetButton.style.cssText="margin-top:12px;width:100%;text-align:center;padding:12px 16px;border-radius:12px;font-weight:650";
resetButton.hidden=true;
resetButton.onclick=()=>{
 if(!adminMode||passwordSaving)return;passwordTicket++;hidePassword();
 $("#password-dialog-heading").textContent="Tilbakestill styrepassord";
 $("#password-slot").innerHTML='<option value="board">Styrepassord</option>';
 $("#committee-password-tools").hidden=true;$("#password-status").textContent="";
 dialog.showModal();editPassword(true);
};
window.adminResetButton=resetButton;
$("#home").appendChild(resetButton);

let revision=0,writeQueue=Promise.resolve(),loading=false,pendingWrites=0;
const syncMessage=document.createElement("p");
syncMessage.className="muted small";
syncMessage.textContent="Firebase: ventar på tilkopling";
// Sync status is kept for diagnostics but not displayed on the home screen.
const migrationButton=document.createElement("button");
migrationButton.className="secondary";
migrationButton.textContent="Overfør eksisterande arrangement til Firebase";
migrationButton.hidden=true;
$("#home").appendChild(migrationButton);
const invoke=async(name,data)=>{
 const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js");
 return (await httpsCallable(getFunctions(auth.app,"europe-west1"),name)(data)).data;
};
window.ssmlReopenEvaluation=async slot=>invoke("arrangementEvaluation",{slot,action:"reopen",days:14});
window.ssmlLoadHistory=async()=>{const data=await invoke("arrangementHistoryRead",{});return data.events||[];};
window.ssmlArchiveMove=slot=>{
 if(!verified||!window.ssmlFirebaseReady) return Promise.reject(Error("Logg inn og last inn arrangementa på nytt."));
 pendingWrites++;
 const operation=writeQueue.then(async()=>{
  const result=await invoke("arrangementArchiveMove",{slot,revision});
  revision=result.revision;
  window.ssmlSetEvents(result.events);
  syncMessage.textContent="Firebase: arrangementet er flytta til arkivet";
  return result;
 }).finally(()=>{pendingWrites--;});
 writeQueue=operation.catch(()=>{});
 operation.catch(()=>{if(verified&&!pendingWrites)loadFirebaseEvents();});
 return operation;
};
async function loadFirebaseEvents(){
 if(loading||pendingWrites)return;
 loading=true;
 try{
  const data=await invoke("arrangementReadAll",{});
  if(pendingWrites)return;
  revision=data.revision;
  window.ssmlFirebaseReady=true;
  if(data.exists){
   window.ssmlSetEvents(data.events);
   syncMessage.textContent="Firebase: arrangementa er synkroniserte";
  }else{
   syncMessage.textContent="Firebase er tom. Overfør dei eksisterande arrangementa før du endrar noko.";
   migrationButton.hidden=false;
  }
 }catch(err){
  window.ssmlFirebaseReady=false;
  syncMessage.textContent="Firebase er ikkje tilgjengeleg: "+(err.code||err.message);
 }finally{loading=false;}
}
window.ssmlSaveEvents=events=>{
 const snapshot=structuredClone(events);
 pendingWrites++;
 const operation=writeQueue.then(async()=>{
  const result=await invoke("arrangementWriteAll",{events:snapshot,revision});
  revision=result.revision;
  syncMessage.textContent="Firebase: lagra";
 }).finally(()=>{pendingWrites--;});
 writeQueue=operation.catch(err=>{window.ssmlFirebaseReady=false;syncMessage.textContent="Lagring feila: "+(err.code||err.message)+". Last inn sida på nytt.";});
 return operation;
};
migrationButton.onclick=async()=>{
 const local=JSON.parse(localStorage.getItem("ssml-arrangement-demo-v1")||"null");
 if(!Array.isArray(local)||!local.length){syncMessage.textContent="Ingen lokal sikkerheitskopi funnen på denne eininga.";return;}
 if(!confirm("Overføre "+local.length+" arrangement til Firebase? Dette blir hovudregisteret."))return;
 migrationButton.disabled=true;
 try{
  const current=await invoke("arrangementReadAll",{});
  if(current.exists){syncMessage.textContent="Firebase inneheld allereie arrangement. Overføring avbroten.";return;}
  const result=await invoke("arrangementWriteAll",{events:local,revision:0});
  revision=result.revision;
  window.ssmlFirebaseReady=true;
  window.ssmlSetEvents(local);
  migrationButton.hidden=true;
  syncMessage.textContent="Firebase: "+local.length+" arrangement overførte";
 }catch(err){syncMessage.textContent="Overføring feila: "+(err.code||err.message);}
 finally{migrationButton.disabled=false;}
};

// Hent endringar frå komiteane utan å forstyrre pågåande lagring.
setInterval(()=>{if(verified&&window.ssmlFirebaseReady&&!loading&&!pendingWrites)loadFirebaseEvents();},3000);
window.addEventListener("focus",()=>{if(verified&&window.ssmlFirebaseReady)loadFirebaseEvents();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&verified&&window.ssmlFirebaseReady)loadFirebaseEvents();});

$("#board-logout").addEventListener("click",async()=>{const button=$("#board-logout");button.disabled=true;try{stop?.();stop=null;window.ssmlFirebaseReady=false;await logout();lock();$("#access-error").textContent="Du er logga ut.";}catch(err){alert("Kunne ikkje logge ut: "+(err.message||"ukjend feil"));}finally{button.disabled=false;}});

window.ssmlBoardContacts=(action,extra={})=>invoke("arrangementBoardContacts",{action,...extra});
window.ssmlChildren=(action,extra={})=>invoke("arrangementChildren",{action,...extra});
