import { useEffect } from 'react';

/**
 * الكورة (الميزان) مطبوعة جوه الكروت نفسها، مش وراها.
 *
 * الفكرة: صورة واحدة ثابتة على قد الشاشة، وكل كارت بيعرض بس الشريحة اللي
 * مقابله منها، فالكروت اللي جنب بعض بيكمّلوا الصورة. عشان كده الخلفية
 * بتتحسب لكل كارت من مكانه على الشاشة (getBoundingClientRect) — لأن
 * background-attachment: fixed مرفوض جوه أي عنصر عليه backdrop-filter.
 *
 * الحساب بيتعاد على السكرول والريزيس وأي كارت جديد يظهر، مرة واحدة في الفريم.
 */
const SELECTOR = '.liquid-glass-card';

function sphereBox(phone: boolean) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const base = phone ? w : Math.min(w, h);
  const s = base * (phone ? 1.55 : 1.15);
  const cx = w * 0.5;
  const cy = h * (phone ? 0.5 : 0.52);
  return { s, x: cx - s / 2, y: cy - s / 2 };
}

export function useSpherePrint(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    // public/assets — الرابط بيتحسب من document.baseURI مش من BASE_URL.
    // في نسخة الـEXE (file:// أو بروتوكول تاوري) BASE_URL بيرجع '/' فالملف
    // بيتحوّل لـ/assets/... ومش بيتلاقى، والنتيجة إن الكورة بتختفي خالص.
    // new URL(..., document.baseURI) بيشتغل في الاتنين.
    let imgUrl = 'assets/sphere-cut.png';
    try {
      imgUrl = new URL('assets/sphere-cut.png', document.baseURI).href;
    } catch {
      /* fallback للنسبي */
    }
    root.style.setProperty('--sp-img', `url("${imgUrl}")`);
    root.setAttribute('data-sphere-print', 'on');

    const isPhone = () => window.matchMedia('(max-width: 767px)').matches;
    let raf = 0;

    // طبقة الأرضية: نفس الصورة ونفس التحويل بالظبط، بس على مستوى الصفحة،
    // فالفراغات والهوامش بين الكروت بتكمّل النقش. التحويل بيتحسب مرة واحدة
    // في paint وبيتوزّع على الكروت وعلى الأرضية — عشان ما يحصلش انزياح
    // بين الطبقتين ويبان خط مزدوج عند حدود الكارت.
    let floor = document.getElementById('sphere-floor');
    if (!floor) {
      floor = document.createElement('div');
      floor.id = 'sphere-floor';
      floor.setAttribute('aria-hidden', 'true');
    }
    // الطبقة لازم تعيش جوه .app-zoom-root: الـroot ده ليه خلفية معتمة، وأي طبقة
    // بره بتترسم تحته فبتختفي في أي مساحة فاضية (زي تحت جدول الجلسات). ولو
    // الـhook اشتغل قبل ما الـroot يترسم بننقلها له أول ما يظهر.
    const host = document.querySelector('.app-zoom-root');
    if (host && floor.parentElement !== host) host.insertBefore(floor, host.firstChild);
    else if (!host && !floor.parentElement) document.body.insertBefore(floor, document.body.firstChild);

    const paint = () => {
      raf = 0;
      // كل فريم: لو الـroot ظهر بعد أول رسم، انقل الأرضية جواه (فوق خلفيته).
      const rootHost = document.querySelector('.app-zoom-root');
      if (floor && rootHost && floor.parentElement !== rootHost) rootHost.insertBefore(floor, rootHost.firstChild);
      const g = sphereBox(isPhone());
      const size = `${g.s.toFixed(1)}px`;
      if (floor) {
        floor.style.backgroundImage = `var(--sp-img)`;
        floor.style.backgroundSize = `${size} ${size}`;
        floor.style.backgroundPosition = `${g.x.toFixed(1)}px ${g.y.toFixed(1)}px`;
      }
      const cards = document.querySelectorAll<HTMLElement>(SELECTOR);
      cards.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom < -60 || r.top > window.innerHeight + 60 || r.width < 40 || r.height < 30) return;
        // الطبقة ::after بتقعد جوه الحدود (padding box)، فأصلها هو r.left +
        // clientLeft مش r.left. من غير الطرح ده الطبعة بتزح ١px عن الأرضية
        // عند كل حد كارت، وده اللي كان بيبان كأن الكورة مقطوعة.
        const originX = r.left + el.clientLeft;
        const originY = r.top + el.clientTop;
        // التطبيق شغال بـzoom على .app-zoom-root (--ui-zoom، حاليًا 0.85).
        // getBoundingClientRect بيرجّع البكسل المرئي، لكن background-position
        // بتتطبّق في مساحة الـlayout، فالمرئي = 0.85 × القيمة. يعني أصل الكارت
        // (المرئي) بيتحسب مرتين لو استخدمنا r.left زي ما هو، والطبعة بتزح
        // بمقدار 0.176 × مسافة حد الكارت عن الشمال (≈٣٥ بكسل في كروت
        // الإحصائيات على التليفون، و≈١٨٠ على الكمبيوتر). عشان كده بنضرب
        // الأصل في z = offsetWidth / rect.width = 1/zoom.
        const zx = r.width > 0 ? el.offsetWidth / r.width : 1;
        const zy = r.height > 0 ? el.offsetHeight / r.height : 1;
        const z = zx > 0.1 && zx < 10 ? zx : zy > 0.1 && zy < 10 ? zy : 1;
        el.style.setProperty('--sp-s', size);
        el.style.setProperty('--sp-x', `${(g.x - originX * z).toFixed(1)}px`);
        el.style.setProperty('--sp-y', `${(g.y - originY * z).toFixed(1)}px`);
      });
    };

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(paint);
    };

    paint();
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    document.addEventListener('scroll', schedule, true);
    // البلِت والوضع بيتغيروا كلاس على <html> — لازم الطبعة تتحسب تاني معاهم.
    const mo = new MutationObserver(schedule);
    try {
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-glass', 'data-theme-mode'] });
    } catch {}
    // تبديل التليفون/الكمبيوتر (نقطة ٧٦٨) مش شرط يجيب resize على كل متصفح.
    const mq = window.matchMedia('(max-width: 767px)');
    const onMq = () => schedule();
    try { mq.addEventListener('change', onMq); } catch { (mq as any).addListener?.(onMq); }
    // لو كارت نفسه اتغيّر مقاسه (فتح/قفل تفاصيل، تغيير خط) الطبعة تتحسب تاني.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (ro) document.querySelectorAll(SELECTOR).forEach((el) => ro.observe(el));
    const roTimer = window.setTimeout(() => {
      if (ro) document.querySelectorAll(SELECTOR).forEach((el) => ro.observe(el));
    }, 1500);

    return () => {
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      document.removeEventListener('scroll', schedule, true);
      try { mq.removeEventListener('change', onMq); } catch { (mq as any).removeListener?.(onMq); }
      window.clearTimeout(roTimer);
      if (ro) ro.disconnect();
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
      root.removeAttribute('data-sphere-print');
      if (floor && floor.parentNode) floor.parentNode.removeChild(floor);
    };
  }, [enabled]);
}
