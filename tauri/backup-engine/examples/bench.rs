//! قياس المحرك على مجلد حقيقي: الوقت والحجم وعدد الملفات.
//!
//! الاستخدام: `cargo run --release --example bench -- <data_dir> <out_dir> <passphrase>`
//! الذاكرة بتتقاس من بره (peak RSS من /proc) في `bench.sh`.

use std::path::PathBuf;

use legalai_backup::{create_backup, folder_state, BackupOptions};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 3 {
        eprintln!("usage: bench <data_dir> <out_dir> <passphrase>");
        std::process::exit(2);
    }
    let data = PathBuf::from(&args[0]);
    let out = PathBuf::from(&args[1]);
    let pass = &args[2];

    let mut opts = BackupOptions::new(&data, &out, pass);
    opts.keep = 2;
    match create_backup(&opts) {
        Ok(report) => {
            let state = folder_state(&out).ok();
            println!(
                "{{\"ok\":true,\"ms\":{},\"archive_bytes\":{},\"source_bytes\":{},\"files\":{},\"verified\":{},\"kept\":{},\"folder_bytes\":{}}}",
                report.duration_ms,
                report.bytes,
                report.source_bytes,
                report.files,
                report.verified,
                state.as_ref().map(|s| s.archives.len()).unwrap_or(0),
                state.as_ref().map(|s| s.total_bytes).unwrap_or(0),
            );
        }
        Err(err) => {
            println!("{{\"ok\":false,\"error\":\"{err:#}\"}}");
            std::process::exit(1);
        }
    }
}
