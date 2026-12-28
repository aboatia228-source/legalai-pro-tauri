//! محرك النسخ الاحتياطي المحلي لـ LegalAI Pro.
//!
//! الصيغة `.laip` = **age** (بعبارة مرور) فوق **zstd** فوق **tar**:
//!
//! ```text
//! .laip  = age(passphrase) [ zstd [ tar [ data/... , legalai-backup.json ] ] ]
//! ```
//!
//! ليه كده:
//! - كل طبقة صيغة مواصفة مش اختراع: الأرشيف يتفتح بـ`age` و`tar` العاديين لو
//!   التطبيق نفسه مش موجود (شوف `README.md` جنب الملف ده).
//! - كل الملفات بتتحط تحت `data/`، والبيان `legalai-backup.json` آخر الأرشيف.
//!   الترتيب ده مقصود: البصمات بتتحسب والملف بيتكتب في نفس المرور، فمفيش
//!   قراءة تانية لكل ملف قبل الضغط.
//! - مفيش ملف بيتقرا كامل في الذاكرة: كله ستريم ببافر ثابت، فالذاكرة ما بتكبرش
//!   مع حجم المستندات.
//!
//! البيان جوّه الأرشيف مشفر ومُوقَّع ضمنيًا: age بيثبت كل ٦٤ كيلو بتاجها، فأي
//! تغيير في البيان أو في أي ملف بيبان وقت الفحص.

use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};

pub mod sealed;

pub const SCHEMA: &str = "legalai-backup-v2";
pub const FORMAT_VERSION: u32 = 2;
pub const MANIFEST_NAME: &str = "legalai-backup.json";
pub const DATA_ROOT: &str = "data";
pub const ARCHIVE_EXT: &str = "laip";
pub const PARTIAL_EXT: &str = "partial";
pub const MIN_PASSPHRASE: usize = 12;
pub const STORE_FILE: &str = ".office_sync_db.json";

/// عامل شغل scrypt لعبارة المرور (N = 2^17).
///
/// age بيختار عامل بيوصل ثانية على الجهاز اللي بيشفّر — على جهاز بذاكرة كبيرة
/// ده بيوصل 2^18 يعني **٢٥٦ ميجا رام** لكل مرة. هنا بنثبّته على 2^17 (نحو ١٢٨
/// ميجا، وأقوى من 2^15 اللي كانت في النسخة القديمة) عشان الشغل يبقى واحد على
/// كل الأجهزة وما يفاجئش جهاز ٨ جيجا. العامل مكتوب في هيدر الأرشيف نفسه،
/// فأي قارئ بيقراه من الملف مش من الكود.
pub const SCRYPT_LOG_N: u8 = 17;

const COPY_BUF: usize = 1 << 20;

/// ملفات مفاتيح الجهاز: ممنوعة في الأرشيف، لأنها اللي بتمنع النسخة إنها تفتح
/// على جهاز تاني.
const MACHINE_KEY_FILES: [&str; 1] = [".office_ui_secret"];
/// ملفات/مجلدات مش جزء من بيانات المكتب.
const SKIP_NAMES: [&str; 3] = ["node_modules", "backup-folder.txt", ".git"];
/// مجلدات عمل المحرك نفسه (نسخ/استعادة/فحص) — ما تدخلش في النسخة.
const WORK_PREFIXES: [&str; 6] = [
    "backup-work",
    "restore-stage",
    "restore-aside",
    "portable-work",
    "inspect-",
    "incoming-",
];

