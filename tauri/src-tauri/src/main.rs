//! Legal AI Pro T — غلاف Tauri 2 حول نفس هب Node ونفس المخزن.
//! القاعدة: الواجهة زي ما هي، والهب زي ما هو، واللي بيتغير الغلاف بس.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// ميزانية البداية كلها (تشغيل الهب + السر + عقد الجاهزية). كانت مقسومة على
/// أربع مهل منفصلة، وكل واحدة كانت تقدر تعلن فشل والتانية لسه بتجهز.
const STARTUP_BUDGET_SECS: u64 = 240;
const HUB_PORT_FIRST: u16 = 3000;
const HUB_PORT_LAST: u16 = 3099;
/// هوية إصدار واحدة: نفس الرقم في الحزمة والشاشة واسم المثبّت والإصدار.
/// قبل كده كان الغلاف بيقول 1.0.2T والشجرة بتقول 1.2.56 — رقمان مختلفان
/// لنفس النسخة، وده أول حاجة المستخدم بيشوفها.
// الرقم الرقمي والرقم المعروض بييجوا من office/package.json عن طريق build.rs.
// المصدر واحد، واللي بيتعرض مشتق منه (M-1.1.0) مش مكتوب بإيد في أي ملف تاني.
const NUMERIC_VERSION: &str = env!("LEGALAI_APP_VERSION");
const DISPLAY_VERSION: &str = env!("LEGALAI_DISPLAY_VERSION");
/// سجل إعداد المكتب: بيتكتب مرة واحدة على الجهاز ده، وبيحمل اسم المكتب
/// وبياناته. وجوده معناه إن التنصيب ده اتظبط ومبقى مكتب مستقل.
const SETUP_FILE: &str = ".office_setup.json";

struct HubProcess(Mutex<Option<Child>>);
/// عملية محرك الذكاء المحلي: بنحتفظ بيها عشان تتقتل مع البرنامج. من غير كده
/// كل فتح للبرنامج كان بيسيب محرك شغال للأبد (وقفل المحرك في المحرك نفسه
/// بيمنع النسخة التانية، لكن العملية القديمة كانت بتفضل قايمة).
struct AiRuntimeProcess(Mutex<Option<Child>>);

/// ملفات الهب: في التطوير من الشجرة، وفي المثبت من مجلد الموارد.
fn resolve_server(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("dist").join("server.cjs"));
        candidates.push(dir.join("resources").join("dist").join("server.cjs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("dist").join("server.cjs"));
        }
    }
    candidates.push(PathBuf::from("../office/dist/server.cjs"));
    candidates.into_iter().find(|p| p.exists())
}

/// مجلد الواجهة (index.html) اللي الهب بيخدمه. من غيره الهب بيخدم فاضي
/// والنافذة بتفتح على 404 — وده اللي بيخلي الشاشة فاضية والبيانات على القرص.
fn resolve_web_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("dist"));
        candidates.push(dir.join("resources").join("dist"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("dist"));
            candidates.push(parent.join("resources").join("dist"));
        }
    }
    candidates.push(PathBuf::from("../office/dist"));
    candidates.into_iter().find(|p| p.join("index.html").exists())
}

fn resolve_node(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let sidecar = parent.join(if cfg!(windows) { "node.exe" } else { "node" });
            if sidecar.exists() {
                return sidecar;
            }
        }
    }
    if let Ok(dir) = app.path().resource_dir() {
        let sidecar = dir.join(if cfg!(windows) { "node.exe" } else { "node" });
        if sidecar.exists() {
            return sidecar;
        }
    }
    PathBuf::from("node")
}

/// سكربت النسخة الاحتياطية: نفس ملف إلكترون (`backupChild.cjs`)، بيتشحن في
/// الحزمة تحت `resources/electron`. في التطوير بنجيبه من الشجرة.
fn resolve_backup_child(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("electron").join("backupChild.cjs"));
        candidates.push(dir.join("resources").join("electron").join("backupChild.cjs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("electron").join("backupChild.cjs"));
            candidates.push(parent.join("resources").join("electron").join("backupChild.cjs"));
        }
    }
    candidates.push(PathBuf::from("../office/electron/backupChild.cjs"));
    candidates.into_iter().find(|p| p.exists())
}

/// تشغيل النسخة الاحتياطية: بنكتب الـjob على stdin وبنجمع اللي السكربت
/// بيطبعه (سطر JSON لكل خطوة، وآخر سطر هو النتيجة). مفيش تفسير هنا —
/// السكربت هو اللي بيقرر، والغلاف بينقل.
fn run_backup_child(node: &Path, script: &Path, job: &str) -> Result<String, String> {
    run_backup_child_with_key(node, script, job, None)
}

/// نفس التشغيل، ومعاه مفتاح قفل المخزن لما العملية تحتاجه (النسخة بس).
/// المفتاح بيوصل للعملية في البيئة، مش في الطلب، ومش بيتكتب في أي ملف.
fn run_backup_child_with_key(
    node: &Path,
    script: &Path,
    job: &str,
    store_key: Option<&str>,
) -> Result<String, String> {
    let mut backup_cmd = Command::new(node);
    backup_cmd
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("ELECTRON_RUN_AS_NODE", "1");
    if let Some(key) = store_key {
        backup_cmd.env("LEGALAI_STORE_KEY", key);
    }
    hidden(&mut backup_cmd);
    let mut child = backup_cmd
        .spawn()
        .map_err(|err| format!("مش قادر أشغّل عملية النسخة الاحتياطية: {err}"))?;
    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(job.as_bytes())
            .map_err(|err| format!("مش قادر أبعت طلب النسخة الاحتياطية: {err}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|err| format!("عملية النسخة الاحتياطية ما خلصتش: {err}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let last = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .last()
        .unwrap_or("")
        .to_string();
    if last.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("النسخة الاحتياطية ما رجعتش نتيجة: {}", stderr.trim()));
    }
    Ok(last)
}

#[tauri::command]
async fn backup_snapshot(app: tauri::AppHandle, job: String) -> Result<String, String> {
    let node = resolve_node(&app);
    let script = resolve_backup_child(&app)
        .ok_or_else(|| "سكربت النسخة الاحتياطية مش موجود في الحزمة (resources/electron/backupChild.cjs).".to_string())?;
    tauri::async_runtime::spawn_blocking(move || run_backup_child(&node, &script, &job))
        .await
        .map_err(|err| format!("خيط النسخة الاحتياطية فشل: {err}"))?
}

/// نفس بحث سكربت النسخة، بس لأي سكربت في resources/electron.
/// بيحط مسار بيانات المكتب في الطلب لو الشاشة ما بعتتهوش.
fn with_data_dir(job: &str) -> Result<String, String> {
    let mut value: serde_json::Value = serde_json::from_str(job).map_err(|e| format!("طلب غير صالح: {e}"))?;
    let needs_dir = value.get("dataDir").map(|v| v.as_str().unwrap_or("").is_empty()).unwrap_or(true);
    if needs_dir {
        let office = load_office().ok_or_else(|| "مفيش مكتب مسجّل على الجهاز ده.".to_string())?;
        value["dataDir"] = serde_json::Value::String(office.dir.display().to_string());
    }
    serde_json::to_string(&value).map_err(|e| format!("طلب غير صالح: {e}"))
}

fn resolve_electron_script(app: &tauri::AppHandle, name: &str) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("electron").join(name));
        candidates.push(dir.join("resources").join("electron").join(name));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("electron").join(name));
            candidates.push(parent.join("resources").join("electron").join(name));
        }
    }
    candidates.push(PathBuf::from("../office/electron").join(name));
    candidates.into_iter().find(|p| p.exists())
}


