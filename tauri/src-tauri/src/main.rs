//! Mohamoun — غلاف Tauri 2 حول نفس هب Node ونفس المخزن.
//! القاعدة: الواجهة زي ما هي، والهب زي ما هو، واللي بيتغير الغلاف بس.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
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
    // قتل مقصود: المشرف ما يصحّيش الهب وهو إحنا بنستبدل المخزن.
    HUB_SHUTDOWN.store(true, Ordering::SeqCst);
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
    let crash_tail = office
        .as_ref()
        .map(|o| read_crash_tail(&o.dir, 120))
        .unwrap_or_default();
    serde_json::json!({
        "port": port,
        "crashTail": crash_tail,
        "portSource": if live_port > 0 { "window" } else if record_port > 0 { "setup-record" } else { "unknown" },
        "version": DISPLAY_VERSION,
        "numericVersion": NUMERIC_VERSION,
        "stderrTail": tail,
        "officeDir": office.as_ref().map(|o| o.dir.display().to_string()).unwrap_or_default(),
        "officeName": office.as_ref().map(|o| o.name.clone()).unwrap_or_default(),
        // كل مجلدات المكاتب على الجهاز: أنهي واحد فيه البيانات، وأنهي واحد فاضي.
        // ده اللي بيخلي صاحب المكتب يعرف يمسك أنهي مجلد ويسيب الباقي.
        "officeFolders": scan_office_folders(&offices_root())
            .into_iter()
            .map(|folder| serde_json::json!({
                "name": folder.name.clone(),
                "hasSetup": folder.has_setup,
                "setupName": folder.setup_name,
                "hasStore": folder.has_store,
                "storeBytes": folder.store_bytes,
                "lastWrite": format_epoch_ms(folder.last_write_ms),
                "active": office.as_ref().map(|o| o.key == folder.name).unwrap_or(false),
            }))
            .collect::<Vec<_>>(),
        "officeReportPath": offices_root().join("offices-report.txt").display().to_string(),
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

/// سر واجهة المكتب: Windows Credential Manager هو المصدر الأول، والملف على
/// القرص بديل بس. السر لازم يكون موجود قبل ما النافذة تتفتح وقبل ما الهب يقوم،
/// وإلا الهب بيرفض كل طلب مكتب (السر مش متاح) والواجهة تقعد على «بيفتح».
const UI_SECRET_SERVICE: &str = "Mohamoun";

fn random_hex_secret() -> String {
    let mut buf = [0u8; 24];
    let _ = getrandom::getrandom(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// مخزن بيانات الاعتماد في ويندوز (Credential Manager) عن طريق Win32 مباشرة:
/// windows-sys موجود في القفل أصلاً، فمفيش حزمة جديدة ومفيش تحديث قفل.
#[cfg(windows)]
mod credstore {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Security::Credentials::{
        CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };

    fn wide(text: &str) -> Vec<u16> {
        std::ffi::OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn get(target: &str) -> Option<String> {
        let target = wide(target);
        let mut out: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe {
            if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut out) == 0 || out.is_null() {
                return None;
            }
            let cred = &*out;
            let bytes = std::slice::from_raw_parts(cred.CredentialBlob, cred.CredentialBlobSize as usize);
            let value = String::from_utf8_lossy(bytes).trim().to_string();
            CredFree(out as *const core::ffi::c_void);
            Some(value)
        }
    }

    pub fn set(target: &str, account: &str, secret: &str) -> bool {
        let mut target_w = wide(target);
        let mut user_w = wide(account);
        let mut blob = secret.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Flags: 0,
            Type: CRED_TYPE_GENERIC,
            TargetName: target_w.as_mut_ptr(),
            Comment: std::ptr::null_mut(),
            LastWritten: Default::default(),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            AttributeCount: 0,
            Attributes: std::ptr::null_mut(),
            TargetAlias: std::ptr::null_mut(),
            UserName: user_w.as_mut_ptr(),
        };
        unsafe { CredWriteW(&cred, 0) != 0 }
    }
}

#[cfg(windows)]
fn credential_secret(account: &str) -> Result<String, String> {
    let target = format!("{UI_SECRET_SERVICE}/{account}");
    if let Some(value) = credstore::get(&target) {
        if is_secret(&value) {
            return Ok(value);
        }
    }
    let fresh = random_hex_secret();
    if credstore::set(&target, account, &fresh) {
        return Ok(fresh);
    }
    Err("credential store write failed".to_string())
}

#[cfg(not(windows))]
fn credential_secret(_account: &str) -> Result<String, String> {
    Err("credential store is wired for windows only".to_string())
}

/// السر + مصدره (بيتكتب في hub.log عشان يبان أي طريق اتاخد).
fn office_ui_secret(dir: &Path, account: &str) -> (String, &'static str) {
    if let Ok(value) = credential_secret(account) {
        let _ = std::fs::write(dir.join(".office_ui_secret"), &value);
        return (value, "credential-store");
    }
    let existing = office_secret_wait(dir, 2);
    if !existing.is_empty() {
        return (existing, "file");
    }
    let fresh = random_hex_secret();
    let _ = std::fs::write(dir.join(".office_ui_secret"), &fresh);
    (fresh, "file-generated")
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

/// فتح رابط في البرنامج الافتراضي للجهاز (المتصفح الافتراضي للروابط، واتساب، بريد).
/// البروتوكولات المسموحة بس — مفيش تمرير نص خام لأي shell.
///
/// 28 ديسمبر: `cmd /C start "" <url>` كان بيقسّم الرابط على `&` (cmd بتفسّرها
/// كفاصل أوامر)، فروابط زي `https://wa.me/?text=...&phone=...` كانت بتتقص
/// واللي بعد `&` بيتنفّذ كأمر تاني. بقى النداء لـShellExecuteW مباشرة: مفيش
/// shell، مفيش تفسير لحروف، والرابط بيوصل للمتصفح الافتراضي زي ما هو.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let target = external_url(&url)?;
    #[cfg(target_os = "windows")]
    {
        return shell_execute(target);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = target;
        Err("فتح الروابط من الغلاف على ويندوز بس".to_string())
    }
}

/// الرابط المسموح: http/https/whatsapp/tel/mailto، من غير علامات تنصيص أو
/// أسطر جديدة. الباقي بيترفض بالاسم.
fn external_url(raw: &str) -> Result<&str, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("مفيش رابط".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = ["http://", "https://", "whatsapp:", "tel:", "mailto:"];
    if !allowed.iter().any(|prefix| lower.starts_with(prefix)) {
        return Err("الرابط ده مش مسموح".to_string());
    }
    if trimmed.contains('"') || trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("الرابط فيه حروف مش مسموحة".to_string());
    }
    Ok(trimmed)
}

/// الفتح نفسه على ويندوز: ShellExecuteW بيفتح الرابط ببرنامج الجهاز الافتراضي
/// (المتصفح الافتراضي)، من غير cmd ومن غير نافذة كونسول. أي كود راجع <= 32
/// معناه إن النظام ما لقاش برنامج يفتح الرابط — بنرجّعه خطأ بدل ما نفضل ساكتين.
#[cfg(target_os = "windows")]
fn shell_execute(url: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    let wide = |text: &str| -> Vec<u16> {
        std::ffi::OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    };
    let file = wide(url);
    let verb = wide("open");
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    } as isize;
    if result <= 32 {
        return Err(format!("الرابط ما اتفتحش: كود {result}"));
    }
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

/// فتح الرابط ببرنامج الجهاز الافتراضي: الرابط بيروح للنظام كنص واحد، مش
/// جملة أوامر — فمفيش تفسير لحروف زي `&` أو `%` أو `^` جوّاه.
#[cfg(windows)]
#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: *mut std::ffi::c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show: i32,
    ) -> *mut std::ffi::c_void;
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
        .add_filter("نسخة Mohamoun", &["laip", "zip"]);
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
///
/// ٢٩ ديسمبر: الجهاز كان فيه ستة مجلدات مكاتب، وسجل الإعداد مالوش وجود في
/// ولا واحد فيهم (التراجع عن إعداد فاشل بيشيل السجل، والمجلد بيفضل لو الحذف
/// فشل). الدالة دي كانت بترجع None في الحالة دي، فالبرنامج يفتح شاشة إعداد
/// ويكتب مكتب سابع، والموديل يتنزّل من الأول جوه المكتب الجديد. القاعدة بقت:
/// مكتب موجود على الجهاز بيتفتح، وما يتعملش مكتب جديد إلا لو مفيش ولا مخزن.
fn load_office() -> Option<Office> {
    let root = offices_root();
    let key = std::fs::read_to_string(root.join("active-office"))
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    if !key.is_empty() {
        let pointed = root.join(&key);
        if let Some(office) = office_from_dir(pointed.clone()) {
            return Some(office);
        }
        // المؤشر بيشاور على مجلد سجل إعداده مش سليم: لو المجلد ده نفسه فيه
        // مخزن، فهو مكتب صاحبه — بنستعيد سجله بدل ما نفتح إعداد من الأول.
        if pointed.is_dir() && store_present(&pointed) {
            if let Some(office) = recover_office(&pointed, &root) {
                return Some(office);
            }
        }
    }
    let dir = office_dir_by_rule(&root)?;
    if let Some(office) = office_from_dir(dir.clone()) {
        // المؤشر كان ضايع (قفل مفاجئ مثلًا) — بنرجّعه بدل ما يتكرر البحث.
        let _ = std::fs::write(root.join("active-office"), &office.key);
        append_hub_log(&root, "active office pointer was missing — restored from the folder that holds the office data");
        return Some(office);
    }
    recover_office(&dir, &root)
}

/// قاعدة اختيار مجلد المكتب لما المؤشر (active-office) ما ينفعش — من غير أي
/// كتابة على الديسك، عشان الاختبار يتحقق من القاعدة نفسها:
///   ١) مكتب واحد سجل إعداده سليم → هو المكتب. سجل الإعداد المكتمل أقوى من
///      مجرد ملف مخزن أحدث، لأن المجلدات اليتيمة (محاولة إعداد فشلت) بتكتب
///      مخزن فاضي، فالأحدث لوحده يضلّل.
///   ٢) أكتر من مكتب مسجّل → الأحدث كتابة في المخزن بينهم.
///   ٣) ولا مكتب مسجّل، لكن فيه مجلدات فيها مخزن → الأحدث كتابة في المخزن.
///   ٤) ولا مخزن، لكن فيه سجل إعداد تالف (منفذ صفر مثلًا) → بيتستعاد سجله.
///   ٥) ولا حاجة من دول → None (أول تشغيل فعلًا، وساعتها بس شاشة الإعداد).
fn office_dir_by_rule(root: &Path) -> Option<PathBuf> {
    let mut recorded: Vec<(u64, PathBuf)> = Vec::new();
    let mut unrecorded_store: Vec<(u64, PathBuf)> = Vec::new();
    let mut broken_record: Vec<(u64, PathBuf)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let written = millis_since_epoch(store_last_write(&dir));
            if office_from_dir(dir.clone()).is_some() {
                recorded.push((written, dir));
            } else if store_present(&dir) {
                unrecorded_store.push((written, dir));
            } else if setup_record(&dir).is_some() {
                broken_record.push((written, dir));
            }
        }
    }
    if recorded.len() == 1 {
        return recorded.into_iter().next().map(|(_, dir)| dir);
    }
    if recorded.len() > 1 {
        if recorded.iter().all(|(written, _)| *written == 0) {
            // مفيش مخزن يميّزهم — البرنامج ما بيختارش بالنيابة عن صاحبه.
            return None;
        }
        recorded.sort_by(|a, b| b.0.cmp(&a.0));
        return recorded.into_iter().next().map(|(_, dir)| dir);
    }
    if !unrecorded_store.is_empty() {
        unrecorded_store.sort_by(|a, b| b.0.cmp(&a.0));
        return unrecorded_store.into_iter().next().map(|(_, dir)| dir);
    }
    broken_record.sort_by(|a, b| b.0.cmp(&a.0));
    broken_record.into_iter().next().map(|(_, dir)| dir)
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

