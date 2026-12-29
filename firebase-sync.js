// Shared storage adapter. The original UI is unchanged; only persistence is shared.
// Access is enforced by Firebase Authentication and Firestore security rules.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getFirestore, doc, collection, getDocs, runTransaction, onSnapshot, serverTimestamp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

const config = {
  apiKey: "AIzaSyDu2TQdIJGtTNu_F4Ok_CM6pcn9D30mmiw",
  authDomain: "allincomplete-promo-manager.firebaseapp.com",
  projectId: "allincomplete-promo-manager",
  appId: "1:847341354356:web:d7111997635870f8a2c021",
  messagingSenderId: "847341354356"
};
const app = initializeApp(config), db = getFirestore(app);
const workspace = collection(db, 'workspace');
const known = {};
const baseline = {};
const device = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
let resolveReady, rejectReady, initialized = false;
const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });

function safeJson(s, fallback) {try{return JSON.parse(s)}catch{return fallback}}
function parseArray(s) {const p=safeJson(s,[]);return Array.isArray(p)?p:[]}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function newMergedArray(base, changed, server){
  const prev = new Map((base||[]).map(v=>[String(v.id), v]));
  const next = new Map((changed||[]).map(v=>[String(v.id), v]));
  const out = new Map((server||[]).map(v=>[String(v.id),v]));
  for(const [id,v] of next){if(!prev.has(id)||!same(prev.get(id),v))out.set(id,v)}
  for(const id of prev.keys()){if(!next.has(id))out.delete(id)}
  return [...out.values()];
}
function mergeOperation(base, changed, current){
  let res = {...current};
  for(const section of ['shipping','stockout','samples','contacts','shared']){
    res[section] = newMergedArray(base?.[section]||[],changed?.[section]||[],current?.[section]||[]);
  }
  return res;
}
function storageKey(key){return doc(db,'workspace',encodeURIComponent(key))}
const LIVE_KEYS=['aic-promotion-comments-v1','aic-team-members-v1'];
const writing={};
function isListKey(key){return ['aic-promotion-demo-v1','aic-promotion-tasks-v1',...LIVE_KEYS].includes(key)}
// Hands a newer value to the open page. False means the page still has unsaved edits of its own.
function pushLive(key,value){return typeof window.aicLiveUpdate==='function'&&window.aicLiveUpdate(key,value)}
function isOpKey(key){return key==='aic-promotion-operations-v6'}

// Comment saves run one at a time, so an older save can never land on top of a newer one.
let chain=Promise.resolve();
const missed={};
function write(key,value){
  if(!LIVE_KEYS.includes(key))return writeNow(key,value);
  writing[key]=(writing[key]||0)+1;
  const run=chain.then(()=>writeNow(key,value)).finally(()=>{writing[key]--;if(!writing[key])missed[key]=[]});
  chain=run.catch(()=>{});
  return run;
}
async function writeNow(key, value) {
  const live=LIVE_KEYS.includes(key);
  const ref=storageKey(key), next=String(value), base=live?(baseline[key]??'[]'):baseline[key];
  const updated=await runTransaction(db, async tx=>{
    const snap=await tx.get(ref), server=snap.exists()?String(snap.data().value??''):null;
    let result=next;
    if(server!==null && base!==undefined && isOpKey(key)){
      result=JSON.stringify(mergeOperation(safeJson(base,{}),safeJson(next,{}),safeJson(server,{})));
    }else if(server!==null && base!==undefined && isListKey(key)){
      result=JSON.stringify(newMergedArray(parseArray(base),parseArray(next),parseArray(server)));
    }
    tx.set(ref,{value:result,client:device,updatedAt:serverTimestamp()});
    return result;
  });
  // A colleague's save may have arrived right after ours, before this line ran.
  const seen=missed[key]||[], latest=live&&seen.includes(updated)?seen[seen.length-1]:updated;
  known[key]=latest;
  // The baseline must be what this page actually shows, or the next save would drop other people's items.
  baseline[key]=!live||(writing[key]===1&&pushLive(key,latest))?latest:next;
  return {ok:true,version:Date.now()+':'+device};
}
async function importPriorBrowserRecords(data) {
  // Never overwrite existing cloud items. Only bring in entries created on this device.
  const key='aic-promotion-operations-v6', local=localStorage.getItem(key);
  if(!local)return;
  const legacy=safeJson(local,null);
  if(!legacy||typeof legacy!=='object')return;
  const ref=storageKey(key);
  const merged=await runTransaction(db, async tx=>{
    const snap=await tx.get(ref);
    if(!snap.exists()){tx.set(ref,{value:JSON.stringify(legacy),client:device,updatedAt:serverTimestamp()});return JSON.stringify(legacy)}
    const current=safeJson(snap.data().value,{});
    let count=0;
    for(const section of ['shipping','stockout','samples','contacts','shared']){
      const existing=Array.isArray(current[section])?current[section]:[];
      const ids=new Set(existing.map(x=>String(x.id)));
      const additions=(Array.isArray(legacy[section])?legacy[section]:[]).filter(x=>x&&x.id&&!ids.has(String(x.id)));
      if(additions.length){current[section]=existing.concat(additions);count+=additions.length}
    }
    if(count)tx.set(ref,{value:JSON.stringify(current),client:device,updatedAt:serverTimestamp()});
    return JSON.stringify(current);
  });
  data[key]=merged;
}
async function initFor() {
  if(initialized)return;
  const q=await getDocs(workspace);
  const data={};
  q.forEach(snap=>{const name=decodeURIComponent(snap.id);data[name]=String(snap.data().value??'')});
  await importPriorBrowserRecords(data);
  for(const [k,v] of Object.entries(data)){known[k]=v;baseline[k]=v}
  initialized=true;
  resolveReady({data,version:Date.now()+':loaded'});
  onSnapshot(workspace, snap=>{
    let otherChange=false;
    snap.docChanges().forEach(change=>{
      if(change.type==='removed')return;
      const name=decodeURIComponent(change.doc.id), d=change.doc.data();
      const value=String(d.value??'');
      if(LIVE_KEYS.includes(name)){
        if(change.doc.metadata.hasPendingWrites)return;
        if(writing[name]){(missed[name]=missed[name]||[]).push(value);return}
        known[name]=value;
        if(baseline[name]!==value&&pushLive(name,value))baseline[name]=value;
        return;
      }
      if(!(name in known)){known[name]=value;baseline[name]=value;return}
      if(known[name]!==value && d.client!==device && !change.doc.metadata.hasPendingWrites)otherChange=true;
      known[name]=value;
    });
    if(otherChange && typeof window.aicFirebaseChanged==='function')window.aicFirebaseChanged();
  },err=>{console.error('Firestore realtime listener',err)});
}
window.AIC_FIREBASE={ready,save:write};
initFor().catch(err=>rejectReady(err));
