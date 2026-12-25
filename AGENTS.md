# AGENTS.md — قواعد العمل على Legal AI Pro

هذا الملف لأي وكيل أو مطوّر يشتغل على الريبو ده. اقرأه قبل أول كوميت.

## إيه المشروع

برنامج إدارة مكتب محاماة (قضايا، موكلين، جلسات، مذكرات، مالية، مزامنة أجهزة).
**نسخة المكتب (PC) هي الأصل**، ونسخة التليفون تابع لها. **البيانات حقيقية لمكتب حقيقي** — أي تعامل معها كأنها بيانات عميل حي.

## بنية الريبو

| المسار | إيه ده |
|---|---|
| `office/` | تطبيق المكتب: واجهة React + `server.ts` (السيرفر المحلي) + `android/` (Capacitor) |
| `tauri/` | غلاف سطح المكتب (Tauri 2): `src-tauri/` فيه `main.rs` و`Cargo.toml` و`tauri.conf.json` |
| `.github/workflows/` | البوابات والبناءات (تحت) |
| `office/scripts/` | فحوص وأدوات، منها `uitest/` (بوابات المتصفح) |
| `docs/` | `known-defects.md` وغيره |

## قواعد ثابتة

- **مفيش سيرفر سحابي.** المكتب هو السيرفر الرئيسي، والأجهزة بتوصل له على الشبكة/ Tailscale.
- **مفيش تليمتري ومفيش أي نداء شبكة لبرّه** غير اللي موجود في الكود بالفعل. أي نداء جديد لخدمة خارجية ممنوع.
- **الموديل محلي.** `office/src/server/aiService.ts` بيكلم `ollama` على `http://127.0.0.1:11434` افتراضيًا.
- **أدوار المستخدم اتنين:** **رئيس** (`general_manager`) و**محامي** (`assistant_lawyer`).
  **المكتب هوية جهاز، مش دور مستخدم.** الكود حاليًا لسه فيه `'office'` كدور تالت في
  `office/src/auth/roles.ts:10` — ده جزء من العيب المسجّل تحت، مش قاعدة معتمدة.
- **منفذ واحد** من الإعدادات: `PORT` (`office/server.ts:263`، الافتراضي 3000)، والإعداد بيتزامن في `cfg.hub`.
- **هوية نسخة المكتب لازم تكون مسجّلة فعلًا في البيانات:** صف باسم ونوع **«جهاز المكتب»**
  في `users` أو في مخزن الأجهزة، والواجهة تقرا منه. الكمبيوتر هو المكتب: مفيش شاشة بتسأل
  «فين المكتب». الهوية المؤقتة `office_local` اللي في `office/src/auth/session.ts:68`
  **عيب مسجّل** (مش صف في `users`)، مش قاعدة — شوف قسم العيوب تحت.

## ممنوعات صريحة

1. **ممنوع دمج PR من غير مراجعة.**
2. **ممنوع تخفيف أو تخطي أي بوابة فحص**، ولا حذف خلية، ولا تحويل عتبة لتعدّي. البوابة الحمرا تتصلح هي أو يتصلح سببها.
3. **ممنوع لمس هوية الحساب** أو تحويلها لهوية وهمية.
4. **ممنوع أي سر أو مفتاح في الكود.** الأسرار في GitHub Secrets أو الخزنة، مش في الريبو.
5. **ممنوع كود ميت أو مكرر.**
6. **ممنوع أي حاجة تطلّع بيانات المكتب برّه** — لا في لوج، ولا في تقرير، ولا في لقطة شاشة منشورة.
7. **ممنوع النشر من كوميت بوابته حمرا** (التفاصيل تحت).

## الواجهة العربية

- الاتجاه RTL في كل الشاشات.
- **الأرقام عربي-هندية (٠١٢٣٤٥٦٧٨٩)** في النصوص المعروضة. `npm run verify:digits` بيفحص ده.
- **المصطلحات الإنجليزية داخل `<bdi>`** عشان اتجاهها ما يقلبش الجملة.
- الألوان من متغيّرات الثيم بس، مفيش hex/rgb ثابت في المكوّنات.

## الأوامر الحقيقية

من `office/package.json`:

```bash
cd office
npm ci                 # تثبيت الحزم
npm run dev            # سيرفر التطوير (tsx server.ts)
npm run build          # بناء الواجهة + حزم السيرفر في dist/
npm start              # تشغيل dist/server.cjs
npm run lint           # tsc --noEmit
npm run verify:all     # lint + verify:rules + verify:tests
npm run verify:rules
npm run verify:tests
npm run verify:menus
npm run verify:digits
npm run verify:duplication
npm run verify:separation
npm run verify:acceptance   # مصفوفة القبول — ٨ أجهزة
```

بوابات الواجهة (متصفح حقيقي، من `office/`):

