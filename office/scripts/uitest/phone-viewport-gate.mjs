#!/usr/bin/env node
/**
 * بوابة مقاسات التليفون: مفيش حاجة تطلع بره الشاشة ولا تتقص.
 *
 * لكل مقاس (٣٢٠×٥٦٨ · ٣٦٠×٨٠٠ · ٣٩٠×٦٩٤ · ٣٩٠×٨٤٤ · ٤١٢×٩١٥ · ٤٣٠×٩٣٢) وثلاث شاشات
 * (الرئيسية، القضايا، المالية) في الوضع الغامق:
 *  ١) صفر تمرير أفقي: document.scrollWidth <= innerWidth
 *  ٢) مفيش عنصر بارز: rect.right > innerWidth أو rect.left < 0 (ما عدا جوه
 *     حاوية overflow:hidden مقصودة)
 *  ٣) الأرضية: cover + الملف الصح (طولية على التليفون) + الميزان داخل الشاشة
 *  ٤) الشريط العلوي والسفلي مش متقطعين، وآخر عنصر في الشاشة باين كامل
 *  ٥) النص ما بيتقصّش: scrollWidth <= clientWidth للحاويات النصية
 * ولقطات: ٣ مقاسات × ٣ شاشات.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startOffice, openApp } from './harness.mjs';

// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (كان بيقع ENOENT في المصفوفة).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();
// PHONE_GATE_SIZES=320x568,390x844 لتشغيل مقاسات بعينها أثناء التطوير.
const ONLY = String(process.env.PHONE_GATE_SIZES || '').split(',').map((x) => x.trim()).filter(Boolean);
const SIZES_ALL = [
  { w: 320, h: 568, name: '320x568' },
  { w: 360, h: 800, name: '360x800' },
  { w: 390, h: 694, name: '390x694-16x9' },
  { w: 390, h: 844, name: '390x844' },
  { w: 412, h: 915, name: '412x915' },
  { w: 430, h: 932, name: '430x932' },
];
const SIZES = ONLY.length ? SIZES_ALL.filter((s) => ONLY.includes(s.name) || ONLY.includes(String(s.w))) : SIZES_ALL;
const SCREENS = [
  { id: 'dashboard', label: 'الرئيسية' },
  { id: 'cases', label: 'القضايا' },
  { id: 'finance', label: 'المالية' },
];

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
};

const office = await startOffice({ role: 'general_manager', port: 4470, clients: [], cases: [] });
try {
  for (const size of SIZES) {
    for (const screen of SCREENS) {
      const app = await openApp(office.base + '/', { viewport: { width: size.w, height: size.h }, mobile: true });
      await app.page.waitForTimeout(4500);
      // التليفون: الشريط السفلي بيحمل الأيقونات والاسم مخفي — النقر بالحدث المباشر.
      const btn = app.page.locator('.app-bottombar button').filter({ hasText: screen.label, exact: false }).first();
      if (await btn.count()) { await btn.dispatchEvent('click'); }
      await app.page.waitForTimeout(2200);

      // آخر عنصر في الشاشة: بنسحب لآخر المحتوى الأول — الشاشات بتتسكرول،
      // والمطلوب إن آخر عنصر يبان كامل بعد السحب مش إنه ظاهر من غير سحب.
      await app.page.evaluate(() => {
        const main = document.getElementById('app-main');
        if (main) main.scrollTop = main.scrollHeight;
        window.scrollTo(0, document.body.scrollHeight);
      });
      await app.page.waitForTimeout(400);
      const m = await app.page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const hiddenAncestor = (el) => {
          let n = el.parentElement;
          while (n && n !== document.body) {
            const cs = getComputedStyle(n);
            if (cs.overflowX === 'hidden' || cs.overflow === 'hidden') return true;
            n = n.parentElement;
          }
          return false;
        };
        const overflow = [];
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || cs.position === 'fixed') continue;
          if (r.right > vw + 1 || r.left < -1) {
            if (hiddenAncestor(el)) continue;
            overflow.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 60), left: Math.round(r.left), right: Math.round(r.right) });
          }
        }
        const clippedText = [];
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          if (!el.childNodes.length) continue;
          const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
          if (!hasText) continue;
          const cs = getComputedStyle(el);
          if (cs.overflowX !== 'visible' || cs.whiteSpace === 'nowrap') continue;
          if (el.scrollWidth > el.clientWidth + 1) clippedText.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 40), scroll: el.scrollWidth, client: el.clientWidth });
        }
        const main = document.getElementById('app-main');
        // الأرضية بقت على هيكل التطبيق (body) مش على #app-main: كانت على
        // #app-main فمنطقة الأشرطة كانت سطح تاني بلون الثيم. الفحص بيتأكد من
        // نفس الشرط (طولية بـcover على التليفون) على العنصر اللي شايلها فعلًا،
        // ولو رجعت على #app-main الفحص هيلقطها لأنه بياخد أول عنصر عنده صورة.
        const floorEl = (() => {
          const bodyBg = getComputedStyle(document.body).backgroundImage;
          if (bodyBg && bodyBg !== 'none') return document.body;
          return main || document.body;
        })();
        const mcs = floorEl ? getComputedStyle(floorEl) : null;
        const bar = document.querySelector('.app-bottombar');
        const barRect = bar ? bar.getBoundingClientRect() : null;
        const topbar = document.querySelector('.app-topbar');
        const topRect = topbar ? topbar.getBoundingClientRect() : null;
        const lastCard = (() => {
          const cards = Array.from(document.querySelectorAll('#app-main .app-card'));
          if (!cards.length) return null;
          const r = cards[cards.length - 1].getBoundingClientRect();
          return { bottom: Math.round(r.bottom), top: Math.round(r.top) };
        })();
        return {
          vw, vh,
          docScroll: document.documentElement.scrollWidth,
          bodyScroll: document.body.scrollWidth,
          overflow: overflow.slice(0, 6),
          clippedText: clippedText.slice(0, 6),
          bgImage: mcs ? mcs.backgroundImage : '',
          bgSize: mcs ? mcs.backgroundSize : '',
          bgPos: mcs ? mcs.backgroundPosition : '',
          barBottom: barRect ? Math.round(barRect.bottom) : null,
          barTop: barRect ? Math.round(barRect.top) : null,
          topbarTop: topRect ? Math.round(topRect.top) : null,
          lastCard,
        };
      });

      const tag = `${size.name} · ${screen.label}`;
      check(`[${tag}] صفر تمرير أفقي`, m.docScroll <= m.vw && m.bodyScroll <= m.vw, `doc=${m.docScroll} body=${m.bodyScroll} vw=${m.vw}`);
      check(`[${tag}] مفيش عنصر طالع بره الشاشة`, m.overflow.length === 0, m.overflow.map((o) => `${o.tag}.${o.cls} [${o.left},${o.right}]`).join(' | '));
      check(`[${tag}] النص مش متقص`, m.clippedText.length === 0, m.clippedText.map((c) => `${c.tag}.${c.cls} ${c.scroll}>${c.client}`).join(' | '));
      check(`[${tag}] الأرضية طولية بـcover`, m.bgImage.includes('floor-dark-tall.jpg') && m.bgSize === 'cover', `${m.bgImage.slice(0, 60)} · ${m.bgSize} · ${m.bgPos}`);
      check(`[${tag}] الشريط السفلي جوه الشاشة`, m.barBottom !== null && m.barBottom <= m.vh + 1 && m.barTop >= 0, `bottom=${m.barBottom} vh=${m.vh}`);
      check(`[${tag}] الشريط العلوي مش متقطع`, m.topbarTop === null || m.topbarTop >= -1, `top=${m.topbarTop}`);
      check(`[${tag}] آخر كارت في الشاشة باين كامل`, !m.lastCard || m.lastCard.bottom <= m.vh + 1, m.lastCard ? `bottom=${m.lastCard.bottom} vh=${m.vh}` : 'مفيش كارت');

      if (['320x568', '390x844', '430x932'].includes(size.name)) {
        await app.page.screenshot({ path: path.join(SHOTS, `phone-${size.name}-${screen.id}.png`) });
      }
      await app.browser.close();
    }
  }
} finally {
  try { office.child.kill('SIGKILL'); } catch { /* مات */ }
}

if (failures === 0) console.log('PHONE_VIEWPORT_OK');
else console.log(`PHONE_VIEWPORT_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
