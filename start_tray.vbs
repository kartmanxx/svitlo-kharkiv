Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1Path = fso.BuildPath(rootDir, "windows_tray\svitlo_tray.ps1")
cmd = "powershell.exe -STA -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & ps1Path & """"
shell.Run cmd, 0, False
