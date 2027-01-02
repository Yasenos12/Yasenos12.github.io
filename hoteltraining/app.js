const $=id=>document.getElementById(id);
function toast(msg){let t=$("toast");if(!t){t=document.createElement("div");t.id="toast";t.setAttribute("role","status");t.style.cssText="position:fixed;bottom:18px;right:18px;left:18px;max-width:520px;margin:auto;background:#2b1245;color:#fff;padding:14px 18px;border-radius:14px;z-index:99;font-size:20px;box-shadow:0 12px 34px rgba(0,0,0,.3);white-space:pre-line";document.body.appendChild(t);}t.textContent=msg;t.hidden=false;clearTimeout(t._h);t._h=setTimeout(()=>t.hidden=true,6000);}
const _nativeAlert=window.alert.bind(window);
window.alert=m=>toast(String(m).replace(/permission denied[^\n]*/gi,"لا تملك صلاحية تنفيذ هذا الإجراء").replace(/Invalid login credentials/gi,"الرقم الوظيفي أو كلمة السر غير صحيحة"));
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let sb=null;const cfg=window.APP_CONFIG||{};
if(cfg.SUPABASE_URL&&cfg.SUPABASE_ANON_KEY&&window.supabase)sb=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
/* عميل زائر مستقل بلا جلسة: لإرسال طلب استعادة كلمة المرور قبل تسجيل الدخول
   إلى جدول sadaa_reset_requests (إدراج فقط للزوار) */
let sbAnon=null;
if(cfg.SUPABASE_URL&&cfg.SUPABASE_ANON_KEY&&window.supabase)
  sbAnon=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,
    {auth:{persistSession:false,autoRefreshToken:false,storageKey:"sadaa-anon-tmp"}});

/* ===== ربط Supabase: المصدر الأساسي للبيانات =====
   الجداول sadaa_* (انظر supabase-schema.sql). JSON وlocalStorage احتياط
   فقط عند فشل الاتصال أو قبل تنفيذ SQL وزرع البيانات أول مرة. */
const SB_TABLES={staff:"sadaa_employees",courses:"sadaa_courses",skills:"sadaa_skills",
  records:"sadaa_records",trainers:"sadaa_trainers",courseSkills:"sadaa_course_skills"};
let sbReady=false;   /* true بعد تحميل/زرع جداول Supabase بنجاح */
let sbLoading=false; /* منع المزامنة أثناء التحميل والزرع */
function setSaved(state){
  const el=$("savedInd");if(!el)return;
  const map={cloud:["● بيانات محفوظة",""],
    sync:["● جارٍ الحفظ…","#b45309"],
    local:["● وضع محلي — البيانات في هذا المتصفح فقط","#b45309"],
    wait:["● بانتظار تهيئة قاعدة البيانات من مدير التدريب","#b45309"],
    error:["● تعذّر الحفظ — محفوظ محلياً","#b91c1c"]};
  const m=map[state]||map.local;el.textContent=m[0];el.style.color=m[1];
}
async function fetchAll(table){
  const out=[];let from=0;
  while(true){
    const{data,error}=await sb.from(table).select("id,data,updated_at").range(from,from+999);
    if(error)throw error;
    out.push(...(data||[]));
    if(!data||data.length<1000)break;
    from+=1000;
  }
  return out;
}
async function upsertRows(table,rows){
  rows=[...new Map(rows.map(r=>[String(r.id),r])).values()]; /* منع تكرار المعرّف في دفعة واحدة */
  for(let i=0;i<rows.length;i+=200){
    const chunk=rows.slice(i,i+200).map(r=>({id:String(r.id),data:r.data,updated_at:new Date().toISOString()}));
    const{error}=await sb.from(table).upsert(chunk);
    if(error)throw error;
  }
}
async function sbUpsertItem(key,item){
  if(!sb||!sbReady||sbLoading||!item)return;
  setSaved("sync");
  const{error}=await sb.from(SB_TABLES[key])
    .upsert({id:String(item.id),data:item,updated_at:new Date().toISOString()});
  if(error){console.error(error);setSaved("error");
    alert("تعذّر الحفظ: "+error.message+"\nحُفظ التعديل محلياً في هذا المتصفح وسيُرحَّل عند عودة الاتصال.");}
  else setSaved("cloud");
}
async function sbDeleteItem(key,id){
  if(!sb||!sbReady||sbLoading)return;
  setSaved("sync");
  let error=null;try{await sbSoftDeleteRow(SB_TABLES[key],id);}catch(e){error=e;}
  if(error){console.error(error);setSaved("error");
    alert("تعذّر الحذف: "+error.message+"\nحُذف محلياً وسيُرحَّل عند عودة الاتصال.");}
  else setSaved("cloud");
}
/* صفوف الحسابات والأدوار ومنح البريد وطلبات الاستعادة في sadaa_accounts */
function accountRows(){
  const rows=[{id:"__seeded__",data:{kind:"meta",seededAt:window._seededAt||new Date().toISOString()}},
    {id:"__departments__",data:{kind:"departments",list:[...(overlay.customDepartments||[])]}}];
  allAccounts().forEach(a=>rows.push({id:"acc:"+(a.no||a.email),data:{kind:"account",...a}}));
  (overlay.emailGrants||[]).forEach(g=>rows.push({id:"grant:"+g.id,data:{kind:"emailGrant",...g}}));
  (overlay.resetRequests||[]).forEach(r=>rows.push({id:"reset:"+r.id,data:{kind:"resetRequest",...r}}));
  (overlay.revokedAdmins||[]).forEach(no=>rows.push({id:"revoked:"+no,data:{kind:"revokedAdmin",no:String(no)}}));
  return rows;
}
const planRow=p=>({id:p.trainerId+"-"+p.monthKey,data:{...p}});
let metaTimer=null;
function scheduleMetaSync(){
  if(!sb||!sbReady||sbLoading)return;
  clearTimeout(metaTimer);metaTimer=setTimeout(syncMeta,700);
}
async function syncMeta(){
  if(!sb||!sbReady||sbLoading||isViewer())return;
  setSaved("sync");
  try{
    if(isAdmin())await upsertRows("sadaa_accounts",accountRows());
    const plans=(overlay.monthlyPlans||[]).map(planRow);
    if(plans.length)await upsertRows("sadaa_monthly_plans",plans);
    setSaved("cloud");
  }catch(e){console.error(e);setSaved("error");toast("تعذّر الحفظ في قاعدة البيانات. تحقق من صلاحيتك أو الاتصال ثم أعد المحاولة.");}
}
/* حذف صريح لعنصر واحد فقط (حذف ناعم قابل للاسترجاع) */
async function sbSoftDeleteRow(table,id){
  const{data}=await sb.from(table).select("data").eq("id",String(id)).maybeSingle();
  const d={...((data&&data.data)||{}),_deleted:true,_deletedAt:new Date().toISOString(),_deletedBy:window._empNo||""};
  const{error}=await sb.from(table).update({data:d,deleted_at:new Date().toISOString()}).eq("id",String(id));
  if(error)throw error;
}
function saveSnapshot(){
  try{localStorage.setItem("sadaa-snapshot-v1",JSON.stringify(BASE));}catch(e){}
}

/* طبقة تعديلات محلية فوق JSON — احتياط عند انقطاع الاتصال،
   وتُرحَّل تعديلاتها إلى Supabase عند عودة الاتصال */
const LS="sadaa-overlay-v1";
let overlay=JSON.parse(localStorage.getItem(LS)||"{}");
function saveOverlay(skipMeta){
  overlay._savedAt=new Date().toISOString();
  localStorage.setItem(LS,JSON.stringify(overlay));
  if(!skipMeta)scheduleMetaSync();
}
function applyOverlay(key,base){
  const o=overlay[key]||{added:[],edited:{},deleted:[]};
  let list=base.filter(x=>!o.deleted.includes(x.id)).map(x=>o.edited[x.id]?{...x,...o.edited[x.id]}:x);
  return list.concat(o.added.filter(x=>!o.deleted.includes(x.id)));
}
function ovAdd(key,item){
  normalizeDeptFields(item);
  overlay[key]=overlay[key]||{added:[],edited:{},deleted:[]};
  overlay[key].added.push(item);saveOverlay(true);sbUpsertItem(key,item);
}
function ovEdit(key,id,patch,base){
  normalizeDeptFields(patch);
  overlay[key]=overlay[key]||{added:[],edited:{},deleted:[]};
  const a=overlay[key].added.find(x=>x.id===id);
  if(a)Object.assign(a,patch);else overlay[key].edited[id]={...(overlay[key].edited[id]||{}),...patch};
  saveOverlay(true);
  const eff=applyOverlay(key,BASE[key]||[]).find(x=>String(x.id)===String(id));
  if(eff)sbUpsertItem(key,eff);
}
function ovDel(key,id){
  overlay[key]=overlay[key]||{added:[],edited:{},deleted:[]};
  overlay[key].deleted.push(id);saveOverlay(true);sbDeleteItem(key,id);
}

/* ===== توحيد مسميات الأقسام: دمج المكرر عربي/إنجليزي في مسمى عربي واحد ===== */
const DEPT_UNIFY={
  "HOUSE KEEPING":"الإشراف الداخلي","Housekeeping":"الإشراف الداخلي","التدبير الفندقي":"الإشراف الداخلي",
  "TNS":"النقل",
  "KITCHEN":"المطبخ","قسم المطبخ":"المطبخ",
  "SUPPLY CHAINS":"سلاسل الإمداد",
  "RESTAURANT":"المطاعم",
  "LAUNDRY":"المغسلة","الغسيل":"المغسلة",
  "MASJID":"المسجد",
  "STEWARDING":"الاستيوارد",
  "A&G (ACCOUNTS & EXECUTIVE OFFICE)":"الإدارة العامة والحسابات",
  "CONCIERGE":"الكونسيرج",
  "HUMAN RESOURCES":"الموارد البشرية",
  "FRONT OFFICE":"الاستقبال","F&B":"الأغذية والمشروبات","FOOD & BEVERAGE":"الأغذية والمشروبات",
  "ENGINEERING":"الصيانة والهندسة","MAINTENANCE":"الصيانة والهندسة"};
const DEPT_UNIFY_LC={};
Object.entries(DEPT_UNIFY).forEach(([k,v])=>DEPT_UNIFY_LC[k.toLowerCase()]=v);
function normalizeDeptName(v){
  if(v==null)return v;
  const t=String(v).trim().replace(/\s+/g," ");
  return DEPT_UNIFY[t]||DEPT_UNIFY_LC[t.toLowerCase()]||t;
}
function normalizeDeptFields(item){
  if(!item||typeof item!=="object")return false;
  let changed=false;
  if(item.department){const n=normalizeDeptName(item.department);
    if(n!==item.department){item.department=n;changed=true;}}
  if(Array.isArray(item.departments)){
    const n=[...new Set(item.departments.map(normalizeDeptName).filter(Boolean))];
    if(JSON.stringify(n)!==JSON.stringify(item.departments)){item.departments=n;changed=true;}}
  if(item.dept&&item.dept!=="الكل"){const n=normalizeDeptName(item.dept);
    if(n!==item.dept){item.dept=n;changed=true;}}
  if(item.category&&["التدبير الفندقي","HOUSE KEEPING","Housekeeping","TNS"].includes(String(item.category).trim())){
    const n=normalizeDeptName(item.category);
    if(n!==item.category){item.category=n;changed=true;}}
  return changed;
}
let pendingDeptWriteback={}; /* key -> Map(id->item): قيم موحّدة بانتظار الكتابة رجوعاً لقاعدة البيانات */
let deptMetaDirty=false;
function normalizeAllDepts(){
  for(const key of Object.keys(SB_TABLES)){
    (BASE[key]||[]).forEach(item=>{
      if(normalizeDeptFields(item)){
        pendingDeptWriteback[key]=pendingDeptWriteback[key]||new Map();
        pendingDeptWriteback[key].set(String(item.id),item);
      }});
    const o=overlay[key];
    if(o){(o.added||[]).forEach(normalizeDeptFields);
      Object.values(o.edited||{}).forEach(normalizeDeptFields);}
  }
  (overlay.accounts||[]).forEach(a=>{if(normalizeDeptFields(a))deptMetaDirty=true;});
  if(Array.isArray(overlay.customDepartments)){
    const n=[...new Set(overlay.customDepartments.map(normalizeDeptName).filter(Boolean))];
    if(JSON.stringify(n)!==JSON.stringify(overlay.customDepartments)){
      overlay.customDepartments=n;deptMetaDirty=true;}
  }
}
async function writebackDeptChanges(){
  const keys=Object.keys(pendingDeptWriteback).filter(k=>pendingDeptWriteback[k].size);
  if(!sb||!sbReady||!keys.length)return;
  setSaved("sync");
  try{
    for(const key of keys)
      await upsertRows(SB_TABLES[key],
        [...pendingDeptWriteback[key].values()].map(item=>({id:item.id,data:item})));
    pendingDeptWriteback={};setSaved("cloud");
  }catch(e){console.error(e);setSaved("error");}
}

