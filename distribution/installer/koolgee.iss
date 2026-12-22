; The koolGee Windows installer. Built by scripts/build-installer.ps1, which stages a
; self-contained Python with koolGee installed in it and passes these in:
;   /DAppVersion=0.3.0  /DSourceDir=<staged app folder>  /DOutputDir=<where the .exe goes>
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\..\build\installer\app"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist"
#endif

[Setup]
; Never change AppId: it is how an installer finds an older koolGee to upgrade.
AppId={{6F2B9C4E-1D7A-4E83-9A52-0C8E3B7D41F6}
AppName=koolGee
AppVersion={#AppVersion}
AppVerName=koolGee {#AppVersion}
AppPublisher=koolGee
AppPublisherURL=https://github.com/mjbrv/jupyterlite-course
AppUpdatesURL=https://github.com/mjbrv/jupyterlite-course/releases
; Per-user install: no administrator rights needed.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\koolGee
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=koolGee-Setup-{#AppVersion}
SetupIconFile={#SourceDir}\koolgee.ico
UninstallDisplayIcon={app}\koolgee.ico
UninstallDisplayName=koolGee
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
; Closes a running koolGee before replacing its files.
CloseApplications=force
CloseApplicationsFilter=*.exe,*.dll,*.pyd
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
; An upgrade starts from a clean Python, so no files of older package versions are left behind.
Type: filesandordirs; Name: "{app}\python"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; -s: only koolGee's own packages, never the user's own Python folder (see koolgee/desktop.py).
Name: "{autoprograms}\koolGee"; Filename: "{app}\python\pythonw.exe"; Parameters: "-s -m koolgee.desktop"; WorkingDir: "{userdocs}"; IconFilename: "{app}\koolgee.ico"; AppUserModelID: "koolGee.Desktop"; Comment: "Open koolGee"
Name: "{autodesktop}\koolGee"; Filename: "{app}\python\pythonw.exe"; Parameters: "-s -m koolgee.desktop"; WorkingDir: "{userdocs}"; IconFilename: "{app}\koolgee.ico"; AppUserModelID: "koolGee.Desktop"; Comment: "Open koolGee"; Tasks: desktopicon

[Run]
Filename: "{app}\python\pythonw.exe"; Parameters: "-s -m koolgee.desktop"; Description: "{cm:LaunchProgram,koolGee}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Files Python wrote after installing (compiled caches, packages added with %pip).
Type: filesandordirs; Name: "{app}\python"
