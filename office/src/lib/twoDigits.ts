/**
 * رقم من خانتين — مصدر واحد لكل اللي بيرقّم الشهور والأيام.
 * كان في نسخة في fieldWeek ونسخة في holidaySource، وبوابة منع التكرار
 * وقفت البناء عليهم.
 */
export const twoDigits = (n: number) => String(n).padStart(2, '0');
