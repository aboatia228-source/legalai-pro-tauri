/**
 * قفل المخزن على قرص المكتب: الملف AES-256-GCM بمفتاح بييجي من الغلاف.
 *
 * الكود ده كان جوّه `server.ts`، واتنقل هنا عشان أداة إصلاح الهوية (CLI) تقرا
 * نفس الملف بنفس القواعد — نسختين من الفك كانت هتخلي الأداة تقول «المخزن
 * تالف» وهو سليم، أو أسوأ: تقرا حاجة غير اللي السيرفر بيقراه.
 */
import crypto from 'crypto';
// مكان واحد للتعريف: نفس الملف اللي الغلاف (node-services/tauriBackup.cjs) بيقرا منه.
import { isSealedStoreText } from '../../server/sealedText.cjs';

export type StoreSealKey = Buffer | null;

export const storeSealKeyFromEnv = (raw?: string): StoreSealKey => {
  const hex = String(raw ?? process.env.LEGALAI_STORE_KEY ?? '').trim();
  return /^[a-fA-F0-9]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
};

export { isSealedStoreText };

export function sealStorePayload(plain: string, key: StoreSealKey): string {
  if (!key) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return JSON.stringify({
    sealed: 'v1',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}

export function openStoreText(raw: string, key: StoreSealKey, required = false): string {
  if (!isSealedStoreText(raw)) {
    if (required) throw new Error('المخزن اللي على القرص مش مقفول.');
    return raw;
  }
  if (!key) throw new Error('المخزن مقفول ومفتاحه مش موجود على الجهاز.');
  let box: any;
  try {
    box = JSON.parse(raw);
  } catch {
    throw new Error('المخزن المقفول تالف: مش قادر أقرا محتواه.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(String(box.iv), 'base64'));
  decipher.setAuthTag(Buffer.from(String(box.tag), 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(String(box.data), 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