/* زرع البيانات الحالية في Supabase مرة واحدة (بيد مدير تدريب) */
async function seedSupabase(){
  sbLoading=true;
  try{
    refreshData();
    for(const key of Object.keys(SB_TABLES))
      await upsertRows(SB_TABLES[key],D[key].map(item=>({id:item.id,data:item})));
    const plans=(overlay.monthlyPlans||[]).map(planRow);
    if(plans.length)await upsertRows("sadaa_monthly_plans",plans);
    window._seededAt=new Date().toISOString();
    await upsertRows("sadaa_accounts",accountRows()); /* علامة الزرع أخيراً */
    for(const key of Object.keys(SB_TABLES)){
      BASE[key]=JSON.parse(JSON.stringify(D[key]));delete overlay[key];
    }
    pendingDeptWriteback={};deptMetaDirty=false;
    saveSnapshot();saveOverlay(true);refreshData();
  }finally{sbLoading=false;}
}
/* تحميل البيانات من Supabase بعد تسجيل الدخول */
async function loadFromSupabase(){
  if(!sb){setSaved("local");return;}
  setSaved("sync");
  pendingDeptWriteback={};deptMetaDirty=false;
  try{
    const accRows=await fetchAll("sadaa_accounts");
    const meta=accRows.find(r=>r.id==="__seeded__");
    if(!meta){setSaved("wait");toast("قاعدة البيانات غير مهيأة بعد. راجع مدير التدريب.");return;}
    window._seededAt=meta.data&&meta.data.seededAt;
    let needMetaSync=false;
    sbLoading=true;
    try{
      for(const key of Object.keys(SB_TABLES)){
        const rows=await fetchAll(SB_TABLES[key]);
        BASE[key]=rows.filter(r=>!(r.data&&r.data._deleted)).map(r=>({...r.data,_updatedAt:r.updated_at}));
        /* ترحيل أي تعديلات محلية لم تصل Supabase (انقطاع سابق) */
        const o=overlay[key];
        if(o&&((o.added||[]).length||Object.keys(o.edited||{}).length||(o.deleted||[]).length)){
          const eff=applyOverlay(key,BASE[key]);
          const changedIds=new Set([...(o.added||[]).map(x=>x.id),...Object.keys(o.edited||{})].map(String));
          const dbById=new Map(rows.map(r=>[String(r.id),r]));
          const changed=eff.filter(x=>changedIds.has(String(x.id))).filter(x=>{
            const db=dbById.get(String(x.id));
            if(db&&overlay._savedAt&&db.updated_at&&String(db.updated_at)>String(overlay._savedAt)){
              toast("تعارض حفظ: عدّل مستخدم آخر أحد السجلات في قاعدة البيانات بعد نسختك المحلية، فأبقينا نسخة قاعدة البيانات ولم نكتب فوقها.");return false;}
            return true;});
          if(changed.length)await upsertRows(SB_TABLES[key],changed.map(item=>{const{_updatedAt,...clean}=item;return{id:item.id,data:clean};}));
          for(const delId of (o.deleted||[])){
            const{error}=await sb.from(SB_TABLES[key]).delete().eq("id",String(delId));
            if(error)throw error;
          }
          BASE[key]=eff;
        }
        delete overlay[key];
      }
      const strip=r=>{const{kind,...rest}=r.data||{};return rest;};
      overlay.accounts=accRows.filter(r=>r.data&&r.data.kind==="account").map(strip);
      overlay.emailGrants=accRows.filter(r=>r.data&&r.data.kind==="emailGrant").map(strip);
      const dbReqs=accRows.filter(r=>r.data&&r.data.kind==="resetRequest").map(strip);
      const newReqs=await fetchResetRequests()||[];
      const knownIds=new Set([...dbReqs,...newReqs].map(r=>String(r.id)));
      const localReqs=(overlay.resetRequests||[]).filter(r=>!knownIds.has(String(r.id)));
      overlay.resetRequests=mergeResetRequests(dbReqs,newReqs,overlay.resetRequests||[]);
      overlay.revokedAdmins=accRows.filter(r=>r.data&&r.data.kind==="revokedAdmin").map(r=>r.data.no);
      const planRows=await fetchAll("sadaa_monthly_plans");
      const dbPlans=planRows.map(r=>r.data);
      const planKey=p=>p.trainerId+"-"+p.monthKey;
      const merged=new Map(dbPlans.map(p=>[planKey(p),p]));
      let plansDirty=localReqs.length>0;
      (overlay.monthlyPlans||[]).forEach(p=>{
        const cur=merged.get(planKey(p));
        if(!cur||String(p.updatedAt||"")>String(cur.updatedAt||"")){merged.set(planKey(p),p);plansDirty=true;}
      });
      overlay.monthlyPlans=[...merged.values()];
      const dbDeptRow=accRows.find(r=>r.id==="__departments__");
      const dbDepts=(dbDeptRow&&Array.isArray(dbDeptRow.data.list))
        ?dbDeptRow.data.list.map(normalizeDeptName):[];
      const localDepts=(overlay.customDepartments||[]).map(normalizeDeptName);
      overlay.customDepartments=[...new Set([...dbDepts,...localDepts].filter(Boolean))];
      var deptsDirty=localDepts.some(d=>!dbDepts.includes(d));
      saveSnapshot();saveOverlay(true);refreshData();
      sbReady=true;setSaved("cloud");showPage(curPage);applyPerms();
      needMetaSync=plansDirty||deptsDirty||deptMetaDirty;deptMetaDirty=false;
    }finally{sbLoading=false;}
    if(needMetaSync)scheduleMetaSync();
    await writebackDeptChanges(); /* تثبيت المسميات الموحّدة في قاعدة البيانات */
  }catch(e){
    console.error("Supabase load failed",e);
    sbReady=false;setSaved("local");
  }
}

/* ===== الصلاحيات ===== */
const ROLES_ACC=["مدير تدريب","مدرب قسم","مشاهد"];
const BASE_ACCOUNTS=[
 {no:"8271",name:"Yaseen Hasan",email:"yaseen.hasan@istinara.net",role:"مدير تدريب",dept:"الكل",status:"مفعّل",notice:"تم الإشعار"},
 {no:"8370",name:"عبدالرحمن خزامي",email:"",role:"مدير تدريب",dept:"الكل",status:"من المنصة الأصلية",notice:"بانتظار الإشعار"},
 {no:"",name:"Training",email:"training@sadaa.com.sa",role:"مدير تدريب",dept:"الكل",status:"من المنصة الأصلية",notice:"بانتظار الإشعار"}];
function allAccounts(){
  const map=new Map();
  const accKey=a=>a.no?String(a.no):String(a.email||"");
  BASE_ACCOUNTS.forEach(a=>map.set(accKey(a),{...a}));
  (overlay.accounts||[]).forEach(a=>map.set(accKey(a),{...map.get(accKey(a)),...a}));
  (overlay.revokedAdmins||[]).forEach(no=>{const a=map.get(String(no));if(a&&a.role==="مدير تدريب")a.role="مشاهد";});
  return [...map.values()];
}
function currentAccount(){
  const no=String(window._empNo||"");
  return allAccounts().find(a=>String(a.no)===no)||{no,name:"الحساب الحالي",role:"مشاهد",dept:"",status:"مفعّل"};
}
const myRole=()=>currentAccount().role||"مشاهد";
const isAdmin=()=>myRole()==="مدير تدريب";
const isViewer=()=>myRole()==="مشاهد";
const isTrainer=()=>myRole()==="مدرب قسم";
const myDept=()=>isTrainer()?(normalizeDeptName(currentAccount().dept||"")||""):"";
function guardEdit(){if(isViewer()){alert("صلاحية المشاهد للعرض فقط");return false;}return true;}
function guardAdmin(){if(!isAdmin()){alert("هذه الصلاحية لمدير التدريب فقط");return false;}return true;}
function deptMatch(a,b){
  if(!a||!b)return false;
  return normalizeDeptName(a)===normalizeDeptName(b);
}
function scopeDept(list,field="department"){
  const d=myDept();if(!d)return list;
  return list.filter(x=>deptMatch(x[field],d)||(Array.isArray(x.departments)&&x.departments.some(v=>deptMatch(v,d))));
}
function applyPerms(){
  if($("addDeptBtn"))$("addDeptBtn").style.display=isAdmin()?"":"none";
  document.querySelectorAll("#nav button").forEach(b=>{
    if(b.dataset.page==="users")b.style.display=isAdmin()?"":"none";});
  const who=$("whoNo");
  if(who&&window._empNo)who.textContent=window._empNo+" — "+myRole()+(myDept()?" — "+myDept():"");
  if(isViewer()){
    document.querySelectorAll("#pages button").forEach(b=>{
      const oc=b.getAttribute("onclick")||"";
      if(/(Modal|delItem|saveAssign)/.test(oc)&&!/attendanceModal/.test(oc))b.style.display="none";});
    ["addBtn","delBtn"].forEach(id=>{if($(id))$(id).style.display="none";});
    if($("notes"))$("notes").readOnly=true;
  }
  if(!isAdmin()){
    document.querySelectorAll("#pages button").forEach(b=>{
      if((b.getAttribute("onclick")||"").includes("skillModal"))b.style.display="none";});
  }
}

let D={}; /* البيانات بعد الطبقة */
let BASE={};
async function loadJSON(p){const r=await fetch(p);return r.json();}
function refreshData(){
  normalizeAllDepts();
  D.staff=applyOverlay("staff",BASE.staff);
  D.courses=applyOverlay("courses",BASE.courses);
  D.skills=applyOverlay("skills",BASE.skills);
  D.records=applyOverlay("records",BASE.records);
  D.trainers=applyOverlay("trainers",BASE.trainers);
  D.courseSkills=applyOverlay("courseSkills",BASE.courseSkills);
}
const depts=()=>{
  const s=new Set();
  (D.staff||[]).forEach(e=>e.department&&s.add(normalizeDeptName(e.department)));
  (D.trainers||[]).forEach(t=>t.department&&s.add(normalizeDeptName(t.department)));
  (D.courses||[]).forEach(c=>(c.departments||[c.department]).forEach(d=>d&&s.add(normalizeDeptName(d))));
  (D.records||[]).forEach(r=>r.department&&s.add(normalizeDeptName(r.department)));
  allAccounts().forEach(a=>a.dept&&a.dept!=="الكل"&&s.add(normalizeDeptName(a.dept)));
  (overlay.customDepartments||[]).forEach(d=>d&&s.add(normalizeDeptName(d)));
  return [...s].sort();
};
const newId=()=>Date.now()+Math.floor(Math.random()*1000);
/* ===== الأقسام ===== */
const PAGES=[
 ["dash","لوحة المعلومات","▦"],["staff","الموظفون","👥"],["trainers","مدربو الأقسام","🎓"],
 ["courses","الدورات التدريبية","📚"],["skills","المهارات","✦"],["records","سجلات التدريب","🗂"],
 ["reports","التقارير","📊"],["users","المستخدمون والصلاحيات","🔑"],["tasks","مهام التشغيل","✅"]];
let curPage="dash";
function buildNav(){
  $("nav").innerHTML=PAGES.map(([id,label,ic])=>
    `<button data-page="${id}" class="${id===curPage?'active':''}"><span class="ic">${ic}</span>${label}</button>`).join("");
  document.querySelectorAll("#nav button").forEach(b=>b.onclick=()=>showPage(b.dataset.page));
}
function showPage(id){
  if(id==="users"&&!isAdmin()){alert("قسم المستخدمين والصلاحيات لمدير التدريب فقط");id="dash";}
  curPage=id;buildNav();
  $("crumb").textContent=PAGES.find(p=>p[0]===id)[1];
  document.querySelectorAll("section.page").forEach(p=>p.classList.toggle("active",p.id==="page-"+id));
  RENDER[id]&&RENDER[id]();applyPerms();
}
function pageShell(id,title,sub,inner){
  return `<section class="page" id="page-${id}"><h1 class="page">${title}</h1><p class="sub">${sub}</p>${inner}</section>`;
}
function buildPages(){
  $("pages").innerHTML=
   pageShell("dash","لوحة المعلومات","نظرة شاملة على منظومة التدريب",`<div id="dashBody"></div>`)
  +pageShell("staff","الموظفون","بيانات الموظفين وإداراتهم",`
    <div class="card"><div class="row">
      <input id="staffSearch" placeholder="بحث بالاسم أو الرقم الوظيفي…" style="flex:2;min-width:200px">
      <select id="staffDept" style="flex:1;min-width:180px"></select>
      <button class="btn" onclick="staffModal()">+ إضافة موظف</button>
      <button class="btn secondary" id="addDeptBtn" onclick="deptModal()">+ إضافة قسم جديد</button>
    </div><p class="muted">المعروض: <b id="staffCount"></b></p><button class="btn secondary small" id="staffMore" onclick="window._staffShown=(window._staffShown||100)+100;renderStaff()">عرض المزيد</button>
    <div style="overflow-x:auto"><table><thead><tr><th>الموظف</th><th>الرقم الوظيفي</th><th>الإدارة</th><th>المسمى</th><th>البريد</th><th>الحالة</th><th></th></tr></thead>
    <tbody id="staffRows"></tbody></table></div></div>`)
  +pageShell("trainers","مدربو الأقسام","مدربو الأقسام وخططهم الشهرية",`
    <div class="card"><div class="row">
      <input id="trSearch" placeholder="بحث بالاسم…" style="flex:2;min-width:200px">
      <select id="trDept" style="flex:1;min-width:180px"></select>
      <button class="btn" onclick="trainerModal()">+ تسجيل مدرب</button>
    </div><div style="overflow-x:auto"><table><thead><tr><th>المدرب</th><th>الرقم الوظيفي</th><th>المسمى</th><th>القسم</th><th>الحالة</th><th></th></tr></thead>
    <tbody id="trRows"></tbody></table></div></div>
    <div class="card"><h3 style="margin-top:0;color:var(--purple)">أداء مدربي الأقسام</h3>
      <p class="muted">متابعة الخطة الشهرية الهجرية مقابل أنشطة وحضور القسم المسجلة.</p>
      <div style="overflow-x:auto"><table><thead><tr><th>المدرب</th><th>القسم</th><th>الشهر الهجري</th><th>المخطط</th><th>الأنشطة المنفذة</th><th>الحاضرون</th><th>ساعات الحضور</th><th>الإنجاز</th><th>حالة الخطة</th></tr></thead>
      <tbody id="perfRows"></tbody></table></div></div>
    <div class="card"><h3 style="margin-top:0;color:var(--purple)">الخطط الشهرية</h3>
      <div style="overflow-x:auto"><table><thead><tr><th>المدرب</th><th>القسم</th><th>الشهر الهجري</th><th>تهيئة جدد</th><th>تدريب تنشيطي</th><th>أنشطة مخططة</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead>
      <tbody id="planRows"></tbody></table></div></div>`)
  +pageShell("courses","الدورات التدريبية","الدورات وإسناد الموظفين وكشوف الحضور",`
    <div class="card"><div class="row">
      <input id="coSearch" placeholder="بحث في الدورات…" style="flex:2;min-width:200px">
      <button class="btn" onclick="courseModal()">+ إضافة دورة</button>
    </div><div style="overflow-x:auto"><table><thead><tr><th>الدورة</th><th>المدرب/الجهة</th><th>القسم</th><th>النوع</th><th>التاريخ</th><th>المدة</th><th>المكان</th><th>الحالة</th><th></th></tr></thead>
    <tbody id="coRows"></tbody></table></div></div>`)
  +pageShell("skills","المهارات","مكتبة المهارات مصنفة",`
    <div class="card"><div class="row">
      <input id="skSearch" placeholder="بحث في المهارات…" style="flex:2;min-width:200px">
      <button class="btn" onclick="skillModal()">+ إضافة مهارة</button>
    </div><p class="muted">المعروض: <b id="skCount"></b></p><div id="skBody"></div></div>`)
  +pageShell("records","سجلات التدريب","مشاركات الموظفين وحضورهم",`
    <div class="card"><div class="row">
      <input id="recSearch" placeholder="بحث بالموظف أو الدورة…" style="flex:2;min-width:200px">
      <button class="btn" onclick="recordModal()">+ تسجيل مشاركة</button>
    </div><div style="overflow-x:auto"><table><thead><tr><th>الموظف</th><th>الإدارة</th><th>الدورة</th><th>التاريخ</th><th>الحضور</th><th>الساعات</th><th>ملاحظات</th><th></th></tr></thead>
    <tbody id="recRows"></tbody></table></div></div>`)
  +pageShell("reports","التقارير","تصفية وتصدير وطباعة",`<div id="repBody"></div>`)
  +pageShell("users","المستخدمون والصلاحيات","حسابات الدخول بالرقم الوظيفي",`<div id="usersBody"></div>`)
  +pageShell("tasks","مهام التشغيل","متابعة إتقان مهام أقسام التشغيل — محفوظة في قاعدة البيانات",`
    <div class="stats" style="margin-bottom:18px">
      <div class="stat"><b id="statEmps">0</b><span>عدد الموظفين</span></div>
      <div class="stat"><b id="statPct">0%</b><span>نسبة الإتقان الإجمالية</span></div>
      <div class="stat"><b id="statTasks">0</b><span>مهام متقنة</span></div>
    </div>
    <div class="card no-print"><h3 style="margin-top:0;color:var(--purple)">إضافة موظف لمتابعة المهام</h3>
      <div class="row"><input id="newName" placeholder="اسم الموظف" style="flex:2;min-width:180px">
      <select id="newRole" style="flex:2;min-width:200px"></select>
      <button class="btn" id="addBtn">إضافة</button></div></div>
    <div class="card no-print"><h3 style="margin-top:0;color:var(--purple)">الموظفون</h3><div id="empList"></div></div>
    <div class="card" id="detailCard" hidden>
      <div class="row" style="justify-content:space-between"><h3 id="detailTitle" style="margin:0;color:var(--purple)"></h3>
      <span class="no-print"><button class="btn secondary" onclick="window.print()">طباعة التقرير</button>
      <button class="btn danger" id="delBtn">حذف الموظف</button></span></div>
      <p class="muted" id="detailMeta"></p><div class="bar"><i id="detailBar"></i></div>
      <div class="row no-print" style="margin:14px 0">
        <input id="search" placeholder="بحث في المهام…" style="flex:2;min-width:180px">
        <select id="filter"><option value="all">الكل</option><option value="not_started">لم يبدأ</option>
        <option value="in_training">قيد التدريب</option><option value="mastered">متقن</option></select></div>
      <table><thead><tr><th style="width:44px">م</th><th>المهمة</th><th style="width:190px">الحالة</th><th style="width:170px">تاريخ الإتقان</th><th class="no-print" style="width:90px"></th></tr></thead>
      <tbody id="taskRows"></tbody></table>
      <h3>ملاحظات عامة</h3>
      <textarea id="notes" rows="3" style="width:100%" placeholder="ملاحظات التدريب…"></textarea>
      <div style="margin-top:36px;display:flex;justify-content:space-between">
        <span>توقيع الموظف: ............................</span>
        <span>توقيع مدير الإدارة: ............................</span></div>
    </div>`);
  $("staffSearch").addEventListener("input",()=>{window._staffShown=100;renderStaff();});
  $("staffDept").addEventListener("change",renderStaff);
  $("trSearch").addEventListener("input",renderTrainers);
  $("trDept").addEventListener("change",renderTrainers);
  $("coSearch").addEventListener("input",renderCourses);
  $("skSearch").addEventListener("input",renderSkills);
  $("recSearch").addEventListener("input",renderRecords);
}

