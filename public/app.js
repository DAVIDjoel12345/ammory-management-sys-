const $ = selector => document.querySelector(selector);
const sections = {
  overview: 'Overview', assets: 'Armoury records', verification: 'Biometric verification',
  signouts: 'Sign-out register', returns: 'Return records', reconciliation: 'Reconciliation',
  personnel: 'Personnel', reports: 'Reports', audit: 'Audit logs',
};
const paths = [
  'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  'M3 7h18v14H3zM5 7V3h14v4M9 12h6',
  'M4 11V8a8 8 0 0 1 16 0v4M7 18c2-3 2-6 2-9a3 3 0 0 1 6 0c0 5-1 8-3 12M5 14v1M18 13l-1 5M12 10v3',
  'M4 4h10v16H4zM10 12h11m-4-4 4 4-4 4',
  'M20 4H10v16h10zM14 12H3m4-4-4 4 4 4',
  'M4 5h16v14H4zM8 12l3 3 5-6',
  'M8 9a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21a8 8 0 0 1 16 0',
  'M5 3h14v18H5zM8 15h8M8 11h8M8 7h4',
  'M3 12a9 9 0 1 1 3 7M3 7v5h5m4-5v5l3 2',
];
const icon = index => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[index] + '"/></svg>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const date = value => new Date(value).toLocaleString([], { dateStyle:'medium', timeStyle:'short' });
const badge = value => '<span class="tag ' + (['Verified','Resolved','Clear','Serviceable'].includes(value) ? 'good' : ['Pending','Failed','Inspection required','Unverified'].includes(value) ? 'alert' : '') + '">' + esc(value) + '</span>';
const options = (values, current = '') => values.map(value => '<option' + (value === current ? ' selected' : '') + '>' + esc(value) + '</option>').join('');
const name = id => state.personnel.find(person => person.id === id)?.name ?? id;
const can = permission => state.permissions.includes(permission);
const dialog = $('#dialog');
const notices = $('#notice');
let state;
let audit = [];
let page = 0;
let filters = {};
let view = 'overview';
let route = 'overview';
const metrics = [
  ['Registered assets', 'assets', 1],
  ['Assets in storage', 'assets?status=in-storage', 1],
  ['Outstanding returns', 'signouts?status=outstanding', 3],
  ['Completed returns', 'returns', 4],
  ['Pending reconciliation', 'reconciliation?status=pending', 5],
  ['Maintenance records', 'assets?status=maintenance', 7],
];
let renderVersion = 0;
let refreshing = false;

async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status:response.status });
  return result;
}
function notice(message, success = false) {
  notices.textContent = message;
  notices.className = success ? 'success' : '';
  notices.hidden = !message;
}
function openForm(title, body, submit, label) {
  const form = $('#dialog-form');
  form.innerHTML = '<h2 id="dialog-title">' + esc(title) + '</h2>' + body +
    '<p class="form-error" role="alert" hidden></p><div class="actions"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit">' + esc(label) + '</button></div>';
  dialog.setAttribute('aria-labelledby','dialog-title');
  $('#cancel').onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(form)));
      dialog.close();
    } catch (error) {
      const errorBox = form.querySelector('.form-error');
      errorBox.hidden = false;
      errorBox.textContent = error.message;
    } finally { button.disabled = false; }
  };
}
const select = (label, key, values) => '<label>' + label + '<select name="' + key + '">' + options(values) + '</select></label>';
function profile() {
  openForm('Choose a demo profile',
    '<p class="muted">Explore the same fictional workspace with different permissions. Demo roles are selectable here.</p>' +
    select('Role','role',['Super Administrator','Armoury Administrator','Stores Officer','Supervising Officer','Auditor','Personnel']) +
    select('Organisational unit','unit',['North Depot','Central Depot','South Depot']) +
    select('Fictional personnel profile','person',['SIM-101','SIM-102','SIM-103','SIM-104','SIM-105','SIM-106']),
    async fields => { await api('session', fields); await load(); }, 'Open workspace');
  const form = $('#dialog-form');
  function sync() {
    form.elements.unit.parentElement.hidden = ['Super Administrator','Personnel'].includes(form.elements.role.value);
    form.elements.person.parentElement.hidden = form.elements.role.value !== 'Personnel';
  }
  form.elements.role.onchange = sync;
  sync();
}
$('#profile').onclick = profile;

