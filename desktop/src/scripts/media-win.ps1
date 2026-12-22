# Phone Dock - Windows media helper.
# Reads the current media session from Windows (GlobalSystemMediaTransportControls)
# and prints one JSON line per change. Reads commands from stdin, one per line:
#   playpause | next | prev | stop | key:<name>   (name: volup, voldown, mute, playpause, next, prev)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PdKeys {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Tap(byte vk) { keybd_event(vk, 0, 1, UIntPtr.Zero); keybd_event(vk, 0, 3, UIntPtr.Zero); }
}
"@

$keys = @{ volup = 0xAF; voldown = 0xAE; mute = 0xAD; next = 0xB0; prev = 0xB1; stop = 0xB2; playpause = 0xB3 }

$haveWinRt = $true
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function Await($op, [Type]$type) {
    $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
    $null = $t.Wait(3000)
    return $t.Result
  }
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
  $mgr = Await ($mgrType::RequestAsync()) $mgrType
  if ($null -eq $mgr) { $haveWinRt = $false }
} catch { $haveWinRt = $false }

function Get-State {
  if (-not $haveWinRt) { return @{ available = $false; reason = 'winrt' } }
  $s = $mgr.GetCurrentSession()
  if ($null -eq $s) { return @{ available = $true; active = $false } }
  $p = Await ($s.TryGetMediaPropertiesAsync()) $propsType
  $info = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()
  $pos = 0; $len = 0
  if ($tl) { $pos = [math]::Round($tl.Position.TotalSeconds); $len = [math]::Round($tl.EndTime.TotalSeconds)
    if ($info.PlaybackStatus.ToString() -eq 'Playing' -and $tl.LastUpdatedTime) {
      $pos = [math]::Round($pos + ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalSeconds) } }
  return @{
    available = $true; active = $true
    app = $s.SourceAppUserModelId
    title = $p.Title; artist = $p.Artist; album = $p.AlbumTitle
    status = $info.PlaybackStatus.ToString().ToLower()
    position = $pos; duration = $len
  }
}

function Invoke-Cmd($cmd) {
  if ($cmd.StartsWith('key:')) { $k = $cmd.Substring(4); if ($keys.ContainsKey($k)) { [PdKeys]::Tap([byte]$keys[$k]) }; return }
  $s = $null
  if ($haveWinRt) { $s = $mgr.GetCurrentSession() }
  if ($null -eq $s) { if ($keys.ContainsKey($cmd)) { [PdKeys]::Tap([byte]$keys[$cmd]) }; return }
  switch ($cmd) {
    'playpause' { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
    'next' { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
    'prev' { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
    'stop' { $null = Await ($s.TryStopAsync()) ([bool]) }
  }
}

$last = ''
$lastEmit = [DateTime]::MinValue
# Console.In.ReadLineAsync blocks on redirected stdin in Windows PowerShell, so read via a stream (truly async).
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$pending = $reader.ReadLineAsync()
while ($true) {
  if ($pending.Wait(1000)) {
    $line = $pending.Result
    if ($null -eq $line) { break }  # parent closed stdin
    try { Invoke-Cmd $line.Trim() } catch {}
    $pending = $reader.ReadLineAsync()
    Start-Sleep -Milliseconds 150
  }
  try {
    $st = Get-State
    $json = ($st | ConvertTo-Json -Compress)
    $key = "$($st.title)|$($st.artist)|$($st.status)|$($st.app)|$($st.active)"
    $now = [DateTime]::Now
    # Position changes every second; the phone animates it, so only resend on real changes or every 5s.
    if ($key -ne $last -or ($now - $lastEmit).TotalSeconds -ge 5) {
      [Console]::Out.WriteLine($json); [Console]::Out.Flush()
      $last = $key; $lastEmit = $now
    }
  } catch {}
}
