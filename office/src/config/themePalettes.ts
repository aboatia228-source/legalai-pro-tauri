import { Palette } from '../types';

export interface PaletteCssConfig {
  /** Theme name shown in settings. */
  label: string;
  /** Light or dark chrome; drives the glass recipe and Tailwind's dark variant. */
  mode: 'light' | 'dark';
  primary: string;
  primaryHover: string;
  glow: string;
  border: string;
  bgSubtle: string;
  text: string;
  rgb: string;
  /** Page / surface / sidebar / type colours for the whole app. */
  appBg: string;
  appSurface: string;
  appSidebar: string;
  appText: string;
  appMuted: string;
  appBorder: string;
  appOnPrimary: string;
  /** Fill used behind on-primary text on primary buttons. */
  buttonBg: string;
  /** Liquid-glass surfaces. */
  glassFill: string;
  glassFillSoft: string;
  glassEdge: string;
  glassShadow: string;
  glassInset: string;
  /** Sidebar sits on a dark plate in every theme, so it needs its own type colours. */
  sidebarText: string;
  sidebarMuted: string;
  /** نسخة الوضع الغامق من الأكسنت (لو اللوحة محتاجة درجة أغمق). */
  primaryDark?: string;
  primaryHoverDark?: string;
  textDark?: string;
  onPrimaryDark?: string;
  /** تدرّج معدني اختياري للأسطح الملوّنة (هيدر/زر) بدل التعبئة المسطحة. */
  gradient?: string;
  gradientDark?: string;
  /**
   * بنية الثيم الليلي لكل بلِت (طلبت جولة التصميم: كل لون له نسخة ليلية).
   * الحقول محجوزة ومربوطة بالمتغيرات، والدرجات نفسها بتتحدد من قرار التصميم
   * (نفس اللون بدرجة أغمق؟ ولا أرضية غامقة موحّدة والأكسنت بس بيتغيّر؟).
   * القيمة الافتراضية = نفس قيمة الفاتح مؤقتًا، فمفيش كسر للفاتحين.
   */
  dark?: {
    bg?: string;
    surface?: string;
    text?: string;
    muted?: string;
    border?: string;
    glassFill?: string;
    glassAlpha?: number;
  };
}

export const PALETTE_CONFIGS: Record<Palette, PaletteCssConfig> = {
  rgold: {
    // الذهبي اتشال بالكامل بكلام المستخدم (١٢:٠٤): بدله بني وقور هادي.
    // المفتاح فضل rgold عشان الإعدادات المحفوظة عند الناس تفضل تشتغل.
    label: 'الذهبي الملكي',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#14130F', surface: '#1C1911', text: '#E8E0CE', muted: '#888078', border: '#454137' },
    mode: 'light',
    // بني وقور فاتح كفاية إن النص الغامق عليه يبقى مقروء (٥.٣:١ مقاسة).
    primary: '#A88030',
    primaryHover: '#B68E3E',
    glow: 'rgba(168, 128, 48, 0.26)',
    border: 'rgba(168, 128, 48, 0.40)',
    bgSubtle: 'rgba(168, 128, 48, 0.12)',
    text: '#A88030',
    rgb: '168, 128, 48',
    primaryDark: '#A9773F',
    primaryHoverDark: '#B98A57',
    textDark: '#C8A030',
    onPrimaryDark: '#FFF6EC',
    gradient: 'linear-gradient(135deg, #C9A16B 0%, #B98A57 45%, #A9773F 100%)',
    gradientDark: 'linear-gradient(135deg, #B98A57 0%, #A9773F 55%, #8A5A33 100%)',
    appBg: '#F7F1E2',
    appSurface: '#FFFFFF',
    appSidebar: '#0B111A',
    appText: '#302820',
    appMuted: '#686058',
    appBorder: '#E2E1E0',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#A88030',
    glassFill: 'rgba(255, 255, 255, 0.09)',
    glassFillSoft: 'rgba(255, 255, 255, 0.06)',
    glassEdge: 'rgba(255, 255, 255, 0.14)',
    glassShadow: '0 18px 44px -20px rgba(0, 0, 0, 0.78), 0 2px 10px -4px rgba(0, 0, 0, 0.5)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.10)',
    sidebarText: '#F3EDE1',
    sidebarMuted: '#8A94A6',
  },
  lgreen: {
    label: 'الأخضر',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#12231B', surface: '#172E22', text: '#E8F8F0', muted: '#809088', border: '#41564B' },
    mode: 'light',
    primary: '#408060',
    primaryHover: '#4E8E6E',
    glow: 'rgba(64, 128, 96, 0.26)',
    border: 'rgba(64, 128, 96, 0.40)',
    bgSubtle: 'rgba(64, 128, 96, 0.12)',
    text: '#408060',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#108848',
    rgb: '64, 128, 96',
    appBg: '#F2F6F5',
    appSurface: '#FAFCFB',
    appSidebar: '#16301F',
    appText: '#283830',
    appMuted: '#687270',
    appBorder: '#DDE1DF',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#307050',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(20, 42, 30, 0.22), 0 2px 10px -4px rgba(20, 42, 30, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#EAF1EC',
    sidebarMuted: '#9DB0A3',
  },
  cblue: {
    label: 'الأزرق',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#0B1727', surface: '#1B2D47', text: '#F0F8F8', muted: '#718199', border: '#46566A' },
    mode: 'light',
    primary: '#1858A8',
    primaryHover: '#2666B6',
    glow: 'rgba(24, 88, 168, 0.26)',
    border: 'rgba(24, 88, 168, 0.40)',
    bgSubtle: 'rgba(24, 88, 168, 0.12)',
    text: '#1858A8',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#2068C8',
    rgb: '24, 88, 168',
    appBg: '#F1F4F9',
    appSurface: '#FFFFFF',
    appSidebar: '#14243B',
    appText: '#283038',
    appMuted: '#6D6F77',
    appBorder: '#E1E2E3',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#084898',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(18, 32, 56, 0.22), 0 2px 10px -4px rgba(18, 32, 56, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#E9EEF7',
    sidebarMuted: '#9BA8C0',
  },
  rburgundy: {
    label: 'البرجندي',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#1B0F13', surface: '#221216', text: '#F0E0E0', muted: '#8E777E', border: '#4B3B3E' },
    mode: 'light',
    // برجندي حريري (١٢:٤٨): أغمق وأنضف، ولمعة حرير في التدرّج.
    primary: '#903048',
    primaryHover: '#9E3E56',
    glow: 'rgba(144, 48, 72, 0.26)',
    border: 'rgba(144, 48, 72, 0.40)',
    bgSubtle: 'rgba(144, 48, 72, 0.12)',
    text: '#903048',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#A53D52',
    gradient: 'linear-gradient(135deg, #7A2740 0%, #5C1A2B 55%, #451320 100%)',
    rgb: '144, 48, 72',
    appBg: '#F7F3F4',
    appSurface: '#FDFBFC',
    appSidebar: '#3B1019',
    appText: '#282020',
    appMuted: '#756D6D',
    appBorder: '#DFDCDD',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#802038',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(60, 20, 26, 0.22), 0 2px 10px -4px rgba(60, 20, 26, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#F6E9EA',
    sidebarMuted: '#C09AA1',
  },
};

