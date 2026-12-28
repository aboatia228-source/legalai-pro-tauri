//! فك قفل مخزن المكتب (AES-256-GCM) — نفس صيغة `office/src/server/storeSeal.ts`.
//!
//! القفل ده مربوط بمفتاح الجهاز، والأرشيف لازم يبقى محمول، فالمحرك بيفك القفل
//! ويحط المخزن مكشوفًا جوّه الأرشيف (والأرشيف نفسه مقفول بعبارة المرور).

use anyhow::{anyhow, bail, Context, Result};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;

/// نفس تعريف `office/server/sealedText.cjs`.
pub fn is_sealed(raw: &str) -> bool {
    raw.trim_start().starts_with("{\"sealed\"")
}

fn hex_to_bytes(hex: &str) -> Result<Vec<u8>> {
    let hex = hex.trim();
    if hex.len() != 64 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("مفتاح المخزن مش ٣٢ بايت بالهيكس.");
    }
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).map_err(|e| anyhow!("مفتاح المخزن تالف: {e}")))
        .collect()
}

/// بيفك قفل المخزن ويرجّع نصه. أي فشل = المفتاح مش بتاع الملف أو الملف اتغيّر.
pub fn open(raw: &str, key_hex: &str) -> Result<Vec<u8>> {
    let key = hex_to_bytes(key_hex)?;
    let value: serde_json::Value = serde_json::from_str(raw).context("المخزن المقفول تالف: مش قادر أقرا محتواه.")?;
    let field = |name: &str| -> Result<Vec<u8>> {
        let text = value
            .get(name)
            .and_then(|v| v.as_str())
            .ok_or_else(|| anyhow!("المخزن المقفول ناقص ({name})."))?;
        B64.decode(text).map_err(|e| anyhow!("المخزن المقفول تالف ({name}): {e}"))
    };
    let iv = field("iv")?;
    let tag = field("tag")?;
    let mut payload = field("data")?;
    if iv.len() != 12 {
        bail!("المخزن المقفول تالف: طول الـiv غلط.");
    }
    payload.extend_from_slice(&tag);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| anyhow!("مفتاح المخزن غلط: {e}"))?;
    cipher
        .decrypt(Nonce::from_slice(&iv), payload.as_ref())
        .map_err(|_| anyhow!("فك قفل المخزن فشل — المفتاح مش بتاع الملف ده أو الملف اتغيّر."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_sealed_text() {
        assert!(is_sealed("  {\"sealed\":\"v1\"}"));
        assert!(!is_sealed("{\"clients\":[]}"));
    }
}
