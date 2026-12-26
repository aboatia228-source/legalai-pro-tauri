#!/usr/bin/env node
/**
 * البند ٦٢: مفيش مسار /api بيرد بيانات لهوية مجهولة على الشبكة.
 *
 * القياس من برّه الكود: السيرفر المبني (dist/server.cjs) بيشتغل، وكل مسار /api
 * موجود في الحزمة نفسها بيتنده عليه من عنوان الشبكة المحلية (مش loopback —
 * loopback معاه سلطة المكتب وسرّه، فكل حاجة بتبان مفتوحة) من غير توكن جهاز
 * ومن غير كوكي ومن غير سر واجهة المكتب.
 *
 * الشرط: كل مسار بيرجّع ٤٠٠ أو أكتر، ما عدا /api/health اللي لازم يرجّع
 * ٢٠٠ بجسم {ok:true} وبس — مفيش نسخة ولا نوع خدمة ولا حالة مخزن.
 *
 * مسارات الـuse اللي بتتوسط (app.use('/api/...')) مش بتتقاس هنا: مالهاش رد
 * لوحدها. بتتقاس المسارات اللي ليها handler بترد.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startOffice } from './uitest/harness.mjs';

const officeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = fs.readFileSync(path.join(officeRoot, 'dist', 'server.cjs'), 'utf8');

// المسارات من الحزمة المبنية، مش من الملف المصدري: الجديدة كمان بتتقاس.
const found = new Set();
const re = /app\.(get|post|put|patch|delete)\(\s*['"](\/api[^'"]*)['"]/g;
for (const m of bundle.matchAll(re)) found.add(`${m[1].toUpperCase()} ${m[2]}`);

// المسارات السبعة اللي كانت مفتوحة — لو اتغيّر اسمها في الحزمة لازم البوابة
// تفشل مش تعدّي بهدوء.
const mustProbe = [
  'GET /api/sync/my-reviews',
  'GET /api/network-info',
  'GET /api/client-ip',
  'GET /api/office/self-status',
  'GET /api/p2p/status',
  'GET /api/p2p/network-info',
  'GET /api/mesh/config',
];
for (const r of mustProbe) found.add(r);

const targets = [...found].sort();
const health = 'GET /api/health';
// مسار الهوية: الرد بيقول «مش متوثق» وبس (كل الحقول فاضية). ده استكشاف
// الربط اللي التطبيق بيعمله قبل ما يكون معاه توكن — مسموح، بشرط جسم فاضي
// من أي بيانات، والبوابة بتتحقق من ده تحت.
const whoami = 'GET /api/access/whoami';

const office = await startOffice({ role: 'general_manager', port: 4591, clients: [{ id: 'c1', name: 'موكل سري' }], cases: [] });
const lan = office.lanBase;
const fail = [];
const probe = async (method, route) => {
  const init = { method, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000) };
  if (method !== 'GET' && method !== 'HEAD') init.body = '{}';
  try {
    const res = await fetch(lan + route, init);
    const text = await res.text();
    return { status: res.status, text };
  } catch (e) {
    return { status: 0, text: `ERR ${e?.name || e}` };
  }
};

// ٠) ضبط إيجابي: السيرفر فعلًا سامع على الشبكة، ومش loopback.
const reach = await probe('GET', '/api/health');
if (reach.status !== 200) {
  console.log(`FAIL  السيرفر مش واصل على عنوان الشبكة ${lan} (${reach.status} ${reach.text.slice(0, 120)}) — القياس ملوش معنى`);
  office.child.kill('SIGKILL');
  process.exit(1);
}

// ١) /api/health: {ok:true} وبس
let healthBody = null;
try { healthBody = JSON.parse(reach.text); } catch { /* جسم مش JSON */ }
const healthKeys = healthBody && typeof healthBody === 'object' ? Object.keys(healthBody) : [];
const healthOk = reach.status === 200
  && healthKeys.length === 1
  && healthKeys[0] === 'ok'
  && healthBody.ok === true;
if (!healthOk) fail.push(`GET /api/health → ${reach.status} ${JSON.stringify(healthBody).slice(0, 160)} (المطلوب {ok:true} وبس)`);
console.log(`${healthOk ? 'PASS' : 'FAIL'}  ${health}  → ${reach.status} ${JSON.stringify(healthBody)}`);

// ١ب) مسار الهوية: ٢٠٠ بس بحقول فاضية ومفيش بروفايل
const who = await probe('GET', '/api/access/whoami');
let whoBody = null;
try { whoBody = JSON.parse(who.text); } catch { /* مش JSON */ }
const whoEmpty = whoBody
  && whoBody.authenticated === false
  && !whoBody.uid && !whoBody.email && !whoBody.displayName && !whoBody.profile;
if (!whoEmpty) fail.push(`GET /api/access/whoami → ${who.status} ${String(who.text).slice(0, 160)} (لازم authenticated=false وحقول فاضية)`);
console.log(`${whoEmpty ? 'PASS' : 'FAIL'}  ${whoami}  → ${who.status} (هوية مجهولة، جسم فاضي)`);

// ٢) كل مسار تاني: مرفوض من الشبكة
let rejected = 0;
const open = [];
let paramRoutes = 0;
for (const target of targets) {
  if (target === health || target === whoami) continue;
  const [method, route] = target.split(' ');
  // مسار فيه متغيّر (:id) بيتقاس بقيمة حقيقية، مش بالحرف ':id' — الحرف
  // بيرجّع ٤٠٤ من غير ما يوصل للحارس، فالقياس يبقى أعمى.
  const concrete = route.replace(/:[A-Za-z0-9_]+/g, '1');
  if (concrete !== route) paramRoutes += 1;
  const res = await probe(method, concrete);
  const isRejected = res.status >= 400 && res.status < 600;
  if (isRejected) rejected += 1;
  else open.push(`${target} → ${res.status} ${res.text.slice(0, 120).replace(/\s+/g, ' ')}`);
}

for (const line of open) fail.push(`مفتوح من الشبكة: ${line}`);
console.log(`${open.length === 0 ? 'PASS' : 'FAIL'}  ${rejected}/${targets.length - 2} مسار بيرفض الهوية المجهولة من ${lan} (منهم ${paramRoutes} مسار بمتغيّر)`);

office.child.kill('SIGKILL');
if (fail.length) {
  console.log(`API_AUTH_FAILED — ${fail.length} مشكلة`);
  for (const f of fail) console.log('      | ' + f);
  process.exit(1);
}
console.log(`API_AUTH_OK — ${targets.length} مسار: health = {ok:true} وبس، والباقي بيرفض من الشبكة`);
process.exit(0);