```bash
node scripts/uitest/my-requests.mjs          # بوابة «طلباتي»
node scripts/verify-colors.mjs               # كل لون من متغيّر ثيم
node scripts/uitest/contrast-audit.mjs --gate            # كل اللوحات
node scripts/uitest/contrast-audit.mjs --gate --palette rgold
```

بناء ويندوز (نفس اللي في `tauri-windows.yml`):

```bash
cd office && npm ci && npm run build
cd tauri/src-tauri && npx --yes '@tauri-apps/cli@^2' build --verbose
```

الأندرويد (Capacitor):

```bash
cd office && npm run cap:sync     # vite build + cap sync android
npm run android:apk               # gradlew assembleDebug
```

## البوابات في CI (`.github/workflows/`)

| الـworkflow | إمتى بيشتغل | بيقيس إيه |
|---|---|---|
| `acceptance.yml` | push على `main` / `final/m110` / `release/**`، وPR على `main`، ويدوي | فحوص الأنواع والوحدات، مصفوفة القبول (٨ أجهزة)، الصلاحيات، الاعتماد، الحذف والطمبستون، الملف الوارد، مصادقة المزامنة، بوابة الواجهة، بوابة «طلباتي»، بوابة هوية نسخة المكتب، بوابة الألوان، مصفوفة القواعد |
| `tauri-windows.yml` | يدوي، ودُفعة تاج `v*` | بناء مثبّت ويندوز (+ لقطات). النشر بس لما `publish=true` أو دُفعة تاج |
| `android-apk-main.yml` | يدوي | APK موقّع بمفتاح الإصدار من الأسرار |
| `android-test-apk.yml` | يدوي، **وكمان أي دُفعة تاج** (شوف العيب ٣ تحت) | APK توقيع debug للاختبار |
| `tauri-run-proof.yml` | يدوي | إثبات تشغيل نسخة T |

## قبل التسليم

1. **البناء والاختبارات وكل بوابات القبول لازم تخضر على نفس الكوميت اللي هينشر.** مفيش نشر من كوميت بوابته حمرا — ولا «الفرق صفر» ولا «السبب بيئي».
2. البوابة الفاشلة تتصلح هي أو يتصلح سببها. مفيش تخطي ومفيش allowlist جديد من غير سبب مكتوب.
3. رقم النسخة في **٥ مواضع** ويتغيّروا مع بعض:
   - `office/package.json` → `version`
   - `office/package.json` → `displayVersion`
   - `office/package.json` → `androidVersionCode`
   - `tauri/src-tauri/Cargo.toml` → `version`
   - `office/src/lib/appVersion.ts` → `FALLBACK_VERSION`
4. العيوب المعروفة تتوثّق في `docs/known-defects.md` بالرقم والملف والسبب، ومتى هتتصلح.

## عيوب معروفة على `main`

الملف ده بيوصف **الوضع الحالي وعيوبه**، وبيسجّل الوجهة. **ممنوع يعلن إن حاجة اتحققت وهي مش متحققة.**
الأربعة دول مفتوحين على `main` لحد دلوقتي:

1. **هوية المكتب مؤقتة:** `office/src/auth/session.ts:68` بيرجّع `officeHostProfile()` بـ`uid: 'office_local'`
   و`role: 'office'` — و`office_local` **مش موجود في `users`**. المطلوب: صف «جهاز المكتب» مسجّل فعلًا والواجهة تقرا منه.
2. **فحص نطاق الفرع بيتخطى على أي PR:** `office/scripts/uitest/branch-scope-check.mjs` بيرجّع
   `BRANCH_SCOPE_OK` و`exit 0` فورًا لما `GITHUB_EVENT_NAME === 'pull_request'` — يعني الفحص ما بيقيسش حاجة على الـPRs.
3. **APK بينشر على أي تاج:** `.github/workflows/android-test-apk.yml` متظبّط بـ`push: paths:`
   على ملف الـworkflow نفسه، وفلاتر المسارات **مش بتتطبق على دفعات التاجات** — فأي دُفعة تاج بتشغّله،
   وده اللي نشر `android-1.1.9-test2` تلقائيًا من دُفعة تاج `v1.1.9`. المطلوب: شرط `if:` على
   `refs/tags` أو تحويله لـ`workflow_dispatch` بس.
4. **بوابة «هوية نسخة المكتب» بايظة:** بوابة الـacceptance بتدوّر على `[data-office-store-state]`
   (`office/scripts/uitest/office-runtime-identity.mjs:28` وغيره) وده **مش موجود في التطبيق** —
   فالبوابة بتفشل على كل run (آخرها 51713764933).

## فروع التسليم

فروع التسليم المعتمدة: `main` و`final/m110` و`release/*`.
`feat/*` و`fix/*` و`test/*` مش فروع تسليم — الشغل عليها يروح PR.
`node office/scripts/uitest/branch-scope-check.mjs` بيتحقق من ده.
