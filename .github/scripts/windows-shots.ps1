# لقطات من البرنامج المثبّت على 1366×768 — سكربت مستقل بدل نص جوه YAML
# (التعشيش في YAML كان بيبلع الأقواس ويفشل بـParserError).
$ErrorActionPreference = 'Stop'

$shots = Join-Path $env:RUNNER_TEMP 'shots'
New-Item -ItemType Directory -Force -Path $shots | Out-Null
$appData = Join-Path $env:RUNNER_TEMP 'appdata-demo'
New-Item -ItemType Directory -Force -Path $appData | Out-Null

$exe = Get-ChildItem 'tauri/src-tauri/target/release' -Filter '*.exe' |
  Where-Object { $_.Name -notlike '*setup*' } | Select-Object -First 1
if (-not $exe) { Write-Error 'مفيش exe للتشغيل'; exit 1 }
Write-Host ("SHOT_EXE: {0}" -f $exe.FullName)
$env:APPDATA = $appData

# مكتب جاهز: البرنامج بيفتح معالج الإعداد لما مفيش سجل إعداد، والمعالج شباك
# منفصل فوق شباك المكتب بيبلع الضغطات. فبنكتب سجل الإعداد ومؤشر المكتب النشط
# قبل التشغيل، والبرنامج بيفتح على المكتب مباشرة زي أي جهاز مستخدم.
$officesRoot = Join-Path $appData 'LegalAIPro-Offices'
$officeKey = 'demo-office'
$officeDir = Join-Path $officesRoot $officeKey
New-Item -ItemType Directory -Force -Path $officeDir | Out-Null
$record = [ordered]@{
  officeKey     = $officeKey
  officeName    = 'مكتب تجريبي'
  branch        = ''
  phone         = ''
  address       = ''
  hubPort       = 45999
  createdAt     = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  formatVersion = 1
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $officeDir '.office_setup.json'), $record)
[System.IO.File]::WriteAllText((Join-Path $officesRoot 'active-office'), $officeKey)
Write-Host ("SHOT_SEEDED_OFFICE: {0} على منفذ 45999" -f $officeKey)


# دقة شاشة رانر GitHub هي 1024×768، والنافذة المطلوبة 1366×768 — ولو الشباك
# أكبر من الشاشة، الشريط السفلي بيطلع بره الشاشة والضغطات ما بتوصلش. فبنحاول
# نغيّر دقة الشاشة لـ1366×768 الأول؛ ولو مش مدعومة بنشتغل على مقاس الشاشة
# ونقولها صريحة بدل ما نطلع صورة ونسميها 1366 وهي مش.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Disp {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields; public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType;
    public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet=CharSet.Ansi)] public static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll")] public static extern int ChangeDisplaySettings(ref DEVMODE dm, int flags);
}
"@
function Try-SetDisplay($w, $h) {
  $dm = New-Object Disp+DEVMODE
  $dm.dmSize = [short][System.Runtime.InteropServices.Marshal]::SizeOf($dm)
  $i = 0
  while ([Disp]::EnumDisplaySettings($null, $i, [ref]$dm)) {
    if ($dm.dmPelsWidth -eq $w -and $dm.dmPelsHeight -eq $h -and $dm.dmBitsPerPel -ge 32) {
      $dm.dmFields = 0x80000 -bor 0x100000
      $rc = [Disp]::ChangeDisplaySettings([ref]$dm, 0)
      Write-Host ("DISPLAY_SET {0}x{1} rc={2}" -f $w, $h, $rc)
      if ($rc -eq 0) { Start-Sleep -Seconds 2; return $true }
      return $false
    }
    $i++
    $dm.dmSize = [short][System.Runtime.InteropServices.Marshal]::SizeOf($dm)
  }
  Write-Host ("DISPLAY_MODE_UNSUPPORTED {0}x{1}" -f $w, $h)
  return $false
}

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Win {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref System.Drawing.Point p);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SetWindowTextW(IntPtr h, string t);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  public static List<IntPtr> Visible(uint target) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == target && IsWindowVisible(h)) {
        var sb = new StringBuilder(512); GetWindowTextW(h, sb, 512);
        if (sb.Length > 0) list.Add(h);
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static string Title(IntPtr h) {
    var sb = new StringBuilder(512); GetWindowTextW(h, sb, 512); return sb.ToString();
  }
}
"@

