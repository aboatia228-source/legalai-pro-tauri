/**
 * حمل حقيقي على سيرفر المكتب: ٨ أجهزة بتضرب نداءات متزامنة لفترة محددة،
 * وبنقيس RSS وعدد السوكتات والـhandles، والسيرفر لازم يفضل عايش.
 * المدة بالدقايق من LOAD_MINUTES (افتراضي ٢).
 */
import fs from 'node:fs';
import { startOffice, pairDevice } from './harness.mjs';

const PORT = 4831;
const MINUTES = Number(process.env.LOAD_MINUTES || 2);
const DEVICES = 8;
const office = await startOffice({ port: PORT, extraUsers: Array.from({ length: DEVICES }, (_, i) => ({
  uid: `u${i}`, email: `u${i}@x`, displayName: `جهاز ${i}`, role: i === 0 ? 'general_manager' : 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [],
})) });
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const paired = [];
for (let i = 0; i < DEVICES; i += 1) paired.push(await pairDevice(office, { uid: `u${i}`, deviceId: `dev_${i}` }));

const pid = office.child.pid;
const stat = () => {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const rss = Number((status.match(/VmRSS:\s+(\d+)/) || [])[1] || 0);
    const fds = fs.readdirSync(`/proc/${pid}/fd`);
    let sockets = 0;
    for (const fd of fds) { try { if (fs.readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith('socket:')) sockets += 1; } catch {} }
    return { rssKb: rss, fds: fds.length, sockets };
  } catch { return null; }
};
const health = async () => { try { const r = await fetch(`${office.base}/api/health`); return r.ok; } catch { return false; } };

const samples = [];
const sampler = setInterval(() => { const s = stat(); if (s) samples.push({ at: Math.round((Date.now() - Date.now()) / 1000), ...s }); }, 5000);
const startedAt = Date.now();
const deadline = startedAt + MINUTES * 60_000;
let calls = 0; let failures = 0;
const loop = async (device, idx) => {
  while (Date.now() < deadline) {
    const headers = { ...H, Authorization: `Bearer ${device.token}`, 'x-legalai-device-id': device.deviceId, 'x-device-id': device.deviceId };
    const targets = [
      () => fetch(`${office.base}/api/network-info`, { headers }),
      () => fetch(`${office.base}/api/access/users`, { headers: H }),
      () => fetch(`${office.base}/api/sync`, { headers }),
      () => fetch(`${office.base}/api/health`),
    ];
    const pick = targets[(idx + calls) % targets.length];
    try { const r = await pick(); calls += 1; if (!r.ok) failures += 1; } catch { failures += 1; }
    await new Promise((r) => setTimeout(r, 60));
  }
};
await Promise.all(paired.map((d, i) => loop(d, i)));
clearInterval(sampler);
const alive = await health();
console.log(JSON.stringify({ minutes: MINUTES, devices: DEVICES, calls, failures, alive, samples: samples.slice(-3) }, null, 1));
office.child.kill('SIGKILL');
console.log(alive ? 'SERVER_LOAD_SURVIVED' : 'SERVER_LOAD_DIED');
process.exit(alive ? 0 : 1);