// كل لون له نسختين (فاتح/ليلي). rburgundydark فضل في النوع عشان القيم
// المحفوظة عند الناس، بس مش في قائمة الثيمات.
export const THEME_ORDER: Palette[] = ['rgold', 'lgreen', 'cblue', 'rburgundy'];

/**
 * قرار صاحب المكتب (٢٣ ديسمبر): الوضع الليلي **مجموعتين بس** — البني الوقور
 * والبرجندي الغامق. مفيش «نسخة ليلية» من كل ثيم فاتح؛ الثيمات الفاتحة فاضلة
 * زي ما هي في الوضع الفاتح.
 */
export const PALETTES_BY_MODE: Record<'light' | 'dark', Palette[]> = {
  light: ['rgold', 'lgreen', 'cblue', 'rburgundy'],
  dark: ['rgold', 'lgreen', 'cblue', 'rburgundy'],
};
export const palettesForMode = (mode: 'light' | 'dark'): Palette[] => PALETTES_BY_MODE[mode] || PALETTES_BY_MODE.light;


export const PALETTE_LABELS: Record<Palette, string> = THEME_ORDER.reduce(
  (acc, id) => {
    acc[id] = PALETTE_CONFIGS[id].label;
    return acc;
  },
  {} as Record<Palette, string>
);

/** Old saved values from before the five-theme set. */
export const LEGACY_PALETTE_MAP: Record<string, Palette> = {
  gold: 'rgold',
  blue: 'cblue',
  emerald: 'lgreen',
  crimson: 'rburgundy',
  elight: 'rgold',
  rburgundydark: 'rburgundy',
};

export const ORB_BACKGROUNDS_BY_PALETTE: Record<Palette, { orb1: string; orb2: string; orb3: string }> = {
  rgold: {
    orb1: 'radial-gradient(circle, rgba(212, 160, 23, 0.55) 0%, rgba(212, 160, 23, 0.14) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(126, 96, 24, 0.45) 0%, rgba(60, 48, 20, 0.12) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(243, 237, 225, 0.18) 0%, rgba(212, 160, 23, 0.10) 60%, transparent 80%)',
  },
  lgreen: {
    orb1: 'radial-gradient(circle, rgba(31, 81, 54, 0.28) 0%, rgba(31, 81, 54, 0.07) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(120, 145, 120, 0.28) 0%, rgba(120, 145, 120, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(222, 230, 220, 0.55) 0%, rgba(190, 205, 188, 0.10) 60%, transparent 80%)',
  },
  cblue: {
    orb1: 'radial-gradient(circle, rgba(30, 58, 95, 0.28) 0%, rgba(30, 58, 95, 0.07) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(125, 145, 175, 0.28) 0%, rgba(125, 145, 175, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(221, 228, 239, 0.55) 0%, rgba(190, 202, 220, 0.10) 60%, transparent 80%)',
  },
  rburgundy: {
    orb1: 'radial-gradient(circle, rgba(126, 31, 46, 0.28) 0%, rgba(126, 31, 46, 0.07) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(160, 120, 125, 0.28) 0%, rgba(160, 120, 125, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(237, 223, 220, 0.55) 0%, rgba(214, 194, 190, 0.10) 60%, transparent 80%)',
  },
};
