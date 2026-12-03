// CuidaGeri cadastro v2.5.1 - nome + celular + senha, sem registerEmail
import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const cfg=window.APP_CONFIG||{};
const ok=cfg.supabaseUrl?.startsWith('https://') && cfg.supabaseAnonKey && !cfg.supabaseAnonKey.startsWith('COLE_');
const $=id=>document.getElementById(id), money=n=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let closeRequest=0;
let db,profile,session,patients=[],shifts=[],payments=[],profiles=[],invitedPeople=[],benefits=[];
let recoveringPassword=false,confirmationEmail="",signupCaptchaWidget=null;
const isAdmin=()=>profile?.role==='admin'&&profile?.approved===true&&!profile?.access_removed_at;
const inviteToken=()=>new URLSearchParams(location.search).get('convite')||'';
const googleLogin=async()=>{const orgToken=new URLSearchParams(location.search).get('org_invite');if(orgToken)sessionStorage.setItem('cg-org-invite-pending',orgToken);const {error}=await db.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:'select_account'}}});if(error)throw error;};
const phoneBR=s=>{let n=String(s||'').replace(/\D/g,'');if(n.startsWith('00'))n=n.slice(2);if(!n.startsWith('55'))n='55'+n;return /^55\d{10,11}$/.test(n)?'+'+n:null};
// Identificador técnico do Auth: não é um e-mail pessoal e não deve receber mensagens.
const caregiverAuthEmail=phone=>phone.replace(/\D/g,'')+'@accounts.cuidageri.example.com';
const isTechnicalEmail=e=>!e||e.endsWith('@accounts.cuidageri.example.com');
const INVOKE='cuidageri-convites';
async function inviteRequest(action,payload={},authorization){const headers={'Content-Type':'application/json','apikey':cfg.supabaseAnonKey};if(authorization)headers.Authorization='Bearer '+authorization;const r=await fetch(cfg.supabaseUrl+'/functions/v1/'+INVOKE,{method:'POST',headers,body:JSON.stringify({action,...payload})});const data=await r.json().catch(()=>({}));if(!r.ok||data.error)throw Error(data.error||'Não foi possível completar a operação.');return data;}
function notice(message){$('notice').textContent=message;$('notice').style.display='block';setTimeout(()=>$('notice').style.display='none',4500)}
function fail(e){notice(e?.message||String(e))}
function working(fn){return async ev=>{try{ev?.preventDefault?.();await fn(ev)}catch(e){fail(e)}}}
function caregiverTypeLabel(t){return t==='avulsa'?'Avulsa':t==='recorrente'?'Recorrente':'Não informado'}
function statusLabel(s){return {pending:'Pendente',approved:'Aprovado',rejected:'Rejeitado'}[s]||s}
const total=s=>Number(s.rate||0)+Number(s.transport||0)+Number(s.meals||0)+Number(s.other_costs||0);
const paid=id=>payments.filter(p=>p.shift_id===id).reduce((t,p)=>t+Number(p.amount),0);
function parseCSVLine(line){const out=[];let cur='',quote=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quote&&line[i+1]==='"'){cur+='"';i++}else quote=!quote}else if(c===','&&!quote){out.push(cur);cur=''}else cur+=c}out.push(cur);return out}
function csvExport(filename,rows){if(!rows.length)return notice('Não há registros para exportar.');const keys=Object.keys(rows[0]);const cell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const content='\uFEFF'+keys.join(';')+'\r\n'+rows.map(r=>keys.map(k=>cell(r[k])).join(';')).join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)}
async function financeAll(table,order){const rows=[];for(let start=0;;start+=500){const {data,error}=await db.from(table).select('*').order(order,{ascending:false}).order('id',{ascending:true}).range(start,start+499);if(error)return {error};rows.push(...data);if(data.length<500)return {data:rows};}}
async function refresh(){const admin=isAdmin();const queries=[db.from('care_patients').select('*').eq('active',true).order('name'),admin?financeAll('care_shifts','work_date'):db.from('care_shifts').select('id,caregiver_id,work_date,patient_id,status').order('work_date',{ascending:false}).limit(1000)];if(admin)queries.push(financeAll('care_payments','paid_on'),db.from('care_profiles').select('*').order('display_name'),db.from('care_phone_invites').select('id,display_name,phone_e164,status,expires_at,created_at').order('created_at',{ascending:false}),financeAll('care_month_benefits','month_start'));const results=await Promise.all(queries);for(const x of results)if(x.error)throw x.error;patients=results[0].data;shifts=(results[1].data||[]).map(s=>admin&&s.manual_caregiver_id?{...s,caregiver_id:s.manual_caregiver_id}:s);payments=admin?(results[2].data||[]):[];profiles=admin?(results[3].data||[]):[];invitedPeople=admin?(results[4].data||[]):[];benefits=admin?(results[5].data||[]):[];$('patient').innerHTML=patients.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');render()}
// Tarifas iniciais sugeridas somente no painel administrativo. A aprovadora pode editá-las.
function suggestedRate(s){
  if(s.caregiver_type!=='avulsa')return Number(s.rate||0);
  if(Number(s.rate)>0)return Number(s.rate);
  if(s.environment==='Hospital'&&Number(s.shift_hours)===24)return 300;
  if(s.environment==='Hospital'&&Number(s.shift_hours)===12)return 150;
  if(s.environment==='Residência'&&Number(s.shift_hours)===24)return 200;
  return 0;
}
const cents=n=>Math.round(Number(n||0)*100);
const remainingCents=s=>Math.max(0,cents(total(s))-cents(paid(s.id)));
const financeKey=s=>JSON.stringify([s.organization_id||'',s.caregiver_id||'nome:'+s.caregiver_name]);
const financeOrgLabel=list=>[...new Set(list.map(s=>patients.find(p=>p.id===s.patient_id)?.name).filter(Boolean))].join(', ')||'Pacientes não identificados';
const financeMonthLabel=m=>new Date(m+'-15T12:00:00').toLocaleDateString('pt-BR',{month:'long',year:'numeric'}).replace(' de ','/');
function financeRecords(){const month=$('financeMonth').value,person=$('financeCaregiver').value;
 return shifts.filter(s=>s.status==='approved'&&month&&s.work_date.slice(0,7)===month&&(!person||financeKey(s)===person));}
function casualRecords(){return financeRecords().filter(s=>s.caregiver_type==='avulsa');}
function avulsaRows(){return casualRecords().map(s=>({id:s.id,data:s.work_date,cuidadora:s.caregiver_name,paciente:patients.find(p=>p.id===s.patient_id)?.name||'',local:s.environment,jornada_horas:s.shift_hours,tipo:s.shift_kind,diaria:Number(s.rate||0),transporte:Number(s.transport||0),alimentacao:Number(s.meals||0),outras_despesas:Number(s.other_costs||0),total_devido:total(s),total_pago:paid(s.id),saldo:remainingCents(s)/100}));}
const sumFinance=(list,fn)=>list.reduce((a,s)=>a+cents(fn(s)),0)/100;
function financeGroups(rows){const groups=new Map();for(const s of rows){const k=financeKey(s);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s);}return [...groups.entries()].sort((a,b)=>a[1][0].caregiver_name.localeCompare(b[1][0].caregiver_name,'pt-BR'));}
const monthBenefit=(key,month=$('financeMonth').value)=>benefits.find(b=>JSON.stringify([b.organization_id,b.caregiver_id])===key&&b.month_start===month+'-01');
const benefitDue=b=>b?Number(b.amount):0;
const benefitPaid=b=>b?.paid_on?benefitDue(b):0;
function financeWhatsAppReport(list){
 const name=list[0].caregiver_name,month=$('financeMonth').value,b=monthBenefit(financeKey(list[0]));
 const hours={};for(const s of list)hours[s.shift_hours]=(hours[s.shift_hours]||0)+1;
 const due=sumFinance(list,total)+benefitDue(b),received=sumFinance(list,s=>paid(s.id))+benefitPaid(b);
 const lines=[`*Fechamento — ${name}*`,`Competência: ${financeMonthLabel(month)}`,`${list.length} plantão(ões): ${Object.entries(hours).sort((a,b)=>Number(b[0])-Number(a[0])).map(([h,n])=>`${n} de ${h}h`).join(' + ')}`,`Diárias: ${money(sumFinance(list,s=>s.rate))}`];
 for(const [label,field] of [['Transporte','transport'],['Alimentação','meals'],['Outras despesas','other_costs']]){const v=sumFinance(list,s=>s[field]);if(v)lines.push(`${label}: ${money(v)}`);}
 if(b)lines.push(`Valores adicionais (${b.description}): ${money(b.amount)}`);
 lines.push(`Total: ${money(due)}`);if(received)lines.push(`Já pago: ${money(received)}`);
 lines.push(`*Saldo a pagar: ${money(list.reduce((a,s)=>a+remainingCents(s),0)/100+benefitDue(b)-benefitPaid(b))}*`);
 return lines.join('\n');
}
function financeDetailedReport(list){
 const name=list[0].caregiver_name,month=$('financeMonth').value,b=monthBenefit(financeKey(list[0]));
 const lines=[`*Fechamento financeiro — ${name}*`,`Competência: ${financeMonthLabel(month)}`];
 const hours={};for(const s of list)hours[s.shift_hours]=(hours[s.shift_hours]||0)+1;
 lines.push(`${list.length} plantão(ões) • ${Object.entries(hours).sort((a,b)=>Number(b[0])-Number(a[0])).map(([h,n])=>`${n} de ${h}h`).join(' + ')} • ${list.reduce((a,s)=>a+Number(s.shift_hours||0),0)}h`, '', '*Plantões aprovados*');
 for(const s of [...list].sort((a,b)=>a.work_date.localeCompare(b.work_date))){const extras=[['transp.',s.transport],['alim.',s.meals],['outros',s.other_costs]].filter(x=>cents(x[1])!==0).map(x=>`${x[0]} ${money(x[1])}`);lines.push(`${s.work_date.slice(5).split('-').reverse().join('/')} • ${s.shift_hours}h${s.shift_kind&&s.shift_kind!=='Normal'?' '+s.shift_kind:''} • ${money(s.rate)}${extras.length?' + '+extras.join(' + '):''} • ${patients.find(p=>p.id===s.patient_id)?.name||'Paciente'} (${s.environment||'Local não informado'})${paid(s.id)>0?' • pago '+money(paid(s.id)):''}`);}
 lines.push('','*Resumo*',`Diárias: ${money(sumFinance(list,s=>s.rate))}`,`Transporte: ${money(sumFinance(list,s=>s.transport))}`,`Alimentação: ${money(sumFinance(list,s=>s.meals))}`,`Outros: ${money(sumFinance(list,s=>s.other_costs))}`,`Subtotal dos plantões: ${money(sumFinance(list,total))}`,`Valores adicionais${b?' ('+b.description+')':''}: ${money(benefitDue(b))}`,`Total aprovado com valores adicionais: ${money(sumFinance(list,total)+benefitDue(b))}`,`Já pago (plantões): ${money(sumFinance(list,s=>paid(s.id)))}`,`Valores adicionais pagos: ${money(benefitPaid(b))}`,`Total já pago: ${money(sumFinance(list,s=>paid(s.id))+benefitPaid(b))}`,`*Saldo a pagar: ${money(list.reduce((a,s)=>a+remainingCents(s),0)/100+benefitDue(b)-benefitPaid(b))}*`);
 return lines.join('\n');
}
// Somente plantoes aprovados definem a modalidade financeira.
function financeMode(list){
 const types=new Set(list.filter(s=>s.status==='approved').map(s=>s.caregiver_type));
 if(!types.size)return 'Aguardando aprovação';
 if(types.size===1&&types.has('avulsa'))return 'Avulsa';
 if(types.size===1&&types.has('recorrente'))return 'Recorrente';
 if(types.has('avulsa')&&types.has('recorrente'))return 'Modalidades mistas';
 return 'Modalidade não informada ou a revisar';
}
function financeGroupHTML(key,list){
 const name=list[0].caregiver_name, approved=list.filter(s=>s.status==='approved'), pending=list.filter(s=>s.status==='pending');
 const benefit=monthBenefit(key), extra=benefitDue(benefit)-benefitPaid(benefit);
 const balance=approved.reduce((a,s)=>a+remainingCents(s),0)/100+extra, recurring=approved.filter(s=>s.caregiver_type==='recorrente').reduce((a,s)=>a+remainingCents(s),0)/100;
 const mode=financeMode(list);
 const button=(action,label)=>`<button type="button" class="small light" data-action="${action}" data-key="${esc(key)}">${label}</button>`;
 const valid=list[0].organization_id&&list[0].caregiver_id;
 return `<div class="casualGroup" data-finance-group="${esc(key)}"><div class="groupHead"><strong>${esc(name)} · ${esc(mode)}</strong><span>A pagar: <b>${money(balance)}</b></span></div><div style="padding:10px 14px"><p class="muted">Pacientes: ${esc(financeOrgLabel(approved))} · ${approved.length} aprovado(s) · ${pending.length} pendente(s)</p><p>Valor aprovado: <b>${money(sumFinance(approved,total)+benefitDue(benefit))}</b> · Pago: <b>${money(sumFinance(approved,s=>paid(s.id))+benefitPaid(benefit))}</b></p><p>Valores adicionais: <b>${money(benefitDue(benefit))}</b>${benefit?' · '+esc(benefit.description)+(benefit.paid_on?' · Pago':' · Pendente'):''}</p><p class="muted" data-closure-status>${valid?'Consultando encerramento…':'Vincule a cuidadora e a organização para encerrar.'}</p><div class="rowActions" style="flex-wrap:wrap">${approved.length?button('report','Copiar relatório detalhado')+button('whatsapp','Enviar relatório no WhatsApp'):''}${valid&&approved.length&&!benefit?.paid_on?button('benefit-edit',benefit?'Editar valores adicionais':'Adicionar valores adicionais'):''}${extra>0&&!recurring?button('benefit-pay','Quitar valores adicionais · '+money(extra)):''}${recurring>0?`<button type="button" class="small" data-action="batch-payment" data-key="${esc(key)}">Quitar recorrentes${extra?' + valores adicionais':''} · ${money(recurring+extra)}</button>`:''}${valid?`<button type="button" class="small light" data-action="close-caregiver" data-key="${esc(key)}" disabled>Encerrar competência</button>`:''}</div></div><details><summary style="padding:10px 14px">Ver plantões (${approved.length} aprovado(s)${pending.length?' · '+pending.length+' pendente(s)':''})</summary><div class="tableScroll"><table class="detailTable"><thead><tr><th>Data / Jornada</th><th>Modalidade / Status</th><th>Diária</th><th>Transporte</th><th>Alimentação</th><th>Outros</th><th>Total</th><th>Pago</th><th>Saldo</th><th>Ação</th></tr></thead><tbody>${[...list].sort((a,b)=>a.work_date.localeCompare(b.work_date)).map(s=>`<tr><td>${esc(s.work_date)}<br><small>${esc(s.shift_hours)}h · ${esc(patients.find(p=>p.id===s.patient_id)?.name||'Paciente')}</small></td><td>${esc(caregiverTypeLabel(s.caregiver_type))} · ${esc(statusLabel(s.status))}</td><td>${s.status==='approved'?money(s.rate):'—'}</td><td>${s.status==='approved'?money(s.transport):'—'}</td><td>${s.status==='approved'?money(s.meals):'—'}</td><td>${s.status==='approved'?money(s.other_costs):'—'}</td><td>${s.status==='approved'?money(total(s)):'—'}</td><td>${s.status==='approved'?money(paid(s.id)):'—'}</td><td>${s.status==='approved'?money(remainingCents(s)/100):'—'}</td><td>${s.status!=='approved'?'—':remainingCents(s)===0?'Quitado':s.caregiver_type==='recorrente'?'No acumulado':s.caregiver_type==='avulsa'?`<button class="small" data-action="payment" data-id="${esc(s.id)}">Pagar</button>`:'Revisar modalidade'}</td></tr>`).join('')}</tbody></table></div></details></div>`;
}
function renderAvulsas(){
 if(!isAdmin())return;
 const month=$('financeMonth').value, selected=$('financeCaregiver').value;
 const groups=financeGroups(shifts.filter(s=>s.work_date.slice(0,7)===month&&(s.status==='approved'||s.status==='pending')));
 $('financeCaregiver').innerHTML='<option value="">Todas as cuidadoras</option>'+groups.map(([k,list])=>`<option value="${esc(k)}">${esc(list[0].caregiver_name)} · ${esc(financeOrgLabel(list.filter(s=>s.status==='approved')))}</option>`).join('');
 $('financeCaregiver').value=groups.some(([k])=>k===selected)?selected:'';
 const rows=financeRecords();
 const visibleBenefits=benefits.filter(b=>b.month_start===month+'-01'&&(! $('financeCaregiver').value||JSON.stringify([b.organization_id,b.caregiver_id])===$('financeCaregiver').value));
 const extraDue=sumFinance(visibleBenefits,benefitDue),extraPaid=sumFinance(visibleBenefits,benefitPaid);
 $('financeSummary').innerHTML=`<div class="stat"><small>Valor aprovado</small><b>${money(sumFinance(rows,total)+extraDue)}</b></div><div class="stat"><small>Registrado como pago</small><b>${money(sumFinance(rows,s=>paid(s.id))+extraPaid)}</b></div><div class="stat"><small>Saldo aprovado</small><b>${money(rows.reduce((a,s)=>a+remainingCents(s),0)/100+extraDue-extraPaid)}</b></div>`;
 const visible=groups.filter(([k])=>!$('financeCaregiver').value||k===$('financeCaregiver').value);
 const sections=[['casualSummary',g=>financeMode(g)==='Avulsa'],['financeList',g=>financeMode(g)==='Recorrente'],['mixedFinance',g=>!['Avulsa','Recorrente'].includes(financeMode(g))]];
 for(const [id,test] of sections){$(id).innerHTML=visible.filter(([,g])=>test(g)).map(([k,g])=>financeGroupHTML(k,g)).join('')||'<p class="muted">Nenhuma cuidadora para os filtros escolhidos.</p>';}
 loadCaregiverClosures();
}
async function loadCaregiverClosures(){
 const request=++closeRequest,month=$('financeMonth').value;
 if(!month)return;
 await Promise.all([...document.querySelectorAll('[data-finance-group]')].map(async card=>{
  const b=card.querySelector('[data-action="close-caregiver"]');if(!b)return;
  const [org,person]=JSON.parse(b.dataset.key);
  const {data,error}=await db.rpc('care_admin_caregiver_month_status',{p_organization:org,p_caregiver:person,p_month:month+'-01'});
  if(request!==closeRequest||!card.isConnected)return;
  const status=card.querySelector('[data-closure-status]');
  if(error){status.textContent='Encerramento indisponível: '+error.message;return;}
  b.dataset.closed=data?'yes':'no';b.dataset.month=month;b.textContent=data?'Reabrir competência':'Encerrar competência';
  status.textContent=data?'Competência encerrada · pagamentos continuam disponíveis.':'Competência em aberto';b.disabled=false;const edit=card.querySelector('[data-action="benefit-edit"]');if(edit)edit.disabled=!!data;
 }));
}

