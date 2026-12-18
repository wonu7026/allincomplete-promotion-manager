// Shared storage adapter. The original UI is unchanged; only persistence is shared.
// Access is enforced by Firebase Authentication and Firestore security rules.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { getFirestore, doc, collection, getDocs, runTransaction, onSnapshot, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

const config = {
  apiKey: "AIzaSyDu2TQdIJGtTNu_F4Ok_CM6pcn9D30mmiw",
  authDomain: "allincomplete-promo-manager.firebaseapp.com",
  projectId: "allincomplete-promo-manager",
  appId: "1:847341354356:web:d7111997635870f8a2c021",
  messagingSenderId: "847341354356"
};
const ownerEmail = 'won.u7026@gmail.com';
const app = initializeApp(config), auth = getAuth(app), db = getFirestore(app);
const workspace = collection(db, 'workspace');
const known = {};
const baseline = {};
const device = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
let resolveReady, rejectReady, initialized = false;
const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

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
function isListKey(key){return ['aic-promotion-demo-v1','aic-promotion-tasks-v1'].includes(key)}
function isOpKey(key){return key==='aic-promotion-operations-v6'}

async function write(key, value) {
  if(!auth.currentUser)throw new Error('계정에 로그인해야 저장할 수 있습니다.');
  const ref=storageKey(key), next=String(value), base=baseline[key];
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
  baseline[key]=updated;known[key]=updated;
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
async function initFor(user) {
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
      if(!(name in known)){known[name]=value;baseline[name]=value;return}
      if(known[name]!==value && d.client!==device && !change.doc.metadata.hasPendingWrites)otherChange=true;
      known[name]=value;
    });
    if(otherChange && typeof window.aicFirebaseChanged==='function')window.aicFirebaseChanged();
  },err=>{console.error('Firestore realtime listener',err)});
  if(user.email===ownerEmail)setupMemberControl();
}
function setupMemberControl(){
  if(document.getElementById('aicInviteTeam'))return;
  const el=document.createElement('button');
  el.id='aicInviteTeam';el.textContent='팀원 초대';
  Object.assign(el.style,{position:'fixed',bottom:'15px',left:'15px',zIndex:'9000',background:'#273138',color:'#fff',border:'0',borderRadius:'7px',padding:'8px 10px',fontSize:'11px',cursor:'pointer'});
  el.onclick=async()=>{
    const addr=prompt('초대할 팀원의 Google 계정 이메일을 입력하세요.\n초대된 팀원만 공용 데이터를 볼 수 있습니다.');
    if(!addr)return;
    const email=addr.trim().toLowerCase();
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){alert('이메일 형식을 확인해 주세요.');return}
    try{await setDoc(doc(db,'teamMembers',email),{email,addedAt:serverTimestamp()});alert(email+' 계정에 데이터 접근 권한을 부여했습니다.\n팀원에게 이 사이트 링크를 공유하세요.')}
    catch(err){alert('초대 실패: '+(err.message||err))}
  };
  document.body.appendChild(el);
}
window.AIC_FIREBASE={ready,save:write,signIn:()=>signInWithPopup(auth,provider),currentUser:()=>auth.currentUser};
onAuthStateChanged(auth,user=>{
  if(!user){if(typeof window.aicFirebaseNeedsLogin==='function')window.aicFirebaseNeedsLogin();return}
  initFor(user).catch(err=>rejectReady(err));
},err=>rejectReady(err));