// ---------------------------------------------------------------- البيانات

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct OfficeInfo {
    pub key: String,
    #[serde(default)]
    pub instance_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct Counts {
    pub files: u64,
    pub bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct FileEntry {
    /// المسار جوّه الأرشيف، زي `data/cases/2026/x.pdf`.
    pub path: String,
    pub size: u64,
    /// blake3 بالهيكس.
    pub blake3: String,
    /// وقت آخر تعديل (ثواني من 1970).
    pub mtime: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Manifest {
    pub schema: String,
    pub format_version: u32,
    /// RFC3339 بتوقيت UTC.
    pub created_at: String,
    pub app: AppInfo,
    #[serde(default)]
    pub office: Option<OfficeInfo>,
    /// جذر الملفات جوّه الأرشيف (`data`).
    pub root: String,
    pub counts: Counts,
    pub files: Vec<FileEntry>,
    /// اللي اتستثنى ولية — مكتوب عشان يبان في الأرشيف نفسه.
    pub excluded: Vec<String>,
}

impl Manifest {
    pub fn by_path(&self) -> HashMap<&str, &FileEntry> {
        self.files.iter().map(|f| (f.path.as_str(), f)).collect()
    }
}

#[derive(Clone, Debug)]
pub struct Progress {
    pub phase: &'static str,
    pub done: u64,
    pub total: u64,
}

pub struct BackupOptions<'a> {
    pub data_dir: &'a Path,
    pub folder: &'a Path,
    pub passphrase: &'a str,
    pub app_version: &'a str,
    pub office: Option<OfficeInfo>,
    /// اسم الملف: التاريخ المحلي كما يراه المستخدم. لو مش موجود بنستخدم UTC.
    pub label: Option<&'a str>,
    /// مستوى ضغط zstd (3 سريع، 10 أصغر). الافتراضي 6.
    pub level: i32,
    /// عدد النسخ اللي بتتحفظ. آخر نسخة ناجحة ما تتشالش أبدًا.
    pub keep: usize,
    /// مسارات بتحل محل محتوى الملف على القرص (مثال: المخزن مقفول بمفتاح جهاز،
    /// والغلاف بيدّي هنا نسخته المكشوفة عشان الأرشيف يبقى محمول).
    pub replace: BTreeMap<String, Vec<u8>>,
    /// مفتاح قفل المخزن (٣٢ بايت بالهيكس). لو موجود والمخزن مقفول، المحرك بيفك
    /// قفله ويحط النسخة المكشوفة في الأرشيف — وإلا بيرفض يعمل نسخة.
    pub store_key_hex: Option<String>,
    pub on_progress: Option<&'a dyn Fn(Progress)>,
}

impl<'a> BackupOptions<'a> {
    pub fn new(data_dir: &'a Path, folder: &'a Path, passphrase: &'a str) -> Self {
        Self {
            data_dir,
            folder,
            passphrase,
            app_version: env!("CARGO_PKG_VERSION"),
            office: None,
            label: None,
            level: 6,
            keep: 2,
            replace: BTreeMap::new(),
            store_key_hex: None,
            on_progress: None,
        }
    }
}

#[derive(Debug)]
pub struct BackupReport {
    pub file: PathBuf,
    pub name: String,
    pub bytes: u64,
    pub files: u64,
    pub source_bytes: u64,
    pub duration_ms: u128,
    pub verified: bool,
    pub pruned: Vec<PathBuf>,
    /// لو الإزالة فشلت (ملف مقفول مثلًا): النسخة نجحت، والمجلد ما اتمسحش فيه حاجة.
    pub prune_error: Option<String>,
    /// المخزن اتغير والمحرك شغّال: الأرشيف سليم ومتسق جوّاه، بس ممكن يكون
    /// فيه تعديلات اتعملت بعد ما اتقري — المستدعي بيقرر يعيد ولا لأ.
    pub store_changed: bool,
    pub manifest: Manifest,
}

#[derive(Debug, Clone, Serialize)]
pub struct ArchiveInfo {
    pub name: String,
    pub path: String,
    pub bytes: u64,
    pub modified_unix: i64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FolderState {
    pub folder: String,
    pub folder_available: bool,
    pub archives: Vec<ArchiveInfo>,
    pub newest: Option<ArchiveInfo>,
    pub total_bytes: u64,
}

// ---------------------------------------------------------------- مساعدات

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// تاريخ UTC بصيغة `YYYY-MM-DDTHH:MM:SSZ` — من غير أي مكتبة وقت.
pub fn iso_utc(unix: i64) -> String {
    let (y, m, d) = civil_from_days(unix.div_euclid(86_400));
    let secs = unix.rem_euclid(86_400);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    )
}

/// تاريخ `YYYY-MM-DD` بتوقيت UTC — للاسم الافتراضي.
pub fn date_utc(unix: i64) -> String {
    let (y, m, d) = civil_from_days(unix.div_euclid(86_400));
    format!("{y:04}-{m:02}-{d:02}")
}

/// تحويل أيام من 1970 لتاريخ ميلادي (Howard Hinnant).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn check_passphrase(passphrase: &str) -> Result<()> {
    let chars = passphrase.chars().count();
    if chars < MIN_PASSPHRASE {
        bail!("عبارة المرور لازم تكون {MIN_PASSPHRASE} حرف على الأقل، وهي اللي بتفتح النسخة على أي جهاز.");
    }
    if chars > 512 {
        bail!("عبارة المرور طويلة أكثر من اللازم (٥١٢ حرف كحد أقصى).");
    }
    Ok(())
}

fn encryptor_for(passphrase: &str) -> Result<age::Encryptor> {
    let mut recipient = age::scrypt::Recipient::new(age::secrecy::SecretString::from(
        passphrase.to_string(),
    ));
    recipient.set_work_factor(SCRYPT_LOG_N);
    age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))
        .map_err(|e| anyhow!("مش قادر أجهّز التشفير: {e}"))
}


