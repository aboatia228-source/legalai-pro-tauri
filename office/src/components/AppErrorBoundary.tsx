import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * شبكة أمان للرسم: أي خطأ في مكوّن (زي كائن بيتحط مكان نص) كان بيشيل شجرة
 * React كلها، فالنافذة تفضل فاضية سودا ومحمد مش عارف حصل إيه. هنا الخطأ
 * بيتعرض على الشاشة بالسبب وبزرار إعادة تحميل، والبيانات على القرص ما اتلمستش.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: '' };

  static getDerivedStateFromError(error: unknown) {
    return { message: String((error as Error)?.message || error || 'خطأ غير معروف') };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // نفس مسار التشخيص اللي الغلاف بيكتبه في hub.log، عشان الشاشة البيضا
    // يبقى ليها سطر مكتوب مش تخمين.
    try {
      const text = `${String((error as Error)?.message || error)} | ${info?.componentStack || ''}`.slice(0, 380);
      void fetch('/__bridge_ping?boundary=' + encodeURIComponent(text), { cache: 'no-store' });
      // ونفس الخطأ في سجل الأعطال: الرسالة والمكدس والشاشة.
      void fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'react-boundary',
          screen: String(window.location.hash || document.title || ''),
          action: String((window as any).__legalaiLastAction || ''),
          message: String((error as Error)?.message || error),
          stack: String((error as Error)?.stack || '') + '\n' + String(info?.componentStack || ''),
        }),
      }).catch(() => {});
    } catch {
      /* التشخيص مش شرط لظهور الرسالة */
    }
  }

  render() {
    if (!this.state.message) return this.props.children;
    return (
      <div dir="rtl" className="m-4 space-y-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-950 dark:border-red-400/40 dark:bg-red-500/10 dark:text-red-100">
        <p className="font-bold">الشاشة وقعت في خطأ في الرسم.</p>
        <p>البيانات المحفوظة على الجهاز ما اتلمستش. ابعت الرسالة دي مع تقرير المشكلة لو اتكررت.</p>
        <p className="break-all font-mono text-xs" dir="ltr">{this.state.message}</p>
        <button
          type="button"
          className="rounded-lg border border-red-400/60 bg-white px-3 py-2 text-xs font-bold text-red-900 hover:bg-red-100 dark:bg-red-500/20 dark:text-red-50"
          onClick={() => window.location.reload()}
        >
          إعادة تحميل البرنامج
        </button>
      </div>
    );
  }
}
