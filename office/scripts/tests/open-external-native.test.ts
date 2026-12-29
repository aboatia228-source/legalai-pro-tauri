/**
 * اللينكات الخارجية على التليفون: الضغط على زرار موقع لازم يبعت الرابط للبلجن
 * الأصلي GovBrowser (اللي بيحوّله Intent على متصفح الجهاز). ولو الجهاز مفيهوش
 * متصفح، الدالة بترجّع false عشان الشاشة تقول «مفيش متصفح متاح» — مش تفشل بصمت
 * ومش تقول «بيتم فتح» وهي مش بتفتح.
 *
 * الاختبار بيحاكي اللي الكاباسيتور بيحقنه فعلًا (JSExport.getPluginJS):
 * `Capacitor.Plugins.GovBrowser.openExternal` بيرجع Promise.
 */
import assert from 'node:assert/strict';

const opened: string[] = [];
const g = globalThis as any;
g.window = g;

// 1) تليفون فيه متصفح: الرابط بيوصل للبلجن زي ما هو
g.Capacitor = {
  isNativePlatform: () => true,
  Plugins: {
    GovBrowser: {
      openExternal: (options: { url: string }) => {
        opened.push(options.url);
        return Promise.resolve();
      },
    },
  },
};

const { openExternalUrl } = await import('../../src/lib/openExternal.ts');

assert.equal(await openExternalUrl('https://moj.gov.eg'), true, 'التليفون: لازم ترجّع true لما النداء يروح للبلجن');
assert.deepEqual(opened, ['https://moj.gov.eg'], 'التليفون: الرابط لازم يوصل لـGovBrowser.openExternal زي ما هو');

// 2) جهاز من غير متصفح: البلجن بيرفض → false (الشاشة بتقول «مفيش متصفح متاح»)
g.Capacitor.Plugins.GovBrowser.openExternal = () => Promise.reject(new Error('no activity to handle intent'));
assert.equal(await openExternalUrl('https://ppo.gov.eg'), false, 'من غير متصفح: لازم ترجّع false');

// 3) كمبيوتر (Tauri): المسار هو hostApi.openExternal
g.Capacitor = undefined;
let desktopUrl = '';
g.hostApi = {
  openExternal: (url: string) => {
    desktopUrl = url;
    return Promise.resolve({ success: true });
  },
};
assert.equal(await openExternalUrl('https://digital.gov.eg'), true, 'الكمبيوتر: لازم ترجّع true من hostApi');
assert.equal(desktopUrl, 'https://digital.gov.eg', 'الكمبيوتر: الرابط لازم يوصل لـhostApi.openExternal');

g.hostApi = { openExternal: () => Promise.resolve({ success: false }) };
assert.equal(await openExternalUrl('https://cc.gov.eg'), false, 'الكمبيوتر: فشل hostApi = false');

// 4) ويب عادي: مفيش متصفح نظام من هنا → false، مش نجاح كاذب
g.hostApi = undefined;
assert.equal(await openExternalUrl('https://egyls.com'), false, 'الويب: لازم ترجّع false');

// 5) لينك فاضي: مفيش أي نداء
assert.equal(await openExternalUrl(''), false, 'اللينك الفاضي: مفيش نداء');

// 6) رابط فيه `&` (زي روابط واتساب): لازم يوصل للجهاز زي ما هو — ده اللي كان
// بيتقص على ويندوز لما كان الفتح بيعدّي على cmd.
const shareUrl = 'https://wa.me/?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7&phone=201505665556&x=1';
opened.length = 0;
g.Capacitor = {
  isNativePlatform: () => true,
  Plugins: { GovBrowser: { openExternal: (options: { url: string }) => { opened.push(options.url); return Promise.resolve(); } } },
};
assert.equal(await openExternalUrl(shareUrl), true, 'رابط فيه & على التليفون: لازم ترجّع true');
assert.deepEqual(opened, [shareUrl], 'رابط فيه & على التليفون: لازم يوصل كامل مش مقصوص');

let sharedDesktopUrl = '';
g.Capacitor = undefined;
g.hostApi = { openExternal: (url: string) => { sharedDesktopUrl = url; return Promise.resolve({ success: true }); } };
assert.equal(await openExternalUrl(shareUrl), true, 'رابط فيه & على الكمبيوتر: لازم ترجّع true');
assert.equal(sharedDesktopUrl, shareUrl, 'رابط فيه & على الكمبيوتر: لازم يوصل كامل مش مقصوص');

console.log('PASS  اللينكات الخارجية بتفتح في متصفح النظام على التليفون (GovBrowser.openExternal) والفشل بيرجّع false');
console.log('OPEN_EXTERNAL_NATIVE_OK');