// ---------- مجلدات المكاتب على الجهاز: استعادة، تقرير، وتنضيف آمن ----------

/// ملفات المخزن جوه مجلد المكتب: أي واحد منها معناه إن المجلد ده فيه شغل
/// حقيقي لصاحب المكتب، وممنوع يتشال أو يتنقل أو يتلمس.
fn store_files(dir: &Path) -> [PathBuf; 3] {
    [
        dir.join(".office_sync_db.json"),
        dir.join(".office_sync_db.json.bak"),
        dir.join("LegalAIPro_MasterStorage").join("legal_office_database.json"),
    ]
}

/// مخزن حقيقي على الديسك: قاعدة بيانات المكتب. ده الفرق بين مكتب و مجلد يتيم.
fn store_present(dir: &Path) -> bool {
    store_files(dir).iter().any(|path| path.exists())
}

fn store_bytes(dir: &Path) -> u64 {
    store_files(dir)
        .iter()
        .filter_map(|path| std::fs::metadata(path).ok())
        .map(|meta| meta.len())
        .sum()
}

/// أحدث وقت كتابة في ملفات المخزن — ده «آخر استخدام» للمكتب، واللي بيتقارن
/// بيه المجلدات عشان نعرف أنهي واحد فيه الشغل الأخير.
fn store_last_write(dir: &Path) -> Option<std::time::SystemTime> {
    let mut newest: Option<std::time::SystemTime> = None;
    for path in store_files(dir) {
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let Ok(time) = meta.modified() else {
            continue;
        };
        newest = Some(match newest {
            Some(current) if current > time => current,
            _ => time,
        });
    }
    newest
}

/// مجلد فيه أي أثر لمكتب اشتغل (مفتاح قفل، مستندات، منافذ) — مش مجرد مجلد
/// فاضي سابه إعداد فاشل. اللي فيه أثر بيتساب مكانه ويتقال عليه في التقرير.
fn office_artifacts_present(dir: &Path) -> bool {
    if store_present(dir) {
        return true;
    }
    let marks = [
        dir.join("store.key.dpapi"),
        dir.join(".office_ui_secret"),
        dir.join("ports.json"),
        dir.join("workspace_storage"),
    ];
    marks.iter().any(|path| path.exists())
}

