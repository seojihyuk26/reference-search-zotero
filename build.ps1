# Zotero Plugin Build Script
# This script creates a .xpi file from the plugin files

Write-Host "Building Zotero Reference Search Plugin..." -ForegroundColor Green

# Define file paths
$pluginName = "ReferenceSearch"
$xpiFile = "$pluginName.xpi"
$tempZipFile = "$pluginName.zip"

# Remove existing files
if (Test-Path $xpiFile) {
    Remove-Item $xpiFile -Force
    Write-Host "Removed existing $xpiFile" -ForegroundColor Yellow
}

if (Test-Path $tempZipFile) {
    Remove-Item $tempZipFile -Force
    Write-Host "Removed existing $tempZipFile" -ForegroundColor Yellow
}

# Files to include in the plugin
$filesToInclude = @(
    "manifest.json",
    "bootstrap.js", 
    "reference-search.js",
    "src",
    "prefs.xhtml",
    "icons"
)

# Check if all required files exist
$missingFiles = @()
foreach ($file in $filesToInclude) {
    if (-not (Test-Path $file)) {
        $missingFiles += $file
    }
}

if ($missingFiles.Count -gt 0) {
    Write-Host "Missing required files:" -ForegroundColor Red
    $missingFiles | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    exit 1
}

Write-Host "Creating ZIP archive..." -ForegroundColor Cyan

try {
    # Create ZIP file using PowerShell's Compress-Archive
    Compress-Archive -Path $filesToInclude -DestinationPath $tempZipFile -Force
    
    # Rename to .xpi
    Rename-Item $tempZipFile $xpiFile
    
    # Get file size
    $fileSize = (Get-Item $xpiFile).Length
    $fileSizeKB = [Math]::Round($fileSize / 1024, 2)
    
    Write-Host "✅ Successfully created $xpiFile ($fileSizeKB KB)" -ForegroundColor Green
    Write-Host ""
    Write-Host "Installation instructions:" -ForegroundColor Yellow
    Write-Host "1. Open Zotero" -ForegroundColor White
    Write-Host "2. Go to Tools → Add-ons" -ForegroundColor White
    Write-Host "3. Click the gear icon → Install Add-on From File..." -ForegroundColor White  
    Write-Host "4. Select the $xpiFile file" -ForegroundColor White
    Write-Host "5. Restart Zotero" -ForegroundColor White
    Write-Host ""
    Write-Host "For development (with auto-reload):" -ForegroundColor Yellow
    Write-Host "1. Set extensions.zotero.debug.store to true in Zotero Config Editor" -ForegroundColor White
    Write-Host "2. Start Zotero with -purgecaches flag" -ForegroundColor White
    Write-Host "3. Use extension proxy for easier development" -ForegroundColor White
    
} catch {
    Write-Host "❌ Error creating plugin: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