# وعي الـDPI قبل تشغيل البرنامج: العملية الابنة بتورثه.
[Win]::SetProcessDPIAware() | Out-Null
# نلتقط مخرجات البرنامج (stdout/stderr) — رسائل ACL وأي panic بتطلع هناك
# مش في hub.log، ومن غيرها بنخم.
$stdout = Join-Path $env:RUNNER_TEMP 'app-out.txt'
$stderr = Join-Path $env:RUNNER_TEMP 'app-err.txt'
# اختبار ترحيل التخزين: بنكتب مفتاح تجربة في أصل الهب القديم قبل الترحيل،
# وبعد الترحيل السكربت بيقرا عنوان الشباك اللي بيقول المفتاح ده وصل ولا لأ.
$env:LEGALAI_SEED_OLD_STORAGE = '1'
$env:LEGALAI_STORAGE_CHECK = '1'
$proc = Start-Process -FilePath $exe.FullName -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr

function Windows-Of($procId) { return [Win]::Visible([uint32]$procId) }

function ClickIn($h, $fx, $fy) {
  $cr = New-Object Win+RECT
  [Win]::GetClientRect($h, [ref]$cr) | Out-Null
  $cw = $cr.Right - $cr.Left
  $ch = $cr.Bottom - $cr.Top
  if ($cw -le 0 -or $ch -le 0) { Write-Host ("CLICK_SKIP: شباك بدون مساحة عميل ({0}x{1})" -f $cw, $ch); return }
  $pt = New-Object System.Drawing.Point ([int]($cw * $fx)), ([int]($ch * $fy))
  [Win]::ClientToScreen($h, [ref]$pt) | Out-Null
  [Win]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 250
  [Win]::SetCursorPos($pt.X, $pt.Y) | Out-Null
  Start-Sleep -Milliseconds 200
  [Win]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
  [Win]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 1200
  Write-Host ("CLICK_IN {0},{1} -> {2},{3} (client {4}x{5}) title={6}" -f $fx, $fy, $pt.X, $pt.Y, $cw, $ch, [Win]::Title($h))
}

