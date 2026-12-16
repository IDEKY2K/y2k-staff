/* Rota Builder: Sameer's builder engine (Rota_Builder.html), running inside the staff app's Rota tab.
 * Changes from the original are small and marked by their effect: names link to profiles, a shift can keep
 * its own start/finish times (sl.tm, from uploads or typed shifts), double-click on an empty day types a shift,
 * read-only staff view, and setups and rotas save to the staff app (bridge.js) instead of this browser. */
"use strict";
const DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const DAYFULL=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
let LENGTHS=[8,6,4];
const LENPAL=["#7E3339","#3F5F99","#B0703A","#2F6B6B","#8A5A83","#2E7D46","#946A00"];   // first colour = the staff app's accent (burgundy)
function lenColor(len){const i=LENGTHS.indexOf(len);return LENPAL[(i<0?0:i)%LENPAL.length];}
function setLengths(arr){
  arr=[...new Set(arr.map(x=>Math.round(x*4)/4).filter(x=>x>0&&x<=14))].sort((a,b)=>b-a);
  if(!arr.length)arr=[8];
  LENGTHS=arr;
  Object.keys(cover).forEach(sn=>{DAYFULL.forEach(d=>{const old=(cover[sn]&&cover[sn][d])||{};const nu={};LENGTHS.forEach(L=>nu[L]=old[L]||0);if(!cover[sn])cover[sn]={};cover[sn][d]=nu;});});
  if(typeof document!=="undefined"&&document.getElementById("lengths"))document.getElementById("lengths").value=LENGTHS.join(", ");
  renderCover();
}
const $=id=>document.getElementById(id);

/* ---------------- State ---------------- */
let staff=[], requests=[], times={8:["11:00","19:00"],6:["12:00","18:00"],4:["16:00","20:00"]};
let cover={normal:{},holiday:{}};   // cover[season][dayFull] = {8:n,6:n,4:n}
let ops={};                        // ops[dayFull] = {open,close,early,earlyWho}
let timing={preOpen:15,postClose:15,brk:30,thresh:6};  // clock buffers & unpaid break
let coverShifts=[];                 // one-off cover: {who,date,hours,wholeDay}
// From the rota page, never saved in the setup:
let rotaCover=[];                   // shifts already on this rota for people based at another shop: {who,date,hours,tm:[start,end]}
let rotaClosed=[];                  // days the shop is marked closed on the rota page: nobody is needed
let rotaAway=[];                    // this team's shifts at another shop (published there): {who,date,hours,label,tm}
let covSeasonTab="normal";
let lastRota=null;

function seed(){
  const sa=n=>({name:"Staff "+n,role:"Sales Assistant",type:"Zero-hours",min:0,max:40,minDays:0,maxDays:5,priority:false,avail:[1,1,1,1,1,1,1]});
  staff=[
    {name:"Manager",role:"Manager",type:"Full-time",min:40,max:40,minDays:5,maxDays:5,priority:false,avail:[1,1,1,1,1,1,1]},
    sa(1),sa(2),sa(3),sa(4),
  ];
  requests=[];        // blank — add holidays/requests as needed
  const mk=(a,b,c)=>({8:a,6:b,4:c});
  cover.normal ={Monday:mk(2,0,0),Tuesday:mk(2,0,0),Wednesday:mk(2,0,0),Thursday:mk(2,0,0),Friday:mk(2,0,0),Saturday:mk(3,0,0),Sunday:mk(3,0,0)};
  cover.holiday={Monday:mk(3,0,0),Tuesday:mk(3,0,0),Wednesday:mk(3,0,0),Thursday:mk(3,0,0),Friday:mk(3,0,0),Saturday:mk(3,0,0),Sunday:mk(3,0,0)};
  const day=()=>({open:"09:00",close:"17:30",closers:1,early:"",earlyWho:"None"});
  ops={Monday:day(),Tuesday:day(),Wednesday:day(),Thursday:day(),Friday:day(),Saturday:day(),Sunday:day()};
  coverShifts=[];     // blank — add one-off cover as needed
}

/* ---------------- Date helpers (local, offset-based) ---------------- */
function parseISO(s){const [y,m,d]=s.split("-").map(Number);return new Date(y,m-1,d);}
function addDays(dt,n){const r=new Date(dt);r.setDate(r.getDate()+n);return r;}
function iso(dt){return dt.getFullYear()+"-"+String(dt.getMonth()+1).padStart(2,"0")+"-"+String(dt.getDate()).padStart(2,"0");}
function nextMonday(){const d=new Date();d.setHours(0,0,0,0);const add=((1-d.getDay())+7)%7;d.setDate(d.getDate()+add);return iso(d);}
function fmt(dt){return dt.toLocaleDateString("en-GB",{day:"2-digit",month:"short"});}

/* ---------------- Config UI ---------------- */
function renderStaff(){
  const tb=$("staffBody");tb.innerHTML="";
  staff.forEach((p,i)=>{
    const tr=document.createElement("tr");
    const roleOpts=["Manager","Sales Assistant"].map(r=>`<option ${p.role===r?"selected":""}>${r}</option>`).join("");
    const typeOpts=["Full-time","Part-time","Zero-hours","Casual"].map(r=>`<option ${p.type===r?"selected":""}>${r}</option>`).join("");
    tr.innerHTML=`<td><input type="text" value="${p.name}" data-i="${i}" data-f="name" placeholder="Name"${p.id?' readonly title="From the directory"':''}></td>
      <td><select data-i="${i}" data-f="role">${roleOpts}</select></td>
      <td><select data-i="${i}" data-f="type">${typeOpts}</select></td>
      <td><input type="number" min="0" max="48" value="${p.min}" data-i="${i}" data-f="min"></td>
      <td><input type="number" min="0" max="48" value="${p.max}" data-i="${i}" data-f="max"></td>
      <td><input type="number" min="0" max="7" value="${p.minDays}" data-i="${i}" data-f="minDays"></td>
      <td><input type="number" min="1" max="7" value="${p.maxDays}" data-i="${i}" data-f="maxDays"></td>
      <td style="text-align:center"><span class="star ${p.priority?"on":""}" data-i="${i}" title="Priority: guarantee this person's minimum hours">${p.priority?"★":"☆"}</span></td>
      <td><div class="daytoggles">${DAYS.map((d,di)=>`<span class="daytoggle ${di>=5?"we":""} ${p.avail[di]?"":"off"}" data-i="${i}" data-d="${di}" title="${DAYFULL[di]}: ${p.avail[di]?"available":"unavailable"}">${d[0]}</span>`).join("")}</div></td>
      <td>${p.id?'':`<button class="rm" data-i="${i}" title="Remove">&times;</button>`}</td>`;
    tb.appendChild(tr);
  });
}
function renderReq(){
  const tb=$("reqBody");tb.innerHTML="";
  const types=["Holiday","Unavailable","PreferredDayOff","PreferredWorkingDay","PreferredShiftLength","UnpreferredShiftLength","PreferredShiftTime"];
  requests.forEach((q,i)=>{
    const tr=document.createElement("tr");
    const nameOpts=staff.map(s=>`<option ${q.who===s.name?"selected":""}>${s.name}</option>`).join("");
    const typeOpts=types.map(t=>`<option ${q.type===t?"selected":""}>${t}</option>`).join("");
    const dateType=(q.type==="Holiday"||q.type==="Unavailable");
    let third,fourth="";
    if(q.type==="PreferredDayOff"||q.type==="PreferredWorkingDay")
      third=`<select data-i="${i}" data-f="date">${DAYFULL.map(d=>`<option value="${d}" ${q.date===d?"selected":""}>${d}</option>`).join("")}</select>`;
    else if(q.type==="PreferredShiftLength"||q.type==="UnpreferredShiftLength")
      third=`<select data-i="${i}" data-f="date">${LENGTHS.map(l=>`<option value="${l}" ${q.date==l?"selected":""}>${l}h</option>`).join("")}</select>`;
    else if(q.type==="PreferredShiftTime")
      third=`<select data-i="${i}" data-f="date">${["Early","Late"].map(v=>`<option value="${v}" ${q.date===v?"selected":""}>${v}</option>`).join("")}</select>`;
    else{
      third=`<input type="date" data-i="${i}" data-f="date" value="${q.date||""}">`;
      fourth=`<input type="date" data-i="${i}" data-f="end" value="${q.end||""}" title="Optional — last day of a continuous block off. Leave blank for a single day. For two separate days, add two rows.">`;
    }
    tr.innerHTML=`<td><select data-i="${i}" data-f="who">${nameOpts}</select></td>
      <td><select data-i="${i}" data-f="type">${typeOpts}</select></td>
      <td>${third}</td>
      <td>${fourth}</td>
      <td><button class="rm" data-i="${i}" data-req="1" title="Remove">&times;</button></td>`;
    tb.appendChild(tr);
  });
}
function renderCover(){
  const c=cover[covSeasonTab];
  let h=`<table class="cov"><thead><tr><th class="lbl" style="text-align:left">Shift</th>${DAYFULL.map((d,i)=>`<th class="${i>=5?"we":""}">${DAYS[i]}</th>`).join("")}</tr></thead><tbody>`;
  LENGTHS.forEach(L=>{
    h+=`<tr><td class="lbl">${L}h × </td>`+DAYFULL.map((d,i)=>`<td class="${i>=5?"we":""}"><input type="number" min="0" max="9" value="${(c[d]&&c[d][L])||0}" data-day="${d}" data-len="${L}"></td>`).join("")+`</tr>`;
  });
  h+=`<tr class="tot"><td class="lbl">Total hrs</td>`+DAYFULL.map((d,i)=>{const t=LENGTHS.reduce((s,L)=>s+L*((c[d]&&c[d][L])||0),0);return `<td class="${i>=5?"we":""}" data-tot="${d}">${t}</td>`;}).join("")+`</tr>`;
  h+=`</tbody></table>`;
  $("covWrap").innerHTML=h;
}
function renderOps(){
  const who=["None","Anyone","Manager",...staff.map(s=>s.name)];
  $("opsBody").innerHTML=DAYFULL.map((d,i)=>{
    const o=ops[d]||{open:"11:00",close:"20:00",early:"",earlyWho:"None"};
    return `<tr><td style="font-weight:600;${i>=5?"color:var(--warn)":""}">${d}</td>
      <td><input type="text" style="min-width:60px" value="${o.open}" data-day="${d}" data-f="open"></td>
      <td><input type="text" style="min-width:60px" value="${o.close}" data-day="${d}" data-f="close"></td>
      <td><input type="number" min="1" max="6" style="width:52px" value="${o.closers||1}" data-day="${d}" data-f="closers"></td>
      <td><input type="text" style="min-width:60px" placeholder="—" value="${o.early}" data-day="${d}" data-f="early"></td>
      <td><select data-day="${d}" data-f="earlyWho">${who.map(w=>`<option ${o.earlyWho===w?"selected":""}>${w}</option>`).join("")}</select></td></tr>`;
  }).join("");
}
function renderCoverShifts(){
  $("coverBody").innerHTML=coverShifts.map((c,i)=>`<tr>
    <td><input type="text" style="min-width:96px" value="${c.who||""}" data-i="${i}" data-f="who" placeholder="name"></td>
    <td><input type="date" value="${c.date||""}" data-i="${i}" data-f="date"></td>
    <td><input type="number" min="1" max="12" step="0.5" value="${c.hours}" data-i="${i}" data-f="hours"></td>
    <td style="text-align:center"><input type="checkbox" ${c.wholeDay?"checked":""} data-i="${i}" data-f="wholeDay"></td>
    <td><button class="rm" data-i="${i}" data-cov="1" title="Remove">&times;</button></td></tr>`).join("");
}
function renderAll(){renderStaff();renderReq();renderCover();renderOps();renderCoverShifts();}

