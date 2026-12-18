/**
 * ALL IN COMPLETE — private Google Sheets data backend.
 * Bound to the user's existing operations spreadsheet. DO NOT publish sheet data to GitHub.
 * Deploy: Execute as "User accessing the web app"; Who has access "Anyone with Google account".
 * Users must have spreadsheet editor permission for writes.
 */
const AIC_CONFIG = {
  versionKey: "__version",
  spreadsheetId: "1VIGb8vVkCVXkP4sQohyM28RsflIuNhnAvD6eN-kmCq0",
  frontEnd: "https://raw.githubusercontent.com/wonu7026/allincomplete-promotion-manager/main/index.html",
  tables: {
    "aic-promotion-demo-v1": "앱_프로모션",
    "aic-promotion-tasks-v1": "앱_업무"
  },
  operationsKey:"aic-promotion-operations-v6",
  ops: {shipping:"앱_예약배송",stockout:"앱_품절",samples:"앱_샘플",contacts:"앱_플랫폼담당자",shared:"앱_공유내용"},
  settings:"앱_설정"
};
function aicSheet_(){return SpreadsheetApp.openById(AIC_CONFIG.spreadsheetId)}
function aicTable_(name){
 const sh=aicSheet_().getSheetByName(name);
 if(!sh||sh.getLastRow()<2)return [];
 const vals=sh.getDataRange().getDisplayValues(), keys=vals[0],out=[];
 for(let i=1;i<vals.length;i++){
   if(!vals[i].some(v=>v!==""))continue;
   const obj={};
   keys.forEach((k,j)=>{
     if(!k||!vals[i][j])return;
     const t=vals[i][j];
     if(t==="true")obj[k]=true;
     else if(t==="false")obj[k]=false;
     else if(["discount","coupon","share","sourceRow"].includes(k)&&/^-?\d+(\.\d+)?$/.test(t))obj[k]=Number(t);
     else obj[k]=t;
   });
   if(!obj.id)obj.id=name+"-"+i;
   out.push(obj);
 }
 return out;
}
function aicSettings_(){
 const sh=aicSheet_().getSheetByName(AIC_CONFIG.settings);
 const out={};if(!sh||sh.getLastRow()<2)return out;
 sh.getRange(2,1,sh.getLastRow()-1,2).getDisplayValues().forEach(v=>{if(v[0])out[v[0]]=v[1]});
 return out;
}
function aicLoad(){
 const data={};const settings=aicSettings_();
 Object.keys(AIC_CONFIG.tables).forEach(k=>{data[k]=JSON.stringify(aicTable_(AIC_CONFIG.tables[k]))});
 const ops={};
 Object.keys(AIC_CONFIG.ops).forEach(k=>{ops[k]=aicTable_(AIC_CONFIG.ops[k])});
 data[AIC_CONFIG.operationsKey]=JSON.stringify(ops);
 Object.keys(settings).forEach(k=>{if(k!==AIC_CONFIG.versionKey)data[k]=settings[k]});
 return {ok:true,version:settings[AIC_CONFIG.versionKey]||"",data:data};
}
function aicVersion(){return {ok:true,version:aicSettings_()[AIC_CONFIG.versionKey]||""}}
function aicWriteTable_(tab,rows){
 const sh=aicSheet_().getSheetByName(tab);
 if(!sh)throw Error("Missing app data tab "+tab);
 if(!Array.isArray(rows))throw Error("Bad row array");
 const current=sh.getLastColumn()?sh.getRange(1,1,1,sh.getLastColumn()).getDisplayValues()[0].filter(Boolean):["id"];
 const keys=[...new Set([...current,"id",...rows.flatMap(o=>Object.keys(o||{}))])];
 if(keys.length>sh.getMaxColumns())sh.insertColumnsAfter(sh.getMaxColumns(),keys.length-sh.getMaxColumns());
 if(rows.length+1>sh.getMaxRows())sh.insertRowsAfter(sh.getMaxRows(),rows.length+1-sh.getMaxRows());
 const grid=[keys,...rows.map(o=>keys.map(k=>{
   const v=o?.[k];return v==null?"":typeof v==="object"?JSON.stringify(v):String(v);
 }))];
 sh.getRange(1,1,sh.getMaxRows(),sh.getMaxColumns()).clearContent();
 sh.getRange(1,1,grid.length,keys.length).setNumberFormat("@").setValues(grid);
 sh.getRange(1,1,1,keys.length).setFontWeight("bold").setBackground("#e8edf0");
}
function aicSetSetting_(key,value){
 const sh=aicSheet_().getSheetByName(AIC_CONFIG.settings);
 if(!sh)throw Error("Missing app settings tab");
 const rows=sh.getLastRow()>=2?sh.getRange(2,1,sh.getLastRow()-1,1).getDisplayValues().map(x=>x[0]):[];
 let i=rows.indexOf(key);
 if(i===-1)i=rows.length;
 sh.getRange(i+2,1,1,2).setNumberFormat("@").setValues([[key,String(value)]]);
}
function aicSave(key,value,client){
 if(typeof value!=="string"||value.length>1500000)throw Error("Bad payload");
 const valid=[...Object.keys(AIC_CONFIG.tables),AIC_CONFIG.operationsKey,"aic-platforms-v3","aic-promotion-workbooks-v7","aic-sheet-import-v6","aic-ops-snapshot-v1","aic-shipping-owners-v1"];
 if(!valid.includes(key))throw Error("Not a supported application key");
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
   if(AIC_CONFIG.tables[key])aicWriteTable_(AIC_CONFIG.tables[key],JSON.parse(value));
   else if(key===AIC_CONFIG.operationsKey){
     const ops=JSON.parse(value);
     for(const k of Object.keys(AIC_CONFIG.ops))aicWriteTable_(AIC_CONFIG.ops[k],ops[k]||[]);
   }else aicSetSetting_(key,value);
   const version=Date.now()+":"+(client||"");
   aicSetSetting_(AIC_CONFIG.versionKey,version);
   SpreadsheetApp.flush();
   return {ok:true,version};
 }finally{lock.releaseLock()}
}
function doGet(){
 const html=UrlFetchApp.fetch(AIC_CONFIG.frontEnd,{muteHttpExceptions:false}).getContentText("UTF-8");
 return HtmlService.createHtmlOutput(html).setTitle("ALL IN COMPLETE | Promotion Manager")
   .addMetaTag("viewport","width=device-width, initial-scale=1.0");
}
