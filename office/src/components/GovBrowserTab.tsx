/**
 * المواقع الحكومية والقانونية — أزرار بس.
 *
 * قرار المستخدم (26 ديسمبر 2026): مفيش متصفح جوه التطبيق خالص. مفيش شاشة
 * تصفح، مفيش iframe، مفيش بروكسي على السيرفر. كل موقع زرار بيفتح في متصفح
 * النظام نفسه (نفس سلوك أي لينك خارجي) — زي قسم الموسوعة.
 *
 * الاسم `GovBrowserTab` فضل زي ما هو عشان ربط الشاشات في App ما يتغيّرش،
 * لكن مفيش أي تصفح داخلي هنا.
 */
import React from 'react';
import { Landmark, Gavel, Globe, Scale, Building2, Users, ExternalLink } from 'lucide-react';

export const GOV_URLS = {
  ppo: 'https://ppo.gov.eg',
  moj: 'https://moj.gov.eg',
  digital: 'https://digital.gov.eg',
  cc: 'https://cc.gov.eg',
  econ: 'https://elec.eecourts.gov.eg',
  dstate: 'https://esc.gov.eg',
  lawyers: 'https://egyls.com',
} as const;

interface GovSite {
  id: string;
  title: string;
  url: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}

const SITES: GovSite[] = [
  { id: 'ppo', title: 'بوابة النيابة العامة المصرية', url: GOV_URLS.ppo, icon: Landmark, description: 'تقديم العرائض الإلكترونية ومتابعة شكاوى المحامين وخدمات نيابة الأسرة.' },
  { id: 'moj', title: 'بوابة وزارة العدل المصرية', url: GOV_URLS.moj, icon: Gavel, description: 'رول الجلسات اليومي، الدوائر القضائية، ومواعيد قيد الدعاوى.' },
  { id: 'digital', title: 'بوابة مصر الرقمية', url: GOV_URLS.digital, icon: Globe, description: 'التوكيلات الرسمية، الاستعلام عن القضايا المدنية، والشهر العقاري.' },
  { id: 'cc', title: 'بوابة محكمة النقض المصرية', url: GOV_URLS.cc, icon: Scale, description: 'أحدث المبادئ القانونية وجداول الطعون بالنقض.' },
  { id: 'econ', title: 'بوابة المحاكم الاقتصادية', url: GOV_URLS.econ, icon: Building2, description: 'الدعاوى الاقتصادية عن بُعد، الإفلاس، والمنازعات التجارية.' },
  { id: 'dstate', title: 'مركز معلومات مجلس الدولة', url: GOV_URLS.dstate, icon: Landmark, description: 'طعون القضاء الإداري، مفوضي الدولة، والمحكمة الإدارية العليا.' },
  { id: 'lawyers', title: 'بوابة نقابة المحامين المصرية', url: GOV_URLS.lawyers, icon: Users, description: 'مشروع العلاج، الاشتراكات، والبطاقات ودليل المقرات.' },
];

/** فتح في متصفح النظام: مفيش أي تصفح جوه التطبيق. */
function openInSystemBrowser(url: string) {
  try {
    const capacitor = (window as any).Capacitor;
    const browser = capacitor?.Plugins?.Browser;
    if (capacitor?.isNativePlatform?.() && browser?.open) {
      void browser.open({ url });
      return;
    }
  } catch { /* مش على التليفون */ }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export const GovBrowserTab: React.FC<{
  appUiZoom?: number;
  onNotify?: (msg: string) => void;
}> = ({ onNotify }) => (
  <section className="p-4 space-y-3" dir="rtl">
    <div className="p-5 liquid-glass liquid-glass-card app-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-xl space-y-1">
      <div className="flex items-center gap-2 text-amber-400">
        <Globe className="w-5 h-5" />
        <span className="text-xs font-bold tracking-wide uppercase">المواقع الحكومية والقانونية</span>
      </div>
      <h2 className="text-xl font-black text-slate-100">افتح الموقع في متصفح جهازك</h2>
      <p className="text-xs text-slate-500 dark:text-slate-300/80 max-w-2xl leading-relaxed">
        مفيش تصفح جوه البرنامج. كل زرار تحت بيفتح الموقع الرسمي في متصفح النظام — بنفس حسابك ومتصفحك.
      </p>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
      {SITES.map((site) => {
        const Icon = site.icon;
        return (
          <button
            key={site.id}
            type="button"
            onClick={() => { openInSystemBrowser(site.url); onNotify?.(`بيتم فتح ${site.title} في المتصفح.`); }}
            title={`فتح ${site.title} في المتصفح`}
            className="text-right p-4 liquid-glass liquid-glass-card app-card rounded-2xl border border-slate-200/70 dark:border-white/10 hover:border-[var(--accent-border)] transition cursor-pointer space-y-2"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-bold text-slate-100">
                <Icon className="w-4 h-4 text-amber-400" />
                {site.title}
              </span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-300/80 leading-relaxed">{site.description}</span>
            <span className="block text-[10px] text-slate-400 font-mono" dir="ltr">{site.url}</span>
          </button>
        );
      })}
    </div>
  </section>
);