const recordColumns = [
  ['Reference','id'], ['Personnel','person',row => name(row.person)], ['Asset','asset'], ['Type','kind'],
  ['Date and time','at',row => date(row.at)], ['Unit','unit'], ['Condition','condition'],
  ['Identity','verification'], ['Identity checked','verificationAt',row => row.verificationAt ? date(row.verificationAt) : '—'], ['Reconciliation','reconciliation'], ['Officer','actor'],
  ['Acknowledged','acknowledgement',row => row.acknowledgement ? 'Yes' : 'No'], ['Remarks','remarks'],
];
const verificationColumns = [
  ['Reference','id'], ['Personnel','person',row => name(row.person)], ['Method','method'],
  ['Result','status'], ['Date and time','at',row => date(row.at)], ['Unit','unit'], ['Officer','actor'],
];
const auditColumns = [
  ['Reference','id'], ['Event','kind'], ['Target','target'], ['Asset','asset'], ['Name','name'], ['Personnel','person',row => name(row.person)],
  ['Date and time','at',row => date(row.at)], ['Unit','unit'], ['Officer','actor'], ['Status','status'], ['Remarks','remarks'],
];
const assetColumns = [['Asset reference','id'],['Training asset','name'],['Category','category'],['Unit','unit'],['Latest entry','kind'],['Condition','condition']];
const peopleColumns = [['Service number','id'],['Name','name'],['Unit','unit'],['Identity','verification'],['Register entries','count']];
const reportTypes = ['Daily accountability','Monthly stores','Outstanding returns','Reconciliation','Asset condition','Identity verification','Administrative audit'];

