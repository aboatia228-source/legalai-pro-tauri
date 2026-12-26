import { UI } from '../lib/uiText';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { readOfficeCache, readPreference, readPreferenceResult, writePreference, removePreference, writeOfficeCache } from '../renderer/core/officeCache';
import {
  LawyerProfile,
  Palette,
  ThemeMode,
  ClientSettlementRecord,
  DEFAULT_APP_BASE_PATH,
  DEFAULT_CLIENTS_BASE_PATH,
  DEFAULT_UI_ZOOM,
  MIN_UI_ZOOM,
  MAX_UI_ZOOM,
} from '../types';

function clampUiZoom(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_UI_ZOOM;
  const factor = num > 3 ? num / 100 : num;
  return Math.max(MIN_UI_ZOOM, Math.min(MAX_UI_ZOOM, Math.round(factor * 100) / 100));
}
import { DEFAULT_LAWYER_PROFILE } from '../data/defaultData';
import {
  PALETTE_CONFIGS,
  palettesForMode,
  PALETTE_LABELS,
  ORB_BACKGROUNDS_BY_PALETTE,
  THEME_ORDER,
  LEGACY_PALETTE_MAP,
} from '../config/themePalettes';
import { applyNativeAppBars } from '../lib/appBars';

export function useThemeAndSettings(showToast: (msg: string) => void) {
  const [profile, setProfile] = useState<LawyerProfile>(() => {
    try {
      const saved = readPreference('app_lawyer_profile');
      if (saved) {
        const parsed = JSON.parse(saved);
        // النسخة القديمة كانت بتحفظ ملف شخصي افتراضي بأرقام مش صاحب المكتب؛
        // بنمسحه بالاسم الافتراضي بس، عشان ما يبقاش في البناء أرقام شخص بعينه.
        if (parsed.name === 'المستشار رئيس المكتب') {
          removePreference('app_lawyer_profile');
          return DEFAULT_LAWYER_PROFILE;
        }
        return parsed;
      }
      return DEFAULT_LAWYER_PROFILE;
    } catch {
      return DEFAULT_LAWYER_PROFILE;
    }
  });

  const [welcomeUser, setWelcomeUser] = useState<string>(() => {
    const saved = readPreference('app_welcome_user');
    if (saved === 'المستشار رئيس المكتب') {
      removePreference('app_welcome_user');
      return '';
    }
    return saved || '';
  });

  const [welcomeRole, setWelcomeRole] = useState<string>(() => {
    return (
      readPreference('app_welcome_role') ||
      UI.t30
    );
  });

  const [basePath, setBasePath] = useState<string>(() => {
    const saved = readPreference('app_base_encyclopedia_path');
    if (saved && saved.includes('speedlink')) {
      removePreference('app_base_encyclopedia_path');
      return DEFAULT_APP_BASE_PATH;
    }
    return saved || DEFAULT_APP_BASE_PATH;
  });

  const [clientsBasePath, setClientsBasePath] = useState<string>(() => {
    const saved = readPreference('app_clients_base_path');
    if (saved && saved.includes('speedlink')) {
      removePreference('app_clients_base_path');
      return DEFAULT_CLIENTS_BASE_PATH;
    }
    return saved || DEFAULT_CLIENTS_BASE_PATH;
  });

  // لو قراءة التفضيلات فشلت، بنسجّلها: الشاشة لازم تعرف، وممنوع نكتب الافتراضي
  // فوق قيمة قد تكون موجودة (قاعدة «مفيش بديل ساكت»).
  const initialPreferenceReads = useRef<{ ok: boolean; error?: string }>({ ok: true });
  // الوضع الفاتح اتشال (قرار المستخدم ٢٦ ديسمبر): الواجهة غامقة دايمًا.
  // أي قيمة محفوظة أو مستوردة من نسخة احتياطية بـ«light» بتتحوّل لـ«dark» هنا
  // — مصدر واحد للحقيقة، مش شرط في كل شاشة. لسه بنقرا التفضيل عشان نسجّل
  // فشل القراءة زي قبل كده.
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    const read = readPreferenceResult('app_active_theme');
    if (!read.ok) initialPreferenceReads.current = { ok: false, error: read.error };
    return 'dark';
  });
  const setThemeMode = useCallback(() => setThemeModeState('dark'), []);
  const [preferencesReadable] = useState<boolean>(() => initialPreferenceReads.current.ok);

  const [palette, setPalette] = useState<Palette>(() => {
    const read = readPreferenceResult('app_system_palette');
    if (!read.ok) initialPreferenceReads.current = { ok: false, error: read.error };
    const saved = read.value || '';
    if (THEME_ORDER.includes(saved as Palette)) return saved as Palette;
    // الافتراضي الأزرق المؤسسي بدل الذهبي (المستخدم ما بيطيقش الكهرماني).
    // الكود كان بيقول كده في التعليق ويرجّع 'rgold' — الثيم الواحد بقى أزرق فعلًا.
    return LEGACY_PALETTE_MAP[saved] || 'cblue';
  });

  // بلور الكروت/القوايم: إعداد للمستخدم ٠–١٢px بخطوة ١، الافتراضي ٤px.
  const [cardBlur, setCardBlur] = useState<number>(() => {
    const saved = readPreference('app_card_blur');
    if (saved !== null) {
      const parsed = Math.round(parseFloat(saved));
      if (Number.isFinite(parsed)) return Math.max(0, Math.min(12, parsed));
    }
    return 4;
  });

  const [opacity, setOpacity] = useState<number>(() => {
    const saved = readPreference('app_glass_opacity');
    if (saved !== null) {
      const parsed = parseFloat(saved);
      if (Number.isFinite(parsed)) return Math.max(0.05, Math.min(1, parsed));
    }
    return 0.1;
  });

  const [uiZoom, setUiZoom] = useState<number>(() => {
    try {
      const saved = readPreference('app_ui_zoom');
      if (saved !== null) {
        return clampUiZoom(saved);
      }
    } catch {}
    return DEFAULT_UI_ZOOM;
  });

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return readPreference('app_sidebar_collapsed') === 'true';
  });

  const [clientAgreedFees, setClientAgreedFees] = useState<Record<string, number>>(() => {
    try {
      const saved = readOfficeCache('pro_client_agreed_fees');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [clientSettlements, setClientSettlements] = useState<Record<string, ClientSettlementRecord>>(() => {
    try {
      const saved = readOfficeCache('pro_client_settlements');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [pushSoundEnabled, setPushSoundEnabled] = useState<boolean>(() => {
    try {
      return readPreference('pro_push_sound') !== 'disabled';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const handleSoundChanged = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      if (typeof enabled === 'boolean') setPushSoundEnabled(enabled);
    };
    window.addEventListener('legalai:push-sound-changed', handleSoundChanged);
    return () => window.removeEventListener('legalai:push-sound-changed', handleSoundChanged);
  }, []);

  const desktopStorageHydratedRef = useRef(false);
  const rendererSettingsRef = useRef({
    profile,
    clientAgreedFees,
    clientSettlements,
    basePath,
    clientsBasePath,
    themeMode,
    palette,
    preferencesReadable,
    preferencesReadError: initialPreferenceReads.current.error || '',
    opacity,
    uiZoom,
    isSidebarCollapsed,
    welcomeUser,
    welcomeRole,
    pushSoundEnabled,
    updatedAt: Date.now(),
  });

  const applyRendererSettings = useCallback((value: any, options?: { forceReplace?: boolean }) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const forceReplace = Boolean(options?.forceReplace);
    const next = { ...rendererSettingsRef.current };
    let changed = false;

    const updateIfChanged = (key: string, nextValue: any, setter: (value: any) => void, storageWriter?: (val: any) => void) => {
      if (!forceReplace && JSON.stringify((rendererSettingsRef.current as any)[key]) === JSON.stringify(nextValue)) return;
      (next as any)[key] = nextValue;
      setter(nextValue);
      if (storageWriter) {
        try { storageWriter(nextValue); } catch {}
      }
      changed = true;
    };

    if (value.profile && typeof value.profile === 'object' && !Array.isArray(value.profile)) {
      updateIfChanged('profile', value.profile, setProfile, (v) => writePreference('app_lawyer_profile', v));
    }
    if (value.clientAgreedFees && typeof value.clientAgreedFees === 'object' && !Array.isArray(value.clientAgreedFees)) {
      updateIfChanged('clientAgreedFees', value.clientAgreedFees, setClientAgreedFees, (v) => writeOfficeCache('pro_client_agreed_fees', v));
    }
    if (value.clientSettlements && typeof value.clientSettlements === 'object' && !Array.isArray(value.clientSettlements)) {
      updateIfChanged('clientSettlements', value.clientSettlements, setClientSettlements, (v) => writeOfficeCache('pro_client_settlements', v));
    }
    if (typeof value.basePath === 'string') {
      updateIfChanged('basePath', value.basePath, setBasePath, (v) => localStorage.setItem('app_base_encyclopedia_path', v));
    }
    if (typeof value.clientsBasePath === 'string') {
      updateIfChanged('clientsBasePath', value.clientsBasePath, setClientsBasePath, (v) => localStorage.setItem('app_clients_base_path', v));
    }
    if (value.themeMode === 'light' || value.themeMode === 'dark') {
      // مستورد من نسخة احتياطية: «light» بيبقى «dark» — مفيش وضع فاتح خلاص.
      updateIfChanged('themeMode', 'dark', setThemeMode, (v) => localStorage.setItem('app_active_theme', v));
    }
    if (THEME_ORDER.includes(value.palette)) {
      updateIfChanged('palette', value.palette, setPalette, (v) => localStorage.setItem('app_system_palette', v));
    }
    if (value.opacity !== undefined && Number.isFinite(Number(value.opacity))) {
      updateIfChanged('opacity', Math.max(0, Math.min(1, Number(value.opacity))), setOpacity, (v) => localStorage.setItem('app_glass_opacity', String(v)));
    }
    if (value.cardBlur !== undefined && Number.isFinite(Number(value.cardBlur))) {
      updateIfChanged('cardBlur', Math.max(0, Math.min(12, Math.round(Number(value.cardBlur)))), setCardBlur, (v) => localStorage.setItem('app_card_blur', String(v)));
    }
    if (value.uiZoom !== undefined && Number.isFinite(Number(value.uiZoom))) {
      updateIfChanged('uiZoom', clampUiZoom(value.uiZoom), setUiZoom, (v) => localStorage.setItem('app_ui_zoom', String(v)));
    }
    if (typeof value.isSidebarCollapsed === 'boolean') {
      updateIfChanged('isSidebarCollapsed', value.isSidebarCollapsed, setIsSidebarCollapsed, (v) => localStorage.setItem('app_sidebar_collapsed', String(v)));
    }
    if (typeof value.welcomeUser === 'string') {
      updateIfChanged('welcomeUser', value.welcomeUser, setWelcomeUser, (v) => localStorage.setItem('app_welcome_user', v));
    }
    if (typeof value.welcomeRole === 'string') {
      updateIfChanged('welcomeRole', value.welcomeRole, setWelcomeRole, (v) => localStorage.setItem('app_welcome_role', v));
    }
    if (typeof value.pushSoundEnabled === 'boolean') {
      updateIfChanged('pushSoundEnabled', value.pushSoundEnabled, setPushSoundEnabled, (v) => {
        localStorage.setItem('pro_push_sound', v ? 'enabled' : 'disabled');
        window.dispatchEvent(new CustomEvent('legalai:push-sound-sync', { detail: { enabled: v } }));
      });
    }

    if (!changed) return false;
    next.updatedAt = Number(value.updatedAt) || Date.now();
    rendererSettingsRef.current = next;
    return true;
  }, []);

  // Apply ThemeMode, Palette, and Glass Opacity to DOM & CSS variables
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('theme-light', 'theme-dark');
    root.classList.add(`theme-${themeMode}`);

    // خلفية الصفحة نفسها (body) بلون الثيم بشكل معتم. قواعد CSS كانت بتتغلب
    // عليها طبقات تايلويند، فمنطقة البادينج أسفل المحتوى فوق شريط التنقل كانت
    // تطلع رمادية/بيضا على كل شاشات التليفون. هنا بنحطها inline بأولوية important.
    try {
      // خلفية الصفحة بلون الباليت نفسه، مش لون ثابت — عشان الثيم الدافي الغامق
      // (والبرجندي) ما يطلعوش خلفية زرقاء تحت الزجاج.
      const bgCfg = PALETTE_CONFIGS[palette] || PALETTE_CONFIGS.cblue;
      document.body.style.setProperty(
        'background-color',
        bgCfg.appBg || (themeMode === 'dark' ? '#030712' : '#f6f7f9'),
        'important'
      );
    } catch {}

    THEME_ORDER.forEach((id) => root.classList.remove(`palette-${id}`));
    root.classList.add(`palette-${palette}`);

    const level = Math.max(0.05, Math.min(1, Number.isFinite(opacity) ? opacity : 0.1));
    // عند الصفر = شفافية كاملة (مفيش تعبئة خالص)، وعند 100٪ = أعلى تعبئة.
    // قبل كده كان فيه حد أدنى 0.04 فما كانش ممكن توصل لشفافية كاملة من السلايدر.
    // الشفافية بنطاق 0..1 مباشرة: 50٪ على السلايدر = 0.5 على البطاقة.
    // قبل كده كانت level × 0.5 فالسلايدر عند 50 كان بيطلع 0.25.
    const glassAlpha = level.toFixed(3);
    const glassAlphaSecondary = (level * 0.35).toFixed(3);
    const glassAlphaStrip = (0.05 + level * 0.44).toFixed(3);
    const glassAlphaInput = (0.1 + level * 0.48).toFixed(3);
    const glassBlur = `${Math.round(8 + level * 8)}px`;

    root.style.setProperty('--glass-level', level.toFixed(3));
    root.style.setProperty('--card-alpha', glassAlpha);
    // علامة على الجذر لما الشفافية تبقى صفر: البطاقة بتتشال منها الظل والتدرّج
    // في الحالة دي بس (CSS مش بيعرف يقارن قيمة متغيّر).
    if (level === 0) root.setAttribute('data-card-alpha-zero', '1');
    else root.removeAttribute('data-card-alpha-zero');
    root.style.setProperty('--glass-alpha', 'var(--card-alpha)');
    root.style.setProperty('--glass-alpha-secondary', glassAlphaSecondary);
    root.style.setProperty('--glass-alpha-strip', glassAlphaStrip);
    root.style.setProperty('--glass-alpha-input', glassAlphaInput);
    root.style.setProperty('--glass-blur', glassBlur);
    // البلور اللي المستخدم ظابطه: الكروت والقوايم ولوحة الإشعارات بتقراه.
    root.style.setProperty('--card-blur', `${Math.max(0, Math.min(12, Math.round(cardBlur)))}px`);

    const cfg = PALETTE_CONFIGS[palette] || PALETTE_CONFIGS.cblue;
    // اللوحة ممكن يكون لها نسخة أغمق للوضع الغامق (الذهب مثلًا) عشان ما تلمعش.
    const isDarkMode = themeMode === 'dark';
    // نسخة كل لون الليلية: نفس هوية اللون بدرجة غامقة (خلفية/سطح/نص/باهت/حدود).
    if (isDarkMode && cfg.dark) {
      const d = cfg.dark;
      if (d.bg) {
        root.style.setProperty('--app-bg', d.bg);
        try { document.body.style.setProperty('background-color', d.bg, 'important'); } catch {}
      }
      if (d.surface) root.style.setProperty('--app-surface', d.surface);
      if (d.text) root.style.setProperty('--app-text', d.text);
      if (d.muted) root.style.setProperty('--app-muted', d.muted);
      if (d.border) root.style.setProperty('--app-border', d.border);
    }
    root.style.setProperty('--accent-primary', (isDarkMode && cfg.primaryDark) || cfg.primary);
    root.style.setProperty('--accent-primary-hover', (isDarkMode && cfg.primaryHoverDark) || cfg.primaryHover);
    root.style.setProperty('--accent-glow', cfg.glow);
    root.style.setProperty('--accent-border', cfg.border);
    // لون النص المقروء على الأكسنت — محسوب من سطوع الأكسنت نفسه، فأي أكسنت
    // جديد بيظبط لوحده بدل ما كل زرار يحدد نصه بإيده.
    const accentHex = (isDarkMode && cfg.primaryDark) || cfg.primary;
    const accentLum = (() => {
      const m = String(accentHex).replace('#', '');
      const r = parseInt(m.slice(0, 2), 16) / 255;
      const g = parseInt(m.slice(2, 4), 16) / 255;
      const b = parseInt(m.slice(4, 6), 16) / 255;
      const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    })();
    const accentContrast = (1.05 / (accentLum + 0.05)) >= ((accentLum + 0.05) / 0.05) ? '#FFFFFF' : '#141414';
    root.style.setProperty('--accent-contrast', accentContrast);
    root.style.setProperty('--accent-bg-subtle', cfg.bgSubtle);
    root.style.setProperty('--accent-text', (isDarkMode && cfg.textDark) || cfg.text);
    root.style.setProperty('--accent-rgb', cfg.rgb);
    root.style.setProperty(
      '--accent-gradient',
      (isDarkMode ? cfg.gradientDark || cfg.gradient : cfg.gradient) || 'none'
    );
    root.style.setProperty('--app-on-primary', (isDarkMode && cfg.onPrimaryDark) || cfg.appOnPrimary);

    // Surfaces and type for the five-theme glass set.
    // الوضع فاتح = أسطح فاتحة في كل اللوحات، وغامق = أسطح غامقة في كل اللوحات.
    // لون اللوحة يفضل في الأكسنت والهيدر والأزرار والشرائح بس، مش في خلفية الكروت.
    // أسطح الثيم: كل بلِت عنده نسخته النهارية والليلية المسحوبة من صور المستخدم،
    // والقيم دي هي اللي بتوصل للأرضية والكروت — مش رمادي/أسود محايد.
    const surfaces = isDarkMode
      ? {
          bg: cfg.dark?.bg || '#080D16',
          surface: cfg.dark?.surface || '#111A27',
          text: cfg.dark?.text || '#F5F7FA',
          muted: cfg.dark?.muted || '#94A3B8',
          border: cfg.dark?.border || '#22303F',
          glass: 'rgba(255,255,255,0.08)',
          glassSoft: 'rgba(255,255,255,0.05)',
          edge: 'rgba(255,255,255,0.14)',
        }
      : {
          bg: cfg.appBg,
          surface: cfg.appSurface,
          text: cfg.appText,
          muted: cfg.appMuted,
          border: cfg.appBorder,
          glass: cfg.glassFill,
          glassSoft: cfg.glassFillSoft,
          edge: cfg.glassEdge,
        };
    // لون الأرضية الصريح من الصورة المرجعية (مش من أي طبقة وسيطة) — الأرضية
    // كانت بتطلع بيضا في النهاري رغم إن التوكن موجود.
    root.style.setProperty('--floor-bg', isDarkMode ? (cfg.dark?.bg || '#080D16') : cfg.appBg);
    root.style.setProperty('--app-bg', surfaces.bg);
    root.style.setProperty('--app-surface', surfaces.surface);
    root.style.setProperty('--app-sidebar', cfg.appSidebar);
    root.style.setProperty('--app-text', surfaces.text);
    root.style.setProperty('--app-muted', surfaces.muted);
    root.style.setProperty('--app-border', surfaces.border);
    root.style.setProperty('--app-on-primary', cfg.appOnPrimary);
    root.style.setProperty('--accent-button', cfg.buttonBg || cfg.primary);
    root.style.setProperty('--glass-fill', surfaces.glass);
    root.style.setProperty('--glass-fill-soft', surfaces.glassSoft);
    root.style.setProperty('--glass-edge', surfaces.edge);
    root.style.setProperty('--glass-shadow', cfg.glassShadow);
    root.style.setProperty('--glass-inset', cfg.glassInset);
    root.style.setProperty('--sidebar-text', cfg.sidebarText);
    root.style.setProperty('--sidebar-muted', cfg.sidebarMuted);
    root.dataset.themeMode = cfg.mode;

    // شريطا النظام في أندرويد بياخدوا نفس لون اللوحة المختارة.
    applyNativeAppBars(themeMode);

    // شريط عنوان النافذة نفسه (ويندوز): كان أبيض ثابت مهما كان الثيم.
    try {
      const titleApi = (window as any).hostApi?.setTitlebarTheme;
      if (typeof titleApi === 'function') {
        const caption = isDarkMode ? (cfg.dark?.bg || '#080D16') : (cfg.appBg || '#F7F4EC');
        void Promise.resolve(titleApi({ dark: isDarkMode, color: caption })).catch(() => {});
      }
    } catch {
      /* الشريط بيتساب زي ما هو لو الغلاف مش بيدعمه */
    }
  }, [themeMode, palette, opacity, cardBlur]);

  // Apply UI display zoom (native ZoomFactor in Electron, CSS root zoom in Web mode)
  useEffect(() => {
    const clamped = clampUiZoom(uiZoom);
    const root = document.documentElement;
    const api = typeof window !== 'undefined' ? window.hostApi : undefined;
    if (api?.setZoomFactor) {
      root.style.setProperty('--ui-zoom', '1');
      void api.setZoomFactor(clamped).catch(() => {});
    } else {
      root.style.setProperty('--ui-zoom', String(clamped));
    }
  }, [uiZoom]);

  // Persist settings to Electron desktop store + localStorage
  useEffect(() => {
    const next = {
      ...rendererSettingsRef.current,
      profile,
      clientAgreedFees,
      clientSettlements,
      basePath,
      clientsBasePath,
      themeMode,
      palette,
      opacity,
      uiZoom,
      isSidebarCollapsed,
      welcomeUser,
      welcomeRole,
      pushSoundEnabled,
      updatedAt: Date.now(),
    };
    rendererSettingsRef.current = next;
    if (!desktopStorageHydratedRef.current) return;
    const api = typeof window !== 'undefined' ? (window as any).hostApi : null;
    if (api?.saveAllData) void api.saveAllData({ applicationSettings: next }).catch(() => {});
  }, [profile, clientAgreedFees, clientSettlements, basePath, clientsBasePath, themeMode, palette, opacity, uiZoom, isSidebarCollapsed, welcomeUser, welcomeRole, pushSoundEnabled]);

  // قاعدة القراءة الفاشلة: لو القراءة فشلت مفيش أي كتابة، لأن الكتابة دي هتطمس قيمة موجودة في التخزين.
  useEffect(() => { if (!preferencesReadable) return; writePreference('app_lawyer_profile', profile); }, [profile, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_clients_base_path', clientsBasePath); }, [clientsBasePath, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_base_encyclopedia_path', basePath); }, [basePath, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_active_theme', themeMode); }, [themeMode, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_system_palette', palette); }, [palette, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_glass_opacity', String(opacity)); }, [opacity, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; localStorage.setItem('app_ui_zoom', String(uiZoom)); }, [uiZoom, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; writeOfficeCache('pro_client_agreed_fees', clientAgreedFees); }, [clientAgreedFees, preferencesReadable]);
  useEffect(() => { if (!preferencesReadable) return; writeOfficeCache('pro_client_settlements', clientSettlements); }, [clientSettlements, preferencesReadable]);

  const orbBackgrounds = useMemo(() => {
    return ORB_BACKGROUNDS_BY_PALETTE[palette] || ORB_BACKGROUNDS_BY_PALETTE.cblue;
  }, [palette]);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('app_sidebar_collapsed', String(next));
      return next;
    });
  }, []);

  // تبديل الوضع بيصحّح البلِت لو الحالي مش من مجموعة الوضع الجديد
  // (الليلي: بني وقور أو برجندي غامق بس).
  const snapPaletteToMode = useCallback((mode: ThemeMode) => {
    setPalette((prev) => {
      const allowed = palettesForMode(mode);
      if (allowed.includes(prev)) return prev;
      const next = allowed[0];
      localStorage.setItem('app_system_palette', next);
      return next;
    });
  }, []);

  // التبديل بين الفاتح والغامق اتشال من الواجهة، والدالة دي بتفضل عشان
  // الشاشات اللي لسه بتناديها تفضل شغالة: بتثبّت الغامق وخلاص.
  const handleUpdateThemeMode = useCallback((_mode: ThemeMode) => {
    setThemeMode();
    localStorage.setItem('app_active_theme', 'dark');
    snapPaletteToMode('dark');
  }, [setThemeMode, snapPaletteToMode]);

  const handleUpdatePalette = useCallback((pal: Palette) => {
    setPalette(pal);
    localStorage.setItem('app_system_palette', pal);
    const mode = PALETTE_CONFIGS[pal]?.mode || 'light';
    setThemeMode(mode);
    localStorage.setItem('app_active_theme', mode);
    showToast(`🎨 تم تفعيل الثيم: ${PALETTE_LABELS[pal] || pal}`);
  }, [showToast]);

  const handleUpdateOpacity = useCallback((val: number) => {
    setOpacity(val);
    localStorage.setItem('app_glass_opacity', val.toString());
    showToast(`✨ تم ضبط شفافية الزجاج السائل: ${Math.round(val * 100)}%`);
  }, [showToast]);

  const handleUpdateUiZoom = useCallback((val: number, options?: { silent?: boolean }) => {
    const clamped = clampUiZoom(val);
    setUiZoom(clamped);
    localStorage.setItem('app_ui_zoom', String(clamped));
    if (!options?.silent) {
      showToast(`🖥️ تم ضبط نسبة عرض الواجهة: ${Math.round(clamped * 100)}%`);
    }
  }, [showToast]);

  const handleResetUiZoom = useCallback(() => {
    setUiZoom(DEFAULT_UI_ZOOM);
    localStorage.setItem('app_ui_zoom', String(DEFAULT_UI_ZOOM));
    showToast(`🖥️ تم استعادة نسبة العرض الافتراضية (${Math.round(DEFAULT_UI_ZOOM * 100)}%)`);
  }, [showToast]);

  const handleSaveWelcome = useCallback((u: string, r: string) => {
    setWelcomeUser(u);
    setWelcomeRole(r);
    localStorage.setItem('app_welcome_user', u);
    localStorage.setItem('app_welcome_role', r);
    showToast('✅ تم حفظ لوحة الترحيب بنجاح');
  }, [showToast]);

  const handleSaveBasePath = useCallback((p: string) => {
    setBasePath(p);
    localStorage.setItem('app_base_encyclopedia_path', p);
    showToast('✅ تم حفظ مسار الموسوعة بنجاح');
  }, [showToast]);

  const handleSaveClientsBasePath = useCallback((p: string) => {
    setClientsBasePath(p);
    localStorage.setItem('app_clients_base_path', p);
    showToast('✅ تم حفظ مسار ملفات الموكلين بنجاح');
  }, [showToast]);

  const handleSaveProfile = useCallback((prof: LawyerProfile) => {
    setProfile(prof);
    writePreference('app_lawyer_profile', prof);
    showToast('✅ تم حفظ بيانات بطاقة المحامي بنجاح');
  }, [showToast]);

  const handleUpdateAgreedFee = useCallback((clientId: string, amount: number) => {
    setClientAgreedFees((prev) => ({
      ...prev,
      [clientId]: amount,
    }));
  }, []);

  const handleToggleSettlement = useCallback((clientId: string, isSettled: boolean, notes?: string) => {
    setClientSettlements((prev) => ({
      ...prev,
      [clientId]: {
        isSettled,
        settledDate: isSettled ? new Date().toISOString().split('T')[0] : undefined,
        notes,
      },
    }));
    showToast(isSettled ? '✅ تم اعتماد تصفية الحساب للموكل' : 'تم إلغاء التصفية وإعادة فتح الحساب');
  }, [showToast]);

  return {
    cardBlur,
    setCardBlur: (value: number) => {
      const next = Math.max(0, Math.min(12, Math.round(Number(value) || 0)));
      setCardBlur(next);
      localStorage.setItem('app_card_blur', String(next));
    },
    preferencesReadable,
    preferencesReadError: initialPreferenceReads.current.error || '',
    profile,
    setProfile,
    welcomeUser,
    setWelcomeUser,
    welcomeRole,
    setWelcomeRole,
    basePath,
    setBasePath,
    clientsBasePath,
    setClientsBasePath,
    themeMode,
    setThemeMode,
    palette,
    setPalette,
    opacity,
    setOpacity,
    uiZoom,
    setUiZoom,
    isSidebarCollapsed,
    setIsSidebarCollapsed,
    clientAgreedFees,
    setClientAgreedFees,
    clientSettlements,
    setClientSettlements,
    pushSoundEnabled,
    setPushSoundEnabled,
    desktopStorageHydratedRef,
    rendererSettingsRef,
    applyRendererSettings,
    orbBackgrounds,
    handleToggleSidebar,
    handleUpdateThemeMode,
    handleUpdatePalette,
    handleUpdateOpacity,
    handleUpdateUiZoom,
    handleResetUiZoom,
    handleSaveWelcome,
    handleSaveBasePath,
    handleSaveClientsBasePath,
    handleSaveProfile,
    handleUpdateAgreedFee,
    handleToggleSettlement,
  };
}
