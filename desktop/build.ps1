<#
  Builds the WIN68 HE desktop app into desktop\dist\WIN68HE\ :
    WIN68HE.exe, WebView2Loader.dll, ui\ (the configurator)

  .\build.ps1         # web UI build + native host + package
  .\build.ps1 -Run    # start the app afterwards

  Needs: Node (for the web UI), llvm-mingw under C:\tools, and the WebView2 SDK under C:\tools\webview2.
#>
param([switch]$Run)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$repo = Split-Path $root -Parent
$tools = "C:\tools"
$llvm = Get-ChildItem $tools -Directory -Filter "llvm-mingw-*" | Select-Object -First 1
if (-not $llvm) { throw "llvm-mingw not found in $tools" }
$env:PATH = "$($llvm.FullName)\bin;$repo\.toolchain\node;$env:PATH"
$wv2 = "$tools\webview2\build\native"
$dist = "$root\dist\WIN68HE"
$obj = "$root\build"

# 1. Web UI
Push-Location "$repo\webui"
try {
    if (-not (Test-Path "node_modules")) { npm ci; if ($LASTEXITCODE) { throw "npm ci failed" } }
    npm run build; if ($LASTEXITCODE) { throw "web UI build failed" }
} finally { Pop-Location }

# 2. Native host
New-Item -ItemType Directory -Force $dist, $obj | Out-Null
$cxx = @("-std=c++20", "-O2", "-municode", "-mwindows", "-static", "-Wall", "-Wno-unused-function", "-Wno-unknown-pragmas",
         "-I$wv2\include", "-DUNICODE", "-D_UNICODE", "-DWIN32_LEAN_AND_MEAN", "-DNOMINMAX", "-D_WIN32_WINNT=0x0A00", "-DWINVER=0x0A00")
$libs = @("-lole32", "-loleaut32", "-luuid", "-lshell32", "-luser32", "-lgdi32", "-ladvapi32", "-lsetupapi", "-lhid", "-ldwmapi")
clang++ @cxx "$root\src\main.cpp" "$root\src\hid.cpp" -o "$dist\WIN68HE.exe" @libs
if ($LASTEXITCODE) { throw "compile failed" }

# 3. Runtime pieces
Copy-Item "$wv2\x64\WebView2Loader.dll" $dist -Force
robocopy "$repo\webui\dist" "$dist\ui" /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying the UI failed" }

Write-Host "Built $dist\WIN68HE.exe"
if ($Run) { Start-Process "$dist\WIN68HE.exe" }
