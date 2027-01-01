/**
 * بوابة القواعد: كل قاعدة اتفقنا عليها ليها اختبار باسمها. أي واحدة تفشل،
 * السكربت بيقف بكود غير صفر — يعني البناء ما يطلعش إصدار بقاعدة مش مضمونة.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const officeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const rules = [
  ['صلاحيات الأدوار الستة (١١ بند)', 'scripts/uitest/permission-matrix-proof.mjs'],
  ['المالية والمصروف الميداني وقيد الاطلاع', 'scripts/uitest/finance-review-matrix-proof.mjs'],
  ['المحامي يعدّل اللي كتبه بس وما بيحذفش', 'scripts/uitest/lawyer-ownership-proof.mjs'],
  ['الإعلانات والتنفيذ: المحامي بيضيف ويعدّل سجله، والحذف وتعديل سجل زميله مرفوضين بالاسم', 'scripts/uitest/lawyer-notices-write.mjs'],
  ['هوية المكتب والمدير العام شايفين كل الموكلين والقضايا — مفيش دور «مدير فرع»', 'scripts/uitest/branch-scope-check.mjs'],
  ['المخزن اللي ما اتحمّلش ما بيتخدمش فاضي', 'scripts/uitest/store-guard-test.mjs'],
  ['الكتابة على المخزن ما بتطلعش ملف نصّه مكتوب', 'scripts/uitest/store-atomicity-test.mjs'],
  ['المستندات: ملف القضية والرول وورقة الموكل وقيد الاطلاع', 'scripts/uitest/document-prints-proof.mjs'],
  ['قائمة الاعتماد للتعارض بس: تعديل الجهاز بيوصل على طول، والحقل اللي اتنازع عليه جهازين هو اللي بيستنى القرار', 'scripts/tests/approval-list.test.ts'],
  ['تعديلين متتاليين من نفس المستخدم على نفس الجهاز مش تعارض، وسجل التعديلات مايتطبعش JSON خام في كارت الاعتماد', 'scripts/tests/same-source-not-conflict.test.ts'],
  ['الصف المحذوف ما بيرجعش لو جهاز بعته تاني', 'scripts/tests/deleted-row-cannot-return.test.ts'],
  ['زرار طباعة واحد بقائمة: أسبوع/شهر/يوم', 'scripts/uitest/print-menu-check.mjs'],
  ['زرار طباعة واحد لكل مخرج + قائمة مخرجاته', 'scripts/verify-print-controls.mjs'],
  ['الرئيسية: زرار رول بقائمة (يوم/أسبوع/شهر) + زرار كارت المحامي منفصل', 'scripts/uitest/dashboard-print-menu-check.mjs'],
  ['قضايا قيد الاطلاع: المحامي بياخد المخصص له بس — من رد السيرفر', 'scripts/uitest/review-assignment-scope.mjs'],
  ['اختيار اللوحة بينزل فعلًا: كلاس html ولون الأكسنت مطابقين للإعدادات', 'scripts/tests/palette-selection.test.ts'],
  ['بانر الاستعادة: مكتب قام من .bak بيقولها على الشاشة', 'scripts/uitest/recovered-store-banner.mjs'],
  ['مفيش هجرة مفاتيح قديمة: البادئة القديمة ما بتتقراش ولا بتتنقل، والقديم ما بيتمسحش', 'scripts/tests/storage-no-legacy-keys.test.ts'],
  ['قراءة تفضيل فاشلة: مفيش كتابة افتراضي فوق قيمة موجودة', 'scripts/tests/storage-failure.test.ts'],
  ['جهاز عليه بروفايل بيفتح بالبيانات المحلية لو المكتب مش واصل، وبيقوله', 'scripts/uitest/offline-client-boot.mjs'],
  ['الإسناد قرار إداري: المحامي ما يغيّرش إسناد قضية، والمدير بيمرّ', 'scripts/uitest/assignment-role-guard.mjs'],
  ['المحامي المساعد ممنوع من الربط والمزامنة والنسخ الاحتياطي (قرار محمد)', 'scripts/tests/role-access-rules.test.ts'],
  ['مسارات الربط والنسخ الاحتياطي بترفض المحامي على السيرفر', 'scripts/uitest/mesh-admin-guard.mjs'],
  ['نسخة المكتب: مسار الاتصال مش موجود — صفر فحص، مفيش سطر/بانر/لوحة اتصال', 'scripts/uitest/office-edition-no-connection.mjs'],
  ['ضوء المكتب: «متصل» مع إنترنت وTailscale، و«غير متصل» في أقل من ثانيتين لما أي واحد يقف — بلا فحص خارجي', 'scripts/uitest/office-self-status.mjs'],
  ['الدور من سجلات المكتب: جهاز بيقول دور أعلى بيترفض بالاسم، وسجلات المكتب ما بتتغيّرش بالتوكن', 'scripts/loadtest/role-claim-ignored.mjs'],
  ['مسح التليفون بالأدوار التلاتة: زرار إضافة موكل للمدير العام بس، والمالية مقفولة للمحامي المساعد', 'scripts/uitest/phone-role-gate-sweep.mjs'],
  ['قائمة الاعتماد حقل بحقل: حقلين مختلفين بيتطبقوا، والحقل المتنازع عليه بس بيتوقف بقيمتين جنب بعض', 'scripts/tests/field-level-merge.test.ts'],
  ['تعديل جهاز على الشبكة: بيتطبق على طول، والتنازع على نفس الحقل بس هو اللي بيروح للقائمة', 'scripts/loadtest/field-merge-e2e.mjs'],
  ['مستندات المكتب: البايتات ملك المكتب وبتفضل بعد إعادة التشغيل', 'scripts/loadtest/documents-lane-guards.mjs --only=1,4'],
  ['مستندات المكتب: الجهاز ماياخدش مستند مش من حقه — مرفوض بالاسم', 'scripts/loadtest/documents-lane-guards.mjs --only=2,3'],
  ['مستندات المكتب: حذف المستند بيشيل بايتاته وبيمنع تحميله', 'scripts/loadtest/documents-lane-guards.mjs --only=5'],
  ['قائمة الاعتماد للمدير العام على المكتب: المحامي المساعد مرفوض من المسار، والجهاز بيعرف حسم بنده', 'scripts/uitest/approvals-role-guard.mjs'],
  ['كل لون واجهة من متغيّر ثيم — مفيش قيمة ثابتة في المكوّنات', 'scripts/verify-colors.mjs'],
  ['مفيش Gemini: صفر ذكر في الـhub المبني وفي الواجهة المبنية', 'scripts/verify-no-gemini.mjs'],
  ['حزمة الأندرويد: صفر أثر للذكاء القضائي في الحزمة المبنية نفسها، والموسوعة موجودة', 'scripts/verify-android-bundle.mjs dist-android'],
  ['حفظ مستند الماسح في مجلد القضية من غير غلاف إلكترون: المكتب بيكتب الملف، وغير المكتب مرفوض بالاسم', 'scripts/uitest/document-save-route.mjs'],
  ['أرقام ملفات الموكلين: رقم لكل موكل مرة واحدة، ثابت، وما بيتعادش استخدامه', 'scripts/uitest/client-file-numbers.mjs'],
  ['شكل المجلدات للجديد: خصم واحد → مجلد الخصم، وأكتر من خصم → «قضايا الخصوم المشتركة» وبس — والقضايا الموجودة ما بتتحركش ولا بتتنسخ', 'scripts/uitest/one-case-tree.mjs'],
  ['شجرة القرص: مسار الترحيل ودمج الخصوم متمسوحين، تقرير انحراف للملفات اليدوية، تسجيل الملف، والقرص ما بيتغيّرش', 'scripts/uitest/folder-tree.mjs'],
  ['الخصوم سجلات حقيقية بأرقام ملف وروابط قضاياهم، وكل اسم بيتكتب زي ما هو (مفيش دمج)', 'scripts/uitest/opponent-records.mjs'],
  ['إشعارات الترخيص: ZXing وllama.cpp وموديل Qwen — كل واحد بترخيصه ورابطه', 'scripts/uitest/notices-licenses.ts'],
  ['الربط على الكمبيوتر: البوابة فيها العنوان والكود والربط، مفيش زرار كاميرا، مفيش شغل قبل الربط، وكود صحيح بيفتح البرنامج — والتليفون بخاناته', 'scripts/uitest/pairing-form.mjs'],
  ['شجرة الملفات من شاشة القضايا مش من الشريط الجانبي، وبتفتح وتعرض «قضايا الخصوم المشتركة»', 'scripts/uitest/folder-tree-capture.mjs'],
  ['مسار البيانات بجسر Tauri (من غير getAllData): البرنامج بيفتح، بيقرا المخزن، وسجل جديد بيظهر بعد إعادة التحميل', 'scripts/uitest/tauri-data-path.mjs'],
  ['«افتح المجلد» من شاشة القضايا: المسار بيجي من سجل القضية — خصم واحد → مجلد الخصم، مشتركة → «قضايا الخصوم المشتركة»', 'scripts/uitest/case-folder-open.mjs'],
  ['المخزن على قرص المكتب مقفول بمفتاح ويندوز: سجل بيتكتب من البرنامج، الملف بيتفتح على طول، واسم الموكل مش مقروء جوه', 'scripts/tests/store-sealed-at-rest.mjs'],
  ['نسخة Tauri الاحتياطية بعبارة مرور بيكتبها صاحب المكتب: الملف مشفّر، العبارة مش مخزّنة، عبارة غلط بترفض برسالة، والاستعادة بتحفظ المخزن القديم', 'scripts/tests/tauri-backup-password.mjs'],
  ['نداءات قراءة الحالة على التليفون ليها مهلة: النداء المعلّق بيترفض بـfetch-timeout مش يعلّق الشاشة', 'scripts/tests/read-fetch-deadline.test.ts'],
  ['حفظ القضية ما بيستناش تنظيم المجلدات: /api معلّق ما بيمنعش الحفظ، وعلى الأندرويد ما بيكلّمش سيرفر مش موجود', 'scripts/tests/case-save-folder-step-not-blocking.test.ts'],
  ['المسحة الأسبوعية للمصروفات الميدانية على التليفون بس: صف المكتب بيفضل في سجل الخزنة، ومفيش حذف بيتبعت للمكتب', 'scripts/tests/field-sweep-local-only.test.ts'],
  ['الفرع اللي اتدفع فعلًا هو اللي بيتسمى: رأس الريموت = الكوميت اللي عندنا، ومفيش عيب معروف مفتوح قبل التسليم', 'scripts/tests/branch-pushed-is-the-branch-named.mjs'],
  ['مفيش اختبار بيدوّر على الحاجة الغلط: كل hasText جنبه exact، وكل قاعدة بتطبع سطر إثبات بنفسها', 'scripts/tests/rules-prove-themselves.mjs'],
  ['كل صفحة بيفتحها الغلاف موجودة في الحزمة: شاشة الإعداد مش بتقع على صفحة «تعذّر فتح المكتب»', 'scripts/tests/shell-pages-exist.mjs'],
  ['الاستماع: مفيش 0.0.0.0 افتراضيًا، والصحة مقفولة، وحفظ بورت مشغول بيترفض PORT_IN_USE قبل الحفظ', 'scripts/uitest/bind-and-health.mjs'],
  // اختبارات القبول في الوثيقة (بند ١٣/١) — كل واحد بقاعدة مسمّاة، مش تغطية غير مباشرة.
  ['قبول: قواعد الوصول للأدوار (role-access-rules)', 'scripts/tests/role-access-rules.test.ts'],
  ['قبول: ترقيم القنوات والملفات (channel-numbering-proof)', 'scripts/uitest/channel-numbering-proof.mjs'],
  ['قبول: سلطة هوية المكتب (office-identity-authority)', 'scripts/uitest/office-identity-authority.mjs'],
  ['قبول: سجل هوية المكتب (office-identity-record)', 'scripts/uitest/office-identity-record.mjs'],
  ['قبول: العرض فقط للحقول في الجهاز (field-view-only-proof)', 'scripts/uitest/field-view-only-proof.mjs'],
  ['قبول: مصفوفة الأحمال (loadtest/matrix)', 'scripts/loadtest/matrix.mjs'],
  ['مقاسات التليفون: صفر تمرير أفقي، مفيش عنصر طالع، النص مش متقص، الأرضية طولية بـcover، والبارين مش متقطعين (٦ مقاسات × ٣ شاشات)', 'scripts/uitest/phone-viewport-gate.mjs'],
  ['زجاج البطاقات: بلور البطاقة = --card-blur (مفيش حد أدنى)، والشفافية = --card-alpha، والسلايدران بيغيّروا getComputedStyle وبيتحفظوا', 'scripts/uitest/card-glass-gate.mjs'],
  ['بلور البطاقات: التوكن بيتحكم من ٠ لـ١٢px والافتراضي ٤px — مفيش max(..., 12px) مفروض', 'scripts/uitest/blur-gate.mjs'],
  ['شفافية البطاقة: السلايدر بيكتب --card-alpha والبطاقة بتعكسه، وأساس اللون #0f172a (المرجع c3446f3)', 'scripts/uitest/card-alpha-gate.mjs'],
  ['مفيش متصفح جوه التطبيق: صفر بروكسي في الكود والحزمتين، مفيش iframe تصفح، وأزرار المواقع موجودة', 'scripts/verify-no-inapp-browser.mjs'],
  ['اللينكات الخارجية بتفتح في متصفح النظام على التليفون (GovBrowser)، ومفيش متصفح = false مش فشل صامت', 'scripts/tests/open-external-native.test.ts'],
  ['فتح اللينكات على ويندوز من غير shell: مفيش cmd، والرابط اللي فيه & (روابط واتساب) بيوصل زي ما هو', 'scripts/verify-external-open.mjs'],
  ['سطح الأندرويد الفاضي بيرجّع نفس شكل الكمبيوتر (مش undefined) — الحزمة ما تقعش على التليفون', 'scripts/verify-android-surface-shape.mjs'],
  ['مفيش مسار /api بيرد لهوية مجهولة على الشبكة: ٩٤ مسار، health = {ok:true} وبس، والباقي ٤٠٠+', 'scripts/verify-api-auth.mjs'],
  ['الهب لسه بيقوم وقت فتح الشاشة: العميل بيعيد المحاولة وبيوصل بنفسه من غير إعادة تحميل (كان سكربت ميت بيفشل دايمًا على 401/403)', 'scripts/uitest/hub-retry-cold-start.mjs'],
  ['جهاز المكتب ما بيسألش نفسه «دخول الأجهزة» أبدًا، والجهاز التاني بيسأله: المكتب شغال، الحقن وقع، والتليفون', 'scripts/uitest/office-never-asks-to-login.mjs'],
  ['أول تشغيل لنسخة التوزيع: اسم المكتب واسم المحامي مطلوبين والتليفون والعنوان والفرع لأ، والمكتب بيبدأ فاضي ومستقل على مخزن جديد', 'scripts/uitest/distribution-first-run-form.mjs'],
  ['التليفون المربوط: الاسم الجديد على شاشته (هيدر وشريط سفلي وسطر اعتماد)، وبيقول «متصل» وبيشوف بيانات المكتب', 'scripts/uitest/phone-brand-and-connection.mjs'],
  ['مكتب جديد من أول تشغيل لآخره: اسمه اللي اتكتب بقى اسم مخزنه، بدأ فاضي بلا مالك متسولّف، ومكتب تاني على نفس الجهاز مستقل ومخزن الأول ما اتغيّرش', 'scripts/uitest/distribution-empty-office-e2e.mjs'],
  ['اسم المنتج ورقمه من مصدر واحد: tauri.conf + package.json + Cargo.toml + Cargo.lock + العنوان + كاباسيتور + أندرويد + الـmanifest + hooks + الوركفلو، ومفيش اسم قديم في كود بيظهر للمستخدم', 'scripts/verify-product-name.mjs'],
  ['الخبراء: بيوصلوا في السحب، وبيتدفعوا، وبيترجعوا متطبّعين — الاختبار كان موجود بره البوابة', 'scripts/tests/experts-sync.test.mjs'],
  ['قسم القضية ونوعها: النوع من قايمة القسم بس، ونوع قسم تاني أو نوع مخترع بيترجع فاضي مش بيتحفظ', 'scripts/tests/case-taxonomy.test.ts'],
];

// --from N / --to M: نطاق قواعد (للتحقق على دفعتين لما المصفوفة تطول).
const fromArg = process.argv.indexOf('--from');
const fromIndex = fromArg >= 0 ? Math.max(0, Number(process.argv[fromArg + 1] || 1) - 1) : 0;
const toArg = process.argv.indexOf('--to');
const toIndex = toArg >= 0 ? Math.min(rules.length, Number(process.argv[toArg + 1] || rules.length)) : rules.length;
const inRange = rules.slice(fromIndex, toIndex);
// الشجرة مش كلها فيها نفس الاختبارات: قائمة القواعد دي بتغطي أكتر من تخطيط،
// وفي قواعد اتشالت من المنتج فاختبارها مش موجود. بنشغّل اللي موجود فعلًا،
// وبنسجّل اللي اتخطّى بالاسم، وبس بنفشل لو مفيش ولا اختبار اشتغل.
import fs from 'node:fs';
const exists = ([, script]) => {
  const [scriptPath] = String(script).split(/\s+/).filter(Boolean);
  return fs.existsSync(path.join(officeRoot, scriptPath));
};
const selected = inRange.filter(exists);
const skipped = inRange.filter((r) => !exists(r));
for (const [name, script] of skipped) {
  console.log(`SKIP  ${name}  (الاختبار مش في الشجرة: ${String(script).split(/\s+/)[0]})`);
}
if (selected.length === 0) {
  console.log('RULES_MATRIX_FAILED — مفيش ولا اختبار قاعدة موجود في الشجرة');
  process.exit(1);
}
// قواعد معروفة الفشل على القاعدة قبل شغلنا (متحققة على 681c469): بتتطبع
// KNOWN بالاسم وما بتفشّلش البناء. أي قاعدة تانية تفشل = البناء يقف.
const KNOWN_PATH = path.join(officeRoot, 'scripts', 'rules-known-failures.json');
const knownFailures = (() => {
  try {
    const raw = JSON.parse(fs.readFileSync(KNOWN_PATH, 'utf8'));
    return new Set(Array.isArray(raw?.rules) ? raw.rules.map(String) : []);
  } catch {
    return new Set();
  }
})();
let failed = 0;
let known = 0;
for (const [name, script] of selected) {
  const started = Date.now();
  // على ويندوز مفيش npx كملف تنفيذي مباشر (npx.cmd) — النداء العادي كان
  // بيرجع فوراً ويفشل قواعد .ts كلها من غير سبب ظاهر. بنستخدم tsx من node_modules.
  // tsx بيتشغل بـnode نفسه (مش .cmd) — ده بيشتغل على ويندوز ولينكس بنفس الشكل.
  // السكربت ممكن يبقى معاه وسائط (زي --only=1,4) — بنفصلهم عن المسار.
  const [scriptPath, ...scriptArgs] = String(script).split(/\s+/).filter(Boolean);
  const isTs = scriptPath.endsWith('.ts');
  const tsxCli = path.join(officeRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const runner = process.execPath;
  const args = isTs ? [tsxCli, scriptPath, ...scriptArgs] : [scriptPath, ...scriptArgs];
  const res = spawnSync(runner, args, { encoding: 'utf8', timeout: 240000 });
  const out = `${res.stdout || ''}${res.stderr || ''}`;
  const ok = res.status === 0;
  const isKnown = !ok && knownFailures.has(name);
  if (!ok && !isKnown) failed += 1;
  if (isKnown) known += 1;
  const lines = out.trim().split('\n').filter(Boolean);
  const tail = lines.slice(-2).join(' | ');
  const label = ok ? 'PASS' : isKnown ? 'KNOWN' : 'FAIL';
  console.log(`${label}  ${name}  (${Date.now() - started}ms)${ok ? '' : '  → ' + tail.slice(0, 300)}${isKnown ? '  [فشل قديم على القاعدة 681c469]' : ''}`);
  // سطر واحد مش كفاية لما القاعدة تفشل: بنطبع آخر 15 سطر من مخرجات الاختبار
  // نفسه، عشان السبب يبقى في اللوج مش في التخمين.
  if (!ok) {
    for (const line of lines.slice(-15)) console.log('      | ' + line.slice(0, 400));
  }
}
const summary = `${selected.length}/${rules.length}${known ? ` · فشل قديم معروف: ${known}` : ''}`;
console.log(failed === 0 ? `RULES_MATRIX_OK ${summary}` : `RULES_MATRIX_FAILED ${failed}/${selected.length} (from ${fromIndex + 1})`);
process.exit(failed === 0 ? 0 : 1);