/// مسار للتعامل مع القرص: على ويندوز، المسارات الأطول من ٢٦٠ حرف محتاجة بادئة
/// `\\?\` وإلا الكتابة بتفشل بـ«المسار طويل جدًا» حتى لو النظام بيسمح بالطول.
/// البادئة بتتشال من المسارات النسبية جوه الأرشيف — هي للقرص بس.
fn io_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if path.is_absolute() && text.len() >= 240 && !text.starts_with(r"\\?\") {
            return PathBuf::from(format!(r"\\?\{}", text.replace('/', r"\")));
        }
    }
    path.to_path_buf()
}

/// بصمة سريعة لمخزن المكتب (الحجم + وقت التعديل) — للمقارنة قبل/بعد النسخة.
fn store_stamp(data_dir: &Path) -> Option<(u64, i64)> {
    let meta = fs::metadata(io_path(&data_dir.join(STORE_FILE))).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Some((meta.len(), mtime))
}

fn normalize_rel(rel: &Path) -> String {
    rel.components()
        .filter_map(|c| match c {
            Component::Normal(part) => Some(part.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// مسار جوّه الأرشيف آمن: نسبي، من غير `..` ولا حرف قرص.
fn safe_join(base: &Path, rel: &str) -> Result<PathBuf> {
    let mut out = base.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains(':') || part.contains('\\') {
            bail!("مسار غير آمن في الأرشيف: {rel}");
        }
        out.push(part);
    }
    if out == base {
        bail!("مسار فاضي في الأرشيف");
    }
    Ok(out)
}

fn is_machine_key(name: &str) -> bool {
    MACHINE_KEY_FILES.iter().any(|k| name.eq_ignore_ascii_case(k))
        || name.to_ascii_lowercase().ends_with(".dpapi")
}

fn is_work_path(rel: &str) -> bool {
    WORK_PREFIXES.iter().any(|p| rel.starts_with(p))
}

fn is_skipped(name: &str) -> bool {
    SKIP_NAMES.iter().any(|s| name.eq_ignore_ascii_case(s))
}

/// هل ده ملف مؤقت للسيرفر (`x.tmp-123` أو `x.tmp`)? الكتابة الذرية بتسيب
/// ملفات لحظية، ومش عايزينها في الأرشيف.
fn is_volatile(name: &str) -> bool {
    name.ends_with(".tmp") || name.contains(".tmp-") || name.ends_with('~')
}

struct ScanEntry {
    rel: String,
    abs: PathBuf,
    size: u64,
    mtime: i64,
}

fn scan(data_dir: &Path) -> Result<(Vec<ScanEntry>, Vec<String>)> {
    let mut entries = Vec::new();
    let mut excluded = Vec::new();
    let walker = walkdir::WalkDir::new(data_dir)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy().to_string();
            let rel = e
                .path()
                .strip_prefix(data_dir)
                .map(normalize_rel)
                .unwrap_or_default();
            !is_skipped(&name) && !is_work_path(&rel)
        });
    for item in walker {
        let entry = item.context("مش قادر أقرا محتويات مجلد البيانات")?;
        if !entry.file_type().is_file() {
            continue;
        }
        let abs = entry.path().to_path_buf();
        let rel = normalize_rel(
            entry
                .path()
                .strip_prefix(data_dir)
                .map_err(|_| anyhow!("مسار خارج مجلد البيانات"))?,
        );
        let name = entry.file_name().to_string_lossy().to_string();
        if is_machine_key(&name) {
            excluded.push(format!("{rel} (مفتاح جهاز)"));
            continue;
        }
        if is_volatile(&name) {
            excluded.push(format!("{rel} (ملف مؤقت)"));
            continue;
        }
        let meta = entry.metadata().context("مش قادر أقرا بيانات ملف")?;
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        entries.push(ScanEntry {
            rel,
            abs,
            size: meta.len(),
            mtime,
        });
    }
    entries.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok((entries, excluded))
}

/// قارئ بيحسب بصمة blake3 وهو بيمرر البايتات للضاغط — مرور واحد بدل مرورين.
struct HashingReader<'a, R: Read> {
    inner: R,
    hasher: &'a mut blake3::Hasher,
}

impl<'a, R: Read> Read for HashingReader<'a, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        if n > 0 {
            self.hasher.update(&buf[..n]);
        }
        Ok(n)
    }
}

// ---------------------------------------------------------------- الإنشاء