// Dashboard administrativo: agregações a partir dos plantões efetivamente cadastrados.
function renderDashboard(){
 if(!isAdmin())return;
 const start=$('dashboardStart').value,end=$('dashboardEnd').value;
 const caregiver=$('dashboardCaregiver').value,patient=$('dashboardPatient').value;
 const caregiverNames=[...new Set(shifts.map(s=>s.caregiver_name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
 $('dashboardCaregiver').innerHTML='<option value="">Todas as cuidadoras</option>'+caregiverNames.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');
 $('dashboardCaregiver').value=caregiverNames.includes(caregiver)?caregiver:'';
 const names=patients.map(p=>({id:p.id,name:p.name}));
 $('dashboardPatient').innerHTML='<option value="">Todos os pacientes</option>'+names.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
 $('dashboardPatient').value=names.some(p=>p.id===patient)?patient:'';
 const rows=shifts.filter(s=>(!start||s.work_date>=start)&&(!end||s.work_date<=end)&&(!caregiver||s.caregiver_name===caregiver)&&(!patient||s.patient_id===patient));
 const approved=rows.filter(s=>s.status==='approved');
 const sumDue=approved.reduce((a,s)=>a+total(s),0);
 const sumPaid=approved.reduce((a,s)=>a+paid(s.id),0);
 const days=new Set(rows.map(s=>s.work_date));
 const caregivers=new Set(rows.map(s=>s.caregiver_id));
 $('dashboardMetrics').innerHTML=`<div class="kpi"><small>Dias com plantões</small><b>${days.size}</b></div><div class="kpi"><small>Plantões cadastrados</small><b>${rows.length}</b><small>${rows.filter(s=>s.status==='pending').length} pendente(s)</small></div><div class="kpi"><small>Cuidadoras</small><b>${caregivers.size}</b></div><div class="kpi"><small>Valor aprovado</small><b>${money(sumDue)}</b></div><div class="kpi"><small>Pago</small><b>${money(sumPaid)}</b></div><div class="kpi"><small>Saldo a pagar</small><b>${money(Math.max(0,sumDue-sumPaid))}</b></div>`;
 const groups=new Map();
 for(const s of rows){if(!groups.has(s.work_date))groups.set(s.work_date,[]);groups.get(s.work_date).push(s)}
 const dateBR=d=>d?.split('-').reverse().join('/')||'';
 $('dashboardDays').innerHTML=[...groups.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([date,items])=>`<details class="dashboardDay"><summary><strong>${esc(dateBR(date))}</strong><span>${items.length} plantão(ões) · ${new Set(items.map(x=>x.caregiver_id)).size} cuidadora(s)</span><b>${money(items.filter(x=>x.status==='approved').reduce((a,x)=>a+total(x),0))}</b></summary><div class="dashboardDayBody">${items.map(s=>`<div><b>${esc(s.caregiver_name||'Sem nome')}</b> — ${esc(patients.find(p=>p.id===s.patient_id)?.name||'Paciente')} · ${esc(s.environment||'')} · ${esc(s.shift_hours)}h <span class="pill ${esc(s.status)}">${statusLabel(s.status)}</span></div>`).join('')}</div></details>`).join('')||'<p class="muted">Nenhum plantão registrado no período selecionado.</p>';
 const byPerson=new Map();
 for(const s of rows){const key=s.caregiver_id||s.caregiver_name;const r=byPerson.get(key)||{name:s.caregiver_name||'Sem nome',count:0,pending:0,due:0,paid:0};r.count++;if(s.status==='pending')r.pending++;if(s.status==='approved'){r.due+=total(s);r.paid+=paid(s.id)}byPerson.set(key,r)}
 $('dashboardPeople').innerHTML=[...byPerson.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(r=>`<div class="dashboardPerson"><div><strong>${esc(r.name)}</strong><small>${r.count} plantão(ões) · ${r.pending} pendente(s)</small></div><div><b>${money(r.due)}</b><small>Pago: ${money(r.paid)} · Saldo: ${money(Math.max(0,r.due-r.paid))}</small></div></div>`).join('')||'<p class="muted">Nenhuma cuidadora no período.</p>';
 const detailRows=rows.filter(s=>s.status!=='rejected');
 $('dashboardDetails').innerHTML=detailRows.length?`<div class="tableScroll"><table class="detailTable dashboardTable"><thead><tr><th>Data</th><th>Cuidadora</th><th>Paciente</th><th>Ambiente</th><th>Horas</th><th>Status</th><th>Aprovado</th><th>Pago</th><th>Saldo</th></tr></thead><tbody>${[...detailRows].sort((a,b)=>b.work_date.localeCompare(a.work_date)).map(s=>`<tr><td>${esc(dateBR(s.work_date))}</td><td>${esc(s.caregiver_name)}</td><td>${esc(patients.find(p=>p.id===s.patient_id)?.name||'')}</td><td>${esc(s.environment)}</td><td>${esc(s.shift_hours)}h</td><td>${statusLabel(s.status)}</td><td>${s.status==='approved'?money(total(s)):'—'}</td><td>${s.status==='approved'?money(paid(s.id)):'—'}</td><td>${s.status==='approved'?money(Math.max(0,total(s)-paid(s.id))):'—'}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">Sem registros no período selecionado.</p>';
}

const hasPaymentRecord=id=>payments.some(p=>String(p.shift_id)===String(id));
function reversalAction(s){
 if(s.status!=='approved')return '';
 if(s.manual_caregiver_id)return '<p class="muted">Lançamento administrativo · correções mediante revisão administrativa.</p>';
 return hasPaymentRecord(s.id)?'<p class="muted">Reversão indisponível: há pagamento registrado.</p>':`<div class="rowActions"><button type="button" class="small light" data-action="reverse-approval" data-id="${esc(s.id)}">Reverter aprovação</button></div>`;
}
function render(){const admin=isAdmin();
if(admin){const mine=shifts;
$('historyList').innerHTML=mine.length?mine.map(s=>`<div class="record" data-shift-id="${esc(s.id)}"><div class="recordHead"><span>${esc(s.work_date)} · ${esc(s.caregiver_name)}</span><span class="pill ${s.status}">${statusLabel(s.status)}</span></div><div class="recordMeta">${esc(patients.find(p=>p.id===s.patient_id)?.name||'Paciente')} · ${esc(s.environment)} · ${esc(s.shift_hours)}h · ${esc(s.shift_kind)} · ${caregiverTypeLabel(s.caregiver_type)}${s.notes?'<br>'+esc(s.notes):''}<br>Total: ${money(total(s))} · Pago: ${money(paid(s.id))}</div>${reversalAction(s)}</div>`).join(''):'<p class="muted">Nenhum plantão registrado.</p>';}
if(!admin)return;
renderDashboard();
$('reviewList').innerHTML=shifts.filter(s=>s.status==='pending').map(s=>`<div class="record" data-id="${esc(s.id)}"><div class="recordHead"><span>${esc(s.caregiver_name)} · ${esc(s.work_date)}</span><span class="pill">Pendente</span></div><div class="recordMeta">${esc(patients.find(p=>p.id===s.patient_id)?.name||'')} · ${esc(s.environment)} · ${esc(s.shift_hours)}h · ${esc(s.shift_kind)} · <b>${caregiverTypeLabel(s.caregiver_type)}</b><br>${esc(s.notes)}</div><label class="review-type">Modalidade confirmada<select data-field="caregiver_type"><option value="avulsa" ${s.caregiver_type==='avulsa'?'selected':''}>Avulsa</option><option value="recorrente" ${s.caregiver_type==='recorrente'?'selected':''}>Recorrente</option></select></label><div class="twocol"><label>Diária (R$)<input data-field="rate" type="number" min="0" step="0.01" value="${Number(s.rate)>0?s.rate:suggestedRate(s)}"></label><label>Transporte (R$)<input data-field="transport" type="number" min="0" step="0.01" value="${s.transport}"></label><label>Alimentação (R$)<input data-field="meals" type="number" min="0" step="0.01" value="${s.meals}"></label><label>Outras despesas (R$)<input data-field="other_costs" type="number" min="0" step="0.01" value="${s.other_costs}"></label></div><div class="rowActions"><button data-action="approve" data-id="${esc(s.id)}">Aprovar</button><button class="light" data-action="reject" data-id="${esc(s.id)}">Rejeitar</button></div></div>`).join('')||'<p class="muted">Nenhum plantão aguardando aprovação.</p>';
renderAvulsas();
$('accessList').innerHTML=profiles.filter(p=>!p.access_removed_at).map(p=>`<div class="record"><div class="recordHead"><span>${esc(p.display_name||'(sem nome)')}</span><span class="pill ${p.approved?'approved':''}">${p.approved?'Liberado':'Aguardando liberação'}</span></div><div class="recordMeta">${esc(p.role==='admin'?'Administradora':'Cuidadora')} · ${esc(p.id===session.user.id?'Sua conta':(p.email||'Conta vinculada'))}</div>${p.id!==session.user.id?`<div class="rowActions"><button data-action="access" data-id="${esc(p.id)}" data-value="${p.approved?'false':'true'}" class="${p.approved?'light':''}">${p.approved?'Suspender':'Liberar'}</button><button class="dangerBtn" data-action="remove-access" data-id="${esc(p.id)}" data-name="${esc(p.display_name)}">Excluir acesso</button></div>`:'<small class="muted">Sua conta administradora não pode ser excluída por este painel.</small>'}</div>`).join('')||'<p class="muted">Nenhuma conta cadastrada.</p>';
$('removedAccessList').innerHTML=profiles.filter(p=>p.access_removed_at).map(p=>`<div class="record"><div class="recordHead"><span>${esc(p.display_name||'(sem nome)')}</span><span class="pill rejected">Acesso removido</span></div><div class="recordMeta">Histórico preservado · ${esc(p.access_removed_at?.slice(0,10)||'')}</div><div class="rowActions"><button class="light small" data-action="restore-access" data-id="${esc(p.id)}">Restaurar acesso</button></div></div>`).join('')||'<p class="muted">Nenhum acesso removido.</p>';
$('invitedList').innerHTML=invitedPeople.filter(p=>p.status==='pending').map(p=>`<div class="record"><div class="recordHead"><span>${esc(p.display_name)}</span><span class="pill">Aguardando ativação</span></div><div class="recordMeta">${esc(p.phone_e164)} · Válido até ${esc(new Date(p.expires_at).toLocaleString('pt-BR'))}</div><div class="rowActions"><button class="small" data-action="reissue-invite" data-id="${esc(p.id)}">Gerar novo link</button><button class="dangerBtn small" data-action="cancel-invite" data-id="${esc(p.id)}">Cancelar convite</button></div></div>`).join('')||'<p class="muted">Nenhum convite pendente.</p>';
}
// 4F: convite para vinculo organizacional, sem senha e sem acesso automatico.
let org4f=null;
const orgInviteToken4f=()=>new URLSearchParams(location.search).get('org_invite')||sessionStorage.getItem('cg-org-invite-pending')||'';
async function rpc4f(name,args){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
async function loadOrg4f(){
 if(!isAdmin()||!$('org4fMembers'))return;
 const orgs=await rpc4f('care_my_organizations_v4');
 const pilot=(orgs||[]).find(o=>['owner','manager'].includes(o.organization_role)&&String(o.organization_name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase()==='familia do sr. reginaldo');
 // A etapa atual nao habilita familias externas.
 if(!pilot){$('org4fArea').hidden=true;return;}
 org4f=pilot.id||pilot.organization_id;
 if(!org4f){$('org4fArea').hidden=true;return;}
 $('org4fArea').hidden=false;
 const [members,invites]=await Promise.all([
   rpc4f('care_org_members_list_v4f',{p_organization_id:org4f}),
   rpc4f('care_org_invite_list_v4f',{p_organization_id:org4f})
 ]);
 $('org4fMembers').innerHTML=(members||[]).map(m=>{const manager=['owner','manager'].includes(m.organization_role);const name=esc(m.display_name||'Sem nome');const detail=manager?'Administradora · Sua conta':'Cuidadora · Conta vinculada';const status=manager?'Administração':'Vinculada';return `<div class="record"><div class="recordHead"><span>${name}</span><span class="pill approved">${status}</span></div><div class="recordMeta">${detail}</div>${m.organization_role==='caregiver'?`<div class="rowActions"><button type="button" class="small light" data-unlink="${esc(m.user_id)}" data-person="${name}">Desvincular da família</button></div>`:''}</div>`;}).join('')||'<p>Sem membros.</p>';
 $('org4fInvites').innerHTML=(invites||[]).filter(x=>x.status==='pending').map(i=>`<div class="record"><div class="recordHead"><span>${esc(i.invited_email)}</span><span class="pill">${new Date(i.expires_at)<new Date()?'Expirado':'Aguardando aceite'}</span></div><div class="rowActions"><button type="button" class="small light" data-cancel="${esc(i.id)}">Cancelar convite</button></div></div>`).join('')||'<p>Nenhum convite pendente.</p>';
}
async function acceptOrgInvite4f(){
 const token=orgInviteToken4f();
 if(!token||!session||!profile||profile.role!=='caregiver'||!profile.approved||profile.access_removed_at||!profile.phone_e164)return;
 if(sessionStorage.getItem('cg-org-invite-last')===token)return;
 // Aceite informado: nunca vincular conta automaticamente so por visitar link.
 const email=session.user.email||'';
 if(!confirm(`Convite de organização CuidaGeri para a conta Google ${email}. Deseja aceitar o vínculo e compartilhar seus plantões futuros com essa família?`)){
   sessionStorage.setItem('cg-org-invite-last',token);sessionStorage.removeItem('cg-org-invite-pending');return;
 }
 const name=await rpc4f('care_org_invite_accept_v4f',{p_token:token});
 sessionStorage.setItem('cg-org-invite-last',token);
 sessionStorage.removeItem('cg-org-invite-pending');
 history.replaceState(null,'',location.pathname+location.search.replace(/([?&])org_invite=[^&]*&?/,'$1').replace(/[?&]$/,''));
 notice(`Vínculo confirmado com ${name}.`);
}
$('org4fInviteForm').addEventListener('submit',working(async()=>{
 if(!org4f||!isAdmin())throw Error('Organização não carregada.');
 const email=$('org4fEmail').value.trim().toLowerCase();
 const token=await rpc4f('care_org_invite_create_v4f',{p_organization_id:org4f,p_email:email});
 const url=new URL(location.origin+location.pathname);url.searchParams.set('org_invite',token);
 $('org4fLink').value=url.toString();$('org4fGenerated').hidden=false;
 $('org4fInviteForm').reset();await loadOrg4f();
 notice('Convite Google criado. Copie e envie somente à destinatária.');
}));
$('org4fCopy').addEventListener('click',working(async()=>{
 const text=$('org4fLink').value;
 if(!text)throw Error('Gere um convite antes.');
 await navigator.clipboard.writeText(text);notice('Link copiado.');
}));
$('org4fMembers').addEventListener('click',working(async ev=>{
 const b=ev.target.closest('[data-unlink]');if(!b||!org4f)return;
 if(!confirm(`Desvincular ${b.dataset.person||'esta cuidadora'} da família? O histórico permanece no banco, mas a cuidadora perde acesso aos registros dessa família.`))return;
 await rpc4f('care_org_caregiver_unlink_v4f',{p_organization_id:org4f,p_user_id:b.dataset.unlink});
 await loadOrg4f();notice('Vínculo removido; histórico preservado.');
}));
$('org4fInvites').addEventListener('click',working(async ev=>{
 const b=ev.target.closest('[data-cancel]');if(!b)return;
 if(!confirm('Cancelar este convite?'))return;
 await rpc4f('care_org_invite_cancel_v4f',{p_invite_id:b.dataset.cancel});await loadOrg4f();
}));
async function boot(){
 const {data,error}=await db.auth.getSession();if(error)throw error;session=data.session;
 $('setup').hidden=true;
 $('recoverySetup').hidden=true;
 $('auth').hidden=!!session;
 $('app').hidden=true;
 for(const id of ['loginView','registerView','invitePasswordView','forgotView','resetView','confirmationNotice','googleProfileView'])$(id).hidden=true;
 $('loginView').hidden=!!session;
 if(!session){profile=null;return;}
 const {data:p,error:e}=await db.from('care_profiles').select('*').eq('id',session.user.id).single();
 if(e)throw Error('Não foi possível consultar seu perfil. Verifique se a função de cadastro está ativa no Supabase. '+e.message);
 profile=p;
 // New Google caregiver accounts have no phone until completing the simple first-login form.
 if(p.role!=='admin'&&(!p.phone_e164||!p.display_name?.trim())){
   $('auth').hidden=false;
   $('loginView').hidden=true;
   $('googleProfileView').hidden=false;
   $('googleName').value=p.display_name||session.user.user_metadata?.full_name||session.user.user_metadata?.name||'';
   return;
 }
 $('app').hidden=false;
 $('welcome').textContent=`Olá, ${p.display_name||'cuidadora'}!`;
 $('roleBadge').hidden=false;
 $('roleBadge').textContent=p.role==='admin'?'Administração':'Cuidadora';
 $('accessInfo').textContent=p.role==='admin'?'Confira e aprove os plantões enviados.':'Registre seus próprios plantões para conferência.';
 $('pendingAccess').hidden=!!(p.approved&&!p.access_removed_at);
 $('authorized').hidden=!(p.approved&&!p.access_removed_at);
 if(p.approved&&!p.access_removed_at){
   document.querySelectorAll('.adminOnly').forEach(el=>el.hidden=p.role!=='admin');
   document.querySelectorAll('.caregiverOnly').forEach(el=>el.hidden=p.role==='admin');
   showTab(p.role==='admin'?'dashboard':'new');
   await refresh();if(isAdmin())await loadOrg4f();else await acceptOrgInvite4f();
 }
}
// Cadastro pessoal: consulta somente o proprio perfil e as organizacoes do usuario autenticado.
async function renderMyProfile(){
 if(!session?.user||!profile||isAdmin())return;
 const panel=$('myProfileDetails');
 if(!panel)return;
 panel.innerHTML='<p class="muted">Consultando seus dados...</p>';
 const {data:current,error:profileError}=await db.from('care_profiles')
  .select('display_name,phone_e164,role,approved,access_removed_at')
  .eq('id',session.user.id).single();
 if(profileError)throw profileError;
 const {data:orgs,error:orgError}=await db.rpc('care_my_organizations_v4');
 if(orgError)throw orgError;
 const organizations=(orgs||[]).filter(o=>o.organization_role==='caregiver');
 const orgNames=organizations.map(o=>o.organization_name).filter(Boolean);
 const email=session.user.email||'E-mail não disponível';
 const details=[
  ['Nome completo',current.display_name||'Não informado'],
  ['E-mail da conta Google',email],
  ['WhatsApp cadastrado',current.phone_e164||'Não informado'],
  ['Família vinculada',orgNames.length?orgNames.join(' • '):'Nenhuma família vinculada']
 ];
 panel.innerHTML=details.map(([label,value])=>`<div class="myProfileField"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`).join('')+
 '<p class="myProfileNote">Informações somente para consulta. Para alterar o cadastro ou o vínculo familiar, entre em contato com a administração.</p>';
}
function showTab(id){document.querySelectorAll('.pane').forEach(el=>el.hidden=el.id!==id);document.querySelectorAll('.tab').forEach(el=>el.classList.toggle('active',el.dataset.tab===id));if(id==='myProfile')renderMyProfile().catch(fail)}
if(!ok){$('setup').hidden=false;$('auth').hidden=true}else{
 db=createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'cuidageri-auth'}});
 db.auth.onAuthStateChange(()=>{setTimeout(()=>boot().catch(fail),0);});
 boot().catch(fail);
}
$('googleLoginBtn').addEventListener('click',working(googleLogin));
$('googleProfileForm').addEventListener('submit',working(async()=>{
 const name=$('googleName').value.trim(),phone=phoneBR($('googlePhone').value);
 if(name.length<2||name.length>120||!phone)throw Error('Informe seu nome e WhatsApp com DDD.');
 const {error}=await db.rpc('care_complete_google_signup',{p_display_name:name,p_phone:phone});
 if(error)throw Error(error.message||'Não foi possível concluir seu cadastro.');
 notice('Cadastro concluído! Você já pode registrar suas diárias.');await boot();
}));
$('googleProfileLogout').addEventListener('click',working(async()=>{await db.auth.signOut();await boot()}));
// Vinculação Google da administração concluída. Botão antigo desativado.
let activatingInvite=false;
$('invitePasswordForm').addEventListener('submit',working(async()=>{
 if(activatingInvite)return;activatingInvite=true;
 const button=$('invitePasswordForm').querySelector('button[type=submit]');button.disabled=true;
 try{
  const phone=phoneBR($('invitePhoneConfirm').value),name=$('inviteNameConfirm').value.trim(),password=$('invitePassword').value;
  if(!phone||name.length<2||name.length>120)throw Error('Informe nome e celular válidos.');
  if(password.length<6||password!==$('invitePasswordConfirm').value)throw Error('Senha com no mínimo 6 caracteres e confirmação idêntica.');
  const res=await inviteRequest('redeem',{token:inviteToken(),name,phone,password});
  history.replaceState(null,'',location.pathname);
  const login=await inviteRequest('login',{phone,password});
  const {error}=await db.auth.setSession({access_token:login.access_token,refresh_token:login.refresh_token});if(error)throw error;
  $('invitePassword').value='';$('invitePasswordConfirm').value='';notice('Conta ativada. Cadastre seu e-mail de recuperação.');await boot();
 }finally{activatingInvite=false;button.disabled=false;}
}));
$('copyGeneratedInvite').addEventListener('click',working(async()=>{await navigator.clipboard.writeText($('generatedInviteText').value);notice('Convite copiado.');}));
function showInvitation(name,phone,url){
 $('generatedInvite').hidden=false;
 $('generatedInviteText').dataset.phone=phone;
 $('generatedInviteText').value=`Olá, ${name}! Você foi convidada para o CuidaGeri. Abra o seu link individual para criar uma senha e acessar seus plantões:\n${url}\nO link expira em 48 horas e funciona uma única vez. Não encaminhe.`;
 $('generatedInvite').scrollIntoView({behavior:'smooth',block:'nearest'});
}
$('shareGeneratedInvite').addEventListener('click',()=>{const text=$('generatedInviteText').value,phone=$('generatedInviteText').dataset.phone;if(text&&phone)window.open('https://wa.me/'+phone.replace(/\D/g,'')+'?text='+encodeURIComponent(text),'_blank','noopener,noreferrer');});
// O acesso antigo por celular/e-mail está desativado nesta interface.
$('authForm').addEventListener('submit',event=>{event.preventDefault();notice('Acesse usando o botão Entrar com Google.');});
$('showRegister').addEventListener('click',()=>{$('loginView').hidden=true;$('forgotView').hidden=true;$('confirmationNotice').hidden=true;$('registerView').hidden=false;ensureTurnstile();});
$('showLogin').addEventListener('click',()=>{$('registerView').hidden=true;$('forgotView').hidden=true;$('confirmationNotice').hidden=true;$('loginView').hidden=false;$('password').value='';});
function ensureTurnstile(){if(signupCaptchaWidget!==null)return;const render=()=>{if(!window.turnstile)return;const key=cfg.turnstileSiteKey;if(!key){$('turnstileSignup').textContent='Cadastro protegido: configure turnstileSiteKey em config.js.';return;}signupCaptchaWidget=window.turnstile.render('#turnstileSignup',{sitekey:key});};if(window.turnstile)render();else setTimeout(render,900)}
$('registerForm').addEventListener('submit',working(async()=>{
 const name=$('displayName').value.trim(),phone=phoneBR($('registerPhone').value),password=$('registerPassword').value;
 if(name.length<2||!phone||password.length<6||password!==$('registerPasswordConfirm').value)throw Error('Confira nome, celular e confirmação da senha (mínimo 6 caracteres).');
 const captcha=window.turnstile&&signupCaptchaWidget!==null?window.turnstile.getResponse(signupCaptchaWidget):null;
 if(!captcha)throw Error('Conclua a verificação de segurança.');
 try{await inviteRequest('register',{name,phone,password,captcha});
 const data=await inviteRequest('login',{phone,password});const {error}=await db.auth.setSession({access_token:data.access_token,refresh_token:data.refresh_token});if(error)throw error;
 $('registerPassword').value='';$('registerPasswordConfirm').value='';notice('Cadastro realizado. Informe seu e-mail de recuperação.');await boot();}
 finally{if(window.turnstile&&signupCaptchaWidget!==null)window.turnstile.reset(signupCaptchaWidget)}
}));
$('recoveryEmailForm').addEventListener('submit',working(async()=>{
 const email=$('recoveryEmail').value.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Informe um e-mail válido.');
 const {error}=await db.auth.updateUser({email},{emailRedirectTo:location.origin+location.pathname});if(error)throw error;
 notice('Confira a caixa de entrada do seu e-mail para confirmar o endereço.');
}));
$('recheckRecovery').addEventListener('click',working(async()=>{await db.auth.refreshSession();const {data}=await db.auth.getUser();if(!isTechnicalEmail(data.user?.email))notice('E-mail confirmado.');else notice('A confirmação ainda está pendente. Confira o e-mail.');await boot()}));
$('logoutRecovery').addEventListener('click',working(async()=>{await db.auth.signOut();await boot()}));

$('showForgot').addEventListener('click',()=>{$('loginView').hidden=true;$('registerView').hidden=true;$('forgotView').hidden=false;$('forgotEmail').value=$('email').value.trim();});
$('backFromForgot').addEventListener('click',()=>{$('forgotView').hidden=true;$('loginView').hidden=false;});
$('backFromConfirmation').addEventListener('click',()=>{$('confirmationNotice').hidden=true;$('loginView').hidden=false;$('loginMethod').value='email';$('loginMethod').dispatchEvent(new Event('change'));$('email').value=confirmationEmail;});
$('forgotForm').addEventListener('submit',working(async()=>{const email=$('forgotEmail').value.trim().toLowerCase();const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});if(error)throw error;notice('Se o e-mail estiver cadastrado, enviaremos um link para redefinir sua senha.');}));
$('resendFromForgot').addEventListener('click',working(async()=>{const email=$('forgotEmail').value.trim().toLowerCase();if(!email)throw Error('Informe seu e-mail.');const {error}=await db.auth.resend({type:'signup',email,options:{emailRedirectTo:location.origin+location.pathname}});if(error)throw error;notice('Se o cadastro estiver pendente, enviaremos uma mensagem de confirmação.');}));
$('resendConfirmation').addEventListener('click',working(async()=>{if(!confirmationEmail)throw Error('E-mail não encontrado.');const {error}=await db.auth.resend({type:'signup',email:confirmationEmail,options:{emailRedirectTo:location.origin+location.pathname}});if(error)throw error;notice('Se o cadastro estiver pendente, enviaremos nova confirmação.');}));
$('resetForm').addEventListener('submit',working(async()=>{const password=$('resetPassword').value;if(password.length<6||password!==$('resetConfirm').value)throw Error('As senhas devem coincidir e ter no mínimo 6 caracteres.');const {error}=await db.auth.updateUser({password});if(error)throw error;recoveringPassword=false;$('resetPassword').value='';$('resetConfirm').value='';notice('Senha atualizada com sucesso.');await boot();}));
$('logoutBtn').addEventListener('click',working(async()=>{await db.auth.signOut();await boot()}));
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.tab)));
$('workDate').value=new Date().toLocaleDateString('en-CA');$('financeMonth').value=new Date().toLocaleDateString('sv-SE').slice(0,7);
$('shiftForm').addEventListener('submit',working(async()=>{const obj={caregiver_id:session.user.id,caregiver_name:profile.display_name,patient_id:$('patient').value,work_date:$('workDate').value,environment:$('environment').value,shift_hours:Number($('hours').value),start_time:$('start').value||null,end_time:$('end').value||null,shift_kind:$('caregiverType').value==='avulsa'?'Avulso':$('kind').value,caregiver_type:$('caregiverType').value,notes:$('notes').value.trim()};const duplicate=shifts.some(s=>s.caregiver_id===session.user.id&&s.work_date===obj.work_date&&s.patient_id===obj.patient_id&&s.status!=='rejected');if(duplicate&&!confirm('Já existe um plantão seu para esse paciente na data informada. Deseja enviar outro registro?'))return;const {error}=await db.from('care_shifts').insert(obj);if(error)throw error;$('notes').value='';notice('Plantão enviado para aprovação.');await refresh();showTab('new')}));
const reversalDateBR=d=>d?String(d).split('-').reverse().join('/'):'—';
let reversalBusy=false;
$('historyList').addEventListener('click',working(async ev=>{
 const b=ev.target.closest('button[data-action="reverse-approval"]');
 if(!b||reversalBusy)return;
 if(!isAdmin())throw Error('Somente a administração pode reverter aprovações.');
 const s=shifts.find(x=>String(x.id)===b.dataset.id);
 if(!s||s.status!=='approved')throw Error('Plantão não está aprovado. Atualize a página.');
 if(hasPaymentRecord(s.id))throw Error('Há pagamento registrado para este plantão.');
 const reason=prompt(`Motivo da reversão de ${s.caregiver_name} em ${reversalDateBR(s.work_date)}:`, '');
 if(reason===null)return;
 if(reason.trim().length<5||reason.trim().length>500)throw Error('Informe um motivo de 5 a 500 caracteres.');
 const patient=patients.find(p=>p.id===s.patient_id)?.name||'Paciente';
 if(!confirm(`Reverter apenas este plantão?\n${s.caregiver_name} · ${reversalDateBR(s.work_date)}\n${patient} · ${s.shift_hours}h · ${money(total(s))}\nID: ${s.id}\nVoltará para Pendente, sem excluir o registro.`))return;
 reversalBusy=true;b.disabled=true;
 try{
  const {data:adjustments,error:adjError}=await db.rpc('care_shift_adj_list_v4o',{});
  if(adjError)throw Error('Não foi possível conferir os ajustes em andamento: '+adjError.message);
  if((adjustments||[]).some(a=>String(a.shift_id)===String(s.id)&&['requested','submitted'].includes(a.status)))throw Error('Conclua o ajuste em andamento antes de reverter a aprovação.');
  const {error}=await db.rpc('care_reverse_approval_v1',{p_shift_id:s.id,p_reason:reason.trim()});
  if(error)throw error;
  try{await refresh();showTab('review');notice('Aprovação revertida. Plantão voltou para aprovação.');}
  catch(e){notice('Reversão concluída no banco. Recarregue a página para atualizar os valores.');}
 }finally{reversalBusy=false;b.disabled=false;}
}));
$('reviewList').addEventListener('click',working(async ev=>{const b=ev.target.closest('button[data-action]');if(!b)return;const root=b.closest('.record');const values={status:b.dataset.action==='approve'?'approved':'rejected',reviewed_by:session.user.id,reviewed_at:new Date().toISOString()};values.caregiver_type=root.querySelector('select[data-field="caregiver_type"]').value;for(const x of root.querySelectorAll('input[data-field]')){const v=Number(x.value);if(!Number.isFinite(v)||v<0)throw Error('Valor inválido.');values[x.dataset.field]=v}if(!confirm(b.dataset.action==='approve'?'Aprovar este plantão e seus valores?':'Rejeitar este plantão?'))return;const {data,error}=await db.from('care_shifts').update(values).eq('id',b.dataset.id).eq('status','pending').select('id').maybeSingle();if(error)throw error;if(!data)throw Error('Plantão já alterado ou sem permissão. Atualize a página.');notice('Registro atualizado.');await refresh()}));
async function paymentHandler(ev){const b=ev.target.closest('button[data-action="payment"]');if(!b)return;const s=shifts.find(x=>x.id===b.dataset.id);const remaining=total(s)-paid(s.id);if(remaining<=0.005)throw Error('Plantão já quitado.');const raw=prompt('Valor efetivamente transferido (R$):',String(Math.max(0,remaining).toFixed(2)));if(raw===null)return;const amount=Number(raw.replace(',','.'));if(!Number.isFinite(amount)||amount<=0||amount>remaining+0.001)throw Error('Valor maior que o saldo ou inválido.');const date=prompt('Data do pagamento (AAAA-MM-DD):',new Date().toISOString().slice(0,10));if(!date)return;const ref=prompt('Referência do Pix/comprovante (opcional):','')??'';if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Data inválida.');const {error}=await db.from('care_payments').insert({shift_id:s.id,amount,paid_on:date,reference:ref,created_by:session.user.id});if(error)throw error;notice('Pagamento registrado.');await refresh()}
let financeBusy=false;
async function financeClick(ev){
 const b=ev.target.closest('button[data-action]');if(!b||!isAdmin()||financeBusy)return;
 const action=b.dataset.action;
 if(action==='report'||action==='whatsapp'){
  const list=financeRecords().filter(s=>financeKey(s)===b.dataset.key);if(!list.length)return;
  const report=action==='whatsapp'?financeWhatsAppReport(list):financeDetailedReport(list);
  if(action==='whatsapp'){window.open('https://wa.me/?text='+encodeURIComponent(report),'_blank','noopener,noreferrer');return;}
  try{await navigator.clipboard.writeText(report);notice('Relatório copiado.');}catch{prompt('Copie o relatório:',report);}return;
 }
 if(action==='close-caregiver'){
  const month=b.dataset.month,key=b.dataset.key,[org,person]=JSON.parse(key),closed=b.dataset.closed==='yes';
  if(month!==$('financeMonth').value||!org||!person)return;
  const list=shifts.filter(s=>financeKey(s)===key&&s.work_date.slice(0,7)===month);
  if(!closed&&list.some(s=>s.status==='pending'))throw Error('Resolva os plantões pendentes desta cuidadora.');
  if(!confirm(`${closed?'Reabrir':'Encerrar'} ${financeMonthLabel(month)} de ${list[0]?.caregiver_name||'esta cuidadora'} nesta organização?`))return;
  financeBusy=true;b.disabled=true;
  try{const {error}=await db.rpc('care_admin_set_caregiver_month_closed',{p_organization:org,p_caregiver:person,p_month:month+'-01',p_closed:!closed});if(error)throw error;notice(closed?'Competência reaberta.':'Competência encerrada.');await refresh();}finally{financeBusy=false;await loadCaregiverClosures();}return;
 }
 if(action==='benefit-edit'){
  const key=b.dataset.key,[o,c]=JSON.parse(key),m=$('financeMonth').value+'-01',old=monthBenefit(key);
  const d=prompt('Descrição dos valores adicionais (ex.: transporte, alimentação, bônus):',old?.description||'');if(d===null)return;
  const raw=prompt('Valor total dos valores adicionais em reais (0 para remover):',String(old?.amount||0));if(raw===null)return;
  const a=Number(raw.trim().replace(',','.'));if(!raw.trim()||!Number.isFinite(a)||a<0||Math.abs(a*100-Math.round(a*100))>0.000001||(a>0&&!d.trim()))throw Error('Informe descrição e valor válido com até duas casas decimais.');
  if(!confirm(a===0?'Remover valores adicionais não pagos?':`Salvar valores adicionais de ${money(a)}?`))return;
  financeBusy=true;b.disabled=true;try{const {error}=await db.rpc('cg_set_month_benefit',{o,c,m,d,a});if(error)throw error;await refresh();notice('Valores adicionais atualizados.');}finally{financeBusy=false;b.disabled=false;}return;
 }
 if(action!=='payment'&&action!=='batch-payment'&&action!=='benefit-pay')return;
 financeBusy=true;b.disabled=true;
 try{
  if(action==='payment'){await refresh();const s=shifts.find(x=>x.id===b.dataset.id);if(!s||s.status!=='approved'||s.caregiver_type!=='avulsa')throw Error('Plantão não disponível para pagamento individual.');await paymentHandler(ev);return;}
  const month=$('financeMonth').value,key=b.dataset.key;
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Selecione a competência.');
  await refresh();
  const include_recurring=action==='batch-payment';
  const list=shifts.filter(s=>s.status==='approved'&&s.caregiver_type==='recorrente'&&financeKey(s)===key&&s.work_date.slice(0,7)===month&&remainingCents(s)>0);
  const benefit=monthBenefit(key,month),extra=benefitDue(benefit)-benefitPaid(benefit);
  const amount=(include_recurring?list.reduce((a,s)=>a+remainingCents(s),0)/100:0)+extra;
  if(amount<=0)throw Error('Nenhum saldo pendente.');
  const date=prompt('Data da transferência já realizada (AAAA-MM-DD):',new Date().toLocaleDateString('sv-SE'));if(!date)return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw Error('Data inválida.');
  const ref=prompt('Referência do Pix/comprovante (opcional):','');if(ref===null)return;
  if(!confirm(`Registrar transferência já realizada de ${money(amount)}${extra?' (inclui '+money(extra)+' de valores adicionais)':''}?`))return;
  const [o,c]=JSON.parse(key);const {error}=await db.rpc('cg_pay_month_benefit',{o,c,m:month+'-01',dt:date,ref:'Fechamento '+month+' / '+crypto.randomUUID()+(ref.trim()?' / '+ref.trim():''),include_recurring,expected:amount});if(error)throw error;
  await refresh();notice('Pagamento acumulado registrado.');
 }finally{financeBusy=false;b.disabled=false;}
}
// Preserve the native details/summary toggle; handle only finance action buttons.
const runFinanceAction = working(financeClick);
for (const id of ['financeList','casualSummary','mixedFinance']) {
  $(id).addEventListener('click', ev => {
    const button = ev.target.closest('button[data-action]');
    if (!button || !ev.currentTarget.contains(button)) return;
    return runFinanceAction(ev);
  });
}
$('inviteCaregiverForm').addEventListener('submit',working(async()=>{
 if(!isAdmin())throw Error('Somente a administração pode convidar cuidadoras.');
 const name=$('inviteName').value.trim(),phone=phoneBR($('invitePhone').value);
 if(name.length<2||!phone)throw Error('Informe nome e WhatsApp válido com DDD.');
 const {data:auth}=await db.auth.getSession();
 const data=await inviteRequest('create',{name,phone,appUrl:location.origin},auth.session?.access_token);
 $('generatedInvite').hidden=false;
 $('generatedInviteText').dataset.phone=phone;
 showInvitation(name,phone,data.inviteLink);
 $('inviteCaregiverForm').reset();notice('Convite criado. Compartilhe pelo WhatsApp.');await refresh();
}));
$('accessList').addEventListener('click',working(async ev=>{
 const b=ev.target.closest('button[data-action]');if(!b||!isAdmin())return;
 if(b.dataset.id===session.user.id)throw Error('Você não pode modificar seu próprio acesso.');
 let values;
 if(b.dataset.action==='access'){
   if(!confirm(b.dataset.value==='true'?'Liberar esta conta?':'Suspender o acesso desta conta?'))return;
   values={approved:b.dataset.value==='true'};
 }else if(b.dataset.action==='remove-access'){
   if(!confirm(`Excluir o acesso de ${b.dataset.name||'esta pessoa'}? A conta não poderá utilizar o sistema e os registros financeiros serão preservados.`))return;
   values={approved:false,access_removed_at:new Date().toISOString()};
 }else return;
 const {error}=await db.from('care_profiles').update(values).eq('id',b.dataset.id).eq('role','caregiver');
 if(error)throw error;await refresh();notice('Acesso atualizado.');
}));
$('removedAccessList').addEventListener('click',working(async ev=>{
 const b=ev.target.closest('button[data-action="restore-access"]');if(!b||!isAdmin())return;
 if(!confirm('Restaurar o acesso desta cuidadora?'))return;
 const {error}=await db.from('care_profiles').update({access_removed_at:null,approved:true}).eq('id',b.dataset.id).eq('role','caregiver');if(error)throw error;
 await refresh();notice('Acesso restaurado.');
}));
$('invitedList').addEventListener('click',working(async ev=>{
 const b=ev.target.closest('button[data-action]');if(!b||!isAdmin())return;
 const row=invitedPeople.find(p=>p.id===b.dataset.id && p.status==='pending');
 if(!row)return;
 if(b.dataset.action==='reissue-invite'){
   if(!confirm('Gerar um novo convite para '+row.display_name+'? O link anterior será invalidado.'))return;
   const {data:auth}=await db.auth.getSession();
   const data=await inviteRequest('reissue',{inviteId:row.id,appUrl:location.origin},auth.session?.access_token);
   showInvitation(row.display_name,row.phone_e164,data.inviteLink);
   await refresh();notice('Novo link criado. Copie ou envie pelo WhatsApp; o anterior não funciona mais.');
 }else if(b.dataset.action==='cancel-invite'){
   if(!confirm('Cancelar este convite? O link não poderá mais ativar acesso.'))return;
   const {data:auth}=await db.auth.getSession();await inviteRequest('cancel',{inviteId:b.dataset.id},auth.session?.access_token);
   await refresh();notice('Convite cancelado.');
 }
}));
$('exportBtn').addEventListener('click',()=>{if(!isAdmin())return notice('Acesso exclusivo da administração.');csvExport('plantoes.csv',shifts.map(s=>({data:s.work_date,cuidadora:s.caregiver_name,paciente:patients.find(p=>p.id===s.patient_id)?.name||'',ambiente:s.environment,jornada:s.shift_hours,tipo:s.shift_kind,modalidade:caregiverTypeLabel(s.caregiver_type),situacao:statusLabel(s.status),observacoes:s.notes})));});
$('financeMonth').addEventListener('change',()=>renderAvulsas());
$('financeCaregiver').addEventListener('change',()=>renderAvulsas());
$('exportAvulsas').addEventListener('click',()=>{if(!isAdmin())return;csvExport('fechamento_avulsas.csv',avulsaRows());});
$('exportFinance').addEventListener('click',()=>{if(!isAdmin())return;csvExport('financeiro.csv',[...financeRecords().map(s=>({data:s.work_date,cuidadora:s.caregiver_name,modalidade:caregiverTypeLabel(s.caregiver_type),diaria:s.rate,transporte:s.transport,alimentacao:s.meals,outros:s.other_costs,valores_adicionais:0,descricao_valores_adicionais:'',devido:total(s),pago:paid(s.id),saldo:total(s)-paid(s.id)})),...benefits.filter(b=>b.month_start===$('financeMonth').value+'-01'&&(!$('financeCaregiver').value||JSON.stringify([b.organization_id,b.caregiver_id])===$('financeCaregiver').value)).map(b=>({data:b.month_start,cuidadora:shifts.find(s=>s.caregiver_id===b.caregiver_id&&s.organization_id===b.organization_id)?.caregiver_name||b.caregiver_id,modalidade:'Valores adicionais',diaria:0,transporte:0,alimentacao:0,outros:0,valores_adicionais:b.amount,descricao_valores_adicionais:b.description,devido:benefitDue(b),pago:benefitPaid(b),saldo:benefitDue(b)-benefitPaid(b)}))]);});

// Conferência CSV administrativa, sem inserção automática de dados históricos.
$('csvFile').addEventListener('change',working(async()=>{
 if(!isAdmin())throw Error('Somente a administração pode conferir CSV.');
 const file=$('csvFile').files?.[0];if(!file)return;
 if(file.size>2*1024*1024)throw Error('CSV acima de 2 MB.');
 const txt=(await file.text()).replace(/^\uFEFF/,'');const lines=txt.split(/\r?\n/).filter(x=>x.trim());
 if(!lines.length)throw Error('CSV vazio.');const sep=lines[0].includes(';')?';':',';
 const split=line=>{const a=[];let s='',q=false;for(let i=0;i<line.length;i++){if(line[i]==='"'){if(q&&line[i+1]==='"'){s+='"';i++}else q=!q}else if(line[i]===sep&&!q){a.push(s);s=''}else s+=line[i]}a.push(s);return a};
 const sample=lines.slice(0,21).map(split);const heads=sample[0];$('csvPreview').innerHTML=`<p class="muted">${lines.length-1} linhas encontradas. Prévia das primeiras 20; nenhuma linha foi importada.</p><div class="tableScroll"><table class="detailTable"><thead><tr>${heads.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${sample.slice(1).map(row=>`<tr>${heads.map((_,i)=>`<td>${esc(row[i]||'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}));


// Campos de cadastro: um plantão avulso já identifica sua categoria.
function syncShiftFields(){const isCasual=$('caregiverType').value==='avulsa';$('kindField').hidden=isCasual;$('kind').disabled=isCasual;if(isCasual)$('kind').value='Avulso'}
$('caregiverType').addEventListener('change',syncShiftFields);
syncShiftFields();
// Período inicial: mês atual, com limites inclusivos. O filtro não altera o banco.
function dashboardCurrentMonth(){const now=new Date();const y=now.getFullYear(),m=String(now.getMonth()+1).padStart(2,'0');$('dashboardStart').value=`${y}-${m}-01`;$('dashboardEnd').value=`${y}-${m}-${String(new Date(y,now.getMonth()+1,0).getDate()).padStart(2,'0')}`;if(isAdmin())renderDashboard()}
dashboardCurrentMonth();
['dashboardStart','dashboardEnd','dashboardCaregiver','dashboardPatient'].forEach(id=>$(id).addEventListener('change',()=>{if($('dashboardStart').value&&$('dashboardEnd').value&&$('dashboardStart').value>$('dashboardEnd').value)return notice('A data inicial não pode ser posterior à final.');renderDashboard()}));
$('dashboardClear').addEventListener('click',()=>{ $('dashboardCaregiver').value='';$('dashboardPatient').value='';dashboardCurrentMonth()});

// Exporta apenas as linhas exibidas em "Detalhamento do período".
// A impressão pode ser salva como PDF pelo navegador; sem chamadas ao banco.
function exportDashboardDetailsPdf(){
 if(!isAdmin())return notice('Acesso restrito à administração.');
 const start=$('dashboardStart').value,end=$('dashboardEnd').value;
 if(start&&end&&start>end)return notice('A data inicial não pode ser posterior à final.');
 const caregiver=$('dashboardCaregiver').value,patient=$('dashboardPatient').value;
 const selectedPatient=patients.find(p=>p.id===patient)?.name||'Todos os pacientes';
 const rows=shifts.filter(s=>s.status!=='rejected'&&(!start||s.work_date>=start)&&(!end||s.work_date<=end)&&(!caregiver||s.caregiver_name===caregiver)&&(!patient||s.patient_id===patient)).sort((a,b)=>b.work_date.localeCompare(a.work_date));
 const dateBR=d=>d?d.split('-').reverse().join('/'):'—';
 const approved=rows.filter(s=>s.status==='approved');
 const approvedAmount=approved.reduce((n,s)=>n+total(s),0);
 const paidAmount=approved.reduce((n,s)=>n+paid(s.id),0);
 const balance=Math.max(0,approvedAmount-paidAmount);
 const body=rows.map(s=>`<tr><td>${esc(dateBR(s.work_date))}</td><td>${esc(s.caregiver_name||'')}</td><td>${esc(patients.find(p=>p.id===s.patient_id)?.name||'')}</td><td>${esc(s.environment||'')}</td><td>${esc(s.shift_hours)}h</td><td>${esc(statusLabel(s.status))}</td><td class="number">${s.status==='approved'?money(total(s)):'—'}</td><td class="number">${s.status==='approved'?money(paid(s.id)):'—'}</td><td class="number">${s.status==='approved'?money(Math.max(0,total(s)-paid(s.id))):'—'}</td></tr>`).join('');
 const title='CuidaGeri — Detalhamento do período';
 const report=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
 @page{size:A4 landscape;margin:13mm 12mm}*{box-sizing:border-box}body{font:11px Arial,Helvetica,sans-serif;color:#17324b;margin:0;background:#fff}header{border-bottom:3px solid #1e527e;padding-bottom:10px;margin-bottom:13px}header strong{font-size:19px;color:#174573}h1{font-size:17px;margin:9px 0 7px;color:#17324b}.meta{display:flex;flex-wrap:wrap;gap:8px 22px;color:#4e6577;margin:9px 0 14px}.summary{display:flex;gap:10px;margin-bottom:16px}.summary div{border:1px solid #d6e2ec;border-radius:6px;padding:9px 11px;flex:1}.summary small{display:block;color:#587086;margin-bottom:5px}.summary strong{font-size:14px}table{border-collapse:collapse;width:100%;font-size:9.5px}thead{display:table-header-group}th{background:#1d4e7b;color:white;text-align:left}th,td{padding:7px 5px;border-bottom:1px solid #dfe7ee;vertical-align:top}tr:nth-child(even) td{background:#f3f7fb}tr{break-inside:avoid;page-break-inside:avoid}.number{white-space:nowrap;text-align:right}th:nth-last-child(-n+3){text-align:right}.empty{padding:20px 0;color:#667}footer{font-size:9px;color:#63768b;margin-top:12px}.toolbar{margin-bottom:15px;background:#f2f6fa;padding:12px;border-radius:6px}.toolbar button{background:#1e527e;color:white;border:0;padding:10px 16px;border-radius:6px;cursor:pointer;font-weight:bold}.toolbar span{padding-left:10px;color:#52687e}@media print{.toolbar{display:none}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
 </style></head><body><div class="toolbar"><button onclick="window.print()">Imprimir / Salvar como PDF</button><span>Escolha "Salvar como PDF" no destino da impressão.</span></div><header><strong>CuidaGeri</strong><div>Gestão de cuidados, escalas e pagamentos</div></header><h1>Detalhamento do período</h1><div class="meta"><span><b>De:</b> ${esc(dateBR(start))}</span><span><b>Até:</b> ${esc(dateBR(end))}</span><span><b>Cuidadora:</b> ${esc(caregiver||'Todas as cuidadoras')}</span><span><b>Paciente:</b> ${esc(selectedPatient)}</span></div><section class="summary"><div><small>Plantões no detalhamento</small><strong>${rows.length}</strong></div><div><small>Valor aprovado</small><strong>${money(approvedAmount)}</strong></div><div><small>Pago</small><strong>${money(paidAmount)}</strong></div><div><small>Saldo</small><strong>${money(balance)}</strong></div></section>${rows.length?`<table><thead><tr><th>Data</th><th>Cuidadora</th><th>Paciente</th><th>Ambiente</th><th>Horas</th><th>Status</th><th>Aprovado</th><th>Pago</th><th>Saldo</th></tr></thead><tbody>${body}</tbody></table>`:'<p class="empty">Nenhum plantão para os filtros selecionados.</p>'}<footer>Relatório emitido a partir dos registros exibidos no CuidaGeri. Plantões rejeitados são mantidos somente no Histórico geral.</footer></body></html>`;
 const popup=window.open('','_blank');
 if(!popup)return notice('O navegador bloqueou a nova janela. Permita pop-ups para gerar o PDF.');
 popup.document.open();popup.document.write(report);popup.document.close();
 popup.focus();
}
$('dashboardExportPdf').addEventListener('click',exportDashboardDetailsPdf);

// Baixa um arquivo .xlsx com os mesmos filtros e linhas do PDF.
// A biblioteca SheetJS e carregada estaticamente no index.html; nao envia dados a terceiros.
function exportDashboardDetailsExcel(){
 if(!isAdmin())return notice('Acesso restrito à administração.');
 if(!window.XLSX)return notice('Não foi possível carregar o gerador de Excel. Verifique a conexão e atualize a página.');
 const start=$('dashboardStart').value,end=$('dashboardEnd').value;
 if(start&&end&&start>end)return notice('A data inicial não pode ser posterior à final.');
 const caregiver=$('dashboardCaregiver').value,patient=$('dashboardPatient').value;
 const patientName=patients.find(p=>p.id===patient)?.name||'Todos os pacientes';
 const rows=shifts.filter(s=>s.status!=='rejected'&&(!start||s.work_date>=start)&&(!end||s.work_date<=end)&&(!caregiver||s.caregiver_name===caregiver)&&(!patient||s.patient_id===patient)).sort((a,b)=>b.work_date.localeCompare(a.work_date));
 const dateBR=d=>d?d.split('-').reverse().join('/'):'—';
 const approved=rows.filter(s=>s.status==='approved');
 const approvedAmount=approved.reduce((n,s)=>n+total(s),0);
 const paidAmount=approved.reduce((n,s)=>n+paid(s.id),0);
 const balance=Math.max(0,approvedAmount-paidAmount);
 const details=rows.map(s=>[
   dateBR(s.work_date),s.caregiver_name||'',patients.find(p=>p.id===s.patient_id)?.name||'',
   s.environment||'',Number(s.shift_hours)||0,statusLabel(s.status),
   s.status==='approved'?total(s):null,
   s.status==='approved'?paid(s.id):null,
   s.status==='approved'?Math.max(0,total(s)-paid(s.id)):null
 ]);
 const XLSX=window.XLSX;
 const data=[
   ['CuidaGeri — Detalhamento do período'],
   ['De',dateBR(start),'Até',dateBR(end)],
   ['Cuidadora',caregiver||'Todas as cuidadoras','Paciente',patientName],
   ['Plantões',rows.length,'Valor aprovado',approvedAmount,'Pago',paidAmount,'Saldo',balance],
   [],
   ['Data','Cuidadora','Paciente','Ambiente','Horas','Status','Aprovado (R$)','Pago (R$)','Saldo (R$)'],
   ...details,
   [],
   ['TOTAL','','','','','',approvedAmount,paidAmount,balance]
 ];
 const ws=XLSX.utils.aoa_to_sheet(data);
 ws['!cols']=[{wch:15},{wch:26},{wch:23},{wch:16},{wch:10},{wch:15},{wch:19},{wch:17},{wch:19}];
 ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:8}}];
 const currency='#,##0.00;[Red](#,##0.00);–';
 for(let r=6;r<6+details.length;r++){
   for(const c of [6,7,8]){
     const cell=ws[XLSX.utils.encode_cell({r,c})];
     if(cell&&cell.t==='n')cell.z=currency;
   }
 }
 for(const c of [3,5,7]){
   const cell=ws[XLSX.utils.encode_cell({r:3,c})];
   if(cell&&cell.t==='n')cell.z=currency;
 }
 const lastRow=8+details.length;
 for(const c of [6,7,8]){
   const cell=ws[XLSX.utils.encode_cell({r:lastRow,c})];
   if(cell&&cell.t==='n')cell.z=currency;
 }
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,ws,'Detalhamento');
 const filename=`CuidaGeri_Detalhamento_${start||'inicio'}_a_${end||'fim'}.xlsx`;
 XLSX.writeFile(wb,filename,{bookType:'xlsx',compression:true});
}
$('dashboardExportExcel').addEventListener('click',()=>{try{exportDashboardDetailsExcel()}catch(e){fail(e)}});



// Instalação PWA: o navegador decide quando permite apresentar o convite.
let pendingInstallPrompt=null;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();pendingInstallPrompt=event;});
window.addEventListener('appinstalled',()=>{pendingInstallPrompt=null;notice('CuidaGeri instalado na tela inicial.');});
function showInstallHelp(){
 const ios=/iPad|iPhone|iPod/.test(navigator.userAgent);
 const android=/Android/i.test(navigator.userAgent);
 const msg=ios
 ? 'No iPhone, abra o CuidaGeri no Safari, toque no botão Compartilhar (quadrado com seta para cima), escolha “Adicionar à Tela de Início” e confirme. Se estiver no Chrome, use “Abrir no Safari” primeiro.'
 :android
 ? 'No Android, abra no Chrome ou Edge, toque no menu ⋮ e escolha “Instalar aplicativo” ou “Adicionar à tela inicial”. Confirme para criar o ícone.'
 : 'No computador, use o botão de instalação na barra do navegador, se disponível. No celular, abra este endereço no Chrome (Android) ou Safari (iPhone) e adicione à tela inicial.';
 $('installHelpText').textContent=msg;$('installHelp').hidden=false;
}
for(const btn of document.querySelectorAll('.installApp'))btn.addEventListener('click',async()=>{
 if(window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true){notice('O CuidaGeri já está aberto como aplicativo.');return;}
 if(pendingInstallPrompt){const p=pendingInstallPrompt;pendingInstallPrompt=null;await p.prompt();return;}
 showInstallHelp();
});
$('closeInstallHelp').addEventListener('click',()=>{$('installHelp').hidden=true});
$('installHelp').addEventListener('click',e=>{if(e.target===$('installHelp'))$('installHelp').hidden=true});
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(()=>{}));}