/* نافذة منبثقة */
let _lastFocus=null;
function openModal(html){_lastFocus=document.activeElement;$("modalBox").innerHTML=html;$("modalBack").classList.add("open");
  const f=$("modalBox").querySelector("input,select,textarea,button");if(f)f.focus();}
function closeModal(){$("modalBack").classList.remove("open");if(_lastFocus)_lastFocus.focus();}
document.addEventListener("keydown",e=>{
  if(!$("modalBack").classList.contains("open"))return;
  if(e.key==="Escape")closeModal();
  if(e.key==="Tab"){const els=[...$("modalBox").querySelectorAll("button,input,select,textarea,a[href]")].filter(x=>!x.disabled&&x.offsetParent!==null);
    if(!els.length)return;const first=els[0],last=els[els.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});
$("modalBack").addEventListener("click",e=>{if(e.target.id==="modalBack")closeModal();});
const fld=(label,inner)=>`<label>${label}</label>${inner}`;
const inp=(id,val="",ph="")=>`<input id="${id}" value="${esc(val??"")}" placeholder="${ph}">`;
function modalFoot(saveLabel,fn){return `<div class="row" style="margin-top:20px;justify-content:flex-start">
  <button class="btn" onclick="${fn}">${saveLabel}</button>
  <button class="btn secondary" onclick="closeModal()">إلغاء</button></div>`;}

/* ===== خطط مدربي الأقسام الشهرية ===== */
let dashPlanDept="";
function hijriNow(){
  const parts=new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura",{month:"long",year:"numeric"}).formatToParts(new Date());
  const month=parts.find(x=>x.type==="month")?.value||"",year=parts.find(x=>x.type==="year")?.value||"";
  const num=new Intl.DateTimeFormat("en-u-ca-islamic-umalqura",{month:"numeric",year:"numeric"}).formatToParts(new Date());
  const m=num.find(x=>x.type==="month")?.value||"",y=num.find(x=>x.type==="year")?.value||"";
  return {key:y+"-"+m,label:month+" "+year.replace(/\s*هـ\s*$/,"")+" هـ"};
}
/* ===== التاريخ الهجري (تقويم أم القرى) ===== */
const HIJRI_MONTHS=["محرم","صفر","ربيع الأول","ربيع الآخر","جمادى الأولى","جمادى الآخرة","رجب","شعبان","رمضان","شوال","ذو القعدة","ذو الحجة"];
const _hijriFmt=new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn",{day:"numeric",month:"numeric",year:"numeric",timeZone:"UTC"});
function hijriPartsOf(date){
  const parts=_hijriFmt.formatToParts(date),get=t=>+parts.find(x=>x.type===t).value;
  return {y:get("year"),m:get("month"),d:get("day")};
}
function hijriToday(){const n=new Date();return hijriPartsOf(new Date(Date.UTC(n.getFullYear(),n.getMonth(),n.getDate(),12)));}
function gregorianISOToHijri(iso){
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso||""));if(!m)return null;
  return hijriPartsOf(new Date(Date.UTC(+m[1],+m[2]-1,+m[3],12)));
}
/* تحويل هجري ← ميلادي بالبحث الثنائي على تقويم أم القرى نفسه،
   فلا يوجد تاريخ ميلادي يقابل يوماً غير موجود في الشهر (مثل 30 في شهر من 29) */
function hijriToGregorianISO(y,m,d){
  const target=((y*12)+(m-1))*31+d,DAY=86400000;
  let lo=Math.floor(Date.UTC(1900,0,1)/DAY),hi=Math.floor(Date.UTC(2200,0,1)/DAY);
  while(lo<=hi){
    const mid=Math.floor((lo+hi)/2),h=hijriPartsOf(new Date(mid*DAY+DAY/2));
    const val=((h.y*12)+(h.m-1))*31+h.d;
    if(val===target)return new Date(mid*DAY).toISOString().slice(0,10);
    if(val<target)lo=mid+1;else hi=mid-1;
  }
  return null;
}
const hijriISO=(y,m,d)=>y+"-"+String(m).padStart(2,"0")+"-"+String(d).padStart(2,"0");
function hijriLabel(h){return h?h.d+" "+HIJRI_MONTHS[h.m-1]+" "+h.y+" هـ":"";}
function gregorianLabel(iso){
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso||""));if(!m)return "";
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"})
    .format(new Date(Date.UTC(+m[1],+m[2]-1,+m[3],12)))+" م";
}
/* عرض تاريخ الدورة: الهجري أولاً ثم الميلادي المحفوظ في startDate كما كان */
function courseDateHTML(c){
  const h=c.startDateHijri?(()=>{const m=/^(\d+)-(\d+)-(\d+)/.exec(c.startDateHijri);return m?{y:+m[1],m:+m[2],d:+m[3]}:null;})()
    :gregorianISOToHijri(c.startDate);
  if(!h&&!c.startDate)return "—";
  return esc(hijriLabel(h)||"—")+(c.startDate?`<div class="muted">${esc(gregorianLabel(c.startDate))}</div>`:"");
}
function readCourseDate(){
  const d=+$("f_hDay").value,m=+$("f_hMonth").value,y=+$("f_hYear").value;
  if(!d&&!m&&!y)return {hijri:null,gregorian:null};
  if(!d||!m||!y)return {error:"أكمل اختيار التاريخ الهجري: اليوم والشهر والسنة، أو اتركها كلها فارغة"};
  const gregorian=hijriToGregorianISO(y,m,d);
  if(!gregorian)return {error:"يوم "+d+" غير موجود في شهر "+HIJRI_MONTHS[m-1]+" "+y+" هـ، فهذا الشهر 29 يوماً — اختر يوماً آخر"};
  return {hijri:hijriISO(y,m,d),gregorian};
}
function updCourseDate(){
  const el=$("f_dateGreg");if(!el)return;
  const r=readCourseDate();
  if(r.error){el.textContent=r.error;el.style.color="var(--red)";return;}
  el.style.color="";
  el.textContent=r.gregorian?("المقابل الميلادي: "+gregorianLabel(r.gregorian)+" ("+r.gregorian+")")
    :"المقابل الميلادي: — (بدون تاريخ)";
}
function monthlyPlans(){return Array.isArray(overlay.monthlyPlans)?overlay.monthlyPlans:[];}
function planFor(id,key){return monthlyPlans().find(x=>x.trainerId===id&&x.monthKey===(key||hijriNow().key));}
function planTotals(list){return list.reduce((a,x)=>({newStaff:a.newStaff+(+x.newStaff||0),refresher:a.refresher+(+x.refresher||0),activities:a.activities+(+x.activities||0),completed:a.completed+(x.completed?1:0)}),{newStaff:0,refresher:0,activities:0,completed:0});}

/* ===== لوحة المعلومات ===== */
function planSummaryHTML(){
  const h=hijriNow();
  const scopedTrainers=scopeDept(D.trainers);
  if(dashPlanDept)dashPlanDept=normalizeDeptName(dashPlanDept);
  const tdepts=depts();
  const trainers=dashPlanDept?scopedTrainers.filter(t=>t.department===dashPlanDept):scopedTrainers;
  const ids=new Set(trainers.map(t=>t.id));
  const plans=monthlyPlans().filter(x=>x.monthKey===h.key&&ids.has(x.trainerId));
  const tot=planTotals(plans);
  const pct=trainers.length?Math.round(tot.completed/trainers.length*100):0;
  return `<div class="card"><div class="row" style="justify-content:space-between">
    <h3 style="margin:0;color:var(--purple)">الخطة الشهرية والإنجاز — ${esc(h.label)}</h3>
    <select onchange="dashPlanDept=this.value;renderDash()" style="min-width:220px">
      <option value="">جميع الأقسام</option>
      ${tdepts.map(d=>`<option ${d===dashPlanDept?"selected":""}>${esc(d)}</option>`).join("")}
    </select></div>
    <div class="stats" style="margin-top:14px">
      <div class="stat"><b>${tot.newStaff}</b><span>موظف جديد مخطط لتهيئته</span></div>
      <div class="stat"><b>${tot.refresher}</b><span>موظف مخطط لتدريبه تنشيطياً</span></div>
      <div class="stat"><b>${tot.activities}</b><span>نشاط تدريب مخطط</span></div>
      <div class="stat"><b>${tot.completed} / ${trainers.length}</b><span>خطة مكتملة</span></div>
      <div class="stat"><b>${pct}%</b><span>نسبة إنجاز الخطط</span></div>
    </div><div class="bar"><i style="width:${pct}%"></i></div>
    <p class="muted">${plans.length} خطة مسجلة لهذا الشهر من ${trainers.length} مدرب قسم.</p></div>`;
}
function renderDash(){
  const staff=scopeDept(D.staff),trainers=scopeDept(D.trainers),courses=scopeDept(D.courses),records=scopeDept(D.records);
  const dc={};staff.forEach(e=>dc[e.department]=(dc[e.department]||0)+1);
  const stats=[[staff.length,"موظف"],[Object.keys(dc).length,"إدارة"],[trainers.length,"مدرب قسم"],
    [courses.length,"دورة"],[records.length,"سجل تدريب"],[D.skills.length,"مهارة"]];
  $("dashBody").innerHTML=`
   <div class="stats" style="margin-bottom:18px">${stats.map(([n,l])=>`<div class="stat"><b>${n}</b><span>${l}</span></div>`).join("")}</div>
   <div class="card"><h3 style="margin-top:0;color:var(--purple)">إجراءات سريعة</h3><div class="row">
     <button class="btn" onclick="staffModal()">+ إضافة موظف</button>
     <button class="btn" onclick="courseModal()">+ إضافة دورة</button>
     <button class="btn" onclick="recordModal()">+ تسجيل مشاركة</button>
     <button class="btn secondary" onclick="showPage('reports')">التقارير والتصدير</button>
     <button class="btn secondary" onclick="showPage('tasks')">مهام التشغيل</button></div></div>
   ${planSummaryHTML()}
   <div class="card"><h3 style="margin-top:0;color:var(--purple)">الموظفون حسب الإدارة</h3>
     ${Object.entries(dc).sort((a,b)=>b[1]-a[1]).map(([d,n])=>`
       <div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:5px 2px">
       <span>${esc(d)}</span><b style="color:var(--teal)">${n}</b></div>`).join("")}</div>`;
}

/* ===== الموظفون ===== */
function statusBadge(s){const a=String(s||"").replace(/\s/g,"")==="active";
  return `<span class="badge ${a?"green":"grey"}">${a?"نشط":esc(s||"—")}</span>`;}