/// الاستعادة لازم تكون والسيرفر واقف — ده مش تفضيل، ده شرط السلامة:
/// السيرفر بيكتب المخزن في الذاكرة وبيعمل temp+rename كل ما البيانات تتغير،
/// فلو الاستبدال حصل وهو شغال، أول كتابة بعده بتمسح الاستعادة أو تخلط
/// نصين. الضمان هنا ثلاث خطوات مقاسة:
///  1. الهب اللي الغلاف شغّله بيتقفل (kill + wait) — مش بنفترض إنه مات.
///  2. بنستنى لحد ما البورت يرفض الاتصال ومفيش رد /api/health بهوية خدمتنا،
///     بمهلة 15 ثانية. لو لسه بيرد، بنرفض الاستعادة بدل ما نكتب تحت سيرفر حي.
///  3. الاستبدال نفسه ذرّي في السكربت (رينيم مجلد كامل)، فمفيش لحظة يكون
///     فيها المخزن نصّه من النسخة ونصّه من الحالي.
fn stop_hub_for_restore(app: &tauri::AppHandle, port: u16) -> Result<(), String> {
    if let Some(state) = app.try_state::<HubProcess>() {
        if let Ok(mut slot) = state.0.lock() {
            if let Some(mut child) = slot.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    loop {
        let probe = std::net::TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([127u8, 0, 0, 1], port)),
            std::time::Duration::from_millis(250),
        );
        if probe.is_err() && hub_service_identity(port).is_none() {
            return Ok(());
        }
        if std::time::Instant::now() >= deadline {
            return Err(format!(
                "سيرفر المكتب لسه شغال على البورت {port} — مش هسترجع والبيانات بتتكتب. اقفل البرنامج من التري وافتحه وجرب تاني."
            ));
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

/// النسخة الاحتياطية بعبارة مرور: العملية نفسها في tauriBackupHost.cjs،
/// والعبارة بتيجي في الطلب وبتفضل في الذاكرة — مفيش كتابة ليها في أي مكان.
#[tauri::command]
async fn backup_job(app: tauri::AppHandle, job: String) -> Result<String, String> {
    let node = resolve_node(&app);
    // مسار بيانات المكتب بيتحدد هنا في الغلاف، مش من الشاشة: الواجهة ما تقررش
    // على أي مجلد بتشتغل النسخة.
    let job = with_data_dir(&job)?;
    let script = resolve_electron_script(&app, "tauriBackupHost.cjs")
        .ok_or_else(|| "سكربت النسخة الاحتياطية مش موجود في الحزمة (resources/electron/tauriBackupHost.cjs).".to_string())?;
    // مفتاح المخزن بيتحسب هنا للعمليات اللي بتحتاجه بس (نسخة). الاستعادة
    // بتاخد الأرشيف مكشوف، ومحتاجة مفتاح جديد بعدها — مش القديم.
    let needs_key = serde_json::from_str::<serde_json::Value>(&job)
        .ok()
        .and_then(|v| v.get("op").and_then(|o| o.as_str()).map(|o| o == "backup" || o == "runPortable"))
        .unwrap_or(false);
    let store_key = if needs_key {
        serde_json::from_str::<serde_json::Value>(&job)
            .ok()
            .and_then(|v| v.get("dataDir").and_then(|d| d.as_str()).map(|d| d.to_string()))
            .and_then(|dir| store_seal_key(std::path::Path::new(&dir)).ok())
    } else {
        None
    };
    let is_restore = serde_json::from_str::<serde_json::Value>(&job)
        .ok()
        .and_then(|v| v.get("op").and_then(|o| o.as_str()).map(|o| o == "restore"))
        .unwrap_or(false);
    let mut hub_stopped = false;
    if is_restore {
        let office = load_office().ok_or_else(|| "مفيش مكتب مسجّل على الجهاز ده.".to_string())?;
        stop_hub_for_restore(&app, office.port)?;
        hub_stopped = true;
        append_hub_log(&office.dir, "restore: hub stopped and port closed");
    }
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        run_backup_child_with_key(&node, &script, &job, store_key.as_deref())
    })
    .await
    .map_err(|err| format!("خيط النسخة الاحتياطية فشل: {err}"))?;
    if is_restore {
        let dir = load_office().map(|o| o.dir);
        match &outcome {
            Ok(_) => {
                if let Some(dir) = dir {
                    append_hub_log(&dir, "restore: files swapped, restarting");
                }
            }
            Err(err) => {
                if let Some(dir) = dir {
                    append_hub_log(&dir, &format!("restore failed after hub stop: {err}"));
                }
                if hub_stopped {
                    return Err(format!(
                        "{err} — سيرفر المكتب واقف دلوقتي ومفيش حاجة اتلمست في البيانات الحالية. اقفل البرنامج وافتحه تاني."
                    ));
                }
            }
        }
    }
    outcome
}

/// إعادة تشغيل البرنامج بعد استعادة ناجحة: الهب الجديد بيقفل المخزن المستعاد
/// بمفتاح جديد للجهاز ده، والنافذة بتفتح على بيانات النسخة.
#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

// ---------- النسخة الاحتياطية v2: المحرك الجديد (tauri/backup-engine) ----------
//
// ده مسار جديد **جنب** القديم (`backup_job` + `backup-bridge.js`). القديم بيفضل
// شغال زي ما هو، والواجهة بتستعمل الجديد بس لو الغلاف ركّبه (`hostApi.backupV2`).
// المنطق كله في crate `legalai-backup` (بيتجرّب لوحده)، واللي هنا قشرة رقيقة:
// قراءة إعداد، نداء المحرك، وحفظ نتيجة.

const BACKUP_V2_PASS_FILE: &str = "backup-v2-passphrase.dpapi";
const BACKUP_V2_LAST_FILE: &str = "backup-v2-last.json";
const BACKUP_V2_KEEP: usize = 2;

fn backup_v2_dir() -> Result<PathBuf, String> {
    load_office()
        .map(|office| office.dir)
        .ok_or_else(|| "مفيش مكتب مسجّل على الجهاز ده.".to_string())
}

fn backup_v2_folder(dir: &Path) -> Option<PathBuf> {
    let raw = std::fs::read_to_string(dir.join("backup-folder.txt")).unwrap_or_default();
    let trimmed = raw.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

/// عبارة المرور المحفوظة للنسخة التلقائية بس: مقفولة بـDPAPI لحساب ويندوز ده.
/// الاستعادة على جهاز تاني بتتعمل بعبارة المرور اللي المستخدم بيكتبها، ومفيش
/// حاجة هنا بتخلي الأرشيف نفسه محتاج الجهاز ده.
#[cfg(target_os = "windows")]
fn backup_v2_saved_passphrase(dir: &Path) -> Option<String> {
    let sealed = std::fs::read(dir.join(BACKUP_V2_PASS_FILE)).ok()?;
    let plain = dpapi::unprotect(&sealed).ok()?;
    String::from_utf8(plain).ok()
}

#[cfg(not(target_os = "windows"))]
fn backup_v2_saved_passphrase(_dir: &Path) -> Option<String> {
    None
}

#[cfg(target_os = "windows")]
fn backup_v2_store_passphrase(dir: &Path, passphrase: &str) -> Result<(), String> {
    let sealed = dpapi::protect(passphrase.as_bytes())?;
    std::fs::write(dir.join(BACKUP_V2_PASS_FILE), sealed)
        .map_err(|err| format!("حفظ عبارة المرور للنسخة التلقائية: {err}"))
}

#[cfg(not(target_os = "windows"))]
fn backup_v2_store_passphrase(_dir: &Path, _passphrase: &str) -> Result<(), String> {
    Err("حفظ عبارة المرور للنسخة التلقائية مبني على ويندوز.".to_string())
}

fn backup_v2_write_last(dir: &Path, value: &serde_json::Value) {
    let _ = std::fs::write(dir.join(BACKUP_V2_LAST_FILE), value.to_string());
}

fn backup_v2_read_last(dir: &Path) -> serde_json::Value {
    std::fs::read_to_string(dir.join(BACKUP_V2_LAST_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(serde_json::Value::Null)
}

/// حالة النسخ للشاشة: المجلد، النسخ الموجودة، آخر نتيجة، وهل فيه عبارة محفوظة.
#[tauri::command]
async fn backup_v2_state() -> Result<String, String> {
    let dir = backup_v2_dir()?;
    let folder = backup_v2_folder(&dir);
    let state = match folder.as_deref() {
        Some(path) => legalai_backup::folder_state(path).map_err(|err| format!("{err:#}"))?,
        None => legalai_backup::FolderState {
            folder: String::new(),
            folder_available: false,
            archives: Vec::new(),
            newest: None,
            total_bytes: 0,
        },
    };
    Ok(serde_json::json!({
        "folder": folder.map(|path| path.display().to_string()).unwrap_or_default(),
        "folderAvailable": state.folder_available,
        "archives": state.archives,
        "newest": state.newest,
        "totalBytes": state.total_bytes,
        "passphraseSaved": backup_v2_saved_passphrase(&dir).is_some(),
        "last": backup_v2_read_last(&dir),
    })
    .to_string())
}

/// اختيار مجلد النسخ: نفس مربّع حوار الغلاف، والحفظ في نفس الملف اللي النسخة
/// القديمة بتقراه، فالمجلد واحد للاتنين.
#[tauri::command]
fn backup_v2_choose_folder(app: tauri::AppHandle, suggested: Option<String>) -> Result<Option<String>, String> {
    let dir = backup_v2_dir()?;
    let picked = pick_backup_folder(app, suggested)?;
    if let Some(folder) = picked.as_deref() {
        std::fs::write(dir.join("backup-folder.txt"), folder)
            .map_err(|err| format!("حفظ مجلد النسخ: {err}"))?;
    }
    Ok(picked)
}

#[tauri::command]
fn backup_v2_save_passphrase(passphrase: String) -> Result<(), String> {
    let dir = backup_v2_dir()?;
    backup_v2_store_passphrase(&dir, passphrase.trim())
}

#[tauri::command]
fn backup_v2_forget_passphrase() -> Result<(), String> {
    let dir = backup_v2_dir()?;
    std::fs::remove_file(dir.join(BACKUP_V2_PASS_FILE)).map_err(|err| format!("مسح عبارة المرور: {err}"))
}

/// نسخة كاملة. `passphrase` فاضي = استخدم المحفوظة للنسخة التلقائية.
#[tauri::command]
async fn backup_v2_run(
    passphrase: Option<String>,
    label: Option<String>,
    save_passphrase: Option<bool>,
) -> Result<String, String> {
    let dir = backup_v2_dir()?;
    let folder = backup_v2_folder(&dir).ok_or_else(|| "اختار مجلد النسخ الأول.".to_string())?;
    let typed = passphrase.map(|value| value.trim().to_string()).filter(|value| !value.is_empty());
    let pass = match typed {
        Some(value) => value,
        None => backup_v2_saved_passphrase(&dir).ok_or_else(|| {
            "مفيش عبارة مرور محفوظة للنسخة التلقائية — اكتبها مرة وعلّم على الحفظ.".to_string()
        })?,
    };
    if save_passphrase == Some(true) {
        backup_v2_store_passphrase(&dir, &pass)?;
    }
    // مفتاح المخزن بيتقرا هنا (DPAPI) ويروح للمحرك في الذاكرة بس، عشان المخزن
    // المقفول يدخل الأرشيف مكشوفًا ويبقى محمول.
    let store_key = store_seal_key(&dir).ok();
    let data_dir = dir.clone();
    let label = label.unwrap_or_default();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let mut opts = legalai_backup::BackupOptions::new(&data_dir, &folder, &pass);
        opts.store_key_hex = store_key;
        opts.keep = BACKUP_V2_KEEP;
        if !label.is_empty() {
            opts.label = Some(label.as_str());
        }
        legalai_backup::create_backup(&opts)
    })
    .await
    .map_err(|err| format!("خيط النسخة فشل: {err}"))?;

    let at = now_iso();
    match outcome {
        Ok(report) => {
            backup_v2_write_last(
                &dir,
                &serde_json::json!({
                    "ok": true,
                    "at": at,
                    "name": report.name,
                    "file": report.file.display().to_string(),
                    "bytes": report.bytes,
                    "files": report.files,
                    "durationMs": report.duration_ms,
                    "pruned": report.pruned.iter().map(|path| path.display().to_string()).collect::<Vec<_>>(),
                    "pruneError": report.prune_error,
                    "storeChanged": report.store_changed,
                }),
            );
            Ok(serde_json::json!({
                "ok": true,
                "name": report.name,
                "path": report.file.display().to_string(),
                "bytes": report.bytes,
                "files": report.files,
                "sourceBytes": report.source_bytes,
                "durationMs": report.duration_ms,
                "verified": report.verified,
                "createdAt": report.manifest.created_at,
                "storeChanged": report.store_changed,
            })
            .to_string())
        }
        Err(err) => {
            let message = format!("{err:#}");
            backup_v2_write_last(&dir, &serde_json::json!({ "ok": false, "at": at, "error": message }));
            Err(message)
        }
    }
}

/// فحص نسخة: فك تشفير + فك ضغط + بصمة كل ملف. مفيش أي لمس لبيانات المكتب.
#[tauri::command]
async fn backup_v2_verify(path: String, passphrase: String) -> Result<String, String> {
    let archive = PathBuf::from(path);
    let manifest = tauri::async_runtime::spawn_blocking(move || {
        legalai_backup::verify_archive(&archive, &passphrase)
    })
    .await
    .map_err(|err| format!("خيط الفحص فشل: {err}"))?
    .map_err(|err| format!("{err:#}"))?;
    serde_json::to_string(&manifest).map_err(|err| format!("مش قادر أرجّع نتيجة الفحص: {err}"))
}

/// استعادة: الهب بيتوقف الأول (بيكتب المخزن في الذاكرة، فالاستبدال وهو شغّال
/// بيمحي الاستعادة)، وبعدها المحرك بيستبدل وبيحفظ الحالة القديمة كأرشيف.
#[tauri::command]
async fn backup_v2_restore(app: tauri::AppHandle, path: String, passphrase: String) -> Result<String, String> {
    let office = load_office().ok_or_else(|| "مفيش مكتب مسجّل على الجهاز ده.".to_string())?;
    stop_hub_for_restore(&app, office.port)?;
    append_hub_log(&office.dir, "backup v2: hub stopped for restore");
    let data_dir = office.dir.clone();
    let archive = PathBuf::from(path);
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        legalai_backup::restore_swap(&archive, &passphrase, &data_dir)
    })
    .await
    .map_err(|err| format!("خيط الاستعادة فشل: {err}"))?;
    match outcome {
        Ok(report) => {
            append_hub_log(&office.dir, "backup v2: restore swapped, restarting");
            Ok(serde_json::json!({
                "ok": true,
                "files": report.files,
                "bytes": report.bytes,
                "restoredFrom": report.restored_from,
                "previousKeptAt": report.previous_kept_at.map(|path| path.display().to_string()),
            })
            .to_string())
        }
        Err(err) => {
            let message = format!("{err:#}");
            append_hub_log(&office.dir, &format!("backup v2: restore failed: {message}"));
            Err(format!(
                "{message} — سيرفر المكتب واقف دلوقتي ومفيش حاجة اتلمست في البيانات الحالية. اقفل البرنامج وافتحه تاني."
            ))
        }
    }
}

/// ذيل stderr بتاع سيرفر المكتب: آخر 4 كيلو بايت بس، بقصّ آمن على حدود
/// UTF-8 (from_utf8_lossy). الـring ده اللي بيتعرض في تقرير المشكلة اللي
/// المستخدم بينسخه — من غير أي سر.
static HUB_STDERR_TAIL: Mutex<Vec<u8>> = Mutex::new(Vec::new());
const HUB_STDERR_LIMIT: usize = 4096;
/// سر واجهة المكتب الحالي، بيتقرا في الإقلاع. الغلاف بيسأل /api/health بهوية
/// المكتب، لأن الرد العام بقى {ok:true} وبس (مفيش هوية خدمة ولا حالة مخزن).
static OFFICE_SECRET: Mutex<Option<String>> = Mutex::new(None);

fn set_office_secret(value: String) {
    if let Ok(mut slot) = OFFICE_SECRET.lock() {
        *slot = Some(value);
    }
}

/// طلب /api/health للغلاف: نفس اللي الواجهة بتعمله — بيقدّم سر المكتب عشان
/// ياخد التفاصيل. من غير السر الرد {ok:true} وبس، وده مش كفاية للإقلاع.
fn health_request(host: &str) -> String {
    let secret = match OFFICE_SECRET.lock() {
        Ok(slot) => slot.clone().unwrap_or_default(),
        Err(_) => String::new(),
    };
    let mut request = format!("GET /api/health HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n");
    if is_secret(&secret) {
        request.push_str(&format!("x-legalai-office-ui: {secret}\r\n"));
    }
    request.push_str("\r\n");
    request
}

fn push_hub_stderr(chunk: &[u8]) {
    if let Ok(mut tail) = HUB_STDERR_TAIL.lock() {
        tail.extend_from_slice(chunk);
        if tail.len() > HUB_STDERR_LIMIT {
            let cut = tail.len() - HUB_STDERR_LIMIT;
            tail.drain(0..cut);
        }
    }
}

/// هوية الخدمة على البورت: «200 OK» لوحدها مش دليل إن ده سيرفرنا — أي برنامج
/// تاني ممكن يكون واخد البورت. بنسأل /api/health ونقرا "service" من الرد.
///
/// المهلة مش ثابتة: مسار الإقلاع محتاج فحص سريع (250ms) عشان ما يبطّأش الفتح،
/// لكن التقرير اللي المستخدم بيبعته محتاج فحص يستنى المكتب المشغول. بنفس المهلة
/// القصيرة كان التقرير بيقول «هوية الخدمة: (مفيش رد)» على مكتب شغّال، لأن
/// /api/health بيقرا حالة المخزن والواجهات وممكن ياخد أكتر من 250ms على جهاز
/// مشغول.
fn hub_service_identity_with(port: u16, connect_ms: u64, read_ms: u64) -> Option<String> {
    use std::io::{Read, Write};
    let addr: std::net::SocketAddr = format!("127.0.0.1:{}", port).parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(connect_ms)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(read_ms)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(read_ms)));
    stream.write_all(health_request("127.0.0.1").as_bytes()).ok()?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    // بنقرا أول 4 كيلو وبس — الرد بيبدأ بالهيدرز وبعده JSON.
    while buf.len() < 4096 {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&buf).to_string();
    if !text.contains("\"service\"") {
        return None;
    }
    let after = text.split("\"service\"").nth(1)?;
    let value = after.split('"').nth(1)?;
    Some(value.to_string())
}

/// نفس الفحص بمهلة مسار الإقلاع (250ms): بيستخدمه فتح المكتب واستعادة النسخة،
/// وكلاهما محتاج رد سريع أكتر من رد كامل.
fn hub_service_identity(port: u16) -> Option<String> {
    hub_service_identity_with(port, 250, 250)
}

/// مهلة فحص التقرير: المكتب المشغول بيرد في حدود ثانية، ومهلة أطول من كده
/// بتخلّي التقرير نفسه يعلّق.
const DIAG_IDENTITY_CONNECT_MS: u64 = 1500;
const DIAG_IDENTITY_READ_MS: u64 = 2000;

