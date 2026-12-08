param(
  [ValidateSet('install','start','doctor','bind','software')][string]$Action = 'install',
  [switch]$NoApps, [switch]$NoOpen
)
$ErrorActionPreference = 'Stop'
# 兼容同时存在大小写重复代理变量的环境，否则 Start-Process 会因重复键失败。
foreach ($ProxyName in @('HTTP_PROXY','HTTPS_PROXY','NO_PROXY')) {
  $ProxyLower = $ProxyName.ToLowerInvariant()
  $ProxyValue = [Environment]::GetEnvironmentVariable($ProxyName)
  if (-not $ProxyValue) { $ProxyValue = [Environment]::GetEnvironmentVariable($ProxyLower) }
  [Environment]::SetEnvironmentVariable($ProxyLower, $null)
  [Environment]::SetEnvironmentVariable($ProxyLower, $null)
  if ($ProxyValue) { [Environment]::SetEnvironmentVariable($ProxyName, $ProxyValue) }
}
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Runtime = Join-Path $Root '.runtime'
$State = Join-Path $Root '.local'
$Assets = Join-Path $Root '安装资源'
$Node = Join-Path $Runtime 'node\node.exe'
$Version = '24.15.0'
# 本机为 Windows 10 22H2 (build 19045)，已实测核心功能可用；放宽系统版本门槛，保留架构校验。
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or [Environment]::OSVersion.Version.Build -lt 19045 -or
    $env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') {
  throw '此发布包适用于 Windows 10 22H2 及以上 Intel/AMD x64。'
}
$env:PATH = (Join-Path $Runtime 'node') + ';' + $env:PATH
Set-Location -LiteralPath $Root

function Invoke-Checked([string]$Exe,[string[]]$Arguments) {
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "命令失败（退出码 $LASTEXITCODE）。" }
}

