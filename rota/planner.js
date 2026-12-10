/* Rota Planner: Sameer's free-form planner (Rota_Planner.html), running inside the staff app's Rota tab.
 * Small changes: the team comes from the directory (names link to profiles), read-only staff view,
 * and the rota saves to the staff app (planner-bridge.js) instead of this browser. */
const $=id=>document.getElementById(id);
const DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
let READONLY=false;
const OFF=new Set(["","off","o","-","x","rest","h","hol","holiday","leave","sick","bh"]);   // non-working cell values
const isWork=v=>{v=(v||"").trim().toLowerCase();return v!==""&&!OFF.has(v);};
const isHol =v=>{v=(v||"").trim().toLowerCase();return v==="h"||v==="hol"||v==="holiday";};

/* parse a time frame -> {start,end} in minutes, or null when no clock times are given */
function parseShift(v){
  v=(v||"").trim(); if(!v)return null;
  const m=v.match(/^(\d{1,2})(?::(\d{2}))?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?$/i);
  if(!m)return null;
  let s=(+m[1])*60+(+(m[2]||0)), e=(+m[3])*60+(+(m[4]||0));
  if(e<=s)e+=12*60;                 // "9-5" -> 09:00 to 17:00
  if(e<=s)return null;
  return {start:s,end:e};
}
/* paid hours from a time frame ("9-5","09:00-17:30") or a plain number ("8","8h") */
/* break policy: under 6h none · 6h–8h the set break · over 8h a fixed 1 hour */
function breakMins(h,brk){ if(h<6)return 0; if(h-brk/60>8)return 60; return brk; }  // under 6h none · else the set break, but a full hour once worked time would exceed 8h
function parseHours(v,brk){
  v=(v||"").trim(); if(!v)return 0;
  const sh=parseShift(v);
  if(sh){let h=(sh.end-sh.start)/60; h-=breakMins(h,brk)/60; return Math.max(0,Math.round(h*100)/100);}
  const num=parseFloat(v.replace(/h$/i,""));
  if(!isNaN(num)&&/^\d/.test(v)){let h=num;h-=breakMins(h,brk)/60;return Math.max(0,h);}
  return 0;                         // worked day but no parseable time (e.g. "shift")
}

function addDays(d,n){const r=new Date(d);r.setDate(r.getDate()+n);return r;}
function iso(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function fmt(d){return d.toLocaleDateString("en-GB",{day:"2-digit",month:"short"});}
function parseISO(s){const[a,b,c]=s.split("-").map(Number);return new Date(a,b-1,c);}
function nextMonday(){const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()+(((1-d.getDay())+7)%7));return iso(d);}
function dow(start,o){return (addDays(start,o).getDay()+6)%7;}   // 0=Mon .. 6=Sun

const defChecks=()=>({run:{on:true,val:5},wknd:{on:true},wk:{on:false,val:48},rest:{on:false,val:11}});
let S={start:nextMonday(),weeks:4,brk:30,brkV2:true,checks:defChecks(),staff:[]};

function N(){return S.weeks*7;}
function blankPerson(name){return {name:name||"",shifts:Array(N()).fill("")};}
function nm(p,i){return p.name||("Person "+(i+1));}