/// تشخيص السيرفر للتقرير اللي المستخدم بينسخه: البورت، النسخة، ذيل stderr،
/// وهوية الخدمة. مفيهوش أي توكن أو سر — الأسرار بتتنقّى قبل النسخ في الواجهة.
///
/// البورت بييجي من الذاكرة (النافذة اللي فتحت) ولو مش موجود من سجل إعداد
/// المكتب، فالمنفذ المحفوظ بيظهر في التقرير حتى لو النافذة ما اتفتحتش.
#[tauri::command]
async fn hub_diagnostics() -> serde_json::Value {
    // الفحص شبكي وبيستنى: بيتعمل في خيط منفصل، وإلا كان هيجمّد الشاشة مدة
    // المهلة كل مرة يتقرا فيها التقرير.
    tauri::async_runtime::spawn_blocking(hub_diagnostics_inner)
        .await
        .unwrap_or_else(|_| serde_json::json!({ "port": 0, "identity": null }))
}

fn hub_diagnostics_inner() -> serde_json::Value {
    let live_port = OFFICE_PORT.load(Ordering::Relaxed);
    // المنفذ المحفوظ في سجل الإعداد: مصدر بيفضل موجود حتى لو النافذة ما فتحتش.
    let office = load_office();
    let record_port = office.as_ref().map(|o| o.port).unwrap_or(0);
    let port = if live_port > 0 { live_port } else { record_port };
    let tail = HUB_STDERR_TAIL
        .lock()
        .map(|b| String::from_utf8_lossy(&b).to_string())
        .unwrap_or_default();
    let identity = if port > 0 {
        hub_service_identity_with(port, DIAG_IDENTITY_CONNECT_MS, DIAG_IDENTITY_READ_MS)
    } else {
        None
    };
    // سبب مكتوب بدل «(مفيش رد)» المجهولة: مفيش بورت معروف، ولا المكتب ما ردّش
    // في المهلة. الاتنين حالات مختلفة واللي بيقرا التقرير لازم يفرّق بينهم.
    let identity_note = if port == 0 {
        "مفيش بورت معروف للفحص"
    } else if identity.is_none() {
        "مفيش رد على 127.0.0.1 في المهلة (2 ثانية)"
    } else {
        ""
    };
    serde_json::json!({
        "port": port,
        "portSource": if live_port > 0 { "window" } else if record_port > 0 { "setup-record" } else { "unknown" },
        "version": DISPLAY_VERSION,
        "numericVersion": NUMERIC_VERSION,
        "stderrTail": tail,
        "officeDir": office.as_ref().map(|o| o.dir.display().to_string()).unwrap_or_default(),
        "officeName": office.as_ref().map(|o| o.name.clone()).unwrap_or_default(),
        "identity": identity,
        "identityNote": identity_note,
    })
}

fn port_open(port: u16) -> bool {
    let addr = format!("127.0.0.1:{}", port);
    match addr.parse() {
        Ok(sock) => TcpStream::connect_timeout(&sock, Duration::from_millis(300)).is_ok(),
        Err(_) => false,
    }
}

/// استعداد الهب من البورت نفسه، مش من نص بيطبعه السيرفر.
/// نص الـstdout اتغيّر مرة (`0.0.0.0 … Mesh VPN API` بقى `127.0.0.1 … office
/// loopback`) والغلاف فضل مستني السطر القديم لحد المهلة، فالإعداد فشل على كل
/// جهاز. اللي بيثبت إن الخدمة قامت هو إن البورت بقى بيرد، مش صياغة سطر.
fn wait_port_open(port: u16, secs: u64) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs) {
        if port_open(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    false
}

/// الهب بيكتب ملف السر أول ما يوصل له أول طلب على /api. عشان الغلاف مايفضلش
/// مستني على الفاضي (والواجهة تفتح على «دخول الأجهزة»)، بنبعت الطلب بنفسنا
/// مرة واحدة بعد ما المنفذ يفتح.
fn poke_hub(port: u16) {
    if let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let _ = stream
            .write_all(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
        let _ = stream.flush();
        let mut buf = [0u8; 512];
        let _ = stream.read(&mut buf);
    }
}

/// جسم /api/health كنص، بقراءة واحدة على الاتصال المحلي — مفيش عميل HTTP جديد.
fn hub_health_body(port: u16, read_timeout_secs: u64) -> Option<String> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(read_timeout_secs)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    stream.write_all(health_request("localhost").as_bytes()).ok()?;
    stream.flush().ok()?;
    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);
                if raw.len() > 1_000_000 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&raw).to_string();
    let body = text.split("\r\n\r\n").nth(1)?.to_string();
    Some(body)
}

/// المخزن جاهز = الهب ردّ على /api/health وقال إن مصدر المخزن مش فشل.
/// الشكل المعتمد هو رد واجهة المكتب: `store.source` (نفس اللي كان بيتقرا قبل
/// 1.1.11). والعلامتين المسطّحتين `storeReady`/`storeSource` بيفضلوا مقبولين
/// كـfallback لو السيرفر رجّعهم، بدل ما الغلاف يعتمد على شكل واحد بالظبط.
fn hub_store_ready(port: u16) -> bool {
    let Some(body) = hub_health_body(port, 12) else {
        return false;
    };
    match serde_json::from_str::<serde_json::Value>(&body) {
        Ok(json) => {
            let nested = json
                .get("store")
                .and_then(|s| s.get("source"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let source = if nested.is_empty() {
                json.get("storeSource").and_then(|v| v.as_str()).unwrap_or("")
            } else {
                nested
            };
            let ready = json
                .get("storeReady")
                .and_then(|v| v.as_bool())
                .unwrap_or(!nested.is_empty());
            ready && !source.is_empty() && source != "failed"
        }
        // لو الجسم اتقطّع (chunked أو قراءة ناقصة) بنعتبره مش جاهز ونعيد،
        // مش بنفتح النافذة على شك.
        Err(_) => false,
    }
}

fn wait_hub_store_ready(port: u16, secs: u64) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs) {
        if hub_store_ready(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
}

/// استعداد المكتب من **عقد واحد**: /api/health بالسر بيرجّع `ready` لما المخزن
/// والهوية وعنوان الاستماع يكونوا اتجهزوا. قبل كده كل جزء كان بيستنى شرطه
/// بمهلته (٢ + ٣٠ + ٨ + ٦٠ ثانية) وكل واحد فيهم كان يقدر يعلن فشل والتاني
/// لسه شغال.
///
/// الترتيب مقصود: الرد العام `{ok:true}` وبس (قرار صاحب المكتب: مفيش أي مفتاح
/// زيادة). فالغلاف بيعمل أول طلب على الرد العام (poke_hub) → الهب بيكتب ملف
/// السر → الغلاف بيقرا السر → وبعدها بس يقدر يقرا `ready` من الرد الكامل.
/// طول ما السر لسه مش متحمّل، الدالة دي بترجع لفحص المخزن القديم وبتفضل تستنى.
fn hub_ready(port: u16) -> bool {
    match hub_health_body(port, 5) {
        Some(body) => match serde_json::from_str::<serde_json::Value>(&body) {
            Ok(json) => match json.get("ready").and_then(|v| v.as_bool()) {
                Some(ready) => ready,
                // نسخة أقدم ما بترجّعش العقد: نرجع لفحص المخزن القديم.
                None => hub_store_ready(port),
            },
            Err(_) => hub_store_ready(port),
        },
        None => false,
    }
}

fn wait_hub_ready(port: u16, secs: u64) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs.max(1)) {
        if hub_ready(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    false
}

fn is_secret(value: &str) -> bool {
    value.len() == 48 && value.chars().all(|c| c.is_ascii_hexdigit())
}

fn office_secret_wait(dir: &Path, secs: u64) -> String {
    let file = dir.join(".office_ui_secret");
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs) {
        if let Ok(value) = std::fs::read_to_string(&file) {
            let trimmed = value.trim().to_string();
            if is_secret(&trimmed) {
                return trimmed;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    String::new()
}

/// إلغاء الإعداد: مفيش مكتب اتفتح، فمفيش سبب إن البرنامج يفضل شغال. بنسيب
/// الرسالة تبان لحظة وبعدها بنقفل.
#[tauri::command]
fn abandon_distribution_setup(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        app.exit(0);
    });
}

/// من غير العلم ده ويندوز بيفتح نافذة كونسول سوداء مع كل عملية بنشغّلها من
/// الغلاف (الهب والنسخة الاحتياطية). نفس اللي مستخدم تحت في open_external:
/// العملية بتشتغل مخفية، ومخرجاتها بتتقرا من الـpipe زي ما هي، فالسجل ما بيخسرش حاجة.
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

/// فتح رابط في البرنامج الافتراضي للجهاز (واتساب، بريد، صفحة).
/// الأوامر المسموحة بس — مفيش تمرير نص خام للـshell.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("مفيش رابط".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = ["http://", "https://", "whatsapp:", "tel:", "mailto:"];
    if !allowed.iter().any(|prefix| lower.starts_with(prefix)) {
        return Err("الرابط ده مش مسموح".to_string());
    }
    if lower.contains('"') || lower.contains('\n') || lower.contains('\r') {
        return Err("الرابط فيه حروف مش مسموحة".to_string());
    }
    let mut command = std::process::Command::new("cmd");
    command.args(["/C", "start", "", trimmed]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
        .spawn()
        .map_err(|err| format!("الرابط ما اتفتحش: {err}"))?;
    Ok(())
}

/// لون شريط عنوان النافذة نفسه (مش الـHTML): ويندوز 11 بيقبل لون كابشن
/// ونص عبر DWM، وويندوز 10 بياخد الوضع الغامق/الفاتح بس. الشريط كان أبيض
/// ثابت في الوضع الليلي، والشاشة كلها غامقة — ده اللي بيصلحه الأمر ده.
#[cfg(windows)]
#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: isize, attr: u32, pv: *const std::ffi::c_void, cb: u32) -> i32;
}

fn parse_hex_rgb(text: &str) -> Option<(u8, u8, u8)> {
    let raw = text.trim().trim_start_matches('#');
    if raw.len() < 6 {
        return None;
    }
    let r = u8::from_str_radix(&raw[0..2], 16).ok()?;
    let g = u8::from_str_radix(&raw[2..4], 16).ok()?;
    let b = u8::from_str_radix(&raw[4..6], 16).ok()?;
    Some((r, g, b))
}

#[tauri::command]
fn set_titlebar_theme(window: tauri::WebviewWindow, dark: bool, color: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let (r, g, b) = parse_hex_rgb(&color).unwrap_or(if dark { (8, 13, 22) } else { (255, 255, 255) });
        // COLORREF = 0x00BBGGRR
        let caption: u32 = ((b as u32) << 16) | ((g as u32) << 8) | (r as u32);
        let immersive: i32 = if dark { 1 } else { 0 };
        let text_color: u32 = if dark { 0x00F2_F2F2 } else { 0x0020_2020 };
        unsafe {
            // 20 = DWMWA_USE_IMMERSIVE_DARK_MODE، 35 = CAPTION_COLOR، 36 = TEXT_COLOR
            DwmSetWindowAttribute(hwnd, 20, &immersive as *const i32 as *const std::ffi::c_void, 4);
            DwmSetWindowAttribute(hwnd, 35, &caption as *const u32 as *const std::ffi::c_void, 4);
            DwmSetWindowAttribute(hwnd, 36, &text_color as *const u32 as *const std::ffi::c_void, 4);
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, dark, color);
        Ok(())
    }
}

/// اختيار مجلد النسخة الاحتياطية: مربّع ويندوز نفسه، مش مسار بيتكتب بالإيد.
/// الصلاحية المفتوحة للمربع ده بس (dialog:allow-open) — مفيش أي وصول عام للملفات.
#[tauri::command]
fn pick_backup_folder(app: tauri::AppHandle, suggested: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    dialog = dialog.set_title("اختار مجلد النسخ الاحتياطية");
    if let Some(dir) = suggested.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        dialog = dialog.set_directory(dir);
    }
    match dialog.blocking_pick_folder() {
        Some(path) => Ok(path.into_path().ok().map(|p| p.display().to_string())),
        None => Ok(None),
    }
}

/// اختيار ملف نسخة للاستعادة من مربع حوار الغلاف. الشاشة ما بتكتبش مسار
/// بإيدها، والمسار اللي بيرجع هو اللي بيتفحص قبل أي استعادة.
#[tauri::command]
fn pick_backup_file(app: tauri::AppHandle, suggested: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    dialog = dialog
        .set_title("اختار ملف النسخة الاحتياطية")
        .add_filter("نسخة LegalAI Pro", &["laip", "zip"]);
    if let Some(dir) = suggested.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        dialog = dialog.set_directory(dir);
    }
    match dialog.blocking_pick_file() {
        Some(path) => Ok(path.into_path().ok().map(|p| p.display().to_string())),
        None => Ok(None),
    }
}

#[tauri::command]
fn ui_ready(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    // المكتب رسم: نافذة الإعداد ونافذة «جاري التشغيل» خلصوا شغلهم.
    if let Some(setup) = app.get_webview_window("setup") {
        let _ = setup.close();
    }
    close_starting(&app);
}

// ---------- المكتب على الجهاز: مجلد لكل مكتب، ومنفذ بيتحدد وقت الإعداد ----------

