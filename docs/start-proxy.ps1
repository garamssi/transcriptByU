$Host.UI.RawUI.WindowTitle = 'Claude Code Proxy Server'
Set-Location (Split-Path -Parent $PSScriptRoot)
$Port = if ($env:PORT) { [int]$env:PORT } else { 3456 }

function Test-Proxy {
    try {
        (Invoke-RestMethod "http://localhost:$Port/health" -TimeoutSec 3).status -eq 'ok'
    } catch { $false }
}

if (Test-Proxy) {
    Write-Host "[OK] 프록시가 이미 실행 중입니다: http://localhost:$Port" -ForegroundColor Green
    Write-Host '     그대로 사용하시면 됩니다.'
    exit 0
}

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    $name = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    Write-Host "[오류] 다른 프로그램이 $Port 포트를 쓰고 있습니다: $name (PID $($listener.OwningProcess))" -ForegroundColor Red
    Write-Host '       그 프로그램을 종료한 뒤 다시 실행하세요.'
    exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host '[오류] Node.js 가 없습니다. https://nodejs.org 에서 LTS 를 설치한 뒤 다시 실행하세요.' -ForegroundColor Red
    exit 1
}

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
    Write-Host '[오류] Claude Code 가 없습니다. 아래 명령으로 설치한 뒤 다시 실행하세요.' -ForegroundColor Red
    Write-Host '       npm install -g @anthropic-ai/claude-code'
    exit 1
}

cmd /c 'claude auth status >nul 2>&1'
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Claude 로그인이 필요합니다. 브라우저에서 로그인해 주세요.' -ForegroundColor Yellow
    cmd /c 'claude auth login'
    if ($LASTEXITCODE -ne 0) {
        Write-Host '[오류] 로그인하지 못했습니다. 다시 실행해 주세요.' -ForegroundColor Red
        exit 1
    }
}

Write-Host '========================================'
Write-Host '  Claude Code 프록시 서버'
Write-Host '  이 창을 닫으면 종료됩니다'
Write-Host '========================================'
Write-Host ''

node proxy-server\server.js
exit $LASTEXITCODE
