//! قارئ مستقل لأرشيف `.laip` — بيفتح النسخة بعبارة المرور من غير التطبيق.
//!
//! الاستخدام:
//!   laip-open verify  <archive.laip>
//!   laip-open list    <archive.laip>
//!   laip-open extract <archive.laip> <folder>
//!   laip-open state   <folder>
//!
//! عبارة المرور: من المتغير `LAIP_PASSPHRASE` لو موجود، وإلا بتتطلب من الطرفية
//! من غير ما تظهر على الشاشة.

use std::io::Write;
use std::path::Path;

use anyhow::{bail, Result};
use legalai_backup::{extract_to, folder_state, verify_archive};

fn main() {
    if let Err(err) = run() {
        eprintln!("خطأ: {err:#}");
        std::process::exit(1);
    }
}

fn run() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first().map(String::as_str) else {
        usage();
        return Ok(());
    };
    match command {
        "verify" | "list" => {
            let Some(path) = args.get(1) else { bail!("لازم مسار ملف النسخة.") };
            let passphrase = passphrase()?;
            let manifest = verify_archive(Path::new(path), &passphrase)?;
            println!("النسخة سليمة: {} ملف، {} بايت.", manifest.counts.files, manifest.counts.bytes);
            println!("اتعملت: {}", manifest.created_at);
            println!("البرنامج: {} {}", manifest.app.name, manifest.app.version);
            if let Some(office) = &manifest.office {
                println!("المكتب: {}", if office.key.is_empty() { "-" } else { &office.key });
            }
            if command == "list" {
                println!();
                for file in &manifest.files {
                    println!("{:>12}  {}", file.size, file.path);
                }
            }
            Ok(())
        }
        "extract" => {
            let (Some(path), Some(dest)) = (args.get(1), args.get(2)) else {
                bail!("لازم مسار ملف النسخة ومجلد الوجهة.");
            };
            let passphrase = passphrase()?;
            let manifest = extract_to(Path::new(path), &passphrase, Path::new(dest))?;
            println!(
                "اتفك: {} ملف في {} (اتعملت {})",
                manifest.counts.files, dest, manifest.created_at
            );
            Ok(())
        }
        "state" => {
            let Some(folder) = args.get(1) else { bail!("لازم مسار مجلد النسخ.") };
            let state = folder_state(Path::new(folder))?;
            println!("المجلد: {}", state.folder);
            for archive in &state.archives {
                println!("{:>14} بايت  {}  {}", archive.bytes, archive.modified_at, archive.name);
            }
            Ok(())
        }
        other => {
            bail!("أمر غير معروف: {other}");
        }
    }
}

fn usage() {
    println!("laip-open verify  <archive.laip>");
    println!("laip-open list    <archive.laip>");
    println!("laip-open extract <archive.laip> <folder>");
    println!("laip-open state   <folder>");
}

fn passphrase() -> Result<String> {
    if let Ok(value) = std::env::var("LAIP_PASSPHRASE") {
        if !value.is_empty() {
            return Ok(value);
        }
    }
    print!("عبارة المرور: ");
    let _ = std::io::stdout().flush();
    let value = rpassword::read_password()?;
    if value.is_empty() {
        bail!("مفيش عبارة مرور.");
    }
    Ok(value)
}