/// جذر مكاتب الجهاز: كل مكتب بياخد مجلد جواه باسم مفتاحه، فمكتبين على نفس
/// حساب ويندوز ما يتشاركوش مخزن ولا سجلات.
fn offices_root() -> PathBuf {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let dir = PathBuf::from(base).join("LegalAIPro-Offices");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// مكتب على الجهاز ده، مقروء من سجل إعداده.
struct Office {
    key: String,
    dir: PathBuf,
    /// اسم المكتب اللي بيظهر في البرنامج: نفس اسم الأستاذ المحامي، زي ما
    /// الواجهة نفسها بتستخدم `settings.profile.name` كاسم للمكتب.
    name: String,
    port: u16,
    /// هوية المحامي اللي اتكتبت في شاشة أول تشغيل (نفس حقول بطاقة الهوية في
    /// الإعدادات). بتتحقن في تفضيلات الواجهة أول مرة، وبعدها تعديل المستخدم
    /// هو الأصل.
    profile: serde_json::Value,
}

/// حقول هوية المحامي في سجل الإعداد — نفس أسماء LawyerProfile في الواجهة
/// (src/types.ts)، عشان اللي بيتكتب في أول تشغيل يتحقن في `app_lawyer_profile`
/// من غير أي ترجمة أسماء.
const PROFILE_FIELDS: [(&str, &str, usize); 10] = [
    ("officeName", "officeName", 120),
    ("name", "lawyerName", 100),
    ("title", "lawyerTitle", 120),
    ("union", "unionNo", 40),
    ("national", "nationalId", 20),
    ("phone", "phone", 45),
    ("address", "address", 250),
    ("officeSubtitleAr", "officeSubtitleAr", 160),
    ("officeNameEn", "officeNameEn", 160),
    ("officeSubtitleEn", "officeSubtitleEn", 160),
];

fn profile_from_fields(fields: &serde_json::Value) -> serde_json::Value {
    let mut profile = serde_json::Map::new();
    for (key, field, max) in PROFILE_FIELDS {
        profile.insert(
            key.to_string(),
            serde_json::Value::String(field_text(fields, field, max)),
        );
    }
    serde_json::Value::Object(profile)
}

/// نفس الهوية من سجل الإعداد المحفوظ (تشغيل بعد أول مرة).
fn profile_from_record(record: &serde_json::Value) -> serde_json::Value {
    let mut profile = serde_json::Map::new();
    for (key, field, _max) in PROFILE_FIELDS {
        let value = record_text(record, field);
        profile.insert(key.to_string(), serde_json::Value::String(value));
    }
    serde_json::Value::Object(profile)
}

/// بيانات الإعداد اللي كتبها صاحب المكتب على الجهاز ده.
fn setup_record(dir: &Path) -> Option<serde_json::Value> {
    let raw = std::fs::read_to_string(dir.join(SETUP_FILE)).ok()?;
    serde_json::from_str::<serde_json::Value>(&raw).ok()
}

fn record_text(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn office_from_dir(dir: PathBuf) -> Option<Office> {
    let record = setup_record(&dir)?;
    let name = record_text(&record, "officeName");
    let key = record_text(&record, "officeKey");
    let port = record.get("hubPort").and_then(|v| v.as_u64()).unwrap_or(0);
    if name.is_empty() || key.is_empty() || port == 0 || port > u16::MAX as u64 {
        return None;
    }
    let profile = profile_from_record(&record);
    Some(Office { key, dir, name, port: port as u16, profile })
}

/// المكتب اللي البرنامج بيفتحه: اللي سجل الإعداد بيقول إنه الأخير المستخدم.
fn load_office() -> Option<Office> {
    let root = offices_root();
    let key = std::fs::read_to_string(root.join("active-office"))
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    if !key.is_empty() {
        if let Some(office) = office_from_dir(root.join(&key)) {
            return Some(office);
        }
    }
    // مؤشر المكتب الأخير ضاع (قفل مفاجئ مثلًا): لو فيه مكتب واحد مسجّل على
    // الجهاز، هو المكتب. أكتر من واحد من غير مؤشر = مش هنختار بالنيابة عن حد.
    let mut found = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            if let Some(office) = office_from_dir(dir) {
                found.push(office);
            }
        }
    }
    if found.len() == 1 {
        return found.pop();
    }
    None
}

/// أقل منفذ فاضي من 3000 وطالع. المنفذ جزء من إعداد المكتب، مش ثابت في البناء:
/// مكتب تاني شغال على الجهاز (أو نسخة قديمة) مايمنعش المكتب الجديد من الفتح.
fn free_port() -> Option<u16> {
    for port in HUB_PORT_FIRST..=HUB_PORT_LAST {
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Some(port);
        }
    }
    None
}

/// مكتب قديم في المسار المشترك القديم (نسخة اتعملت قبل التوزيع).
/// لو موجود، التنصيب الجديد ما يفتحش مكتب جديد جنبه من غير ما حد يقرر.
/// عدد المكاتب المسجّلة على الجهاز.
fn office_count(root: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter(|entry| entry.path().join(SETUP_FILE).exists())
        .count()
}

/// مخزن النسخة القديمة (إلكترون) في المسار المشترك `%APPDATA%\\LegalAIPro-Main`.
/// بنقراه بالاسم بس — مش بنفتحه ولا بنكتب فيه.
fn legacy_store_present() -> bool {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let legacy = PathBuf::from(base).join("LegalAIPro-Main");
    [
        legacy.join(".office_sync_db.json"),
        legacy.join(".office_sync_db.json.bak"),
        legacy.join("LegalAIPro_MasterStorage").join("legal_office_database.json"),
    ]
    .iter()
    .any(|p| p.exists())
}

/// إشعار مرة واحدة: فيه بيانات نسخة قديمة على الجهاز، البرنامج فتح مكتب جديد،
/// والبيانات القديمة زي ما هي. القرار فيها لصاحب المكتب مش للبرنامج.
fn maybe_show_legacy_notice(app: &tauri::AppHandle) {
    use tauri_plugin_dialog::DialogExt;
    if !legacy_store_present() {
        return;
    }
    let root = offices_root();
    let marker = root.join(".legacy-notice-shown");
    if marker.exists() {
        return;
    }
    append_hub_log(&root, "legacy store present: notice shown, old folder untouched");
    app.dialog()
        .message("فيه بيانات نسخة قديمة على الجهاز في مكانها زي ما هي — البرنامج ما فتحهاش ولا استخدمها ولا مسحها. البرنامج فتح مكتب جديد. القرار في البيانات القديمة ليك انت.")
        .title("بيانات نسخة قديمة")
        .kind(tauri_plugin_dialog::MessageDialogKind::Info)
        .show(move |_| {
            let _ = std::fs::write(&marker, b"1");
        });
}

/// هل فيه مخزن على الجهاز من غير سجل إعداد؟ يبقى مش بتاعنا، وما نلمسوش.
fn foreign_store_present(dir: &Path) -> bool {
    let candidates = [
        dir.join(".office_sync_db.json"),
        dir.join(".office_sync_db.json.bak"),
        dir.join("LegalAIPro_MasterStorage").join("legal_office_database.json"),
    ];
    candidates.iter().any(|p| p.exists())
}

/// مفيش نافذة «جاري تشغيل سيرفر المكتب» تاني: المستخدم شافها كل مرة بيفتح
/// البرنامج، وطلبت تتشال. الحالة بقت تتعرض جوّه التطبيق في «الربط والمزامنة»،
/// والنافذة الرئيسية هي الوحيدة. الدالة دي بتفضل تنضّف أي نافذة قديمة بالاسم
/// (نسخة سابقة من التطبيق ممكن تكون سابتها مفتوحة قبل الترقية).
fn close_starting(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("starting") {
        let _ = window.close();
    }
}

fn open_setup(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let mut builder = WebviewWindowBuilder::new(
        app,
        "setup",
        WebviewUrl::App("setup-office.html".into()),
    )
    .title("إعداد المكتب")
    .inner_size(1024.0, 720.0)
    .min_inner_size(880.0, 620.0);
    if let Some(args) = proof_browser_args() {
        builder = builder.additional_browser_args(&args);
    }
    builder.build()?;
    Ok(())
}

fn field_text(fields: &serde_json::Value, key: &str, max: usize) -> String {
    fields
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

/// تثبيت هوية المكتب من مسار المكتب المعلن (POST /api/office/identity) بعد
/// الإعداد بالظبط. الهب نفسه ما بيخترعش هوية في أي مسار تاني، عشان مكتب
/// مسترجَع من نسخة ناقصة ما ياخدش هوية جديدة بدل هويته.
fn mint_office_identity(port: u16, dir: &Path) {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
        append_hub_log(dir, "identity mint: hub not reachable");
        return;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let request = "POST /api/office/identity HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    if stream.write_all(request.as_bytes()).is_err() || stream.flush().is_err() {
        append_hub_log(dir, "identity mint: request not sent");
        return;
    }
    let mut response = String::new();
    let _ = stream.read_to_string(&mut response);
    let status = response.lines().next().unwrap_or("").trim().to_string();
    let body = response
        .split("\r\n\r\n")
        .nth(1)
        .unwrap_or("")
        .trim()
        .chars()
        .take(200)
        .collect::<String>();
    append_hub_log(dir, &format!("identity mint: {} {}", status, body));
}

/// يبدأ الهب ويفتح نافذة المكتب. بيرجّع سبب الفشل بدل ما يفتح مكتب نصّ نص.
fn launch_office(app: &tauri::AppHandle, office: &Office, mint_identity: bool) -> Result<(), String> {
    // المنفذ بيتسجل قبل أي نافذة: بروكسي أصل التطبيق بيرد 503 «hub not ready»
    // على أي طلب قبل التسجيل، والنافذة كانت بتتبني في الآخر.
    OFFICE_PORT.store(office.port, Ordering::Relaxed);
    // ميزانية واحدة واسعة للبداية كلها بدل أربع مهل منفصلة (2 + 30 + 8 + 60).
    let deadline = Instant::now() + Duration::from_secs(STARTUP_BUDGET_SECS);
    let remaining = |at_least: u64| -> u64 {
        deadline
            .saturating_duration_since(Instant::now())
            .as_secs()
            .max(at_least)
    };
    // السر قبل أي فحص على البورت: هوية الخدمة وحالة المخزن بقت في الرد اللي
    // بيطلب سر المكتب.
    set_office_secret(office_secret_wait(&office.dir, remaining(2).min(5)));
    // مكتب واحد لكل حساب ويندوز ومنفذ واحد محفوظ في سجله: الهب التاني ما يقدرش
    // يسمع على نفس المنفذ، والغلاف بيرفض يفتح بدل ما يفتح مكتب نصّه شغال.
    if port_open(office.port) {
        // البورت مشغول — لكن مين واخده؟ لو بيرد بهويتنا يبقى سيرفر مكتب
        // (نسخة قديمة لسه شغالة)، ولو بيرد بحاجة تانية يبقى برنامج تاني.
        let identity = hub_service_identity(office.port);
        match identity.as_deref() {
            Some("office-sync") => append_hub_log(
                &office.dir,
                "startup blocked: another office server (ours) is already listening on the port",
            ),
            Some(other) => append_hub_log(
                &office.dir,
                &format!("startup blocked: port held by another service (service={other})"),
            ),
            None => append_hub_log(
                &office.dir,
                "startup blocked: office port already in use (no health identity)",
            ),
        }
        close_starting(app);
        return Err("port".into());
    }
    let Some((mut child, ready_signal)) = start_hub(app, office) else {
        append_hub_log(&office.dir, "startup blocked: hub could not start");
        close_starting(app);
        return Err("hub".into());
    };
    // القناة مسار سريع بس (لو السيرفر طبع سطر الجاهزية)، والفحص الحقيقي على
    // البورت: لو النص اتغيّر تاني الإعداد ما يفشلش بسببه.
    let ready = ready_signal.recv_timeout(Duration::from_secs(2)).is_ok()
        || wait_port_open(office.port, remaining(2));
    append_hub_log(&office.dir, &format!("hub ready {}", ready));
    if ready {
        poke_hub(office.port);
    }
    let secret = if ready {
        office_secret_wait(&office.dir, remaining(2).min(60))
    } else {
        String::new()
    };
    // أول تشغيل: السر بيتولد بعد ما الهب يقوم، فبنحدّثه هنا قبل ما نستنى المخزن.
    set_office_secret(secret.clone());
    if secret.is_empty() {
        let _ = child.kill();
        let _ = child.wait();
        append_hub_log(&office.dir, "startup blocked: own hub or office identity not ready");
        close_starting(app);
        return Err("hub".into());
    }
    // الهب بيطبع سطر الجاهزية أول ما يسمع، قبل أي شغل على المخزن. النافذة كانت
    // بتتفتح على مخزن لسه بيتفتح، فأول طلبات الواجهة ترجع فاضية والشاشة تقعد
    // «مش واصل» لحد ما المستخدم يقفل البرنامج ويفتحه تاني. بنستنى المخزن يقول
    // إنه جاهز قبل ما نفتح النافذة خالص.
    if !wait_hub_ready(office.port, remaining(2)) {
        let _ = child.kill();
        let _ = child.wait();
        append_hub_log(&office.dir, "startup blocked: hub is listening but never announced ready within the budget");
        close_starting(app);
        return Err("store".into());
    }
    append_hub_log(&office.dir, "hub announced ready");
    if let Some(state) = app.try_state::<HubProcess>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(child);
        }
    }
    if mint_identity {
        mint_office_identity(office.port, &office.dir);
    }
    append_hub_log(&office.dir, "opening office window");
    open_office(
        app,
        &secret,
        office.port,
        office.dir.clone(),
        profile_seed_script(office),
    );
    Ok(())
}