/* time helpers */
function toMin(t){if(!t)return null;const m=String(t).trim().match(/^(\d{1,2}):?(\d{2})?$/);if(!m)return null;return (+m[1])*60+(+(m[2]||0));}
function fromMin(x){x=((x%1440)+1440)%1440;const h=Math.floor(x/60),m=x%60;return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");}
/* place concrete start/finish times for the shifts worked on a given day */
function span(len){return len*60 + (len>=timing.thresh? timing.brk : 0);}  // clock minutes incl. break
function dayTimes(dayFull, worked){
  const o=ops[dayFull]||{open:"11:00",close:"20:00",early:"",earlyWho:"None"};
  const O=toMin(o.open)??660, C=toMin(o.close)??1200, E=toMin(o.early);
  const res={};
  const rank=w=>w.pref==="early"?-1:w.pref==="late"?1:0;
  const list=[...worked].sort((a,b)=>rank(a)-rank(b) || b.len-a.len);
  if(!list.length) return res;
  const openIn=O-timing.preOpen, closeOut=C+timing.postClose;
  const earlyOn=(E!=null && o.earlyWho && o.earlyWho!=="None");
  // decide who takes the early start (named person preferred; falls back to the opener if off)
  let earlyName=null;
  if(earlyOn){
    if(o.earlyWho==="Anyone"||o.earlyWho==="All") earlyName=list[0].name;
    else if(o.earlyWho==="Manager"){const m=list.find(w=>w.role==="Manager");earlyName=m?m.name:list[0].name;}
    else{const p=list.find(w=>w.name===o.earlyWho);earlyName=p?p.name:list[0].name;}
  }
  // early person opens; the last nClose (excluding the opener) close together
  let order=list;
  if(earlyName){const ep=list.find(w=>w.name===earlyName);order=[ep,...list.filter(w=>w!==ep)];}
  const nClose=Math.min(Math.max(1,o.closers||1), order.length);
  order.forEach((w,i)=>{
    const sp=span(w.len); let s,e;
    const isCloser=i>=order.length-nClose && i!==0;   // opener keeps the open
    if(i===0){s=earlyOn?E:openIn;e=s+sp;}
    else if(isCloser){e=closeOut;s=e-sp;}
    else{s=openIn;e=s+sp;if(e>closeOut){e=closeOut;s=e-sp;}}
    res[w.name]=[fromMin(s),fromMin(e)];
  });
  return res;
}

/* ---------------- Config events ---------------- */
$("staffBody").addEventListener("input",e=>{const t=e.target;if(t.dataset.f){const i=+t.dataset.i;let v=t.value;if(["min","max","minDays","maxDays"].includes(t.dataset.f))v=+v;staff[i][t.dataset.f]=v;}});
$("staffBody").addEventListener("click",e=>{
  if(e.target.classList.contains("daytoggle")){const i=+e.target.dataset.i,d=+e.target.dataset.d;staff[i].avail[d]=staff[i].avail[d]?0:1;renderStaff();scheduleSave();}
  if(e.target.classList.contains("star")){const i=+e.target.dataset.i;staff[i].priority=!staff[i].priority;renderStaff();scheduleSave();}
  if(e.target.classList.contains("rm")){staff.splice(+e.target.dataset.i,1);renderAll();scheduleSave();}
});
$("addStaff").onclick=()=>{staff.push({name:"New",role:"Sales Assistant",type:"Part-time",min:8,max:24,minDays:1,maxDays:5,priority:false,avail:[1,1,1,1,1,1,1]});renderStaff();scheduleSave();};
$("reqBody").addEventListener("input",e=>{const t=e.target;if(t.dataset.f){const i=+t.dataset.i;let v=t.value;requests[i][t.dataset.f]=v;if(t.dataset.f==="type"){requests[i].date="";requests[i].end="";renderReq();}}});
$("reqBody").addEventListener("change",e=>{const t=e.target;if(t.dataset.f==="type"){requests[+t.dataset.i].type=t.value;requests[+t.dataset.i].date="";requests[+t.dataset.i].end="";renderReq();}});
$("reqBody").addEventListener("click",e=>{if(e.target.dataset.req){requests.splice(+e.target.dataset.i,1);renderReq();scheduleSave();}});
$("addReq").onclick=()=>{requests.push({who:staff[0]?staff[0].name:"",type:"Holiday",date:""});renderReq();scheduleSave();};
$("covWrap").addEventListener("input",e=>{const t=e.target;if(t.dataset.day){cover[covSeasonTab][t.dataset.day][+t.dataset.len]=Math.max(0,+t.value||0);const tot=LENGTHS.reduce((s,L)=>s+L*cover[covSeasonTab][t.dataset.day][L],0);const cell=document.querySelector(`[data-tot="${t.dataset.day}"]`);if(cell)cell.textContent=tot;}});
$("lengths").addEventListener("change",()=>{const arr=$("lengths").value.split(/[^0-9.]+/).map(parseFloat).filter(x=>!isNaN(x));setLengths(arr);scheduleSave();if(typeof lastRota!=="undefined"&&lastRota)generate(false);});
$("covTabs").addEventListener("click",e=>{if(e.target.dataset.s){covSeasonTab=e.target.dataset.s;[...$("covTabs").children].forEach(b=>b.classList.toggle("active",b.dataset.s===covSeasonTab));renderCover();}});
$("startDate").addEventListener("change",()=>{const v=$("startDate").value;if(!v)return;const d=parseISO(v),back=(d.getDay()+6)%7;if(back){d.setDate(d.getDate()-back);$("startDate").value=iso(d);toast("Weeks start Monday — set to w/c "+fmt(d));}});
$("opsBody").addEventListener("input",e=>{const t=e.target;if(t.dataset.day)ops[t.dataset.day][t.dataset.f]=t.dataset.f==="closers"?(+t.value||1):t.value;});
$("opsBody").addEventListener("change",e=>{const t=e.target;if(t.dataset.f==="earlyWho")ops[t.dataset.day].earlyWho=t.value;});
function readTiming(){timing={preOpen:+$("preOpen").value||0,postClose:+$("postClose").value||0,brk:+$("breakMin").value||0,thresh:+$("breakThresh").value||0};}
["preOpen","postClose","breakMin","breakThresh"].forEach(id=>$(id).addEventListener("input",readTiming));
$("coverBody").addEventListener("input",e=>{const t=e.target;if(t.dataset.f){const i=+t.dataset.i;coverShifts[i][t.dataset.f]=t.type==="checkbox"?t.checked:(t.dataset.f==="hours"?+t.value:t.value);}});
$("coverBody").addEventListener("change",e=>{const t=e.target;if(t.dataset.f==="wholeDay")coverShifts[+t.dataset.i].wholeDay=t.checked;});
$("coverBody").addEventListener("click",e=>{if(e.target.dataset.cov){coverShifts.splice(+e.target.dataset.i,1);renderCoverShifts();scheduleSave();}});
$("addCover").onclick=()=>{coverShifts.push({who:"",date:"",hours:8,wholeDay:false});renderCoverShifts();scheduleSave();};

/* ================= ENGINE ================= */
function buildModel(){
  const season=$("season").value;
  const start=parseISO($("startDate").value);
  const weeks=Math.max(1,Math.min(6,+$("weeks").value||4));
  const N=weeks*7;
  const settings={
    store:$("store").value,start,weeks,N,season,
    budget:+$("budget").value||0,
    maxConsec:Math.max(1,+$("maxConsec").value||5),
    weekendOff:$("weekendOff").checked,sundayBefore:$("sundayBefore").checked,
    guaranteeWeekendOff:$("guaranteeWeekendOff").checked,twoOff:$("twoOffFT").checked,
    month:start.getMonth()
  };
  // offset maps for requests
  const holiday={}, unavail={}, prefOff={}, prefWork={}, prefLen={}, prefTime={}, avoidLen={};
  staff.forEach(s=>{holiday[s.name]=new Set();unavail[s.name]=new Set();prefOff[s.name]=new Set();prefWork[s.name]=new Set();avoidLen[s.name]=new Set();});
  const offsetOf=d=>Math.round((parseISO(d)-start)/86400000);
  const addRange=(set,q)=>{
    let a=offsetOf(q.date); if(!Number.isFinite(a))return;      // invalid start -> ignore
    let b=a;
    if(q.end){const e=offsetOf(q.end); if(Number.isFinite(e)&&e>=a)b=e;}  // only a forward block; a stray/earlier "To" is ignored (single day)
    a=Math.max(0,a); b=Math.min(N-1,b);
    for(let o=a;o<=b;o++)set.add(o);
  };
  requests.forEach(q=>{
    if(!q.who||!holiday[q.who])return;
    if(q.type==="Holiday"&&q.date)addRange(holiday[q.who],q);
    else if(q.type==="Unavailable"&&q.date)addRange(unavail[q.who],q);
    else if(q.type==="PreferredDayOff"&&q.date)prefOff[q.who].add(q.date);
    else if(q.type==="PreferredWorkingDay"&&q.date)prefWork[q.who].add(q.date);
    else if(q.type==="PreferredShiftLength"&&q.date)prefLen[q.who]=+q.date;
    else if(q.type==="UnpreferredShiftLength"&&q.date)avoidLen[q.who].add(+q.date);
    else if(q.type==="PreferredShiftTime"&&q.date)prefTime[q.who]=String(q.date).toLowerCase();
  });
  // one-off cover shifts: pins (fixed), stand-down days, external people
  const pins={}, standDown=new Set(), externalNames=[];
  coverShifts.concat(rotaCover).forEach(c=>{
    if(!c.who||!c.date)return;
    const o=offsetOf(c.date); if(!(o>=0&&o<N))return;
    const internal=staff.some(s=>s.name===c.who);
    if(!internal && !externalNames.includes(c.who))externalNames.push(c.who);
    (pins[o]=pins[o]||[]).push({who:c.who,hours:+c.hours||0,internal,tm:c.tm||null,id:c.id||null});
    if(c.wholeDay)standDown.add(o);
  });
  rotaClosed.forEach(d=>{const o=offsetOf(d);if(o>=0&&o<N)standDown.add(o);});
  // a day at another shop: not free here, and its hours count toward the person's week
  const away={};
  staff.forEach(s=>{away[s.name]=new Map();});
  rotaAway.forEach(a=>{
    if(!away[a.who]||!a.date)return;
    const o=offsetOf(a.date); if(!(o>=0&&o<N))return;
    const was=away[a.who].get(o);
    away[a.who].set(o,{hours:(was?was.hours:0)+(+a.hours||0),label:a.label||"Away",tm:was?was.tm:a.tm||null});
    unavail[a.who].add(o);
  });
  // slots per offset (skip stand-down days; subtract cover from the requirement)
  const slots=[]; // {o,day,dayFull,len,week}
  for(let o=0;o<N;o++){
    if(standDown.has(o))continue;                 // team stood down — no regular slots
    const dayFull=DAYFULL[o%7], wk=Math.floor(o/7);
    const c=cover[season][dayFull]||{};
    const req={}; LENGTHS.forEach(L=>req[L]=(c[L]||0));
    // each cover shift on this day removes one required shift (closest length)
    (pins[o]||[]).forEach(p=>{
      let L=LENGTHS.filter(x=>req[x]>0).sort((a,b)=>Math.abs(a-p.hours)-Math.abs(b-p.hours))[0];
      if(L!=null)req[L]--;
    });
    LENGTHS.forEach(L=>{for(let k=0;k<req[L];k++)slots.push({o,day:DAYS[o%7],dayFull,len:L,week:wk});});
  }
  return {settings,holiday,unavail,prefOff,prefWork,prefLen,prefTime,avoidLen,slots,pins,standDown,externalNames,away};
}
// Days at another shop go into the week's hours and days (and the run of days worked) before anything is placed here
function seedAway(M,ST){
  Object.keys(M.away||{}).forEach(name=>{M.away[name].forEach((a,o)=>{
    const wk=Math.floor(o/7);
    ST.worked[name].add(o);
    ST.wkHours[name][wk]=(ST.wkHours[name][wk]||0)+a.hours;
    ST.wkDays[name][wk]=(ST.wkDays[name][wk]||0)+1;
    ST.total[name]=(ST.total[name]||0)+a.hours;
    if(o%7>=5)ST.weekend[name]++;
  });});
}
function awayText(M,name,o){const a=M.away&&M.away[name]&&M.away[name].get(o);return a?a.label+(a.tm?" "+a.tm[0]+"–"+a.tm[1]:""):"";}

function planWeekendOff(M){
  const {settings}=M, forced={};
  staff.forEach(s=>forced[s.name]=new Set());
  if(!settings.weekendOff)return forced;
  // every weekend within the generated rota (the fiscal month may be 4 or 5 weeks)
  const weekends=[];
  for(let w=0;w<settings.weeks;w++){
    const satO=w*7+5, sunO=w*7+6;
    if(satO<settings.N&&sunO<settings.N)weekends.push([satO,sunO]);
  }
  if(!weekends.length)return forced;
  const capable=staff.filter(s=>s.avail[5]||s.avail[6]);
  // peak weekend demand
  let peak=0;
  ["Saturday","Sunday"].forEach(d=>{const c=cover[settings.season][d]||{};peak=Math.max(peak,LENGTHS.reduce((s,L)=>s+(c[L]||0),0));});
  // Normally we only reserve as many weekend-offs as still leave the weekend
  // coverable. With "guarantee" on, we reserve one for everyone (spread evenly)
  // even if that leaves weekend shifts open — those then show as cover needed.
  const cap=settings.guaranteeWeekendOff ? capable.length : Math.max(0,capable.length-peak);
  const load=weekends.map(()=>0);
  const order=[...capable].sort((a,b)=>((a.role!=="Manager")-(b.role!=="Manager"))||((a.type.toLowerCase()!=="full-time")-(b.type.toLowerCase()!=="full-time")));
  order.forEach(s=>{
    const opts=weekends.map((_,i)=>i).filter(i=>load[i]<cap);
    if(!opts.length)return;
    const best=opts.reduce((a,b)=>load[b]<load[a]?b:a,opts[0]);
    forced[s.name].add(weekends[best][0]);forced[s.name].add(weekends[best][1]);
    load[best]++;
  });
  return forced;
}

function maxRun(worked,hist,o){
  let len=1,x=o-1;
  while(worked.has(x)||hist.has(x)){len++;x--;}
  x=o+1;while(worked.has(x)||hist.has(x)){len++;x++;}
  return len;
}
function holsInWeek(name,wk,holiday){let n=0;for(let o=wk*7;o<wk*7+7;o++)if(holiday[name].has(o))n++;return n;}

function canAssign(s,sl,M,forced,ST){
  const name=s.name,o=sl.o;
  if(ST.assign[name].has(o))return false;
  if(forced[name].has(o))return false;
  if(M.holiday[name].has(o))return false;
  if(M.unavail[name].has(o))return false;
  if(!s.avail[o%7])return false;
  const hol=holsInWeek(name,sl.week,M.holiday);
  if(ST.wkDays[name][sl.week]+1>s.maxDays-hol)return false;
  if((ST.wkHours[name][sl.week]||0)+sl.len>s.max)return false;   // weekly max hours cap
  let cap=M.settings.maxConsec;
  if(M.settings.sundayBefore&&s.type.toLowerCase()==="full-time")cap=Math.min(cap,5);
  if(maxRun(ST.worked[name],ST.hist[name],o)>cap)return false;
  return true;
}
function cost(s,sl,M,ST,rng){
  const name=s.name;let c=0;
  const hrs=ST.wkHours[name][sl.week]||0;
  const deficit=s.min-hrs;                       // hours still needed to reach Min
  const fill=Math.min(Math.max(deficit,0),sl.len);
  if(s.role==="Manager"||s.priority){
    // Protected hours: pull hard to Min and prefer long shifts to guarantee it.
    c-=fill*4;
    if(deficit>0)c-=sl.len*0.6;
    c+=Math.max(0,(hrs+sl.len)-s.max)*3;         // never past Max
  }else{
    // Sales assistants: reach Min first, then spread the rest fairly up to Max.
    c-=fill*1.2;
    c+=(ST.total[name]||0)*0.02;                 // fair spread of total hours
  }
  if((ST.wkDays[name][sl.week]||0) < s.minDays) c-=1.5;   // help reach minimum days
  if(M.prefOff[name].has(sl.dayFull))c+=3;
  if(M.prefWork[name].has(sl.dayFull))c-=1;
  if(M.prefLen[name]===sl.len)c-=1;
  if(M.avoidLen&&M.avoidLen[name]&&M.avoidLen[name].has(sl.len))c+=6;   // unpreferred length
  if(sl.day==="Sat"||sl.day==="Sun")c+=ST.weekend[name]*0.5;
  if(M.settings.twoOff&&(s.role==="Manager"||s.type==="Full-time")&&(ST.worked[name].has(sl.o-1)||ST.worked[name].has(sl.o+1)))c-=1.6; // cluster work -> paired days off
  c+=rng()*0.25;
  return c;
}
function newState(){
  const ST={assign:{},worked:{},hist:{},wkHours:{},wkDays:{},weekend:{},total:{},unfilled:[]};
  staff.forEach(s=>{
    ST.assign[s.name]=new Map();ST.worked[s.name]=new Set();ST.hist[s.name]=new Set();
    ST.wkHours[s.name]=[];ST.wkDays[s.name]=[];ST.weekend[s.name]=0;ST.total[s.name]=0;
  });
  return ST;
}
function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

function solveOnce(M,forced,seed){
  const rng=mulberry(seed);
  const ST=newState();
  seedAway(M,ST);
  // fix internal cover pins first (count toward their hours/days, block other shifts that day)
  Object.keys(M.pins||{}).forEach(o=>{o=+o;(M.pins[o]).forEach(p=>{
    if(!p.internal)return;
    const wk=Math.floor(o/7), dayFull=DAYFULL[o%7], day=DAYS[o%7];
    if(ST.assign[p.who].has(o))return;
    const sl={o,day,dayFull,len:p.hours,week:wk,pinned:true};
    ST.assign[p.who].set(o,sl);ST.worked[p.who].add(o);
    ST.wkHours[p.who][wk]=(ST.wkHours[p.who][wk]||0)+p.hours;
    ST.wkDays[p.who][wk]=(ST.wkDays[p.who][wk]||0)+1;
    ST.total[p.who]=(ST.total[p.who]||0)+p.hours;
    if(day==="Sat"||day==="Sun")ST.weekend[p.who]++;
  });});
  const pr={Sat:0,Sun:1,Mon:2,Tue:3,Wed:4,Thu:5,Fri:6};
  for(let w=0;w<M.settings.weeks;w++){
    const ws=M.slots.filter(s=>s.week===w).slice().sort((a,b)=>pr[a.day]-pr[b.day]||b.len-a.len);
    ws.forEach(sl=>{
      const cands=staff.filter(s=>canAssign(s,sl,M,forced,ST));
      if(!cands.length){ST.unfilled.push(sl);return;}
      cands.sort((a,b)=>cost(a,sl,M,ST,rng)-cost(b,sl,M,ST,rng));
      let pick=cands[0];
      if(cands.length>1&&rng()<0.30)pick=cands[Math.min(cands.length-1,1+Math.floor(rng()*2))];
      const nm=pick.name;
      ST.assign[nm].set(sl.o,sl);ST.worked[nm].add(sl.o);
      ST.wkHours[nm][sl.week]=(ST.wkHours[nm][sl.week]||0)+sl.len;
      ST.wkDays[nm][sl.week]=(ST.wkDays[nm][sl.week]||0)+1;
      ST.total[nm]=(ST.total[nm]||0)+sl.len;
      if(sl.day==="Sat"||sl.day==="Sun")ST.weekend[nm]++;
    });
  }
  return ST;
}
function objective(M,ST){
  let o=ST.unfilled.length*1000;
  staff.forEach(s=>{
    const mgr=s.role==="Manager"||s.priority;
    for(let w=0;w<M.settings.weeks;w++){
      const h=ST.wkHours[s.name][w]||0;
      const below=Math.max(0,s.min-h);            // under Min hours is the thing we fight
      o+=below*(mgr?20:3);
      const belowD=Math.max(0,(s.minDays||0)-(ST.wkDays[s.name][w]||0));
      o+=belowD*(mgr?8:4);                        // and under Min days
    }
  });
  if(M.settings.twoOff){                         // prefer 2 days off in a row for full-timers
    staff.forEach(s=>{
      if(!(s.role==="Manager"||s.type==="Full-time"))return;
      for(let w=0;w<M.settings.weeks;w++){
        let has=false;
        for(let d=0;d<7;d++){const o=w*7+d;if(o+1>=M.settings.N)break;if(!ST.worked[s.name].has(o)&&!ST.worked[s.name].has(o+1)){has=true;break;}}
        if(!has)o+=8;
      }
    });
  }
  const wv=staff.map(s=>ST.weekend[s.name]);o+=(Math.max(...wv)-Math.min(...wv))*2;
  return o;
}
function repairManagerHours(M,ST){
  // Top up the manager to her contracted hours by swapping shift *lengths* with a
  // sales assistant on the same day (longer shift to the manager). Same day, same
  // people working — so availability, consecutive days, max-days and coverage are
  // all unchanged; only hours move, which SA contracts are allowed to do.
  staff.forEach(m=>{
    if(m.role!=="Manager"&&!m.priority)return;
    for(let w=0;w<M.settings.weeks;w++){
      let guard=0;
      while((ST.wkHours[m.name][w]||0)<m.min && guard++<24){
        let bestO=-1,bestSlot=null,bestP=null,bestGain=1e9;
        for(let o=w*7;o<w*7+7;o++){
          const mm=ST.assign[m.name].get(o); if(!mm)continue;
          for(const p of staff){
            if(p.role==="Manager"||p.priority||p.name===m.name)continue;
            const pp=ST.assign[p.name].get(o);
            if(pp&&pp.len>mm.len&&(ST.wkHours[m.name][w]+(pp.len-mm.len))<=m.max){
              const gain=pp.len-mm.len;
              if(gain<bestGain){bestGain=gain;bestO=o;bestSlot=pp;bestP=p;}
            }
          }
        }
        if(bestO<0)break;
        const mm=ST.assign[m.name].get(bestO);
        ST.assign[m.name].set(bestO,bestSlot);ST.assign[bestP.name].set(bestO,mm);
        ST.wkHours[m.name][w]+=bestGain;ST.wkHours[bestP.name][w]-=bestGain;
        ST.total[m.name]+=bestGain;ST.total[bestP.name]-=bestGain;
      }
    }
  });
  return ST;
}
function solveBest(M,forced,seedBase){
  let best=null,bo=Infinity;
  for(let i=0;i<260;i++){const ST=solveOnce(M,forced,(seedBase+i)>>>0);const o=objective(M,ST);if(o<bo){bo=o;best=ST;}}
  return repairManagerHours(M,best);
}
function solve(M,forced){return solveBest(M,forced,1);}

/* ---------------- Warnings + summaries ---------------- */
function buildWarnings(M,ST,forced){
  const W=[];
  const byDate={};
  ST.unfilled.forEach(sl=>{(byDate[sl.o]=byDate[sl.o]||[]).push(sl.len);});
  Object.keys(byDate).map(Number).sort((a,b)=>a-b).forEach(o=>{
    W.push(["bad","Understaffing",fmt(addDays(M.settings.start,o))+" "+DAYS[o%7],"Couldn't fill: "+byDate[o].sort((a,b)=>b-a).map(l=>l+"h").join(", ")]);
  });
  staff.forEach(s=>{
    const mgr=s.role==="Manager"||s.priority;
    for(let w=0;w<M.settings.weeks;w++){
      const work=ST.wkHours[s.name][w]||0;
      const hol=holsInWeek(s.name,w,M.holiday);
      const paid=work+holWeekHrs(s,w,M);
      const wl="Wk of "+fmt(addDays(M.settings.start,w*7));
      const note=hol?" (incl. holiday)":"";
      if(paid < s.min-0.1){
        const gap=Math.round((s.min-paid)*10)/10;
        if(isContracted(s))
          W.push([mgr?"bad":"warn","Below contracted hours",s.name+" — "+wl,gap+"h under contracted "+s.min+"h"+note]);
        else
          W.push(["info","Below requested hours",s.name+" — "+wl,gap+"h under the "+s.min+"h requested"+note]);
      }
      else if(work > s.max+0.1)
        W.push(["warn","Over maximum hours",s.name+" — "+wl,Math.round((work-s.max)*10)/10+"h over max "+s.max+"h"]);
    }
  });
  staff.forEach(s=>{
    for(let w=0;w<M.settings.weeks;w++){
      const dw=ST.wkDays[s.name][w]||0;
      const hols=holsInWeek(s.name,w,M.holiday);
      if(dw < (s.minDays||0) && hols===0){
        const wl="Wk of "+fmt(addDays(M.settings.start,w*7));
        if(isContracted(s))
          W.push([(s.role==="Manager"||s.priority)?"bad":"warn","Below minimum days",s.name+" — "+wl,dw+" day(s), min "+s.minDays]);
        else
          W.push(["info","Fewer days than requested",s.name+" — "+wl,dw+" day(s), wanted "+s.minDays]);
      }
    }
  });
  staff.forEach(s=>{
    if(!fullWeekendOff(s,ST,M))W.push(["warn","Weekend off",s.name,"No full weekend off in this rota"]);
  });
  if(M.settings.twoOff){
    staff.forEach(s=>{
      if(!(s.role==="Manager"||s.type==="Full-time"))return;
      const bad=[];
      for(let w=0;w<M.settings.weeks;w++){
        let has=false;
        for(let d=0;d<7;d++){const o=w*7+d;if(o+1>=M.settings.N)break;if(!ST.worked[s.name].has(o)&&!ST.worked[s.name].has(o+1)){has=true;break;}}
        if(!has)bad.push(w+1);
      }
      if(bad.length)W.push(["info","Days off not paired",s.name,`no 2-in-a-row off in wk ${bad.join(", ")}`]);
    });
  }
  return W;
}

/* Turn the warnings into concrete, quantified actions ("how to fix"). */
function buildRecommendations(M,ST,forced,W){
  const s=M.settings, recs=[];
  const reqWk=DAYFULL.reduce((a,d)=>a+LENGTHS.reduce((x,L)=>x+L*((cover[s.season][d]||{})[L]||0),0),0);
  // structural capacity headline
  let capWk=0;staff.forEach(p=>{const availDays=p.avail.reduce((a,b)=>a+b,0);const wd=Math.min(p.maxDays,availDays);capWk+=Math.min(p.max,wd*8);});
  if(capWk<reqWk){
    const shortWk=reqWk-capWk, ppl=Math.max(1,Math.ceil(shortWk/32));
    recs.push({sev:"bad",title:`Understaffed by about ${shortWk}h a week`,
      detail:`The floor needs ${reqWk}h a week and your team can supply at most ~${capWk}h. That's roughly ${ppl} more ${ppl>1?"people":"person"} — or that many cover days — needed each week. Use Cover shifts for one-off help, or add staff.`});
  }
  // cover needed from unfilled shifts (the precise, dated list)
  if(ST.unfilled.length){
    const byDate={};ST.unfilled.forEach(sl=>{(byDate[sl.o]=byDate[sl.o]||[]).push(sl.len);});
    const os=Object.keys(byDate).map(Number).sort((a,b)=>a-b);
    const totShifts=ST.unfilled.length, totHours=ST.unfilled.reduce((a,sl)=>a+sl.len,0);
    const fullDays=Math.round(totHours/8*10)/10, maxPerDay=Math.max(...os.map(o=>byDate[o].length));
    recs.push({sev:"bad",title:`Get cover for ${totShifts} shift${totShifts>1?"s":""} — about ${totHours}h (~${fullDays} full day${fullDays===1?"":"s"})`,
      detail:`Your team can't fill these within the rules. On the tightest day you're ${maxPerDay} ${maxPerDay>1?"people":"person"} short. Type who's covering each one below — they drop straight onto the rota.`,
      fills:[...ST.unfilled].sort((a,b)=>a.o-b.o||b.len-a.len).map(sl=>({o:sl.o,len:sl.len}))});
  }
  // weekend-off diagnosis
  const noWend=W.filter(w=>w[1]==="Weekend off").map(w=>w[2]);
  if(noWend.length&&!s.guaranteeWeekendOff){
    const capable=staff.filter(p=>p.avail[5]||p.avail[6]).length;
    let peak=0;["Saturday","Sunday"].forEach(d=>{const c=cover[s.season][d]||{};peak=Math.max(peak,LENGTHS.reduce((a,L)=>a+(c[L]||0),0));});
    const spare=capable-peak;
    const why=spare<=0
      ? `Every weekend needs ${peak} on the floor and only ${capable} of your team can work weekends, so nobody can be spared. You'd need at least 1 more weekend-capable person, or weekend cover.`
      : `You can rest only ${spare} per weekend and there aren't enough weekends for everyone to take one.`;
    recs.push({sev:"warn",title:`Not everyone can get a full weekend off`,
      detail:`${noWend.join(", ")} miss out. ${why} Tick “Guarantee everyone a weekend off” and rebuild — the tool will protect their weekends and list exactly which weekend shifts then need cover.`});
  }
  // minimum hours not met
  const belowContract=W.filter(w=>w[1]==="Below contracted hours");
  const belowReq=W.filter(w=>w[1]==="Below requested hours");
  if(belowContract.length && !ST.unfilled.length){
    const names=[...new Set(belowContract.map(w=>w[2].split(" — ")[0]))];
    recs.push({sev:"warn",title:`Contracted hours not fully met`,
      detail:`${names.join(", ")} fell short of contracted hours some weeks. Check their available days and max-days allow it, or free up hours by arranging cover elsewhere. Use the ★ star to protect who's filled first.`});
  }
  if(belowReq.length && !ST.unfilled.length){
    const names=[...new Set(belowReq.map(w=>w[2].split(" — ")[0]))];
    recs.push({sev:"info",title:`Some staff got fewer hours than requested`,
      detail:`${names.join(", ")} asked for more than the rota needed. The floor needs about ${reqWk}h a week, so not every zero-hours request fits — that's expected, nothing to fix. Offer extra shifts if trade picks up, or ★-star anyone you want protected first.`});
  }
  const belowMinD=W.filter(w=>w[1]==="Below minimum days");
  if(belowMinD.length && !belowContract.length)
    recs.push({sev:"warn",title:`Some minimum-days targets not met`,
      detail:`${belowMinD.length} case(s) for contracted staff. Spread their shifts across more (shorter) days, or lower their minimum days.`});
  if(!recs.length)recs.push({sev:"ok",title:`No action needed — every rule is met and all shifts are covered.`,detail:""});
  return recs;
}

/* ---------------- Render results ---------------- */
/* ---- shared derived-value helpers (single source of truth) ---- */
function isContracted(s){return s.role==="Manager"||s.type==="Full-time"||s.type==="Part-time";}
function holidayDays(name,M){let d=0;for(let o=0;o<M.settings.N;o++)if(M.holiday[name].has(o))d++;return d;}
function holidayRanges(name,M){
  const s=M.settings,days=[];
  for(let o=0;o<s.N;o++)if(M.holiday[name].has(o))days.push(o);
  const out=[];let a=null,b=null;
  days.forEach(o=>{if(a===null){a=o;b=o;}else if(o===b+1){b=o;}else{out.push([a,b]);a=o;b=o;}});
  if(a!==null)out.push([a,b]);
  return out.map(([x,y])=>x===y?fmt(addDays(s.start,x)):fmt(addDays(s.start,x))+"–"+fmt(addDays(s.start,y)));
}
// A day's start and finish times: worked out from opening hours, unless a shift carries its own (typed or uploaded)
function timesOn(M,ST,o){
  const map=dayTimes(DAYFULL[o%7],workedOn(M,ST,o));
  staff.forEach(p=>{const sl=ST.assign[p.name]&&ST.assign[p.name].get(o);if(sl&&sl.tm)map[p.name]=sl.tm;});
  (M.pins[o]||[]).forEach(p=>{if(p.tm)map[p.who]=p.tm;});
  return map;
}
function workedOn(M,ST,o){
  const w=[];
  staff.forEach(p=>{const sl=ST.assign[p.name].get(o);if(sl)w.push({name:p.name,role:p.role,len:sl.len,pref:M.prefTime&&M.prefTime[p.name]});});
  (M.pins[o]||[]).forEach(p=>{if(!p.internal)w.push({name:p.who,role:"Cover",len:p.hours});});
  return w;
}
function holWeekHrs(p,w,M){const paid=Math.min(holsInWeek(p.name,w,M.holiday),5);return p.min?paid*(p.min/5):0;}
function holPeriodHrs(p,M){let t=0;for(let w=0;w<M.settings.weeks;w++)t+=holWeekHrs(p,w,M);return Math.round(t*10)/10;}
function holidayDaysPaid(name,M){let t=0;for(let w=0;w<M.settings.weeks;w++)t+=Math.min(holsInWeek(name,w,M.holiday),5);return t;}
function holidayPaid(name,o,M){          // is this a paid holiday day (max 5 per week)?
  if(!M.holiday[name]||!M.holiday[name].has(o))return false;
  const wk=Math.floor(o/7),week=[];
  for(let x=wk*7;x<wk*7+7&&x<M.settings.N;x++)if(M.holiday[name].has(x))week.push(x);
  return week.indexOf(o)<5;
}
function longestRun(name,ST,N){let longest=0,cur=0;for(let o=-7;o<N+7;o++){if(ST.worked[name].has(o)||ST.hist[name].has(o)){cur++;if(cur>longest)longest=cur;}else cur=0;}return longest;}
function fullWeekendOff(p,ST,M){const s=M.settings;if(!(p.avail[5]||p.avail[6]))return true;for(let w=0;w<s.weeks;w++){const a=w*7+5,b=w*7+6;if(a>=s.N||b>=s.N)continue;if(!ST.assign[p.name].has(a)&&!ST.assign[p.name].has(b))return true;}return false;}

function renderResults(M,ST,forced,W){
  const s=M.settings;let h="";
  // H = this page is the editing screen inside the staff app's Rota tab (bridge.js): the extras below only show there
  const H=window.Y2KB&&Y2KB.hosted?Y2KB:null, others=H?H.others():[], otherNames=new Set(others.map(x=>x.name));
  const att=v=>xesc(v).replace(/"/g,"&quot;");
  const shutO=new Set(rotaClosed.map(d=>Math.round((parseISO(d)-s.start)/86400000)));   // days the shop is closed
  h+=`<div class="result-head"><h2>${s.store} — ${s.season==="holiday"?"Holiday period":"Normal"} rota</h2><span class="meta">${fmt(s.start)} – ${fmt(addDays(s.start,s.N-1))} · ${ST.unfilled.length} open shift${ST.unfilled.length===1?"":"s"}</span></div>`;
  // legend
  h+=`<div class="legend">${LENGTHS.map(L=>`<span><i class="sw" style="background:${lenColor(L)};border-color:${lenColor(L)}"></i> ${L}h</span>`).join("")}<span><i class="sw cov"></i> cover</span><span><i class="sw hol"></i> H holiday</span><span><i class="sw una"></i> unavailable</span><span><i class="sw we"></i> weekend</span><span>OFF = rest day</span></div>`;
  // How to fix (actionable recommendations)
  const recs=buildRecommendations(M,ST,forced,W);
  h+=`<h3 class="block" style="margin-top:20px">How to fix</h3>`;
  recs.forEach(r=>{h+=`<div class="note ${r.sev}"><span class="ic">${r.sev==="bad"?"!":r.sev==="ok"?"✓":r.sev==="info"?"i":"→"}</span><span><strong>${r.title}</strong>${r.detail?" — "+r.detail:""}${r.list?`<ul class="reclist">${r.list.map(x=>`<li>${x}</li>`).join("")}</ul>`:""}${r.fills?`<datalist id="teamlist">${staff.map(x=>`<option>${x.name}</option>`).join("")}</datalist><div class="fills">${r.fills.map((f,fi)=>`<div class="fillrow${H&&fi>=6&&!H.allFills?" hid":""}"><span class="fdate">${DAYS[f.o%7]} ${fmt(addDays(s.start,f.o))} · needs ${f.len}h</span><input class="fillname" list="teamlist" data-o="${f.o}" placeholder="who's covering?"><select class="filllen">${LENGTHS.map(L=>`<option value="${L}" ${L===f.len?"selected":""}>${L}h</option>`).join("")}</select><button class="fillbtn" data-o="${f.o}">Add cover</button>${H?`<button type="button" class="freebtn" data-whofree="${iso(addDays(s.start,f.o))}">Who's free?</button>`:""}</div>`).join("")}${H&&r.fills.length>6&&!H.allFills?`<div><button type="button" class="freebtn" data-more-fills="1">Show all ${r.fills.length}</button></div>`:""}</div>`:""}</span></div>`;});
  h+=`<p style="font-size:12px;color:var(--ink-soft);margin:18px 0 -6px">✋ <strong>Adjust by hand:</strong> drag a shift onto someone free to move it, or onto someone already working to swap. <strong>Double-click</strong> a shift to change its length (4→6→8h). Cover shifts drag and double-click too. On a tablet, tap a shift then tap where it goes. Use <strong>Delete shifts</strong> to turn on delete mode, then click any shift to remove it. <strong>Undo</strong> (or Ctrl/Cmd+Z) reverses your last change. Everything re-checks instantly.${H?` <strong>New:</strong> click an empty day and type the shift (10-6, or just 8), with one press to fill that person's week. Click a shift and type to set its exact times. Click a red figure in the <strong>Cover</strong> row to see who's free that day.`:""}</p>`;
  // per-week grids
  for(let w=0;w<s.weeks;w++){
    h+=`<div class="weekblock"><p class="wk-label">Week ${w+1} · commencing ${fmt(addDays(s.start,w*7))}${H&&w<s.weeks-1?` <button type="button" class="wkbtn" data-repeat-week="${iso(addDays(s.start,w*7))}" title="Copies this week into every later week of the rota. Undo brings back what was there.">Repeat in later weeks</button>`:""}</p><div class="scroller"><table class="rota"><thead><tr><th style="text-align:left">Staff</th>`;
    for(let di=0;di<7;di++){const o=w*7+di;h+=`<th class="${di>=5?"we":""}">${DAYS[di]}<span class="dt">${fmt(addDays(s.start,o))}</span></th>`;}
    h+=`<th>Wk hrs</th></tr></thead><tbody>`;
    // real start/finish times for each day this week (regular + external cover)
    const dayTimeMaps={};
    for(let di=0;di<7;di++){dayTimeMaps[di]=timesOn(M,ST,w*7+di);}
    staff.forEach(p=>{
      h+=`<tr><td class="name">${p.id?`<a href="#" class="plink" data-pid="${p.id}">${p.name}</a>`:p.name}</td>`;
      for(let di=0;di<7;di++){
        const o=w*7+di,we=di>=5;const sl=ST.assign[p.name].get(o);
        let inner;
        if(sl){const tm=sl.tm||dayTimeMaps[di][p.name]||["",""];inner=`<span class="${sl.pinned?"cov":"sh"}" ${sl.pinned?"":`style="background:${lenColor(sl.len)}"`}>${sl.len}h<span class="tm">${tm[0]}–${tm[1]}</span></span>`;}
        else if(M.holiday[p.name].has(o)&&holidayPaid(p.name,o,M))inner=`<span class="hol">H</span>`;
        else if(awayText(M,p.name,o))inner=`<span class="una">${awayText(M,p.name,o)}</span>`;
        else if(M.unavail[p.name].has(o))inner=`<span class="una">—</span>`;
        else inner=shutO.has(o)?`<span class="rest shut">Closed</span>`:`<span class="rest">OFF</span>`;
        h+=`<td class="cell ${we?"we":""}${shutO.has(o)?" shutday":""}" data-person="${p.name}" data-o="${o}" ${sl?'draggable="true"':''}>${inner}</td>`;
      }
      h+=`<td class="wk">${(ST.wkHours[p.name][w]||0)}</td></tr>`;
    });
    // external cover people (not on the team)
    M.externalNames.forEach(nm=>{
      if(otherNames.has(nm))return;                 // a real person from another shop: shown under the divider below
      let wkh=0;let cells="";
      for(let di=0;di<7;di++){
        const o=w*7+di,we=di>=5;const pin=(M.pins[o]||[]).find(p=>!p.internal&&p.who===nm);
        let inner;
        if(pin){const tm=dayTimeMaps[di][nm]||["",""];inner=`<span class="cov">${pin.hours}h<span class="tm">${tm[0]}–${tm[1]}</span></span>`;wkh+=pin.hours;}
        else inner=`<span class="rest" style="opacity:.4">·</span>`;
        cells+=`<td class="cell ${we?"we":""}" data-cover-person="${nm}" data-o="${o}" ${pin?'draggable="true"':''}>${inner}</td>`;
      }
      if(wkh)h+=`<tr><td class="name">${nm} <span class="cvtag">(cover)</span></td>${cells}<td class="wk">${wkh}</td></tr>`;
    });
    // people from other shops: their shifts here, and on every other day where they already are, so cover can be
    // picked from the rota itself. Click a day to put them on, or their shift to change or remove it.
    if(others.length){
      h+=`<tr class="divrow"><td colspan="9"><b>From other shops</b> <span>click a day to put them on · their shift to change it</span></td></tr>`;
      others.forEach(op=>{
        let wkh=0,cells="";
        for(let di=0;di<7;di++){
          const o=w*7+di,we=di>=5,dt=iso(addDays(s.start,o));
          const pin=(M.pins[o]||[]).find(p=>!p.internal&&p.who===op.name), av=op.days&&op.days[dt];
          let inner;
          if(pin){const tm=pin.tm||dayTimeMaps[di][op.name]||["",""];inner=`<span class="cov">${pin.hours}h<span class="tm">${tm[0]}–${tm[1]}</span></span>`;wkh+=pin.hours;}
          else if(av)inner=`<span class="av ${av.k}"${av.title?` title="${att(av.title)}"`:""}>${xesc(av.t)}</span>`;
          else inner=`<span class="rest" style="opacity:.4">·</span>`;
          cells+=`<td class="cell oth ${we?"we":""}" data-other="${att(op.id)}" data-date="${dt}">${inner}</td>`;
        }
        h+=`<tr class="othrow"><td class="name"><a href="#" class="plink" data-pid="${att(op.id)}">${xesc(op.name)}</a></td>${cells}<td class="wk">${wkh||""}</td></tr>`;
      });
    }
    // cover row (accounts for cover shifts and stand-down days)
    h+=`</tbody><tfoot><tr><td class="lbl">Cover (h)</td>`;
    for(let di=0;di<7;di++){
      const o=w*7+di,we=di>=5,dayFull=DAYFULL[di];
      const pinsH=(M.pins[o]||[]).reduce((a,p)=>a+p.hours,0);
      const dtI=iso(addDays(s.start,o)), wf=H?` data-whofree="${dtI}"`:"";
      if(rotaClosed.includes(dtI)){h+=`<td class="closed"${wf} title="The shop is closed: nobody is needed">Closed</td>`;continue;}
      if(M.standDown.has(o)){
        h+=`<td class="cov"${wf} title="covered — team stood down">${pinsH}h cover</td>`;continue;
      }
      const req=LENGTHS.reduce((a,L)=>a+L*((cover[s.season][dayFull]||{})[L]||0),0);
      let sched=0;staff.forEach(p=>{const sl=ST.assign[p.name].get(o);if(sl)sched+=sl.len;});
      const ext=(M.pins[o]||[]).filter(p=>!p.internal).reduce((a,p)=>a+p.hours,0);
      // red when a needed shift has nobody on it (two people on 11 to 7 with a break cover two 8h needs: 15 of 16
      // hours is not a gap), or when the hours are short by a whole shift
      const total=sched+ext, minL=Math.min(...LENGTHS), short=window.Y2KB?(ST.unfilled.some(u=>u.o===o)||total<=req-minL):total<req;
      const full=H&&!short&&req>0;
      h+=`<td class="${short?"short":(we?"we":"")}${full?" full":""}"${wf} title="${full?"covered · ":""}required ${req}h${ext?", incl. "+ext+"h cover":""}${H?" · click to see who's free":""}">${total}/${req}${full?` <span class="tick">✓</span>`:""}</td>`;
    }
    h+=`<td></td></tr></tfoot></table></div></div>`;
  }
  // staff summary
  h+=`<h3 class="block">Staff summary <span style="font-weight:400;text-transform:none;letter-spacing:0;color:var(--ink-soft);font-size:11px">— totals for the ${s.weeks}-week period (payroll)</span></h3><div class="scroller"><table class="summary"><thead><tr><th>Staff</th><th>Role</th><th>Min–Max h/wk</th><th title="hours actually worked across the period">Worked (mth)</th><th title="paid holiday hours across the period">Holiday (mth)</th><th title="worked + holiday — total paid hours">Total paid (mth)</th><th title="average working days per week">Days/wk</th><th>Weekend shifts</th><th>Full weekend off</th><th>Longest run</th></tr></thead><tbody>`;
  staff.forEach(p=>{
    let tot=0,totDays=0,underMin=false,underDays=false;
    for(let w=0;w<s.weeks;w++){const wk=ST.wkHours[p.name][w]||0;tot+=wk;const dw=ST.wkDays[p.name][w]||0;totDays+=dw;if(isContracted(p)&&wk+holWeekHrs(p,w,M) < p.min-0.1)underMin=true;if(isContracted(p)&&dw<(p.minDays||0)&&holsInWeek(p.name,w,M.holiday)===0)underDays=true;}
    const holR=holPeriodHrs(p,M), totalPaid=Math.round((tot+holR)*10)/10, avgD=Math.round(totDays/s.weeks*10)/10;
    const wend=fullWeekendOff(p,ST,M), longest=longestRun(p.name,ST,s.N);
    const runChip=longest>s.maxConsec?`<span class="chip no">${longest}</span>`:longest;
    const workedChip=underMin?`<span class="chip mid" title="a week fell below minimum">${tot}h</span>`:`${tot}h`;
    const dChip=underDays?`<span class="chip mid" title="below min ${p.minDays}">${avgD}</span>`:avgD;
    h+=`<tr><td>${p.name}</td><td style="text-align:left;font-family:var(--font-body)">${p.role}</td><td>${p.min}–${p.max}</td><td>${workedChip}</td><td>${holR?holR+"h":"–"}</td><td style="font-weight:700">${totalPaid}h</td><td>${dChip} <span style="color:var(--ink-soft);font-size:10px">(${p.minDays}–${p.maxDays})</span></td><td>${ST.weekend[p.name]}</td><td>${wend?'<span class="chip yes">yes</span>':'<span class="chip no">no</span>'}</td><td>${runChip}</td></tr>`;
  });
  h+=`</tbody></table></div>`;
  // budget summary
  h+=`<h3 class="block">Budget</h3><div class="scroller"><table class="summary"><thead><tr><th>Week</th><th>Required hrs</th><th>Scheduled hrs</th><th>Budget hrs</th><th>Vs budget</th><th>Status</th></tr></thead><tbody>`;
  for(let w=0;w<s.weeks;w++){
    let req=0;for(let di=0;di<7;di++){const dayFull=DAYFULL[di];req+=LENGTHS.reduce((a,L)=>a+L*((cover[s.season][dayFull]||{})[L]||0),0);}
    let sched=0;staff.forEach(p=>sched+=ST.wkHours[p.name][w]||0);
    const vs=Math.round((s.budget-sched)*10)/10;const over=s.budget&&sched>s.budget;
    h+=`<tr><td>Wk ${w+1}</td><td>${req}</td><td>${sched}</td><td>${s.budget||"–"}</td><td>${s.budget?vs:"–"}</td><td>${over?'<span class="chip no">over</span>':'<span class="chip yes">ok</span>'}</td></tr>`;
  }
  h+=`</tbody></table></div>`;
  // warnings
  h+=`<h3 class="block">Warnings &amp; exceptions</h3>`;
  if(!W.length)h+=`<div class="note ok"><span class="ic">✓</span><span>Every hard rule is satisfied and all shifts are covered.</span></div>`;
  else W.forEach(w=>{h+=`<div class="note ${w[0]}"><span class="ic">${w[0]==="bad"?"!":w[0]==="info"?"i":"›"}</span><span><strong>${w[1]}</strong> — ${w[2]}: ${w[3]}</span></div>`;});
  $("results").innerHTML=h;
  attachDnD();
  if(window.Y2KB)Y2KB.rendered();
}

/* ---------------- Manual drag & drop editing ---------------- */
function slotAt(o,len){return {o,day:DAYS[o%7],dayFull:DAYFULL[o%7],len,week:Math.floor(o/7)};}
function removeAssign(ST,person,o){
  const sl=ST.assign[person].get(o); if(!sl)return null;
  ST.assign[person].delete(o); ST.worked[person].delete(o);
  ST.wkHours[person][sl.week]-=sl.len; ST.wkDays[person][sl.week]-=1; ST.total[person]-=sl.len;
  if(sl.day==="Sat"||sl.day==="Sun")ST.weekend[person]--;
  return sl;
}
function addAssign(ST,person,o,len){
  const sl=slotAt(o,len);
  ST.assign[person].set(o,sl); ST.worked[person].add(o);
  ST.wkHours[person][sl.week]=(ST.wkHours[person][sl.week]||0)+len;
  ST.wkDays[person][sl.week]=(ST.wkDays[person][sl.week]||0)+1;
  ST.total[person]=(ST.total[person]||0)+len;
  if(sl.day==="Sat"||sl.day==="Sun")ST.weekend[person]++;
}
function placementError(person,o,M){
  const p=staff.find(s=>s.name===person); if(!p)return `${person} isn't on the team`;
  if(!p.avail[o%7])return `${person} isn't available ${DAYFULL[o%7]}`;
  if(M.holiday[person]&&M.holiday[person].has(o))return `${person} is on holiday that day`;
  if(M.unavail[person]&&M.unavail[person].has(o))return `${person} is unavailable that day`;
  return null;
}
function refreshResults(){
  const {M,ST,forced}=lastRota;
  if(window.Y2KB&&Y2KB.openSlots)Y2KB.openSlots(M,ST);   // after a change by hand, what's still open is worked out afresh
  const W=buildWarnings(M,ST,forced); lastRota.W=W;
  const y=window.scrollY; renderResults(M,ST,forced,W); window.scrollTo(0,y);
}
function handleMove(src,dst){
  if(!src||!dst)return;
  if(src.person===dst.person&&src.o===dst.o)return;
  const {M,ST}=lastRota;
  const srcSlot=ST.assign[src.person]&&ST.assign[src.person].get(src.o);
  if(!srcSlot){toast("Nothing to move there",true);return;}
  const dstSlot=ST.assign[dst.person]&&ST.assign[dst.person].get(dst.o);
  let err=placementError(dst.person,dst.o,M); if(err){toast(err,true);return;}
  if(dstSlot){err=placementError(src.person,src.o,M);if(err){toast(err,true);return;}}
  snapshot();
  removeAssign(ST,src.person,src.o);
  if(dstSlot)removeAssign(ST,dst.person,dst.o);
  addAssign(ST,dst.person,dst.o,srcSlot.len);
  if(srcSlot.tm)ST.assign[dst.person].get(dst.o).tm=srcSlot.tm;
  if(dstSlot){addAssign(ST,src.person,src.o,dstSlot.len);if(dstSlot.tm)ST.assign[src.person].get(src.o).tm=dstSlot.tm;}
  refreshResults();
  toast(dstSlot?`Swapped ${src.person} ↔ ${dst.person}`:`Moved ${srcSlot.len}h → ${dst.person}`);
}
let picked=null;
function cycleLen(cur){const order=[...LENGTHS].sort((a,b)=>a-b);const i=order.indexOf(cur);return i<0?order[0]:order[(i+1)%order.length];}
function changeLenStaff(person,o){
  const {ST}=lastRota;const sl=ST.assign[person]&&ST.assign[person].get(o);if(!sl){if(window.Y2KB)Y2KB.typeShift(person,o);return;}
  snapshot();
  const nl=cycleLen(sl.len),d=nl-sl.len;
  ST.wkHours[person][sl.week]+=d;ST.total[person]+=d;sl.len=nl;delete sl.tm;
  refreshResults();toast(`${person}: ${nl}h`);
}
function changeLenCover(person,o){
  const {M}=lastRota;const pin=(M.pins[o]||[]).find(p=>!p.internal&&p.who===person);if(!pin)return;
  snapshot();
  pin.hours=cycleLen(pin.hours);
  const cs=coverShifts.find(c=>c.who===person&&c.date===iso(addDays(M.settings.start,o)));if(cs)cs.hours=pin.hours;
  refreshResults();renderCoverShifts();saveState();toast(`${person} (cover): ${pin.hours}h`);
}
function moveCover(person,fromO,toO){
  if(fromO===toO)return;const {M}=lastRota;const arr=M.pins[fromO]||[];const idx=arr.findIndex(p=>!p.internal&&p.who===person);if(idx<0)return;
  snapshot();
  const pin=arr.splice(idx,1)[0];(M.pins[toO]=M.pins[toO]||[]).push(pin);
  const cs=coverShifts.find(c=>c.who===person&&c.date===iso(addDays(M.settings.start,fromO)));if(cs)cs.date=iso(addDays(M.settings.start,toO));
  refreshResults();renderCoverShifts();saveState();toast(`Moved ${person} (cover) → ${DAYS[toO%7]} ${fmt(addDays(M.settings.start,toO))}`);
}
function tapMove(td,ref){
  if(!picked){if(td.getAttribute("draggable")!=="true"){if(window.Y2KB&&Y2KB.hosted)Y2KB.typeShift(ref.person,ref.o);return;}picked=ref;td.classList.add('picked');}
  else{const was=picked;picked=null;document.querySelectorAll('#results td.picked').forEach(x=>x.classList.remove('picked'));if(!(was.person===ref.person&&was.o===ref.o))handleMove(was,ref);}
}
function attachDnD(){
  if(document.body.classList.contains("readonly"))return;
  let dragSrc=null,dragCover=null,clickTimer=null;
  document.querySelectorAll('#results td.cell[data-person],#results td.cell[data-cover-person]').forEach(td=>{
    const isCover=td.hasAttribute('data-cover-person');
    const person=isCover?td.dataset.coverPerson:td.dataset.person;
    const ref={person,o:+td.dataset.o,isCover};
    if(td.getAttribute("draggable")==="true"){
      td.addEventListener('dragstart',e=>{if(isCover){dragCover=ref;dragSrc=null;}else{dragSrc=ref;dragCover=null;}e.dataTransfer.effectAllowed='move';try{e.dataTransfer.setData('text/plain','x');}catch(_){ }});
    }
    td.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='move';td.classList.add('drop-hover');});
    td.addEventListener('dragleave',()=>td.classList.remove('drop-hover'));
    td.addEventListener('drop',e=>{e.preventDefault();td.classList.remove('drop-hover');
      if(dragCover)moveCover(dragCover.person,dragCover.o,ref.o);
      else if(dragSrc){if(isCover)toast("Drop a shift onto a team member, not a cover row",true);else handleMove(dragSrc,ref);}
      dragSrc=null;dragCover=null;});
    td.addEventListener('dblclick',()=>{if(delModeOn)return;clearTimeout(clickTimer);clickTimer=null;if(isCover)changeLenCover(person,ref.o);else changeLenStaff(person,ref.o);});
    td.addEventListener('click',()=>{if(delModeOn){deleteShift(person,ref.o,isCover);return;}if(isCover)return;if(clickTimer)return;clickTimer=setTimeout(()=>{clickTimer=null;tapMove(td,ref);},230);});
  });
  document.querySelectorAll('#results .fillbtn').forEach(btn=>{
    btn.addEventListener('click',()=>{const row=btn.parentElement;const inp=row.querySelector('.fillname');const len=+row.querySelector('.filllen').value;insertCover(+btn.dataset.o,len,inp?inp.value:"");});
  });
  document.querySelectorAll('#results .fillname').forEach(inp=>{
    inp.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();const row=inp.parentElement;const len=+row.querySelector('.filllen').value;insertCover(+inp.dataset.o,len,inp.value);}});
  });
}
let toastTimer=null;
function insertCover(o,hours,who){
  who=(who||"").trim(); if(!who){toast("Type a name first",true);return;}
  const {M,ST}=lastRota;
  const internal=staff.some(x=>x.name===who);
  if(!internal&&window.Y2KB&&Y2KB.hosted){Y2KB.coverFor(o,who);return;}
  if(internal&&ST.assign[who]&&ST.assign[who].get(o)){toast(`${who} already has a shift that day`,true);return;}
  snapshot();
  // persist as a cover shift so rebuilds keep it
  coverShifts.push({who,date:iso(addDays(M.settings.start,o)),hours,wholeDay:false});
  renderCoverShifts();
  if(internal){
    addAssign(ST,who,o,hours); const sl=ST.assign[who].get(o); if(sl)sl.pinned=true;
  }else{
    if(!M.externalNames.includes(who))M.externalNames.push(who);
    (M.pins[o]=M.pins[o]||[]).push({who,hours,internal:false});
  }
  // remove one matching unfilled slot (closest length) for this day
  let idx=-1,best=1e9;
  ST.unfilled.forEach((sl,i)=>{if(sl.o===o){const d=Math.abs(sl.len-hours);if(d<best){best=d;idx=i;}}});
  if(idx>=0)ST.unfilled.splice(idx,1);
  refreshResults();saveState();
  toast(`${who} added as cover — ${hours}h`);
}

/* ---------------- Undo + delete shifts ---------------- */
let undoStack=[], delModeOn=false;
function deepClone(x){
  if(x instanceof Map)return new Map([...x].map(([k,v])=>[k,deepClone(v)]));
  if(x instanceof Set)return new Set([...x].map(deepClone));
  if(Array.isArray(x))return x.map(deepClone);
  if(x&&typeof x==="object"){const o={};for(const k in x)o[k]=deepClone(x[k]);return o;}
  return x;
}
function snapshot(){
  if(!lastRota)return;
  undoStack.push({ST:deepClone(lastRota.ST),pins:deepClone(lastRota.M.pins),ext:[...lastRota.M.externalNames],cover:deepClone(coverShifts)});
  if(undoStack.length>60)undoStack.shift();
  updateUndoBtn();
}
function updateUndoBtn(){const b=$("undoBtn");if(b)b.disabled=undoStack.length===0;}
function undo(){
  if(!undoStack.length||!lastRota)return;
  const s=undoStack.pop();
  lastRota.ST=s.ST; lastRota.M.pins=s.pins; lastRota.M.externalNames=s.ext;
  coverShifts.length=0; s.cover.forEach(c=>coverShifts.push(c));
  refreshResults(); renderCoverShifts(); saveState(); updateUndoBtn();
  toast("Change undone");
}
function deleteShift(person,o,isCover){
  const {M,ST}=lastRota;
  const dt=iso(addDays(M.settings.start,o));
  if(isCover){
    const arr=M.pins[o]||[]; const idx=arr.findIndex(p=>!p.internal&&p.who===person); if(idx<0)return;
    snapshot();
    arr.splice(idx,1);
    const ci=coverShifts.findIndex(c=>c.who===person&&c.date===dt); if(ci>=0)coverShifts.splice(ci,1);
    renderCoverShifts();
    refreshResults(); saveState(); toast(`Removed ${person}'s cover shift`);
    return;
  }
  const sl=ST.assign[person]&&ST.assign[person].get(o); if(!sl)return;
  snapshot();
  const wasPinned=sl.pinned, len=sl.len;
  removeAssign(ST,person,o);
  if(wasPinned){                                   // internal cover shift → also drop the saved cover entry
    const ci=coverShifts.findIndex(c=>c.who===person&&c.date===dt); if(ci>=0){coverShifts.splice(ci,1);renderCoverShifts();}
  }else{                                           // a normal coverage shift → that required slot is now open
    ST.unfilled.push({o,day:DAYS[o%7],dayFull:DAYFULL[o%7],len,week:Math.floor(o/7)});
  }
  refreshResults(); saveState(); toast(`Deleted ${person}'s shift — now off that day`);
}
function setDelMode(on){
  delModeOn=on;
  $("delMode").classList.toggle("on",on);
  const r=$("results"); if(r)r.classList.toggle("delmode",on);
  if(on)toast("Delete mode on — click a shift to remove it");
}

function toast(msg,err){
  let t=$("toast"); if(!t){t=document.createElement('div');t.id='toast';document.body.appendChild(t);}
  t.textContent=msg; t.className=(err?'err ':'')+'show';
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.className=t.className.replace('show','').trim(),2600);
}
function generate(scroll){
  if(!$("startDate").value){alert("Please choose a start date.");return;}
  readTiming();
  const M=buildModel();
  if(!staff.length){alert("Add at least one team member.");return;}
  const forced=planWeekendOff(M);
  const ST=solve(M,forced);
  const W=buildWarnings(M,ST,forced);
  lastRota={M,ST,forced,W};
  renderResults(M,ST,forced,W);
  $("regenerate").style.display="";$("printBtn").style.display="";$("csvBtn").style.display="";$("xlsxBtn").style.display="";$("undoBtn").style.display="";$("delMode").style.display="";
  undoStack=[];updateUndoBtn();delModeOn=false;$("delMode").classList.remove("on");
  if(scroll!==false)window.scrollTo({top:$("results").offsetTop-20,behavior:"smooth"});
}
$("generate").onclick=()=>generate(true);
$("undoBtn").onclick=undo;
$("delMode").onclick=()=>setDelMode(!delModeOn);
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&String(e.key).toLowerCase()==="z"){const t=e.target;if(t&&/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))return;if(lastRota&&undoStack.length){e.preventDefault();undo();}}});
$("regenerate").onclick=()=>{ // fresh randomised attempt
  const {M,forced}=lastRota;
  const best=solveBest(M,forced,Date.now()>>>0);
  const W=buildWarnings(M,best,forced);lastRota.ST=best;lastRota.W=W;
  const y=window.scrollY;renderResults(M,best,forced,W);window.scrollTo(0,y);
};