function currentRegister() {
  const latest = new Map();
  for (const row of state.rows) if (!latest.has(row.asset)) latest.set(row.asset, row);
  return latest;
}
function viewRows(destination = route) {
  const [section, query] = destination.split('?');
  const status = new URLSearchParams(query).get('status');
  const latest = currentRegister();
  switch (section) {
    case 'assets': {
      if (status === 'maintenance') {
        return [state.rows.filter(row => ['Maintenance', 'Inspection required'].includes(row.condition)), recordColumns];
      }
      const visible = status === 'in-storage'
        ? state.assets.filter(asset => latest.get(asset.id)?.kind !== 'Sign-out')
        : state.assets;
      return [visible.map(asset => ({ ...asset, kind:latest.get(asset.id)?.kind ?? 'In storage', condition:latest.get(asset.id)?.condition ?? 'Unrecorded' })), assetColumns];
    }
    case 'personnel': return [state.personnel.map(person => ({
      ...person, count:state.rows.filter(row => row.person === person.id).length,
      verification:state.verification.find(row => row.person === person.id)?.status ?? 'Unverified',
    })), peopleColumns];
    case 'signouts': {
      const rows = status === 'outstanding' ? [...latest.values()] : state.rows;
      return [rows.filter(row => row.kind === 'Sign-out'), recordColumns];
    }
    case 'returns': return [state.rows.filter(row => row.kind === 'Return'),recordColumns];
    case 'reconciliation': return [state.rows.filter(row =>
      status === 'pending' ? row.reconciliation === 'Pending' : row.reconciliation !== 'Clear'), recordColumns];
    case 'verification': return [state.verification, verificationColumns];
    case 'audit': return [audit, auditColumns];
    case 'reports': {
      const today = new Date().toISOString().slice(0, 10);
      switch (filters.report ?? reportTypes[0]) {
        case 'Daily accountability': return [state.rows.filter(row => row.at.startsWith(today)), recordColumns];
        case 'Monthly stores': return [state.rows.filter(row => row.at.startsWith(today.slice(0, 7))), recordColumns];
        case 'Outstanding returns': return [[...latest.values()].filter(row => row.kind === 'Sign-out'), recordColumns];
        case 'Reconciliation': return [state.rows.filter(row => row.reconciliation !== 'Clear'), recordColumns];
        case 'Asset condition': return [[...latest.values()], recordColumns];
        case 'Identity verification': return [state.verification, verificationColumns];
        case 'Administrative audit': return [audit, auditColumns];
      }
      break;
    }
  }
  return [state.rows,recordColumns];
}
function filtered(rows) {
  return rows.filter(row =>
    (!filters.unit || row.unit === filters.unit) &&
    (!filters.from || row.at?.slice(0,10) >= filters.from) &&
    (!filters.to || row.at?.slice(0,10) <= filters.to) &&
    (!filters.query || (Object.values(row).join(' ') + ' ' + (name(row.person) ?? '')).toLowerCase().includes(filters.query.toLowerCase())));
}
function renderTable() {
  const [source,columns] = viewRows();
  const rows = filtered(source);
  const size = 10;
  const total = Math.max(1,Math.ceil(rows.length / size));
  page = Math.min(page,total - 1);
  const data = rows.slice(page*size,(page+1)*size);
  $('#table').innerHTML = rows.length ? '<div class="table-wrap" tabindex="0" aria-label="Results table"><table><thead><tr>' +
    columns.map(([label]) => '<th scope="col">' + label + '</th>').join('') +
    (view === 'reconciliation' && can('review') ? '<th scope="col">Action</th>' : '') + '</tr></thead><tbody>' +
    data.map(row => '<tr>' + columns.map(([,key,display]) => '<td>' +
      (['status','condition','reconciliation','verification'].includes(key) && row[key] ? badge(row[key]) : esc(display ? display(row) : row[key])) + '</td>').join('') +
      (view === 'reconciliation' && can('review') ? '<td><button class="secondary" data-review="' + esc(row.id) + '">Review</button></td>' : '') + '</tr>').join('') +
    '</tbody></table></div><div class="pagination"><span class="muted">' + (page+1) + ' / ' + total + ' · ' + rows.length + ' records</span>' +
    '<div class="actions"><button class="secondary" id="previous"' + (page === 0 ? ' disabled' : '') + '>Previous</button><button class="secondary" id="next"' + (page+1 >= total ? ' disabled' : '') + '>Next</button></div></div>' :
    '<p class="empty">No records match this view.</p>';
  if ($('#previous')) $('#previous').onclick = () => { page--; renderTable(); };
  if ($('#next')) $('#next').onclick = () => { page++; renderTable(); };
  document.querySelectorAll('[data-review]').forEach(button => {
    button.onclick = () => openForm('Review ' + button.dataset.review, select('Reconciliation status','status',['Resolved','Pending']) +
      '<label>Review remarks<textarea name="remarks" maxlength="500" required></textarea></label>',
      fields => save({ ...fields, kind:'Review', target:button.dataset.review }), 'Save review');
  });
}
function overview() {
  const last = state.verification[0];
  return '<div class="metrics">' + metrics.map(([label,destination,i]) => {
    const [rows] = viewRows(destination);
    return '<a class="card" href="#' + destination + '"><span class="icon">' + icon(i) +
      '</span><span>' + label + '</span><strong>' + rows.length + '</strong></a>';
  }).join('') +
    '</div><div class="summary"><section class="panel"><div class="panel-head"><h2>Biometric identity verification</h2></div><div class="panel-body"><span class="icon">' +
    icon(2) + '</span><p><strong>Simulated fingerprint interface</strong></p><p class="muted">' +
    (last ? esc(last.status + ' · ' + date(last.at)) : 'Awaiting identity verification') +
    '</p><p class="muted">Demo device · Simulation only</p><a href="#verification">View identity checks</a></div></section>' +
    '<section class="panel"><div class="panel-head"><h2>Recent administrative activity</h2></div><div class="panel-body">' +
    (state.activity.slice(0,4).map(row => '<div class="activity"><span>' + esc(row.kind) + '<br><small class="muted">' + esc(row.actor) + '</small></span><small class="muted">' + esc(date(row.at)) + '</small></div>').join('') || '<p class="muted">No activity recorded.</p>') +
    '</div></section></div>';
}
function registrationForm(isAsset) {
  const label = isAsset ? 'Add training asset' : 'Add fictional personnel';
  openForm(label,
    '<p class="muted">Use fictional demonstration data only. A reference is assigned automatically.</p>' +
    '<label>' + (isAsset ? 'Training asset name' : 'Fictional full name') +
    '<input name="name" required minlength="2" maxlength="80"></label>' +
    select('Organisational unit','unit',state.units) +
    (isAsset ? select('Training category','category',state.trainingCategories) : ''),
    fields => save({ ...fields, kind:isAsset ? 'Training asset registered' : 'Fictional personnel registered' }),
    label);
}

