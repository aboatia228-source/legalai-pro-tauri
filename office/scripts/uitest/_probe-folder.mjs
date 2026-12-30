import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
const clients = [{ id: 'c1', name: 'موكل تجربة', phone: '0100', status: 'active', branchId: 'main' }];
const cases = [
  { id: 'k1', no: 'دعوى_100', client: 'موكل تجربة', clientId: 'c1', court: 'أسيوط', status: 'متداولة', branchId: 'main', opponents: [{ name: 'خصم واحد' }] },
  { id: 'k2', no: 'دعوى_200', client: 'موكل تجربة', clientId: 'c1', court: 'أسيوط', status: 'متداولة', branchId: 'main', opponents: [{ name: 'خصم أول' }, { name: 'خصم تاني' }] },
];
const seed = makeSeed({ clients, cases });
const office = await startSeededOffice({ seed, port: 4950, captureLog: true });
const ui = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
for (const id of ['k1', 'k2']) {
  const r = await fetch(office.base + '/api/cases/folder', { method: 'POST', headers: ui, body: JSON.stringify({ caseId: id }) });
  const b = await r.text();
  console.log(id, r.status, b.slice(0, 300));
}
process.exit(0);