/// يعمل نسخة كاملة: يقرا كل ملف مرة واحدة (بصمة + ضغط)، يقفلها بعبارة المرور،
/// وبعدين **يقرا الملف اللي اتكتب فعلًا** ويتحقق من كل بصمة قبل ما يقول نجحت.
pub fn create_backup(opts: &BackupOptions) -> Result<BackupReport> {
    let started = std::time::Instant::now();
    check_passphrase(opts.passphrase)?;
    if !opts.data_dir.is_dir() {
        bail!("مجلد بيانات المكتب مش موجود: {}", opts.data_dir.display());
    }
    fs::create_dir_all(opts.folder)
        .with_context(|| format!("مش قادر أعمل مجلد النسخ: {}", opts.folder.display()))?;
    // أرشيفات نصّها مكتوب من محاولة قديمة قفلت في النص: بتتشال لو بقالها يوم.
    cleanup_stale_partials(opts.folder);

    let (entries, mut excluded) = scan(opts.data_dir)?;
    // بصمة المخزن وقت القراءة: بنقارنها بعد الكتابة عشان نعرف لو المكتب كتب
    // حاجة والمحرك شغّال (السيرفر بيكتب ملف كامل بترتيب ذرّي، فقراءة واحدة
    // دايمًا نسخة متسقة — اللي بنكشفه هو إن فيه نسخة أحدث ظهرت بعدها).
    let store_before = store_stamp(opts.data_dir);
    if entries.is_empty() {
        bail!("مفيش أي ملف في مجلد بيانات المكتب — مش هعمل نسخة فاضية.");
    }
    let source_bytes: u64 = entries.iter().map(|e| e.size).sum();

    let now = now_unix();
    let label = opts.label.map(str::to_string).unwrap_or_else(|| {
        let date = date_utc(now);
        let secs = now.rem_euclid(86_400);
        format!(
            "{date}-{:02}{:02}{:02}",
            secs / 3600,
            (secs % 3600) / 60,
            secs % 60
        )
    });
    // اسم فريد: نسختين في نفس الدقيقة (يدوي + مجدول) ما يدوسوش على بعض.
    let mut final_path = opts
        .folder
        .join(format!("LegalAI-Pro-backup-{label}.{ARCHIVE_EXT}"));
    let mut counter = 1;
    while final_path.exists() {
        counter += 1;
        final_path = opts
            .folder
            .join(format!("LegalAI-Pro-backup-{label}-{counter}.{ARCHIVE_EXT}"));
    }
    let name = final_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| format!("LegalAI-Pro-backup-{label}.{ARCHIVE_EXT}"));
    let partial = opts.folder.join(format!(".{name}.{PARTIAL_EXT}"));

    // ١) الكتابة: ملف مؤقت جوّه نفس المجلد، وبعدين رينيم — فمفيش أرشيف نصّه
    // مكتوب لو البرنامج قفل أو الكهربا قطعت.
    let mut files: Vec<FileEntry> = Vec::with_capacity(entries.len());
    {
        let file = File::create(io_path(&partial))
            .with_context(|| format!("مش قادر أكتب في مجلد النسخ: {}", partial.display()))?;
        let mut sink = BufWriter::with_capacity(COPY_BUF, file);
        let encryptor = encryptor_for(opts.passphrase)?;
        let age_writer = encryptor
            .wrap_output(&mut sink)
            .map_err(|e| anyhow!("مش قادر أبدأ التشفير: {e}"))?;
        let mut zstd_writer = zstd::Encoder::new(age_writer, opts.level)
            .context("مش قادر أجهّز الضغط")?;
        let mut tar = tar::Builder::new(&mut zstd_writer);

        for (index, entry) in entries.iter().enumerate() {
            let (mut size, mut reader, replaced): (u64, Box<dyn Read + '_>, bool) =
                match opts.replace.get(&entry.rel) {
                    Some(bytes) => (
                        bytes.len() as u64,
                        Box::new(std::io::Cursor::new(bytes.as_slice())) as Box<dyn Read + '_>,
                        true,
                    ),
                    None => {
                        let file = File::open(io_path(&entry.abs)).with_context(|| {
                            format!("مش قادر أقرا الملف: {}", entry.abs.display())
                        })?;
                        (entry.size, Box::new(BufReader::with_capacity(COPY_BUF, file)), false)
                    }
                };
            if !replaced && entry.rel == STORE_FILE {
                // المخزن ممكن يكون مقفول بمفتاح الجهاز. القفل ده هو اللي بيمنع
                // النسخة إنها تفتح على جهاز تاني، فبنفكه بمفتاح الغلاف ونحط
                // النسخة المكشوفة. لو المفتاح مش موجود: بنرفض بدل ما نحط في
                // الأرشيف ملف يضحك على المستخدم.
                let raw = fs::read_to_string(io_path(&entry.abs))
                    .with_context(|| format!("مش قادر أقرا المخزن: {}", entry.abs.display()))?;
                if sealed::is_sealed(&raw) {
                    let Some(key) = opts.store_key_hex.as_deref() else {
                        bail!(
                            "مخزن المكتب مقفول بمفتاح الجهاز ومفتاحه مش متاح — النسخة دي مش هتفتح على جهاز تاني. اقفل البرنامج وافتحه تاني وجرب."
                        );
                    };
                    let plain = sealed::open(&raw, key)?;
                    size = plain.len() as u64;
                    reader = Box::new(std::io::Cursor::new(plain));
                }
            }

            let archive_path = format!("{DATA_ROOT}/{}", entry.rel);
            let mut header = tar::Header::new_gnu();
            header.set_size(size);
            header.set_mode(0o644);
            header.set_mtime(entry.mtime.max(0) as u64);
            header.set_cksum();
            let mut hasher = blake3::Hasher::new();
            {
                let mut hashing = HashingReader {
                    inner: &mut reader,
                    hasher: &mut hasher,
                };
                tar.append_data(&mut header, &archive_path, &mut hashing)
                    .with_context(|| format!("مش قادر أضيف الملف للأرشيف: {}", entry.rel))?;
            }
            let digest = hasher.finalize().to_hex().to_string();
            files.push(FileEntry {
                path: archive_path,
                size,
                blake3: digest,
                mtime: entry.mtime,
            });
            if let Some(cb) = opts.on_progress {
                cb(Progress {
                    phase: "write",
                    done: index as u64 + 1,
                    total: entries.len() as u64,
                });
            }
        }

        // البيان آخر الأرشيف: البصمات بقت معروفة بعد ما الملفات اتكتبت.
        let manifest = Manifest {
            schema: SCHEMA.to_string(),
            format_version: FORMAT_VERSION,
            created_at: iso_utc(now),
            app: AppInfo {
                name: "LegalAI Pro".to_string(),
                version: opts.app_version.to_string(),
            },
            office: opts.office.clone(),
            root: DATA_ROOT.to_string(),
            counts: Counts {
                files: files.len() as u64,
                bytes: source_bytes,
            },
            files,
            excluded: std::mem::take(&mut excluded),
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest).context("مش قادر أكتب البيان")?;
        let mut header = tar::Header::new_gnu();
        header.set_size(manifest_bytes.len() as u64);
        header.set_mode(0o644);
        header.set_mtime(now.max(0) as u64);
        header.set_cksum();
        tar.append_data(&mut header, MANIFEST_NAME, manifest_bytes.as_slice())
            .context("مش قادر أضيف البيان للأرشيف")?;

        tar.finish().context("مش قادر أقفل الأرشيف")?;
        drop(tar);
        let age_writer = zstd_writer.finish().context("مش قادر أقفل الضغط")?;
        let sink = age_writer
            .finish()
            .map_err(|e| anyhow!("مش قادر أكمل كتابة الأرشيف: {e}"))?;
        sink.flush().context("مش قادر أكتب الأرشيف")?;
        sink.get_ref().sync_all().context("مش قادر أنزل الأرشيف على القرص")?;

        files = manifest.files.clone();
    }

    let written = fs::metadata(io_path(&partial)).context("الأرشيف المؤقت اختفى")?.len();
    fs::rename(io_path(&partial), io_path(&final_path)).with_context(|| {
        format!("مش قادر أحط الأرشيف في مكانه: {}", final_path.display())
    })?;

    // ٢) التحقق: بنقرا الملف اللي على القرص فعلًا (فك تشفير + فك ضغط + كل بصمة).
    if let Some(cb) = opts.on_progress {
        cb(Progress {
            phase: "verify",
            done: 0,
            total: files.len() as u64,
        });
    }
    let verified_manifest = match verify_archive(&final_path, opts.passphrase) {
        Ok(m) => m,
        Err(err) => {
            // أرشيف مش سليم ما يفضلش في المجلد يبان كأنه نسخة.
            let _ = fs::remove_file(io_path(&final_path));
            return Err(err.context("النسخة اتكتبت بس فحصها فشل — اتمسحت"));
        }
    };

    // ٣) الإزالة بعد النجاح بس: آخر نسخة ناجحة ما تتشالش.
    // فشل الإزالة (ملف مقفول في مستكشف ويندوز مثلًا) ما يفشلش النسخة نفسها —
    // بيتقال للمستخدم ويبان، لكن الأرشيف اللي اتكتب سليم.
    let (pruned, prune_error) = match prune_folder(opts.folder, opts.keep, Some(&final_path)) {
        Ok(removed) => (removed, None),
        Err(err) => (Vec::new(), Some(format!("{err:#}"))),
    };

    Ok(BackupReport {
        file: final_path,
        name,
        bytes: written,
        files: verified_manifest.counts.files,
        source_bytes,
        duration_ms: started.elapsed().as_millis(),
        verified: true,
        pruned,
        prune_error,
        store_changed: store_before != store_stamp(opts.data_dir),
        manifest: verified_manifest,
    })
}

