//! اختبار الاستعادة: الاستبدال، وقفل الحالة القديمة، وإن الأرشيف التالف ما
//! بيلمسش البيانات الحالية.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use legalai_backup::{create_backup, restore_swap, verify_archive, BackupOptions};

fn temp_dir(tag: &str) -> PathBuf {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let dir = std::env::temp_dir().join(format!("laip-restore-{tag}-{stamp}"));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn seed(data_dir: &Path) {
    fs::create_dir_all(data_dir.join("cases/2026")).unwrap();
    fs::write(data_dir.join(".office_sync_db.json"), "{\"clients\":[{\"id\":\"c1\"}]}").unwrap();
    fs::write(data_dir.join("cases/2026/1.txt"), "قضية رقم ١\n".repeat(500)).unwrap();
    fs::write(data_dir.join("documents.bin"), vec![7u8; 4096]).unwrap();
}

#[test]
fn restore_swaps_and_keeps_previous_sealed() {
    let data = temp_dir("data5");
    let out = temp_dir("out5");
    seed(&data);
    let pass = "عبارة مرور تجريبية طويلة";

    let report = create_backup(&BackupOptions::new(&data, &out, pass)).unwrap();
    let original = fs::read(data.join("cases/2026/1.txt")).unwrap();

    // المكتب بيتغير بعد النسخة.
    fs::write(data.join("cases/2026/1.txt"), "اتغير بعد النسخة").unwrap();
    fs::write(data.join("cases/2026/new.txt"), "ملف جديد").unwrap();

    let restored = restore_swap(&report.file, pass, &data).unwrap();
    assert_eq!(restored.files, 3);
    assert_eq!(fs::read(data.join("cases/2026/1.txt")).unwrap(), original, "الملف رجع لحالته");
    assert!(!data.join("cases/2026/new.txt").exists(), "الملف اللي بعد النسخة مشي");

    // الحالة القديمة اتقفلت في أرشيف بيتفتح بنفس العبارة، والمجلد المكشوف مشي.
    let kept = restored.previous_kept_at.expect("الحالة القديمة محفوظة");
    assert!(kept.is_file(), "أرشيف الحالة القديمة موجود");
    let previous = verify_archive(&kept, pass).unwrap();
    assert!(previous.files.iter().any(|f| f.path.ends_with("new.txt")));

    let leftovers = fs::read_dir(data.parent().unwrap())
        .unwrap()
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with("store-before-restore-") || name.starts_with("restore-stage-")
        })
        .count();
    assert_eq!(leftovers, 0, "مفيش مجلد مكشوف فاضل");
}

#[test]
fn restore_into_empty_folder_and_bad_archive_leaves_data_alone() {
    let data = temp_dir("data6");
    let out = temp_dir("out6");
    seed(&data);
    let pass = "عبارة مرور تجريبية طويلة";
    let report = create_backup(&BackupOptions::new(&data, &out, pass)).unwrap();

    // استعادة على مكان مفيهوش بيانات أصلًا.
    let fresh = temp_dir("fresh6");
    let target = fresh.join("office");
    let restored = restore_swap(&report.file, pass, &target).unwrap();
    assert_eq!(restored.files, 3);
    assert!(restored.previous_kept_at.is_none(), "مفيش حالة قديمة تتحفظ");

    // أرشيف متلاعب فيه: البيانات الحالية ما تتلمسش.
    let before = fs::read(target.join("cases/2026/1.txt")).unwrap();
    let mut bytes = fs::read(&report.file).unwrap();
    let mid = bytes.len() / 2;
    bytes[mid] ^= 0x55;
    let broken = out.join("broken.laip");
    fs::write(&broken, &bytes).unwrap();
    let err = restore_swap(&broken, pass, &target).unwrap_err();
    assert!(!err.to_string().is_empty());
    assert_eq!(fs::read(target.join("cases/2026/1.txt")).unwrap(), before, "البيانات ما اتلمستش");
}
