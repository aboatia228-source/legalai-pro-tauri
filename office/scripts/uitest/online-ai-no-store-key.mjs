/**
 * حالة جهاز مش مقفول (مفيش مفتاح مخزن): حفظ المفتاح لازم يترفض، مفيش مسار
 * نص مكشوف. والتفعيل من غير مفتاح مسموح لمزوّد على الجهاز (مش بيطلب مفتاح).
 */
import fs from 'node:fs';
import path from 'node:path';
import { startOffice } from './harness.mjs';

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

const office = await startOffice({ role: 'general_manager', port: 4020 + Math.floor(Math.random() * 30) });
const api = async (method, p, body) => {
  const res = await fetch(office.base + p, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-legalai-office-ui': office.officeUiSecret || '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* مش JSON */ }
  return { status: res.status, json, text };
};

try {
  const saved = await api('POST', '/api/ai/online', {
    slot: 'remote',
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-live-SHOULD-NOT-BE-WRITTEN',
  });
  check('حفظ المفتاح من غير مفتاح مخزن بيترفض', saved.status === 409, `HTTP ${saved.status} ${String(saved.json?.message || '').slice(0, 120)}`);
  const keyFile = path.join(office.dataDir, 'ai-online-key.json');
  check('مفيش ملف مفتاح اتكتب', !fs.existsSync(keyFile));
  const files = fs.readdirSync(office.dataDir);
  const leaked = files.filter((f) => {
    try { return fs.readFileSync(path.join(office.dataDir, f), 'utf8').includes('SHOULD-NOT-BE-WRITTEN'); } catch { return false; }
  });
  check('المفتاح مش مكتوب في أي ملف في مجلد البيانات', leaked.length === 0, leaked.join(','));

  const localNoKey = await api('POST', '/api/ai/online', {
    slot: 'local',
    enabled: true,
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.1:8b',
  });
  check('مزوّد على الجهاز بيتفعّل من غير مفتاح', localNoKey.status === 200 && localNoKey.json?.online?.local?.enabled === true, `HTTP ${localNoKey.status}`);
  check('الحالة بتقول إن مفيش مفتاح', localNoKey.json?.online?.local?.hasKey === false);
} catch (err) {
  check('السيناريو كمل للآخر', false, String(err?.stack || err).slice(0, 400));
} finally {
  try { office.child.kill('SIGKILL'); } catch { /* gone */ }
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
}
