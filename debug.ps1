# Zotero Debug Helper
# This script helps with debugging and error checking

param(
    [Parameter(Position=0)]
    [ValidateSet("check", "logs", "clean", "help")]
    [string]$Command = "help"
)

function Show-Help {
    Write-Host "Zotero Debug Helper" -ForegroundColor Green
    Write-Host ""
    Write-Host "Usage: .\debug.ps1 <command>" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Commands:" -ForegroundColor Cyan
    Write-Host "  check  - Check extension status and common issues" -ForegroundColor White
    Write-Host "  logs   - Show Zotero log locations" -ForegroundColor White
    Write-Host "  clean  - Clean all extension files and caches" -ForegroundColor White
    Write-Host "  help   - Show this help message" -ForegroundColor White
    Write-Host ""
    Write-Host "Debugging Tips:" -ForegroundColor Yellow
    Write-Host "• Press Ctrl+Shift+J in Zotero to open Browser Console" -ForegroundColor White
    Write-Host "• Check Help → Error Console in Zotero" -ForegroundColor White
    Write-Host "• Enable debug logging in Zotero preferences" -ForegroundColor White
}

function Check-Extension {
    Write-Host "🔍 Checking Extension Status" -ForegroundColor Green
    Write-Host ""
    
    # Check proxy file
    $profilePath = Find-ZoteroProfile
    if ($profilePath) {
        $proxyFile = Join-Path $profilePath "extensions" "reference-search@zotero.org"
        
        if (Test-Path $proxyFile) {
            $proxyContent = Get-Content $proxyFile -Raw
            Write-Host "✅ Extension Proxy: ACTIVE" -ForegroundColor Green
            Write-Host "Points to: $($proxyContent.Trim())" -ForegroundColor Cyan
        } else {
            Write-Host "❌ Extension Proxy: NOT FOUND" -ForegroundColor Red
        }
    }
    
    # Check required files
    Write-Host ""
    Write-Host "📁 Required Files:" -ForegroundColor Yellow
    $files = @(
        @{Name="manifest.json"; Required=$true},
        @{Name="bootstrap.js"; Required=$true},
        @{Name="reference-search.js"; Required=$true},
        @{Name="icons"; Required=$false}
    )
    
    foreach ($file in $files) {
        if (Test-Path $file.Name) {
            Write-Host "✅ $($file.Name)" -ForegroundColor Green
        } else {
            $color = if ($file.Required) { "Red" } else { "Yellow" }
            $status = if ($file.Required) { "❌" } else { "⚠️" }
            Write-Host "$status $($file.Name)" -ForegroundColor $color
        }
    }
    
    # Check manifest.json validity
    Write-Host ""
    Write-Host "📋 Manifest Validation:" -ForegroundColor Yellow
    try {
        $manifest = Get-Content "manifest.json" | ConvertFrom-Json
        Write-Host "✅ Valid JSON format" -ForegroundColor Green
        Write-Host "Version: $($manifest.version)" -ForegroundColor Cyan
        Write-Host "Manifest Version: $($manifest.manifest_version)" -ForegroundColor Cyan
        Write-Host "Extension ID: $($manifest.applications.zotero.id)" -ForegroundColor Cyan
    } catch {
        Write-Host "❌ Invalid JSON: $($_.Exception.Message)" -ForegroundColor Red
    }
    
    # Common issues
    Write-Host ""
    Write-Host "🔧 Common Issues Check:" -ForegroundColor Yellow
    
    # Check for old XPI files
    if ($profilePath) {
        $xpiFile = Join-Path $profilePath "extensions" "reference-search@zotero.org.xpi"
        if (Test-Path $xpiFile) {
            Write-Host "⚠️  Old XPI file found (conflicts with proxy)" -ForegroundColor Yellow
            Write-Host "   Remove: $xpiFile" -ForegroundColor Gray
        } else {
            Write-Host "✅ No conflicting XPI files" -ForegroundColor Green
        }
    }
}

function Show-Logs {
    Write-Host "📝 Zotero Log Locations" -ForegroundColor Green
    Write-Host ""
    
    $profilePath = Find-ZoteroProfile
    if ($profilePath) {
        Write-Host "Profile Directory:" -ForegroundColor Yellow
        Write-Host "  $profilePath" -ForegroundColor Cyan
        Write-Host ""
        
        # Common log locations
        $logPaths = @(
            @{Name="Error Console"; Path="N/A"; Info="Help → Error Console in Zotero"},
            @{Name="Browser Console"; Info="Ctrl+Shift+J in Zotero"},
            @{Name="Debug Output"; Path="$profilePath\debug-output.txt"; Info="Enable in Preferences → Advanced"}
        )
        
        foreach ($log in $logPaths) {
            Write-Host "$($log.Name):" -ForegroundColor Yellow
            if ($log.Path -ne "N/A") {
                Write-Host "  $($log.Path)" -ForegroundColor Cyan
                if (Test-Path $log.Path) {
                    Write-Host "  ✅ File exists" -ForegroundColor Green
                } else {
                    Write-Host "  ❌ File not found" -ForegroundColor Red
                }
            }
            Write-Host "  💡 $($log.Info)" -ForegroundColor Gray
            Write-Host ""
        }
    }
}

function Clean-All {
    Write-Host "🧹 Cleaning Extension Files and Caches" -ForegroundColor Green
    Write-Host ""
    
    # Clean local build files
    Write-Host "Cleaning local files..." -ForegroundColor Yellow
    $localFiles = @("*.xpi", "*temp*.zip")
    foreach ($pattern in $localFiles) {
        $files = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue
        foreach ($file in $files) {
            Remove-Item $file.FullName -Force
            Write-Host "Removed: $($file.Name)" -ForegroundColor Cyan
        }
    }
    
    # Clean extension files
    $profilePath = Find-ZoteroProfile
    if ($profilePath) {
        Write-Host "Cleaning extension files..." -ForegroundColor Yellow
        $extPath = Join-Path $profilePath "extensions"
        
        $extFiles = @(
            "reference-search@zotero.org",
            "reference-search@zotero.org.xpi"
        )
        
        foreach ($file in $extFiles) {
            $fullPath = Join-Path $extPath $file
            if (Test-Path $fullPath) {
                Remove-Item $fullPath -Force -Recurse
                Write-Host "Removed: $file" -ForegroundColor Cyan
            }
        }
    }
    
    Write-Host ""
    Write-Host "✅ Cleanup completed" -ForegroundColor Green
    Write-Host "Restart Zotero with: .\quick.ps1 start" -ForegroundColor Yellow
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
                return $profiles[0].FullName
            }
        }
    }
    
    return $null
}

# Main command execution
switch ($Command) {
    "check" { Check-Extension }
    "logs" { Show-Logs }
    "clean" { Clean-All }
    "help" { Show-Help }
    default { Show-Help }
}
