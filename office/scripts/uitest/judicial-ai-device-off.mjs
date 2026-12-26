/**
 * الذكاء القضائي: على نسخة الكمبيوتر بس (الوثيقة الهندسية، بند ٦).
 *
 * على الجهاز (هاتف أو جهاز مربوط):
 *  ١) مفيش «الذكاء القضائي» في الشريط السفلي.
 *  ٢) مفيش أي عنصر ظاهر بينده عليه في الصفحة كلها.
 *  ٣) الموسوعة («مفاتيح الإجراءات والموسوعة») ظاهرة وبتفتح شغالة.
 * على المكتب:
 *  ٤) الذكاء القضائي موجود في الشريط (مفيش ريجريشن).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

// جهاز مربوط: عشان نقيس إن خدمات إدارة النماذج مرفوضة على الجهاز.
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const device = { deviceId: 'ph_ai', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي', deviceName: 'تليفون', authToken: '', isActive: true, status: 'active' };
const tokenPayload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: 2, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
const tokenBody = Buffer.from(JSON.stringify(tokenPayload), 'utf8').toString('base64url');
device.authToken = `lai1.${tokenBody}.${crypto.createHmac('sha256', TOKEN_KEY).update(tokenBody).digest('base64url')}`;
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [], devices: [device], extraUsers: [{ uid: 'u_law', username: 'law', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', isActive: true }] });
seed.deviceTokenKey = TOKEN_KEY;
seed.lawyerDevices = (seed.lawyerDevices || []).map((d) => (d.deviceId === device.deviceId ? { ...d, authToken: device.authToken } : d));
const dir = `/tmp/aiOff-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4600 + Math.floor(Math.random() * 90);
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const secret = office.officeUiSecret;

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const norm = (t) => (t || '').replace(/\s+/g, ' ');

async function inspect(kind) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  await ctx.addInitScript((k) => {
    const bridge = { isElectron: true, platform: k === 'device' ? 'android' : 'win32', edition: 'main', openPdf: async () => ({ success: true }), getOfficeUiSecret: async () => '' };
    window.appRuntime = { kind: k, platform: k === 'device' ? 'android' : 'win32', edition: 'main' };
    window.hostApi = bridge;
    window.electronAPI = bridge;
  }, kind);
  const page = await ctx.newPage();
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const bar = norm(await page.evaluate(() => Array.from(document.querySelectorAll('.app-bottombar button')).map((b) => b.textContent || '').join(' | ')));
  const visibleAi = await page.evaluate(() => Array.from(document.querySelectorAll('button, a'))
    .filter((n) => n.getBoundingClientRect().width > 0)
    .some((n) => (n.textContent || '').includes('الذكاء القضائي')));
  return { browser, page, bar, visibleAi };
}

try {
  // ── الجهاز ──
  {
    const { browser, page, bar, visibleAi } = await inspect('device');
    check('١ الجهاز: مفيش «الذكاء القضائي» في الشريط السفلي', bar.length > 0 && !bar.includes('الذكاء القضائي'), bar.slice(0, 170));
    check('٢ الجهاز: مفيش أي عنصر ظاهر بينده على الذكاء القضائي', !visibleAi, '');

    // الموسوعة: من «المزيد» لأنها مش في الشريط.
    let opened = false;
    const moreBtn = page.getByRole('button', { name: 'المزيد' }).first();
    if (await moreBtn.count()) { await moreBtn.click({ timeout: 5000 }).catch(() => {}); }
    for (let i = 0; i < 25; i += 1) {
      if ((await page.evaluate(() => (document.body.innerText || ''))).includes('موسوعة')) break;
      await page.waitForTimeout(200);
    }
    const encBtn = page.getByRole('button', { name: /موسوعة/ }).first();
    if (await encBtn.count()) { await encBtn.click({ timeout: 5000 }).catch(() => {}); opened = true; }
    await page.waitForTimeout(2000);
    const encText = norm(await page.evaluate(() => document.body.innerText || ''));
    // شاشة الموسوعة بتعرض «المكتبة القانونية» وقوايم المكتبات جواها.
    check('٣ الجهاز: الموسوعة ظاهرة وبتفتح', opened && /المكتبة القانونية|موسوعة|المكتبات/.test(encText), `opened=${opened} text=${encText.slice(0, 100)}`);
    await browser.close();
  }

  // ── المكتب ──
  {
    const { browser, bar } = await inspect('office');
    check('٤ المكتب: الذكاء القضائي موجود (مفيش ريجريشن)', bar.includes('الذكاء القضائي'), bar.slice(0, 170));
    await browser.close();
  }
  // ── خدمات إدارة النماذج: للمكتب بس ──
  {
    const asDevice = await fetch(`${office.base}/api/ai/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${device.authToken}`, 'x-legalai-device-id': device.deviceId },
      body: '{}',
    });
    const deviceBody = await asDevice.json().catch(() => ({}));
    check('٥ الجهاز: إعادة تشغيل/إدارة النماذج مرفوضة JUDICIAL_AI_OFFICE_ONLY',
      asDevice.status === 403 && deviceBody.error === 'JUDICIAL_AI_OFFICE_ONLY',
      `status=${asDevice.status} error=${deviceBody.error || ''}`);

    const asOffice = await fetch(`${office.base}/api/ai/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
      body: '{}',
    });
    check('٦ المكتب: إدارة النماذج شغالة (مفيش ريجريشن)', asOffice.status === 200, `status=${asOffice.status}`);
  }
} finally {
  office.stop();
}

console.log(failures === 0 ? 'JUDICIAL_AI_DEVICE_OFF_OK' : `JUDICIAL_AI_DEVICE_OFF_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
