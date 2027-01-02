# Makes the upload key for GitHub, one time. Your main key stays on this computer and never goes to GitHub.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-release\make-upload-key.ps1
# It makes the folder "Workspace-Upload-Key" in your user folder. Nothing is sent anywhere and no password is shown.
# Exit codes: 0 fine, 1 stopped. Windows PowerShell 5.1, ASCII only.
param([string]$Folder = (Join-Path $env:USERPROFILE 'Workspace-Upload-Key'))
$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath $Folder) { Write-Host "STOPPED: $Folder is there already. It is not changed."; exit 1 }
$keytool = @((Get-Command keytool -ErrorAction SilentlyContinue).Source) + @(Get-ChildItem 'D:\SchachMobileQA\jdk\*\bin\keytool.exe' -ErrorAction SilentlyContinue | ForEach-Object FullName) | Where-Object { $_ } | Select-Object -First 1
if (-not $keytool) { Write-Host 'STOPPED: keytool is missing. It is a part of Java.'; exit 1 }
$null = New-Item -ItemType Directory -Path $Folder
# Only this Windows user may open it
& icacls $Folder /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
$bytes = New-Object byte[] 24
$random = [Security.Cryptography.RandomNumberGenerator]::Create(); $random.GetBytes($bytes); $random.Dispose()
$env:UPLOAD_PASSWORD = [Convert]::ToBase64String($bytes).Replace('+', 'A').Replace('/', 'B')
try {
    $ErrorActionPreference = 'Continue' # keytool writes its normal words as errors
    & $keytool -genkeypair -keystore "$Folder\upload.jks" -storetype PKCS12 -storepass:env UPLOAD_PASSWORD -alias upload -keyalg RSA -keysize 4096 -validity 10000 -dname 'CN=Workspace upload' 2>$null
    if ($LASTEXITCODE -ne 0) { Write-Host 'STOPPED: the key was not made'; exit 1 }
    & $keytool -exportcert -rfc -keystore "$Folder\upload.jks" -storepass:env UPLOAD_PASSWORD -alias upload -file "$Folder\1-for-Google-upload_certificate.pem" 2>$null
    if ($LASTEXITCODE -ne 0) { Write-Host 'STOPPED: the certificate was not made'; exit 1 }
    [IO.File]::WriteAllText("$Folder\2-for-GitHub-ANDROID_UPLOAD_KEY_BASE64.txt", [Convert]::ToBase64String([IO.File]::ReadAllBytes("$Folder\upload.jks")))
    [IO.File]::WriteAllText("$Folder\3-for-GitHub-ANDROID_UPLOAD_KEY_PASSWORD.txt", $env:UPLOAD_PASSWORD)
}
finally { $env:UPLOAD_PASSWORD = $null }
Write-Host "Ready: $Folder"
Write-Host 'File 1 goes to Google Play. Files 2 and 3 go into the GitHub secrets. Keep a copy of the folder in a safe place.'
exit 0
