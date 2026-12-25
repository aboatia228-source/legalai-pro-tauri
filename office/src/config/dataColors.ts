/**
 * ألوان البيانات: قيم بتتخزن جوه السجل نفسه (لون مجلد، لون خط الترويسة)،
 * فمش ممكن تبقى متغيّر ثيم — الثيم بيتغير والبيانات لأ. عشان كده هي مجموعة
 * واحدة مسمّاة هنا، وملف واحد بس في الشجرة مسموح له بقيم hex ثابتة (ده الملف
 * + ملفات الثيم)، وبوابة الألوان بتفشل على أي ملف تاني.
 *
 * أي لون واجهة (خلفية/حد/نص/تمييز) مش مكانه هنا — مكانه متغيّرات الثيم.
 */
export const DATA_COLORS = {
  folderPetition: '#475569',
  folderNotices: '#0369A1',
  folderRulings: '#991B1B',
  folderPortfolio: '#0F766E',
  folderMinutes: '#4338CA',
  folderContracts: '#047857',
  folderIds: '#7C2D12',
  letterheadRule: '#4472C4',
  pleadingSeal: '#8B0000',
  pleadingHighlight: '#FFFF00',
} as const;

export type DataColorKey = keyof typeof DATA_COLORS;
