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
  cblue: {
    label: 'الأزرق',
    // نسخة ليلية بنفس هوية اللون بدرجة غامقة (قرار صاحب المكتب 23 ديسمبر).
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
};

// كل لون له نسختين (فاتح/ليلي). rburgundydark فضل في النوع عشان القيم
// المحفوظة عند الناس، بس مش في قائمة الثيمات.
export const THEME_ORDER: Palette[] = ['cblue'];

/**
 * قرار صاحب المكتب (23 ديسمبر): الوضع الليلي **مجموعتين بس** — البني الوقور
 * والبرجندي الغامق. مفيش «نسخة ليلية» من كل ثيم فاتح؛ الثيمات الفاتحة فاضلة
 * زي ما هي في الوضع الفاتح.
 */
export const PALETTES_BY_MODE: Record<'light' | 'dark', Palette[]> = {
  light: ['cblue'],
  dark: ['cblue'],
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
  // كل اسم لوحة قديم بيتحوّل للأزرق المؤسسي (الثيم الواحد).
  gold: 'cblue',
  blue: 'cblue',
  emerald: 'cblue',
  crimson: 'cblue',
  elight: 'cblue',
  rburgundydark: 'cblue',
  rgold: 'cblue',
  lgreen: 'cblue',
  rburgundy: 'cblue',
};

export const ORB_BACKGROUNDS_BY_PALETTE: Record<Palette, { orb1: string; orb2: string; orb3: string }> =
  THEME_ORDER.reduce((acc, id) => {
    // الأورب بتاخد لون البلِت نفسه — كانت أبيض/رمادي فبتغسل صبغة الأرضية
    // وتخليها تبان بيضا في النهاري.
    const rgb = PALETTE_CONFIGS[id].rgb;
    acc[id] = {
      orb1: `radial-gradient(circle, rgba(${rgb}, 0.16) 0%, rgba(${rgb}, 0.05) 60%, transparent 80%)`,
      orb2: `radial-gradient(circle, rgba(${rgb}, 0.10) 0%, rgba(${rgb}, 0.03) 60%, transparent 80%)`,
      orb3: `radial-gradient(circle, rgba(${rgb}, 0.08) 0%, rgba(${rgb}, 0.02) 60%, transparent 80%)`,
    };
    return acc;
  }, {} as Record<Palette, { orb1: string; orb2: string; orb3: string }>);
