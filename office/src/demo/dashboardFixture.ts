/**
 * محتوى شاشة الرئيسية في وضع العرض — نسخة من عيّنة المواصفة (٢٣ ديسمبر).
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
    { key: 'cases', label: 'إجمالي القضايا', value: '١,٢٤٨', delta: '+١٨ هذا الشهر' },
    { key: 'today', label: 'جلسات اليوم', value: '٧', delta: '٣ محاكم · ٢ استئناف' },
    { key: 'clients', label: 'الموكلون', value: '٩٣٦', delta: '+١١ جديد' },
    { key: 'treasury', label: 'صافي الخزينة', value: '١٨٤,٧٥٠ ج.م', delta: 'آخر تحديث ١٢:٤٠' },
  ],
  critical: [
    { title: 'انتهاء مدة الطعن', rel: 'بعد ٣ أيام', soon: false },
    { title: 'تسليم مستندات خبير', rel: 'بعد ٦ أيام', soon: false },
    { title: 'إيداع مذكرة دفاع', rel: 'اليوم', soon: true },
  ],
  sync: { status: 'متصل', devices: '٦ متصلة', lastSync: 'قبل ٤ دقائق', backup: 'اليوم ٠٣:٠٠ ص' },
  distribution: [
    { label: 'مدني', count: '٤١٢', pct: 100, tone: 'rose' },
    { label: 'جنائي', count: '٢٧٥', pct: 67, tone: 'plum' },
    { label: 'أسرة', count: '١٩٦', pct: 48, tone: 'taupe' },
  ],
  rows: [
    { no: '٢٠٢٦/٤٨٢١', client: 'أحمد سيد عبد الله', court: 'محكمة أسوان الابتدائية', when: 'اليوم ١٠:٣٠ ص', status: 'مؤكدة' },
    { no: '٢٠٢٦/٥١٠٤', client: 'شركة النيل للمقاولات', court: 'محكمة القضاء الإداري', when: 'اليوم ١٢:٠٠ م', status: 'بانتظار مذكرة' },
    { no: '٢٠٢٥/٣٣٩٧', client: 'منى حسن إبراهيم', court: 'محكمة أسيوط الابتدائية', when: 'غدًا ٠٩:٠٠ ص', status: 'مؤكدة' },
    { no: '٢٠٢٥/٢٩٨٥', client: 'محمود فتحي علي', court: 'محكمة الأسرة', when: 'غدًا ١١:٣٠ ص', status: 'تأجيل' },
    { no: '٢٠٢٦/٥٥١٢', client: 'ورشة الأمل للحدادة', court: 'محكمة أسيوط الابتدائية', when: 'الخميس ٠٩:٣٠ ص', status: 'مؤكدة' },
    { no: '٢٠٢٥/٤٤٠٢', client: 'هالة كمال الدين', court: 'محكمة الجنايات', when: 'الخميس ١١:٠٠ ص', status: 'بانتظار مذكرة' },
    { no: '٢٠٢٦/٦١٢٠', client: 'مؤسسة الدلتا للتجارة', court: 'محكمة القضاء الإداري', when: 'الأحد ١٠:٠٠ ص', status: 'مؤكدة' },
  ] as DemoSessionRow[],
};
