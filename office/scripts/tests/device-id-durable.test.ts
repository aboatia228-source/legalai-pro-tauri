/**
 * معرّف جهاز المكتب: الملف هو المرجع، مش تخزين الـwebview.
 *
 * القياس هنا من برّه الشاشة: بنشغّل نفس الموديول اللي الهب بيستخدمه على مجلد
 * بيانات حقيقي، وبنثبت الحالات اللي العيب كان بيظهر فيها:
 *  - أول استخدام بياخد المعرّف اللي الواجهة شغالة بيه (ترقية من غير فصل ربط).
 *  - بعد مسح الكاش (الواجهة بقت بمعرّف تاني) المعرّف بيفضل هو هو.
 *  - مفيش معرّف مقدَّم: بيتولّد واحد مرة واحدة وبس.
 *  - ملف تالف هو الطريق الوحيد لتغيير المعرّف.
 * وكمان بنفحص إن الشاشة والهب بيعتمدوا الملف ده فعلاً (مش localStorage).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  DEVICE_ID_FILE,
  deviceIdFilePath,
  ensureDurableDeviceId,
  isDurableDeviceId,
  machineLabel,
  readDurableDeviceId,
} from '../../src/server/deviceId';

const require = createRequire(import.meta.url);
const officeFile = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const crashLog = require('../../node-services/crashLog.cjs');

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

const freshDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'device-id-'));

check('أول استخدام بياخد المعرّف اللي الواجهة شغالة بيه ويكتبه في ملف', () => {
  const dir = freshDir();
  const result = ensureDurableDeviceId(dir, 'dev_0123456789abcdef');
  assert.equal(result.deviceId, 'dev_0123456789abcdef');
  assert.equal(result.adopted, true);
  assert.equal(result.created, true);
  assert.equal(result.persistError, '');
  assert.equal(readDurableDeviceId(dir), 'dev_0123456789abcdef');
  // الملف في مجلد البيانات نفسه، جنب سجل هوية المكتب.
  assert.equal(deviceIdFilePath(dir), path.join(dir, DEVICE_ID_FILE));
});

check('مسح الكاش ما بيغيّرش المعرّف: الواجهة بقت بمعرّف جديد والملف بيرد القديم', () => {
  const dir = freshDir();
  ensureDurableDeviceId(dir, 'dev_aaaaaaaaaaaaaaaa');
  // الواجهة بعد مسح الكاش بتقدّم معرّف مختلف (اللي كان بيحصل قبل الإصلاح).
  const afterClear = ensureDurableDeviceId(dir, 'dev_bbbbbbbbbbbbbbbb');
  assert.equal(afterClear.deviceId, 'dev_aaaaaaaaaaaaaaaa');
  assert.equal(afterClear.created, false);
  // وإعادة تثبيت (مفيش معرّف مقدَّم خالص) نفس الحكاية.
  const afterReinstall = ensureDurableDeviceId(dir, '');
  assert.equal(afterReinstall.deviceId, 'dev_aaaaaaaaaaaaaaaa');
});

check('مفيش معرّف مقدَّم: بيتولّد واحد مرة واحدة وبيفضل ثابت', () => {
  const dir = freshDir();
  const first = ensureDurableDeviceId(dir, '');
  assert.match(first.deviceId, /^dev_[a-f0-9]{16}$/);
  assert.equal(first.adopted, false);
  const second = ensureDurableDeviceId(dir, '');
  assert.equal(second.deviceId, first.deviceId);
});

check('معرّف مقدَّم مش صالح ما بيتاخدش (مسافات أو رموز غريبة)', () => {
  const dir = freshDir();
  const result = ensureDurableDeviceId(dir, 'dev 123 / غير صالح');
  assert.match(result.deviceId, /^dev_[a-f0-9]{16}$/);
  assert.equal(result.adopted, false);
  assert.equal(isDurableDeviceId('dev 123'), false);
  assert.equal(isDurableDeviceId(''), false);
  assert.equal(isDurableDeviceId('dev_ok-1.2:3'), true);
});

check('ملف تالف هو الطريق الوحيد لتغيير المعرّف، وبيتصحح لوحده', () => {
  const dir = freshDir();
  const first = ensureDurableDeviceId(dir, 'dev_1111111111111111');
  fs.writeFileSync(deviceIdFilePath(dir), '', 'utf-8');
  assert.equal(readDurableDeviceId(dir), '');
  const repaired = ensureDurableDeviceId(dir, '');
  assert.match(repaired.deviceId, /^dev_[a-f0-9]{16}$/);
  assert.notEqual(repaired.deviceId, first.deviceId);
  assert.equal(readDurableDeviceId(dir), repaired.deviceId);
});

check('ملف مؤقت متروك من عملية اتقتلت ما بيلخبطش القراءة', () => {
  const dir = freshDir();
  const id = ensureDurableDeviceId(dir, 'dev_2222222222222222').deviceId;
  fs.writeFileSync(`${deviceIdFilePath(dir)}.999.tmp`, 'dev_ffffffffffffffff', 'utf-8');
  assert.equal(readDurableDeviceId(dir), id);
  assert.equal(ensureDurableDeviceId(dir, 'dev_3333333333333333').deviceId, id);
});

check('اسم الجهاز تسمية للعرض بس: قصير ومن غير نقطة النطاق', () => {
  const label = machineLabel();
  assert.equal(label.includes('.'), false);
  assert.ok(label.length <= 64);
  assert.ok(label.length > 0);
});

check('سجل الأعطال بيحمل المعرّف الدائم، وقبل أول كتابة بيحمل سبب غيابه', () => {
  const dir = freshDir();
  assert.equal(crashLog.deviceTag(dir), '');
  const id = ensureDurableDeviceId(dir, 'dev_4444444444444444').deviceId;
  const tag = crashLog.deviceTag(dir);
  assert.match(tag, new RegExp(`device=${id}`));
  crashLog.appendCrash(dir, 'ui:test', 'screen=cases action=save');
  const text = fs.readFileSync(path.join(dir, 'crash.log'), 'utf-8');
  assert.ok(text.includes(`device=${id}`));
  assert.ok(text.includes('screen=cases'));
});

check('الهب بيقرا المعرّف من الملف ومبيسمحش لجهاز على الشبكة ياخده', () => {
  const server = fs.readFileSync(officeFile('../../server.ts'), 'utf-8');
  assert.ok(server.includes("app.get('/api/device-id'"));
  const route = server.slice(server.indexOf("app.get('/api/device-id'"));
  const gate = route.slice(0, route.indexOf('durableOfficeDeviceId'));
  assert.ok(gate.includes('isOfficeUiRequest(req)'));
  assert.ok(gate.includes('403'));
  // الربط بيتسجل بالمعرّف الدائم، مش بمعرّف الـwebview.
  assert.ok(server.includes('function boundDeviceIdOf'));
  assert.ok(server.includes("const deviceId = boundDeviceIdOf(req);"));
});

check('الواجهة بتقدّم المعرّف الدائم على التخزين المحلي، والتليفون مساره زي ما هو', () => {
  const hubClient = fs.readFileSync(officeFile('../../src/auth/hubClient.ts'), 'utf-8');
  const body = hubClient.slice(hubClient.indexOf('function ensureDeviceIdUnsafe'));
  const durableAt = body.indexOf('durableDeviceIdOf()');
  const localAt = body.indexOf('storage.getItem(DEVICE_ID_KEY)');
  assert.ok(durableAt > 0 && localAt > durableAt, 'المعرّف الدائم لازم يتقدّم على المحلي');
  // مسار التليفون (التخزين المشفّر) قبل الاتنين ومش متغيّر.
  assert.ok(body.indexOf('isSecureStoreAvailable()') < durableAt);

  const boot = fs.readFileSync(officeFile('../../src/main.tsx'), 'utf-8');
  assert.ok(boot.includes('loadOfficeUiSecret().then(() => loadDurableDeviceId())'));
});

console.log(`\nALL PASS  ${passed} فحص لمعرّف جهاز المكتب`);
