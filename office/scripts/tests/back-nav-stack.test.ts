/**
 * تسلسل زرار الرجوع في أندرويد (زر النظام/الجستشر).
 *
 * الاختبار بيسجّل نفس الطبقات اللي App.tsx والمكوّنات بيسجّلوها، بنفس الأولويات،
 * وبيعدّي السيناريو اللي محمد طلبه بالحرف:
 *   تبويب ← ملف قضية ← تعديل قضية ← رجوع (ملف القضية) ← رجوع (التبويب)
 *   ← رجوع (الرئيسية) ← رجوع (تنبيه «اضغط رجوع تاني للخروج») ← رجوع (تنزيل).
 * وبيتأكد كمان إن الطبقة اللي فوق بتتقفل الأول، وإن الدالة اللي الشل بينادي عليها
 * بترجع handled/exit بالنص اللي MainActivity بيفهمه.
 */
import {
  BACK_EXIT_HINT,
  BACK_EXIT_WINDOW_MS,
  BACK_ORDER,
  decideRootBack,
  installBackBridge,
  registerBackLayer,
  resetBackNav,
  runBack,
  setRootBackHandler,
  topBackLayer,
} from '../../src/lib/backNav.ts';

const failures: string[] = [];
const check = (what: string, ok: boolean, detail = '') => {
  if (!ok) failures.push(`${what}${detail ? ' — ' + detail : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail && !ok ? ' — ' + detail : ''}`);
};

// ---------------------------------------------------------------------------
// شاشة مصغّرة بنفس شكل App: نفس الأعلام، ونفس ترتيب التسجيل.
// ---------------------------------------------------------------------------
type Screen = {
  tab: string;
  details: string | null;
  caseForm: boolean;
  more: boolean;
  hint: string | null;
  armedAt: number;
};

const screen: Screen = { tab: 'cases', details: null, caseForm: false, more: false, hint: null, armedAt: 0 };
const registered = new Map<string, () => void>();

const layersOf = () => [
  { key: 'case-details', order: BACK_ORDER.caseDetails, label: 'case-details', active: screen.details !== null, run: () => { screen.details = null; } },
  { key: 'case-form', order: BACK_ORDER.formModal, label: 'case-form', active: screen.caseForm, run: () => { screen.caseForm = false; } },
  { key: 'more-menu', order: BACK_ORDER.moreMenu, label: 'more-menu', active: screen.more, run: () => { screen.more = false; } },
];

/** نفس اللي بيعمله الـeffect في React: بيسجّل المفتوح ويشيل المقفول. */
const syncLayers = () => {
  for (const layer of layersOf()) {
    const isRegistered = registered.has(layer.key);
    if (layer.active && !isRegistered) {
      registered.set(layer.key, registerBackLayer(layer.order, layer.run, layer.label));
    } else if (!layer.active && isRegistered) {
      registered.get(layer.key)!();
      registered.delete(layer.key);
    }
  }
};

/** نفس معالج App.tsx الأخير: تبويب ← الرئيسية، وبعدها تنبيه الخروج. */
const rootBack = (now: number) => () => {
  const decision = decideRootBack({ onTab: screen.tab !== 'dashboard', now, armedAt: screen.armedAt });
  screen.armedAt = decision.armedAt;
  if (decision.action === 'tab') {
    screen.tab = 'dashboard';
    return 'handled' as const;
  }
  if (decision.action === 'exit') {
    screen.hint = null;
    return 'exit' as const;
  }
  screen.hint = BACK_EXIT_HINT;
  return 'handled' as const;
};

const back = (now = Date.now()) => {
  syncLayers();
  setRootBackHandler(rootBack(now));
  return runBack();
};

// ---------------------------------------------------------------------------
// ١) السيناريو الكامل: تبويب ← ملف قضية ← تعديل قضية ← رجوع خطوة خطوة
// ---------------------------------------------------------------------------
resetBackNav();
registered.clear();
screen.tab = 'cases';
screen.details = null;
screen.caseForm = false;
screen.more = false;
screen.hint = null;
screen.armedAt = 0;

// المستخدم فتح تبويب «القضايا» ثم ملف القضية ثم «تعديل القضية».
screen.details = 'k1';
screen.caseForm = true;
syncLayers();
check('التسجيل: الطبقات المفتوحة فوق بعض بالترتيب الصح', JSON.stringify(registered.size) === '2', `المسجّل ${registered.size}`);
check('السطح دلوقتي هو فورم تعديل القضية', topBackLayer()?.label === 'case-form', String(topBackLayer()?.label));