// Relatório de pagamentos efetivamente registrados, por competência dos serviços.
function financePaymentRows(month,person){
 const byId=new Map(shifts.map(s=>[s.id,s]));
 const rows=[];
 const nameFor=b=>profiles.find(p=>p.id===b.caregiver_id)?.display_name||shifts.find(s=>s.caregiver_id===b.caregiver_id&&s.organization_id===b.organization_id)?.caregiver_name||b.caregiver_id;
 for(const p of payments){
  const s=byId.get(p.shift_id);
  if(!s||s.work_date?.slice(0,7)!==month|| (person&&financeKey(s)!==person))continue;
  rows.push({date:p.paid_on,name:s.caregiver_name,org:s.organization_id,kind:caregiverTypeLabel(s.caregiver_type),detail:`Plantão ${s.work_date.split('-').reverse().join('/')} · ${s.shift_hours}h · ${patients.find(x=>x.id===s.patient_id)?.name||'Paciente não identificado'}`,reference:p.reference,amount:p.amount,key:financeKey(s)});
 }
 for(const b of benefits){
  const key=JSON.stringify([b.organization_id,b.caregiver_id]);
  if(!b.paid_on||b.month_start?.slice(0,7)!==month||(person&&key!==person))continue;
  rows.push({date:b.paid_on,name:nameFor(b),org:b.organization_id,kind:'Valor adicional',detail:b.description,reference:b.reference,amount:b.amount,key});
 }
 return rows.sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.name).localeCompare(String(b.name),'pt-BR'));
}
// PDF financeiro nativo: sem janela de impressao, sem enviar dados ao CDN.
function downloadFinancePdf(html,filename){
 const Pdf=window.jspdf?.jsPDF;
 if(!Pdf)throw Error('Biblioteca PDF indisponível. Verifique a conexão e atualize a página.');
 const doc=new Pdf({orientation:'landscape',unit:'mm',format:'a4'});
 if(typeof doc.autoTable!=='function')throw Error('Biblioteca de tabelas PDF indisponível. Atualize a página.');
 const root=new DOMParser().parseFromString(html,'text/html');
 const width=doc.internal.pageSize.getWidth(),height=doc.internal.pageSize.getHeight(),margin=12,usable=width-2*margin;
 const navy=[29,78,123],ink=[23,50,75];let y=14;
 const txt=e=>(e?.textContent||'').trim().replace(/\s+/g,' ');
 const write=(value,size=10,bold=false)=>{doc.setFont('helvetica',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(...ink);const lines=doc.splitTextToSize(value,usable);const h=size*0.3528*1.2;if(y+lines.length*h>height-15){doc.addPage();y=14;}doc.text(lines,margin,y);y+=lines.length*h+2;};
 write('CuidaGeri',12,true);write(txt(root.querySelector('h1')),18,true);
 const meta=root.querySelector('header p');if(meta)write(meta.innerHTML.replace(/<br\s*\/?\s*>/gi,' | ').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&'),10);
 doc.setDrawColor(...navy);doc.setLineWidth(0.6);doc.line(margin,y, width-margin,y);y+=6;
 const cards=[...root.querySelectorAll('.totals > div')];if(cards.length){const w=(usable-4*(cards.length-1))/cards.length;cards.forEach((e,i)=>{const x=margin+i*(w+4);doc.setDrawColor(214,226,236);doc.rect(x,y,w,19);doc.setFont('helvetica','normal');doc.setFontSize(9);doc.text(txt(e.firstChild),x+3,y+6);doc.setFont('helvetica','bold');doc.setFontSize(15);doc.text(txt(e.querySelector('strong')),x+3,y+14);});y+=25;}
 const tables=[...root.querySelectorAll('table')];
 for(const table of tables){
  const heading=table.previousElementSibling;const title=heading?.tagName==='H2'?txt(heading):'';
  if(y+25>height-15){doc.addPage();y=14;}
  if(title)write(title,12,true);
  const n=table.tHead.rows[0].cells.length;
  const widths=n===11?[9,15,12,8,8,8,8,8,8,8,8]:n===5?[34,15,17,17,17]:n===6?[13,19,12,25,19,12]:[73,27];
  const weights=widths.length===n?widths:Array(n).fill(1),sum=weights.reduce((a,b)=>a+b,0),cols={};
  weights.forEach((v,i)=>cols[i]={cellWidth:usable*v/sum,halign:(n===11&&i>=3)||(n===5&&i>=2)||(n===6&&i===5)||(n===2&&i===1)?'right':n===5&&i===1?'center':'left'});
  const rows=section=>section?[...section.rows].map(row=>[...row.cells].map(c=>({content:txt(c),colSpan:c.colSpan,styles:c.colSpan>1?{halign:'left'}:{}}))):[];
  const head=rows(table.tHead),body=[...table.tBodies].flatMap(rows),foot=rows(table.tFoot);
  // Subtotais entram no fim do corpo, uma unica vez, mesmo em tabelas multipagina.
  foot.forEach(row=>body.push(row.map(c=>({...c,styles:{...c.styles,fontStyle:'bold',fillColor:[230,239,248]}}))));
  doc.autoTable({head,body,startY:y,margin:{top:14,bottom:15,left:margin,right:margin},tableWidth:usable,showHead:'everyPage',rowPageBreak:'avoid',theme:'striped',styles:{font:'helvetica',fontSize:n===11?8:9,cellPadding:1.7,overflow:'linebreak',valign:'middle',textColor:ink,lineWidth:0.1,lineColor:[223,231,238]},headStyles:{fillColor:navy,textColor:255,fontStyle:'bold'},alternateRowStyles:{fillColor:[243,247,251]},columnStyles:cols,didParseCell(data){if(data.section==='head')data.cell.styles.halign=cols[data.column.index].halign;}});
  y=doc.lastAutoTable.finalY+7;
 }
 if(!tables.length)write('Nenhum registro para os filtros selecionados.');
 const footer=txt(root.querySelector('footer'));if(footer)write(footer,9);
 const pages=doc.getNumberOfPages();for(let i=1;i<=pages;i++){doc.setPage(i);doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(82,104,126);doc.text('CuidaGeri | '+i+' / '+pages,width-margin,height-7,{align:'right'});}
 doc.save(filename);
}

function exportFinancePaymentsPdf(){
 if(!isAdmin())return notice('Acesso exclusivo da administração.');
 const month=$('financeMonth').value,person=$('financeCaregiver').value;
 if(!/^\d{4}-\d{2}$/.test(month))return notice('Selecione uma competência.');
 const rows=financePaymentRows(month,person);
 const missing=payments.filter(p=>!shifts.some(s=>s.id===p.shift_id)).length;
 const groups=new Map();for(const r of rows){if(!groups.has(r.key))groups.set(r.key,{name:r.name,org:r.org,amount:0});groups.get(r.key).amount+=cents(r.amount);}
 const sum=rows.reduce((a,r)=>a+cents(r.amount),0)/100;
 const extra=rows.filter(r=>r.kind==='Valor adicional').reduce((a,r)=>a+cents(r.amount),0)/100;
 const dateBR=d=>d?String(d).split('-').reverse().join('/'):'—';
 const selected=$('financeCaregiver').selectedOptions[0]?.textContent||'Todas as cuidadoras';
 const body=rows.map(r=>`<tr><td>${esc(dateBR(r.date))}</td><td>${esc(r.name)}</td><td>${esc(r.kind)}</td><td>${esc(r.detail)}</td><td class="ref">${esc(r.reference||'—')}</td><td class="num">${money(r.amount)}</td></tr>`).join('');
 const summary=[...groups.values()].sort((a,b)=>String(a.name).localeCompare(String(b.name),'pt-BR')).map(r=>`<tr><td>${esc(r.name)}</td><td class="num">${money(r.amount/100)}</td></tr>`).join('');
 const report=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>CuidaGeri — Pagamentos ${esc(month)}</title><style>@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#17324b;margin:0}header{border-bottom:3px solid #1e527e;padding:10px 0}h1{font-size:19px}h2{font-size:14px;margin:18px 0 8px}p{line-height:1.5}.totals{display:flex;gap:12px;margin:12px 0}.totals div{border:1px solid #d6e2ec;padding:12px;flex:1}.totals strong{display:block;font-size:18px;margin-top:5px}table{border-collapse:collapse;width:100%;table-layout:auto}thead{display:table-header-group}th{background:#1d4e7b;color:white;text-align:left}th,td{padding:7px;border-bottom:1px solid #dfe7ee;vertical-align:top}tr{break-inside:avoid;page-break-inside:avoid}tr:nth-child(even) td{background:#f3f7fb}.num{text-align:right;white-space:nowrap}.ref{max-width:230px;overflow-wrap:anywhere}button{background:#1e527e;color:white;border:0;padding:10px 16px;border-radius:6px;cursor:pointer}.toolbar{padding:12px 0}footer{margin-top:15px;color:#52687e}@media print{.toolbar{display:none}body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body><div class="toolbar"><button onclick="window.print()">Imprimir / Salvar como PDF</button> Escolha Salvar como PDF no destino da impressão.</div><header><strong>CuidaGeri</strong><h1>Relatório de pagamentos registrados</h1><p>Competência: ${esc(financeMonthLabel(month))} · Cuidadora: ${esc(selected)}<br>Emitido em ${esc(new Date().toLocaleString('pt-BR'))}</p></header><div class="totals"><div>Plantões pagos<strong>${money(sum-extra)}</strong></div><div>Valores adicionais pagos<strong>${money(extra)}</strong></div><div>Total pago<strong>${money(sum)}</strong></div></div><h2>Total por cuidadora</h2>${rows.length?`<table><thead><tr><th>Cuidadora</th><th class="num">Total pago</th></tr></thead><tbody>${summary}</tbody></table>`:'<p>Nenhum pagamento registrado para os filtros.</p>'}<h2>Discriminação dos pagamentos</h2>${rows.length?`<table><thead><tr><th>Data do pagamento</th><th>Cuidadora</th><th>Modalidade</th><th>Descrição</th><th>Referência / comprovante</th><th class="num">Valor pago</th></tr></thead><tbody>${body}</tbody></table>`:''}<footer>Inclui pagamentos registrados para a competência selecionada, mesmo quando efetuados em outro mês. Parcelas de uma mesma transferência acumulada podem aparecer em várias linhas com a mesma referência; o total soma cada parcela apenas uma vez. Não é comprovante bancário.${missing?` Atenção: ${missing} pagamento(s) carregado(s) sem plantão correspondente não puderam ser classificados por competência.`:''}</footer></body></html>`;
 downloadFinancePdf(report,`CuidaGeri_pagamentos_${month}.pdf`);
}
$('exportPaymentsPdf').addEventListener('click',()=>{try{exportFinancePaymentsPdf()}catch(e){fail(e)}});

// Administrative entries: no login or password for manual caregivers.
let manualPeople=[];
async function loadManualPeople(){
 if(!isAdmin())throw Error('Acesso exclusivo da administração.');
 const {data,error}=await db.from('care_manual_caregivers').select('id,organization_id,display_name').order('display_name');if(error)throw error;manualPeople=data||[];
 const p=patients.find(x=>x.id===$('manualPatient').value);const o=p?.organization_id;
 const people=[...manualPeople.filter(x=>x.organization_id===o).map(x=>({...x,label:x.display_name+' (sem acesso)'})),...profiles.filter(x=>x.role==='caregiver'&&x.approved&&!x.access_removed_at).map(x=>({...x,label:x.display_name+' (conta vinculada)'}))];
 const old=$('manualPerson').value;$('manualPerson').innerHTML='<option value="">Selecione</option>'+people.map(x=>`<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('');if(people.some(x=>x.id===old))$('manualPerson').value=old;
}
$('manualOpen').addEventListener('click',working(async()=>{
 if(!isAdmin())return;const box=$('manualPanel');box.hidden=!box.hidden;if(box.hidden)return;
 $('manualPatient').innerHTML=patients.filter(p=>p.organization_id).map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
 $('manualMonth').value=$('financeMonth').value;renderManualDates();await loadManualPeople();
}));
$('manualPatient').addEventListener('change',working(loadManualPeople));
$('manualCreate').addEventListener('click',working(async()=>{
 const p=patients.find(x=>x.id===$('manualPatient').value);if(!p?.organization_id)throw Error('Selecione um paciente.');
 const name=prompt('Nome da cuidadora sem acesso ao aplicativo:');if(name===null||!name.trim())return;
 const b=$('manualCreate');b.disabled=true;try{const {data,error}=await db.rpc('cg_create_manual_caregiver',{o:p.organization_id,n:name.trim()});if(error)throw error;await loadManualPeople();$('manualPerson').value=data;notice('Cadastro administrativo criado, sem conta de acesso.');}finally{b.disabled=false;}
}));
function renderManualDates(){const m=$('manualMonth').value;if(!/^\d{4}-\d{2}$/.test(m))return;$('manualDates').innerHTML='';const last=new Date(Number(m.slice(0,4)),Number(m.slice(5)),0).getDate();const today=new Date().toLocaleDateString('sv-SE');for(let i=1;i<=last;i++){const date=m+'-'+String(i).padStart(2,'0');const weekday=new Date(date+'T12:00:00').getDay();const label=document.createElement('label');label.style.cssText='display:flex;align-items:center;gap:6px';label.innerHTML=`<input type="checkbox" value="${date}" data-weekday="${weekday}" ${date>today?'disabled':''} style="width:auto">${i}/${m.slice(5)} · ${['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'][weekday]}`;$('manualDates').append(label);}manualPreview();}
function selectedManualDates(){return [...$('manualDates').querySelectorAll('input:checked:not(:disabled)')].map(x=>x.value);}
function manualPreview(){$('manualTotal').textContent=selectedManualDates().length+' plantão(ões) · '+money(selectedManualDates().length*Number($('manualRate').value||0));}
$('manualMonth').addEventListener('change',renderManualDates);$('manualDates').addEventListener('change',manualPreview);$('manualRate').addEventListener('input',manualPreview);
$('manualWeekends').addEventListener('click',()=>{$('manualDates').querySelectorAll('input:not(:disabled)').forEach(x=>x.checked=['0','6'].includes(x.dataset.weekday));manualPreview();});
$('manualForm').addEventListener('submit',working(async()=>{
 if(!isAdmin())return;const p=patients.find(x=>x.id===$('manualPatient').value),c=$('manualPerson').value,days=selectedManualDates(),rate=Number($('manualRate').value),hours=Number($('manualHours').value);if(!p?.organization_id||!c||!days.length||!Number.isFinite(rate)||rate<0)throw Error('Preencha cuidadora, paciente, datas e valor.');
 if(!confirm('Confirma que os '+days.length+' plantões foram trabalhados? Total previsto '+money(days.length*rate)+'. Datas já lançadas serão ignoradas.'))return;
 const b=$('manualSave');b.disabled=true;try{const {data,error}=await db.rpc('cg_admin_batch_shifts',{o:p.organization_id,c,patient:p.id,days,hours,rate,mode:$('manualMode').value,env:$('manualEnv').value});if(error)throw error;$('financeMonth').value=$('manualMonth').value;$('financeCaregiver').value='';await refresh();notice(data+' plantão(ões) incluído(s); '+(days.length-data)+' já existente(s).');}finally{b.disabled=false;}
}));

// Relatorio de saldos em aberto, separado dos pagamentos realizados.
function pendingFinanceData(month,person){
 const groups=new Map();
 const get=(key,name)=>{if(!groups.has(key))groups.set(key,{key,name,rows:[],due:0,paid:0,balance:0,count:0});return groups.get(key);};
 const add=(g,r)=>{g.rows.push(r);g.due+=r.due;g.paid+=r.paid;g.balance+=r.balance;if(r.shift)g.count++;};
 const all=shifts.filter(s=>s.work_date?.slice(0,7)===month&&(!person||financeKey(s)===person));
 for(const s of all.filter(s=>s.status==='approved').sort((a,b)=>a.work_date.localeCompare(b.work_date))){
  const due=cents(total(s)),received=cents(paid(s.id)),balance=due-received;if(balance<=0)continue;
  add(get(financeKey(s),s.caregiver_name),{shift:true,date:s.work_date,detail:`${patients.find(p=>p.id===s.patient_id)?.name||'Paciente não identificado'} · ${s.environment||'Local não informado'}`,mode:caregiverTypeLabel(s.caregiver_type),hours:s.shift_hours,kind:s.shift_kind,rate:cents(s.rate),transport:cents(s.transport),meals:cents(s.meals),other:cents(s.other_costs),due,paid:received,balance});
 }
 for(const b of benefits){const key=JSON.stringify([b.organization_id,b.caregiver_id]);if(b.month_start!==month+'-01'||(person&&key!==person))continue;
  const due=cents(benefitDue(b)),received=cents(benefitPaid(b));if(due<=received)continue;
  const name=shifts.find(s=>financeKey(s)===key)?.caregiver_name||profiles.find(p=>p.id===b.caregiver_id)?.display_name||'Cuidadora não identificada';
  add(get(key,name),{shift:false,date:'',detail:b.description||'Valor adicional mensal',mode:'Adicional mensal',due,paid:received,balance:due-received});
 }
 return {groups:[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')),pending:all.filter(s=>s.status==='pending').length};
}
function pendingFinanceHtml(month,selected,data){
 const {groups,pending}=data;const fmt=c=>money(c/100), sum=k=>groups.reduce((a,g)=>a+g[k],0), dateBR=d=>d?d.split('-').reverse().join('/'):'—';
 const cell=c=>`<td class="num">${fmt(c)}</td>`;
 const summary=groups.map((g,i)=>`<tr><td>${i+1}. ${esc(g.name)}</td><td>${g.count}</td>${cell(g.due)}${cell(g.paid)}${cell(g.balance)}</tr>`).join('');
 const detail=groups.map((g,i)=>`<section><h2>${i+1}. ${esc(g.name)}</h2><table class="detail-table"><colgroup><col style="width:9%"><col style="width:15%"><col style="width:12%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"></colgroup><thead><tr><th>Data</th><th>Paciente / descrição</th><th>Modalidade / jornada</th><th>Diária</th><th>Transp.</th><th>Alim.</th><th>Outros</th><th>Adicional mensal</th><th>Devido</th><th>Pago</th><th>Saldo</th></tr></thead><tbody>${g.rows.map(r=>`<tr><td>${esc(dateBR(r.date))}</td><td>${esc(r.detail)}</td><td>${esc(r.mode)}${r.shift?' · '+esc(r.hours)+'h'+(r.kind&&r.kind!=='Normal'?' · '+esc(r.kind):''):''}</td>${r.shift?cell(r.rate)+cell(r.transport)+cell(r.meals)+cell(r.other)+'<td>—</td>':'<td>—</td>'.repeat(4)+cell(r.due)}${cell(r.due)}${cell(r.paid)}${cell(r.balance)}</tr>`).join('')}</tbody><tfoot><tr><th colspan="8">Total a pagar — ${esc(g.name)}</th>${cell(g.due)}${cell(g.paid)}${cell(g.balance)}</tr></tfoot></table></section>`).join('');
 return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>CuidaGeri — Relatório geral a pagar ${esc(month)}</title><style>@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#17324b;margin:0}header{border-bottom:3px solid #1e527e;padding:10px 0}h1{font-size:20px}h2{font-size:14px;margin:18px 0 8px;break-after:avoid}p{line-height:1.5}.totals{display:flex;gap:12px;margin:12px 0}.totals div{border:1px solid #d6e2ec;padding:12px;flex:1}.totals strong{display:block;font-size:18px;margin-top:5px}table{border-collapse:collapse;width:100%;font-size:10px;table-layout:fixed}thead{display:table-header-group}tfoot{display:table-row-group}th{background:#1d4e7b;color:white;text-align:left}th,td{padding:5px;border-bottom:1px solid #dfe7ee;vertical-align:middle;overflow-wrap:break-word}tr{break-inside:avoid}tr:nth-child(even) td{background:#f3f7fb}tfoot td{font-weight:bold;background:#e6eff8}.num{text-align:right;white-space:nowrap}.detail-table thead th:nth-child(n+4),.summary-table thead th:nth-child(n+3){text-align:right}.summary-table th:nth-child(2),.summary-table td:nth-child(2){text-align:center}.detail-table tbody td:nth-child(n+4){text-align:right}.detail-table th,.detail-table td{padding:5px 4px}.detail-table thead th{font-size:9px}.detail-table tfoot tr{break-inside:avoid}button{background:#1e527e;color:white;border:0;padding:10px 16px;border-radius:6px;cursor:pointer}.toolbar{padding:12px 0}footer{margin-top:15px;color:#52687e}@media print{.toolbar{display:none}body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body><div class="toolbar"><button onclick="window.print()">Imprimir / Salvar como PDF</button> Escolha Salvar como PDF no destino da impressão.</div><header><strong>CuidaGeri</strong><h1>Relatório geral de plantões e valores a pagar</h1><p>Competência: ${esc(financeMonthLabel(month))} · ${esc(selected)}<br>Emitido em ${esc(new Date().toLocaleString('pt-BR'))}</p></header><div class="totals"><div>Plantões com saldo<strong>${sum('count')}</strong></div><div>Cuidadoras com saldo (por organização)<strong>${groups.length}</strong></div><div>Total a pagar<strong>${fmt(sum('balance'))}</strong></div></div><h2>Resumo para pagamento</h2>${groups.length?`<table class="summary-table"><colgroup><col style="width:34%"><col style="width:15%"><col style="width:17%"><col style="width:17%"><col style="width:17%"></colgroup><thead><tr><th>Cuidadora</th><th>Plantões em aberto</th><th>Devido nestes itens</th><th>Já pago nestes itens</th><th>Saldo a pagar</th></tr></thead><tbody>${summary}</tbody><tfoot><tr><th>Total geral</th><td>${sum('count')}</td>${cell(sum('due'))}${cell(sum('paid'))}${cell(sum('balance'))}</tr></tfoot></table>${detail}`:'<p>Nenhum saldo pendente para os filtros selecionados.</p>'}<footer>Somente plantões aprovados com saldo positivo e valores adicionais mensais não quitados. Pagamentos parciais já registrados são descontados, independentemente da data do pagamento. Plantões quitados ou rejeitados não integram este relatório. ${pending} plantão(ões) aguardando aprovação no período, excluídos do valor a pagar. Relatório de saldos registrados no sistema, não comprovante bancário.</footer></body></html>`;
}
$('exportPendingPdf').addEventListener('click',async()=>{
 if(!isAdmin())return notice('Acesso exclusivo da administração.');
 const month=$('financeMonth').value,person=$('financeCaregiver').value,selected=$('financeCaregiver').selectedOptions[0]?.textContent||'Todas as cuidadoras';
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return notice('Selecione uma competência.');
 const button=$('exportPendingPdf');button.disabled=true;
 try{await refresh();if(!isAdmin())throw Error('Acesso indisponível.');const report=pendingFinanceHtml(month,selected,pendingFinanceData(month,person));downloadFinancePdf(report,`CuidaGeri_a_pagar_${month}.pdf`);}catch(e){fail(e);}finally{button.disabled=false;}
});
