/**
 * ربط الهب على منفذ: أول منفذ فاضي من نقطة البداية.
 *
 * العيب اللي اتعمل عشانه: لما المنفذ المطلوب يكون محجوز (هب من نسخة قديمة لسه
 * شغال، أو عملية تانية)، كان الهب يطبع «loopback listen failed: EADDRINUSE»
 * ويفضل حي من غير ما يسمع. الواجهة بتفضل تسأل /api/health على منفذ مفيهوش
 * سامع، فالشاشة تقعد على «جهاز المكتب بيفتح» للأبد. الربط هنا بيدور على أول
 * منفذ فاضي (30 محاولة)، واللي بيعرف المنفذ الحقيقي هو اللي بيكتب ports.json.
 */

export interface BindOptions {
  /** السيرفر (http.Server أو net.Server) — نفس الكائن بيتعاد استخدامه. */
  server: any;
  startPort: number;
  host: string;
  /** أقصى عدد منافذ نجربها بعد نقطة البداية. */
  maxTries?: number;
  /** اتنادى مرة واحدة بس لما الربط ينجح، بالمنفذ الحقيقي. */
  onBound: (port: number) => void;
  /** اتنادى لو مفيش منفذ اتفتح. */
  onFail: (error: any) => void;
}

export function bindWithFallback({ server, startPort, host, maxTries = 30, onBound, onFail }: BindOptions): void {
  let settled = false;
  const attempt = (port: number, tries: number) => {
    const onError = (error: any) => {
      server.removeListener('error', onError);
      if (error?.code === 'EADDRINUSE' && tries < maxTries) {
        attempt(port + 1, tries + 1);
        return;
      }
      onFail(error);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      // محاولة فاشلة بتسيب callback حي، فلما النجاح بيحصل الاتنين بيتنادوا.
      if (settled) return;
      settled = true;
      const actual = Number(server.address()?.port) || port;
      onBound(actual);
    });
  };
  attempt(startPort, 0);
}
