/**
 * تسريب الفروع: توكن جهاز محامي على فرع br1 بيطلب /api/sync مباشرة —
 * لازم يرجع قضايا وموكلين فرعه بس. النداء على الـAPI مش على الواجهة،
 * لأن الفلترة في الواجهة بتخفي ومش بتمنع.
 */
import { startOffice } from './harness.mjs';

const PORT = Number(process.env.PORT || 4803);
const now = new Date().toISOString();
const mkClient = (id, branch) => ({ id, clientId: id, name: id, lawyerId: 'al1', branchId: branch, status: 'active', updatedAt: now });
const mkCase = (id, branch) => ({ id, caseId: id, title: id, clientId: 'c1', lawyerId: 'al1', branchId: branch, court: 'أ', status: 'active', updatedAt: now, assigned_to: [] });
const office = await startOffice({
  port: PORT,
  clients: [mkClient('c1', 'main'), mkClient('c2', 'br1'), mkClient('c3', 'br2'), mkClient('c4', 'br3')],
  cases: [mkCase('k_main', 'main'), mkCase('k_br1', 'br1'), mkCase('k_br2', 'br2'), mkCase('k_br3', 'br3')],
  sessions: [
    { id: 's_main', caseId: 'k_main', case_id: 'k_main', date: '2027-03-01', session_date: '2027-03-01', branchId: 'main', updatedAt: now, updated_at: now, version: 1 },
    { id: 's_br1', caseId: 'k_br1', case_id: 'k_br1', date: '2027-03-01', session_date: '2027-03-01', branchId: 'br1', updatedAt: now, updated_at: now, version: 1 },
    { id: 's_br2', caseId: 'k_br2', case_id: 'k_br2', date: '2027-03-01', session_date: '2027-03-01', branchId: 'br2', updatedAt: now, updated_at: now, version: 1 },
  ],
  documents: [
    { id: 'd_main', caseId: 'k_main', branchId: 'main', name: 'مستند', title: 'مستند', updatedAt: now, updated_at: now, version: 1 },
    { id: 'd_br1', caseId: 'k_br1', branchId: 'br1', name: 'مستند', title: 'مستند', updatedAt: now, updated_at: now, version: 1 },
    { id: 'd_br2', caseId: 'k_br2', branchId: 'br2', name: 'مستند', title: 'مستند', updatedAt: now, updated_at: now, version: 1 },
  ],
  extraUsers: [{ uid: 'al1', email: 'al1@x', displayName: 'al1', role: 'assistant_lawyer', branchId: 'br1', disabled: false, deviceIds: [] }],
});
const OFFICE = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: OFFICE, body: JSON.stringify({ uid: 'al1', role: 'assistant_lawyer', branchId: 'br1', displayName: 'al1' }) });
const tb = await t.json().catch(() => ({}));
const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'dev_br1', code: String(tb.pairing?.code || tb.code || ''), token: tb.payload?.token, deviceName: 'al1' }) });
const pb = await p.json().catch(() => ({}));
const token = String(pb.deviceToken || '');
const res = await fetch(`${office.base}/api/sync`, { headers: { 'x-legalai-device-id': 'dev_br1', 'x-device-id': 'dev_br1', Authorization: `Bearer ${token}` } });
const body = await res.json().catch(() => ({}));
const branchOf = (rows) => (rows || []).map((r) => String(r.branchId || 'main'));
const cases = branchOf(body.cases);
const clients = branchOf(body.clients);
const sessions = branchOf(body.sessions);
const documents = branchOf(body.documents);
const finance = branchOf(body.financeTransactions);
const officeCount = (await (await fetch(`${office.base}/api/sync`, { headers: OFFICE })).json());
console.log(JSON.stringify({
  status: res.status,
  deviceBranch: 'br1',
  cases: { returned: cases.length, branches: [...new Set(cases)].sort(), leaked: cases.filter((b) => b !== 'br1').length },
  clients: { returned: clients.length, branches: [...new Set(clients)].sort(), leaked: clients.filter((b) => b !== 'br1').length },
  sessions: { returned: sessions.length, branches: [...new Set(sessions)].sort(), leaked: sessions.filter((b) => b !== 'br1').length },
  documents: { returned: documents.length, branches: [...new Set(documents)].sort(), leaked: documents.filter((b) => b !== 'br1').length },
  financeTransactions: { returned: finance.length, branches: [...new Set(finance)].sort(), leaked: finance.filter((b) => b !== 'br1').length },
  officeTotals: { cases: (officeCount.cases || []).length, clients: (officeCount.clients || []).length },
}, null, 1));
const all = [...cases, ...clients, ...sessions, ...documents, ...finance];
process.exit(all.every((b) => b === 'br1') ? 0 : 1);
