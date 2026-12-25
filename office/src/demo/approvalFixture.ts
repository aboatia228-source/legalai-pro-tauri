/**
 * بيانات شاشة الاعتماد في وضع العرض — ملف مستقل عشان مكوّن الشاشة ما بيشيلش
 * بيانات تجريبية جواه، والملف ده بيتحمّل ديناميكيًا وقت البناء بس لما
 * VITE_DEMO_MODE=1 (شوف ApprovalListTab). نسخة الإنتاج مابتشيلهوش.
 */
export type DemoCandidate = {
  deviceId: string;
  authorName?: string;
  channel?: string;
  submittedAt?: string;
  fields?: Array<{ field: string; oldValue: unknown; newValue: unknown }>;
};

export type DemoReviewItem = {
  collection: string;
  id: string;
  status: string;
  baseRow?: Record<string, unknown> | null;
  candidates?: DemoCandidate[];
};

/**
 * وضع العرض بس: قائمة اعتماد محلية جاهزة (نفس شكل رد المكتب بالحرف) عشان
 * شاشة الاعتماد تترسم بشريطها العلوي والسفلي في اللقطات، من غير مكتب حقيقي.
 * مش بتشتغل في النسخة الحقيقية: كلها تحت isDemoMode().
 */
export const DEMO_REVIEWS: DemoReviewItem[] = [
  {
    collection: 'cases',
    id: 'demo-case-1',
    status: 'pending',
    baseRow: { caseNo: '1234 لسنة 2026 مدني كلي', clientName: 'محمود عبد الرحمن', court: 'محكمة أسيوط الابتدائية', status: 'مرافعة' },
    candidates: [
      {
        deviceId: 'demo-device-a',
        authorName: 'سارة إبراهيم (جهاز المكتب)',
        channel: 'كمبيوتر',
        submittedAt: '2026-12-23T11:20:00',
        fields: [
          { field: 'status', oldValue: 'مرافعة', newValue: 'استكمال مرافعة' },
          { field: 'court', oldValue: 'محكمة أسيوط الابتدائية', newValue: 'محكمة أسرة أسيوط' },
        ],
      },
    ],
  },
  {
    collection: 'clients',
    id: 'demo-client-1',
    status: 'pending',
    baseRow: { name: 'سارة إبراهيم حسن', phone: '0100 000 0000', capacity: 'موكل' },
    candidates: [
      {
        deviceId: 'demo-device-b',
        authorName: 'أحمد سمير (تليفون)',
        channel: 'تليفون',
        submittedAt: '2026-12-23T12:05:00',
        fields: [{ field: 'phone', oldValue: '0100 000 0000', newValue: '0111 222 3333' }],
      },
    ],
  },
  {
    collection: 'financeTransactions',
    id: 'demo-fin-1',
    status: 'pending',
    baseRow: { title: 'أتعاب جلسة 24/12 — موكل: سارة إبراهيم', description: 'أتعاب جلسة', amount: 1200, type: 'income' },
    candidates: [
      {
        deviceId: 'demo-device-c',
        authorName: 'مصطفى (تليفون)',
        channel: 'تليفون',
        submittedAt: '2026-12-23T12:40:00',
        fields: [{ field: 'amount', oldValue: 1200, newValue: 1500 }],
      },
    ],
  },
];

export const DEMO_DECIDED: DemoReviewItem[] = [
  {
    collection: 'notes',
    id: 'demo-note-1',
    status: 'approved',
    baseRow: { title: 'مذكرة جلسة 24/12' },
    candidates: [{ deviceId: 'office', authorName: 'المكتب', submittedAt: '2026-12-23T09:10:00' }],
  },
];