function renderStaff(){
  const sel=$("staffDept");const curDept=sel.value;
  sel.innerHTML=`<option value="">كل الإدارات</option>`+depts().map(d=>`<option>${esc(d)}</option>`).join("");
  sel.value=curDept;
  if(isTrainer()){sel.value=myDept();sel.disabled=true;}
  const q=$("staffSearch").value.trim(),d=sel.value;
  const list=scopeDept(D.staff).filter(e=>(!d||deptMatch(e.department,d))&&(!q||e.name.includes(q)||String(e.employeeNo).includes(q)));
  $("staffCount").textContent=list.length;
  window._staffShown=window._staffShown||100;$("staffRows").innerHTML=list.slice(0,window._staffShown).map(e=>`<tr>
    <td><span class="avatar">${esc((e.name||"؟").trim()[0])}</span><b>${esc(e.name)}</b>
      ${e.phone?`<div class="muted">${esc(e.phone)}</div>`:""}</td>
    <td>${esc(e.employeeNo)}</td><td>${esc(e.department)}</td><td>${esc(e.jobTitle)}</td>
    <td>${esc(e.email||"—")}</td><td>${statusBadge(e.status)}</td>
    <td style="white-space:nowrap"><button class="btn secondary small" onclick="staffModal(${e.id})">تعديل</button>
    <button class="btn danger small" onclick="delItem('staff',${e.id},'الموظف ${esc(e.name)}')">حذف</button></td></tr>`).join("")
    ||`<tr><td colspan="7" class="empty">لا نتائج</td></tr>`;
}
let editId=null;
function staffModal(id){
  if(!guardEdit())return;
  editId=id??null;const e=id?D.staff.find(x=>x.id===id):{};
  openModal(`<h3>${id?"تعديل موظف":"إضافة موظف"}</h3>
   ${fld("الاسم",inp("f_name",e.name))}
   <div class="grid2"><div>${fld("الرقم الوظيفي",inp("f_no",e.employeeNo))}</div>
   <div>${fld("الإدارة",`<select id="f_dept">${depts().map(d=>`<option ${d===e.department?"selected":""}>${esc(d)}</option>`).join("")}</select>`)}</div></div>
   <div class="grid2"><div>${fld("المسمى الوظيفي",inp("f_title",e.jobTitle))}</div>
   <div>${fld("الحالة",`<select id="f_status"><option value="active" ${e.status==="active"?"selected":""}>نشط</option><option value="inactive" ${e.status!=="active"&&id?"selected":""}>غير نشط</option></select>`)}</div></div>
   <div class="grid2"><div>${fld("البريد الإلكتروني",inp("f_email",e.email))}</div>
   <div>${fld("الهاتف",inp("f_phone",e.phone))}</div></div>
   ${modalFoot("حفظ","saveStaff()")}`);
}
function saveStaff(){
  if(!guardEdit())return;
  const v={name:$("f_name").value.trim(),employeeNo:$("f_no").value.trim(),department:$("f_dept").value,
    jobTitle:$("f_title").value.trim(),email:$("f_email").value.trim()||null,
    phone:$("f_phone").value.trim()||null,status:$("f_status").value};
  if(!v.name)return alert("أدخل اسم الموظف");
  if(editId)ovEdit("staff",editId,v);else ovAdd("staff",{id:newId(),...v});
  refreshData();closeModal();renderStaff();if(curPage==="dash")renderDash();
}
function deptModal(){
  if(!guardAdmin())return;
  openModal(`<h3>إضافة قسم جديد</h3>
   <p class="muted">سيظهر القسم في كل القوائم والفلاتر، ويُحفظ في قاعدة البيانات.</p>
   ${fld("اسم القسم *",inp("f_deptName","","مثال: الأمن والسلامة"))}
   ${modalFoot("حفظ القسم","saveDept()")}`);
  $("f_deptName").focus();
}
function saveDept(){
  if(!guardAdmin())return;
  const name=$("f_deptName").value.trim().replace(/\s+/g," ");
  if(!name)return alert("أدخل اسم القسم");
  const unified=normalizeDeptName(name);
  if(unified!==name)
    return alert("«"+name+"» مسمى قديم مدمج في قسم «"+unified+"» الموجود أصلاً");
  if(depts().some(d=>d.toLowerCase()===unified.toLowerCase()))
    return alert("قسم «"+unified+"» موجود أصلاً");
  overlay.customDepartments=overlay.customDepartments||[];
  overlay.customDepartments.push(unified);
  saveOverlay(); /* يُزامَن إلى قاعدة البيانات، ويبقى محلياً عند انقطاع الاتصال */
  refreshData();closeModal();renderStaff();applyPerms();
  alert("أُضيف قسم «"+unified+"» وسيظهر في كل القوائم والفلاتر");
}
function delItem(key,id,label){
  if(!guardEdit())return;
  if(key==="skills"&&!guardAdmin())return;
  if(!confirm("حذف "+label+"؟"))return;
  ovDel(key,id);refreshData();
  ({staff:renderStaff,trainers:renderTrainers,courses:renderCourses,skills:renderSkills,records:renderRecords}[key]||(()=>{}))();
}

/* ===== مدربو الأقسام ===== */
function renderTrainers(){
  const sel=$("trDept");
  const tdepts=depts();const curDept=sel.value;
  sel.innerHTML=`<option value="">كل الأقسام</option>`+tdepts.map(d=>`<option>${esc(d)}</option>`).join("");
  sel.value=curDept;
  if(isTrainer()){sel.disabled=true;}
  const q=$("trSearch").value.trim(),d=sel.value;
  const list=scopeDept(D.trainers).filter(t=>(!d||deptMatch(t.department,d))&&(!q||t.name.includes(q)));
  $("trRows").innerHTML=list.map(t=>`<tr>
    <td><span class="avatar">${esc((t.name||"؟").trim()[0])}</span><b>${esc(t.name)}</b></td>
    <td>${esc(t.employeeNo)}</td><td>${esc(t.jobTitle)}</td><td>${esc(t.department)}</td>
    <td>${statusBadge(t.status)}</td>
    <td style="white-space:nowrap"><button class="btn secondary small" onclick="planModal(${t.id})">خطة شهر</button>
    <button class="btn secondary small" onclick="trainerModal(${t.id})">تعديل</button>
    <button class="btn danger small" onclick="delItem('trainers',${t.id},'المدرب ${esc(t.name)}')">حذف</button></td></tr>`).join("")
    ||`<tr><td colspan="6" class="empty">لا نتائج</td></tr>`;
  renderTrainerPerformance(list);
}
function trainerActual(t){
  const recs=D.records.filter(r=>r.department===t.department);
  const present=recs.filter(r=>r.attendance==="present");
  const courses=new Set(present.map(r=>r.courseId));
  return {activities:courses.size,present:present.length,hours:present.reduce((a,r)=>a+(+r.hoursCompleted||0),0)};
}
function renderTrainerPerformance(list){
  const h=hijriNow();
  $("perfRows").innerHTML=list.map(t=>{
    const pl=planFor(t.id,h.key),act=trainerActual(t);
    const planned=pl?(+pl.newStaff||0)+(+pl.refresher||0)+(+pl.activities||0):0;
    const pct=pl&&pl.activities?Math.min(100,Math.round(act.activities/(+pl.activities)*100)):(pl&&pl.completed?100:0);
    return `<tr><td><b>${esc(t.name)}</b></td><td>${esc(t.department)}</td><td>${esc(pl?pl.monthLabel:h.label)}</td>
      <td>${pl?planned:"—"}</td><td>${act.activities}</td><td>${act.present}</td><td>${act.hours}</td>
      <td><b style="color:var(--teal)">${pl?pct+"%":"—"}</b><div class="bar"><i style="width:${pct}%"></i></div></td>
      <td>${pl?(pl.completed?'<span class="badge green">مكتملة</span>':'<span class="badge amber">قيد التنفيذ</span>'):'<span class="badge grey">لا خطة</span>'}</td></tr>`;
  }).join("")||`<tr><td colspan="9" class="empty">لا نتائج</td></tr>`;
  const ids=new Set(list.map(t=>t.id));
  const plans=monthlyPlans().filter(x=>ids.has(x.trainerId)).slice().sort((a,b)=>String(b.monthKey).localeCompare(String(a.monthKey)));
  $("planRows").innerHTML=plans.map(pl=>{
    const t=D.trainers.find(x=>x.id===pl.trainerId)||{};
    const total=(+pl.newStaff||0)+(+pl.refresher||0)+(+pl.activities||0);
    return `<tr><td><b>${esc(t.name||"—")}</b></td><td>${esc(t.department||"—")}</td><td>${esc(pl.monthLabel)}</td>
      <td>${+pl.newStaff||0}</td><td>${+pl.refresher||0}</td><td>${+pl.activities||0}</td><td><b>${total}</b></td>
      <td>${pl.completed?'<span class="badge green">اكتملت</span>':'<span class="badge amber">قيد التنفيذ</span>'}</td>
      <td><button class="btn secondary small" onclick="planModal(${pl.trainerId},'${esc(pl.monthKey)}')">تعديل</button></td></tr>`;
  }).join("")||`<tr><td colspan="9" class="empty">لا خطط شهرية مسجلة بعد — اضغط «خطة شهر» بجانب أي مدرب.</td></tr>`;
}
function trainerModal(id){
  if(!guardEdit())return;
  editId=id??null;const t=id?D.trainers.find(x=>x.id===id):{};
  openModal(`<h3>${id?"تعديل مدرب":"تسجيل مدرب قسم"}</h3>
   ${fld("الاسم",inp("f_name",t.name))}
   <div class="grid2"><div>${fld("الرقم الوظيفي",inp("f_no",t.employeeNo))}</div>
   <div>${fld("القسم",`<select id="f_dept">${depts().map(d=>`<option ${d===t.department?"selected":""}>${esc(d)}</option>`).join("")}</select>`)}</div></div>
   <div class="grid2"><div>${fld("المسمى الوظيفي",inp("f_title",t.jobTitle))}</div>
   <div>${fld("الحالة",`<select id="f_status"><option value="active">نشط</option><option value="inactive" ${t.status!=="active"&&id?"selected":""}>غير نشط</option></select>`)}</div></div>
   ${fld("ملاحظات",`<textarea id="f_notes" rows="2">${esc(t.notes||"")}</textarea>`)}
   ${modalFoot("حفظ","saveTrainer()")}`);
}
function saveTrainer(){
  if(!guardEdit())return;
  const v={name:$("f_name").value.trim(),employeeNo:$("f_no").value.trim(),department:$("f_dept").value,
    jobTitle:$("f_title").value.trim(),status:$("f_status").value,notes:$("f_notes").value.trim()||null};
  if(!v.name)return alert("أدخل اسم المدرب");
  if(editId)ovEdit("trainers",editId,v);else ovAdd("trainers",{id:newId(),...v});
  refreshData();closeModal();renderTrainers();
}
function planModal(id,monthKey){
  if(!guardEdit())return;
  const t=D.trainers.find(x=>x.id===id);if(!t)return;
  const h=hijriNow();const key=monthKey||h.key;
  const pl=planFor(id,key)||{};
  const label=pl.monthLabel||h.label;
  openModal(`<h3>خطة المدرب الشهرية — ${esc(label)}</h3>
   <p class="muted">${esc(t.name)} — القسم: ${esc(t.department)} — تُحفظ الخطة في قاعدة البيانات.</p>
   ${fld("عدد الموظفين الجدد المخطط لتهيئتهم",`<input id="f_planNew" type="number" min="0" step="1" value="${+pl.newStaff||0}">`)}
   ${fld("عدد الموظفين المخطط لتدريبهم تنشيطياً",`<input id="f_planRef" type="number" min="0" step="1" value="${+pl.refresher||0}">`)}
   ${fld("عدد أنشطة التدريب المخططة",`<input id="f_planAct" type="number" min="0" step="1" value="${+pl.activities||0}">`)}
   <label style="display:flex;gap:10px;align-items:center;color:var(--text);margin-top:16px">
     <input id="f_planDone" type="checkbox" style="width:auto" ${pl.completed?"checked":""}> اكتملت خطة الشهر</label>
   <div class="row" style="margin-top:20px;justify-content:flex-start">
     <button class="btn" onclick="savePlan(${id},'${key}','${esc(label)}')">حفظ الخطة</button>
     <button class="btn secondary" onclick="closeModal()">إلغاء</button></div>`);
}
function savePlan(id,monthKey,monthLabel){
  if(!guardEdit())return;
  const vals=[$("f_planNew").value,$("f_planRef").value,$("f_planAct").value].map(v=>Number(v));
  if(vals.some(v=>!Number.isFinite(v)||v<0))return alert("أدخل أعداداً صحيحة غير سالبة");
  if(!Array.isArray(overlay.monthlyPlans))overlay.monthlyPlans=[];
  const item={trainerId:id,monthKey,monthLabel,newStaff:vals[0],refresher:vals[1],activities:vals[2],completed:$("f_planDone").checked,updatedAt:new Date().toISOString()};
  const i=overlay.monthlyPlans.findIndex(x=>x.trainerId===id&&x.monthKey===monthKey);
  if(i>=0)overlay.monthlyPlans[i]=item;else overlay.monthlyPlans.push(item);
  saveOverlay();closeModal();renderTrainers();
}