fn folder_name(dir: &Path) -> String {
    dir.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn millis_since_epoch(time: Option<std::time::SystemTime>) -> u64 {
    time.and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// تاريخ مقروء من مللي ثانية (UTC) من غير أي مكتبة: تحويل الأيام لتقويم
/// جريجوري بخوارزمية civil_from_days.
fn format_epoch_ms(ms: u64) -> String {
    if ms == 0 {
        return "—".to_string();
    }
    let secs = (ms / 1000) as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (hour, minute) = (rem / 3600, (rem % 3600) / 60);
    let z = days + 719468;
    let era = (if z >= 0 { z } else { z - 146096 }) / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02} {:02}:{:02} UTC", year, month, day, hour, minute)
}

/// عدد المجلدات اللي فيها مخزن حقيقي (سجل الإعداد موجود أو ضايع).
fn store_folders(root: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter(|entry| store_present(&entry.path()))
        .count()
}

/// منفذ المكتب من ports.json اللي الهب بيكتبه (لو موجود وصالح).
fn port_from_ports_file(dir: &Path) -> Option<u16> {
    let raw = std::fs::read_to_string(dir.join("ports.json")).ok()?;
    let value = serde_json::from_str::<serde_json::Value>(&raw).ok()?;
    let port = value.get("hub").and_then(|v| v.as_u64()).unwrap_or(0);
    if port > 1023 && port <= u16::MAX as u64 {
        Some(port as u16)
    } else {
        None
    }
}

/// اسم المكتب من سجل الهب جوه المجلد. التراجع عن إعداد فاشل بيشيل سجل
/// الإعداد ويسيب المجلد، لكن سطر «setup saved for office: <الاسم> on port N»
/// بيفضل في hub.log — فاسم المكتب ما يبقى اسم المجلد على المطبوعات.
fn office_name_from_log(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join("hub.log")).ok()?;
    let marker = "setup saved for office: ";
    let mut found: Option<String> = None;
    for line in text.lines() {
        let Some(position) = line.find(marker) else {
            continue;
        };
        let rest = &line[position + marker.len()..];
        let name = match rest.rfind(" on port ") {
            Some(end) => &rest[..end],
            None => rest,
        };
        let name = name.trim();
        if !name.is_empty() {
            found = Some(name.to_string());
        }
    }
    found
}

/// المنفذ اللي الهب طلبه آخر مرة (سطر «requested port N» في السجل).
fn port_from_log(dir: &Path) -> Option<u16> {
    let text = std::fs::read_to_string(dir.join("hub.log")).ok()?;
    let marker = "requested port ";
    let mut found: Option<u16> = None;
    for line in text.lines() {
        let Some(position) = line.find(marker) else {
            continue;
        };
        let digits: String = line[position + marker.len()..]
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(port) = digits.parse::<u16>() {
            if port > 1023 {
                found = Some(port);
            }
        }
    }
    found
}

/// منفذ المكتب عند الاستعادة: المحفوظ في ports.json، وإلا اللي في السجل، وإلا
/// أول منفذ فاضي. لو المنفذ المحفوظ بقى مشغول بنختار غيره بدل ما نفتح مكتب
/// واقف على «المنفذ مشغول».
fn pick_port(dir: &Path) -> Option<u16> {
    if let Some(port) = port_from_ports_file(dir).or_else(|| port_from_log(dir)) {
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Some(port);
        }
    }
    free_port()
}

/// استعادة مكتب موجود بدل فتح شاشة إعداد تاني.
///
/// المجلد اللي فيه مخزن هو مكتب صاحبه، حتى لو سجل الإعداد ضاع. بنكتب سجل
/// مستعاد (بنفس اسم الملف اللي `office_from_dir` بيقراه)، وبنشاور عليه في
/// active-office، فالتشغيل الجاي بيفتحه مباشرة. الاسم من السجل القديم لو فيه
/// اسم، وإلا من اسم المجلد — والمنفذ من ports.json اللي الهب كتبه، وإلا أول
/// منفذ فاضي.
fn recover_office(dir: &Path, root: &Path) -> Option<Office> {
    let record = setup_record(dir);
    let mut key = record
        .as_ref()
        .map(|value| record_text(value, "officeKey"))
        .unwrap_or_default();
    if key.is_empty() {
        key = folder_name(dir);
    }
    if key.is_empty() {
        return None;
    }
    let mut name = record
        .as_ref()
        .map(|value| record_text(value, "officeName"))
        .unwrap_or_default();
    if name.is_empty() {
        // الاسم من سجل الهب (سطر الإعداد) قبل ما نرجع لاسم المجلد: الاسم ده
        // هو اللي بيظهر في العنوان وعلى المطبوعات.
        name = office_name_from_log(dir).unwrap_or_else(|| key.clone());
    }
    let port = pick_port(dir)?;
    let profile = record
        .as_ref()
        .map(profile_from_record)
        .unwrap_or_else(|| serde_json::json!({}));
    let mut created = record
        .as_ref()
        .map(|value| record_text(value, "createdAt"))
        .unwrap_or_default();
    if created.is_empty() {
        created = now_iso();
    }
    let mut repaired = serde_json::json!({
        "officeKey": key.clone(),
        "officeName": name.clone(),
        "hubPort": port,
        "createdAt": created,
        "formatVersion": 2,
        "recoveredAt": now_iso(),
        "recoveredFromStore": true,
    });
    if let (Some(map), serde_json::Value::Object(profile_map)) = (repaired.as_object_mut(), profile.clone()) {
        for (k, v) in profile_map {
            if !map.contains_key(&k) {
                map.insert(k, v);
            }
        }
    }
    let marker = dir.join(SETUP_FILE);
    let tmp = dir.join(format!("{}.tmp", SETUP_FILE));
    let bytes = serde_json::to_vec_pretty(&repaired).ok()?;
    std::fs::write(&tmp, bytes).ok()?;
    std::fs::rename(&tmp, &marker).ok()?;
    let _ = std::fs::write(root.join("active-office"), &key);
    append_hub_log(
        root,
        &format!(
            "office recovered from an existing store: folder {} ({} bytes of store) on port {} — no new office created",
            key,
            store_bytes(dir),
            port
        ),
    );
    Some(Office { key, dir: dir.to_path_buf(), name, port, profile })
}

#[derive(Clone)]
struct OfficeFolderInfo {
    name: String,
    path: String,
    has_setup: bool,
    setup_name: String,
    has_store: bool,
    store_bytes: u64,
    last_write_ms: u64,
}

/// كل مجلدات المكاتب على الجهاز مع حالتها، الأحدث استخدامًا الأول.
fn scan_office_folders(root: &Path) -> Vec<OfficeFolderInfo> {
    let mut found = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return found;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let record = setup_record(&dir);
        found.push(OfficeFolderInfo {
            name: folder_name(&dir),
            path: dir.display().to_string(),
            has_setup: record.is_some(),
            setup_name: record
                .as_ref()
                .map(|value| record_text(value, "officeName"))
                .unwrap_or_default(),
            has_store: store_present(&dir),
            store_bytes: store_bytes(&dir),
            last_write_ms: millis_since_epoch(store_last_write(&dir)),
        });
    }
    found.sort_by(|a, b| b.last_write_ms.cmp(&a.last_write_ms));
    found
}

