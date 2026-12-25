; إصلاح M-1.1.10: التثبيت لازم يقفل أي نسخة شغالة قبل ما يكتب حرف.
; السبب: المستخدم قفل النافذة (اللي بتخفي في التري) وnode.exe فضل شغال، فالتثبيت
; وقف على «Error opening file for writing» وسمح له يتجاهل الملف — فطلع تثبيت ناقص
; وخدمة المكتب ما قامتش.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "إغلاق أي نسخة شغالة من البرنامج…"

  ; البرنامج نفسه
  nsExec::Exec 'taskkill /F /IM "Legal AI Pro T.exe"'
  Pop $0

  ; خدمة المكتب: node.exe اللي مساره جوّه مجلد التثبيت بس — مش أي node تاني على الجهاز
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name=''node.exe''\" | Where-Object { $$_.ExecutablePath -like ''$INSTDIR*'' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
  Pop $0

  ; مهلة قصيرة عشان الويندوز يحرّر مقابض الملفات
  Sleep 1500

  ; تحقق: ملف الخدمة لازم يكون قابل للكتابة قبل ما نكمل
  ClearErrors
  FileOpen $9 "$INSTDIR\node.exe" a
  IfErrors 0 +2
    Goto laip_check_locked
  FileClose $9
  Goto laip_check_done

  laip_check_locked:
    ; مين ماسك الملف؟ بنجيب أسماء العمليات اللي مسارها جوّه مجلد التثبيت
    nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -like ''$INSTDIR*'' } | Select-Object -ExpandProperty Name -Unique"'
    Pop $0
    Pop $1
    StrCmp $1 "" 0 +2
      StrCpy $1 "عملية مجهولة"
    MessageBox MB_ICONSTOP|MB_RETRYCANCEL "ملف الخدمة لسه مقفول:$\r$\n$INSTDIR\node.exe$\r$\n$\r$\nالعمليات اللي ماسكة الملف:$\r$\n$1$\r$\n$\r$\nاقفلها (Task Manager ← إنهاء العملية) وبعدين دوس «أعد المحاولة»." IDRETRY laip_retry
    Abort
  laip_retry:
    nsExec::Exec 'taskkill /F /IM "Legal AI Pro T.exe"'
    Pop $0
    nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name=''node.exe''\" | Where-Object { $$_.ExecutablePath -like ''$INSTDIR*'' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
    Pop $0
    Sleep 1500
    Goto laip_check_locked

  laip_check_done:
  DetailPrint "كل الملفات حرة — بنكتب التثبيت الكامل."

  ; ── تثبيت نضيف (قرار المستخدم: بيانات النسخة القديمة مش عايزها) ──
  ; الترتيب مهم: نقل البيانات الأول (احتياطي، مش مسح)، وبعدها مسح مجلد البرنامج.
  ; لو النقل فشل، بنكمل من غير مسح البيانات — أحسن من مسح مفيش رجعة فيه.
  DetailPrint "نقل بيانات النسخة القديمة لمجلد احتياطي…"
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "(Get-Date).ToString(''yyyyMMdd-HHmm'')"'
  Pop $0
  Pop $1
  StrCmp $1 "" 0 +2
    StrCpy $1 "old"

  IfFileExists "$APPDATA\LegalAIPro-Offices\*.*" 0 laip_no_data
    IfFileExists "$APPDATA\LegalAIPro-Offices-backup-$1" 0 +2
      StrCpy $1 "$1-2"
    Rename "$APPDATA\LegalAIPro-Offices" "$APPDATA\LegalAIPro-Offices-backup-$1"
    IfErrors laip_data_keep laip_data_moved
  laip_data_moved:
    DetailPrint "البيانات القديمة اتنقلت لـ $APPDATA\LegalAIPro-Offices-backup-$1"
    Goto laip_no_data
  laip_data_keep:
    DetailPrint "تحذير: مقدرناش ننقل مجلد البيانات — مش بنمسحه."
  laip_no_data:

  DetailPrint "مسح مجلد البرنامج القديم…"
  RMDir /r "$INSTDIR"
  IfErrors 0 +2
    DetailPrint "تحذير: بعض ملفات البرنامج القديم ما اتمسحتش — التثبيت هيكتب فوقها."
!macroend
