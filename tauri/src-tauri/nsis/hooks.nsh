; إصلاح M-1.1.10: التثبيت لازم يقفل أي نسخة شغالة قبل ما يكتب حرف.
; السبب: المستخدم قفل النافذة (اللي بتخفي في التري) وnode.exe فضل شغال، فالتثبيت
; وقف على «Error opening file for writing» وسمح له يتجاهل الملف — فطلع تثبيت ناقص
; وخدمة المكتب ما قامتش.
;
; 0.0.1 (Legal AI Pro): الاسم الظاهر بقى Legal AI Pro ومجلد التثبيت بقى
; %LOCALAPPDATA%\Legal AI Pro. الأسماء القديمة اللي على أجهزة الناس:
; Mohamoun (1.1.21 → 1.1.23) وLegal AI Pro T (قبل كده). التثبيت الجديد بيقفل
; النسخ الثلاثة، وبيشيل مجلد البرنامج القديم وسطر إلغاء التثبيت بتاعه من
; «البرامج والميزات» — فما يبقاش فيه برنامجين على الجهاز بنفس الشغل.
;
; اللي ما بنلمسوش خالص: بيانات المكتب %APPDATA%\LegalAIPro-Offices وموديل الذكاء
; %LOCALAPPDATA%\LegalAIPro-AI. النسخة القديمة كانت بتنقل مجلد البيانات لمجلد
; احتياطي وقت كل تثبيت — ده اتشال، لأن التحديث لازم يفتح على نفس المكتب بنفس البيانات.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "إغلاق أي نسخة شغالة من البرنامج…"

  ; البرنامج الجديد
  nsExec::Exec 'taskkill /F /IM "Legal AI Pro.exe"'
  Pop $0

  ; الأسماء القديمة (Mohamoun من 1.1.21، وLegal AI Pro T قبلها)
  nsExec::Exec 'taskkill /F /IM "Mohamoun.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /IM "Legal AI Pro T.exe"'
  Pop $0

  ; خدمة المكتب: node.exe اللي مساره جوّه مجلد التثبيت بس — مش أي node تاني على الجهاز
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name=''node.exe''\" | Where-Object { $$_.ExecutablePath -like ''$INSTDIR*'' -or $$_.ExecutablePath -like ''*Legal AI Pro T*'' -or $$_.ExecutablePath -like ''*Mohamoun*'' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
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
    nsExec::Exec 'taskkill /F /IM "Legal AI Pro.exe"'
    Pop $0
    nsExec::Exec 'taskkill /F /IM "Mohamoun.exe"'
    Pop $0
    nsExec::Exec 'taskkill /F /IM "Legal AI Pro T.exe"'
    Pop $0
    nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name=''node.exe''\" | Where-Object { $$_.ExecutablePath -like ''$INSTDIR*'' -or $$_.ExecutablePath -like ''*Legal AI Pro T*'' -or $$_.ExecutablePath -like ''*Mohamoun*'' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
    Pop $0
    Sleep 1500
    Goto laip_check_locked

  laip_check_done:
  DetailPrint "كل الملفات حرة — بنكتب التثبيت الكامل."

  ; ── إزالة تثبيت النسخ القديمة بالاسم القديم (البرنامج بس، مش البيانات) ──
  ; 'Legal AI Pro T*' ما بيلقطش 'Legal AI Pro' الجديد (محتاج حرف T بعد مسافة).
  ; 'Mohamoun*' ما بيلقطش الجديد خالص.
  DetailPrint "إزالة تثبيت النسخ القديمة (Mohamoun / Legal AI Pro T)…"
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem ''HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'',''HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall'',''HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'' -ErrorAction SilentlyContinue | ForEach-Object { $$p = Get-ItemProperty $$_.PSPath -ErrorAction SilentlyContinue; if ($$p.DisplayName -like ''Legal AI Pro T*'' -or $$p.DisplayName -like ''Mohamoun*'') { $$loc = [string]$$p.InstallLocation; if ($$loc -and (Test-Path -LiteralPath $$loc)) { Remove-Item -LiteralPath $$loc -Recurse -Force -ErrorAction SilentlyContinue }; Remove-Item -LiteralPath $$_.PSPath -Recurse -Force -ErrorAction SilentlyContinue; Write-Output (''removed '' + $$p.DisplayName) } }"'
  Pop $0
  Pop $1
  StrCmp $1 "" 0 +2
    StrCpy $1 "مفيش تثبيت قديم"
  DetailPrint "النسخ القديمة: $1"

  ; شبكة أمان: لو مفتاح الإلغاء مش موجود أو المجلد فضل، بنشيله بالمسار المعروف
  IfFileExists "$LOCALAPPDATA\Legal AI Pro T\*.*" 0 laip_old_gone_t
    RMDir /r "$LOCALAPPDATA\Legal AI Pro T"
  laip_old_gone_t:
  IfFileExists "$LOCALAPPDATA\Mohamoun\*.*" 0 laip_old_gone_m
    RMDir /r "$LOCALAPPDATA\Mohamoun"
  laip_old_gone_m:

  DetailPrint "مسح مجلد البرنامج القديم…"
  RMDir /r "$INSTDIR"
  IfErrors 0 +2
    DetailPrint "تحذير: بعض ملفات البرنامج القديم ما اتمسحتش — التثبيت هيكتب فوقها."
!macroend