// ---------------------------------------------------------------- الفحص

/// يفتح الأرشيف ويقرا كل حاجة: فك تشفير، فك ضغط، ثم كل ملف بيتقرا ويتقارن
/// ببصمته في البيان. بيرجع البيان لو كله سليم.
pub fn verify_archive(path: &Path, passphrase: &str) -> Result<Manifest> {
    read_archive(path, passphrase, None).map(|(manifest, _)| manifest)
}

/// يفتح الأرشيف ويحط الملفات في `dest` بعد التحقق من كل بصمة. بيرجع البيان.
pub fn extract_to(path: &Path, passphrase: &str, dest: &Path) -> Result<Manifest> {
    fs::create_dir_all(dest).with_context(|| format!("مش قادر أعمل مجلد: {}", dest.display()))?;
    read_archive(path, passphrase, Some(dest)).map(|(manifest, _)| manifest)
}

/// القراءة الوحيدة: نفس المسار للفحص والاستعادة، فاللي بيتفحص هو اللي بيتكتب.
fn read_archive(
    path: &Path,
    passphrase: &str,
    dest: Option<&Path>,
) -> Result<(Manifest, u64)> {
    if !path.is_file() {
        bail!("ملف النسخة مش موجود: {}", path.display());
    }
    let file = File::open(path).with_context(|| format!("مش قادر أفتح الملف: {}", path.display()))?;
    let reader = BufReader::with_capacity(COPY_BUF, file);
    let decryptor = age::Decryptor::new(reader)
        .map_err(|_| anyhow!("الملف ده مش نسخة محمية من LegalAI Pro."))?;
    let identity = age::scrypt::Identity::new(age::secrecy::SecretString::from(
        passphrase.to_string(),
    ));
    let identities = [&identity as &dyn age::Identity];
    let decrypted = decryptor
        .decrypt(identities.into_iter())
        .map_err(|_| anyhow!("عبارة المرور مش صح، أو الملف اتغيّر بعد ما اتعمل. مفيش حاجة اتلمست في المكتب."))?;
    let mut zstd_reader =
        zstd::Decoder::new(decrypted).context("الأرشيف تالف: فك الضغط فشل")?;
    let mut archive = tar::Archive::new(&mut zstd_reader);

    let mut manifest: Option<Manifest> = None;
    let mut seen: HashMap<String, String> = HashMap::new();
    let mut written_bytes: u64 = 0;

    for entry in archive.entries().context("الأرشيف تالف: مش قادر أقرا محتوياته")? {
        let mut entry = entry.context("الأرشيف تالف: مدخل غير صالح")?;
        let entry_path = entry
            .path()
            .context("الأرشيف فيه مسار غير صالح")?
            .to_string_lossy()
            .replace('\\', "/");
        if entry_path == MANIFEST_NAME {
            let mut buf = Vec::new();
            entry
                .read_to_end(&mut buf)
                .context("مش قادر أقرا بيان الأرشيف")?;
            let parsed: Manifest = serde_json::from_slice(&buf)
                .context("بيان الأرشيف تالف — الملف ده مش نسخة سليمة")?;
            if parsed.schema != SCHEMA && parsed.format_version != FORMAT_VERSION {
                bail!(
                    "النسخة دي بصيغة قديمة ({}) — استخدم القارئ القديم أو نسخة أحدث من البرنامج.",
                    parsed.schema
                );
            }
            manifest = Some(parsed);
            continue;
        }
        if !entry_path.starts_with(&format!("{DATA_ROOT}/")) {
            continue;
        }
        let rel = entry_path.trim_start_matches(&format!("{DATA_ROOT}/")).to_string();
        let mut hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; COPY_BUF];
        let mut out = match dest {
            Some(base) => {
                let target = safe_join(base, &rel)?;
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(io_path(parent))
                        .with_context(|| format!("مش قادر أعمل مجلد: {}", parent.display()))?;
                }
                Some(
                    File::create(io_path(&target))
                        .with_context(|| format!("مش قادر أكتب الملف: {}", target.display()))?,
                )
            }
            None => None,
        };
        loop {
            let n = entry.read(&mut buf).context("الأرشيف تالف: قراءة الملف فشلت")?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            if let Some(file) = out.as_mut() {
                file.write_all(&buf[..n])
                    .with_context(|| format!("مش قادر أكتب الملف: {rel}"))?;
            }
            written_bytes += n as u64;
        }
        seen.insert(rel, hasher.finalize().to_hex().to_string());
    }

    let manifest = manifest.ok_or_else(|| anyhow!("الملف ده مش نسخة احتياطية كاملة (مفيش بيان جوّاه)."))?;
    let mut bad: Vec<String> = Vec::new();
    for file in &manifest.files {
        let rel = file.path.trim_start_matches(&format!("{DATA_ROOT}/"));
        match seen.get(rel) {
            Some(digest) if digest == &file.blake3 => {}
            Some(_) => bad.push(format!("{rel} (البصمة مختلفة)")),
            None => bad.push(format!("{rel} (ناقص من الأرشيف)")),
        }
    }
    if !bad.is_empty() {
        bail!(
            "النسخة مش سليمة: {} ملف مش مطابق. أول واحد: {}",
            bad.len(),
            bad[0]
        );
    }
    Ok((manifest, written_bytes))
}