/* ===== الدورات ===== */
const courseStatus=s=>({completed:"مكتملة",ongoing:"جارية",planned:"مخططة",cancelled:"ملغاة"}[s]||s||"—");
function renderCourses(){
  const q=$("coSearch").value.trim();
  const list=scopeDept(D.courses).filter(c=>!q||c.title.includes(q));
  $("coRows").innerHTML=list.map(c=>{
    const n=D.records.filter(r=>r.courseId===c.id).length;
    return `<tr><td><b>${esc(c.title)}</b>${c.notes?`<div class="muted">${esc(c.notes)}</div>`:""}
      <div><span class="badge teal">${n} مشارك</span></div></td>
    <td>${esc(c.provider||"—")}</td><td>${esc((c.departments||[c.department]).filter(Boolean).join("، "))}</td>
    <td>${c.courseType==="internal"?"داخلية":c.courseType==="external"?"خارجية":esc(c.courseType||"—")}</td>
    <td>${courseDateHTML(c)}</td><td>${c.hours??"—"} ساعة</td><td>${esc(c.location||"—")}</td>
    <td><span class="badge ${c.status==="completed"?"green":"amber"}">${courseStatus(c.status)}</span></td>
    <td style="white-space:nowrap">
      <button class="btn secondary small" onclick="assignModal(${c.id})">إسناد موظفين</button>
      <button class="btn secondary small" onclick="attendanceModal(${c.id})">كشف حضور</button>
      <button class="btn secondary small" onclick="courseModal(${c.id})">تعديل</button>
      <button class="btn danger small" onclick="delItem('courses',${c.id},'الدورة ${esc(c.title)}')">حذف</button></td></tr>`;}).join("")
    ||`<tr><td colspan="9" class="empty">لا نتائج</td></tr>`;
}
function updDeptCount(){
  const el=$("deptCount");if(el)el.textContent="المحدد: "+document.querySelectorAll(".deptChk:checked").length;
}
function toggleCourseDepts(all){
  document.querySelectorAll(".deptChk:not(:disabled)").forEach(x=>x.checked=all);
  updDeptCount();
}
function courseModal(id){
  if(!guardEdit())return;
  editId=id??null;const c=id?D.courses.find(x=>x.id===id):{};
  const linked=new Set(D.courseSkills.filter(x=>x.courseId===id).map(x=>x.skillId));
  const cats={};D.skills.forEach(s=>{(cats[s.category||"أخرى"]=cats[s.category||"أخرى"]||[]).push(s);});
  const curDepts=new Set((Array.isArray(c.departments)&&c.departments.length?c.departments:[c.department])
    .map(d=>d&&normalizeDeptName(d)).filter(Boolean));
  if(isTrainer()&&myDept())curDepts.add(myDept());
  const deptBox=`<div class="row" style="justify-content:space-between;margin-bottom:6px">
     <span class="muted" id="deptCount">المحدد: ${curDepts.size}</span>
     ${isTrainer()?"":`<span><button type="button" class="btn secondary small" onclick="toggleCourseDepts(true)">تحديد الكل</button>
     <button type="button" class="btn secondary small" onclick="toggleCourseDepts(false)">مسح</button></span>`}</div>
    <div class="skillsBox" style="max-height:190px;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:2px 14px">
    ${depts().map(d=>`<label><input type="checkbox" class="deptChk" value="${esc(d)}" onchange="updDeptCount()" ${curDepts.has(d)?"checked":""} ${isTrainer()?"disabled":""}>${esc(d)}</label>`).join("")}</div>
    ${isTrainer()?`<div class="muted" style="margin-top:6px">مدرب القسم مقيد بقسمه: ${esc(myDept())}</div>`:""}`;
  const curHijri=c.startDateHijri?(()=>{const m=/^(\d+)-(\d+)-(\d+)/.exec(c.startDateHijri);return m?{y:+m[1],m:+m[2],d:+m[3]}:null;})()
    :gregorianISOToHijri(c.startDate);
  const initHijri=curHijri||(id?null:hijriToday());
  const thisHijriYear=hijriToday().y;
  const yFrom=Math.min(thisHijriYear-5,initHijri?initHijri.y:thisHijriYear);
  const yTo=Math.max(thisHijriYear+10,initHijri?initHijri.y:thisHijriYear);
  const dateBox=`<div style="display:grid;grid-template-columns:90px 1fr 110px;gap:10px">
     <select id="f_hDay" aria-label="اليوم الهجري" onchange="updCourseDate()"><option value="">اليوم</option>
       ${Array.from({length:30},(_,i)=>i+1).map(d=>`<option value="${d}" ${initHijri&&d===initHijri.d?"selected":""}>${d}</option>`).join("")}</select>
     <select id="f_hMonth" aria-label="الشهر الهجري" onchange="updCourseDate()"><option value="">الشهر</option>
       ${HIJRI_MONTHS.map((name,i)=>`<option value="${i+1}" ${initHijri&&i+1===initHijri.m?"selected":""}>${name}</option>`).join("")}</select>
     <select id="f_hYear" aria-label="السنة الهجرية" onchange="updCourseDate()"><option value="">السنة</option>
       ${Array.from({length:yTo-yFrom+1},(_,i)=>yFrom+i).map(y=>`<option value="${y}" ${initHijri&&y===initHijri.y?"selected":""}>${y} هـ</option>`).join("")}</select></div>
     <div class="muted" id="f_dateGreg" style="margin-top:6px"></div>`;
  openModal(`<h3>${id?"تعديل دورة":"إضافة دورة تدريبية"}</h3>
   ${fld("عنوان الدورة",inp("f_title",c.title))}
   ${fld("المدرب / الجهة",inp("f_provider",c.provider))}
   ${fld("الأقسام",deptBox)}
   <div class="grid2"><div>${fld("النوع",`<select id="f_type"><option value="internal">داخلية</option><option value="external" ${c.courseType==="external"?"selected":""}>خارجية</option></select>`)}</div>
   <div>${fld("الحالة",`<select id="f_status">${["planned","ongoing","completed","cancelled"].map(s=>`<option value="${s}" ${s===c.status?"selected":""}>${courseStatus(s)}</option>`).join("")}</select>`)}</div></div>
   ${fld("التاريخ الهجري (اليوم / الشهر / السنة)",dateBox)}
   <div class="grid2"><div>${fld("المدة (ساعات)",`<input id="f_hours" type="number" min="0" step="0.5" value="${c.hours??""}">`)}</div>
   <div>${fld("رقم الدورة",inp("f_code",c.code||""))}</div></div>
   ${fld("المكان",inp("f_loc",c.location))}
   ${fld("الوصف",`<textarea id="f_notes" rows="2">${esc(c.notes||"")}</textarea>`)}
   ${fld("المهارات المرتبطة",`<div class="skillsBox">${Object.entries(cats).map(([cat,ss])=>
     `<h4>${esc(cat)}</h4>`+ss.map(s=>`<label><input type="checkbox" class="skChk" value="${s.id}" ${linked.has(s.id)?"checked":""}>${esc(s.name)}</label>`).join("")).join("")}</div>`)}
   ${modalFoot("حفظ الدورة","saveCourse()")}`);
  updCourseDate();
}
function saveCourse(){
  if(!guardEdit())return;
  const chosenDepts=[...document.querySelectorAll(".deptChk:checked")].map(x=>x.value);
  if(!chosenDepts.length)return alert("اختر قسماً واحداً على الأقل");
  const cd=readCourseDate();
  if(cd.error)return alert(cd.error);
  const v={title:$("f_title").value.trim(),provider:$("f_provider").value.trim(),department:chosenDepts[0],
    departments:chosenDepts,courseType:$("f_type").value,status:$("f_status").value,
    startDate:cd.gregorian,startDateHijri:cd.hijri,hours:parseFloat($("f_hours").value)||0,code:$("f_code").value.trim(),
    location:$("f_loc").value.trim(),notes:$("f_notes").value.trim()||null};
  if(!v.title)return alert("أدخل عنوان الدورة");
  let cid=editId;
  if(editId)ovEdit("courses",editId,v);else{cid=newId();ovAdd("courses",{id:cid,...v});}
  /* تحديث روابط المهارات */
  const chosen=[...document.querySelectorAll(".skChk:checked")].map(x=>+x.value);
  D.courseSkills.filter(x=>x.courseId===cid).forEach(x=>{if(!chosen.includes(x.skillId))ovDel("courseSkills",x.id??(x.courseId+"-"+x.skillId));});
  chosen.forEach(sid=>{
    if(!D.courseSkills.some(x=>x.courseId===cid&&x.skillId===sid)){
      const s=D.skills.find(x=>x.id===sid);
      ovAdd("courseSkills",{id:newId(),courseId:cid,skillId:sid,skillName:s?s.name:"",category:s?s.category:""});}});
  refreshData();closeModal();renderCourses();
}
let assignSel=new Set();   /* تحديد ثابت أثناء فتح النافذة، لا يضيع مع البحث/الفلتر */
let assignVisible=[];      /* معرّفات الظاهرين حالياً (غير المسندين سابقاً) */
function assignModal(cid){
  if(!guardEdit())return;
  const c=D.courses.find(x=>x.id===cid);
  window._enrolled=new Set(D.records.filter(r=>r.courseId===cid).map(r=>r.employeeId));
  assignSel=new Set();
  openModal(`<h3>إسناد موظفين — ${esc(c.title)}</h3>
   <div class="row" style="gap:10px">
     <input id="asSearch" placeholder="بحث بالاسم أو الرقم…" style="flex:1" oninput="renderAssign(${cid})">
     <select id="asDept" style="flex:1" onchange="renderAssign(${cid})">
       <option value="">كل الأقسام</option>
       ${depts().map(d=>`<option>${esc(d)}</option>`).join("")}
     </select>
   </div>
   <div class="row" style="justify-content:space-between;margin-top:10px">
     <span class="muted" id="asCount">المحدد: 0</span>
     <span><button type="button" class="btn secondary small" onclick="selectVisibleAssign(${cid})">تحديد الظاهرين</button>
     <button type="button" class="btn secondary small" onclick="clearAssign(${cid})">مسح التحديد</button></span>
   </div>
   <div class="skillsBox" id="asList" style="max-height:340px;margin-top:10px"></div>
   ${modalFoot("إسناد المحددين",`saveAssign(${cid})`)}`);
  renderAssign(cid);
}
function updAssignCount(){
  const el=$("asCount");if(el)el.textContent="المحدد: "+assignSel.size;
}
function toggleAssign(ch){
  const id=+ch.value;
  if(ch.checked)assignSel.add(id);else assignSel.delete(id);
  updAssignCount();
}
function selectVisibleAssign(cid){
  assignVisible.forEach(id=>assignSel.add(id));
  renderAssign(cid);
}
function clearAssign(cid){
  assignSel.clear();
  renderAssign(cid);
}
function renderAssign(cid){
  const q=$("asSearch").value.trim();
  const dept=$("asDept").value;
  const list=scopeDept(D.staff).filter(e=>
    (!q||e.name.includes(q)||String(e.employeeNo).includes(q))&&
    (!dept||deptMatch(e.department,dept)));
  assignVisible=list.filter(e=>!window._enrolled.has(e.id)).map(e=>e.id);
  $("asList").innerHTML=list.map(e=>{
    const done=window._enrolled.has(e.id);
    return `<label><input type="checkbox" class="asChk" value="${e.id}" onchange="toggleAssign(this)"
      ${done?"checked disabled":assignSel.has(e.id)?"checked":""}>
      ${esc(e.name)} <span class="muted">— ${esc(e.employeeNo)} — ${esc(e.department)}${done?" — مسند سابقاً":""}</span></label>`;}).join("")
    ||`<div class="empty">لا نتائج</div>`;
  updAssignCount();
}
function saveAssign(cid){
  if(!guardEdit())return;
  if(!assignSel.size)return alert("اختر موظفاً واحداً على الأقل للإسناد");
  const c=D.courses.find(x=>x.id===cid);
  [...assignSel].forEach(id=>{
    if(window._enrolled.has(id))return;   /* لا تكرار للمسند سابقاً */
    const e=D.staff.find(x=>x.id===id);if(!e)return;
    ovAdd("records",{id:newId(),employeeId:e.id,employeeNo:e.employeeNo,employeeName:e.name,
      department:e.department,courseId:cid,courseTitle:c.title,courseStartDate:c.startDate,
      courseHours:c.hours,attendance:"present",hoursCompleted:c.hours,notes:null});});
  assignSel.clear();
  refreshData();closeModal();renderCourses();
}
function attendanceModal(cid){
  const c=D.courses.find(x=>x.id===cid);
  const recs=D.records.filter(r=>r.courseId===cid);
  openModal(`<h3>كشف حضور — ${esc(c.title)}</h3>
   <p class="muted">${courseDateHTML(c)} — ${c.hours} ساعة — ${recs.length} مشارك</p>
   <table><thead><tr><th>الموظف</th><th>الإدارة</th><th>الحضور</th><th>الساعات</th></tr></thead><tbody>
   ${recs.map(r=>`<tr><td>${esc(r.employeeName)}</td><td>${esc(r.department)}</td>
     <td>${attBadge(r.attendance)}</td><td>${r.hoursCompleted??"—"}</td></tr>`).join("")
     ||`<tr><td colspan="4" class="empty">لا مشاركون بعد</td></tr>`}</tbody></table>
   <div class="row" style="margin-top:18px"><button class="btn secondary" onclick="window.print()">طباعة</button>
   <button class="btn secondary" onclick="closeModal()">إغلاق</button></div>`);
}
const attBadge=a=>a==="present"?`<span class="badge green">حاضر</span>`:
  a==="absent"?`<span class="badge grey">غائب</span>`:`<span class="badge amber">${esc(a||"—")}</span>`;

/* ===== المهارات ===== */
function renderSkills(){
  const q=$("skSearch").value.trim();
  const list=D.skills.filter(s=>!q||s.name.includes(q)||(s.category||"").includes(q));
  $("skCount").textContent=list.length;
  const cats={};list.forEach(s=>{(cats[s.category||"أخرى"]=cats[s.category||"أخرى"]||[]).push(s);});
  $("skBody").innerHTML=Object.entries(cats).map(([cat,ss])=>`
    <h3 style="color:var(--teal);margin:18px 0 8px">${esc(cat)} <span class="badge teal">${ss.length}</span></h3>
    <table><tbody>${ss.map(s=>`<tr><td style="width:34%"><b>${esc(s.name)}</b></td>
      <td class="muted">${esc(s.description||"")}</td>
      <td style="white-space:nowrap;width:170px"><button class="btn secondary small" onclick="skillModal(${s.id})">تعديل</button>
      <button class="btn danger small" onclick="delItem('skills',${s.id},'المهارة ${esc(s.name)}')">حذف</button></td></tr>`).join("")}
    </tbody></table>`).join("")||`<div class="empty">لا نتائج</div>`;
}
function skillModal(id){
  if(!guardAdmin())return;
  editId=id??null;const s=id?D.skills.find(x=>x.id===id):{};
  const cats=[...new Set(D.skills.map(x=>x.category).filter(Boolean))];
  openModal(`<h3>${id?"تعديل مهارة":"إضافة مهارة"}</h3>
   ${fld("اسم المهارة",inp("f_name",s.name))}
   ${fld("التصنيف",`<input id="f_cat" list="catList" value="${esc(s.category||"")}"><datalist id="catList">${cats.map(c=>`<option value="${esc(c)}">`).join("")}</datalist>`)}
   ${fld("الوصف",`<textarea id="f_desc" rows="3">${esc(s.description||"")}</textarea>`)}
   ${modalFoot("حفظ","saveSkill()")}`);
}
function saveSkill(){
  if(!guardAdmin())return;
  const v={name:$("f_name").value.trim(),category:$("f_cat").value.trim(),description:$("f_desc").value.trim()};
  if(!v.name)return alert("أدخل اسم المهارة");
  if(editId)ovEdit("skills",editId,v);else ovAdd("skills",{id:newId(),...v});
  refreshData();closeModal();renderSkills();
}