/// نقل مجلد يتيم بره جذر المكاتب. مفيش حذف: سجلاته بتفضل موجودة للتشخيص،
/// والمجلد بيخرج من الجذر عشان ما يتعدّش ولا يتوهّم إنه مكتب.
fn quarantine_folder(root: &Path, dir: &Path) -> Option<PathBuf> {
    let parent = root.parent()?;
    let bin = parent.join("LegalAIPro-Orphans");
    let _ = std::fs::create_dir_all(&bin);
    let name = folder_name(dir);
    let mut target = bin.join(&name);
    let mut suffix = 2;
    while target.exists() {
        if suffix > 50 {
            return None;
        }
        target = bin.join(format!("{}-{}", name, suffix));
        suffix += 1;
    }
    match std::fs::rename(dir, &target) {
        Ok(()) => {
            append_hub_log(
                root,
                &format!("orphan office folder moved out of the offices root: {} -> {}", name, target.display()),
            );
            Some(target)
        }
        Err(err) => {
            append_hub_log(
                root,
                &format!("orphan office folder left in place (could not move it): {} — {}", name, err),
            );
            None
        }
    }
}

/// تقرير مجلدات المكاتب + تنضيف اليتيم منها.
///
/// اليتيم = مجلد من غير سجل إعداد ومن غير مخزن ومن غير أي أثر لمكتب شغّل
/// نفسه (محاولة إعداد فشلت وسابت مجلدها). أي مجلد فيه مخزن أو سجل إعداد
/// بيتساب زي ما هو، ويتكتب في التقرير إنه فيه بيانات.
fn tidy_office_folders(root: &Path, active_key: &str) -> PathBuf {
    let folders = scan_office_folders(root);
    let mut lines: Vec<String> = Vec::new();
    lines.push(format!("مجلدات المكاتب على الجهاز: {}", root.display()));
    lines.push(format!("المكتب المفتوح: {}", if active_key.is_empty() { "(مفيش)" } else { active_key }));
    lines.push(String::new());
    let mut orphans = 0;
    for folder in &folders {
        let dir = PathBuf::from(folder.path.as_str());
        let is_active = !active_key.is_empty() && folder.name == active_key;
        if !is_active && !folder.has_setup && !office_artifacts_present(&dir) {
            if let Some(target) = quarantine_folder(root, &dir) {
                orphans += 1;
                lines.push(format!(
                    "- {} — مجلد فاضي (من غير سجل إعداد ومن غير مخزن) → اتنقل لـ {}",
                    folder.name,
                    target.display()
                ));
                continue;
            }
        }
        let data = if folder.has_store {
            format!(
                "فيه بيانات: {} بايت، آخر تعديل {}",
                folder.store_bytes,
                format_epoch_ms(folder.last_write_ms)
            )
        } else {
            "من غير بيانات".to_string()
        };
        let setup = if folder.has_setup {
            format!("سجل إعداد ({})", folder.setup_name)
        } else {
            "من غير سجل إعداد".to_string()
        };
        let state = if is_active { "المكتب المفتوح" } else { "متساب زي ما هو" };
        lines.push(format!("- {} — {} | {} | {}", folder.name, setup, data, state));
    }
    if orphans > 0 {
        lines.push(String::new());
        lines.push(format!("اتنقل {} مجلد فاضي (من غير بيانات) لـ LegalAIPro-Orphans جنب جذر المكاتب.", orphans));
        append_hub_log(root, &format!("orphan office folders moved: {}", orphans));
    }
    let report = root.join("offices-report.txt");
    let _ = std::fs::write(&report, lines.join("\n") + "\n");
    append_hub_log(
        root,
        &format!(
            "[offices] report written: {} folder(s), {} empty orphan(s) moved, active {}",
            folders.len(),
            orphans,
            if active_key.is_empty() { "-" } else { active_key }
        ),
    );
    report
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
    // من هنا الخدمة بقت مسؤولية المشرف: لو العملية وقعت، ترجع لوحدها.
    supervise_hub(
        app.clone(),
        HubSpec {
            dir: office.dir.clone(),
            name: office.name.clone(),
            key: office.key.clone(),
            port: office.port,
        },
    );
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
    // مكتب تاني على الجهاز يمنع الإعداد ده — مش بس «سجل إعداد»: أي مجلد فيه
    // مخزن حقيقي (حتى لو سجل إعداده ضاع) معناه إن الجهاز فيه مكتب، والإعداد
    // ما يتكررش. من غير الشرط ده كان كل فتح بيعمل مكتب سابع بمخزن جديد.
    if dir.exists() || setup_record(&dir).is_some() || office_count(&root) > 0 || store_folders(&root) > 0 {
        append_hub_log(
            &root,
            "setup refused: this machine already has an office folder (setup record or store) — open it instead of creating a new one",
        );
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

/// سجل الأعطال: نفس الملف اللي الهب ومحرك الذكاء بيكتبوا فيه (crash.log)،
/// عشان الغلاف والانهيارات والاستثناءات تبقى في مكان واحد المستخدم يقدر يبعته.
/// بيدوّر: آخر ٥٠٠ سطر بس.
fn crash_log_path(dir: &Path) -> std::path::PathBuf {
    dir.join("crash.log")
}

fn append_crash(dir: &Path, source: &str, text: &str) {
    let file = crash_log_path(dir);
    if let Ok(meta) = std::fs::metadata(&file) {
        if meta.len() > 512 * 1024 {
            if let Ok(content) = std::fs::read_to_string(&file) {
                let lines: Vec<&str> = content.lines().collect();
                let start = lines.len().saturating_sub(500);
                let _ = std::fs::write(&file, lines[start..].join("\n") + "\n");
            }
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = writeln!(f, "[{}] [{}] {}", now_iso(), source, text);
    }
}

fn read_crash_tail(dir: &Path, lines: usize) -> String {
    let content = std::fs::read_to_string(crash_log_path(dir)).unwrap_or_default();
    let all: Vec<&str> = content.lines().collect();
    let start = all.len().saturating_sub(lines);
    all[start..].join("\n")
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
        Err(err) => {
            // الهب مش سامع على المنفذ. لو الواجهة بتسأل عن الصحة، بنرد بعقد جاهزية
            // حقيقي فيه السبب بدل 502 نص: الشاشة ساعتها تقول «المنفذ N مفيهوش
            // سامع — يمكن نسخة تانية ماسكة المنفذ» بدل «سيرفر المكتب ما ردّش لسه»
            // للأبد من غير سبب (وده اللي خلّى 1.1.22 يبان كأنه معلّق).
            if path.starts_with("/api/health") {
                let body = serde_json::json!({
                    "ok": true,
                    "ready": {
                        "ready": false,
                        "phase": "preparing",
                        "reason": format!(
                            "سيرفر المكتب مش سامع على المنفذ {port} — يمكن نسخة تانية من البرنامج ماسكة المنفذ. البرنامج بيعيد المحاولة لوحده."
                        ),
                        "port": port
                    }
                })
                .to_string();
                return tauri::http::Response::builder()
                    .status(200)
                    .header("content-type", "application/json; charset=utf-8")
                    .header("cache-control", "no-store")
                    .body(body.into_bytes())
                    .unwrap_or_else(|_| plain_response(503, "hub not ready"));
            }
            return plain_response(502, &format!("hub unreachable: {err}"));
        }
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
  const backupApi = window.__installLegalaiBackupBridge ? window.__installLegalaiBackupBridge(invoke) : undefined;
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
        backup_bridge = include_str!("../bridge/backup-bridge.js")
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
    // عملية المحرك القديمة بتتقفل قبل ما نشغّل واحدة جديدة: كل إقلاع كان
    // بيسيب نسخة شغالة (والقفل كان بيخليها تعيش من غير شغل)، فكان بيتراكم
    // أكتر من عملية على نفس ملف الحالة.
    if let Some(state) = app.try_state::<AiRuntimeProcess>() {
        if let Ok(mut slot) = state.0.lock() {
            if let Some(mut previous) = slot.take() {
                let _ = previous.kill();
                let _ = previous.wait();
            }
        }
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
    // هب من نسخة سابقة (أو عملية علقت) ممكن يكون ماسك المنفذ. لو اللي على المنفذ
    // هو هبنا، بنقفله قبل ما نبدأ: الهب الجديد ما يقدرش ياخد نفس المنفذ، ولو أخده
    // على عنوان تاني الواجهة بتفضل على «بيفتح» للأبد — ده اللي وقف 1.1.22 عند
    // المستخدم، وبيحصل مع كل مكتب بيحدّث والنسخة القديمة لسه شغالة في الخلفية.
    if port_open(office.port) && hub_service_identity(office.port).is_some() {
        append_hub_log(&dir, &format!("stale hub on port {} — terminating it before start", office.port));
        if kill_port_holder(office.port) {
            let closed = wait_port_closed(office.port, 5);
            append_hub_log(&dir, &format!("stale hub killed on port {} (port closed: {})", office.port, closed));
        } else {
            append_hub_log(&dir, &format!("stale hub on port {} could not be killed — the hub will move to a free port", office.port));
        }
    }
    // السر قبل أي عملية: القشرة بتجيبه من مخزن بيانات الاعتماد (أو تعمل واحد)
    // وتبعته للهب في البيئة، والهب بيحكم بيه على كل طلب مكتب.
    let (ui_secret, ui_secret_source) = office_ui_secret(&dir, &office.key);
    append_hub_log(&dir, &format!("office UI secret source: {ui_secret_source}"));
    let mut cmd = Command::new(node);
    cmd.arg(server).current_dir(&dir);
    // اسم المكتب والمنفذ من إعداد صاحب المكتب، مش قيم متحوّلة في البناء.
    cmd.env("LEGALAI_OFFICE_NAME", &office.name);
    cmd.env("LEGALAI_OFFICE_KEY", &office.key);
    cmd.env("LEGALAI_OFFICE_UI_SECRET", &ui_secret);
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
            // مخرج الهب اتقفل = العملية خلصت. السطر ده بيفرّق بين «البرنامج
            // قفل» و«خدمة المكتب وقعت لوحدها» في سجل الأعطال.
            append_crash(&log_dir, "hub", "hub stdout closed (process ended or died)");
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
    // المنفذ الحقيقي: الهب بيدور على أول منفذ فاضي لو المطلوب كان محجوز، وبيعيد
    // كتابة ports.json بعد الربط. البروكسي بيتبع الملف، مش نيّة الإقلاع.
    {
        let log_dir = dir.clone();
        let asked = office.port;
        std::thread::spawn(move || {
            for _ in 0..60 {
                if let Some(actual) = port_from_ports_file(&log_dir) {
                    // بنثق في الملف بس لما المنفذ اللي فيه يكون فعلاً سامع:
                    // ممكن الملف يكون من إقلاع قديم لسه ما اتكتبش فوقه.
                    if port_open(actual) {
                        if actual != asked {
                            OFFICE_PORT.store(actual, Ordering::Relaxed);
                            append_hub_log(&log_dir, &format!("hub port read back from ports.json: {actual} (asked {asked})"));
                        }
                        return;
                    }
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            append_hub_log(&log_dir, "hub port never appeared in ports.json (15s) — the screen will say the server did not answer");
        });
    }
    Some((child, ready_rx))
}

// ─── مشرف الهب (docs/specs/hub-supervisor.md) ───────────────────────────────
// العيب المقاس: الهب بيتشغّل مرة واحدة، ولو وقع والسيرفر شغال، خدمة المكتب
// تفضل واقعة لحد ما المستخدم يقفل البرنامج ويفتحه. المشرف ده بيراقب العملية
// كل ثانية، ويقوّمها بسقف محدد، وبيكتب كل محاولة في hub.log بنفس الصيغة اللي
// شاشة التشخيص بتقراها.

/// مفتاح الإيقاف المقصود: بيتحط قبل أي قتل مقصود للهب (استعادة، خروج)،
/// فالمشرف ما يصحّيش العملية من تاني.
static HUB_SHUTDOWN: AtomicBool = AtomicBool::new(false);
/// المشرف بيتشغّل مرة واحدة بس في عمر العملية.
static HUB_SUPERVISOR_STARTED: AtomicBool = AtomicBool::new(false);
const HUB_RESTART_CAP: usize = 5;
const HUB_RESTART_WINDOW: Duration = Duration::from_secs(300);
const HUB_STABLE_RESET: Duration = Duration::from_secs(60);

/// اللي start_hub محتاجه عشان يقدر يعيد التشغيل من غير ما يبقى معاه `Office`.
#[derive(Clone)]
struct HubSpec {
    dir: PathBuf,
    name: String,
    key: String,
    port: u16,
}

/// تأخير المحاولة: 250ms، 1s، وبعد كده 2s لكل محاولة (سقف 5 محاولات).
fn hub_restart_delay(attempt: usize) -> Duration {
    match attempt {
        0 | 1 => Duration::from_millis(250),
        2 => Duration::from_millis(1000),
        _ => Duration::from_millis(2000),
    }
}

/// الذاكرة الفيزيائية المتاحة (ميجا) — عشان المشرف ما يعيدش تشغيل الهب
/// والجهاز نفسه مش لاقي ذاكرة. إعادة التشغيل وقت نقص الذاكرة بتزوّد الحمل
/// وبتخلي الحلقة أطول، وده اللي كان بيحصل على جهاز 8 جيجا.
#[cfg(windows)]
fn available_mb() -> u64 {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut status: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
    status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    if ok == 0 {
        return 0;
    }
    status.ullAvailPhys / (1024 * 1024)
}

#[cfg(not(windows))]
fn available_mb() -> u64 {
    0
}

/// أقل ذاكرة فاضية نقبل نعيد فيها تشغيل الهب. أقل من كده: بنستنى بدل ما نضرب.
const MIN_FREE_MB_TO_RESTART: u64 = 900;

/// مين ماسك المنفذ؟ بنقتله لما نتأكد إن اللي عليه هو هبنا (هوية الخدمة).
/// بنستخدم أدوات النظام بدل أي مكتبة: netstat + taskkill على ويندوز، lsof + kill
/// على غير ويندوز. بيرجع true لو بعت القتل.
fn kill_port_holder(port: u16) -> bool {
    #[cfg(windows)]
    {
        let out = std::process::Command::new("netstat").args(["-ano", "-p", "tcp"]).output();
        let text = match out {
            Ok(o) => String::from_utf8_lossy(&o.stdout).to_string(),
            Err(_) => return false,
        };
        let needle = format!(":{port} ");
        let mut pid = String::new();
        for line in text.lines() {
            if line.contains(&needle) && line.contains("LISTENING") {
                if let Some(last) = line.split_whitespace().last() {
                    if last.chars().all(|c| c.is_ascii_digit()) && last != "0" {
                        pid = last.to_string();
                        break;
                    }
                }
            }
        }
        if pid.is_empty() {
            return false;
        }
        return std::process::Command::new("taskkill")
            .args(["/PID", &pid, "/F"])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
    }
    #[cfg(not(windows))]
    {
        let out = std::process::Command::new("sh")
            .arg("-c")
            .arg(format!("lsof -ti tcp:{port} -sTCP:LISTEN | head -1"))
            .output();
        let pid = match out {
            Ok(o) => String::from_utf8_lossy(&o.stdout).trim().to_string(),
            Err(_) => return false,
        };
        if pid.is_empty() {
            return false;
        }
        return std::process::Command::new("kill")
            .args(["-9", &pid])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
    }
    #[allow(unreachable_code)]
    false
}

/// بنستنى لحد ما البورت يتقفل (العملية القديمة سابت المقبض).
fn wait_port_closed(port: u16, secs: u64) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs.max(1)) {
        match TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([127u8, 0, 0, 1], port)),
            Duration::from_millis(250),
        ) {
            Ok(_) => std::thread::sleep(Duration::from_millis(200)),
            Err(_) => return true,
        }
    }
    false
}

fn supervise_hub(app: tauri::AppHandle, spec: HubSpec) {
    if HUB_SUPERVISOR_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        append_hub_log(
            &spec.dir,
            &format!("hub supervisor watching (port {}, cap {} restarts / {}s)", spec.port, HUB_RESTART_CAP, HUB_RESTART_WINDOW.as_secs()),
        );
        let mut attempts: Vec<Instant> = Vec::new();
        let mut health_fails: u32 = 0;
        let mut up_since = Instant::now();
        let mut last_probe = Instant::now();
        loop {
            std::thread::sleep(Duration::from_secs(1));
            if HUB_SHUTDOWN.load(Ordering::SeqCst) {
                return;
            }
            // الحالة: العملية لسه شغالة ولا خلصت؟
            let exited: Option<String> = {
                let Some(state) = app.try_state::<HubProcess>() else { return };
                let Ok(mut slot) = state.0.lock() else { return };
                match slot.as_mut() {
                    None => return,
                    Some(child) => match child.try_wait() {
                        Ok(Some(status)) => Some(status.to_string()),
                        Ok(None) => None,
                        Err(err) => {
                            append_hub_log(
                                &spec.dir,
                                &format!("hub supervisor stopped watching: {err}"),
                            );
                            return;
                        }
                    },
                }
            };

            if let Some(status) = exited {
                if let Some(state) = app.try_state::<HubProcess>() {
                    if let Ok(mut slot) = state.0.lock() {
                        *slot = None;
                    }
                }
                append_crash(&spec.dir, "hub", &format!("hub exited ({status})"));
                attempts.retain(|t| t.elapsed() < HUB_RESTART_WINDOW);
                if attempts.len() >= HUB_RESTART_CAP {
                    append_hub_log(
                        &spec.dir,
                        &format!(
                            "hub restart cap reached ({HUB_RESTART_CAP} in {}s) — not restarting",
                            HUB_RESTART_WINDOW.as_secs()
                        ),
                    );
                    notify_hub_down(&app, &spec);
                    return;
                }
                // الذاكرة مش كفاية؟ ما نعيدش التشغيل دلوقتي: إعادة التشغيل وقت
                // نقص الذاكرة بتزوّد الحمل وبتخلي الحلقة أطول. بنستنى لحد ما
                // الجهاز يتنفس، والسبب بيتكتب في hub.log عشان يبان.
                let free = available_mb();
                if free > 0 && free < MIN_FREE_MB_TO_RESTART {
                    append_hub_log(
                        &spec.dir,
                        &format!(
                            "hub exited ({status}) but memory is exhausted (free {free} MB < {MIN_FREE_MB_TO_RESTART} MB) — delaying restart 60s"
                        ),
                    );
                    std::thread::sleep(Duration::from_secs(60));
                    if HUB_SHUTDOWN.load(Ordering::SeqCst) {
                        return;
                    }
                }
                attempts.push(Instant::now());
                let attempt = attempts.len();
                let delay = hub_restart_delay(attempt);
                append_hub_log(
                    &spec.dir,
                    &format!(
                        "hub exited ({status}); restart attempt {attempt}/{HUB_RESTART_CAP} in {}ms",
                        delay.as_millis()
                    ),
                );
                std::thread::sleep(delay);
                if HUB_SHUTDOWN.load(Ordering::SeqCst) {
                    return;
                }
                // البورت لازم يبقى فاضي قبل ما نشغّل هب جديد، وإلا الجديد
                // بيموت بـEADDRINUSE ويفضل المشرف يدور في حلقة إعادة تشغيل.
                wait_port_closed(spec.port, 5);
                let office = Office {
                    key: spec.key.clone(),
                    dir: spec.dir.clone(),
                    name: spec.name.clone(),
                    port: spec.port,
                    profile: serde_json::Value::Null,
                };
                match start_hub(&app, &office) {
                    Some((child, _ready)) => {
                        if let Some(state) = app.try_state::<HubProcess>() {
                            if let Ok(mut slot) = state.0.lock() {
                                *slot = Some(child);
                            }
                        }
                        let listening = wait_port_open(spec.port, 10);
                        append_hub_log(
                            &spec.dir,
                            &format!("hub restart attempt {attempt} — listening {listening}"),
                        );
                        up_since = Instant::now();
                        health_fails = 0;
                        last_probe = Instant::now();
                    }
                    None => {
                        append_hub_log(
                            &spec.dir,
                            &format!("hub restart attempt {attempt} failed to spawn"),
                        );
                    }
                }
                continue;
            }

            // العملية شغالة: عدّاد الاستقرار، وبعدها فحص الصحة.
            if !attempts.is_empty() && up_since.elapsed() >= HUB_STABLE_RESET {
                attempts.clear();
                up_since = Instant::now();
                append_hub_log(&spec.dir, "hub stayed up 60s — restart counter reset");
            }
            // فحص الصحة بيسجّل بس — ما بيقتلش الهب.
            //
            // M-1.1.22 نزل بقتل الهب بعد 3 إخفاقات صحة متتالية، وده كان غلط:
            // جهاز مكتب مشغول (فهرس الموسوعة + الموديل) بياخد وقت في أول
            // دقايق، فطلب صحة واحد بيتأخر 2 ثانية كان كفاية إن المشرف يقتل
            // هب سليم ويعيد تشغيله في حلقة — والتطبيق يفضل على شاشة التشغيل.
            // القرار: العملية اللي ماتت بترجع (ده اللي المستخدم محتاجه)،
            // والعملية اللي ردها بطيء بتتسجل في hub.log ومش بتتقتل.
            if last_probe.elapsed() >= Duration::from_secs(30) {
                last_probe = Instant::now();
                let healthy = hub_health_body(spec.port, 5)
                    .map(|body| body.contains("\"ok\""))
                    .unwrap_or(false);
                if healthy {
                    if health_fails > 0 {
                        append_hub_log(
                            &spec.dir,
                            &format!("hub health recovered after {health_fails} slow probe(s)"),
                        );
                    }
                    health_fails = 0;
                } else {
                    health_fails += 1;
                    append_hub_log(
                        &spec.dir,
                        &format!(
                            "hub health probe slow or unanswered on port {} ({health_fails}) — not killing it",
                            spec.port
                        ),
                    );
                }
            }
        }
    });
}