/// حفظ إعداد المكتب: كتابة ذرّية، وبعدها بس يبدأ المكتب. لو الفتح فشل
/// بنشيل سجل الإعداد، فالتشغيل الجاي يرجع لشاشة الإعداد مش لمكتب نصّه مفتوح.
#[tauri::command]
fn finish_distribution_setup(
    app: tauri::AppHandle,
    fields: serde_json::Value,
) -> Result<(), String> {
    // اسم المكتب هو المطلوب الأول: هو اللي بيظهر في العنوان وعلى المطبوعات.
    let name = field_text(&fields, "officeName", 120);
    if name.is_empty() {
        return Err("OFFICE_NAME_REQUIRED".into());
    }
    if field_text(&fields, "lawyerName", 100).is_empty() {
        return Err("LAWYER_NAME_REQUIRED".into());
    }
    let root = offices_root();
    let key = format!("office-{}", now_iso());
    let dir = root.join(&key);
    if dir.exists() || setup_record(&dir).is_some() || office_count(&root) > 0 {
        return Err("SETUP_ALREADY_DONE".into());
    }
    // مخزن قديم في مسار مش بتاعنا: ما نفتحوش وما نكتبش فيه.
    if foreign_store_present(&root) {
        append_hub_log(&root, "setup refused: a store already exists without a setup record");
        return Err("FOREIGN_STORE".into());
    }
    let Some(port) = free_port() else {
        append_hub_log(&root, "setup refused: no free local port");
        return Err("NO_FREE_PORT".into());
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // نفس حقول بطاقة هوية المحامي اللي في الإعدادات، وبنفس الاسم اللي
    // الواجهة بتقرا بيه (LawyerProfile). "officeName" هو اسم الأستاذ المحامي،
    // وده اللي البرنامج بيستخدمه كاسم للمكتب في العنوان والمطبوعات.
    let profile = profile_from_fields(&fields);
    let mut record = serde_json::json!({
        "officeKey": key.clone(),
        "officeName": name,
        "hubPort": port,
        "createdAt": now_iso(),
        "formatVersion": 2,
    });
    if let (Some(map), serde_json::Value::Object(fields_map)) = (record.as_object_mut(), profile.clone()) {
        for (k, v) in fields_map {
            map.insert(k, v);
        }
    }
    let marker = dir.join(SETUP_FILE);
    let tmp = dir.join(format!("{}.tmp", SETUP_FILE));
    std::fs::write(&tmp, serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &marker).map_err(|e| e.to_string())?;
    std::fs::write(root.join("active-office"), &key).map_err(|e| e.to_string())?;
    append_hub_log(&dir, &format!("setup saved for office: {} on port {}", name, port));
    let office = Office { key, dir: dir.clone(), name, port, profile };
    if let Err(reason) = launch_office(&app, &office, true) {
        let _ = std::fs::remove_file(&marker);
        let _ = std::fs::remove_file(root.join("active-office"));
        // محاولة فاشلة ما تسيبش مجلد مكتب يتيم على الجهاز (سجل ناقص، مفتاح
        // مخزن، وملفات الهب). آخر سطور سجلها بتتنقل لسجل الجذر قبل الحذف،
        // عشان السبب يفضل موجود للتشخيص.
        let attempt_log = std::fs::read_to_string(dir.join("hub.log")).unwrap_or_default();
        let tail: Vec<&str> = attempt_log.lines().rev().take(20).collect();
        for line in tail.into_iter().rev() {
            append_hub_log(&root, &format!("[attempt] {}", line));
        }
        let _ = std::fs::remove_dir_all(&dir);
        append_hub_log(&root, &format!("setup rolled back: {} — attempt folder removed", reason));
        return Err(reason);
    }
    maybe_show_legacy_notice(&app);
    // مش بنقفل نافذة الإعداد هنا: لو قفلناها قبل ما نافذة المكتب تتبني، البرنامج
    // بيقفل نفسه (آخر نافذة اتقفلت) والطلب اللي فاضي يبني المكتب ما بيتنفذش.
    // الإعداد بيتقفل من ui_ready بعد ما المكتب يرسم.
    Ok(())
}

fn now_iso() -> String {
    match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => format!("{}", d.as_millis()),
        Err(_) => String::from("0"),
    }
}

fn append_hub_log(dir: &Path, line: &str) {
    let file = dir.join("hub.log");
    if let Ok(meta) = std::fs::metadata(&file) {
        if meta.len() > 5 * 1024 * 1024 {
            let _ = std::fs::rename(&file, dir.join("hub.log.1"));
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = writeln!(f, "[{}] {}", now_iso(), line);
    }
}


/// منفذ الهب اللي البروكسي بيحوّل عليه. بيتكتب قبل ما نافذة المكتب تتبني.
static OFFICE_PORT: AtomicU16 = AtomicU16::new(0);

fn plain_response(status: u16, message: &str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("content-type", "text/plain; charset=utf-8")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

/// بروكسي الهب لأصل التطبيق: الواجهة بتتحمّل من http://app.localhost
/// (أصل Tauri الداخلي، فالـACL بيشتغل طبيعي على أوامر التطبيق)، وكل طلب
/// — الصفحات والـ/api — بيتحوّل هنا لطلب HTTP على الهب نفسه 127.0.0.1:PORT.
/// مفيش reqwest: طلب HTTP/1.1 مكتوب بالإيد على TcpStream وردّه بيتفكّ
/// (Content-Length أو chunked أو لحد قفل الاتصال).
fn hub_proxy(request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let port = OFFICE_PORT.load(Ordering::Relaxed);
    if port == 0 {
        return plain_response(503, "hub not ready");
    }
    let path = request
        .uri()
        .path_and_query()
        .map(|p| p.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());
    let method = request.method().as_str().to_string();
    let body = request.body().clone();
    let mut lines = String::new();
    for (name, value) in request.headers().iter() {
        let key = name.as_str().to_ascii_lowercase();
        if matches!(
            key.as_str(),
            "host" | "content-length" | "connection" | "accept-encoding" | "origin" | "referer"
        ) {
            continue;
        }
        if let Ok(text) = value.to_str() {
            lines.push_str(&format!("{key}: {text}\r\n"));
        }
    }
    // الهب بيتحقق من الأصل: الطلب لازم يبان جاي من نفس أصل الواجهة القديمة.
    lines.push_str(&format!("host: localhost:{port}\r\n"));
    lines.push_str(&format!("origin: http://localhost:{port}\r\n"));
    lines.push_str("connection: close\r\n");
    let mut raw = format!("{method} {path} HTTP/1.1\r\n{lines}content-length: {}\r\n\r\n", body.len()).into_bytes();
    raw.extend_from_slice(&body);

    if path.starts_with("/__bridge_ping") || path == "/" || path.starts_with("/index.html") {
        let has_cookie = request.headers().get("cookie").is_some();
        append_hub_log(
            &offices_root(),
            &format!("proxy {method} {path} cookie={has_cookie}"),
        );
    }
    let stream = match TcpStream::connect(("127.0.0.1", port)) {
        Ok(s) => s,
        Err(err) => return plain_response(502, &format!("hub unreachable: {err}")),
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
    let mut writer = match stream.try_clone() {
        Ok(w) => w,
        Err(err) => return plain_response(502, &format!("hub stream failed: {err}")),
    };
    if let Err(err) = writer.write_all(&raw) {
        return plain_response(502, &format!("hub write failed: {err}"));
    }
    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    if reader.read_line(&mut status_line).is_err() || status_line.trim().is_empty() {
        return plain_response(502, "hub closed the connection");
    }
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .unwrap_or(502);
    let mut response_headers: Vec<(String, String)> = Vec::new();
    let mut content_length: Option<usize> = None;
    let mut chunked = false;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let key = name.trim().to_ascii_lowercase();
            let value = value.trim().to_string();
            match key.as_str() {
                "content-length" => content_length = value.parse().ok(),
                "transfer-encoding" => chunked = value.to_ascii_lowercase().contains("chunked"),
                "connection" | "keep-alive" => {}
                _ => response_headers.push((key, value)),
            }
        }
    }
    let mut payload: Vec<u8> = Vec::new();
    if chunked {
        loop {
            let mut size_line = String::new();
            if reader.read_line(&mut size_line).is_err() {
                break;
            }
            let size_text = size_line.trim();
            let size = usize::from_str_radix(size_text.split(';').next().unwrap_or("0").trim(), 16).unwrap_or(0);
            if size == 0 {
                let mut trailer = String::new();
                let _ = reader.read_line(&mut trailer);
                break;
            }
            let mut chunk = vec![0u8; size];
            if reader.read_exact(&mut chunk).is_err() {
                break;
            }
            payload.extend_from_slice(&chunk);
            let mut crlf = String::new();
            let _ = reader.read_line(&mut crlf);
        }
    } else if let Some(length) = content_length {
        let mut buffer = vec![0u8; length];
        if reader.read_exact(&mut buffer).is_ok() {
            payload = buffer;
        }
    } else {
        let _ = reader.read_to_end(&mut payload);
    }
    let mut builder = tauri::http::Response::builder().status(status);
    for (name, value) in response_headers {
        builder = builder.header(name, value);
    }
    builder
        .header("content-length", payload.len().to_string())
        .body(payload)
        .unwrap_or_else(|_| plain_response(502, "bad hub response"))
}

/// ترحيل التخزين المحلي من أصل الهب القديم (localhost:PORT) للأصل الجديد
/// (app.localhost): الأصل بيتغير في 1.1.2، والـlocalStorage مربوط بالأصل،
/// فمن غير الترحيل ده كل مسودة وكل إعداد محفوظ في المتصفح بيضيع.
/// الصفحة القديمة (__origin_bridge) بتقرا مخزنها وتبعته، وهنا بنكتبه وبعدين
/// بنعمل reload عشان الواجهة تبدأ والمخزن جاهز.
const ORIGIN_MIGRATION_JS: &str = r#"(function () {
 try {
  if (__DIAG__) {
    var diag = function () {
      try {
        var lsOk = 'N', lsKeys = -1;
        try { lsKeys = localStorage.length; lsOk = 'Y'; } catch (e) { lsOk = 'E'; }
        document.title = 'DIAG api=' + (window.__TAURI__ ? 'Y' : 'N') + ' int=' + (window.__TAURI_INTERNALS__ ? 'Y' : 'N') + ' hostApi=' + (window.hostApi ? 'Y' : 'N') + ' ls=' + lsOk + ' keys=' + lsKeys;
        try { fetch('/__bridge_ping?href=' + encodeURIComponent(location.href) + '&api=' + (window.__TAURI__ ? '1' : '0') + '&int=' + (window.__TAURI_INTERNALS__ ? '1' : '0'), { cache: 'no-store' }); } catch (e) {}
      } catch (e) {}
    };
    diag();
    var ticks = 0;
    var iv = setInterval(function () { diag(); if (++ticks > 9) clearInterval(iv); }, 1000);
  }
  var port = __PORT__;
  var KEY = '__legalai_origin_migrated_v112';
  var isAppOrigin = location.hostname === 'app.localhost';
  if (!isAppOrigin) return;
  if (localStorage.getItem(KEY)) { __CHECK__ return; }
  var tries = 0;
  try { tries = Number(sessionStorage.getItem(KEY + '_tries') || '0'); } catch (e) {}
  if (tries >= 2) {
    try { localStorage.setItem(KEY, '1'); } catch (e) {}
    __CHECK__
    return;
  }
  try { sessionStorage.setItem(KEY + '_tries', String(tries + 1)); } catch (e) {}
  var settled = false;
  var finish = function (payload) {
    try {
      if (payload) {
        for (var k in payload) {
          try { localStorage.setItem(k, payload[k]); } catch (e) {}
        }
      }
      localStorage.setItem(KEY, '1');
    } catch (e) {}
    location.reload();
  };
  var asked = false;
  var askDump = function () {
    if (asked) return;
    asked = true;
    var frame = document.createElement('iframe');
    frame.style.display = 'none';
    frame.src = 'http://localhost:' + port + '/__origin_bridge.html';
    window.addEventListener('message', function (ev) {
      if (settled || !ev.data || ev.data.type !== 'legalai-origin-dump') return;
      if (ev.source !== frame.contentWindow) return;
      settled = true;
      finish(ev.data.data || {});
    });
    (document.documentElement || document.body).appendChild(frame);
  };
  window.addEventListener('message', function (ev) {
    if (ev.data && ev.data.type === 'legalai-origin-seeded') askDump();
  });
  if (__SEED__) {
    try {
      var seeder = document.createElement('iframe');
      seeder.style.display = 'none';
      seeder.src = 'http://localhost:' + port + '/__origin_bridge.html?seed=1';
      (document.documentElement || document.body).appendChild(seeder);
    } catch (e) { askDump(); }
  } else {
    askDump();
  }
  setTimeout(function () { if (!settled) { settled = true; location.reload(); } }, 8000);
 } catch (e) {
  try { document.title = 'MIGRATE_ERROR ' + String(e && e.message || e); } catch (e2) {}
 }
})();"#;

fn origin_migration_script(port: u16, check_storage: bool, seed_old: bool) -> String {
    let check = if check_storage {
        "setTimeout(function () { var n = 0; try { for (var i = 0; i < localStorage.length; i++) { n++; } } catch (e) {} \
         try { document.title = 'STORAGE_CHECK keys=' + n + ' draft=' + String(localStorage.getItem('legalai_test_draft')); } catch (e) {} }, 5000);"
    } else {
        ""
    };
    let diag = check_storage || std::env::var("LEGALAI_DIAG_TITLE").ok().as_deref() == Some("1");
    ORIGIN_MIGRATION_JS
        .replace("__DIAG__", if diag { "true" } else { "false" })
        .replace("__PORT__", &port.to_string())
        .replace("__CHECK__", check)
        .replace("__SEED__", if seed_old { "true" } else { "false" })
}

