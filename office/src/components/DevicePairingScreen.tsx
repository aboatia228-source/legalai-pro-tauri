import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { PairingForm } from './PairingForm';

/**
 * شاشة الربط قبل الربط (بوابة الدخول). النموذج نفسه هو PairingForm — نفس
 * المكوّن اللي في قسم «الربط والمزامنة» جوّه الإعدادات، فمفيش مكانين للنموذج.
 */
interface Props {
  onLinked: () => void;
}

export const DevicePairingScreen: React.FC<Props> = ({ onLinked }) => {
  // شاشة الربط مالهاش شريط سفلي، بس تلاشي body::after (اللي بيضبّب المحتوى
  // تحت الشريط) كان بيترسم فوق آخر 72 بكسل من الشاشة — وعلى تليفون قصير ده
  // بيغطي سطر «الربط بيتم على المكتب» وزرار الربط نفسهم، والنص يبان باهت.
  React.useEffect(() => {
    document.body.classList.add('pairing-gate-open');
    return () => document.body.classList.remove('pairing-gate-open');
  }, []);
  return (
    <div className="pairing-gate space-y-3 p-4" dir="rtl">
    <PairingForm
      onPaired={onLinked}
      beforeSubmit={
        // شريحة بسطح صريح: النص لوحده كان بيبان باهت على أرضية الكارت الزجاجية،
        // والسطر ده هو اللي بيطمّن المستخدم إن التوكن محفوظ على تليفونه.
        <div className="pairing-note flex items-center gap-1.5 rounded-lg bg-slate-950/70 px-2 py-1.5 text-[11px] font-bold text-slate-100">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
          <span>الربط بيتم على المكتب، والتوكن بيتحفظ مشفّر على التليفون.</span>
        </div>
      }
      intro={
        <div className="pairing-intro rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-950 dark:text-amber-100">
          الجهاز ده تابع للمكتب الرئيسي. اطلب من المكتب كود ربط من شاشة «المستخدمون والمزامنة»،
          وامسحه بالكاميرا أو اكتبه مع عنوان جهاز المكتب. المكتب هو اللي بيحدد دورك وصلاحياتك.
        </div>
      }
    />
    </div>
  );
};