/// السقف اتضرب: المستخدم لازم يعرف، مش يتساب قدام شاشة مش واصلة.
fn notify_hub_down(app: &tauri::AppHandle, spec: &HubSpec) {
    use tauri_plugin_dialog::DialogExt;
    let tail = read_crash_tail(&spec.dir, 3);
    let msg = format!(
        "خدمة المكتب وقفت {HUB_RESTART_CAP} مرات في 5 دقايق، والبرنامج وقف محاولات إعادة التشغيل.\n\nآخر سطور من سجل الأعطال:\n{tail}\n\nافتح «الربط والمزامنة» وابعت ملف التشخيص."
    );
    let _ = std::fs::write(spec.dir.join(".hub_supervisor_alert"), msg.as_bytes());
    append_crash(&spec.dir, "hub", "hub supervisor gave up after 5 restarts");
    app.dialog()
        .message(msg)
        .title("خدمة المكتب واقفة")
        .kind(tauri_plugin_dialog::MessageDialogKind::Error)
        .show(|_| {});
}

#[cfg(test)]
mod supervisor_tests {
    use super::*;

    #[test]
    fn backoff_grows_and_then_holds() {
        assert_eq!(hub_restart_delay(1).as_millis(), 250);
        assert_eq!(hub_restart_delay(2).as_millis(), 1000);
        assert_eq!(hub_restart_delay(3).as_millis(), 2000);
        assert_eq!(hub_restart_delay(5).as_millis(), 2000);
    }

