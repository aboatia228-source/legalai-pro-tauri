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
    label: 'البني الوقور',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#12100C', surface: '#1A1712', text: '#F3EDE3', muted: '#B3A48F', border: '#332C22' },
    mode: 'dark',
    // بني وقور فاتح كفاية إن النص الغامق عليه يبقى مقروء (٥.٣:١ مقاسة).
    primary: '#BB8954',
    primaryHover: '#C2955F',
    glow: 'rgba(185, 138, 87, 0.30)',
    border: 'rgba(185, 138, 87, 0.48)',
    bgSubtle: 'rgba(185, 138, 87, 0.16)',
    text: '#6B4526',
    rgb: '185, 138, 87',
    primaryDark: '#A9773F',
    primaryHoverDark: '#B98A57',
    textDark: '#E2C39B',
    onPrimaryDark: '#FFF6EC',
    gradient: 'linear-gradient(135deg, #C9A16B 0%, #B98A57 45%, #A9773F 100%)',
    gradientDark: 'linear-gradient(135deg, #B98A57 0%, #A9773F 55%, #8A5A33 100%)',
    appBg: '#0F1622',
    appSurface: '#171D2B',
    appSidebar: '#0B111A',
    appText: '#F3EDE1',
    appMuted: '#8A94A6',
    appBorder: '#26313F',
    appOnPrimary: '#2A1D00',
    buttonBg: '#B98A57',
    glassFill: 'rgba(255, 255, 255, 0.09)',
    glassFillSoft: 'rgba(255, 255, 255, 0.06)',
    glassEdge: 'rgba(255, 255, 255, 0.14)',
    glassShadow: '0 18px 44px -20px rgba(0, 0, 0, 0.78), 0 2px 10px -4px rgba(0, 0, 0, 0.5)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.10)',
    sidebarText: '#F3EDE1',
    sidebarMuted: '#8A94A6',
  },
  elight: {
    label: 'الفاتح الأنيق',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#14120D', surface: '#1D1A14', text: '#F5EFE2', muted: '#B7A88E', border: '#37301F' },
    mode: 'light',
    primary: '#8A6A46',
    primaryHover: '#6F5436',
    glow: 'rgba(138, 106, 70, 0.22)',
    border: 'rgba(138, 106, 70, 0.40)',
    bgSubtle: 'rgba(138, 106, 70, 0.10)',
    text: '#6F5436',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#D9BFA0',
    rgb: '138, 106, 70',
    appBg: '#F6F7F9',
    appSurface: '#FFFFFF',
    appSidebar: '#1B2330',
    appText: '#1D2430',
    // غامق شوية عن الأصل (#6C7688) عشان يعدّي بوابة التباين: 4.27 → 6.3 على #F6F7F9.
    appMuted: '#5C6472',
    appBorder: '#E4E8EF',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#7A5C3C',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(16, 24, 40, 0.20), 0 2px 10px -4px rgba(16, 24, 40, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#E8EDF5',
    sidebarMuted: '#9AA7BC',
  },
  lgreen: {
    label: 'الأخضر القانوني',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#0C1410', surface: '#13201A', text: '#E8F3EC', muted: '#9DB8A8', border: '#22352B' },
    mode: 'light',
    primary: '#1F5136',
    primaryHover: '#17402A',
    glow: 'rgba(31, 81, 54, 0.20)',
    border: 'rgba(31, 81, 54, 0.38)',
    bgSubtle: 'rgba(31, 81, 54, 0.09)',
    text: '#1F5136',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#9FD8B4',
    rgb: '31, 81, 54',
    appBg: '#F3F6F1',
    appSurface: '#FFFFFF',
    appSidebar: '#16301F',
    appText: '#1B2A22',
    appMuted: '#61705F',
    appBorder: '#DEE6DC',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#1F5136',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(20, 42, 30, 0.22), 0 2px 10px -4px rgba(20, 42, 30, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#EAF1EC',
    sidebarMuted: '#9DB0A3',
  },
  cblue: {
    label: 'الأزرق المؤسسي',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#0B1220', surface: '#131C2E', text: '#E9EFFA', muted: '#A3B2CB', border: '#22304A' },
    mode: 'light',
    primary: '#1B2B4B',
    primaryHover: '#142138',
    glow: 'rgba(30, 58, 95, 0.20)',
    border: 'rgba(30, 58, 95, 0.38)',
    bgSubtle: 'rgba(30, 58, 95, 0.09)',
    text: '#1B2B4B',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#9EC1E8',
    rgb: '30, 58, 95',
    appBg: '#F2F5FA',
    appSurface: '#FFFFFF',
    appSidebar: '#14243B',
    appText: '#16233A',
    appMuted: '#63708A',
    appBorder: '#DDE4EF',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#1B2B4B',
    glassFill: 'rgba(255, 255, 255, 0.66)',
    glassFillSoft: 'rgba(255, 255, 255, 0.55)',
    glassEdge: 'rgba(255, 255, 255, 0.60)',
    glassShadow: '0 18px 44px -22px rgba(18, 32, 56, 0.22), 0 2px 10px -4px rgba(18, 32, 56, 0.08)',
    glassInset: 'inset 0 1px 0 rgba(255, 255, 255, 0.80)',
    sidebarText: '#E9EEF7',
    sidebarMuted: '#9BA8C0',
  },
  rburgundydark: {
    // برجندي دافي غامق (المرجع اللي المستخدم بعته، ٢٣ ديسمبر): نفس هوية البرجندي
    // بس على خلفية دافية غامقة — برجندي محروق مش أزرق.
    label: 'البرجندي الغامق',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#150C10', surface: '#1F1319', text: '#F6E9EC', muted: '#C3A6AE', border: '#3A2530' },
    mode: 'dark',
    primary: '#8A3348',
    primaryHover: '#A04059',
    glow: 'rgba(196, 96, 124, 0.26)',
    border: 'rgba(214, 140, 158, 0.34)',
    bgSubtle: 'rgba(196, 96, 124, 0.14)',
    text: '#F0B7C3',
    textDark: '#F0B7C3',
    rgb: '196, 96, 124',
    gradient: 'linear-gradient(135deg, #9A3A52 0%, #7A2A3C 55%, #5C1D2B 100%)',
    gradientDark: 'linear-gradient(135deg, #8A3348 0%, #6B2233 60%, #4A1522 100%)',
    appBg: '#111011',
    appSurface: '#171516',
    appSidebar: '#0D0C0D',
    appText: '#D4CBC4',
    appMuted: '#9C918B',
    appBorder: '#2B2728',
    appOnPrimary: '#FFF6F4',
    buttonBg: '#8A3348',
    glassFill: 'rgba(255, 255, 255, 0.055)',
    glassFillSoft: 'rgba(255, 255, 255, 0.035)',
    glassEdge: 'rgba(255, 236, 232, 0.10)',
    glassShadow: '0 18px 44px -20px rgba(0, 0, 0, 0.80), 0 2px 10px -4px rgba(0, 0, 0, 0.55)',
    glassInset: 'inset 0 1px 0 rgba(255, 236, 232, 0.08)',
    sidebarText: '#F7E9E6',
    sidebarMuted: '#B79B98',
  },
  rburgundy: {
    label: 'البرجندي الملكي',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب ٢٣ ديسمبر).
    dark: { bg: '#150C10', surface: '#1F1319', text: '#F6E9EC', muted: '#C3A6AE', border: '#3A2530' },
    mode: 'light',
    // برجندي حريري (١٢:٤٨): أغمق وأنضف، ولمعة حرير في التدرّج.
    primary: '#5C1A2B',
    primaryHover: '#75223A',
    glow: 'rgba(126, 31, 46, 0.22)',
    border: 'rgba(126, 31, 46, 0.40)',
    bgSubtle: 'rgba(126, 31, 46, 0.10)',
    text: '#5C1A2B',
    // في الوضع الغامق لون الأكسنت لازم يفتح عشان يبان على الخلفية الغامقة.
    textDark: '#E9A9B6',
    gradient: 'linear-gradient(135deg, #7A2740 0%, #5C1A2B 55%, #451320 100%)',
    rgb: '126, 31, 46',
    appBg: '#FAF4F2',
    appSurface: '#FFFFFF',
    appSidebar: '#3B1019',
    appText: '#2A1519',
    appMuted: '#7C6166',
    appBorder: '#EDDFDC',
    appOnPrimary: '#FFFFFF',
    buttonBg: '#5C1A2B',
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
export const THEME_ORDER: Palette[] = ['rgold', 'elight', 'lgreen', 'cblue', 'rburgundy'];

