#!/usr/bin/env node
/**
 * بوابة: مفيش متصفح جوه التطبيق.
 *
 * قرار المستخدم (26 ديسمبر 2026): مفيش شاشة تصفح، مفيش iframe للتصفح، ومفيش
 * بروكسي مواقع على السيرفر. المواقع بقت أزرار بتفتح في متصفح النظام.
 *
 * الفحص: صفر أثر في الكود المصدري، وصفر في حزمتين المبنيين (كمبيوتر وأندرويد)،
 * ووجود أزرار المواقع (GOV_URLS) في الحزمتين — يعني الحاجة اتحولت مش اتشالت وبس.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const SOURCE_FORBIDDEN = ['/api/gov-proxy', '/api/proxy', 'govEmbedApi', 'registerPlugin<{ open', 'GovBrowserPlugin'];
const BUNDLE_FORBIDDEN = ['/api/gov-proxy', '/api/proxy'];
const REQUIRED = ['ppo.gov.eg', 'moj.gov.eg'];

let failures = 0;
const fail = (msg) => { failures += 1; console.log('FAIL ' + msg); };
const pass = (msg) => console.log('PASS ' + msg);

// ١) الكود المصدري: rg بصفر نتيجة
for (const token of SOURCE_FORBIDDEN) {
  const res = spawnSync('rg', ['-n', '--fixed-strings', token, 'src', 'server.ts', '--glob', '!**/node_modules/**'], { encoding: 'utf8' });
  const hits = String(res.stdout || '').trim();
  if (res.status === 0 && hits) fail(`«${token}» لسه في الكود: ${hits.split('\n')[0].slice(0, 120)}`);
  else pass(`الكود خالي من «${token}»`);
}

// ٢) iframe التصفح: مسموح بس في معاينة الماسح (ملف محلي)، ممنوع أي iframe تاني
const tsxFiles = spawnSync('rg', ['-l', '<iframe', 'src', '--glob', '*.tsx'], { encoding: 'utf8' });
const iframeFiles = String(tsxFiles.stdout || '').split('\n').filter(Boolean);
const allowed = ['src/components/CaseDocumentScanner.tsx'];
for (const f of iframeFiles) {
  if (!allowed.includes(f)) fail(`iframe في ${f} — التصفح الداخلي ممنوع`);
}
if (iframeFiles.every((f) => allowed.includes(f))) pass(`مفيش iframe تصفح (الموجود: ${iframeFiles.join(', ') || 'مفيش'})`);

// ٣) الحزم المبنية
const bundles = [
  { name: 'كمبيوتر', dir: 'dist' },
  { name: 'أندرويد', dir: 'dist-android' },
];
for (const b of bundles) {
  const assets = path.join(root, b.dir, 'assets');
  if (!fs.existsSync(assets)) { fail(`مفيش حزمة ${b.name} (${b.dir})`); continue; }
  const text = fs.readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(assets, f), 'utf8')).join('\n');
  for (const token of BUNDLE_FORBIDDEN) {
    if (text.includes(token)) fail(`«${token}» لسه في حزمة ${b.name}`);
  }
  for (const token of REQUIRED) {
    if (!text.includes(token)) fail(`«${token}» مش في حزمة ${b.name} — أزرار المواقع لازم تكون موجودة`);
  }
  pass(`حزمة ${b.name}: صفر بروكسي، وأزرار المواقع موجودة`);
}

console.log(failures === 0 ? 'NO_INAPP_BROWSER_OK' : `NO_INAPP_BROWSER_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