function Install-Core {
  New-Item -ItemType Directory -Path $Runtime,$State -Force | Out-Null
  if (-not (Test-Path -LiteralPath $Node) -or ((& $Node --version) -ne "v$Version")) {
    $Name = "node-v$Version-win-x64.zip"
    $Zip = Join-Path $Assets $Name
    $Line = Get-Content -LiteralPath (Join-Path $Assets 'SHASUMS256.txt') | Where-Object { $_.EndsWith('  ' + $Name) }
    $Actual = (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash
    if (@($Line).Count -ne 1 -or $Actual -ine ($Line -split '\s+')[0]) { throw 'Node.js 文件校验失败。' }
    $Temp = Join-Path $Runtime ('extract-' + [guid]::NewGuid())
    Expand-Archive -LiteralPath $Zip -DestinationPath $Temp
    $Current = Join-Path $Runtime 'node'
    if (Test-Path -LiteralPath $Current) { Move-Item -LiteralPath $Current -Destination (Join-Path $Runtime ('node-before-' + [guid]::NewGuid())) }
    Move-Item -LiteralPath (Join-Path $Temp "node-v$Version-win-x64") -Destination $Current
    Remove-Item -LiteralPath $Temp
  }
  Invoke-Checked $Node @((Join-Path $Runtime 'node\node_modules\npm\bin\npm-cli.js'),'ci','--offline','--cache',
    (Join-Path $Assets 'npm-cache'),'--ignore-scripts','--no-audit','--no-fund','--registry','https://registry.npmjs.org/')
  Invoke-Checked $Node @('src/windows-init.mjs')
}

function Install-Skills {
  $Backup = Join-Path $State ('windows-skills-' + (Get-Date -Format yyyyMMddHHmmss) + '-' + [guid]::NewGuid().ToString().Substring(0,8))
  foreach ($HostName in @('.codebuddy','.workbuddy')) {
    $Target = Join-Path $env:USERPROFILE "$HostName\skills"
    New-Item -ItemType Directory -Path $Target -Force | Out-Null
    $Skills = @(Get-ChildItem -LiteralPath (Join-Path $Root 'workbuddy\skills') -Directory)
    $Ego = Join-Path $env:USERPROFILE '.agents\skills\ego-browser'
    if ((Test-Path -LiteralPath (Join-Path $Ego 'SKILL.md')) -and -not (Test-Path -LiteralPath (Join-Path $Target 'ego-browser'))) {
      $Skills += Get-Item -LiteralPath $Ego
    }
    foreach ($Skill in $Skills) {
      $Destination = Join-Path $Target $Skill.Name
      $Installed = Join-Path $Destination 'SKILL.md'
      $Checksum = (Get-FileHash -LiteralPath (Join-Path $Skill.FullName 'SKILL.md')).Hash
      if (Test-Path -LiteralPath $Destination) {
        if ((Test-Path -LiteralPath $Installed) -and (Get-FileHash -LiteralPath $Installed).Hash -eq $Checksum) { continue }
        $Previous = Join-Path $Backup $HostName
        New-Item -ItemType Directory -Path $Previous -Force | Out-Null
        Move-Item -LiteralPath $Destination -Destination (Join-Path $Previous $Skill.Name)
      }
      Copy-Item -LiteralPath $Skill.FullName -Destination $Destination -Recurse
    }
  }
  if (Test-Path -LiteralPath $Backup) { Write-Host "原有技能备份：$Backup" }
}

function Install-SignedApp([string]$Name,[string]$Url,[string]$Publisher) {
  $Downloads = Join-Path $Runtime 'downloads'
  New-Item -ItemType Directory -Path $Downloads -Force | Out-Null
  $Installer = Join-Path $Downloads ("$Name-setup.exe")
  Write-Host "正在从官方下载 $Name。"
  Invoke-WebRequest -Uri $Url -OutFile $Installer -UseBasicParsing
  $Signature = Get-AuthenticodeSignature -LiteralPath $Installer
  if ($Signature.Status -ne 'Valid' -or $Signature.SignerCertificate.Subject -notmatch $Publisher) {
    throw "$Name 安装程序签名核验失败。"
  }
  $Run = Start-Process -FilePath $Installer -Wait -PassThru
  if ($Run.ExitCode -notin @(0,3010)) { throw "$Name 安装未完成。" }
}

function Install-Apps {
  $EgoHome = Join-Path $env:ProgramFiles 'Citro Labs\ego lite'
  if (-not (Get-Command 'ego-browser.exe' -ErrorAction SilentlyContinue) -and -not (Test-Path -LiteralPath $EgoHome)) {
    try { Install-SignedApp 'ego-lite' 'https://cdn.ego.app/setup/windows/x64/egoliteSetup-Y7MbxKIuhzFB.exe' 'Citro' }
    catch { Write-Warning ($_.Exception.Message + ' 可在软件下载页补装 ego(lite)。') }
  }
  $WorkBuddy = @((Join-Path $env:LOCALAPPDATA 'Programs\WorkBuddy\WorkBuddy.exe'),
    (Join-Path $env:ProgramFiles 'WorkBuddy\WorkBuddy.exe')) | Where-Object { Test-Path -LiteralPath $_ }
  if (-not $WorkBuddy) {
    try { Install-SignedApp 'WorkBuddy' 'https://download.codebuddy.cn/workbuddy/saas/win32-x64-user/WorkBuddy-win32-x64-user-5.12.3.45538627-ecf7b820.exe' 'Tencent' }
    catch { Write-Warning ($_.Exception.Message + ' 可在软件下载页补装 WorkBuddy。') }
  }
  $Chrome = @((Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe')) | Where-Object { Test-Path -LiteralPath $_ }
  if (-not $Chrome -and (Get-Command 'winget.exe' -ErrorAction SilentlyContinue)) {
    & winget.exe install --id Google.Chrome -e --source winget --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Chrome 可在软件下载页补装。' }
  }
}

function Start-Panel {
  $Port = 4317
  if ($env:LISTING_PANEL_PORT -and (-not [int]::TryParse($env:LISTING_PANEL_PORT,[ref]$Port) -or $Port -lt 1 -or $Port -gt 65535)) { throw '本机端口无效。' }
  $env:LISTING_PANEL_PORT = [string]$Port
  $Address = "http://127.0.0.1:$Port"
  $Script = Join-Path $Root 'src\dashboard.mjs'
  $PidFile = Join-Path $State ("dashboard-$Port.pid")
  $Process = $null
  if (Test-Path -LiteralPath $PidFile) {
    $Id = 0
    if ([int]::TryParse((Get-Content -LiteralPath $PidFile -Raw).Trim(),[ref]$Id) -and $Id -gt 0) {
      $Running = Get-CimInstance Win32_Process -Filter "ProcessId=$Id"
      if ($Running -and $Running.ExecutablePath -ieq $Node -and $Running.CommandLine -like "*$Script*") {
        $Process = Get-Process -Id $Id -ErrorAction SilentlyContinue
      }
    }
  }
  if (-not $Process) {
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw '端口已占用，可用 LISTING_PANEL_PORT 指定其他端口。' }
    $Options = @{ FilePath=$Node; ArgumentList=('"'+$Script+'"'); WorkingDirectory=$Root; WindowStyle='Hidden'; PassThru=$true;
      RedirectStandardOutput=(Join-Path $State 'dashboard.log'); RedirectStandardError=(Join-Path $State 'dashboard-error.log') }
    $Process = Start-Process @Options
    $Process.Id | Set-Content -LiteralPath $PidFile
  }
  for ($Index=0; $Index -lt 30; $Index++) {
    try {
      Invoke-RestMethod -Uri "$Address/api/status" -TimeoutSec 1 | Out-Null
      Write-Host "工作台已启动 $Address"
      if (-not $NoOpen) { Start-Process $Address }
      return
    } catch { if ($Process.HasExited) { break }; Start-Sleep -Milliseconds 250 }
  }
  throw '启动失败，请检查 .local\dashboard-error.log。'
}

switch ($Action) {
  'install' { Install-Core; if (-not $NoApps) { Install-Apps }; Install-Skills; Write-Host '安装完成。请运行 02-Start.cmd。' }
  'software' { Install-Apps }
  default {
    if (-not (Test-Path -LiteralPath $Node)) { throw '请先运行 01-Install.cmd。' }
    if ($Action -eq 'start') { Start-Panel }
    if ($Action -eq 'doctor') { Invoke-Checked $Node @('src/agent-cli.mjs','doctor','--agent','local') }
    if ($Action -eq 'bind') { Invoke-Checked $Node @('src/setup-platform.mjs') }
  }
}
