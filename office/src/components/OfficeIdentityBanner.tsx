import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { isNativeShell } from '../lib/hubEndpoint';

/**
 * بانر هوية المكتب: لو السجل اللي بيدي المكتب صلاحيته ما قامش، الشاشة بتقولها
 * بصوت عالي — «المكتب مش قادر يثبت هويته» — بدل ما كل كتابة ترفض بصمت
 * (refused.identity) والشاشة تبان فاضية. بيقرأ من /api/health كل نص دقيقة.
 */
export const OfficeIdentityBanner: React.FC = () => {
  const [failure, setFailure] = React.useState<{ error: string } | null>(null);

  React.useEffect(() => {
    if (isNativeShell()) return; // التليفون مش جهاز المكتب
    let alive = true;
    const read = async () => {
      try {
        const res = await fetch('/api/health', { headers: { 'Cache-Control': 'no-store' } });
        if (!res.ok) return;
        const body = await res.json();
        const identity = body?.officeIdentity;
        if (!alive || !identity) return;
        setFailure(identity.ok ? null : { error: String(identity.error || '') });
      } catch {
        /* لو المكتب نفسه مش متاح، ده مش موضوع البانر ده */
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!failure) return null;
  return (
    <div className="app-status-banner fixed top-0 inset-x-0 z-[75] px-3 py-2 text-[12px] font-bold flex items-start gap-2 shadow-lg" dir="rtl">
      <ShieldAlert className="app-status-banner__icon w-4 h-4 shrink-0 mt-0.5" />
      <span className="leading-5">
        المكتب مش قادر يثبت هويته، فمفيش كتابة على البيانات.
        {failure.error ? (
          <>
            {' '}
            <bdi className="font-mono text-[11px]" dir="ltr">{failure.error}</bdi>
          </>
        ) : null}
        <br />
        <span className="font-normal">أي حاجة تتكتب دلوقتي مش هتوصل للمخزن. شغّل أداة إصلاح هوية المكتب، وبعدها أعد فتح البرنامج.</span>
      </span>
    </div>
  );
};

export default OfficeIdentityBanner;