function ScrollDown($h, $ticks = 12) {
  # عجلة الماوس على النافذة نفسها: عشان نثبت إن آخر عنصر في الصفحة بيبان فوق
  # الشريط السفلي بعد السكرول لآخرها.
  [Win]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 200
  for ($i = 0; $i -lt $ticks; $i++) {
    [Win]::mouse_event(0x0800, 0, 0, [uint32]4294966696, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 120
  }
  Start-Sleep -Milliseconds 600
}

function Shot($h, $name) {
  $r2 = New-Object Win+RECT
  [Win]::GetWindowRect($h, [ref]$r2) | Out-Null
  $bw = $r2.Right - $r2.Left
  $bh = $r2.Bottom - $r2.Top
  if ($bw -le 0 -or $bh -le 0) { Write-Host ("SHOT_SKIP: {0} — شباك بدون مساحة" -f $name); return }
  $bmp = New-Object System.Drawing.Bitmap $bw, $bh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  # الشاشة على الرانر 1024×768، والشباك المطلوب 1366×768 أكبر منها.
  # PrintWindow بيصوّر محتوى الشباك نفسه (حتى الجزء اللي بره الشاشة)،
  # ولو رجّع صورة فاضية بنرجع لتصوير الشاشة.
  $hdc = $g.GetHdc()
  $pw = [Win]::PrintWindow($h, $hdc, 2)
  $g.ReleaseHdc($hdc)
  if (-not $pw) {
    $g.CopyFromScreen($r2.Left, $r2.Top, 0, 0, $bmp.Size)
  } else {
    $sample = $bmp.GetPixel([int]($bw / 2), [int]($bh / 2))
    if ($sample.R -eq 0 -and $sample.G -eq 0 -and $sample.B -eq 0) {
      $g.CopyFromScreen($r2.Left, $r2.Top, 0, 0, $bmp.Size)
    }
  }
  $bmp.Save((Join-Path $shots $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  Write-Host ("SHOT_SAVED: {0} ({1}x{2})" -f $name, $bw, $bh)
}

# سطور تشغيل المكتب بتتكتب في مجلد المكتب، وسطور المتصفح الحكومي في جذر
# المكاتب — لازم نتأكد من الاتنين مش من ملف واحد.
$hubLog = Join-Path $officeDir 'hub.log'
$rootLog = Join-Path $officesRoot 'hub.log'
function Office-Is-Up() {
  foreach ($f in @($hubLog, $rootLog)) {
    if ((Test-Path $f) -and (Select-String -Path $f -Pattern 'opening office window' -Quiet)) { return $true }
  }
  return $false
}
function Show-Logs($tail = 12) {
  foreach ($f in @($hubLog, $rootLog)) {
    if (Test-Path $f) {
      Write-Host ("HUBLOG[{0}]:" -f (Split-Path $f -Parent | Split-Path -Leaf))
      Get-Content $f -Tail $tail | ForEach-Object { Write-Host ("HUBLOG: " + $_) }
    }
  }
}

# ١) استنى إما شباك المعالج (أول تشغيل) أو سطر قيام المكتب.
$wiz = [IntPtr]::Zero
$deadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $deadline) {
  foreach ($w in (Windows-Of $proc.Id)) {
    if ([Win]::Title($w) -like '*إعداد المكتب*') { $wiz = $w }
  }
  if ($wiz -ne [IntPtr]::Zero) { break }
  if (Office-Is-Up) { break }
  Start-Sleep -Seconds 3
}
Write-Host ("SHOT_WIZARD_FOUND: {0}" -f ($wiz -ne [IntPtr]::Zero))
foreach ($w in (Windows-Of $proc.Id)) { Write-Host ("WINDOW: " + [Win]::Title($w)) }
Start-Sleep -Seconds 3

# ٢) املأ المعالج في شباكه هو، وبعدين استنى المكتب يقوم.
if ($wiz -ne [IntPtr]::Zero) {
  ClickIn $wiz 0.654 0.418
  [System.Windows.Forms.SendKeys]::SendWait('Demo Office')
  Start-Sleep -Milliseconds 800
  ClickIn $wiz 0.879 0.751
  Start-Sleep -Milliseconds 1000
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  Start-Sleep -Seconds 2
  # شبكة محاولات حوالين الزرار لو الضغطة الأولى اتحسبت تفعيل للشباك بس.
  $offsets = @( @(0,0), @(-30,0), @(30,0), @(0,-18), @(0,18), @(-30,-18), @(30,18) )
  foreach ($off in $offsets) {
    if (Office-Is-Up) { break }
    $fx = 0.879 + ($off[0] / 1024.0)
    $fy = 0.751 + ($off[1] / 720.0)
    ClickIn $wiz $fx $fy
    Start-Sleep -Seconds 1
  }
}

$saveDeadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $saveDeadline) {
  if (Office-Is-Up) { break }
  Start-Sleep -Seconds 3
}
Write-Host ("SHOT_OFFICE_OPEN: {0}" -f (Office-Is-Up))
Show-Logs 12

# ٣) شباك المكتب: نستنى العنوان الحقيقي (الشاشة الافتتاحية «جاري تشغيل
# سيرفر المكتب» بتظهر قبل ما الواجهة تحمّل، ولقطتها بتطلع سبلايش مش شاشة).
$main = [IntPtr]::Zero
$readyDeadline = (Get-Date).AddSeconds(150)
while ((Get-Date) -lt $readyDeadline) {
  foreach ($w in (Windows-Of $proc.Id)) {
    if ([Win]::Title($w) -like '*إدارة مكتب*') { $main = $w }
  }
  if ($main -ne [IntPtr]::Zero) { break }
  Start-Sleep -Seconds 3
}
if ($main -eq [IntPtr]::Zero) {
  $best = 0
  foreach ($w in (Windows-Of $proc.Id)) {
    $r = New-Object Win+RECT
    [Win]::GetWindowRect($w, [ref]$r) | Out-Null
    $area = ($r.Right - $r.Left) * ($r.Bottom - $r.Top)
    if ($area -gt $best) { $best = $area; $main = $w }
  }
}
if ($main -eq [IntPtr]::Zero) { Write-Error 'مفيش شباك للمكتب'; exit 1 }
Write-Host ("SHOT_MAIN_WINDOW: " + [Win]::Title($main))
# النافذة بتفتح مكبّرة، والمكبّر ما بيتغيّرش مقاسه — بنفك التكبير الأول.
[Win]::ShowWindow($main, 9) | Out-Null
# ترحيل التخزين: العنوان بيقول عدد المفاتيح اللي وصلت للأصل الجديد والمفتاح
# التجريبي. بعد ما نسجّله بنرجّع عنوان النافذة الحقيقي عشان اللقطات تبقى نظيفة.
Start-Sleep -Seconds 8
$storageTitle = [Win]::Title($main)
Write-Host ("STORAGE_CHECK_TITLE: " + $storageTitle)
if ($storageTitle -like 'STORAGE_CHECK*' -or $storageTitle -like 'DIAG*') {
  [Win]::SetWindowTextW($main, 'Legal AI Pro — إدارة مكاتب المحاماة 0.0.1') | Out-Null
  Start-Sleep -Seconds 2
}
Start-Sleep -Milliseconds 800

$displayOk = Try-SetDisplay 1366 768
$screenW = [Win]::GetSystemMetrics(0)
$screenH = [Win]::GetSystemMetrics(1)
Write-Host ("DISPLAY_NOW {0}x{1}" -f $screenW, $screenH)

# لو الشاشة 1366×768 الشباك ياخدها كاملة. غير كده بنستخدم الشاشة زي ما هي
# (الشريط لازم يبقى ظاهر عشان الضغطات توصله) وبنسمّي المقاس الناتج صريح.
if ($displayOk -and $screenW -ge 1366 -and $screenH -ge 768) {
  $reqW = 1366
  $reqH = 768
} else {
  $reqW = $screenW
  $reqH = [Math]::Max(600, $screenH - 30)
}
Write-Host ("SHOT_REQUEST {0}x{1}" -f $reqW, $reqH)
[Win]::SetWindowPos($main, [IntPtr]::Zero, 0, 0, $reqW, $reqH, 0x0040) | Out-Null
[Win]::SetForegroundWindow($main) | Out-Null
Start-Sleep -Seconds 6
$r = New-Object Win+RECT
[Win]::GetWindowRect($main, [ref]$r) | Out-Null
Write-Host ("SHOT_WINDOW: {0}x{1}" -f ($r.Right - $r.Left), ($r.Bottom - $r.Top))

# ٤) الشاشات: الرئيسية، ثم الشريط السفلي (RTL: الرئيسية يمين… المزيد شمال).
Shot $main '01-home.png'
ClickIn $main 0.653 0.94
Start-Sleep -Seconds 2
Shot $main '02-cases.png'
ClickIn $main 0.193 0.94
Start-Sleep -Seconds 2
Shot $main '03-judicial-ai.png'
# آخر الصفحة: دليل إن آخر زرار في الذكاء القضائي بيقف فوق الشريط مش تحته.
ScrollDown $main 16
Shot $main '03b-judicial-ai-bottom.png'
ClickIn $main 0.758 0.94
Start-Sleep -Seconds 2
Shot $main '04-clients.png'
# ٥ب) باقي الأقسام — لقطة لكل قسم من جوه البرنامج وهو فاضي.
ClickIn $main 0.60 0.94
Start-Sleep -Seconds 2
Shot $main '10-roll.png'
ClickIn $main 0.49 0.94
Start-Sleep -Seconds 2
Shot $main '11-finance.png'
ClickIn $main 0.389 0.94
Start-Sleep -Seconds 2
Shot $main '12-review.png'
# الإعدادات من شيت «المزيد».
ClickIn $main 0.056 0.94
Start-Sleep -Seconds 2
ClickIn $main 0.895 0.721
Start-Sleep -Seconds 3
Shot $main '13-settings.png'
# آخر شاشة الإعدادات: كارت «عن البرنامج» (الاسم + النسخة + سطر المصمم) —
# ده اللي بيتأكد إن الاسم الجديد ظاهر جوه البرنامج مش بس على العنوان.
ScrollDown $main 24
Start-Sleep -Seconds 2
Shot $main '13b-about.png'

# ٦) النسخ الاحتياطي: «المزيد» ثم عنصر «النسخ الاحتياطي» في الشيت.
ClickIn $main 0.056 0.94
Start-Sleep -Seconds 2
Shot $main '06-more-sheet.png'
ClickIn $main 0.895 0.788
Start-Sleep -Seconds 3
Shot $main '07-backup.png'

# ٧) قياس أوامر التطبيق (مش المتصفح بس): «اختار مجلد النسخة السريعة»
# بينادي pick_backup_folder، و«فتح المجلد» بينادي open_external. الكارت
# بيعرض نص الخطأ في <p role="status"> لو النداء اترفض، فالصورة بتبقى القياس.
function Titles-Of { param($procId) @(Windows-Of $procId | ForEach-Object { [Win]::Title($_) } | Where-Object { $_ }) }

# ملاحظة: ما بنصوّرش والرسالة (مربع اختيار المجلد) مفتوحة — PrintWindow على
# شباك صاحبه واقف في حلقة modal بيعلّق السكربت للأبد. بنسجّل العنوان، نقفل،
# وبعدها نصوّر النتيجة.
ClickIn $main 0.756 0.4206
Start-Sleep -Seconds 4
Write-Host ("MEASURE_PICK_WINDOWS: " + ((Titles-Of $proc.Id) -join ' | '))
# لو فتح مربع حوار ويندوز (يعني الأمر اشتغل) بنقفله بـEscape عشان نكمل.
foreach ($w in (Windows-Of $proc.Id)) {
  $t = [Win]::Title($w)
  if ($w -ne $main -and $t -and $t -notlike '*إدارة مكتب*') {
    Write-Host ("MEASURE_DIALOG: " + $t)
    [Win]::SetForegroundWindow($w) | Out-Null
    Start-Sleep -Milliseconds 500
    [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
    Start-Sleep -Milliseconds 800
  }
}
Shot $main '08-backup-pick.png'
Shot $main '08b-after-pick.png'

ClickIn $main 0.29 0.4206
Start-Sleep -Seconds 4
Shot $main '09-open-folder.png'
Write-Host ("MEASURE_OPENFOLDER_WINDOWS: " + ((Titles-Of $proc.Id) -join ' | '))

# ٧) المتصفح الحكومي آخر حاجة (الـchild webview بيغطي اللوحة فيمنع الضغطات اللي بعده).
ClickIn $main 0.284 0.94
Start-Sleep -Seconds 12
Shot $main '05-gov-browser.png'
# إثبات إن المتصفح المدمج بيرسم محتوى حقيقي: بنكتب عنوان بنتحكم فيه
# (صفحة الهب نفسها) في شريط العنوان ونصوّر. صفحة حكومية ممكن تفشل من شبكة
# الرانر لأسباب مش بتاعتنا؛ الصفحة دي بتعتمد علينا بس.
ClickIn $main 0.49 0.373
Start-Sleep -Milliseconds 800
[System.Windows.Forms.SendKeys]::SendWait('^a')
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait('http://localhost:45999/')
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
Start-Sleep -Seconds 8
Shot $main '05c-embed-local-page.png'
Write-Host ("EMBED_LOCAL_SHOT: 05c-embed-local-page.png")

# لو البوابة اتفتحت في نافذة منفصلة (مسار window.open بعد رفض الـACL)
# بنصوّر النافذة دي كمان — هي دليل إن البوابة فتحت صفحة حقيقية.
$govWin = [IntPtr]::Zero
foreach ($w in (Windows-Of $proc.Id)) {
  $t = [Win]::Title($w)
  if ($w -ne $main -and $t -and $t -notlike '*إدارة مكتب*') {
    $rr = New-Object Win+RECT
    [Win]::GetWindowRect($w, [ref]$rr) | Out-Null
    if (($rr.Right - $rr.Left) -gt 300 -and ($rr.Bottom - $rr.Top) -gt 300) { $govWin = $w; Write-Host ("GOV_WINDOW: " + $t) }
  }
}
if ($govWin -ne [IntPtr]::Zero) {
  [Win]::SetForegroundWindow($govWin) | Out-Null
  Start-Sleep -Seconds 3
  Shot $govWin '05b-gov-window.png'
}

# ٥) قياس: هل أوامر التطبيق التانية مرفوضة كمان؟ بنضغط «فتح في نافذة
# منفصلة» في شاشة المتصفح — ده بينادي open_gov_window. لو ظهرت رسالة ACL
# في اللقطة يبقى كل الأوامر مرفوضة، مش المتصفح بس.
ClickIn $main 0.885 0.515
Start-Sleep -Seconds 4
Shot $main '05b-open-separate.png'


# ٦) سطر hub.log لأول gov_embed_open (أو NONE بصراحة).
$govHit = $null
foreach ($f in @($hubLog, $rootLog)) {
  if ((Test-Path $f) -and -not $govHit) {
    $govHit = Select-String -Path $f -Pattern 'gov embed open' | Select-Object -First 1
  }
}
if ($govHit) { Write-Host ("HUB_LOG_GOV_EMBED_OPEN: " + $govHit.Line) }
else {
  Write-Host 'HUB_LOG_GOV_EMBED_OPEN: NONE'
  Show-Logs 20
}
Write-Host 'APP_STDERR_BEGIN'
if (Test-Path $stderr) { Get-Content $stderr -Tail 40 | ForEach-Object { Write-Host ("STDERR: " + $_) } } else { Write-Host 'STDERR: (none)' }
Write-Host 'APP_STDERR_END'
Write-Host ("SHOT_SAVED: {0}" -f ((Get-ChildItem $shots).Name -join ', '))
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