/* ---------------- Save / Load / Auto-save / CSV / Print ---------------- */
const STORE_KEY="y2kStaffRota";   // not used: setups are saved to the staff app
function currentCfg(){
  return {staff,requests,times,cover,ops,timing,coverShifts,lengths:LENGTHS,settings:{store:$("store").value,startDate:$("startDate").value,season:$("season").value,weeks:$("weeks").value,maxConsec:$("maxConsec").value,budget:$("budget").value,weekendOff:$("weekendOff").checked,sundayBefore:$("sundayBefore").checked,guaranteeWeekendOff:$("guaranteeWeekendOff").checked,twoOff:$("twoOffFT").checked}};
}
function applyConfig(c){
  staff=c.staff||staff;requests=c.requests||requests;times=c.times||times;cover=c.cover||cover;
  if(c.ops)ops=c.ops;if(c.coverShifts)coverShifts=c.coverShifts;
  if(Array.isArray(c.lengths)&&c.lengths.length){LENGTHS=[...new Set(c.lengths)].sort((a,b)=>b-a);if($("lengths"))$("lengths").value=LENGTHS.join(", ");}
  if(c.timing){timing=c.timing;if($("preOpen")){$("preOpen").value=timing.preOpen;$("postClose").value=timing.postClose;$("breakMin").value=timing.brk;$("breakThresh").value=timing.thresh;}}
  staff.forEach(p=>{if(p.min===undefined&&p.contract!==undefined){p.min=p.contract;p.max=p.contract;}if(p.min===undefined)p.min=0;if(p.max===undefined)p.max=40;if(p.minDays===undefined)p.minDays=1;if(p.maxDays===undefined)p.maxDays=5;if(p.priority===undefined)p.priority=false;});
  const s=c.settings||{};
  if(s.store!==undefined)$("store").value=s.store;if(s.startDate)$("startDate").value=s.startDate;if(s.season)$("season").value=s.season;if(s.weeks)$("weeks").value=s.weeks;if(s.maxConsec)$("maxConsec").value=s.maxConsec;if(s.budget!==undefined)$("budget").value=s.budget;if(s.weekendOff!==undefined)$("weekendOff").checked=s.weekendOff;if(s.sundayBefore!==undefined)$("sundayBefore").checked=s.sundayBefore;if(s.guaranteeWeekendOff!==undefined)$("guaranteeWeekendOff").checked=s.guaranteeWeekendOff;if(s.twoOff!==undefined)$("twoOffFT").checked=s.twoOff;
}
function saveState(){try{localStorage.setItem(STORE_KEY,JSON.stringify(currentCfg()));}catch(e){}}
function loadState(){try{const raw=localStorage.getItem(STORE_KEY);if(!raw)return false;applyConfig(JSON.parse(raw));return true;}catch(e){return false;}}
let saveTimer=null;
function scheduleSave(){clearTimeout(saveTimer);saveTimer=setTimeout(saveState,400);}
document.addEventListener("input",scheduleSave);
document.addEventListener("change",scheduleSave);

