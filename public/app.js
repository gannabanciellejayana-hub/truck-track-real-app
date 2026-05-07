const state = { token: localStorage.getItem('tt_token') || '', user: null, company: null, plans: {} };
const fmt = n => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const $ = s => document.querySelector(s);
const api = async (url, options = {}) => {
  const headers = options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
};
const formDataObj = form => Object.fromEntries(new FormData(form).entries());
function badge(v){ return `<span class="badge ${String(v||'').toLowerCase().replaceAll(' ','-')}">${v||''}</span>`; }
function table(headers, rows){
  if(!rows.length) return '<p class="msg">No records yet.</p>';
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function setView(loggedIn){ $('#loginView').classList.toggle('hidden', loggedIn); $('#appView').classList.toggle('hidden', !loggedIn); }
function tabsForRole(role){
  if(role === 'superadmin') return [['dashboard','Dashboard'],['superadmin','Super Admin']];
  if(role === 'owner') return [['dashboard','Dashboard'],['subscription','Subscription'],['users','Users'],['trucks','Trucks'],['loads','Load Monitoring'],['reports','Reports']];
  if(role === 'staff') return [['dashboard','Dashboard'],['loads','Load Monitoring'],['reports','Reports']];
  return [['dashboard','Dashboard'],['loads','Load Monitoring']];
}
function renderTabs(){
  const tabs = tabsForRole(state.user.role);
  $('#navTabs').innerHTML = tabs.map(([id,label],i)=>`<button class="${i===0?'active':''}" data-tab="${id}">${label}</button>`).join('');
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.getElementById(tabs[0][0]).classList.add('active');
  document.querySelectorAll('#navTabs button').forEach(btn => btn.onclick = () => {
    document.querySelectorAll('#navTabs button').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
}
async function loadMe(){
  const me = await api('/api/me');
  state.user = me.user; state.company = me.company;
  $('#userInfo').textContent = `${state.user.name} • ${state.user.role}${state.company ? ' • ' + state.company.name : ''}`;
  renderTabs();
  renderSubscriptionBanner();
  await refreshAll();
}
function renderSubscriptionBanner(){
  const b = $('#subscriptionBanner');
  if(!state.company){ b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  const end = state.company.status === 'trial' ? state.company.trial_ends_at : state.company.subscription_ends_at;
  b.innerHTML = `<b>Subscription status:</b> ${badge(state.company.status)} Plan: <b>${state.company.plan}</b><br>Valid until: <b>${end ? new Date(end).toLocaleDateString() : 'Not set'}</b>`;
}
async function refreshAll(){
  await loadDashboard().catch(showError);
  if(state.user.role === 'superadmin'){ await loadCompanies(); await loadPayments(); }
  if(state.user.role !== 'superadmin'){
    await loadPlans(); await loadEmployees(); await loadTrucks(); await loadLoads();
    if(['owner','staff'].includes(state.user.role)) await loadReports();
    if(state.user.role === 'owner') await loadUsers();
  }
}
async function loadDashboard(){
  if(state.user.role === 'superadmin'){
    $('#mLoads').textContent='—'; $('#mIncome').textContent='Super'; $('#mExpenses').textContent='Admin'; $('#mProfit').textContent='Panel'; $('#mReceivables').textContent='—'; return;
  }
  const d = await api('/api/dashboard');
  $('#mLoads').textContent = d.totalLoads;
  $('#mIncome').textContent = fmt(d.totalIncome);
  $('#mExpenses').textContent = fmt(d.totalExpenses);
  $('#mProfit').textContent = fmt(d.netProfit);
  $('#mReceivables').textContent = fmt(d.receivables);
}
async function loadCompanies(){
  const rows = await api('/api/superadmin/companies');
  $('#companiesTable').innerHTML = table(['Company','Email','Status','Plan','Trial Ends','Sub Ends','Actions'], rows.map(c=>`<tr><td>${c.name}</td><td>${c.email}</td><td>${badge(c.status)}</td><td>${c.plan}</td><td>${c.trial_ends_at?new Date(c.trial_ends_at).toLocaleDateString():''}</td><td>${c.subscription_ends_at?new Date(c.subscription_ends_at).toLocaleDateString():''}</td><td><div class="actions"><button onclick="deleteCompany(${c.id})" class="danger">Delete</button></div></td></tr>`));
}
async function deleteCompany(id){ if(confirm('Delete this company and all data?')){ await api(`/api/superadmin/companies/${id}`,{method:'DELETE'}); await loadCompanies(); } }
async function loadPayments(){
  const rows = await api('/api/superadmin/payments');
  $('#paymentsTable').innerHTML = table(['Company','Plan','Amount','Method','Reference','Proof','Status','Action'], rows.map(p=>`<tr><td>${p.company_name}</td><td>${p.plan}</td><td>${fmt(p.amount)}</td><td>${p.method}</td><td>${p.reference_no||''}</td><td>${p.proof_file?`<a href="${p.proof_file}" target="_blank">Open</a>`:''}</td><td>${badge(p.status)}</td><td>${p.status==='pending'?`<button class="success" onclick="verifyPayment(${p.id})">Verify</button>`:'—'}</td></tr>`));
}
async function verifyPayment(id){ await api(`/api/superadmin/payments/${id}/verify`,{method:'POST'}); await loadPayments(); await loadCompanies(); }
async function loadPlans(){
  state.plans = await api('/api/plans');
  $('#plans').innerHTML = Object.entries(state.plans).map(([k,p])=>`<div class="plan"><h3>${p.label}</h3><b>${fmt(p.amount)}</b><p>${p.months} month(s) access</p><button onclick="paymongo('${k}')">Pay Online</button></div>`).join('');
}
async function loadUsers(){
  const rows = await api('/api/users');
  $('#usersTable').innerHTML = table(['Name','Email','Role','Active'], rows.map(u=>`<tr><td>${u.name}</td><td>${u.email}</td><td>${u.role}</td><td>${u.is_active?'Yes':'No'}</td></tr>`));
}
async function loadEmployees(){
  const rows = await api('/api/employees');
  window.employeesCache = rows;
  $('#loadDriver').innerHTML = '<option value="">Driver</option>' + rows.filter(e=>e.role==='driver').map(e=>`<option value="${e.id}">${e.name}</option>`).join('');
  $('#loadPorter').innerHTML = '<option value="">Porter</option>' + rows.filter(e=>e.role==='porter').map(e=>`<option value="${e.id}">${e.name}</option>`).join('');
}
async function loadTrucks(){
  const rows = await api('/api/trucks');
  $('#loadTruck').innerHTML = '<option value="">Truck</option>' + rows.map(t=>`<option value="${t.id}">${t.plate_no} ${t.truck_name||''}</option>`).join('');
  $('#trucksTable').innerHTML = table(['Plate','Name','Capacity','Status'], rows.map(t=>`<tr><td>${t.plate_no}</td><td>${t.truck_name||''}</td><td>${t.capacity||''}</td><td>${badge(t.status)}</td></tr>`));
}
async function loadLoads(){
  const rows = await api('/api/loads');
  const canUpdate = ['owner','staff','driver','porter'].includes(state.user.role);
  $('#loadsTable').innerHTML = table(['Date','Customer','Material','Truck','Driver','Porter','Qty','Total','Paid','Status','Payment','Action'], rows.map(l=>`<tr><td>${l.load_date}</td><td>${l.customer_name}</td><td>${l.material}</td><td>${l.plate_no||''}</td><td>${l.driver_name||''}</td><td>${l.porter_name||''}</td><td>${l.quantity}</td><td>${fmt(l.total_amount)}</td><td>${fmt(l.amount_paid)}</td><td>${badge(l.status)}</td><td>${badge(l.payment_status)}</td><td>${canUpdate?`<button onclick="markDelivered(${l.id})" class="success">Delivered</button>`:'—'}</td></tr>`));
  document.querySelectorAll('.owner-staff-only').forEach(el => el.classList.toggle('hidden', !['owner','staff'].includes(state.user.role)));
}
async function markDelivered(id){ await api(`/api/loads/${id}/status`,{method:'PUT',body:JSON.stringify({status:'Delivered'})}); await loadLoads(); await loadDashboard(); }
async function loadReports(){
  const rows = await api('/api/reports/monthly');
  $('#reportsTable').innerHTML = table(['Month','Loads','Income','Expenses','Profit'], rows.map(r=>`<tr><td>${r.month}</td><td>${r.loads}</td><td>${fmt(r.income)}</td><td>${fmt(r.expenses)}</td><td>${fmt(r.profit)}</td></tr>`));
}
function showError(e){ console.error(e); alert(e.message); }
$('#loginForm').onsubmit = async e => {
  e.preventDefault(); $('#loginMsg').textContent = '';
  try{
    const data = await api('/api/auth/login',{method:'POST',body:JSON.stringify({email:$('#loginEmail').value,password:$('#loginPassword').value})});
    state.token = data.token; localStorage.setItem('tt_token', state.token); setView(true); await loadMe();
  }catch(err){ $('#loginMsg').textContent = err.message; }
};
$('#logoutBtn').onclick = () => { localStorage.removeItem('tt_token'); location.reload(); };
$('#companyForm').onsubmit = async e => { e.preventDefault(); try{ await api('/api/superadmin/companies',{method:'POST',body:JSON.stringify(formDataObj(e.target))}); e.target.reset(); await loadCompanies(); }catch(err){showError(err);} };
$('#userForm').onsubmit = async e => { e.preventDefault(); try{ await api('/api/users',{method:'POST',body:JSON.stringify(formDataObj(e.target))}); e.target.reset(); await loadUsers(); await loadEmployees(); }catch(err){showError(err);} };
$('#truckForm').onsubmit = async e => { e.preventDefault(); try{ await api('/api/trucks',{method:'POST',body:JSON.stringify(formDataObj(e.target))}); e.target.reset(); await loadTrucks(); }catch(err){showError(err);} };
$('#loadForm').onsubmit = async e => { e.preventDefault(); try{ await api('/api/loads',{method:'POST',body:JSON.stringify(formDataObj(e.target))}); e.target.reset(); e.target.load_date.value = new Date().toISOString().slice(0,10); await loadLoads(); await loadDashboard(); }catch(err){showError(err);} };
$('#manualPaymentForm').onsubmit = async e => { e.preventDefault(); try{ const data = await api('/api/company/payments/manual',{method:'POST',body:new FormData(e.target)}); $('#subscriptionMsg').textContent = data.message; e.target.reset(); }catch(err){ $('#subscriptionMsg').textContent = err.message; } };
$('#paymongoBtn').onclick = () => paymongo($('#manualPaymentForm [name="plan"]').value);
async function paymongo(plan){
  try{ const data = await api('/api/company/payments/paymongo-checkout',{method:'POST',body:JSON.stringify({plan})}); window.location.href = data.checkout_url; }
  catch(err){ $('#subscriptionMsg').textContent = err.message; }
}
window.paymongo = paymongo; window.verifyPayment = verifyPayment; window.deleteCompany = deleteCompany; window.markDelivered = markDelivered;
(async function boot(){ if(state.token){ try{ setView(true); await loadMe(); } catch(e){ localStorage.removeItem('tt_token'); setView(false); } } })();
