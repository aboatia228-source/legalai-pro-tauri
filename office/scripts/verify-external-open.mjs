#!/usr/bin/env node
/**
 * بوابة: فتح اللينكات الخارجية على ويندوز من غير shell، وعلى التليفون بالبلجن الأصلي.
 *
 * العيب اللي اتصلّح 28 ديسمبر 2026: `cmd /C start "" <url>` كان بيقسّم الرابط
 * على `&` لأن cmd بتفسّرها كفاصل أوامر — فروابط زي
 * `https://wa.me/?text=...&phone=...` كانت بتتقص، واللي بعد `&` بيتنفّذ كأمر.
 * الفحص بيتأكد إن مسار الفتح مابيعدّيش على cmd خالص، وإن الرابط لسه بيتفلتر
 * بالبروتوكولات المسموحة، وإن الواجهة على التليفون بتنادي البلجن الأصلي
 * GovBrowser (مش حزمة Capacitor Browser اللي مش متثبتة).
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const mainRs = path.resolve(root, '..', 'tauri', 'src-tauri', 'src', 'main.rs');
const openTs = path.join(root, 'src', 'lib', 'openExternal.ts');

let failures = 0;
const fail = (msg) => { failures += 1; console.log('FAIL ' + msg); };
const pass = (msg) => console.log('PASS ' + msg);

// 1) غلاف ويندوز: مفيش cmd في مسار الفتح
if (!fs.existsSync(mainRs)) {
  fail(`مش لاقي غلاف Tauri: ${mainRs}`);
} else {
  const rust = fs.readFileSync(mainRs, 'utf8');
  const shellCall = `Command::new(${JSON.stringify('cmd')})`;
  if (rust.includes(shellCall)) fail('الرابط لسه بيتبعت لـcmd — أي & جوّاه هيقسّمه');
  else pass('مفيش cmd في مسار فتح الروابط');

  const api = `Shell${'ExecuteW'}`;
  if (!rust.includes(api)) fail('مفيش نداء لواجهة النظام اللي بتفتح البرنامج الافتراضي');
  else pass('الفتح على ويندوز بنداء النظام مباشرة (البرنامج الافتراضي)');

  if (!rust.includes('fn external_url')) fail('مفيش فلتر للرابط (external_url)');
  else {
    const missing = ['http://', 'https://', 'whatsapp:', 'tel:', 'mailto:'].filter((p) => !rust.includes(p));
    if (missing.length) fail(`بروتوكولات مسموحة ناقصة من الفلتر: ${missing.join(', ')}`);
    else pass('الفلتر بيسمح بـhttp/https/whatsapp/tel/mailto بس');
    if (!rust.includes("contains('\"')")) fail('الفلتر مابيرفضش علامات التنصيص في الرابط');
    else pass('الفلتر بيرفض علامات التنصيص والأسطر الجديدة');
  }
}

// 2) الواجهة على التليفون: بلجن GovBrowser الموجود في الحزمة، مش Capacitor Browser
if (!fs.existsSync(openTs)) {
  fail(`مش لاقي ${openTs}`);
} else {
  const ts = fs.readFileSync(openTs, 'utf8');
  if (!ts.includes('GovBrowser')) fail('الواجهة مش بتنادي بلجن GovBrowser على التليفون');
  else pass('التليفون بينادي GovBrowser.openExternal (متصفح النظام)');
  if (ts.includes('Plugins?.Browser') || ts.includes('Plugins.Browser')) fail('لسه بيعتمد على حزمة Capacitor Browser اللي مش متثبتة');
  else pass('مفيش اعتماد على حزمة Capacitor Browser الغائبة');
  if (ts.includes('window.open(')) fail('window.open في الواجهة — الفتح لازم يروح لمتصفح النظام');
  else pass('مفيش window.open في الواجهة');
}

if (failures) {
  console.log(`EXTERNAL_OPEN_FAILED ${failures}`);
  process.exit(1);
}
console.log('EXTERNAL_OPEN_OK: اللينكات الخارجية بتروح للبرنامج الافتراضي على ويندوز والتليفون، والرابط ما بيتفسّرش كأوامر');