if($("saveCfg"))$("saveCfg").onclick=()=>{
  const b=new Blob([JSON.stringify(currentCfg(),null,2)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(b);a.download="rota-setup.json";a.click();
};
$("loadCfg").onchange=e=>{
  const f=e.target.files[0];if(!f)return;const r=new FileReader();
  r.onload=()=>{try{applyConfig(JSON.parse(r.result));if(window.Y2KB)Y2KB.afterImport();renderAll();saveState();generate(false);}catch(err){alert("Couldn't read that file.");}};
  r.readAsText(f);
};
$("printBtn").onclick=()=>window.print();
$("clearBtn").onclick=()=>{
  if(!confirm("Clear all holidays/requests and cover shifts?\nYour team, daily cover needs, operating hours and settings stay."))return;
  requests=[];coverShifts=[];renderReq();renderCoverShifts();saveState();
  if(lastRota)generate(false);
  toast("Cleared requests & cover");
};
$("csvBtn").onclick=()=>{
  if(!lastRota)return;const {M,ST}=lastRota;const s=M.settings;let rows=[];
  rows.push([s.store+" rota",s.season,fmt(s.start)+" to "+fmt(addDays(s.start,s.N-1))]);
  rows.push([]);
  let hdr=["Staff"];for(let o=0;o<s.N;o++)hdr.push(DAYS[o%7]+" "+fmt(addDays(s.start,o)));hdr.push("Total hrs");
  rows.push(hdr);
  // precompute real times per day
  const tmaps={};
  for(let o=0;o<s.N;o++)tmaps[o]=timesOn(M,ST,o);
  staff.forEach(p=>{let tot=0;const row=[p.name];for(let o=0;o<s.N;o++){const sl=ST.assign[p.name].get(o);if(sl){const tm=tmaps[o][p.name]||["",""];row.push(sl.len+"h "+tm[0]+"-"+tm[1]);tot+=sl.len;}else if(M.holiday[p.name].has(o))row.push("H");else if(awayText(M,p.name,o))row.push(awayText(M,p.name,o));else if(M.unavail[p.name].has(o))row.push("U");else row.push("OFF");}row.push(tot);rows.push(row);});
  (M.externalNames||[]).forEach(nm=>{let tot=0;const row=[nm+" (cover)"];for(let o=0;o<s.N;o++){const pin=(M.pins[o]||[]).find(p=>!p.internal&&p.who===nm);if(pin){const tm=tmaps[o][nm]||["",""];row.push(pin.hours+"h "+tm[0]+"-"+tm[1]);tot+=pin.hours;}else row.push("");}row.push(tot);rows.push(row);});
  // hours-worked summary for the period
  rows.push([]);rows.push(["Hours worked — summary ("+s.weeks+"-week period)"]);
  rows.push(["Staff","Role","Worked hrs","Holiday hrs","Total paid hrs"]);
  staff.forEach(p=>{let tot=0;for(let w=0;w<s.weeks;w++)tot+=ST.wkHours[p.name][w]||0;const holR=holPeriodHrs(p,M);rows.push([p.name,p.role,tot,holR,Math.round((tot+holR)*10)/10]);});
  // holidays booked in the period
  rows.push([]);rows.push(["Holidays booked ("+s.weeks+"-week period) — paid holiday capped at 5 days per week"]);
  rows.push(["Staff","Holiday days","Holiday hrs","Dates"]);
  let anyHol=false;
  staff.forEach(p=>{const d=holidayDaysPaid(p.name,M);if(d){anyHol=true;rows.push([p.name,d,holPeriodHrs(p,M),holidayRanges(p.name,M).join(", ")]);}});
  if(!anyHol)rows.push(["None booked","","",""]);
  const csv=rows.map(r=>r.map(c=>`"${String(c).replace(/"/g,'""')}"`).join(",")).join("\n");
  // the mark at the front is what makes Excel read accented names properly
  giveFile(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}),`${s.store.replace(/[^a-z0-9]+/gi,"-")}-rota-${iso(s.start)}.csv`);
};
// A finished file goes to whoever asked for it: the rota page (which starts the download itself, from the click),
// or straight to the browser when this page is used on its own
let fileSink=null;
function giveFile(blob,name){
  if(fileSink){fileSink({blob,name});return;}
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.style.display="none";document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},60000);
  toast(name+" downloaded");
}