/// شبكة أمان للتشخيص: أي خطأ JS في الصفحة بيتبعت للهب كسطر في hub.log،
/// عشان الشاشة البيضا تبقى ليها سبب مكتوب مش تخمين.
fn error_probe_script() -> String {
    r#"(function () {
  var send = function (kind, text) {
    try { fetch('/__bridge_ping?' + kind + '=' + encodeURIComponent(String(text).slice(0, 400)), { cache: 'no-store' }); } catch (e) {}
  };
  window.addEventListener('error', function (e) {
    send('err', (e && e.message ? e.message : 'error') + ' @ ' + (e && e.filename ? e.filename : '?') + ':' + (e && e.lineno ? e.lineno : 0));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    send('rej', r && r.message ? r.message : String(r));
  });
  window.addEventListener('DOMContentLoaded', function () { send('dom', 'ready root=' + (document.getElementById('root') ? document.getElementById('root').children.length : -1)); });
  setTimeout(function () { send('boot', 'root=' + (document.getElementById('root') ? document.getElementById('root').children.length : -1) + ' body=' + (document.body ? document.body.innerText.slice(0, 80) : 'none')); }, 12000);
})();"#
        .to_string()
}

/// الجسر: نفس الشكل اللي الواجهة بتستدعيه، فالواجهة ما تتغيرش.
fn bridge_script(secret: &str, version: &str, port: u16) -> String {
    format!(
        r#"(function () {{
  if (window !== window.top || (location.origin !== 'http://localhost:{port}' && location.hostname !== 'app.localhost') || window.electronAPI) return;
  const baked = {secret:?};
  const setCookie = (value) => {{
    try {{
      if (!value) return;
      document.cookie = 'legalai_office_ui=' + value + '; path=/; max-age=' + (180 * 24 * 3600) + '; samesite=lax';
    }} catch (e) {{}}
  }};
  setCookie(baked);
  const invoke = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke)
    || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
  const readSecret = async () => baked;
  let reported = false;
  const reportReady = async () => {{
    if (reported) return;
    try {{
      // نستنى أول ما الهوية تبقى موجودة وأول هيكل يترسم، وبعدها نبلّغ الغلاف.
      const started = Date.now();
      while (Date.now() - started < 15000) {{
        const hasShell = Boolean(document.querySelector('footer') || document.querySelector('nav'));
        if (hasShell) break;
        await new Promise((r) => setTimeout(r, 120));
      }}
      await readSecret();
      await new Promise((r) => setTimeout(r, 400));
      reported = true;
      if (invoke) await invoke('ui_ready');
    }} catch (e) {{}}
  }};
  reportReady();
  // هوية صريحة لنسخة المكتب: طبقة واحدة يقراها الكود بدل استنتاجها من علم إلكترون.
  window.appRuntime = {{ kind: 'office', platform: 'win32', edition: 'main' }};
  // الاسم الحقيقي للجسر: hostApi. الاسم القديم electronAPI بيفضل موجود كاسم
  // تاني لنفس الكائن لحد ما كل الواجهة تتحوّل، عشان مفيش حاجة تتكسر.
{backup_bridge}
{backup_v2_bridge}
  const backupApi = window.__installLegalaiBackupBridge ? window.__installLegalaiBackupBridge(invoke) : undefined;
  // المحرك الجديد جنب القديم: الشاشة بتستعمل v2 لو موجود.
  const backupV2 = window.__installLegalaiBackupBridgeV2 ? window.__installLegalaiBackupBridgeV2(invoke) : undefined;
  window.hostApi = window.electronAPI = {{
    isElectron: true,
    platform: 'win32',
    edition: 'main',
    // النسخة الاحتياطية: نفس سكربت إلكترون بنفس الـjob، والغلاف بينقل النتيجة.
    // (ده الجزء الأول بس — سطح النسخ والاستعادة في الإعدادات لسه مش موصول.)
    backupSnapshot: async (job) => {{
      if (!invoke) throw new Error('الغلاف مش جاهز');
      return invoke('backup_snapshot', {{ job: typeof job === 'string' ? job : JSON.stringify(job) }});
    }},
    // النسخة الاحتياطية: الشكل اللي الشاشة بتناديه (FullBackupAPI) جاي من
    // ملف JS واحد (bridge/backup-bridge.js) بيتحقن هنا وبيتحاكى في اختبار
    // الشاشة — منطق واحد، مش نسختين.
    backup: backupApi,
    backupV2: backupV2,
    // لون شريط عنوان النافذة نفسه حسب الثيم.
    setTitlebarTheme: async (args) => {{
      if (!invoke) throw new Error('الغلاف مش جاهز');
      const a = args || {{}};
      return invoke('set_titlebar_theme', {{ dark: Boolean(a.dark), color: String(a.color || '') }});
    }},
    // فتح رابط/واتساب في البرنامج الافتراضي: أمر في الغلاف.
    openExternal: async (target) => {{
      if (!invoke) throw new Error('الغلاف مش جاهز');
      return invoke('open_external', {{ url: String(target || '') }});
    }},
    getOfficeUiSecret: () => readSecret(),
    getAppVersion: () => Promise.resolve({version:?}),
    getPorts: () => Promise.resolve({{ hub: {port}, ui: {port} }}),
    // الأجهزة المربوطة: في إلكترون بتيجي من IPC، وهنا من نفس الهب —
    // عشان شريط الحالة يقول «مفيش أجهزة مربوطة» أو العدد زي إلكترون بالحرف.
    p2p: {{
      getDevices: async () => {{
        try {{
          const value = await readSecret();
          const res = await fetch('/api/mesh/devices', {{
            headers: value ? {{ 'x-legalai-office-ui': value }} : {{}},
          }});
          const json = await res.json().catch(() => ({{}}));
          const list = Array.isArray(json)
            ? json
            : (json && (json.devices || (json.data && json.data.devices) || json.data)) || [];
          // نفس معنى قائمة إلكترون: الأجهزة المربوطة (التليفونات)، مش جهاز المكتب
          // نفسه. صف المكتب في الهب دوره general_manager، فبيتشال من العدّاد.
          let selfId = '';
          try {{ selfId = String(localStorage.getItem('legalai_device_id') || ''); }} catch (e) {{}}
          const paired = (Array.isArray(list) ? list : []).filter((d) => {{
            if (!d) return false;
            const id = String(d.deviceId || d.device_id || '');
            if (selfId && id === selfId) return false;
            const role = String(d.role || d.roleProfile || '');
            if (role === 'general_manager') return false;
            return true;
          }});
          return {{ success: true, devices: paired }};
        }} catch (e) {{
          return {{ success: false, devices: [] }};
        }}
      }},
    }},
  }};
}})();"#,
        secret = secret,
        version = version,
        port = port,
        backup_bridge = include_str!("../bridge/backup-bridge.js"),
        backup_v2_bridge = include_str!("../bridge/backup-v2-bridge.js")
    )
}

/// مفتاح قفل المخزن: بيتعمل مرة واحدة على الجهاز، ومقفول بمفتاح ويندوز
/// (DPAPI) مربوط بحساب المستخدم — فنسخة المجلد على جهاز تاني مش بتفتح.
/// المفتاح بيتفك وقت التشغيل وبيروح للهب في الذاكرة بس، مش على القرص.
///
/// النداءات على crypt32 مباشرة بالـFFI: مفيش مكتبة إضافية ولا إصدار بيتغيّر
/// تحتنا، واللي بيتنادى هو نفس اللي إلكترون بيستخدمه (DPAPI للمستخدم).
#[cfg(target_os = "windows")]
mod dpapi {
    use std::ffi::c_void;

    #[repr(C)]
    pub struct DataBlob {
        pub cb_data: u32,
        pub pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            description: *const u16,
            entropy: *const DataBlob,
            reserved: *const c_void,
            prompt: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            description: *mut *mut u16,
            entropy: *const DataBlob,
            reserved: *const c_void,
            prompt: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(mem: *mut c_void) -> *mut c_void;
    }

    fn take(out: &DataBlob) -> Vec<u8> {
        let slice = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) };
        let bytes = slice.to_vec();
        unsafe {
            let _ = LocalFree(out.pb_data as *mut c_void);
        }
        bytes
    }

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = DataBlob { cb_data: plain.len() as u32, pb_data: plain.as_ptr() as *mut u8 };
        let mut out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
        let ok = unsafe {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out)
        };
        if ok == 0 {
            return Err(format!("قفل مفتاح المخزن فشل ({})", std::io::Error::last_os_error()));
        }
        Ok(take(&out))
    }

    pub fn unprotect(sealed: &[u8]) -> Result<Vec<u8>, String> {
        let input = DataBlob { cb_data: sealed.len() as u32, pb_data: sealed.as_ptr() as *mut u8 };
        let mut out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
        let mut description: *mut u16 = std::ptr::null_mut();
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                &mut description,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!(
                "فك قفل مفتاح المخزن فشل — المفتاح مش بتاع الحساب ده ({})",
                std::io::Error::last_os_error()
            ));
        }
        if !description.is_null() {
            unsafe {
                let _ = LocalFree(description as *mut c_void);
            }
        }
        Ok(take(&out))
    }
}

#[cfg(target_os = "windows")]
fn store_seal_key(dir: &Path) -> Result<String, String> {
    let key_path = dir.join("store.key.dpapi");
    if key_path.exists() {
        let sealed = std::fs::read(&key_path).map_err(|e| format!("قراءة مفتاح المخزن: {e}"))?;
        let plain = dpapi::unprotect(&sealed)?;
        return Ok(hex_encode(&plain));
    }
    let mut raw = [0u8; 32];
    getrandom::getrandom(&mut raw).map_err(|e| format!("توليد مفتاح المخزن: {e}"))?;
    let sealed = dpapi::protect(&raw)?;
    if let Some(parent) = key_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&key_path, &sealed).map_err(|e| format!("حفظ مفتاح المخزن: {e}"))?;
    Ok(hex_encode(&raw))
}

#[cfg(target_os = "windows")]
fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

#[cfg(not(target_os = "windows"))]
fn store_seal_key(_dir: &Path) -> Result<String, String> {
    Err("قفل المخزن مبني على ويندوز".to_string())
}

