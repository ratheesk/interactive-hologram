# Portable hologram server: serves the app folder on http://localhost with
# Windows' built-in .NET HttpListener, so no Node is needed. The tracker and
# the hologram talk to each other inside the browser (BroadcastChannel).
param([int]$Port = 8080, [switch]$NoBrowser)

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'app'))
if (-not $root.EndsWith('\')) { $root += '\' }

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
  '.mjs' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.json' = 'application/json'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'
  '.jpg' = 'image/jpeg'; '.wasm' = 'application/wasm'; '.glb' = 'model/gltf-binary'
  '.txt' = 'text/plain; charset=utf-8'; '.md' = 'text/plain; charset=utf-8'
}
$routes = @{ '/' = '/index.html'; '/tracker' = '/tracker.html'; '/control' = '/control.html' }

# First free port from $Port up.
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    $l.Start()
    $listener = $l; $Port = $p; break
  } catch { }
}
if (-not $listener) { Write-Host "No free port between $Port and $($Port + 19)."; exit 1 }

$base = "http://localhost:$Port"
Write-Host ''
Write-Host '  HOLO//TRACK portable server' -ForegroundColor Cyan
Write-Host ''
Write-Host "  Tracker:   $base/tracker"
Write-Host "  Hologram:  $base   (move it to the monitor: gear icon -> Big screen)"
Write-Host ''
Write-Host '  Keep this window open. Close it (or press Ctrl+C) to stop.'
Write-Host ''

# Open the tracker and the hologram in Chrome (fallback: default browser).
function Open-Page($url, [switch]$NewWindow) {
  $argList = if ($NewWindow) { @('--new-window', $url) } else { @($url) }
  try { Start-Process chrome -ArgumentList $argList -ErrorAction Stop }
  catch { Start-Process $url }
}
if (-not $NoBrowser) {
  Open-Page "$base/tracker"
  Start-Sleep -Milliseconds 800
  Open-Page "$base/" -NewWindow
}

try {
  while ($listener.IsListening) {
    $task = $listener.GetContextAsync()
    while (-not $task.AsyncWaitHandle.WaitOne(500)) { }  # lets Ctrl+C through
    $ctx = $task.GetAwaiter().GetResult()
    $res = $ctx.Response
    try {
      $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
      if ($routes.ContainsKey($path)) { $path = $routes[$path] }
      $file = [IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
      if ($file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $file -PathType Leaf)) {
        $bytes = [IO.File]::ReadAllBytes($file)
        $type = $mime[[IO.Path]::GetExtension($file).ToLower()]
        $res.ContentType = if ($type) { $type } else { 'application/octet-stream' }
        $res.Headers['Cache-Control'] = 'no-cache'
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $res.StatusCode = 404
      }
    } catch {
      # Browser cancelled the request; nothing to do.
    } finally {
      try { $res.Close() } catch { }
    }
  }
} finally {
  $listener.Stop()
}
