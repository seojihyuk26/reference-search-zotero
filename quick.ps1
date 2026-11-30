# Zotero Development Quick Commands
# Collection of frequently used development commands

Write-Host "🚀 Zotero Development Quick Commands" -ForegroundColor Green
Write-Host ""

# Function definitions
function Start-ZoteroWithCaches {
    Write-Host "Starting Zotero with purged caches..." -ForegroundColor Yellow
    try {
        # Find Zotero executable
        $zoteroPath = @(
            "${env:ProgramFiles}\Zotero\zotero.exe",
            "${env:ProgramFiles(x86)}\Zotero\zotero.exe",
            "${env:LOCALAPPDATA}\Zotero\zotero.exe"
        ) | Where-Object { Test-Path $_ } | Select-Object -First 1
        
        if ($zoteroPath) {
            Write-Host "Found Zotero at: $zoteroPath" -ForegroundColor Cyan
            Start-Process -FilePath $zoteroPath -ArgumentList "-purgecaches"
            Write-Host "✅ Zotero started with -purgecaches flag" -ForegroundColor Green
        } else {
            Write-Host "❌ Could not find Zotero executable" -ForegroundColor Red
            Write-Host "Please start Zotero manually with: zotero.exe -purgecaches" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "❌ Error starting Zotero: $($_.Exception.Message)" -ForegroundColor Red
    }
}

function Show-Commands {
    Write-Host "Available Commands:" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Development:" -ForegroundColor Yellow
    Write-Host "  .\dev.ps1 build     - Build XPI file" -ForegroundColor White
    Write-Host "  .\dev.ps1 install   - Build and show install instructions" -ForegroundColor White
    Write-Host "  .\dev.ps1 clean     - Clean build artifacts" -ForegroundColor White
    Write-Host "  .\dev.ps1 dev       - Show development setup info" -ForegroundColor White
    Write-Host ""
    Write-Host "Extension Proxy:" -ForegroundColor Yellow
    Write-Host "  .\proxy.ps1 setup   - Setup extension proxy (recommended)" -ForegroundColor White
    Write-Host "  .\proxy.ps1 status  - Check proxy status" -ForegroundColor White
    Write-Host "  .\proxy.ps1 remove  - Remove proxy" -ForegroundColor White
    Write-Host ""
    Write-Host "Zotero:" -ForegroundColor Yellow
    Write-Host "  .\quick.ps1 start   - Start Zotero with -purgecaches" -ForegroundColor White
    Write-Host "  .\quick.ps1 help    - Show this help" -ForegroundColor White
    Write-Host ""
    Write-Host "Workflow:" -ForegroundColor Green
    Write-Host "1. Run: .\proxy.ps1 setup" -ForegroundColor Gray
    Write-Host "2. Run: .\quick.ps1 start" -ForegroundColor Gray
    Write-Host "3. Edit code and restart Zotero to see changes" -ForegroundColor Gray
}

# Parse command line argument
$command = $args[0]

switch ($command) {
    "start" { Start-ZoteroWithCaches }
    "help" { Show-Commands }
    default { Show-Commands }
}
