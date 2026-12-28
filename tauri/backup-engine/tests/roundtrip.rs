//! اختبار كامل على قرص حقيقي: نسخة ← فحص ← استعادة ← مقارنة بايت ببايت،
//! وكمان الحالات اللي لازم تفشل: عبارة غلط، ملف متلاعب فيه، إزالة النسخ القديمة.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use legalai_backup::{
    create_backup, extract_to, folder_state, prune_folder, verify_archive, BackupOptions,
};

fn temp_dir(tag: &str) -> PathBuf {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let dir = std::env::temp_dir().join(format!("laip-test-{tag}-{stamp}"));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn seed(data_dir: &Path) {
    fs::create_dir_all(data_dir.join("cases/2026")).unwrap();
    fs::create_dir_all(data_dir.join("documents")).unwrap();
    fs::write(data_dir.join(".office_sync_db.json"), "{\"clients\":[{\"id\":\"c1\",\"name\":\"موكل\"}]}").unwrap();
    fs::write(data_dir.join("cases/2026/1.txt"), "قضية رقم ١\n".repeat(500)).unwrap();
    // ملف أكبر من بافر واحد، وفيه بايتات غير نصية.
    let big: Vec<u8> = (0..5 * 1024 * 1024u32).map(|i| (i % 251) as u8).collect();
    fs::write(data_dir.join("documents/scan.bin"), &big).unwrap();
    // حاجات ممنوعة/مؤقتة لازم تتستثنى.
    fs::write(data_dir.join(".office_ui_secret"), "secret").unwrap();
    fs::write(data_dir.join("store.key.dpapi"), "dpapi").unwrap();
    fs::write(data_dir.join("backup-folder.txt"), "C:/x").unwrap();
    fs::write(data_dir.join("cases/2026/2.txt.tmp-123"), "half").unwrap();
}

#[test]
fn roundtrip_backup_verify_restore() {
    let data = temp_dir("data");
    let out = temp_dir("out");
    let restored = temp_dir("restored");
    seed(&data);

    let pass = "عبارة مرور تجريبية طويلة";
    let mut opts = BackupOptions::new(&data, &out, pass);
    opts.keep = 2;
    let report = create_backup(&opts).expect("النسخة اتعملت");
    assert!(report.verified, "لازم تتفحص بعد الكتابة");
    assert!(report.file.is_file());
    assert_eq!(report.files, 3, "المستثنى مش داخل: 3 ملفات بس");

    // البيان: مفاتيح الجهاز مش موجودة، والمستثنى مكتوب.
    let manifest = verify_archive(&report.file, pass).unwrap();
    assert_eq!(manifest.schema, "legalai-backup-v2");
    assert_eq!(manifest.counts.files, 3);
    assert!(manifest.excluded.iter().any(|e| e.contains(".office_ui_secret")));
    assert!(manifest.files.iter().all(|f| !f.path.contains("dpapi")));

    // استعادة في مجلد فاضي ومقارنة كل بايت.
    let extracted = extract_to(&report.file, pass, &restored).unwrap();
    assert_eq!(extracted.counts.files, 3);
    for rel in ["cases/2026/1.txt", "documents/scan.bin", ".office_sync_db.json"] {
        let a = fs::read(data.join(rel)).unwrap();
        let b = fs::read(restored.join(rel)).unwrap();
        assert_eq!(a, b, "المحتوى اختلف في {rel}");
    }
    // الممنوع ما رجعش مع الاستعادة.
    assert!(!restored.join(".office_ui_secret").exists());
}

#[test]
fn wrong_passphrase_and_tampering_fail_loudly() {
    let data = temp_dir("data2");
    let out = temp_dir("out2");
    seed(&data);
    let pass = "عبارة مرور تجريبية طويلة";
    let report = create_backup(&BackupOptions::new(&data, &out, pass)).unwrap();

    let wrong = verify_archive(&report.file, "عبارة غلط تمامًا 123").unwrap_err();
    assert!(wrong.to_string().contains("عبارة المرور"), "{wrong}");

    // تلاعب بايت في النص المشفر: الفحص لازم يرفض.
    let mut bytes = fs::read(&report.file).unwrap();
    let mid = bytes.len() / 2;
    bytes[mid] ^= 0xff;
    fs::write(&report.file, &bytes).unwrap();
    let tampered = verify_archive(&report.file, pass).unwrap_err();
    assert!(
        tampered.to_string().contains("عبارة المرور") || tampered.to_string().contains("تالف"),
        "{tampered}"
    );
}

#[test]
fn keeps_two_and_never_deletes_the_newest() {
    let data = temp_dir("data3");
    let out = temp_dir("out3");
    seed(&data);
    let pass = "عبارة مرور تجريبية طويلة";
    for _ in 0..4 {
        create_backup(&BackupOptions::new(&data, &out, pass)).unwrap();
        // نضمن ترتيب زمني مختلف لكل نسخة.
        std::thread::sleep(std::time::Duration::from_millis(1100));
    }
    let state = folder_state(&out).unwrap();
    assert_eq!(state.archives.len(), 2, "بيفضل نسختين");

    // الإزالة المباشرة بتحترم «آخر نسخة ناجحة».
    let removed = prune_folder(&out, 1, Some(&PathBuf::from(&state.archives[0].path))).unwrap();
    assert_eq!(removed.len(), 1);
    assert!(Path::new(&state.archives[0].path).is_file(), "أحدث نسخة ما تتشالش");
}

#[test]
fn sealed_store_without_key_is_refused() {
    let data = temp_dir("data4");
    let out = temp_dir("out4");
    fs::create_dir_all(&data).unwrap();
    fs::write(data.join(".office_sync_db.json"), br#"{"sealed":"v1","iv":"x"}"#).unwrap();
    let err = create_backup(&BackupOptions::new(&data, &out, "عبارة مرور تجريبية طويلة")).unwrap_err();
    assert!(err.to_string().contains("مقفول"), "{err}");
}