/// محرك الذكاء المحلي في نسخة Tauri: بيشغّل سكربت node اللي بينزّل الموديل
/// ويشغّل llama-server. الفشل هنا مش بيوقف الهب — البرنامج بيفتح، والشريط في
/// الواجهة بيقول الحالة من ai-runtime-state.json.
fn start_ai_runtime(app: &tauri::AppHandle, data_dir: &Path) {
    let node = resolve_node(app);
    let script = match app
        .path()
        .resource_dir()
        .map(|d| d.join("resources").join("electron").join("aiRuntimeCli.cjs"))
        .ok()
        .filter(|p| p.exists())
    {
        Some(path) => path,
        None => {
            append_hub_log(data_dir, "ai runtime not started: aiRuntimeCli.cjs missing from the package");
            return;
        }
    };
    let engine = app
        .path()
        .resource_dir()
        .map(|d| d.join("resources").join("ai-runtime"))
        .ok();
    let mut cmd = Command::new(node);
    cmd.arg(script)
        .env("LEGALAI_DATA_DIR", data_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(engine) = engine {
        cmd.env("LEGALAI_AI_RUNTIME_DIR", engine);
    }
    hidden(&mut cmd);
    match cmd.spawn() {
        Ok(child) => {
            if let Some(state) = app.try_state::<AiRuntimeProcess>() {
                if let Ok(mut slot) = state.0.lock() {
                    *slot = Some(child);
                }
            }
            append_hub_log(data_dir, "ai runtime started (model download/launch in background)");
        }
        Err(err) => append_hub_log(data_dir, &format!("ai runtime failed to start: {err}")),
    }
}

fn start_hub(app: &tauri::AppHandle, office: &Office) -> Option<(Child, mpsc::Receiver<()>)> {
    // الفشل هنا كان بيطلع «خدمة المكتب ما بدأتش» من غير سطر يقول السبب:
    // ملفات الهب بتتدوّر، ولو واحدة مش موجودة بنقول أي واحدة بالاسم.
    let root_log = offices_root();
    let server = match resolve_server(app) {
        Some(path) => path,
        None => {
            append_hub_log(&root_log, "hub not started: server script (dist/server.cjs) not found in the package");
            return None;
        }
    };
    let node = resolve_node(app);
    let dir = office.dir.clone();
    let web_dir = match resolve_web_dir(app) {
        Some(path) => path,
        None => {
            append_hub_log(&root_log, "hub not started: web dir (dist) not found in the package");
            return None;
        }
    };
    append_hub_log(
        &dir,
        &format!(
            "starting hub from {} (requested port {})",
            server.display(),
            office.port
        ),
    );
    append_hub_log(&dir, &format!("web dir {}", web_dir.display()));
    let mut cmd = Command::new(node);
    cmd.arg(server).current_dir(&dir);
    // اسم المكتب والمنفذ من إعداد صاحب المكتب، مش قيم متحوّلة في البناء.
    cmd.env("LEGALAI_OFFICE_NAME", &office.name);
    cmd.env("LEGALAI_OFFICE_KEY", &office.key);
    // المخزن مقفول على القرص بمفتاح ويندوز: الهب ما يفتحش مخزن مكشوف.
    // نتيجة مفتاح القفل بتتكتب في سجل المكاتب (المسار الثابت) قبل أي حاجة،
    // عشان لو القفل هو اللي منع الهب يبان السبب في أول ملف بنبص عليه.
    let root_log = offices_root();
    match store_seal_key(&dir) {
        Ok(key) => {
            append_hub_log(&root_log, &format!("store key ready for {}", dir.display()));
            cmd.env("LEGALAI_STORE_KEY", key);
            cmd.env("LEGALAI_REQUIRE_SEALED_STORE", "1");
        }
        Err(err) => {
            append_hub_log(&root_log, &format!("store key FAILED for {}: {err}", dir.display()));
            append_hub_log(&dir, &format!("store key unavailable: {err}"));
            return None;
        }
    }
    cmd.env("PORT", office.port.to_string())
        .env("NODE_ENV", "production")
        .env("LEGALAI_DATA_DIR", &dir)
        .env("LEGALAI_APP_VERSION", NUMERIC_VERSION)
        .env("LEGALAI_APP_DISPLAY_VERSION", DISPLAY_VERSION)
        .env("LEGALAI_WEB_DIR", web_dir)
        .env("LEGALAI_AI_PROVIDER", "openai")
        .env("LEGALAI_AI_BASE_URL", "http://127.0.0.1:11435")
        .env("LEGALAI_AI_MODEL", "jais3-3.7b")
        .env("LEGALAI_AI_MANAGED", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let corpus = app
        .path()
        .resource_dir()
        .map(|d| {
            d.join("resources")
                .join("data")
                .join("assistant-corpus.json.gz")
        })
        .ok()
        .filter(|p| p.exists());
    if let Some(corpus) = corpus {
        cmd.env("LEGALAI_ASSISTANT_CORPUS", corpus);
    }
    hidden(&mut cmd);
    // المحرك بيتشغّل قبل الهب: بيبدأ التنزيل في الخلفية، والهب بيعرض حالته
    // من الملف زي ما غلاف إلكترون بيعمل.
    start_ai_runtime(app, &dir);
    let mut child = cmd.spawn().ok()?;
    let (ready_tx, ready_rx) = mpsc::channel();
    // نفس اللي إلكترون بيعمله: كل اللي الهب بيقوله بيتكتب في hub.log،
    // وإلا اللوج يبقى فيه سطور الغلاف بس وأسطر [sync] تضيع.
    if let Some(stdout) = child.stdout.take() {
        let log_dir = dir.clone();
        let ready_line = format!("Server running on http://0.0.0.0:{} (Mesh VPN API)", office.port);
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if line == ready_line {
                    let _ = ready_tx.send(());
                }
                append_hub_log(&log_dir, &line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let log_dir = dir.clone();
        // قارئ في thread منفصل: لو السيرفر طبع كتير والـpipe اتقفل، العملية
        // ما تتعلّقش. وآخر 4 كيلو بيتحفظوا في ring buffer للتقرير.
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {
                        push_hub_stderr(line.as_bytes());
                        append_hub_log(&log_dir, &format!("[err] {}", line.trim_end()));
                    }
                    Err(_) => break,
                }
            }
        });
    }
    Some((child, ready_rx))
}

/// نفس مقاس نافذة إلكترون (1360x860)، ومقصوص على مساحة الشاشة الفعلية:
/// نافذة أكبر من الشاشة بتخفي الشريط السفلي (العدادات وسطر المكتب الرئيسي)
/// واللي بيشوفها المستخدم كأنها «مش موجودة».
fn window_size(app: &tauri::AppHandle) -> (f64, f64) {
    let mut width: f64 = 1360.0;
    let mut height: f64 = 860.0;
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let size = monitor.size().to_logical::<f64>(scale);
        if size.width < width {
            width = size.width;
        }
        let usable = size.height - 48.0;
        if usable < height {
            height = usable.max(600.0);
        }
    }
    (width, height)
}

/// مجلدات الكاش في بروفايل WebView2 (اسم المجلد = معرّف التطبيق في tauri.conf).
/// الكاش والسيرفس وركر بيفضلوا بين النسخ لأن الأصل واحد (localhost:PORT)، فبعد
/// التحديث الواجهة القديمة كانت بتتقدّم من الـprecache بدل ملفات النسخة الجديدة.
/// بنمسح مجلدات الكاش بس — localStorage والكوكيز مكانها برّه (عشان ما نفقدش
/// هوية الجهاز ولا بياناته المحلية).
const WEBVIEW_CACHE_DIRS: [&str; 4] = ["Service Worker", "Cache", "Code Cache", "GPUCache"];

fn clear_webview_caches_if_version_changed(office_dir: &Path) {
    let marker = office_dir.join(".webview_cache_version");
    let stale = std::fs::read_to_string(&marker)
        .map(|v| v.trim() != DISPLAY_VERSION)
        .unwrap_or(true);
    if !stale {
        return;
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let profile = Path::new(&local)
            .join("com.legalai.lawyerpro.tauri")
            .join("EBWebView")
            .join("Default");
        for sub in WEBVIEW_CACHE_DIRS {
            let dir = profile.join(sub);
            if !dir.exists() {
                continue;
            }
            match std::fs::remove_dir_all(&dir) {
                Ok(_) => append_hub_log(office_dir, &format!("webview cache cleared: {sub}")),
                Err(err) => append_hub_log(
                    office_dir,
                    &format!("webview cache clear failed {sub}: {err}"),
                ),
            }
        }
    }
    let _ = std::fs::create_dir_all(office_dir);
    let _ = std::fs::write(&marker, DISPLAY_VERSION);
    append_hub_log(office_dir, &format!("webview cache version stamped: {DISPLAY_VERSION}"));
}

/// حقن هوية المحامي في تفضيلات الواجهة أول مرة بس: لو المستخدم عدّلها بعد كده
/// من الإعدادات، تعديله هو الأصل والكود ده ما بيمسحهوش (بيتخطى لو المفتاح موجود).
fn profile_seed_script(office: &Office) -> String {
    // سجل قديم من غير حقول الهوية: ما نكتبش ملف شخصي فاضي فوق الافتراضي.
    if office
        .profile
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .is_empty()
    {
        return String::new();
    }
    let json_text = office.profile.to_string();
    let literal = serde_json::to_string(&json_text).unwrap_or_else(|_| "\"{}\"".to_string());
    format!(
        "try{{if(!localStorage.getItem('app_lawyer_profile')){{localStorage.setItem('app_lawyer_profile',{});}}}}catch(e){{}}",
        literal
    )
}

fn open_office(app: &tauri::AppHandle, secret: &str, port: u16, log_dir: PathBuf, profile_script: String) {
    // 1.1.2: النافذة بتتحمّل من أصل التطبيق (http://app.localhost) عن طريق
    // بروكسي في Rust بيحوّل كل طلب للهب. الأصل القديم (http://localhost:PORT)
    // كان أصل خارجي عند Tauri، فالـACL كان بيرفض كل أوامر التطبيق — وده كان
    // سبب رفض أوامر التطبيق من الـwebview. الترحيل في
    // origin_migration_script بينقل الـlocalStorage للأصل الجديد.
    let legacy_origin = std::env::var("LEGALAI_LEGACY_ORIGIN").ok().as_deref() == Some("1");
    #[cfg(windows)]
    let url = if legacy_origin {
        format!("http://localhost:{}", port)
    } else {
        "http://app.localhost/".to_string()
    };
    #[cfg(not(windows))]
    let url = format!("http://localhost:{}", port);
    OFFICE_PORT.store(port, Ordering::Relaxed);
    // قبل ما الـwebview يتولد: لو النسخة اتغيّرت، امسح كاشها (سيرفس وركر +
    // precache) عشان ما تتقدّمش واجهة قديمة من الكاش.
    clear_webview_caches_if_version_changed(&log_dir);
    let check_storage = std::env::var("LEGALAI_STORAGE_CHECK").ok().as_deref() == Some("1");
    let seed_old = std::env::var("LEGALAI_SEED_OLD_STORAGE").ok().as_deref() == Some("1");
    // الجسر الأول وبعده الترحيل: لو الترحيل وقع لأي سبب، الجسر يبقى اتحقن
    // والواجهة تعرف نفسها إنها نسخة المكتب بدل ما تقف على كارت «جهاز عميل».
    let script = format!(
        "{}\n{}\n{}\n{}",
        error_probe_script(),
        bridge_script(secret, DISPLAY_VERSION, port),
        origin_migration_script(port, check_storage, seed_old),
        profile_script
    );
    let handle = app.clone();
    // النافذة بتتبني على الخيط الرئيسي دايمًا. من مسار الإعداد الطلب بييجي من
    // خيط أمر مش الخيط الرئيسي، وبناء نافذة من خيط تاني بيفشل.
    let log_dir_for_build = log_dir.clone();
    // الطلب بيتبعت من خيط تاني: أمر الإعداد نفسه بيشتغل على الخيط الرئيسي،
    // وطلب نافذة من نفس الخيط وهو مشغول بيتأجل بلا نهاية — وده اللي كان بيخلي
    // «opening office window» يتكتب ومافيش نافذة ولا سطر نجاح ولا فشل.
    let queued_log_dir = log_dir.clone();
    let spawned = std::thread::spawn(move || {
      let handle_for_queue = handle.clone();
      let log_dir_inner = log_dir_for_build.clone();
      let result = handle_for_queue.run_on_main_thread(move || {
        append_hub_log(&log_dir_inner, &format!("office window building on port {}", port));
        // أصل التطبيق بيتفتح كـCustomProtocol مش External: Tauri بيعامل الـExternal
        // كأصل خارجي فما بيحقنش سكربت الجسر ولا الأوامر، وده اللي كان بيخلي
        // الواجهة تشوف نفسها «جهاز عميل» وتقف على كارت الجهاز.
        let parsed_url: tauri::Url = url.parse().unwrap();
        let window_url = if legacy_origin {
            WebviewUrl::External(parsed_url)
        } else {
            WebviewUrl::CustomProtocol(parsed_url)
        };
        let mut builder =
            WebviewWindowBuilder::new(&handle, "main", window_url)
                .title(format!("إدارة مكاتب المحاماة الرقمية — {}", DISPLAY_VERSION))
                .visible(false)
                // النافذة بتفتح مكبّرة على طول: اللاب 1366x768 والشاشة الأكبر
                // كلها بتاخد عرضها. الحجم اللي تحت هو حجم الرجوع بس.
                .inner_size(window_size(&handle).0, window_size(&handle).1)
                .maximized(true)
                .min_inner_size(1024.0, 700.0)
                .initialization_script(&script);
        // منفذ التصحيح بيتفتح بس لما يتطلب صريح من البيئة (قياس/تشخيص).
        if let Some(args) = proof_browser_args() {
            builder = builder.additional_browser_args(&args);
        }
        match builder.build() {
            Ok(_) => append_hub_log(&log_dir_inner, &format!("office window built on port {}", port)),
            Err(err) => append_hub_log(
                &log_dir_inner,
                &format!("office window failed on port {}: {}", port, err),
            ),
        }
      });
      if let Err(err) = result {
        append_hub_log(
          &queued_log_dir,
          &format!("office window could not be queued on the main thread: {}", err),
        );
      } else {
        append_hub_log(&queued_log_dir, &format!("office window queued for port {}", port));
      }
    });
    let _ = spawned;
    // شبكة أمان: لو الواجهة ما بلّغتش (عطل مثلًا)، النافذة تبان بعد ٢٠ ثانية
    // بدل ما البرنامج يفضل مخفي ومحدش شايف حاجة.
    let fallback = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        if let Some(window) = fallback.get_webview_window("main") {
            if !window.is_visible().unwrap_or(true) {
                let _ = window.show();
            }
        }
    });
}

fn proof_browser_args() -> Option<String> {
    let port = std::env::var("LEGALAI_TAURI_DEBUG_PORT").ok()?.parse::<u16>().ok()?;
    if port == 0 { return None; }
    Some(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={}", port))
}

/// ترميز بسيط للاستعلام: أي حرف غير آمن بيتحوّل لـ%XX. من غير مكتبات زيادة.
fn pct_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(*byte as char),
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

/// آخر سطور سجل التشغيل — الشاشة بتعرضها بنفسها، فالمستخدم مش بيدور على ملف.
fn startup_log_tail(dir: &Path, lines: usize) -> String {
    let text = std::fs::read_to_string(dir.join("hub.log")).unwrap_or_default();
    let mut tail: Vec<&str> = text.lines().rev().take(lines).collect();
    tail.reverse();
    tail.join("\n")
}

fn open_startup_problem(app: &tauri::AppHandle, reason: &str) -> Result<(), Box<dyn std::error::Error>> {
    // كود مسمّى لكل سبب + آخر ٣٠ سطر من السجل + مساره، كلهم في الشاشة نفسها.
    let root = offices_root();
    let code = match reason {
        "port" => "HUB_PORT_BUSY",
        "legacy" => "LEGACY_STORE_FOUND",
        "foreign-store" => "FOREIGN_STORE_FOUND",
        "many-offices" => "MULTIPLE_OFFICES",
        "store" => "STORE_NOT_READY",
        _ => "HUB_START_FAILED",
    };
    let log_path = root.join("hub.log");
    let tail = startup_log_tail(&root, 30);
    let query = format!(
        "index.html?reason={}&code={}&path={}&log={}",
        pct_encode(reason),
        pct_encode(code),
        pct_encode(&log_path.display().to_string()),
        pct_encode(&tail)
    );
    let mut builder = WebviewWindowBuilder::new(app, "startup-problem", WebviewUrl::App(query.into()))
        .title("تعذّر فتح المكتب")
        .inner_size(660.0, 380.0);
    if let Some(args) = proof_browser_args() {
        builder = builder.additional_browser_args(&args);
    }
    builder.build()?;
    Ok(())
}

// ---------- النسخة التلقائية كل يوم الساعة ١٢ بالليل ----------
//
// الخيط ده بيسأل كل دقيقة: إحنا في نافذة ١٢:٠٠–١٢:٠٩ بالليل المحلي؟ وفيه عبارة
// مرور محفوظة (DPAPI)؟ وآخر نسخة مجدولة النهاردة ما اتعملتش؟ لو أي شرط ناقص،
// بيعدّي. النسخة اليدوية والنسخة المجدولة ما بيشتغلوش في نفس اللحظة (قفل واحد).

static BACKUP_V2_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

struct BackupV2Lock;

impl BackupV2Lock {
    fn acquire() -> Option<Self> {
        if BACKUP_V2_RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) {
            None
        } else {
            Some(Self)
        }
    }
}