let result = back(1000);
check('رجوع ١: قفل فورم تعديل القضية ورجع لملف القضية', result === 'handled' && !screen.caseForm && screen.details === 'k1', `result=${result} form=${screen.caseForm} details=${screen.details}`);

result = back(1100);
check('رجوع ٢: قفل ملف القضية ورجع لتبويب القضايا', result === 'handled' && screen.details === null && screen.tab === 'cases', `result=${result} details=${screen.details} tab=${screen.tab}`);

result = back(1200);
check('رجوع ٣: رجع من التبويب للرئيسية', result === 'handled' && screen.tab === 'dashboard', `result=${result} tab=${screen.tab}`);

result = back(1300);
check('رجوع ٤ في الرئيسية: تنبيه «اضغط رجوع تاني للخروج» والتطبيق لسه شغال', result === 'handled' && screen.hint === BACK_EXIT_HINT, `result=${result} hint=${screen.hint}`);

result = back(1300 + Math.floor(BACK_EXIT_WINDOW_MS / 2));
check('رجوع ٥ جوه المدة: تنزيل التطبيق (exit)', result === 'exit' && screen.hint === null, `result=${result}`);

// ---------------------------------------------------------------------------
// ٢) المدة بتخلص: الضغطة المتأخرة تبقى تنبيه من جديد مش خروج
// ---------------------------------------------------------------------------
screen.armedAt = 0;
screen.hint = null;
check('تنبيه أول', back(5000) === 'handled' && screen.hint === BACK_EXIT_HINT, String(screen.hint));
check('ضغطة بعد ما المدة خلصت: تنبيه تاني مش خروج', back(5000 + BACK_EXIT_WINDOW_MS + 1) === 'handled' && screen.hint === BACK_EXIT_HINT, String(screen.hint));
check('وضغطة وراها على طول: خروج', back(5000 + BACK_EXIT_WINDOW_MS + 500) === 'exit', 'expected exit');

// ---------------------------------------------------------------------------
// ٣) الطبقة اللي فوق بتتقفل الأول: «المزيد» فوق الفورم
// ---------------------------------------------------------------------------
resetBackNav();
registered.clear();
screen.tab = 'clients';
screen.details = null;
screen.caseForm = true;
screen.more = true;
screen.hint = null;
screen.armedAt = 0;
syncLayers();
check('قايمة «المزيد» فوق الفورم = هي السطح', topBackLayer()?.label === 'more-menu', String(topBackLayer()?.label));
back(9000);
check('رجوع: قفل «المزيد» بس والفورم لسه مفتوح', !screen.more && screen.caseForm, `more=${screen.more} form=${screen.caseForm}`);

// ---------------------------------------------------------------------------
// ٤) الدالة اللي الشل الأصلي بينادي عليها
// ---------------------------------------------------------------------------
resetBackNav();
registered.clear();
screen.tab = 'finance';
screen.details = null;
screen.caseForm = false;
screen.more = false;
screen.hint = null;
screen.armedAt = 0;
syncLayers();
setRootBackHandler(rootBack(20000));
// في المتصفح window موجود؛ في node بنحاكيه قبل تركيب الدالة.
const host = globalThis as unknown as { window?: unknown; __legalaiBack?: () => string };
host.window = globalThis;
const uninstall = installBackBridge();
check('الدالة اتركبت على window', typeof host.__legalaiBack === 'function', typeof host.__legalaiBack);
const bridge = host.__legalaiBack as () => string;
const firstPress = bridge();
check('الشل بياخد handled من الضغطة اللي رجعت تبويب', firstPress === 'handled', firstPress);
const secondPress = bridge();
check('والضغطة التانية في الرئيسية تنبيه', secondPress === 'handled', secondPress);
const thirdPress = bridge();
check('والتالتة exit', thirdPress === 'exit', thirdPress);
uninstall();
check('الفك بيشيل الدالة', host.__legalaiBack === undefined, String(host.__legalaiBack));

// ---------------------------------------------------------------------------
// ٥) طبقة بترمي استثناء ما بتطلعش المستخدم من التطبيق
// ---------------------------------------------------------------------------
resetBackNav();
const unregisterBoom = registerBackLayer(BACK_ORDER.actionMenu, () => { throw new Error('boom'); }, 'boom');
const boomResult = runBack();
check('طبقة وقعت: الرجوع يبقى handled مش exit', boomResult === 'handled', boomResult);
unregisterBoom();
check('الفك بيرجّع مفيش طبقات', topBackLayer() === null, String(topBackLayer()));

resetBackNav();
if (failures.length) {
  console.error(`\n${failures.length} فشل:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nكل فحوصات تسلسل الرجوع نجحت.');
