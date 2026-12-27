[Setup]
AppId=org.multiwork.desktop
AppName=MultiWork
AppVersion=0.14.0-alpha.1
AppPublisher=MultiWork
AppPublisherURL=https://github.com/hxmsuper/MultiWork
DefaultDirName={localappdata}\Programs\MultiWork
DefaultGroupName=MultiWork
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\artifacts
OutputBaseFilename=MultiWork-Windows-x64-Setup
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=yes
UninstallDisplayIcon={app}\MultiWork.exe
CloseApplications=no

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "..\artifacts\win-x64\*.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\artifacts\win-x64\desktop.cjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\artifacts\win-x64\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\artifacts\win-x64\*NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\artifacts\win-x64\apps\web\index.html"; DestDir: "{app}\apps\web"; Flags: ignoreversion
Source: "..\artifacts\win-x64\dist\main.*"; DestDir: "{app}\dist"; Flags: ignoreversion

[Icons]
Name: "{group}\MultiWork"; Filename: "{app}\MultiWork.exe"; Parameters: "--gui"
Name: "{autodesktop}\MultiWork"; Filename: "{app}\MultiWork.exe"; Parameters: "--gui"; Tasks: desktopicon

[Run]
Filename: "{app}\MultiWork.exe"; Parameters: "--gui"; Description: "{cm:LaunchProgram,MultiWork}"; Flags: nowait postinstall skipifsilent
