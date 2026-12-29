/**
 * بوابة الذاكرة قبل تشغيل المحرك المحلي.
 *
 * العيب اللي الاختبار ده بيقفله: على جهاز 8 جيجا المحرك كان بيدخل LOW_MEMORY
 * ويحاول يشغّل الموديل على 2283 ميجا فاضية وهو محتاج 3355 — فالجهاز يقع، الهب
 * يتقتل، والمشرف يعيد من جديد (شاشة «محاولة من 13»). دلوقتي: لو أصغر سياق مش
 * داخل، مفيش تشغيل خالص ورسالة بتقول الأرقام واللي يقفله.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SETTINGS, MODEL, MIB } = require('../../node-services/aiModel.cjs');
const { requiredBytes, kvBytes } = require('../../node-services/aiRuntimeCli.cjs');

const toMb = (bytes: number) => Math.round(bytes / MIB);

// هندسة قريبة من اللي بتطلع من موديل المستخدم: على سياق 1024 الـKV ≈ 144 ميجا.
const geometry = { blockCount: 36, kvHeads: 8, keyLength: 128, valueLength: 128, source: 'test' };
assert.equal(toMb(kvBytes(geometry, 1024)), 144, 'الـKV على 1024 لازم يطلع 144 ميجا بالهندسة دي');
assert.equal(toMb(kvBytes(geometry, 2048)), 288, 'الـKV بيتضاعف مع السياق');

// المطلوب = الموديل المقيم + KV + احتياطي الحساب + هامش المحرك + هامش النظام
const modelMb = toMb(Math.round(MODEL.sizeBytes * SETTINGS.modelResidentRatio));
const fixedMb = toMb(SETTINGS.computeReserveBytes + SETTINGS.engineOverheadBytes + SETTINGS.osReserveBytes);
assert.equal(fixedMb, 960, 'الاحتياطيات الثابتة 960 ميجا');
const need2048 = toMb(requiredBytes(geometry, 2048));
const need1024 = toMb(requiredBytes(geometry, 1024));
assert.equal(need1024 - modelMb - fixedMb, 144, 'الفرق بين المطلوب والثابت هو الـKV بس');

// 1) جهاز المستخدم: 2283 ميجا فاضية. أصغر سياق (512) محتاج الموديل + ثابت + KV.
const smallest = SETTINGS.contextLadder[SETTINGS.contextLadder.length - 1];
const floorMb = toMb(requiredBytes(geometry, smallest));
const floorWithHeadroom = Math.round(floorMb * SETTINGS.memoryHeadroomRatio);
const freeOnHisMachine = 2283;
assert.ok(
  floorWithHeadroom > freeOnHisMachine,
  `أرضية ${floorWithHeadroom} ميجا لازم تكون أكبر من ${freeOnHisMachine} — يعني القرار: مفيش تشغيل`
);
assert.ok(floorMb > freeOnHisMachine, 'حتى من غير الهامش الأرضية أكبر من المتاح');
// الموديل لوحده + الثابت هو الحد الأدنى اللي مفيش سياق بيقلله.
assert.equal(floorMb, modelMb + fixedMb + toMb(kvBytes(geometry, smallest)), 'الأرضية = الموديل + الثابت + أصغر KV');
assert.ok(modelMb + fixedMb > freeOnHisMachine, 'الموديل + الاحتياطيات لوحدهم أكبر من المتاح على الجهاز ده');

// 2) جهاز 16 جيجا فاضي: 2048 داخل بسهولة.
const freeOn16 = 12000;
assert.ok(toMb(requiredBytes(geometry, 2048)) * SETTINGS.memoryHeadroomRatio < freeOn16, '16 جيجا فاضية: 2048 داخل');

// 3) الهامش مش صفر: ما بنبدأش على الحد بالظبط.
assert.ok(SETTINGS.memoryHeadroomRatio > 1, 'في هامش فوق المطلوب');
assert.ok(need2048 > need1024, 'السياق الأكبر بيطلب أكتر');

console.log(
  `ai memory gate: ok — موديل ${modelMb} + ثابت ${fixedMb} + KV(${smallest}) ${toMb(kvBytes(geometry, smallest))} = ${floorMb} ميجا، ` +
    `بالهامش ${floorWithHeadroom} ميجا، والمتاح على جهازه ${freeOnHisMachine} ⇒ رفض صريح مش محاولة`
);