impl Drop for BackupV2Lock {
    fn drop(&mut self) {
        BACKUP_V2_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// الوقت المحلي كما يراه المستخدم — النسخة الساعة ١٢ بالليل معناها ١٢ بالليل
/// عنده، مش UTC.
#[cfg(target_os = "windows")]
mod localtime {
    #[repr(C)]
    #[derive(Default)]
    pub struct SystemTime {
        pub year: u16,
        pub month: u16,
        pub day_of_week: u16,
        pub day: u16,
        pub hour: u16,
        pub minute: u16,
        pub second: u16,
        pub milliseconds: u16,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(out: *mut SystemTime);
    }

    /// (سنة، شهر، يوم، ساعة، دقيقة)
    pub fn now() -> (i32, u32, u32, u32, u32) {
        let mut value = SystemTime::default();
        unsafe { GetLocalTime(&mut value) };
        (
            value.year as i32,
            value.month as u32,
            value.day as u32,
            value.hour as u32,
            value.minute as u32,
        )
    }
}

#[cfg(not(target_os = "windows"))]
mod localtime {
    /// على غير ويندوز (تطوير بس) بنستخدم UTC.
    pub fn now() -> (i32, u32, u32, u32, u32) {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0) as i64;
        let days = secs.div_euclid(86_400);
        let rem = secs.rem_euclid(86_400);
        let z = days + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let year = yoe + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
        let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
        let year = if month <= 2 { year + 1 } else { year };
        (year as i32, month, day, (rem / 3600) as u32, ((rem % 3600) / 60) as u32)
    }
}

const BACKUP_V2_SCHEDULE_FILE: &str = "backup-v2-schedule.json";

fn backup_v2_schedule_path(dir: &Path) -> PathBuf {
    dir.join(BACKUP_V2_SCHEDULE_FILE)
}

fn backup_v2_read_schedule(dir: &Path) -> serde_json::Value {
    std::fs::read_to_string(backup_v2_schedule_path(dir))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_else(|| serde_json::json!({ "enabled": false, "lastDate": "" }))
}

fn backup_v2_write_schedule(dir: &Path, value: &serde_json::Value) {
    let _ = std::fs::write(backup_v2_schedule_path(dir), value.to_string());
}

fn backup_v2_schedule_enabled(dir: &Path) -> bool {
    backup_v2_read_schedule(dir)
        .get("enabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

fn backup_v2_today() -> String {
    let (year, month, day, _, _) = localtime::now();
    format!("{year:04}-{month:02}-{day:02}")
}

/// الحالة اللي الشاشة بتعرضها: الجدول مفعّل؟ العبارة محفوظة؟ آخر نسخة إمتى؟
#[tauri::command]
fn backup_v2_schedule_state() -> Result<String, String> {
    let dir = backup_v2_dir()?;
    let schedule = backup_v2_read_schedule(&dir);
    Ok(serde_json::json!({
        "enabled": schedule.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false),
        "lastDate": schedule.get("lastDate").and_then(|v| v.as_str()).unwrap_or(""),
        "passphraseSaved": backup_v2_saved_passphrase(&dir).is_some(),
        "today": backup_v2_today(),
    })
    .to_string())
}

/// تشغيل/إيقاف النسخة التلقائية. التشغيل محتاج عبارة مرور محفوظة، وإلا بنرفض
/// برسالة مفهومة بدل ما الجدول يفضل شغال وما بيعملش حاجة.
#[tauri::command]
fn backup_v2_set_schedule(enabled: bool) -> Result<String, String> {
    let dir = backup_v2_dir()?;
    if enabled && backup_v2_saved_passphrase(&dir).is_none() {
        return Err("احفظ عبارة المرور الأول (للنسخة التلقائية بس) وبعدها شغّل الجدول.".to_string());
    }
    let mut schedule = backup_v2_read_schedule(&dir);
    schedule["enabled"] = serde_json::Value::Bool(enabled);
    if !schedule.get("lastDate").is_some() {
        schedule["lastDate"] = serde_json::Value::String(String::new());
    }
    backup_v2_write_schedule(&dir, &schedule);
    backup_v2_schedule_state()
}

fn backup_v2_scheduled_run(app: &tauri::AppHandle) {
    let Ok(dir) = backup_v2_dir() else { return };
    let Some(folder) = backup_v2_folder(&dir) else { return };
    let Some(pass) = backup_v2_saved_passphrase(&dir) else { return };
    let Some(_guard) = BackupV2Lock::acquire() else { return };
    let store_key = store_seal_key(&dir).ok();
    let label = {
        let (year, month, day, hour, minute) = localtime::now();
        format!("{year:04}-{month:02}-{day:02}-{hour:02}{minute:02}")
    };
    let data_dir = dir.clone();
    let at = now_iso();
    let outcome = std::thread::spawn(move || {
        let mut opts = legalai_backup::BackupOptions::new(&data_dir, &folder, &pass);
        opts.store_key_hex = store_key;
        opts.keep = BACKUP_V2_KEEP;
        opts.label = Some(label.as_str());
        legalai_backup::create_backup(&opts)
    })
    .join();
    let result = match outcome {
        Ok(result) => result,
        Err(_) => {
            // الخيط اللي شغّل النسخة اتوقف (panic): بنسجّل السبب ونرجع، مش بنكمل
            // بنتيجة مش موجودة.
            backup_v2_write_last(
                &dir,
                &serde_json::json!({
                    "ok": false,
                    "at": at,
                    "error": "خيط النسخة التلقائية اتوقف قبل ما يخلص",
                    "scheduled": true,
                }),
            );
            append_hub_log(&dir, "backup v2: scheduled backup thread died");
            return;
        }
    };
    match result {
        Ok(report) => {
            backup_v2_write_last(
                &dir,
                &serde_json::json!({
                    "ok": true,
                    "at": at,
                    "name": report.name,
                    "file": report.file.display().to_string(),
                    "bytes": report.bytes,
                    "files": report.files,
                    "durationMs": report.duration_ms,
                    "scheduled": true,
                }),
            );
            let mut schedule = backup_v2_read_schedule(&dir);
            schedule["lastDate"] = serde_json::Value::String(backup_v2_today());
            backup_v2_write_schedule(&dir, &schedule);
            append_hub_log(&dir, &format!("backup v2: scheduled backup ok ({})", report.name));
            let _ = app;
        }
        Err(err) => {
            let message = format!("{err:#}");
            backup_v2_write_last(
                &dir,
                &serde_json::json!({ "ok": false, "at": at, "error": message, "scheduled": true }),
            );
            append_hub_log(&dir, &format!("backup v2: scheduled backup failed: {message}"));
        }
    }
}

/// الخيط اللي بيشغّل النسخة كل يوم الساعة ١٢ بالليل، **وبيعوّض** لو الجهاز
/// كان مقفول: أول ما البرنامج يفتح بعد كده، بيعمل النسخة المجدولة مرة واحدة
/// لنفس اليوم. مكتب محاماة بيقفل الجهاز بالليل — من غير التعويض مفيش نسخة
/// تلقائية أصلًا. مرة واحدة في اليوم، ومش قبل ١٢ بالليل.
fn start_backup_v2_scheduler(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        // أول ٥ دقايق بعد الفتح: البرنامج بيلاقي الهب والمخزن ويثبت، مش وقت
        // نسخة. (التعويض يستنى دقيقتين زيادة قبل أول محاولة.)
        std::thread::sleep(std::time::Duration::from_secs(300));
        loop {
            let Ok(dir) = backup_v2_dir() else {
                std::thread::sleep(std::time::Duration::from_secs(60));
                continue;
            };
            if backup_v2_schedule_enabled(&dir) && backup_v2_saved_passphrase(&dir).is_some() {
                let today = backup_v2_today();
                let last = backup_v2_read_schedule(&dir);
                let done_today = last.get("lastDate").and_then(|v| v.as_str()) == Some(today.as_str());
                if !done_today {
                    backup_v2_scheduled_run(&app);
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    });
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // نسخة تانية من البرنامج مش بتفتح نافذة تانية: بتظهر النافذة اللي
            // شغالة بالفعل. نافذة الإعداد كانت ناقصة من القايمة، فدوسة تانية
            // على الأيقونة وانت في شاشة أول تشغيل ماكانش ليها أي أثر — وده
            // اللي بيخلي المستخدم يدوس تاني وتالت ويحس إن البرنامج مش بيفتح.
            let target = app
                .get_webview_window("main")
                .or_else(|| app.get_webview_window("setup"))
                .or_else(|| app.get_webview_window("startup-problem"));
            if let Some(window) = target {
                let _ = window.show();
                let _ = window.set_focus();
            }
            // سطر في السجل: التشخيص الجاي يقدر يثبت إن محاولة فتح تانية اتلغت.
            append_hub_log(&offices_root(), "second instance blocked: focused the running window");
        }))
        .manage(HubProcess(Mutex::new(None)))
        .manage(AiRuntimeProcess(Mutex::new(None)))
        // أصل التطبيق: كل طلب على http://app.localhost بيتحوّل للهب.
        .register_asynchronous_uri_scheme_protocol("app", |_ctx, request, responder| {
            std::thread::spawn(move || {
                responder.respond(hub_proxy(request));
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![set_titlebar_theme, pick_backup_folder, ui_ready, hub_diagnostics, finish_distribution_setup, abandon_distribution_setup, backup_snapshot, open_external, backup_job, restart_app, pick_backup_file, backup_v2_state, backup_v2_choose_folder, backup_v2_save_passphrase, backup_v2_forget_passphrase, backup_v2_run, backup_v2_verify, backup_v2_restore, backup_v2_schedule_state, backup_v2_set_schedule])
        .setup(|app| {
            // النسخة التلقائية كل يوم الساعة ١٢ بالليل (بتتخطى لو مفيش عبارة محفوظة).
            start_backup_v2_scheduler(app.handle().clone());
            let boot = Instant::now();
            let handle = app.handle().clone();
            let root = offices_root();
            let Some(office) = load_office() else {
                // أول تشغيل على الجهاز ده: مفيش مكتب مسجّل. لو لقينا مخزن موجود
                // بالفعل — هنا أو في المسار القديم — يبقى مش بتاعنا، وما نفتحوش.
                if foreign_store_present(&root) {
                    append_hub_log(&root, "startup blocked: a store exists but this install has no setup record");
                    return open_startup_problem(&handle, "foreign-store");
                }
                // أكتر من مكتب على نفس حساب ويندوز: مش هنختار بالنيابة عن حد.
                if office_count(&root) > 1 {
                    append_hub_log(&root, "startup blocked: more than one office on this account");
                    return open_startup_problem(&handle, "many-offices");
                }
                append_hub_log(&root, "first run: no office setup record, opening office setup");
                open_setup(&handle)?;
                return Ok(());
            };
            append_hub_log(&office.dir, &format!("office setup found: {} port {}", office.name, office.port));
            if let Err(reason) = launch_office(&handle, &office, false) {
                return open_startup_problem(&handle, &reason);
            }
            append_hub_log(&office.dir, &format!("office window opened +{}ms", boot.elapsed().as_millis()));
            maybe_show_legacy_notice(&handle);

            let open_item = MenuItem::with_id(app, "open", "افتح المكتب", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "خروج نهائي", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    // زي إلكترون: القفل بيخفي في التري، والخروج النهائي من القائمة.
                    api.prevent_close();
                    let _ = window.hide();
                    return;
                }
                if window.label() == "setup" || window.label() == "starting" {
                    // إلغاء الإعداد: مفيش مكتب اتفتح، فما ينفعش البرنامج يفضل شغال
                    // من غير نافذة. اللي اتصرف كله بيضيع، والمرة الجاية تبدأ من الأول.
                    let app = window.app_handle();
                    if app.get_webview_window("main").is_none() {
                        app.exit(0);
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Tauri app")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<HubProcess>() {
                    if let Ok(mut slot) = state.0.lock() {
                        if let Some(mut child) = slot.take() {
                            let _ = child.kill();
                        }
                    }
                }
                // محرك الذكاء بيتقتل مع البرنامج: مايفضلش تنزيل شغال بعد ما
                // المستخدم يقفل، ومايتكررش مع كل فتح.
                if let Some(state) = app.try_state::<AiRuntimeProcess>() {
                    if let Ok(mut slot) = state.0.lock() {
                        if let Some(mut child) = slot.take() {
                            let _ = child.kill();
                            let _ = child.wait();
                        }
                    }
                }
            }
        });
}