// ---------------------------------------------------------------- الإزالة

/// بيحتفظ بأحدث `keep` نسخ. `just_written` (النسخة الجديدة) ما تتشالش أبدًا،
/// والإزالة بتحصل بعد نجاح الجديدة بس. بيرجع اللي اتمسح.
pub fn prune_folder(folder: &Path, keep: usize, just_written: Option<&Path>) -> Result<Vec<PathBuf>> {
    let mut archives = list_archives(folder)?;
    let keep = keep.max(1);
    if archives.len() <= keep {
        return Ok(Vec::new());
    }
    archives.sort_by(|a, b| b.modified_unix.cmp(&a.modified_unix).then_with(|| b.name.cmp(&a.name)));
    let mut removed = Vec::new();
    for (index, archive) in archives.into_iter().enumerate() {
        if index < keep {
            continue;
        }
        let path = PathBuf::from(&archive.path);
        if let Some(newest) = just_written {
            if path == newest {
                continue;
            }
        }
        // ما نمسحش أبدًا أحدث ملف موجود: الحماية من إني أمسح النسخة الجديدة
        // لو وقت التعديل مش مضبوط.
        if index == 0 {
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => removed.push(path),
            Err(err) => return Err(anyhow!("مش قادر أمسح نسخة قديمة ({}): {err}", path.display())),
        }
    }
    Ok(removed)
}

