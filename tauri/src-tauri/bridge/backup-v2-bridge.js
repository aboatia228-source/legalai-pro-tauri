/* طبقة النسخة الاحتياطية v2: نفس سطح FullBackupAPI اللي الشاشة بتقراه
 * (`FullBackupPanel.tsx`)، بس فوق محرك Rust الجديد في `tauri/backup-engine`.
 *
 * القديم (`backup-bridge.js`) بيفضل موجود وشغال زي ما هو. الشاشة بتستعمل v2 بس
 * لما الغلاف يركّبه (`hostApi.backupV2`)، فلو الجديد اتشال من مكانه رجع القديم
 * بلا أي تغيير في الواجهة.
 *
 * قواعد:
 *  - عبارة المرور بتفضل في الذاكرة بس: في التذكرة اللي بترجع من الفحص، ومفيش
 *    كتابة ليها على القرص من هنا. الحفظ للنسخة التلقائية أمر مستقل في الغلاف
 *    (DPAPI)، ومش بيتنادى من المسار اليدوي.
 *  - الاستعادة بتتنفذ بالتذكرة مش بالمسار، فالشاشة ما تقدرش تسترجع ملف تاني
 *    غير اللي اتعمله فحص واتعرض على المستخدم.
 */
(function () {
  if (window.__installLegalaiBackupBridgeV2) return;

  function install(invoke) {
    if (typeof invoke !== 'function') throw new Error('الغلاف مش جاهز');
    const tickets = new Map();
    let seq = 0;

    const parse = (raw) => (typeof raw === 'string' ? JSON.parse(raw) : raw);

    // اسم الملف بالتاريخ المحلي كما يراه المستخدم (المحرك بيعمل UTC لوحده،
    // والنسخة المجدولة الساعة ١٢ بالليل بتقع على اليوم اللي فات بتوقيت UTC).
    const localLabel = () => {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    };

    const readState = async () => {
      const raw = await invoke('backup_v2_state');
      const s = parse(raw) || {};
      const last = s.last && typeof s.last === 'object' ? s.last : null;
      const newest = s.newest || null;
      const folder = String(s.folder || '');
      const unavailable = Boolean(folder) && s.folderAvailable === false;
      const empty = { lastOkAt: '', lastRunAt: '', sizeBytes: 0, counts: null, error: '' };
      const portable = last && last.ok
        ? {
            lastOkAt: String(last.at || ''),
            lastRunAt: String(last.at || ''),
            sizeBytes: Number((newest && newest.bytes) || last.bytes || 0),
            counts: null,
            documents: 0,
            error: '',
          }
        : { ...empty, error: last && last.error ? String(last.error) : '' };
      return {
        config: {
          localFolder: folder,
          offsiteFolder: '',
          offsiteEnabled: false,
          passphraseSet: Boolean(s.passphraseSaved),
          passphraseWarningSeen: false,
        },
        status: { local: { ...empty }, offsite: { ...empty }, portable },
        busy: false,
        driveSuggestion: '',
        sameVolume: false,
        localUnavailable: unavailable,
        offsiteUnavailable: false,
        oldLocalCopy: false,
        oldExternalCopy: false,
        destination: { folder, chosen: Boolean(folder), unavailable },
        restore: null,
        lastStoreChanged: Boolean(last && last.storeChanged),
      };
    };

    return {
      async state() {
        return readState();
      },

      // اختيار المجلد: مربّع حوار الغلاف، والحفظ في نفس الملف اللي النسخة
      // القديمة بتقراه (backup-folder.txt) — مجلد واحد للنسختين.
      async chooseFolder(payload) {
        const current = await readState();
        const suggested = payload && payload.suggested ? current.config.localFolder : '';
        await invoke('backup_v2_choose_folder', { suggested: String(suggested || '') });
        return readState();
      },

      async externalEnabled() {
        return readState();
      },

      // حفظ عبارة المرور للنسخة التلقائية (DPAPI في الغلاف). مش بيتنادى من
      // المسار اليدوي، وبيتمسح بـforgetPassphrase.
      async passphrase(payload) {
        const pass = String((payload && payload.passphrase) || '');
        if (pass.length < 12) throw new Error('عبارة المرور لازم تكون 12 حرف على الأقل.');
        await invoke('backup_v2_save_passphrase', { passphrase: pass });
        return readState();
      },

      async forgetPassphrase() {
        await invoke('backup_v2_forget_passphrase');
        return readState();
      },

      // نسخة كاملة بعبارة المرور اللي المستخدم كتبها دلوقتي. `save` معناها
      // احفظها للنسخة التلقائية (DPAPI في الغلاف) — باختيار المستخدم بس.
      async runPortable(payload) {
        const passphrase = String((payload && payload.passphrase) || '');
        const save = payload && payload.save === true;
        await invoke('backup_v2_run', { passphrase, label: localLabel(), savePassphrase: save });
        return readState();
      },

      // حالة الجدول: النسخة التلقائية كل يوم الساعة ١٢ بالليل.
      async schedule() {
        return parse(await invoke('backup_v2_schedule_state'));
      },

      async setSchedule(enabled) {
        return parse(await invoke('backup_v2_set_schedule', { enabled: Boolean(enabled) }));
      },

      // نسخة تلقائية/سريعة بالعبارة المحفوظة (DPAPI).
      async runNow() {
        await invoke('backup_v2_run', { passphrase: null, label: localLabel(), savePassphrase: false });
        return readState();
      },

      // فحص نسخة للاستعادة: اختيار الملف من الغلاف، فتحه بعبارة المرور،
      // ومعاينة — من غير أي لمس لبيانات المكتب في الخطوة دي.
      async inspect(payload) {
        const state = await readState();
        let archivePath = String((payload && payload.archivePath) || '');
        if (!archivePath) {
          archivePath = String(
            (await invoke('pick_backup_file', { suggested: state.config.localFolder || '' })) || ''
          );
        }
        if (!archivePath) return null;
        const passphrase = String((payload && payload.passphrase) || '');
        const manifest = parse(await invoke('backup_v2_verify', { path: archivePath, passphrase })) || {};
        const ticket = 'restore-' + (++seq) + '-' + Date.now().toString(36);
        tickets.set(ticket, { archivePath, passphrase });
        return {
          ticket,
          createdAt: String(manifest.created_at || ''),
          file: archivePath.split(/[\\/]/).pop() || archivePath,
          sealed: true,
          documents: 0,
          editions: [{ name: 'LegalAIPro_MasterStorage', counts: null }],
          counts: null,
        };
      },

      // الاستعادة: الغلاف بيوقف الهب، المحرك بيستبدل، والبرنامج بيعيد التشغيل
      // عشان الهب الجديد يقفل المخزن المستعاد بمفتاح جديد.
      async restore(payload) {
        const ticket = String((payload && payload.ticket) || '');
        const held = tickets.get(ticket);
        if (!held) throw new Error('التذكرة دي مش موجودة — اختار النسخة وافحصها تاني.');
        const result = parse(
          await invoke('backup_v2_restore', { path: held.archivePath, passphrase: held.passphrase })
        );
        tickets.delete(ticket);
        if (result && result.ok) {
          setTimeout(() => {
            try { invoke('restart_app'); } catch (e) { /* بيعيد التشغيل */ }
          }, 1500);
        }
        return { queued: false, ok: !!(result && result.ok), result };
      },
    };
  }

  window.__installLegalaiBackupBridgeV2 = install;
})();
