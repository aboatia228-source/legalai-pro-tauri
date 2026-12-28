'use strict';
/**
 * الموديل المحلي وإعداداته — مكان واحد بيتشارك فيه غلاف إلكترون وسكربت
 * التشغيل اللي بيشتغل في نسخة Tauri. مفيش أي اعتماد على إلكترون هنا.
 *
 * أرقام الذاكرة هنا مش تخمين: هندسة الموديل (عدد الطبقات وعدد رؤوس KV وأطوال
 * المفاتيح) بتتقرا من ملف GGUF نفسه وقت التشغيل، وحجم الـKV بيتحسب منها
 * بالظبط للسياق اللي هنشتغل عليه. اللي بيفضل تقديري هو تجهيز المحرك
 * (computeReserveBytes) وهامش العملية (engineOverheadBytes).
 */
const MODEL = {
  id: 'jais3-3.7b',
  fileName: 'Jais-3-3.7B.i1-IQ3_XS.gguf',
  url: 'https://huggingface.co/mradermacher/Jais-3-3.7B-i1-GGUF/resolve/main/Jais-3-3.7B.i1-IQ3_XS.gguf',
  // نفس موديل Jais-3-3.7B بكوانت أصغر (IQ3_XS، 2.36 جيجا بدل 3.16) عشان يدخل
  // في 8 جيجا مع 3.8 متاح. المستودع الرسمي مفيهوش Q3.
  sizeBytes: 2360290720,
  sha256: '7db53c9da33346b38d8144a7abba38a5e02d1ef88e261a6e9e0eab03d539454d',
};

/** موديلات قديمة بتتشال من القرص بعد ما الجديد يتحقق (بتوفر مساحة). */
const OBSOLETE_MODEL_FILES = ['Jais-3-3.7B-Q4_K_M.gguf'];

const MIB = 1024 * 1024;

const SETTINGS = {
  // 2048 مش 4096: الـKV بيتنصّف، والموديل بيتقرا بـmmap فمش لازم يتحجز في
  // الرام كله قبل ما يشتغل.
  contextSize: 2048,
  // لو 2048 مش داخل في المتاح، بنجرب 1024 لوحدنا قبل ما نفشل.
  contextLadder: [2048, 1024],
  // llama.cpp بيحجز الـKV مرة واحدة عند التحميل (مفيش وضع lazy)، فالتقليل
  // بييجي من السياق نفسه. لو احتجنا خطوة كمان: cache-type-k/v = q8_0
  // بينصّف الـKV تاني (بيتظبط من هنا).
  kvCacheType: null,
  // mmap صريح: الصفحات بتيجي من الملف على قد الحاجة، والوندوز يقدر يشيلها
  // من الرام تحت الضغط بدل ما التطبيق يفشل.
  loadMode: 'mmap',
  parallel: 1,
  temperature: 0.3,
  maxTokens: 900,
  timeoutMs: 300000,
  // تقديرات مش قياسات: بفر تجهيز المحرك على معالج فقط لموديل 3.7B بحجم 2560.
  computeReserveBytes: 320 * MIB,
  engineOverheadBytes: 128 * MIB,
};

module.exports = { MODEL, SETTINGS, MIB, OBSOLETE_MODEL_FILES };
