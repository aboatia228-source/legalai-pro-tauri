/**
 * قايمة أجهزة Tailscale: قراءة `tailscale status --json` وعرض الأجهزة
 * بحالتها، ورسالة عربية واضحة لما Tailscale مش موجود.
 */
import { startOffice } from './harness.mjs';

const PORT = 4817;
const office = await startOffice({ port: PORT, env: { PATH: `/tmp/fakets:${process.env.PATH}` } });
const H = { 'x-legalai-office-ui': office.officeUiSecret };
const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

const withCli = await (await fetch(`${office.base}/api/mesh/tailscale`, { headers: H })).json();
cell('القايمة رجعت بنجاح مع tailscale', true, withCli.success === true);
cell('عدد الأجهزة', 2, withCli.count);
cell('المتصل منهم', 1, withCli.onlineCount);
cell('الاسم والعنوان موجودين', true, withCli.peers.every((p) => p.hostName && p.tailscaleIp));
cell('الحالة متطابقة', true, withCli.peers.find((p) => p.hostName === 'phone-mohamed')?.online === true && withCli.peers.find((p) => p.hostName === 'laptop-branch')?.online === false);
office.child.kill('SIGKILL');

// من غير الأمر: رسالة عربية مش قايمة فاضية
const office2 = await startOffice({ port: PORT + 1, env: { PATH: '/usr/bin:/bin' } });
const without = await (await fetch(`${office2.base}/api/mesh/tailscale`, { headers: { 'x-legalai-office-ui': office2.officeUiSecret } })).json();
cell('من غير tailscale: مفيش نجاح', false, without.success);
cell('من غير tailscale: سبب عربي', true, String(without.message || '').includes('Tailscale'));
cell('من غير tailscale: قايمة فاضية', 0, (without.peers || []).length);
office2.child.kill('SIGKILL');
console.log(JSON.stringify({ cells }, null, 1));
const failed = cells.filter((c) => !c.ok).length;
console.log(failed === 0 ? 'TAILSCALE_PEERS_OK' : `TAILSCALE_PEERS_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