/* ===== سجلات التدريب ===== */
function renderRecords(){
  const q=$("recSearch").value.trim();
  const list=scopeDept(D.records).filter(r=>!q||(r.employeeName||"").includes(q)||(r.courseTitle||"").includes(q));
  $("recRows").innerHTML=list.map(r=>`<tr>
    <td><b>${esc(r.employeeName)}</b><div class="muted">${esc(r.employeeNo||"")}</div></td>
    <td>${esc(r.department)}</td><td>${esc(r.courseTitle)}</td><td>${esc(r.courseStartDate||"—")}</td>
    <td>${attBadge(r.attendance)}</td><td>${r.hoursCompleted??"—"}</td><td>${esc(r.notes||"")}</td>
    <td style="white-space:nowrap"><button class="btn secondary small" onclick="recordModal(${r.id})">تعديل</button>
    <button class="btn danger small" onclick="delItem('records',${r.id},'هذا السجل')">حذف</button></td></tr>`).join("")
    ||`<tr><td colspan="8" class="empty">لا نتائج</td></tr>`;
}
function recordModal(id){
  if(!guardEdit())return;
  editId=id??null;const r=id?D.records.find(x=>x.id===id):{};
  openModal(`<h3>${id?"تعديل سجل":"تسجيل مشاركة"}</h3>
   ${fld("الموظف",`<select id="f_emp">${scopeDept(D.staff).map(e=>`<option value="${e.id}" ${e.id===r.employeeId?"selected":""}>${esc(e.name)} — ${esc(e.employeeNo)}</option>`).join("")}</select>`)}
   ${fld("الدورة",`<select id="f_course">${scopeDept(D.courses).map(c=>`<option value="${c.id}" ${c.id===r.courseId?"selected":""}>${esc(c.title)}</option>`).join("")}</select>`)}
   <div class="grid2"><div>${fld("حالة الحضور",`<select id="f_att">
     <option value="present" ${r.attendance==="present"?"selected":""}>حاضر</option>
     <option value="absent" ${r.attendance==="absent"?"selected":""}>غائب</option>
     <option value="excused" ${r.attendance==="excused"?"selected":""}>معذور</option></select>`)}</div>
   <div>${fld("الساعات المنجزة",`<input id="f_hours" type="number" min="0" step="0.5" value="${r.hoursCompleted??""}">`)}</div></div>
   ${fld("التاريخ",`<input id="f_date" type="date" value="${esc(r.courseStartDate||"")}">`)}
   ${fld("ملاحظات",`<textarea id="f_notes" rows="2">${esc(r.notes||"")}</textarea>`)}
   ${modalFoot("حفظ","saveRecord()")}`);
}
function saveRecord(){
  if(!guardEdit())return;
  const e=D.staff.find(x=>x.id===+$("f_emp").value),c=D.courses.find(x=>x.id===+$("f_course").value);
  if(!e||!c)return alert("اختر الموظف والدورة");
  const v={employeeId:e.id,employeeNo:e.employeeNo,employeeName:e.name,department:e.department,
    courseId:c.id,courseTitle:c.title,courseStartDate:$("f_date").value||c.startDate,courseHours:c.hours,
    attendance:$("f_att").value,hoursCompleted:parseFloat($("f_hours").value)||0,
    notes:$("f_notes").value.trim()||null};
  if(editId)ovEdit("records",editId,v);else ovAdd("records",{id:newId(),...v});
  refreshData();closeModal();renderRecords();
}

/* ===== التقارير ===== */
function renderReports(){
  $("repBody").innerHTML=`<div class="card"><div class="row">
    <select id="repDept" style="flex:1;min-width:180px"><option value="">كل الإدارات</option>
      ${depts().map(d=>`<option>${esc(d)}</option>`).join("")}</select>
    <select id="repCourse" style="flex:1;min-width:180px"><option value="">كل الدورات</option>
      ${D.courses.map(c=>`<option value="${c.id}">${esc(c.title)}</option>`).join("")}</select>
    <button class="btn" onclick="exportCSV()">تصدير CSV</button>
    <button class="btn secondary" onclick="window.print()">طباعة</button></div>
    <div id="repTable" style="margin-top:14px"></div></div>`;
  if(isTrainer()){$("repDept").value=myDept();$("repDept").disabled=true;}
  $("repDept").onchange=renderRepTable;$("repCourse").onchange=renderRepTable;renderRepTable();applyPerms();
}
function repList(){
  const d=$("repDept").value,c=$("repCourse").value;
  return scopeDept(D.records).filter(r=>(!d||deptMatch(r.department,d))&&(!c||r.courseId===+c));
}
function renderRepTable(){
  const list=repList(),present=list.filter(r=>r.attendance==="present").length;
  $("repTable").innerHTML=`<p class="muted">السجلات: <b>${list.length}</b> — الحاضرون: <b>${present}</b></p>
   <table><thead><tr><th>الموظف</th><th>الرقم</th><th>الإدارة</th><th>الدورة</th><th>التاريخ</th><th>الحضور</th><th>الساعات</th></tr></thead>
   <tbody>${list.map(r=>`<tr><td>${esc(r.employeeName)}</td><td>${esc(r.employeeNo||"")}</td><td>${esc(r.department)}</td>
     <td>${esc(r.courseTitle)}</td><td>${esc(r.courseStartDate||"")}</td><td>${attBadge(r.attendance)}</td>
     <td>${r.hoursCompleted??""}</td></tr>`).join("")||`<tr><td colspan="7" class="empty">لا نتائج</td></tr>`}</tbody></table>`;
}
function exportCSV(){
  const rows=[["الموظف","الرقم الوظيفي","الإدارة","الدورة","التاريخ","الحضور","الساعات"],
    ...repList().map(r=>[r.employeeName,r.employeeNo,r.department,r.courseTitle,r.courseStartDate,
      r.attendance==="present"?"حاضر":r.attendance,r.hoursCompleted])];
  const csv="\ufeff"+rows.map(r=>r.map(x=>`"${String(x??"").replace(/"/g,'""')}"`).join(",")).join("\n");
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  a.download="sadaa-training-report.csv";a.click();URL.revokeObjectURL(a.href);
}

