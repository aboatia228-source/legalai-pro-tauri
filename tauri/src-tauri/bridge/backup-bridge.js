/* طبقة النسخة الاحتياطية في الجسر: بتحوّل شاشة الإعدادات (FullBackupAPI) لنداءات
 * الغلاف. الملف ده بيتحقن في الـwebview زي ما هو، ونفس الملف بيتستخدم في اختبار
 * الشاشة، فمفيش منطق مكرر بين اللي بيشتغل واللي بيتقاس.
 *
 * قواعد:
 *  - عبارة المرور بتفضل في الذاكرة بس: في التذكرة اللي بترجع من الفحص، ومفيش
 *    كتابة ليها على القرص ولا في أي طلب متخزّن.
 *  - الاستعادة بتتنفذ بالتذكرة مش بالمسار، فالشاشة ما تقدرش تسترجع ملف تاني غير
 *    اللي اتعمله فحص واتعرض على المستخدم.
 */
(function () {
  if (window.__installLegalaiBackupBridge) return;
  function install(invoke) {
    if (typeof invoke !== 'function') throw new Error('الغلاف مش جاهز');
    const tickets = new Map();
    let seq = 0;
    const run = async (payload) => {
      const raw = await invoke('backup_job', { job: JSON.stringify(payload) });
      const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!result || result.ok !== true) throw new Error((result && result.error) || 'النسخة الاحتياطية ما رجعتش نتيجة');
      return result;
    };
    const readState = async () => {
      const r = await run({ op: 'state' });
      return r.state;
    };
    return {
      async state() {
        return readState();
      },
      // اختيار مجلد النسخ من مربع حوار الغلاف، وبعده الحفظ في بيانات المكتب.
      async chooseFolder(payload) {
        const current = await readState();
        const suggested = payload && payload.suggested ? (current && current.config && current.config.localFolder) || '' : '';
        const folder = await invoke('pick_backup_folder', { suggested: String(suggested || '') });
        if (!folder) return readState();
        const r = await run({ op: 'setFolder', folder: String(folder) });
        return r.state;
      },
      // مفيش نسخة تلقائية على جدول في نسخة Tauri: الشاشة بتعمل النسخة بإيدها.
      async externalEnabled() {
        return readState();
      },
      async passphrase() {
        return { ok: false, error: 'النسخة دي مش بتحفظ عبارة المرور.' };
      },
      async runNow() {
        return readState();
      },
      async runPortable(payload) {
        const r = await run({ op: 'runPortable', password: String((payload && payload.passphrase) || '') });
        return r.state;
      },
      // فحص الملف: بيختار الملف من مربع حوار الغلاف، بيفتحه بعبارة المرور،
      // وبيرجّع معاينة + تذكرة. مفيش حاجة اتلمست في المكتب في الخطوة دي.
      async inspect(payload) {
        const current = await readState();
        let archivePath = String((payload && payload.archivePath) || '');
        if (!archivePath) {
          archivePath = String(
            (await invoke('pick_backup_file', {
              suggested: (current && current.config && current.config.localFolder) || '',
            })) || ''
          );
        }
        if (!archivePath) return null;
        const passphrase = String((payload && payload.passphrase) || '');
        const r = await run({ op: 'inspect', archivePath, password: passphrase });
        const preview = r.preview || {};
        const ticket = 'restore-' + (++seq) + '-' + Date.now().toString(36);
        tickets.set(ticket, { archivePath, passphrase });
        return Object.assign({}, preview, { ticket });
      },
      async restore(payload) {
        const ticket = String((payload && payload.ticket) || '');
        const held = tickets.get(ticket);
        if (!held) throw new Error('التذكرة دي مش موجودة — اختار النسخة وافحصها تاني.');
        const r = await run({ op: 'restore', archivePath: held.archivePath, password: held.passphrase });
        tickets.delete(ticket);
        // الهب اتقفل والملفات اتبدلت: البرنامج بيعيد التشغيل عشان الهب الجديد
        // يقفل المخزن المستعاد بمفتاح الجهاز ده. المهلة بتخلي الشاشة تعرض النتيجة.
        if (r.result && r.result.ok) setTimeout(() => { try { invoke('restart_app'); } catch (e) { /* بيعيد التشغيل */ } }, 1500);
        return { queued: false, ok: !!(r.result && r.result.ok), result: r.result };
      },
    };
  }
  window.__installLegalaiBackupBridge = install;
})();