/// بينضّف بقايا الكتابة (`*.laip.partial`) اللي بقالها أكتر من يوم — مش نسخ
/// كاملة، ومش عايزينها تتجمع في مجلد المستخدم.
fn cleanup_stale_partials(folder: &Path) {
    let Ok(dir) = fs::read_dir(folder) else { return };
    let cutoff = now_unix() - 86_400;
    for item in dir.flatten() {
        let path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        if !name.ends_with(&format!(".{PARTIAL_EXT}")) {
            continue;
        }
        let modified = item
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        if modified < cutoff {
            let _ = fs::remove_file(path);
        }
    }
}

fn list_archives(folder: &Path) -> Result<Vec<ArchiveInfo>> {
    let mut out = Vec::new();
    if !folder.is_dir() {
        return Ok(out);
    }
    for item in fs::read_dir(folder).with_context(|| format!("مش قادر أقرا مجلد النسخ: {}", folder.display()))? {
        let item = item?;
        let path = item.path();
        if !path.is_file() {
            continue;
        }
        let name = item.file_name().to_string_lossy().to_string();
        if !name.to_ascii_lowercase().ends_with(&format!(".{ARCHIVE_EXT}")) {
            continue;
        }
        let meta = item.metadata()?;
        let modified_unix = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        out.push(ArchiveInfo {
            name,
            path: path.display().to_string(),
            bytes: meta.len(),
            modified_unix,
            modified_at: iso_utc(modified_unix),
        });
    }
    out.sort_by(|a, b| b.modified_unix.cmp(&a.modified_unix).then_with(|| b.name.cmp(&a.name)));
    Ok(out)
}

/// نسخة من الحالة الحالية محفوظة جانبًا، وأرشيف فيه البيانات اللي رجعت.
#[derive(Debug)]
pub struct RestoreReport {
    pub files: u64,
    pub bytes: u64,
    /// الأرشيف اللي فيه البيانات اللي كانت قبل الاستعادة (لو كانت فيه بيانات).
    pub previous_kept_at: Option<PathBuf>,
    /// وقت إنشاء النسخة اللي اترجعنا منها.
    pub restored_from: String,
    pub manifest: Manifest,
}

