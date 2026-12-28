//! اختبار فك قفل المخزن ضد متجه مولّد بنفس كود المكتب (`storeSeal.ts`):
//! لو الصيغة اتغيرت في مكان، الاختبار ده بيقع.

use legalai_backup::sealed;

const KEY: &str = "eda3404bb0d0543e3a69bf9f2fe8c78e11b80b805ea36d7303d8ef947079b64e";
const PLAIN: &str = "{\"clients\":[{\"id\":\"c1\",\"name\":\"موكل\"}],\"cases\":[{\"id\":\"k1\"}]}";
const SEALED: &str = "{\"sealed\":\"v1\",\"iv\":\"AQIDBAUGBwgJCgsM\",\"tag\":\"iuPS2Xg3NzmbvBjQPAwW7Q==\",\"data\":\"GgSb2Z1V1vF8hEjZ407y3d2uRO8TMPtFWd3Ylf7GAJU3LZnb8a+zWCb5cbd3BhNdu58/E0TQ19CVv1cj2afQX8I=\"}";

#[test]
fn opens_the_store_the_office_sealed() {
    assert!(sealed::is_sealed(SEALED));
    let plain = sealed::open(SEALED, KEY).expect("المخزن بيتفتح بالمفتاح الصح");
    assert_eq!(String::from_utf8(plain).unwrap(), PLAIN);
}

#[test]
fn refuses_a_wrong_key_or_tampered_store() {
    let other = "0".repeat(64);
    assert!(sealed::open(SEALED, &other).is_err(), "مفتاح غلط لازم يفشل");
    assert!(sealed::open(SEALED, "not-a-key").is_err(), "مفتاح مش هيكس لازم يفشل");

    let tampered = SEALED.replace("\"sealed\":\"v1\"", "\"sealed\":\"v1\"")
        .replace("GgSb2Z1V", "GgSb2Z1W");
    assert!(sealed::open(&tampered, KEY).is_err(), "مخزن متلاعب فيه لازم يفشل");
}