    #[test]
    fn cap_is_five_attempts_inside_the_window() {
        assert_eq!(HUB_RESTART_CAP, 5);
        assert_eq!(HUB_RESTART_WINDOW.as_secs(), 300);
        assert!(HUB_STABLE_RESET < HUB_RESTART_WINDOW);
    }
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
                .title(format!("Mohamoun — إدارة مكاتب المحاماة الرقمية {}", DISPLAY_VERSION))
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
        "office-store-unrecovered" => "OFFICE_STORE_UNRECOVERED",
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
        .invoke_handler(tauri::generate_handler![set_titlebar_theme, pick_backup_folder, ui_ready, hub_diagnostics, finish_distribution_setup, abandon_distribution_setup, backup_snapshot, open_external, backup_job, restart_app, pick_backup_file])
        .setup(|app| {
            let boot = Instant::now();
            let handle = app.handle().clone();
            let root = offices_root();
            // خطاف الانهيار: أي panic في الغلاف بيتكتب في سجل الأعطال قبل ما
            // العملية تموت. من غيره كان البرنامج بيقفل من غير أي أثر.
            {
                let crash_dir = load_office().map(|o| o.dir).unwrap_or_else(|| root.clone());
                std::panic::set_hook(Box::new(move |info| {
                    append_crash(&crash_dir, "tauri-panic", &format!("{}", info));
                }));
            }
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
                // فيه مجلد فيه مخزن لكن ما قدرناش نستعيده (منفذ/سجل): شاشة إعداد
                // جديدة مش حل — بتعمل مكتب سابع بمخزن فاضي وموديل من الأول.
                if store_folders(&root) > 0 {
                    append_hub_log(&root, "startup blocked: office folders hold a store but none could be recovered");
                    let _ = tidy_office_folders(&root, "");
                    return open_startup_problem(&handle, "office-store-unrecovered");
                }
                append_hub_log(&root, "first run: no office setup record, opening office setup");
                open_setup(&handle)?;
                return Ok(());
            };
            // تقرير مجلدات المكاتب على الجهاز + تنضيف اليتيم (اللي مافيهوش مخزن
            // ولا سجل إعداد) قبل فتح المكتب. المجلد اللي فيه بيانات ما يتلمسش.
            let report = tidy_office_folders(&root, &office.key);
            append_hub_log(&office.dir, &format!("offices report: {}", report.display()));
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
                // البرنامج بيتقفل: مفيش إعادة تشغيل للهب بعد كده.
                HUB_SHUTDOWN.store(true, Ordering::SeqCst);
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

#[cfg(test)]
mod office_folder_tests {
    use super::*;

    /// جذر مؤقت لكل اختبار — كل اختبار في مجلد باسمه، ومفيش أي لمس لبيانات
    /// الجهاز الحقيقية.
    fn temp_root(tag: &str) -> PathBuf {
        let mut dir = std::env::temp_dir();
        dir.push(format!("legalai-offices-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp root");
        dir
    }

    /// مكتب على الديسك: مخزن بحجم معيّن، وسجل إعداد لو مطلوب.
    fn make_office(dir: &Path, with_setup: bool, store_bytes: usize) {
        std::fs::create_dir_all(dir).expect("office dir");
        if store_bytes > 0 {
            std::fs::write(dir.join(".office_sync_db.json"), vec![b'{'; store_bytes]).expect("store");
        }
        if with_setup {
            let record = serde_json::json!({
                "officeKey": folder_name(dir),
                "officeName": "مكتب تجريبي",
                "hubPort": 3010,
                "createdAt": "1",
                "formatVersion": 2,
            });
            std::fs::write(dir.join(SETUP_FILE), serde_json::to_vec(&record).expect("record")).expect("setup file");
        }
    }

    /// الحالة اللي على جهاز المكتب: ستة مجلدات مكاتب، مفيش سجل إعداد في ولا
    /// واحد، وواحد بس فيهم المخزن الحقيقي. لازم يتختار هو — مش شاشة إعداد
    /// ومكتب سابع.
    #[test]
    fn six_folders_without_setup_records_choose_the_one_with_the_store() {
        let root = temp_root("six");
        let keys = [
            "office-1798306048451",
            "office-1798306093076",
            "office-1798387007809",
            "office-1798387125941",
            "office-1798307258626",
            "office-1798410652164",
        ];
        for (index, key) in keys.iter().enumerate() {
            make_office(&root.join(key), false, if index == 4 { 8192 } else { 0 });
        }
        assert_eq!(store_folders(&root), 1);
        let chosen = office_dir_by_rule(&root).expect("مكتب فيه مخزن لازم يتختار");
        assert_eq!(folder_name(&chosen), "office-1798307258626");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// مجلدين فيهم مخزن ومفيش سجل إعداد: الأحدث كتابة هو المكتب.
    #[test]
    fn newest_store_wins_between_two_unrecorded_folders() {
        let root = temp_root("newest");
        make_office(&root.join("office-1000"), false, 2048);
        std::thread::sleep(std::time::Duration::from_millis(30));
        make_office(&root.join("office-2000"), false, 2048);
        let chosen = office_dir_by_rule(&root).expect("لازم يتختار واحد");
        assert_eq!(folder_name(&chosen), "office-2000");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// مكتب واحد سجل إعداده سليم: هو المكتب، حتى لو فيه مجلد يتيم أحدث منه
    /// كتب مخزن فاضي (ده اللي بيحصل لما محاولة إعداد تفشل وتسيب مجلدها).
    #[test]
    fn single_recorded_office_wins_over_a_newer_unrecorded_folder() {
        let root = temp_root("recorded");
        make_office(&root.join("office-1000"), true, 2048);
        std::thread::sleep(std::time::Duration::from_millis(30));
        make_office(&root.join("office-2000"), false, 4096);
        let chosen = office_dir_by_rule(&root).expect("لازم يتختار المسجّل");
        assert_eq!(folder_name(&chosen), "office-1000");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// أكتر من مكتب مسجّل وفيهم مخزن: الأحدث كتابة هو اللي بيتفتح — ده اللي
    /// صاحبه اشتغل عليه آخر مرة، مش أول واحد في الترتيب.
    #[test]
    fn newest_store_wins_between_two_recorded_offices() {
        let root = temp_root("two");
        make_office(&root.join("office-1000"), true, 2048);
        std::thread::sleep(std::time::Duration::from_millis(30));
        make_office(&root.join("office-2000"), true, 2048);
        let chosen = office_dir_by_rule(&root).expect("لازم يتختار واحد");
        assert_eq!(folder_name(&chosen), "office-2000");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// سجل إعداد تالف (منفذ صفر) ومفيش مخزن: بيتستعاد بدل ما تفتح شاشة إعداد
    /// — شاشة الإعداد هنا بتبقى طريق مسدود لأن الإعداد بيرفض يبقى فيه مكتب.
    #[test]
    fn broken_setup_record_is_recovered_instead_of_the_setup_screen() {
        let root = temp_root("broken");
        let dir = root.join("office-1798306048451");
        std::fs::create_dir_all(&dir).expect("dir");
        let record = serde_json::json!({ "officeKey": "office-1798306048451", "officeName": "مكتب", "hubPort": 0, "formatVersion": 2 });
        std::fs::write(dir.join(SETUP_FILE), serde_json::to_vec(&record).expect("record")).expect("setup");
        let chosen = office_dir_by_rule(&root).expect("المجلد التالف لازم يتختار");
        assert_eq!(folder_name(&chosen), "office-1798306048451");
        let recovered = recover_office(&chosen, &root).expect("الاستعادة لازم تنجح");
        assert!(recovered.port >= HUB_PORT_FIRST && recovered.port <= HUB_PORT_LAST);
        assert!(office_from_dir(chosen).is_some(), "السجل بعد الاستعادة لازم يتقرا");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// أكتر من سجل إعداد ومفيش ولا مخزن: مفيش حاجة تميّزهم، فالبرنامج ما
    /// بيختارش بالنيابة عن صاحبه (وبيبان مشكلة، مش شاشة إعداد).
    #[test]
    fn several_records_without_any_store_are_not_chosen() {
        let root = temp_root("two-empty");
        make_office(&root.join("office-1000"), true, 0);
        make_office(&root.join("office-2000"), true, 0);
        assert!(office_dir_by_rule(&root).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// اليتيم اللي بيتنقل: من غير سجل إعداد ومن غير مخزن ومن غير أي أثر.
    /// والمجلد اللي فيه مخزن أو أثر مكتب شغّل نفسه ما يتنقلش أبدًا.
    #[test]
    fn only_empty_folders_count_as_orphans() {
        let root = temp_root("orphans");
        let empty = root.join("office-empty");
        std::fs::create_dir_all(&empty).expect("empty");
        assert!(!office_artifacts_present(&empty));

        let with_store = root.join("office-store");
        make_office(&with_store, false, 16);
        assert!(office_artifacts_present(&with_store));

        let with_key = root.join("office-key");
        std::fs::create_dir_all(&with_key).expect("key dir");
        std::fs::write(with_key.join("store.key.dpapi"), b"sealed").expect("key");
        assert!(office_artifacts_present(&with_key));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// استعادة مكتب من مخزنه: السجل اللي بيتكتب لازم `office_from_dir` يقدر
    /// يقراه (يعني التشغيل الجاي بيفتح المكتب مباشرة)، والمخزن ما يتلمسش.
    #[test]
    fn recovered_office_is_readable_next_start() {
        let root = temp_root("recover");
        let dir = root.join("office-1798306048451");
        make_office(&dir, false, 4096);
        let recovered = recover_office(&dir, &root).expect("الاستعادة لازم تنجح");
        assert_eq!(recovered.key, "office-1798306048451");
        assert!(office_from_dir(dir.clone()).is_some(), "سجل الإعداد المستعاد لازم يتقرا");
        assert!(dir.join(".office_sync_db.json").exists(), "المخزن ما يتلمسش");
        let pointer = std::fs::read_to_string(root.join("active-office")).unwrap_or_default();
        assert_eq!(pointer.trim(), "office-1798306048451");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// التاريخ في تقرير المجلدات: يوم حقيقي، مش رقم خام.
    #[test]
    fn epoch_ms_becomes_a_real_date() {
        assert_eq!(format_epoch_ms(1798306048451), "2026-12-26 17:27 UTC");
        assert_eq!(format_epoch_ms(951782400000), "2000-02-29 00:00 UTC");
        assert_eq!(format_epoch_ms(0), "—");
    }
}

#[cfg(test)]
mod external_open_tests {
    use super::*;

    /// رابط فيه `&`: لازم يفضل زي ما هو. العيب القديم كان بيقصّه عند `&`
    /// لأن cmd كانت بتفسّرها كفاصل أوامر.
    #[test]
    fn ampersand_url_survives_intact() {
        let url = "https://wa.me/?text=مرحبا%20بك&phone=201505665556&x=1";
        assert_eq!(external_url(url).expect("الرابط لازم يعدي"), url);
    }

    /// الفتح مابيعدّيش على cmd خالص: مفيش shell يفسّر `&` كفاصل أوامر.
    /// الأسماء بتتبني وقت التشغيل عشان الاختبار مايلاقيش نفسه في الملف.
    #[test]
    fn the_url_never_reaches_a_shell() {
        let source = include_str!("main.rs");
        let shell_call = format!("Command::new({:?})", "cmd");
        assert!(!source.contains(&shell_call), "الرابط لسه بيتبعت لـcmd");
        let api = format!("Shell{}", "ExecuteW");
        assert!(source.contains(&api), "الفتح لازم يبقى عن طريق واجهة النظام مباشرة");
    }

    /// البروتوكولات الغلط والعلامات الممنوعة بتترفض بالاسم.
    #[test]
    fn dangerous_urls_are_refused() {
        assert!(external_url("javascript:alert(1)").is_err());
        assert!(external_url("file:///C:/Windows/System32").is_err());
        assert!(external_url("https://x.test/?a=\"b\"").is_err());
        assert!(external_url("   ").is_err());
        assert!(external_url("https://moj.gov.eg").is_ok());
    }
}
