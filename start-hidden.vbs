' Phone Dock companion - starts in the background with no console window.
' Used by the Windows Startup shortcut. Log: %USERPROFILE%\.phonedock\companion.log
' To stop it: Task Manager > Details > end the node.exe running phonedock (or reboot).
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = here & "\desktop"
logFile = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.phonedock\companion.log"
node = "C:\Program Files\nodejs\node.exe"
If Not fso.FileExists(node) Then node = "node"
sh.Run "cmd /c """"" & node & """ bin\phonedock.js --no-open > """ & logFile & """ 2>&1""", 0, False