/* ---------------- Excel (.xlsx) export — self-contained, no libraries ---------------- */
const CRC=(()=>{let t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(u8){let c=0xFFFFFFFF;for(let i=0;i<u8.length;i++)c=CRC[(c^u8[i])&0xFF]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
function zipStore(files){
  const enc=new TextEncoder();const parts=[],central=[];let off=0;
  files.forEach(f=>{
    const name=enc.encode(f.name),data=f.data,crc=crc32(data),sz=data.length;
    const lh=new DataView(new ArrayBuffer(30));lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);
    lh.setUint32(14,crc,true);lh.setUint32(18,sz,true);lh.setUint32(22,sz,true);lh.setUint16(26,name.length,true);
    parts.push(new Uint8Array(lh.buffer),name,data);
    const ch=new DataView(new ArrayBuffer(46));ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);
    ch.setUint32(16,crc,true);ch.setUint32(20,sz,true);ch.setUint32(24,sz,true);ch.setUint16(28,name.length,true);ch.setUint32(42,off,true);
    central.push(new Uint8Array(ch.buffer),name);
    off+=30+name.length+sz;
  });
  let cdSize=0;central.forEach(c=>cdSize+=c.length);
  const eocd=new DataView(new ArrayBuffer(22));eocd.setUint32(0,0x06054b50,true);
  eocd.setUint16(8,files.length,true);eocd.setUint16(10,files.length,true);eocd.setUint32(12,cdSize,true);eocd.setUint32(16,off,true);
  return new Blob([...parts,...central,new Uint8Array(eocd.buffer)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
const XS={def:0,hdr:1,shift:2,hol:3,off:4,cov:5,wehdr:6,title:7,tot:8,label:9,cell:10,sub:11,short:12};
const STYLES=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="14"/><color rgb="FF0F6E62"/><name val="Calibri"/></font>
<font><sz val="11"/><color rgb="FF9099A3"/><name val="Calibri"/></font>
</fonts>
<fills count="10">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0F6E62"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDCEAE6"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFBE64D"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF6C5CE7"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFBF2E2"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFBE5E1"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFD0D0D0"/></left><right style="thin"><color rgb="FFD0D0D0"/></right><top style="thin"><color rgb="FFD0D0D0"/></top><bottom style="thin"><color rgb="FFD0D0D0"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
function colL(n){let s="";while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=(n-m-1)/26;}return s;}
function xesc(v){return String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function sheetXml(data,cols,freeze){
  let colsXml=cols&&cols.length?"<cols>"+cols.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("")+"</cols>":"";
  let sd="";
  data.forEach((row,ri)=>{
    const r=ri+1;let cells="";
    row.forEach((cell,ci)=>{
      if(cell==null)return;const ref=colL(ci+1)+r,st=cell.s||0;
      if(cell.num)cells+=`<c r="${ref}" s="${st}"><v>${cell.v}</v></c>`;
      else cells+=`<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${xesc(cell.v)}</t></is></c>`;
    });
    sd+=`<row r="${r}">${cells}</row>`;
  });
  const views=freeze?`<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" topLeftCell="B1" activePane="topRight" state="frozen"/></sheetView></sheetViews>`:"";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${views}${colsXml}<sheetData>${sd}</sheetData></worksheet>`;
}
function C(v,s){return {v,s:s||0};}
function N(v,s){return {v,s:s||0,num:true};}
function buildXlsx(){
  if(!lastRota)return;const {M,ST,forced}=lastRota;const s=M.settings;
  const W=buildWarnings(M,ST,forced);
  const tm={};
  for(let o=0;o<s.N;o++)tm[o]=timesOn(M,ST,o);
  const R=[];
  R.push([C(`${s.store} — ${s.season==="holiday"?"Holiday period":"Normal"} rota — ${fmt(s.start)} to ${fmt(addDays(s.start,s.N-1))}`,XS.title)]);
  R.push([]);
  for(let w=0;w<s.weeks;w++){
    R.push([C(`Week ${w+1} — commencing ${fmt(addDays(s.start,w*7))}`,XS.sub)]);
    const hd=[C("Staff",XS.hdr)];for(let di=0;di<7;di++){const o=w*7+di;hd.push(C(DAYS[di]+" "+fmt(addDays(s.start,o)),di>=5?XS.wehdr:XS.hdr));}hd.push(C("Wk hrs",XS.hdr));
    R.push(hd);
    staff.forEach(p=>{
      const row=[C(p.name,XS.label)];
      for(let di=0;di<7;di++){const o=w*7+di;const sl=ST.assign[p.name].get(o);
        if(sl){const t=tm[o][p.name]||["",""];row.push(C(`${sl.len}h ${t[0]}–${t[1]}`,sl.pinned?XS.cov:XS.shift));}
        else if(M.holiday[p.name].has(o))row.push(C("H",XS.hol));
        else if(awayText(M,p.name,o))row.push(C(awayText(M,p.name,o),XS.off));
        else if(M.unavail[p.name].has(o))row.push(C("U",XS.off));
        else row.push(C("OFF",XS.off));
      }
      row.push(N(ST.wkHours[p.name][w]||0,XS.tot));
      R.push(row);
    });
    (M.externalNames||[]).forEach(nm=>{let any=false;const row=[C(nm+" (cover)",XS.label)];
      for(let di=0;di<7;di++){const o=w*7+di;const pin=(M.pins[o]||[]).find(p=>!p.internal&&p.who===nm);
        if(pin){const t=tm[o][nm]||["",""];row.push(C(`${pin.hours}h ${t[0]}–${t[1]}`,XS.cov));any=true;}else row.push(C("",XS.def));}
      row.push(C("",XS.def));if(any)R.push(row);});
    const cov=[C("Cover (h)",XS.label)];
    for(let di=0;di<7;di++){const o=w*7+di,dayFull=DAYFULL[di];
      if(M.standDown.has(o)){cov.push(C("cover",XS.cov));continue;}
      const req=LENGTHS.reduce((a,L)=>a+L*((cover[s.season][dayFull]||{})[L]||0),0);
      let sched=0;staff.forEach(p=>{const sl=ST.assign[p.name].get(o);if(sl)sched+=sl.len;});
      const ext=(M.pins[o]||[]).filter(p=>!p.internal).reduce((a,p)=>a+p.hours,0);const total=sched+ext;
      cov.push(C(total+"/"+req,total<req?XS.short:XS.tot));
    }
    cov.push(C("",XS.def));R.push(cov);
    R.push([]);
  }
  R.push([C("Key:  green = shift  ·  violet = cover  ·  yellow = H holiday  ·  grey = OFF / unavailable",XS.sub)]);
  const rotaCols=[16,17,17,17,17,17,17,17,8];
  const P=[];
  P.push([C(`Payroll — ${s.store} — ${s.weeks}-week period (${fmt(s.start)} to ${fmt(addDays(s.start,s.N-1))})`,XS.title)]);
  P.push([]);
  P.push([C("Staff",XS.hdr),C("Role",XS.hdr),C("Worked (h)",XS.hdr),C("Holiday (h)",XS.hdr),C("Total paid (h)",XS.hdr),C("Avg days/wk",XS.hdr),C("Weekend shifts",XS.hdr),C("Full weekend off",XS.hdr),C("Longest run",XS.hdr)]);
  staff.forEach(p=>{
    let tot=0,holH=0,totDays=0;for(let w=0;w<s.weeks;w++){tot+=ST.wkHours[p.name][w]||0;totDays+=ST.wkDays[p.name][w]||0;const hol=holsInWeek(p.name,w,M.holiday);holH+=p.maxDays?hol*(p.min/p.maxDays):0;}
    let wend=fullWeekendOff(p,ST,M);
    let longest=0,cur=0;for(let o=-7;o<s.N+7;o++){if(ST.worked[p.name].has(o)||ST.hist[p.name].has(o)){cur++;longest=Math.max(longest,cur);}else cur=0;}
    P.push([C(p.name,XS.label),C(p.role,XS.cell),N(Math.round(tot*10)/10,XS.cell),N(Math.round(holH*10)/10,XS.cell),N(Math.round((tot+holH)*10)/10,XS.tot),N(Math.round(totDays/s.weeks*10)/10,XS.cell),N(ST.weekend[p.name],XS.cell),C(wend?"yes":"no",XS.cell),N(longest,XS.cell)]);
  });
  P.push([]);
  P.push([C("Holidays booked",XS.sub)]);
  P.push([C("Staff",XS.hdr),C("Holiday days",XS.hdr),C("Holiday (h)",XS.hdr),C("Dates",XS.hdr)]);
  let anyHol=false;
  staff.forEach(p=>{const d=holidayDaysPaid(p.name,M);if(d){anyHol=true;P.push([C(p.name,XS.label),N(d,XS.cell),N(holPeriodHrs(p,M),XS.cell),C(holidayRanges(p.name,M).join(", "),XS.cell)]);}});
  if(!anyHol)P.push([C("None booked",XS.cell)]);
  const payCols=[14,16,12,24,14,12,14,15,12];
  const K=[];
  K.push([C("Coverage",XS.title)]);
  K.push([C("Date",XS.hdr),C("Day",XS.hdr),C("Required (h)",XS.hdr),C("Scheduled (h)",XS.hdr),C("Status",XS.hdr)]);
  for(let o=0;o<s.N;o++){const dayFull=DAYFULL[o%7];
    if(M.standDown.has(o)){K.push([C(fmt(addDays(s.start,o)),XS.cell),C(dayFull,XS.cell),C("—",XS.cell),C("cover",XS.cov),C("Team stood down",XS.cell)]);continue;}
    const req=LENGTHS.reduce((a,L)=>a+L*((cover[s.season][dayFull]||{})[L]||0),0);
    let sched=0;staff.forEach(p=>{const sl=ST.assign[p.name].get(o);if(sl)sched+=sl.len;});
    const ext=(M.pins[o]||[]).filter(p=>!p.internal).reduce((a,p)=>a+p.hours,0);const total=sched+ext;
    K.push([C(fmt(addDays(s.start,o)),XS.cell),C(dayFull,XS.cell),N(req,XS.cell),N(total,XS.cell),C(total>=req?"OK":"SHORT",total>=req?XS.cell:XS.short)]);
  }
  K.push([]);K.push([C("Warnings",XS.title)]);
  if(!W.length)K.push([C("None — every rule satisfied and all shifts covered.",XS.cell)]);
  else{K.push([C("Type",XS.hdr),C("Where",XS.hdr),C("Detail",XS.hdr)]);W.forEach(x=>K.push([C(x[1],XS.cell),C(x[2],XS.cell),C(x[3],XS.cell)]));}
  const chkCols=[12,12,13,14,30];
  const enc=new TextEncoder(),U=str=>enc.encode(str);
  const files=[
    {name:"[Content_Types].xml",data:U(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`)},
    {name:"_rels/.rels",data:U(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)},
    {name:"xl/workbook.xml",data:U(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Rota" sheetId="1" r:id="rId1"/><sheet name="Payroll" sheetId="2" r:id="rId2"/><sheet name="Checks" sheetId="3" r:id="rId3"/></sheets></workbook>`)},
    {name:"xl/_rels/workbook.xml.rels",data:U(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)},
    {name:"xl/styles.xml",data:U(STYLES)},
    {name:"xl/worksheets/sheet1.xml",data:U(sheetXml(R,rotaCols,true))},
    {name:"xl/worksheets/sheet2.xml",data:U(sheetXml(P,payCols,false))},
    {name:"xl/worksheets/sheet3.xml",data:U(sheetXml(K,chkCols,false))},
  ];
  const blob=zipStore(files);
  giveFile(blob,`${s.store.replace(/[^a-z0-9]+/gi,"-")}-rota-${iso(s.start)}.xlsx`);
}
$("xlsxBtn").onclick=buildXlsx;