/**
 * قرار صاحب المكتب (٢٣ ديسمبر): الوضع الليلي **مجموعتين بس** — البني الوقور
 * والبرجندي الغامق. مفيش «نسخة ليلية» من كل ثيم فاتح؛ الثيمات الفاتحة فاضلة
 * زي ما هي في الوضع الفاتح.
 */
export const PALETTES_BY_MODE: Record<'light' | 'dark', Palette[]> = {
  light: ['elight', 'lgreen', 'cblue', 'rburgundy'],
  dark: ['rgold', 'rburgundydark'],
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
};

export const ORB_BACKGROUNDS_BY_PALETTE: Record<Palette, { orb1: string; orb2: string; orb3: string }> = {
  rgold: {
    orb1: 'radial-gradient(circle, rgba(212, 160, 23, 0.55) 0%, rgba(212, 160, 23, 0.14) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(126, 96, 24, 0.45) 0%, rgba(60, 48, 20, 0.12) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(243, 237, 225, 0.18) 0%, rgba(212, 160, 23, 0.10) 60%, transparent 80%)',
  },
  elight: {
    orb1: 'radial-gradient(circle, rgba(184, 134, 11, 0.35) 0%, rgba(184, 134, 11, 0.08) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(148, 163, 184, 0.30) 0%, rgba(148, 163, 184, 0.06) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(226, 232, 240, 0.55) 0%, rgba(203, 213, 225, 0.10) 60%, transparent 80%)',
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
  // نسخة الغامق من نفس البلِت: نفس الدرجات بتركيز أعلى عشان تبان على السطح الغامق.
  rburgundydark: {
    orb1: 'radial-gradient(circle, rgba(126, 31, 46, 0.45) 0%, rgba(126, 31, 46, 0.12) 60%, transparent 80%)',
    orb2: 'radial-gradient(circle, rgba(160, 120, 125, 0.35) 0%, rgba(160, 120, 125, 0.10) 60%, transparent 80%)',
    orb3: 'radial-gradient(circle, rgba(237, 223, 220, 0.22) 0%, rgba(214, 194, 190, 0.06) 60%, transparent 80%)',
  },
};