/* ---- build the editable grid (structure only; validation toggles classes) ---- */
function buildGrid(){
  const start=parseISO(S.start);
  let h="";
  for(let w=0;w<S.weeks;w++){
    const wkStart=addDays(start,w*7);
    h+=`<div class="weekblock"><div class="wklabel">Week ${w+1}<span>w/c ${fmt(wkStart)}</span></div><div class="scroller"><table class="rota">`;
    h+=`<thead><tr><th class="namecol">Staff</th>`;
    for(let di=0;di<7;di++){const o=w*7+di,we=dow(start,o)>=5;h+=`<th class="${we?"we":""}">${DAYS[dow(start,o)]}<span class="dt">${fmt(addDays(start,o))}</span></th>`;}
    h+=`<th title="days worked this week">Days</th><th title="hours this week">Hrs</th>${w===0?"<th class='rmh'></th>":""}</tr></thead><tbody>`;
    S.staff.forEach((p,i)=>{
      h+=`<tr><td class="namecol">${p.id?`<a href="#" class="plink" data-pid="${p.id}"><span>${esc(p.name)}</span></a>`:`<input value="${esc(p.name)}" data-i="${i}" data-f="name" placeholder="Name">`}</td>`;
      for(let di=0;di<7;di++){const o=w*7+di,we=dow(start,o)>=5;h+=`<td class="cell ${we?"we":""}" data-i="${i}" data-o="${o}"><input value="${esc(p.shifts[o]||"")}" data-i="${i}" data-o="${o}" inputmode="text"${READONLY?" readonly":""}></td>`;}
      h+=`<td class="sum" data-wsum="days" data-i="${i}" data-w="${w}"></td><td class="sum" data-wsum="hrs" data-i="${i}" data-w="${w}"></td>${w===0?`<td class="rm">${p.id?"":`<button data-rm="${i}" title="Remove person">&times;</button>`}</td>`:""}</tr>`;
    });
    h+=`</tbody><tfoot><tr><td class="namecol">On the floor</td>`;
    for(let di=0;di<7;di++){const o=w*7+di,we=dow(start,o)>=5;h+=`<td class="${we?"we":""}" data-floor="${o}"></td>`;}
    h+=`<td></td><td></td>${w===0?"<td class='rm'></td>":""}</tr></tfoot></table></div></div>`;
  }
  $("grid").innerHTML=h;
  validate();
}
function esc(s){return String(s).replace(/&/g,"&amp;").replace(/'/g,"&#39;").replace(/"/g,"&quot;").replace(/</g,"&lt;");}

/* ---- live validation: only the ticked checks run ---- */
function validate(){
  const start=parseISO(S.start), n=N(), brk=S.brk||0, C=S.checks;
  $("grid").querySelectorAll("td.cell").forEach(td=>td.classList.remove("on","over"));
  const rows=[]; const warns=[];
  S.staff.forEach((p,i)=>{
    let days=0, hrs=0, longest=0, run=0, runStart=0, wkndOff=0, wkndTotal=0, wkndWorked=0;
    const wDays=Array(S.weeks).fill(0), wHrs=Array(S.weeks).fill(0), overCells=new Set();
    for(let o=0;o<n;o++){
      const work=isWork(p.shifts[o]);
      const td=$("grid").querySelector(`td.cell[data-i='${i}'][data-o='${o}']`);
      if(work){days++;const hh=parseHours(p.shifts[o],brk);hrs+=hh;const w=Math.floor(o/7);wDays[w]++;wHrs[w]+=hh;
        if(td)td.classList.add("on");run++;if(run===1)runStart=o;if(run>longest)longest=run;
        if(C.run.on&&run>C.run.val)for(let k=runStart;k<=o;k++)overCells.add(k);
      }else run=0;
    }
    hrs=Math.round(hrs*100)/100;
    // weekly sums + max-hours check
    for(let w=0;w<S.weeks;w++){
      const wh=Math.round(wHrs[w]*100)/100;
      const dtd=$("grid").querySelector(`td[data-wsum='days'][data-i='${i}'][data-w='${w}']`);
      const htd=$("grid").querySelector(`td[data-wsum='hrs'][data-i='${i}'][data-w='${w}']`);
      if(dtd)dtd.textContent=wDays[w]||"";
      if(htd){htd.textContent=wh||"";htd.classList.toggle("bad",C.wk.on&&wh>C.wk.val);}
      if(C.wk.on&&wh>C.wk.val)warns.push(["bad","Over max weekly hours",`${nm(p,i)} — ${wh}h in week ${w+1} (limit ${C.wk.val}h).`]);
    }
    // full weekend off
    for(let o=0;o<n;o++){
      if(dow(start,o)===5 && o+1<n && dow(start,o+1)===6){
        wkndTotal++;
        const offSat=!isWork(p.shifts[o]), offSun=!isWork(p.shifts[o+1]);
        if(offSat&&offSun)wkndOff++;
        if(!offSat)wkndWorked++; if(!offSun)wkndWorked++;
      }
    }
    if(C.wknd.on&&wkndTotal>0&&wkndOff===0)warns.push(["warn","No full weekend off",`${nm(p,i)} has no Sat+Sun off in this period.`]);
    // min rest between consecutive-day shifts
    if(C.rest.on){
      for(let o=0;o+1<n;o++){
        const a=parseShift(p.shifts[o]), b=parseShift(p.shifts[o+1]);
        if(a&&b){
          const rest=(1440-a.end)+b.start;                 // minutes from end of day o to start of day o+1
          if(rest<C.rest.val*60){
            warns.push(["bad","Short rest between shifts",`${nm(p,i)} — only ${Math.round(rest/60*10)/10}h between ${DAYS[dow(start,o)]} and ${DAYS[dow(start,o+1)]} (min ${C.rest.val}h).`]);
            overCells.add(o);overCells.add(o+1);
          }
        }
      }
    }
    overCells.forEach(o=>{const td=$("grid").querySelector(`td.cell[data-i='${i}'][data-o='${o}']`);if(td)td.classList.add("over");});
    if(C.run.on&&longest>C.run.val)warns.push(["bad","Too many days in a row",`${nm(p,i)} works ${longest} days straight (limit ${C.run.val}).`]);
    let holDays=0;for(let o=0;o<n;o++)if(isHol(p.shifts[o]))holDays++;
    rows.push({name:nm(p,i),days,hrs,holDays,longest,wkndOff,wkndTotal,wkndWorked});
  });
  for(let o=0;o<n;o++){let c=0;S.staff.forEach(p=>{if(isWork(p.shifts[o]))c++;});const cell=$("grid").querySelector(`td[data-floor='${o}']`);if(cell)cell.textContent=c||"";}
  renderChecks(rows,warns);
  scheduleSave();
}
function renderChecks(rows,warns){
  const C=S.checks, anyOn=C.run.on||C.wknd.on||C.wk.on||C.rest.on;
  let h="<div class='card'><h3 class='block' style='margin-top:0'>Checks</h3>";
  if(!S.staff.length){h+="<p class='hint' style='margin:0'>Add a person to start.</p></div>";$("checks").innerHTML=h;return;}
  if(!anyOn)h+=`<div class='note ok'><span class='ic'>&#9432;</span><span>No checks are switched on — this is a free-form planner. Tick a constraint above to check it.</span></div>`;
  else if(!warns.length)h+=`<div class='note ok'><span class='ic'>&#10003;</span><span>All clear — every switched-on check passes.</span></div>`;
  else warns.forEach(w=>{h+=`<div class='note ${w[0]}'><span class='ic'>${w[0]==="bad"?"!":"&#8250;"}</span><span><strong>${w[1]}</strong> — ${w[2]}</span></div>`;});
  // per-person summary
  h+="<h3 class='block' style='margin-top:18px'>Per person</h3><div class='scroller'><table class='summary'><thead><tr><th>Staff</th><th>Days worked</th><th>Hours</th><th>Holiday days</th><th>Longest run</th><th>Weekend shifts</th><th>Full weekend off</th></tr></thead><tbody>";
  let tDays=0,tHrs=0,tHol=0;
  rows.forEach(r=>{
    tDays+=r.days;tHrs+=r.hrs;tHol+=r.holDays;
    const runChip=(C.run.on&&r.longest>C.run.val)?`<span class='chip no'>${r.longest}</span>`:r.longest;
    let wk;
    if(r.wkndTotal===0)wk="–";
    else if(!C.wknd.on)wk=`<span class='chip mut'>${r.wkndOff}/${r.wkndTotal}</span>`;
    else wk=r.wkndOff>0?`<span class='chip yes'>${r.wkndOff}/${r.wkndTotal}</span>`:`<span class='chip no'>0/${r.wkndTotal}</span>`;
    h+=`<tr><td>${esc(r.name)}</td><td>${r.days}</td><td>${r.hrs?r.hrs+"h":"–"}</td><td>${r.holDays?r.holDays:"–"}</td><td>${runChip}</td><td>${r.wkndWorked}</td><td>${wk}</td></tr>`;
  });
  h+=`<tr style="font-weight:700;background:#faf8f4"><td>Total</td><td>${tDays}</td><td>${tHrs?Math.round(tHrs*100)/100+"h":"–"}</td><td>${tHol?tHol:"–"}</td><td></td><td></td><td></td></tr>`;
  h+="</tbody></table></div></div>";
  $("checks").innerHTML=h;
}

/* ---- resize shift arrays when weeks change ---- */
function resize(){const n=N();S.staff.forEach(p=>{if(p.shifts.length<n)p.shifts=p.shifts.concat(Array(n-p.shifts.length).fill(""));else if(p.shifts.length>n)p.shifts=p.shifts.slice(0,n);});}

/* ---- persistence ---- */
let saveT=null;
function scheduleSave(){if(window.Y2KP)Y2KP.changed();}   // the staff app saves the rota (Save rota button)
// (the original kept the rota in this browser; here planner-bridge.js loads and saves it)

let toastT=null;
function toast(m){let t=$("toast");if(!t){t=document.createElement("div");t.id="toast";document.body.appendChild(t);}t.textContent=m;t.className="show";clearTimeout(toastT);toastT=setTimeout(()=>t.className="",2200);}

/* ---- events: grid ---- */
$("grid").addEventListener("input",e=>{
  const t=e.target;
  if(t.dataset.f==="name"){const i=+t.dataset.i;S.staff[i].name=t.value;document.querySelectorAll(`#grid input[data-f='name'][data-i='${i}']`).forEach(el=>{if(el!==t)el.value=t.value;});validate();return;}
  if(t.dataset.o!==undefined){S.staff[+t.dataset.i].shifts[+t.dataset.o]=t.value;validate();}
});
$("grid").addEventListener("click",e=>{if(e.target.dataset.rm!==undefined){S.staff.splice(+e.target.dataset.rm,1);buildGrid();scheduleSave();}});
$("add").onclick=()=>{S.staff.push(blankPerson(""));buildGrid();scheduleSave();};
$("weeks").onchange=()=>{S.weeks=+$("weeks").value;resize();buildGrid();scheduleSave();};
$("brk").oninput=()=>{S.brk=Math.max(0,+$("brk").value||0);validate();};
$("start").onchange=()=>{const v=$("start").value;if(!v)return;const d=parseISO(v),back=(d.getDay()+6)%7;if(back){d.setDate(d.getDate()-back);}S.start=iso(d);$("start").value=S.start;buildGrid();scheduleSave();if(back)toast("Weeks start Monday — set to w/c "+fmt(d));};
$("print").onclick=()=>window.print();
$("clear").onclick=()=>{if(!confirm("Clear every shift on this rota? Nothing is saved until you press Save."))return;S.staff.forEach(p=>{p.shifts=Array(N()).fill("");});buildGrid();scheduleSave();};

/* ---- events: constraint toggles ---- */
function wireCheck(key,cbId,valId){
  const cb=$(cbId); cb.onchange=()=>{S.checks[key].on=cb.checked;syncCheckUI();validate();};
  if(valId){const v=$(valId);v.oninput=()=>{S.checks[key].val=Math.max(1,+v.value||S.checks[key].val);validate();};}
}
function syncCheckUI(){
  $("c_run").checked=S.checks.run.on; $("v_run").value=S.checks.run.val; $("l_run").classList.toggle("off",!S.checks.run.on);
  $("c_wknd").checked=S.checks.wknd.on; $("l_wknd").classList.toggle("off",!S.checks.wknd.on);
  $("c_wk").checked=S.checks.wk.on; $("v_wk").value=S.checks.wk.val; $("l_wk").classList.toggle("off",!S.checks.wk.on);
  $("c_rest").checked=S.checks.rest.on; $("v_rest").value=S.checks.rest.val; $("l_rest").classList.toggle("off",!S.checks.rest.on);
}
wireCheck("run","c_run","v_run");
wireCheck("wknd","c_wknd",null);
wireCheck("wk","c_wk","v_wk");
wireCheck("rest","c_rest","v_rest");

function syncControls(){$("start").value=S.start;$("weeks").value=S.weeks;$("brk").value=S.brk||0;syncCheckUI();}