/// استعادة كاملة: تحقق ← تجهيز جانبًا ← استبدال ذري ← قفل الحالة القديمة.
///
/// الشرط اللي مش هنا: **الهب لازم يكون واقف** قبل النداء ده. المحرك ما يعرفش
/// حاجة عن السيرفر، والمستدعي هو المسؤول عن إيقافه والتأكد إنه قفل قبل ما نلمس
/// الملفات (السيرفر بيكتب المخزن في الذاكرة، فاستبداله وهو شغّال بيمحي الاستعادة).
pub fn restore_swap(archive: &Path, passphrase: &str, data_dir: &Path) -> Result<RestoreReport> {
    check_passphrase(passphrase)?;
    if !archive.is_file() {
        bail!("ملف النسخة مش موجود: {}", archive.display());
    }
    let data_dir = data_dir.to_path_buf();
    let parent = data_dir
        .parent()
        .ok_or_else(|| anyhow!("مسار بيانات المكتب غير صالح"))?
        .to_path_buf();
    fs::create_dir_all(&parent)
        .with_context(|| format!("مش قادر أجهّز المجلد: {}", parent.display()))?;

    let stamp = now_unix();
    let staging = parent.join(format!("restore-stage-{stamp}"));
    let aside = parent.join(format!("store-before-restore-{stamp}"));
    if staging.exists() {
        fs::remove_dir_all(&staging).ok();
    }

    // ١) فك وتحقّق في مجلد مرحلة جنب البيانات (نفس القرص، فالرينيم ذرّي).
    let manifest = extract_to(archive, passphrase, &staging)?;
    let files = manifest.counts.files;

    // ٢) البيانات الحالية بتتحرك جانبًا، والمرحلة بتاخد مكانها.
    let had_data = data_dir.exists();
    if had_data {
        fs::rename(io_path(&data_dir), io_path(&aside)).with_context(|| {
            format!("مش قادر أحرّك البيانات الحالية جانبًا: {}", data_dir.display())
        })?;
    }
    if let Err(err) = fs::rename(io_path(&staging), io_path(&data_dir)) {
        if had_data && !data_dir.exists() {
            let _ = fs::rename(io_path(&aside), io_path(&data_dir));
        }
        let _ = fs::remove_dir_all(&staging);
        return Err(anyhow!("مش قادر أحط البيانات المستعادة في مكانها: {err}"));
    }

    // ٣) الحالة القديمة بتتقفل في أرشيف بنفس عبارة المرور، وبعد التحقق
    // بنشيل المجلد المكشوف — مفيش بيانات مكتب مكشوفة تفضل على القرص.
    let mut previous_kept_at = None;
    if had_data {
        let mut opts = BackupOptions::new(&aside, &parent, passphrase);
        let label = format!("before-restore-{stamp}");
        opts.label = Some(label.as_str());
        opts.keep = 1;
        match create_backup(&opts) {
            Ok(report) => {
                fs::remove_dir_all(&aside).ok();
                previous_kept_at = Some(report.file);
            }
            Err(err) => {
                // البيانات المستعادة في مكانها بالفعل؛ الحالة القديمة تفضل
                // مجلدًا جانبًا ومفيش مسح — والسبب بيطلع للمستخدم.
                return Err(err.context(format!(
                    "الاستعادة تمت، بس قفل الحالة القديمة فشل — مجلدها لسه موجود: {}",
                    aside.display()
                )));
            }
        }
    }

    Ok(RestoreReport {
        files,
        bytes: manifest.counts.bytes,
        previous_kept_at,
        restored_from: manifest.created_at.clone(),
        manifest,
    })
}

/// حالة المجلد للشاشة: النسخ الموجودة وأحدثها.
pub fn folder_state(folder: &Path) -> Result<FolderState> {
    let archives = list_archives(folder)?;
    let newest = archives.first().cloned();
    let total_bytes = archives.iter().map(|a| a.bytes).sum();
    Ok(FolderState {
        folder: folder.display().to_string(),
        folder_available: folder.is_dir(),
        archives,
        newest,
        total_bytes,
    })
}

/// النسخة القديمة (`.laip` القديم) بتفضل تفتح بالقارئ القديم؛ الدالة دي بتقول
/// للمستدعي هل الملف بصيغة المحرك الجديد ولا لأ، من غير ما يفتحه.
pub fn looks_like_v2(path: &Path) -> bool {
    // صيغة v1 كانت بتبدأ بـ`LAIPPORT1`؛ صيغة age بتبدأ بـ`age-encryption.org`.
    let mut head = [0u8; 21];
    match File::open(path).and_then(|mut f| f.read_exact(&mut head)) {
        Ok(()) => &head[..] != b"LAIPPORT1" && String::from_utf8_lossy(&head).starts_with("age-encryption.org"),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_dates() {
        assert_eq!(iso_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(date_utc(1_767_225_600), "2026-01-01");
        assert_eq!(iso_utc(1_767_225_600 + 3661), "2026-01-01T01:01:01Z");
    }


    #[test]
    fn io_path_is_identity_off_windows() {
        #[cfg(not(windows))]
        {
            let path = Path::new("/tmp/x/very/long/path/file.bin");
            assert_eq!(io_path(path), path);
        }
    }

    #[cfg(windows)]
    #[test]
    fn io_path_prefixes_long_windows_paths() {
        let long = format!("C:\\\\{}", "a".repeat(300));
        let prefixed = io_path(Path::new(&long));
        assert!(prefixed.to_string_lossy().starts_with(r"\\?\"));
        // المسارات القصيرة بتفضل زي ما هي.
        let short = Path::new("C:\\\\x\\\\y.bin");
        assert_eq!(io_path(short), short);
    }

    #[test]
    fn rejects_unsafe_paths() {
        assert!(safe_join(Path::new("/tmp/x"), "../etc/passwd").is_err());
        assert!(safe_join(Path::new("/tmp/x"), "C:/windows").is_err());
        assert!(safe_join(Path::new("/tmp/x"), "a/b.txt").is_ok());
    }
}