async function save(fields) {
  await api('events',fields);
  await load();
  notice('Administrative event recorded.',true);
}
function eventForm(kind) {
  const people = state.personnel.map(row => row.id);
  if (kind === 'Identity check') {
    openForm('Simulate an identity check',select('Fictional personnel','person',people) +
      select('Method','method',['Simulated fingerprint','Demo ID card','Demo service number']) +
      select('Simulated outcome','status',['Verified','Failed']),
      fields => save({ ...fields,kind }), 'Record simulated result');
    return;
  }
  openForm('Document a fictional ' + kind.toLowerCase(),
    '<p class="muted">Enter a retrospective record from a fictional training exercise.</p>' +
    select('Fictional personnel','person',people) + select('Training asset','asset',[]) +
    select('Condition','condition',['Serviceable','Inspection required','Maintenance']) +
    select('Electronic acknowledgement recorded','acknowledgement',['Yes','No']) +
    '<label>Administrative remarks<textarea name="remarks" maxlength="500"></textarea></label>',
    fields => save({ ...fields,kind,acknowledgement:fields.acknowledgement === 'Yes' }), 'Add historical record');
  const form = $('#dialog-form');
  function sync() {
    const unit = state.personnel.find(row => row.id === form.elements.person.value)?.unit;
    form.elements.asset.innerHTML = options(state.assets.filter(row => row.unit === unit).map(row => row.id));
  }
  form.elements.person.onchange = sync;
  sync();
}
function csv() {
  const [source,columns] = viewRows();
  const quote = value => {
    const text = String(value ?? '');
    return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
  };
  const content = [columns.map(([label]) => quote(label)).join(','),
    ...filtered(source).map(row => columns.map(([,key,display]) => quote(display ? display(row) : row[key])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'milams-' + view + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
function printReport() {
  const [source,columns] = viewRows();
  const table = document.createElement('section');
  table.id = 'print-only';
  table.innerHTML = '<h2>' + esc(view === 'reports' ? filters.report ?? reportTypes[0] : sections[view]) + '</h2><table><thead><tr>' +
    columns.map(([label]) => '<th>' + label + '</th>').join('') + '</tr></thead><tbody>' +
    filtered(source).map(row => '<tr>' + columns.map(([,key,display]) => '<td>' + esc(display ? display(row) : row[key]) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table>';
  $('#main').append(table);
  try { window.print(); }
  finally { table.remove(); }
}
async function render({ focusHeading = false } = {}) {
  const version = ++renderVersion;
  if (!state) return;
  route = location.hash.slice(1);
  view = route.split('?')[0];
  if (!Object.hasOwn(sections,view) || view === 'audit' && !can('audit') || view === 'reports' && !can('report')) {
    route = view = 'overview';
  }
  $('#navigation').innerHTML = Object.entries(sections).map(([key,label],i) => {
    if (key === 'audit' && !can('audit') || key === 'reports' && !can('report')) return '';
    return '<a href="#' + key + '"' + (key === view ? ' aria-current="page"' : '') + '>' + icon(i) + esc(label) + '</a>';
  }).join('');
  if (view === 'audit' || view === 'reports' && can('audit')) audit = await api('audit');
  if (version !== renderVersion) return;
  const metricTitle = route.includes('?') && metrics.find(([,destination]) => destination === route)?.[0];
  const title = metricTitle || (view === 'overview' ? 'Armoury Management' : sections[view]);
  const eventKind = { verification:'Identity check',signouts:'Sign-out',returns:'Return' }[view];
  const registrationLabel = view === 'assets' && can('manageAssets') ? 'Add training asset'
    : view === 'personnel' && can('managePersonnel') ? 'Add fictional personnel' : '';
  const eventButton = eventKind && can(view === 'verification' ? 'verify' : 'record');
  const descriptions = {
    overview:'Stores accountability register and administrative activity.',
    verification:'Simulated device connected · Fictional identity verification history.',
    reports:'Review and export filtered accountability records.',
  };
  const reportOptions = reportTypes.filter(type => type !== 'Administrative audit' || can('audit'));
  const dates = route === 'assets?status=maintenance' || !['assets','personnel'].includes(view);
  $('#content').setAttribute('aria-busy','false');
  $('#content').innerHTML = '<div class="title"><div><h1 tabindex="-1">' + esc(title) + '</h1><p class="muted">' +
    esc(descriptions[view] ?? state.role) + '</p></div><div class="actions">' +
    (registrationLabel ? '<button id="register-new">' + registrationLabel + '</button>' : '') +
    (eventButton ? '<button id="record">' + (view === 'verification' ? 'Simulate identity check' : 'Add historical record') + '</button>' : '') +
    (can('report') ? '<button class="secondary" id="csv">Export CSV</button><button class="secondary" id="print">Print / Save PDF</button>' : '') +
    '</div></div>' + (view === 'overview' ? '<div id="dashboard-summary">' + overview() + '</div>' : '') +
    '<section class="panel" id="register"><div class="panel-head"><h2>' + (view === 'overview' ? 'Digital accountability register' : 'Records') +
    '</h2></div><div class="filters">' +
    (view === 'reports' ? '<label>Report<select id="report" aria-label="Report">' + options(reportOptions, filters.report) + '</select></label>' : '') +
    '<label>Search<input type="search" id="query" placeholder="Reference, name or status" value="' + esc(filters.query) + '"></label>' +
    '<label>Organisational unit<select id="unit" aria-label="Organisational unit"><option value="">All accessible units</option>' + options(state.units,filters.unit) + '</select></label>' +
    (dates ? '<label>From date<input id="from" type="date" value="' + esc(filters.from) + '"></label><label>To date<input id="to" type="date" value="' + esc(filters.to) + '"></label>' : '') +
    '</div><div id="table"></div></section>';
  for (const key of ['report','query','unit','from','to']) {
    const field = $('#' + key);
    if (field) field.oninput = () => { filters[key] = field.value; page = 0; renderTable(); };
  }
  if ($('#register-new')) $('#register-new').onclick = () => registrationForm(view === 'assets');
  if ($('#record')) $('#record').onclick = () => eventForm(eventKind);
  if ($('#csv')) $('#csv').onclick = csv;
  if ($('#print')) $('#print').onclick = printReport;
  renderTable();
  if (focusHeading) $('#content h1').focus();
}
async function load() {
  try {
    state = await api('stores');
    notice('');
    await render();
  } catch (error) {
    if (error.status !== 401) throw error;
    showProfilePicker();
  }
}
function showProfilePicker() {
  state = null;
  audit = [];
  renderVersion++;
  $('#navigation').replaceChildren();
  $('#content').setAttribute('aria-busy','false');
  $('#content').innerHTML = '<div class="title"><h1>Armoury Management</h1></div><section class="panel panel-body"><p>Choose a demo profile to open the fictional Stores workspace.</p></section>';
  profile();
}

async function refreshRecords() {
  const canRefresh = () => !document.hidden && !dialog.open &&
    !$('#table')?.contains(document.activeElement) &&
    !$('#dashboard-summary')?.contains(document.activeElement);
  if (!state || refreshing || !canRefresh()) return;
  const previous = state;
  const version = renderVersion;
  const stillCurrent = () => state === previous && renderVersion === version && canRefresh();
  refreshing = true;
  try {
    const next = await api('stores');
    if (!stillCurrent()) return;
    const scopeChanged = next.role !== previous.role ||
      next.scope.unit !== previous.scope.unit || next.scope.person !== previous.scope.person;
    if (scopeChanged) {
      filters = {};
      page = 0;
      audit = [];
      state = next;
      await render();
      return;
    }
    if (next.revision === previous.revision) return;
    const nextAudit = view === 'audit' || view === 'reports' && can('audit') ? await api('audit') : audit;
    if (!stillCurrent()) return;
    state = next;
    audit = nextAudit;
    const summary = $('#dashboard-summary');
    if (summary) summary.innerHTML = overview();
    renderTable();
  } catch (error) {
    if (error.status === 401 && stillCurrent()) showProfilePicker();
  } finally {
    refreshing = false;
  }
}

window.setInterval(refreshRecords, 5000);
document.addEventListener('visibilitychange', refreshRecords);
dialog.addEventListener('close', refreshRecords);
window.addEventListener('hashchange', () => {
  filters = {};
  page = 0;
  render({ focusHeading:true }).catch(error => notice(error.message));
});
load().catch(error => notice(error.message));