/* ===== المستخدمون والصلاحيات ===== */
function accStatusBadge(a){
  const st=a.status||"مفعّل";
  return `<span class="badge ${st==="مفعّل"?"green":st==="ملغي"?"grey":"amber"}">${esc(st)}</span>`;
}
function renderUsers(){
  if(!isAdmin()){$("usersBody").innerHTML=`<div class="card empty">قسم المستخدمين والصلاحيات لمدير التدريب فقط.</div>`;return;}
  const accounts=allAccounts();
  const grants=overlay.emailGrants||[];
  refreshResetRequests();
  const reqs=(overlay.resetRequests||[]).filter(r=>r.status!=="done");
  const admins=accounts.filter(a=>a.role==="مدير تدريب").length;
  $("usersBody").innerHTML=`
  <div class="card">
   <p class="muted">الدخول بالرقم الوظيفي وكلمة المرور، وكلمة المرور تُسلَّم يدوياً ولا يرسلها النظام.
   الحساب الحالي: <b>${esc(window._empNo||"")}</b> — ${esc(myRole())}. مديرو التدريب: <b>${admins}</b></p>
   <div class="row"><button class="btn" onclick="accountModal()">+ إنشاء حساب دخول</button>
   <button class="btn secondary" onclick="grantModal()">+ إضافة منح بريد</button></div>
   <h3 style="color:var(--purple)">حسابات الدخول</h3>
   <div style="overflow-x:auto"><table><thead><tr><th>الموظف</th><th>الرقم الوظيفي</th><th>حالة الدخول</th>
   <th>الدور</th><th>إشعار كلمة المرور</th><th>الإدارة</th><th></th></tr></thead><tbody>
   ${accounts.map(a=>`<tr>
     <td><span class="avatar">${esc((a.name||"؟").trim()[0])}</span><b>${esc(a.name||"—")}</b>
       ${a.email?`<div class="muted">${esc(a.email)}</div>`:""}</td>
     <td>${esc(a.no||"—")}</td><td>${accStatusBadge(a)}</td>
     <td><span class="badge teal">${esc(a.role)}</span></td>
     <td>${esc(a.notice||"بانتظار الإشعار")}</td><td>${esc(a.dept||"الكل")}</td>
     <td style="white-space:nowrap">
       ${a.no?`<button class="btn secondary small" onclick="accountEditModal('${esc(a.no)}')">تعديل الصلاحية</button>
       <button class="btn secondary small" onclick="resetPassModal('${esc(a.no)}')">إعادة تعيين</button>`:""}
       ${a.role==="مدير تدريب"&&String(a.no)!==String(window._empNo)?`<button class="btn danger small" onclick="revokeAdmin('${esc(a.no)}')">إلغاء المدير</button>`:""}
     </td></tr>`).join("")}
   </tbody></table></div>
  </div>
  <div class="card"><h3 style="margin-top:0;color:var(--purple)">طلبات استعادة كلمة المرور</h3>
   ${reqs.length?`<table><thead><tr><th>الموظف</th><th>الرقم الوظيفي</th><th>تاريخ الطلب</th><th></th></tr></thead><tbody>
     ${reqs.map(r=>`<tr><td><b>${esc(r.name||"—")}</b></td><td>${esc(r.no)}</td>
       <td>${esc((r.requestedAt||"").slice(0,10))}</td>
       <td style="white-space:nowrap"><button class="btn secondary small" onclick="resetPassModal('${esc(r.no)}')">إعادة تعيين</button>
       <button class="btn secondary small" onclick="resolveReset(${r.id})">تمت المعالجة</button></td></tr>`).join("")}
     </tbody></table>`:`<div class="empty">لا طلبات معلّقة</div>`}
  </div>
  <div class="card"><h3 style="margin-top:0;color:var(--purple)">منح البريد الإلكتروني عبر HR</h3>
   ${grants.length?`<table><thead><tr><th>الموظف</th><th>الرقم الوظيفي</th><th>البريد الإلكتروني</th><th>ملاحظة</th><th></th></tr></thead><tbody>
     ${grants.map(g=>`<tr><td><b>${esc(g.name||"—")}</b></td><td>${esc(g.no||"—")}</td>
       <td>${esc(g.email)}</td><td>${esc(g.note||"")}</td>
       <td><button class="btn danger small" onclick="delGrant(${g.id})">حذف</button></td></tr>`).join("")}
     </tbody></table>`:`<div class="empty">لا منح بريد مسجلة بعد</div>`}
  </div>`;
  applyPerms();
}
function empOptions(selId){
  return D.staff.map(e=>`<option value="${e.id}" ${e.id===selId?"selected":""}>${esc(e.name)} — ${esc(e.employeeNo)} — ${esc(e.department)}</option>`).join("");
}
function accountModal(){
  if(!guardAdmin())return;
  openModal(`<h3>إنشاء حساب دخول</h3>
   <p class="muted">الرقم الوظيفي هو معرّف الدخول، وكلمة المرور المؤقتة تُسلَّم يدوياً.</p>
   ${fld("الموظف * — ابحث بالاسم أو الرقم الوظيفي أو القسم",`<input id="f_empSearch" autocomplete="off" placeholder="اكتب للبحث واختر من النتائج" oninput="accEmpSearch()" onkeydown="accEmpKey(event)"><input type="hidden" id="f_emp"><div id="f_empResults" class="empResults"></div>`)}
   <div class="grid2"><div>${fld("الرقم الوظيفي",`<input id="f_no" readonly>`)}</div>
   <div>${fld("كلمة المرور المؤقتة * (6 أحرف على الأقل)",`<input id="f_pass" type="password" placeholder="6 أحرف على الأقل">`)}</div></div>
   <div class="grid2"><div>${fld("الدور *",`<select id="f_role" onchange="accRoleChanged()">
     <option>مدير تدريب</option><option>مدرب قسم</option><option>مشاهد</option></select>`)}</div>
   <div>${fld("القسم (لمدرب القسم)",`<select id="f_dept">${depts().map(d=>`<option>${esc(d)}</option>`).join("")}</select>`)}</div></div>
   ${fld("البريد الإلكتروني (اختياري)",inp("f_email","","name@sadaa.example"))}
   ${modalFoot("إنشاء الحساب","saveAccount()")}`);
  accRoleChanged();setTimeout(()=>{const i=$("f_empSearch");if(i)i.focus();},50);
}
/* بحث الموظفين في نافذة إنشاء الحساب: عربي/إنجليزي/أرقام */
function normSearch(v){
  return String(v||"").toLowerCase()
    .replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[ً-ٰٟ]/g,"")
    .replace(/[إأآا]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/ؤ/g,"و").replace(/ئ/g,"ي")
    .replace(/\s+/g," ").trim();
}
function accEmpMatches(q){
  const nq=normSearch(q);if(!nq)return[];
  const terms=nq.split(" ");
  const hasAcc=new Set(allAccounts().map(a=>String(a.no)));
  return (D.staff||[]).map(e=>{
    const name=normSearch(e.name),no=normSearch(e.employeeNo),dept=normSearch(e.department);
    const hay=name+" "+no+" "+dept;
    if(!terms.every(t=>hay.includes(t)))return null;
    let score=0;
    if(no===nq)score+=100;else if(no.startsWith(nq))score+=60;
    if(name.startsWith(nq))score+=50;else if(name.includes(nq))score+=30;
    if(dept.includes(nq))score+=10;
    return{e,score,hasAcc:hasAcc.has(String(e.employeeNo))};
  }).filter(Boolean).sort((a,b)=>b.score-a.score||String(a.e.name).localeCompare(String(b.e.name),"ar")).slice(0,12);
}
function accEmpSearch(){
  const box=$("f_empResults");if(!box)return;
  const q=$("f_empSearch").value;
  if($("f_emp").value&&q!==$("f_empSearch").dataset.picked){$("f_emp").value="";$("f_no").value="";}
  if(!normSearch(q)){box.className="empResults";box.innerHTML="";return;}
  const hits=accEmpMatches(q);
  box.className="empResults open";
  box.innerHTML=hits.length?hits.map((h,i)=>`<button type="button" class="${i===0?"sel":""}" onclick="accEmpPick(${h.e.id})">
    <span><b>${esc(h.e.name)}</b> <span class="muted">— ${esc(h.e.employeeNo||"—")} — ${esc(h.e.department||"")}</span></span>
    ${h.hasAcc?`<span class="badge amber">لديه حساب</span>`:""}</button>`).join("")
    :`<div class="none">لا نتائج مطابقة — جرّب الاسم أو الرقم الوظيفي أو القسم</div>`;
}
function accEmpPick(id){
  const e=(D.staff||[]).find(x=>x.id===id);if(!e)return;
  $("f_emp").value=e.id;
  $("f_empSearch").value=e.name+" — "+(e.employeeNo||"")+" — "+(e.department||"");
  $("f_empSearch").dataset.picked=$("f_empSearch").value;
  const box=$("f_empResults");box.className="empResults";box.innerHTML="";
  accEmpChanged();
}
function accEmpKey(ev){
  if(ev.key==="Enter"){
    ev.preventDefault();
    const hits=accEmpMatches($("f_empSearch").value);
    if(hits.length)accEmpPick(hits[0].e.id);
  }else if(ev.key==="Escape"){
    const box=$("f_empResults");if(box){box.className="empResults";box.innerHTML="";}
  }
}
function accEmpChanged(){
  const e=D.staff.find(x=>x.id===+$("f_emp").value);if(!e)return;
  $("f_no").value=e.employeeNo||"";
  if($("f_dept"))$("f_dept").value=e.department||$("f_dept").value;
  if($("f_email")&&!$("f_email").value)$("f_email").value=e.email||"";
}
function accRoleChanged(){
  const trainer=$("f_role").value==="مدرب قسم";
  $("f_dept").disabled=!trainer;
}
async function saveAccount(){
  if(!guardAdmin())return;
  const e=D.staff.find(x=>x.id===+$("f_emp").value);
  const no=String(e?e.employeeNo:$("f_no").value).trim(),pass=$("f_pass").value;
  const role=$("f_role").value;
  const dept=role==="مدرب قسم"?$("f_dept").value:"الكل";
  if(!e||!no)return alert("اختر الموظف");
  if(pass.length<6)return alert("كلمة المرور المؤقتة 6 أحرف على الأقل");
  /* سجل حساب موجود لا يعني وجود حساب دخول فعلي: الحسابات المنقولة
     من المنصة الأصلية لها سجل فقط. نحاول إنشاء حساب الدخول أولاً:
     نجاحه يعني أنه لم يكن موجوداً فيُفعَّل السجل، وخطأ «مسجل أصلاً»
     يعني أن حساب الدخول موجود فعلاً فتوجيهه لإعادة التعيين. */
  const existing=allAccounts().find(a=>String(a.no)===no);
  const migrated=!!existing;
  if(!sb)return alert("تعذّر الاتصال، تحقق من الشبكة وحاول مجدداً");
  const btn=document.querySelector("#modalBox .btn");
  if(btn){btn.disabled=true;btn.textContent="جارٍ إنشاء الحساب…";}
  /* عميل ثانوي حتى لا تتبدل جلسة الأدمن الحالية */
  const tmp=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,
    {auth:{persistSession:false,autoRefreshToken:false,storageKey:"sadaa-signup-tmp"}});
  let signData=null,signError=null;
  try{
    ({data:signData,error:signError}=await tmp.auth.signUp(
      {email:no+"@trainingpath.me",password:pass}));
  }catch(err){signError=err;}
  await tmp.auth.signOut().catch(()=>{});
  const already=signError&&(/already|registered|exists/i.test(
      String(signError.message||"")+" "+String(signError.code||"")))
    ||(signData&&signData.user&&Array.isArray(signData.user.identities)
      &&signData.user.identities.length===0);
  if(already){
    if(btn){btn.disabled=false;btn.textContent="إنشاء الحساب";}
    return alert("حساب الدخول للرقم "+no+" موجود فعلاً، فلا حاجة لإنشائه.\n"+
      "إن نسي المستخدم كلمة مروره فاستخدم زر «إعادة تعيين» بجانب حسابه في قائمة الحسابات.");
  }
  if(signError){
    if(btn){btn.disabled=false;btn.textContent="إنشاء الحساب";}
    return alert("تعذّر إنشاء حساب الدخول: "+(signError.message||signError));
  }
  overlay.accounts=overlay.accounts||[];
  overlay.accounts=overlay.accounts.filter(a=>String(a.no)!==no);
  overlay.accounts.push({...(existing||{}),no,name:e.name,
    email:$("f_email").value.trim()||(existing?existing.email:"")||"",role,dept,
    status:"مفعّل",notice:"بانتظار الإشعار",mustChangePassword:true,
    createdAt:(existing&&existing.createdAt)||new Date().toISOString(),
    activatedAt:new Date().toISOString()});
  overlay.revokedAdmins=(overlay.revokedAdmins||[]).filter(x=>String(x)!==no);
  saveOverlay();closeModal();renderUsers();
  alert(migrated
    ?"فُعّل حساب الدخول المنقول برقم "+no+" بدور "+role+
      " — لم يكن له حساب دخول فعلي فأُنشئ الآن. سلّم كلمة المرور يدوياً ليدخل بها مباشرة."
    :"أُنشئ حساب الدخول برقم "+no+" بدور "+role+" — سلّم كلمة المرور يدوياً");
}
function accountEditModal(no){
  if(!guardAdmin())return;
  const a=allAccounts().find(x=>String(x.no)===String(no));if(!a)return;
  openModal(`<h3>تعديل الصلاحية — ${esc(a.name||"")}</h3>
   <p class="muted">الرقم الوظيفي: ${esc(a.no)}</p>
   <div class="grid2"><div>${fld("الدور *",`<select id="f_role" onchange="accRoleChanged()">
     ${ROLES_ACC.map(r=>`<option ${r===a.role?"selected":""}>${r}</option>`).join("")}</select>`)}</div>
   <div>${fld("القسم (لمدرب القسم)",`<select id="f_dept">${depts().map(d=>`<option ${d===a.dept?"selected":""}>${esc(d)}</option>`).join("")}</select>`)}</div></div>
   <div class="grid2"><div>${fld("حالة الدخول",`<select id="f_status">
     ${["مفعّل","بانتظار أول دخول","ملغي"].map(st=>`<option ${st===a.status?"selected":""}>${st}</option>`).join("")}</select>`)}</div>
   <div>${fld("إشعار كلمة المرور",`<select id="f_notice">
     ${["تم الإشعار","بانتظار الإشعار"].map(n=>`<option ${n===a.notice?"selected":""}>${n}</option>`).join("")}</select>`)}</div></div>
   ${fld("البريد الإلكتروني (اختياري)",inp("f_email",a.email||""))}
   ${modalFoot("حفظ التغييرات",`saveAccountEdit('${esc(a.no)}')`)}`);
  accRoleChanged();
}
function saveAccountEdit(no){
  if(!guardAdmin())return;
  const a=allAccounts().find(x=>String(x.no)===String(no));if(!a)return;
  const role=$("f_role").value;
  if(a.role==="مدير تدريب"&&role!=="مدير تدريب"&&
     allAccounts().filter(x=>x.role==="مدير تدريب").length<=1)
    return alert("لا يمكن إلغاء آخر مدير تدريب");
  overlay.accounts=overlay.accounts||[];
  overlay.accounts=overlay.accounts.filter(x=>String(x.no)!==String(no));
  overlay.accounts.push({...a,no:String(no),role,dept:role==="مدرب قسم"?$("f_dept").value:"الكل",
    status:$("f_status").value,notice:$("f_notice").value,email:$("f_email").value.trim()});
  overlay.revokedAdmins=(overlay.revokedAdmins||[]).filter(x=>String(x)!==String(no));
  saveOverlay();closeModal();renderUsers();applyPerms();
}
function revokeAdmin(no){
  if(!guardAdmin())return;
  if(String(no)===String(window._empNo))return alert("لا يمكنك إلغاء صلاحيتك أنت");
  if(allAccounts().filter(a=>a.role==="مدير تدريب").length<=1)
    return alert("لا يمكن إلغاء آخر مدير تدريب");
  const a=allAccounts().find(x=>String(x.no)===String(no));
  if(!confirm("إلغاء صلاحية مدير التدريب عن "+(a?a.name:no)+" وتحويله إلى مشاهد؟"))return;
  overlay.accounts=overlay.accounts||[];
  const ex=overlay.accounts.find(x=>String(x.no)===String(no));
  if(ex){ex.role="مشاهد";ex.dept="الكل";}
  else{overlay.revokedAdmins=overlay.revokedAdmins||[];overlay.revokedAdmins.push(String(no));}
  saveOverlay();renderUsers();applyPerms();
}
function resetPassModal(no){
  if(!guardAdmin())return;
  const a=allAccounts().find(x=>String(x.no)===String(no));
  openModal(`<h3>إعادة تعيين كلمة المرور</h3>
   <p class="muted">${esc(a?a.name:"")} — الرقم الوظيفي ${esc(no)}</p>
   ${fld("كلمة المرور الجديدة * (6 أحرف على الأقل)",`<input id="f_pass" type="password" placeholder="6 أحرف على الأقل">`)}
   ${modalFoot("إعادة التعيين",`saveResetPass('${esc(no)}')`)}`);
}
async function saveResetPass(no){
  if(!guardAdmin())return;
  const pass=$("f_pass").value;
  if(pass.length<6)return alert("كلمة المرور الجديدة 6 أحرف على الأقل");
  if(String(no)===String(window._empNo)&&sb){
    const{error}=await sb.auth.updateUser({password:pass});
    if(error)return alert(error.message);
    closeModal();alert("تم تغيير كلمة مرور حسابك");return;
  }
  /* حساب آخر: التغيير الفعلي يتم عبر دالة خادم تتحقق من صلاحية
     مدير التدريب؛ لا تُعلَّم الطلبات منجزة إلا بعد نجاحها */
  if(!sb)return alert("تعذّر الاتصال، تحقق من الشبكة وحاول مجدداً");
  const btn=document.querySelector("#modalBox .btn");
  if(btn){btn.disabled=true;btn.textContent="جارٍ تغيير كلمة المرور…";}
  let data=null,error=null;
  try{
    ({data,error}=await sb.functions.invoke("reset-user-password",
      {body:{no:String(no),password:pass}}));
  }catch(e){error=e;}
  if(error||!data||data.ok!==true){
    let msg=(data&&data.error)||"";
    if(!msg&&error&&error.context){
      try{const j=await error.context.clone().json();msg=j.error||"";}catch(e){}
    }
    if(!msg)msg="تعذّر الوصول إلى خدمة إعادة التعيين";
    if(btn){btn.disabled=false;btn.textContent="إعادة التعيين";}
    return alert("تعذّر تغيير كلمة المرور: "+msg+"\nلم يتغير شيء ولم تُعلَّم طلبات الاستعادة منجزة.");
  }
  overlay.accounts=overlay.accounts||[];
  let ex=overlay.accounts.find(x=>String(x.no)===String(no));
  if(!ex){const a=allAccounts().find(x=>String(x.no)===String(no));ex={...a,no:String(no)};overlay.accounts.push(ex);}
  ex.notice="بانتظار الإشعار";ex.mustChangePassword=true;
  if(data.created)ex.status="مفعّل";
  await markResetsDone(r=>String(r.no)===String(no));
  saveOverlay();closeModal();renderUsers();
  alert(data.created
    ?"لم يكن لحساب "+no+" حساب دخول فعلي (منقول من المنصة الأصلية)، فأُنشئ وفُعّل الآن بالرمز الجديد. سلّمه للمستخدم ليدخل به مباشرة."
    :"تم تغيير كلمة المرور فعلياً لحساب "+no+". سلّم الرمز الجديد للمستخدم ليدخل به مباشرة.");
}
async function resolveReset(id){
  if(!guardAdmin())return;
  await markResetsDone(r=>String(r.id)===String(id));
  saveOverlay();renderUsers();
}
function grantModal(){
  if(!guardAdmin())return;
  openModal(`<h3>إضافة منح بريد إلكتروني عبر HR</h3>
   ${fld("الموظف *",`<select id="f_emp">${empOptions()}</select>`)}
   ${fld("البريد الإلكتروني *",inp("f_email","","name@sadaa.example"))}
   ${fld("ملاحظة (اختيارية)",`<textarea id="f_note" rows="2"></textarea>`)}
   ${modalFoot("حفظ المنح","saveGrant()")}`);
}
function saveGrant(){
  if(!guardAdmin())return;
  const e=D.staff.find(x=>x.id===+$("f_emp").value);
  const email=$("f_email").value.trim();
  if(!e)return alert("اختر الموظف");
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return alert("أدخل بريداً إلكترونياً صحيحاً");
  overlay.emailGrants=overlay.emailGrants||[];
  overlay.emailGrants.push({id:newId(),no:String(e.employeeNo||""),name:e.name,email,
    note:$("f_note").value.trim(),createdAt:new Date().toISOString()});
  saveOverlay();closeModal();renderUsers();
}
function delGrant(id){
  if(!guardAdmin())return;
  if(!confirm("حذف منح البريد؟"))return;
  overlay.emailGrants=(overlay.emailGrants||[]).filter(g=>g.id!==id);
  saveOverlay();renderUsers();
}

/* ===== طلبات استعادة كلمة المرور =====
   تُدرج مباشرة في جدول sadaa_reset_requests قبل تسجيل الدخول،
   وتُقرأ منه في لوحة المستخدمين مع الطلبات القديمة في sadaa_accounts */
async function insertResetRequest(req){
  if(!sbAnon)return false;
  const{error}=await sbAnon.from("sadaa_reset_requests")
    .insert({id:String(req.id),data:{...req,delivered:true}});
  if(!error)return true;
  if(error.code==="23505")return true; /* موجود أصلاً: إعادة المحاولة آمنة */
  console.error("reset request insert failed",error);
  return false;
}
function mergeResetRequests(...lists){
  const map=new Map();
  lists.flat().forEach(r=>{
    if(!r||r.id==null)return;
    const k=String(r.id),cur=map.get(k);
    if(!cur){map.set(k,{...r});return;}
    const merged={...cur,...r};
    if(cur.status==="done"||r.status==="done")merged.status="done";
    if(cur.delivered||r.delivered)merged.delivered=true;
    map.set(k,merged);
  });
  return [...map.values()].sort((a,b)=>String(a.requestedAt||"").localeCompare(String(b.requestedAt||"")));
}
async function retryPendingResets(){
  const pending=(overlay.resetRequests||[]).filter(r=>r.status!=="done"&&!r.delivered);
  if(!pending.length||!sbAnon)return;
  let changed=false;
  for(const r of pending){
    if(await insertResetRequest(r)){r.delivered=true;changed=true;}
  }
  if(changed)saveOverlay(true);
}
async function fetchResetRequests(){
  /* قراءة الجدول الجديد بعد الدخول؛ غيابه (قبل تنفيذ SQL) لا يكسر التحميل */
  if(!sb)return null;
  try{
    const rows=await fetchAll("sadaa_reset_requests");
    return rows.map(r=>({...(r.data||{}),id:(r.data&&r.data.id!=null)?r.data.id:r.id,delivered:true}));
  }catch(e){console.error("reset requests fetch failed",e);return null;}
}
async function markResetsDone(pred){
  const hit=(overlay.resetRequests||[]).filter(r=>pred(r)&&r.status!=="done");
  hit.forEach(r=>r.status="done");
  if(sb&&hit.length){
    try{
      await upsertRows("sadaa_reset_requests",
        hit.map(r=>({id:String(r.id),data:{...r,delivered:true}})));
      hit.forEach(r=>r.delivered=true);
    }catch(e){console.error("reset requests update failed",e);}
  }
  return hit.length;
}
let resetFetchAt=0;
async function refreshResetRequests(){
  if(!sb||!sbReady||Date.now()-resetFetchAt<15000)return;
  resetFetchAt=Date.now();
  const fresh=await fetchResetRequests();
  if(!fresh)return;
  const before=JSON.stringify(overlay.resetRequests||[]);
  overlay.resetRequests=mergeResetRequests(overlay.resetRequests||[],fresh);
  if(JSON.stringify(overlay.resetRequests)!==before){saveOverlay(true);renderUsers();}
}
async function requestReset(){
  const no=$("empNo").value.trim();
  if(!no)return alert("أدخل رقمك الوظيفي أولاً ثم اضغط طلب استعادة كلمة المرور");
  overlay.resetRequests=overlay.resetRequests||[];
  let req=overlay.resetRequests.find(r=>String(r.no)===no&&r.status!=="done");
  if(!req){
    const e=(D.staff||[]).find(x=>String(x.employeeNo)===no);
    req={id:newId(),no,name:e?e.name:"",requestedAt:new Date().toISOString(),status:"pending",delivered:false};
    overlay.resetRequests.push(req);
    saveOverlay(true);
  }
  if(req.delivered)
    return alert("طلب استعادة كلمة المرور للرقم "+no+" مسجّل أصلاً وسيعالجه مدير التدريب");
  if(await insertResetRequest(req)){
    req.delivered=true;saveOverlay(true);
    alert("سُجّل طلب استعادة كلمة المرور للرقم "+no+" ووصل مدير التدريب لمعالجته");
  }else{
    alert("تعذّر إرسال طلب الاستعادة الآن ولم يصل مدير التدريب. حُفظ الطلب في هذا المتصفح وسنعيد إرساله تلقائياً عند فتح الصفحة مجدداً، وإن استمر التعذّر راجع مدير التدريب مباشرة.");
  }
}


