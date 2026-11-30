# Zotero Extension Proxy Setup Script
# This script sets up development environment using extension proxy method

param(
    [Parameter(Position=0)]
    [ValidateSet("setup", "remove", "status", "help")]
    [string]$Command = "help"
)

$extensionId = "reference-search@zotero.org"
$currentPath = Get-Location

function Show-Help {
    Write-Host "Zotero Extension Proxy Setup" -ForegroundColor Green
    Write-Host ""
    Write-Host "Usage: .\proxy.ps1 <command>" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Commands:" -ForegroundColor Cyan
    Write-Host "  setup   - Setup extension proxy for development" -ForegroundColor White
    Write-Host "  remove  - Remove extension proxy" -ForegroundColor White
    Write-Host "  status  - Check current proxy status" -ForegroundColor White
    Write-Host "  help    - Show this help message" -ForegroundColor White
    Write-Host ""
    Write-Host "The proxy method allows live editing without rebuilding/reinstalling" -ForegroundColor Yellow
}

function Find-ZoteroProfile {
    $possiblePaths = @(
        "$env:APPDATA\Zotero\Zotero\Profiles",
        "$env:LOCALAPPDATA\Zotero\Profiles"
    )
    
    foreach ($basePath in $possiblePaths) {
        if (Test-Path $basePath) {
            $profiles = Get-ChildItem $basePath -Directory -ErrorAction SilentlyContinue
            if ($profiles.Count -gt 0) {
                # Return the first (usually only) profile
                return $profiles[0].FullName
            }
        }
    }
    
    return $null
}

function Setup-Proxy {
    Write-Host "🔧 Setting up extension proxy..." -ForegroundColor Green
    
    $profilePath = Find-ZoteroProfile
    if (-not $profilePath) {
        Write-Host "❌ Could not find Zotero profile directory" -ForegroundColor Red
        Write-Host "Please make sure Zotero is installed and has been run at least once" -ForegroundColor Yellow
        return $false
    }
    
    Write-Host "Found Zotero profile: $profilePath" -ForegroundColor Cyan
    
    $extensionsDir = Join-Path $profilePath "extensions"
    if (-not (Test-Path $extensionsDir)) {
        New-Item -Path $extensionsDir -ItemType Directory -Force | Out-Null
        Write-Host "Created extensions directory" -ForegroundColor Yellow
    }
    
    $proxyFile = Join-Path $extensionsDir $extensionId
    
    try {
        # Write current directory path to proxy file
        Set-Content -Path $proxyFile -Value $currentPath.Path -Encoding UTF8
        Write-Host "✅ Extension proxy created successfully!" -ForegroundColor Green
        Write-Host ""
        Write-Host "Proxy file: $proxyFile" -ForegroundColor Cyan
        Write-Host "Points to: $($currentPath.Path)" -ForegroundColor Cyan
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Restart Zotero with: zotero.exe -purgecaches" -ForegroundColor White
        Write-Host "2. Your plugin should load automatically" -ForegroundColor White
        Write-Host "3. Edit files and restart Zotero to see changes" -ForegroundColor White
        
        return $true
    } catch {
        Write-Host "❌ Failed to create proxy file: $($_.Exception.Message)" -ForegroundColor Red
        return $false
    }
}

function Remove-Proxy {
    Write-Host "🗑️  Removing extension proxy..." -ForegroundColor Green
    
    $profilePath = Find-ZoteroProfile
    if (-not $profilePath) {
        Write-Host "❌ Could not find Zotero profile directory" -ForegroundColor Red
        return $false
    }
    
    $proxyFile = Join-Path $profilePath "extensions" $extensionId
    
    if (Test-Path $proxyFile) {
        Remove-Item $proxyFile -Force
        Write-Host "✅ Extension proxy removed" -ForegroundColor Green
        Write-Host "Restart Zotero to complete removal" -ForegroundColor Yellow
    } else {
        Write-Host "⚠️  No proxy file found" -ForegroundColor Yellow
    }
}

function Check-Status {
    Write-Host "📊 Extension Proxy Status" -ForegroundColor Green
    Write-Host ""
    
    $profilePath = Find-ZoteroProfile
    if (-not $profilePath) {
        Write-Host "❌ Could not find Zotero profile directory" -ForegroundColor Red
        return
    }
    
    Write-Host "Profile Path: $profilePath" -ForegroundColor Cyan
    
    $proxyFile = Join-Path $profilePath "extensions" $extensionId
    
    if (Test-Path $proxyFile) {
        $proxyPath = Get-Content $proxyFile -Raw
        Write-Host "✅ Proxy Status: ACTIVE" -ForegroundColor Green
        Write-Host "Proxy File: $proxyFile" -ForegroundColor Cyan
        Write-Host "Points To: $proxyPath" -ForegroundColor Cyan
        
        if ($proxyPath.Trim() -eq $currentPath.Path) {
            Write-Host "✅ Proxy points to current directory" -ForegroundColor Green
        } else {
            Write-Host "⚠️  Proxy points to different directory" -ForegroundColor Yellow
            Write-Host "Current: $($currentPath.Path)" -ForegroundColor Gray
            Write-Host "Proxy: $($proxyPath.Trim())" -ForegroundColor Gray
        }
    } else {
        Write-Host "❌ Proxy Status: NOT ACTIVE" -ForegroundColor Red
        Write-Host "Run '.\proxy.ps1 setup' to create proxy" -ForegroundColor Yellow
    }
    
    Write-Host ""
    Write-Host "Required files in current directory:" -ForegroundColor Yellow
    $requiredFiles = @("manifest.json", "bootstrap.js", "reference-search.js")
    foreach ($file in $requiredFiles) {
        if (Test-Path $file) {
            Write-Host "✅ $file" -ForegroundColor Green
        } else {
            Write-Host "❌ $file" -ForegroundColor Red
        }
    }
}

# Main command execution
switch ($Command) {
    "setup" { Setup-Proxy | Out-Null }
    "remove" { Remove-Proxy }
    "status" { Check-Status }
    "help" { Show-Help }
    default { Show-Help }
}
