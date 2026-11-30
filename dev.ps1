# Zotero Plugin Development Helper Script
# This script provides various development commands

param(
    [Parameter(Position=0)]
    [ValidateSet("build", "install", "clean", "dev", "help")]
    [string]$Command = "help"
)

$pluginName = "ReferenceSearch"
$xpiFile = "$pluginName.xpi"

function Show-Help {
    Write-Host "Zotero Plugin Development Helper" -ForegroundColor Green
    Write-Host ""
    Write-Host "Usage: .\dev.ps1 <command>" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Commands:" -ForegroundColor Cyan
    Write-Host "  build   - Build the plugin (.xpi file)" -ForegroundColor White
    Write-Host "  install - Build and show installation instructions" -ForegroundColor White
    Write-Host "  clean   - Remove build artifacts" -ForegroundColor White
    Write-Host "  dev     - Setup development environment" -ForegroundColor White
    Write-Host "  help    - Show this help message" -ForegroundColor White
    Write-Host ""
    Write-Host "Examples:" -ForegroundColor Yellow
    Write-Host "  .\dev.ps1 build" -ForegroundColor Gray
    Write-Host "  .\dev.ps1 install" -ForegroundColor Gray
    Write-Host "  .\dev.ps1 clean" -ForegroundColor Gray
}

function Build-Plugin {
    Write-Host "🔨 Building plugin..." -ForegroundColor Green
    
    # Remove existing files
    if (Test-Path $xpiFile) {
        Remove-Item $xpiFile -Force
        Write-Host "Removed existing $xpiFile" -ForegroundColor Yellow
    }

    # Files to include
    $filesToInclude = @(
        "manifest.json",
        "bootstrap.js", 
        "reference-search.js",
        "src",
        "prefs.xhtml",
        "icons"
    )

    # Check files exist
    $missingFiles = @()
    foreach ($file in $filesToInclude) {
        if (-not (Test-Path $file)) {
            $missingFiles += $file
        }
    }

    if ($missingFiles.Count -gt 0) {
        Write-Host "❌ Missing required files:" -ForegroundColor Red
        $missingFiles | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
        return $false
    }

    try {
        # Create ZIP and rename to XPI
        $tempZip = "$pluginName-temp.zip"
        Compress-Archive -Path $filesToInclude -DestinationPath $tempZip -Force
        Rename-Item $tempZip $xpiFile
        
        $fileSize = (Get-Item $xpiFile).Length
        $fileSizeKB = [Math]::Round($fileSize / 1024, 2)
        
        Write-Host "✅ Successfully created $xpiFile ($fileSizeKB KB)" -ForegroundColor Green
        return $true
        
    } catch {
        Write-Host "❌ Build failed: $($_.Exception.Message)" -ForegroundColor Red
        return $false
    }
}

function Install-Plugin {
    if (Build-Plugin) {
        Write-Host ""
        Write-Host "📦 Installation Instructions:" -ForegroundColor Yellow
        Write-Host "1. Open Zotero" -ForegroundColor White
        Write-Host "2. Go to Tools → Add-ons" -ForegroundColor White
        Write-Host "3. Click the gear icon → Install Add-on From File..." -ForegroundColor White  
        Write-Host "4. Select: $(Resolve-Path $xpiFile)" -ForegroundColor Cyan
        Write-Host "5. Restart Zotero" -ForegroundColor White
        Write-Host ""
        Write-Host "💡 Tip: For faster development, use extension proxy instead!" -ForegroundColor Yellow
    }
}

function Clean-Artifacts {
    Write-Host "🧹 Cleaning build artifacts..." -ForegroundColor Green
    
    $filesToRemove = @(
        "*.xpi",
        "*temp*.zip"
    )
    
    foreach ($pattern in $filesToRemove) {
        $files = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue
        foreach ($file in $files) {
            Remove-Item $file.FullName -Force
            Write-Host "Removed $($file.Name)" -ForegroundColor Yellow
        }
    }
    
    Write-Host "✅ Clean completed" -ForegroundColor Green
}

function Setup-Development {
    Write-Host "🛠️  Development Environment Setup" -ForegroundColor Green
    Write-Host ""
    
    # Find Zotero profile directory
    $zoteroProfiles = @(
        "$env:APPDATA\Zotero\Zotero\Profiles",
        "$env:APPDATA\Mozilla\Firefox\Profiles"
    )
    
    $profileFound = $false
    foreach ($profileDir in $zoteroProfiles) {
        if (Test-Path $profileDir) {
            $profiles = Get-ChildItem $profileDir -Directory
            if ($profiles.Count -gt 0) {
                Write-Host "📁 Found Zotero profile(s):" -ForegroundColor Cyan
                $profiles | ForEach-Object { Write-Host "  - $($_.FullName)" -ForegroundColor White }
                $profileFound = $true
                break
            }
        }
    }
    
    if (-not $profileFound) {
        Write-Host "⚠️  Could not find Zotero profile directory" -ForegroundColor Yellow
    }
    
    Write-Host ""
    Write-Host "Development Setup Options:" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Option 1: Extension Proxy (Recommended for development)" -ForegroundColor Cyan
    Write-Host "1. Create file in extensions folder:" -ForegroundColor White
    Write-Host "   reference-search@zotero.org" -ForegroundColor Gray
    Write-Host "2. Add this path to the file:" -ForegroundColor White
    Write-Host "   $(Resolve-Path .)" -ForegroundColor Gray
    Write-Host ""
    Write-Host "Option 2: Direct XPI Installation" -ForegroundColor Cyan
    Write-Host "1. Run: .\dev.ps1 install" -ForegroundColor Gray
    Write-Host "2. Restart Zotero after each change" -ForegroundColor Gray
    Write-Host ""
    Write-Host "Development Tips:" -ForegroundColor Yellow
    Write-Host "• Start Zotero with: zotero.exe -purgecaches" -ForegroundColor White
    Write-Host "• Enable debug mode in Zotero preferences" -ForegroundColor White
    Write-Host "• Use Browser Console (Ctrl+Shift+J) for debugging" -ForegroundColor White
    Write-Host "• Check Error Console in Zotero Help menu" -ForegroundColor White
}

# Main command execution
switch ($Command) {
    "build" { Build-Plugin | Out-Null }
    "install" { Install-Plugin }
    "clean" { Clean-Artifacts }
    "dev" { Setup-Development }
    "help" { Show-Help }
    default { Show-Help }
}
