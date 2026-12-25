/**
 * محتوى شاشة الرئيسية في وضع العرض — نسخة من عيّنة المواصفة (23 ديسمبر).
 * بيتحمّل بس لما DEMO_BUILD && isDemoMode()، ومش بيوصل لمسار الإنتاج.
 */
export interface DemoSessionRow {
  no: string;
  client: string;
  court: string;
  when: string;
  status: 'مؤكدة' | 'بانتظار مذكرة' | 'تأجيل';
}

export const DEMO_DASH = {
  kpis: [
    { key: 'cases', label: 'إجمالي القضايا', value: '1,248', delta: '+18 هذا الشهر' },
    { key: 'today', label: 'جلسات اليوم', value: '7', delta: '3 محاكم · 2 استئناف' },
    { key: 'clients', label: 'الموكلون', value: '936', delta: '+11 جديد' },
    { key: 'treasury', label: 'صافي الخزينة', value: '184,750 ج.م', delta: 'آخر تحديث 12:40' },
  ],
  critical: [
    { title: 'انتهاء مدة الطعن', rel: 'بعد 3 أيام', soon: false },
    { title: 'تسليم مستندات خبير', rel: 'بعد 6 أيام', soon: false },
    { title: 'إيداع مذكرة دفاع', rel: 'اليوم', soon: true },
  ],
  sync: { status: 'متصل', devices: '6 متصلة', lastSync: 'قبل 4 دقائق', backup: 'اليوم 03:00 ص' },
  distribution: [
    { label: 'مدني', count: '412', pct: 100, tone: 'rose' },
    { label: 'جنائي', count: '275', pct: 67, tone: 'plum' },
    { label: 'أسرة', count: '196', pct: 48, tone: 'taupe' },
  ],
  rows: [
    { no: '2026/4821', client: 'أحمد سيد عبد الله', court: 'محكمة أسوان الابتدائية', when: 'اليوم 10:30 ص', status: 'مؤكدة' },
    { no: '2026/5104', client: 'شركة النيل للمقاولات', court: 'محكمة القضاء الإداري', when: 'اليوم 12:00 م', status: 'بانتظار مذكرة' },
    { no: '2025/3397', client: 'منى حسن إبراهيم', court: 'محكمة أسيوط الابتدائية', when: 'غدًا 09:00 ص', status: 'مؤكدة' },
    { no: '2025/2985', client: 'محمود فتحي علي', court: 'محكمة الأسرة', when: 'غدًا 11:30 ص', status: 'تأجيل' },
    { no: '2026/5512', client: 'ورشة الأمل للحدادة', court: 'محكمة أسيوط الابتدائية', when: 'الخميس 09:30 ص', status: 'مؤكدة' },
    { no: '2025/4402', client: 'هالة كمال الدين', court: 'محكمة الجنايات', when: 'الخميس 11:00 ص', status: 'بانتظار مذكرة' },
    { no: '2026/6120', client: 'مؤسسة الدلتا للتجارة', court: 'محكمة القضاء الإداري', when: 'الأحد 10:00 ص', status: 'مؤكدة' },
  ] as DemoSessionRow[],
};
