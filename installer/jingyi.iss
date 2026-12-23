; 鲸弈 JINGYI · 围棋局势分析 桌面版 v1.2.0 Windows 安装包脚本（Inno Setup 6）
#define MyAppName "鲸弈 JINGYI"
#define MyAppVersion "1.2.0"
#define MyAppPublisher "鲸弈 JINGYI"
#define MyAppExeName "JingYi.exe"
#define MyAppUserModelId "com.jingyi.go"

[Setup]
AppId={{E3F2B8A4-91C7-4D5E-A6B0-7C2D9E4F1A83}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion} 桌面版
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\JingYi
DefaultGroupName=鲸弈 JINGYI
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\dist
OutputBaseFilename=JingYi-Setup-1.2.0
SetupIconFile=..\assets\whale-maid\whale-maid.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} {#MyAppVersion} 桌面版
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableWelcomePage=no
SetupLogging=yes
CloseApplications=yes
VersionInfoVersion=1.2.0.0
VersionInfoDescription=鲸弈 JINGYI · 围棋局势分析 桌面版 安装程序
VersionInfoProductName=鲸弈 JINGYI
VersionInfoProductVersion=1.2.0.0
VersionInfoCompany=鲸弈 JINGYI

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Additional icons:"; Flags: checkedonce

[Files]
Source: "..\build\electron_out\JingYi-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "resources\app\tools\katago\analysis.cfg,resources\app\tools\katago\logs\*,resources\app\logs\*,resources\app\mascot.css"

[Icons]
Name: "{group}\鲸弈 JINGYI"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; AppUserModelID: "{#MyAppUserModelId}"; Comment: "启动鲸弈桌面版 · 围棋局势分析"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.txt"
Name: "{group}\卸载 鲸弈 JINGYI"; Filename: "{uninstallexe}"
Name: "{autodesktop}\鲸弈 JINGYI"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; AppUserModelID: "{#MyAppUserModelId}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch 鲸弈 JINGYI (桌面版)"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\resources\app\tools\katago\logs"
Type: files; Name: "{app}\resources\app\tools\katago\analysis.cfg"
Type: filesandordirs; Name: "{app}\resources\app\logs"
Type: filesandordirs; Name: "{app}\logs"
