/**
 * كشف واجهة الشبكة مايوقّعش السيرفر: ٢٠٠ نداء متتالي على المسارات اللي
 * بتنادي detectServerNetworkInterfaces، والسيرفر لسه عايش وعدد السوكتات
 * المفتوحة ثابت (مفيش تسريب سوكت UDP).
 */
import fs from 'node:fs';
import { startOffice } from './harness.mjs';

const PORT = 4793;
const office = await startOffice({ port: PORT });
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

const sockets = () => {
  try {
    const fds = fs.readdirSync(`/proc/${office.child.pid}/fd`);
    let n = 0;
    for (const fd of fds) { try { if (fs.readlinkSync(`/proc/${office.child.pid}/fd/${fd}`).startsWith('socket:')) n += 1; } catch {} }
    return n;
  } catch { return -1; }
};

const health = async () => { try { const r = await fetch(`${office.base}/api/health`); return r.ok; } catch { return false; } };
cell('السيرفر عايش قبل النداءات', true, await health());
const before = sockets();

const ROUNDS = 200;
let okCalls = 0;
for (let i = 0; i < ROUNDS; i += 1) {
  const a = await fetch(`${office.base}/api/network-info`, { headers: H });
  const b = await fetch(`${office.base}/api/access/users`, { headers: H });
  if (a.ok) okCalls += 1;
  if (b.ok) okCalls += 1;
}
cell('كل النداءات ردّت', ROUNDS * 2, okCalls);
cell('السيرفر عايش بعد النداءات', true, await health());
const after = sockets();
cell('مفيش سوكتات بتتراكم', true, before > 0 && after <= before + 4);

// زرار «إعادة المحاولة/تحديث السيرفر» في شريط حالة السيرفر: ١٠ ضغطات ورا
// بعض. المستخدم وقع عنده السيرفر من الزرار ده (٢٥ ديسمبر) — المسار ده لازم
// يفضل شغال مهما اتكرر.
let restartOk = 0;
for (let i = 0; i < 10; i += 1) {
  const r = await fetch(`${office.base}/api/mesh/listener/restart`, { method: 'POST', headers: H, body: '{}' });
  if (r.ok) restartOk += 1;
}
cell('١٠ إعادات متتالية ردّت', 10, restartOk);
cell('السيرفر عايش بعد الإعادات', true, await health());
const afterRestart = sockets();
cell('مفيش سوكتات بتتراكم بعد الإعادات', true, afterRestart > 0 && afterRestart <= before + 4);
const usersAfter = await (await fetch(`${office.base}/api/access/users`, { headers: H })).json().catch(() => ({}));
cell('قايمة المستخدمين والأجهزة لسه بترجع بعد الإعادات', true, Array.isArray(usersAfter.users));
console.log(JSON.stringify({ cells, socketsBefore: before, socketsAfter: after, socketsAfterRestart: afterRestart }, null, 1));
office.child.kill('SIGKILL');
const failed = cells.filter((c) => !c.ok).length;
console.log(failed === 0 ? 'NETWORK_PROBE_SURVIVES_OK' : `NETWORK_PROBE_SURVIVES_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