/* ===== مهام التشغيل — Supabase ===== */
const STATUS={not_started:"لم يبدأ",in_training:"قيد التدريب",mastered:"متقن"};
let ROLES=[],employees=[],selectedId=null;
async function loadTasks(){
  ROLES=await loadJSON("data/tasks.json");
  if(sb){const{data:ov}=await sb.from("sadaa_task_overrides").select("*");
    (ov||[]).forEach(o=>{const r=ROLES.find(x=>x.role===o.id);if(r&&Array.isArray(o.data.tasks))r.tasks=o.data.tasks;});}
  $("newRole").innerHTML=ROLES.map(r=>`<option>${esc(r.role)}</option>`).join("");
  if(sb){
    const{data:emps,error}=await sb.from("employees").select("*").is("deleted_at",null).order("created_at");
    if(error){alert("خطأ في قراءة البيانات: "+error.message);}
    else{
      const{data:prog}=await sb.from("progress").select("*");
      employees=(emps||[]).map(e=>({...e,progress:(prog||[]).filter(p=>p.employee_id===e.id)
        .map(p=>({taskIndex:p.task_index,status:p.status,masteredDate:p.mastered_date}))}));
    }
  }else{employees=[];toast("تعذّر الاتصال بقاعدة البيانات.");}
  if(employees.length)selectedId=employees[0].id;
  bindTasks();renderTasksPage();
}
function persistLocal(){if(!sb)localStorage.setItem("housekeeping-training",JSON.stringify(employees));}
const roleTasks=role=>{const r=ROLES.find(x=>x.role===role);return r?r.tasks:[];};
function empProgress(e){const total=roleTasks(e.role).length,
  done=e.progress.filter(p=>p.status==="mastered").length;
  return{total,done,pct:total?Math.round(done/total*100):0};}
const currentEmp=()=>employees.find(e=>e.id===selectedId);
function renderTasksPage(){
  if(!$("empList"))return;
  const total=employees.reduce((s,e)=>s+empProgress(e).total,0),
        done=employees.reduce((s,e)=>s+empProgress(e).done,0);
  $("statEmps").textContent=employees.length;
  $("statTasks").textContent=done+" / "+total;
  $("statPct").textContent=(total?Math.round(done/total*100):0)+"%";
  $("empList").innerHTML=employees.length?employees.map(e=>{const p=empProgress(e);
    return`<div class="emp ${e.id===selectedId?"active":""}" onclick="selectEmp('${e.id}')">
    <b>${esc(e.name)}</b> <span class="muted">— ${esc(e.role)} — متقن ${p.done} من ${p.total} (${p.pct}%)</span>
    <div class="bar"><i style="width:${p.pct}%"></i></div></div>`;}).join("")
    :`<div class="empty">لا يوجد موظفون بعد — أضف أول موظف من الأعلى.</div>`;
  const e=currentEmp();$("detailCard").hidden=!e;if(!e)return;
  const p=empProgress(e);
  $("detailTitle").textContent=e.name;
  $("detailMeta").textContent=`${e.role} — متقن ${p.done} من ${p.total} مهمة (${p.pct}%)`;
  $("detailBar").style.width=p.pct+"%";$("notes").value=e.notes||"";
  renderTaskRows();
}
function renderTaskRows(){
  const e=currentEmp();if(!e)return;
  const q=$("search").value.trim(),f=$("filter").value,by={};
  e.progress.forEach(p=>by[p.taskIndex]=p);
  $("taskRows").innerHTML=roleTasks(e.role).map((task,i)=>{
    const p=by[i]||{status:"not_started",masteredDate:null};
    if(f!=="all"&&p.status!==f)return"";if(q&&!task.includes(q))return"";
    const opts=Object.entries(STATUS).map(([v,l])=>`<option value="${v}" ${v===p.status?"selected":""}>${l}</option>`).join("");
    return`<tr><td>${i+1}</td><td>${esc(task)}</td>
    <td><select class="st-${p.status}" ${isViewer()?"disabled":""} onchange="setStatus(${i},this.value)">${opts}</select></td>
    <td>${hijriPicker(i,p.masteredDate)}</td>
    <td class="no-print">${isViewer()?"":`<button class="btn secondary" style="padding:2px 7px;font-size:13px" title="تعديل المهمة" onclick="editTask(${i})">✏️</button> <button class="btn danger" style="padding:2px 7px;font-size:13px" title="حذف المهمة" onclick="deleteTask(${i})">🗑</button>`}</td></tr>`;}).join("");
  const sm=$("staffMore");if(sm){sm.hidden=list.length<=window._staffShown;sm.textContent="عرض المزيد ("+Math.min(window._staffShown,list.length)+" من "+list.length+")";}
}
function selectEmp(id){selectedId=id;renderTasksPage();}
async function saveTaskOverride(role){
  const r=ROLES.find(x=>x.role===role);if(!r)return;
  if(sb){const{error}=await sb.from("sadaa_task_overrides").upsert({id:role,data:{tasks:r.tasks},updated_at:new Date().toISOString()});
    if(error){alert("خطأ في الحفظ: "+error.message);return;}}
  renderTasksPage();
}
async function editTask(i){
  if(!guardEdit())return;const e=currentEmp();const r=ROLES.find(x=>x.role===e.role);if(!r)return;
  const v=prompt("نص المهمة:",r.tasks[i]);if(v===null||!v.trim())return;
  r.tasks[i]=v.trim();await saveTaskOverride(e.role);
}
async function deleteTask(i){
  if(!guardEdit())return;const e=currentEmp();const r=ROLES.find(x=>x.role===e.role);if(!r)return;
  if(!confirm("حذف هذه المهمة من قائمة "+e.role+"؟\n"+r.tasks[i]))return;
  r.tasks.splice(i,1);await saveTaskOverride(e.role);
}
async function upsertProgress(e,entry){
  if(sb){const{error}=await sb.from("progress").upsert({employee_id:e.id,task_index:entry.taskIndex,
    status:entry.status,mastered_date:entry.masteredDate||null});
    if(error)alert("خطأ في الحفظ: "+error.message);}
  else persistLocal();
}
async function setStatus(i,status){
  if(!guardEdit())return;
  const e=currentEmp();let entry=e.progress.find(p=>p.taskIndex===i);
  if(!entry){entry={taskIndex:i,status,masteredDate:null};e.progress.push(entry);}
  entry.status=status;
  if(status==="mastered"&&!entry.masteredDate)entry.masteredDate=new Date().toISOString().slice(0,10);
  await upsertProgress(e,entry);renderTasksPage();
}
const TASK_HIJRI_MONTHS=["محرم","صفر","ربيع الأول","ربيع الآخر","جمادى الأولى","جمادى الآخرة","رجب","شعبان","رمضان","شوال","ذو القعدة","ذو الحجة"];
function gregToHijri(iso){if(!iso)return null;try{const p=new Intl.DateTimeFormat("en-u-ca-islamic-umalqura",{day:"numeric",month:"numeric",year:"numeric"}).formatToParts(new Date(iso+"T12:00:00"));
const g=t=>+p.find(x=>x.type===t).value;return{d:g("day"),m:g("month"),y:g("year")};}catch(e){return null;}}
function hijriToGreg(d,m,y){const base=new Date(Date.UTC(622,6,16));let lo=0,hi=600000;
while(lo<hi){const mid=(lo+hi)>>1;const dt=new Date(base.getTime()+mid*864e5);const h=gregToHijri(dt.toISOString().slice(0,10));
const cmp=(h.y-y)||(h.m-m)||(h.d-d);if(cmp<0)lo=mid+1;else hi=mid;}
return new Date(base.getTime()+lo*864e5).toISOString().slice(0,10);}
function hijriPicker(i,iso){
  const h=gregToHijri(iso)||gregToHijri(new Date().toISOString().slice(0,10));
  const dis=isViewer()?"disabled":"";
  const days=Array.from({length:30},(_,k)=>`<option ${k+1===h.d?"selected":""}>${k+1}</option>`).join("");
  const months=TASK_HIJRI_MONTHS.map((n,k)=>`<option value="${k+1}" ${k+1===h.m?"selected":""}>${n}</option>`).join("");
  const years=Array.from({length:11},(_,k)=>h.y-5+k).map(y=>`<option ${y===h.y?"selected":""}>${y}</option>`).join("");
  return`<span style="white-space:nowrap"><select ${dis} onchange="setHijriDate(${i},this)" data-part="d">${days}</select>
  <select ${dis} onchange="setHijriDate(${i},this)" data-part="m">${months}</select>
  <select ${dis} onchange="setHijriDate(${i},this)" data-part="y">${years}</select></span>
  <div class="muted" style="font-size:12px">${iso?("الميلادي: "+iso):"لم يُحدد بعد"}</div>`;
}
function setHijriDate(i,el){
  const td=el.closest("td");const g=p=>+td.querySelector(`[data-part="${p}"]`).value;
  setDate(i,hijriToGreg(g("d"),g("m"),g("y")));
}
async function setDate(i,date){
  if(!guardEdit())return;
  const e=currentEmp();let entry=e.progress.find(p=>p.taskIndex===i);
  if(!entry){entry={taskIndex:i,status:"not_started",masteredDate:date||null};e.progress.push(entry);}
  entry.masteredDate=date||null;await upsertProgress(e,entry);renderTaskRows();
}
let tasksBound=false,notesTimer;
function bindTasks(){
  if(tasksBound)return;tasksBound=true;
  $("addBtn").onclick=async()=>{
    if(!guardEdit())return;
    const name=$("newName").value.trim(),role=$("newRole").value;
    if(!name)return alert("أدخل اسم الموظف");
    if(sb){const{data,error}=await sb.from("employees").insert({name,role}).select().single();
      if(error)return alert("خطأ في الإضافة: "+error.message);
      employees.push({...data,progress:[]});selectedId=data.id;}
    else{const e={id:"local-"+Date.now(),name,role,notes:"",progress:[]};
      employees.push(e);selectedId=e.id;persistLocal();}
    $("newName").value="";renderTasksPage();};
  $("delBtn").onclick=async()=>{
    if(!guardEdit())return;
    const e=currentEmp();if(!e)return;
    if(!confirm("حذف الموظف "+e.name+" وكل تقدمه؟"))return;
    if(sb){const{error}=await sb.from("employees").update({deleted_at:new Date().toISOString()}).eq("id",e.id);
      if(error)return alert("خطأ في الحذف: "+error.message);}
    employees=employees.filter(x=>x.id!==e.id);
    selectedId=employees.length?employees[0].id:null;persistLocal();renderTasksPage();};
  $("notes").addEventListener("input",()=>{
    if(isViewer())return;const e=currentEmp();if(!e)return;e.notes=$("notes").value;clearTimeout(notesTimer);
    notesTimer=setTimeout(async()=>{
      if(sb)await sb.from("employees").update({notes:e.notes}).eq("id",e.id);else persistLocal();},600);});
  $("search").addEventListener("input",renderTaskRows);
  $("filter").addEventListener("change",renderTaskRows);
}

const RENDER={dash:renderDash,staff:renderStaff,trainers:renderTrainers,courses:renderCourses,
  skills:renderSkills,records:renderRecords,reports:renderReports,users:renderUsers,tasks:renderTasksPage};

/* ===== بدء وتسجيل دخول ===== */
async function init(){
  /* البيانات من قاعدة البيانات بعد تسجيل الدخول فقط — لا ملفات عامة */
  for(const key of Object.keys(SB_TABLES))BASE[key]=[];
  refreshData();buildNav();buildPages();const mb=$("menuBtn");if(mb)mb.onclick=()=>document.querySelector("aside").classList.toggle("open");showPage("dash");applyPerms();
  await loadFromSupabase();
  await loadTasks();
}
async function authAction(signup){
  const no=$("empNo").value.trim(),pass=$("empPass").value;
  if(!no||!pass)return alert("أدخل الرقم الوظيفي وكلمة السر");
  const email=no+"@trainingpath.me";
  const{error}=await(signup?sb.auth.signUp({email,password:pass})
                           :sb.auth.signInWithPassword({email,password:pass}));
  if(error)return alert(error.message);
  await checkAuth();
}
let started=false;
async function checkAuth(){
  if(!sb){$("authWrap").hidden=false;$("layout").hidden=true;
    $("authMsg").textContent="تعذّر تحميل مكتبة الاتصال. تحقق من الشبكة ثم حدّث الصفحة؛ لن تُفتح المنصة دون تسجيل دخول.";
    $("loginBtn").disabled=true;return;}
  const{data:{session}}=await sb.auth.getSession();
  $("authWrap").hidden=!!session;$("layout").hidden=!session;
  if(session){window._empNo=(session.user.email||"").split("@")[0];$("whoNo").textContent=window._empNo;}
  if(session&&!started){started=true;init();}
}
$("loginForm").addEventListener("submit",e=>{e.preventDefault();authAction(false);});
// register removed
$("logoutBtn").onclick=async()=>{try{await sb.auth.signOut();}catch(e){}["sadaa-overlay-v1","sadaa-snapshot-v1","housekeeping-training"].forEach(k=>localStorage.removeItem(k));location.reload();};
checkAuth();
retryPendingResets(); /* إعادة إرسال طلبات استعادة لم تصل سابقاً */
