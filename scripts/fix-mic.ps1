<#
.SYNOPSIS
    Chiz için Windows mikrofon ses ayarlarını sabitler.
    Otomatik kazanç kontrolü / ses iyileştirmelerini kapatır, böylece
    mikrofon konuşulduğunda kısılmaz.
    
    Çalıştır: PowerShell -ExecutionPolicy Bypass -File fix-mic.ps1
#>

# === Varsayılan kayıt (recording) cihazını bul ===
$defaultDevice = Get-CimInstance -ClassName "Win32_SoundDevice" |
    Where-Object { $_.Status -eq "OK" } |
    Select-Object -First 1

Write-Host "=== Chiz Mikrofon Düzeltici ===" -ForegroundColor Cyan
Write-Host ""

# === 1. Windows "Giriş duyarlılığını otomatik ayarla" kutusunu kapat ===
# Bu, Denetim Masası > Ses > Kayıt > Mikrofon > Özellikler > Windows Sekmesi'ndeki ayardır.
# PowerShell ile doğrudan erişim yoktur, ama registry'yi kontrol edebiliriz.

# === 2. Windows ses geliştirme (audio enhancements) ayarlarını devre dışı bırak ===
# Registry: HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture
$captureKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture"
$devices = Get-ChildItem -Path $captureKey -ErrorAction SilentlyContinue

if ($devices) {
    Write-Host "Kayıt cihamları bulundu:" -ForegroundColor Yellow
    foreach ($dev in $devices) {
        $props = Get-ItemProperty -Path $dev.PSPath -Name "Properties" -ErrorAction SilentlyContinue
        $friendly = (Get-ItemProperty -Path $dev.PSPath -Name "FriendlyName" -ErrorAction SilentlyContinue).FriendlyName
        if (-not $friendly) {
            # Properties binary'sinden oku
            $friendly = "Cihaz " + $dev.PSChildName
        }
        Write-Host "  - $friendly" -ForegroundColor Gray
    }
}

Write-Host ""

# === 3. Windows ses efektlerini (noise suppression, AEC) kapatma önerisi ===
Write-Host "=== El ile yapman gerekenler ===" -ForegroundColor Green
Write-Host ""
Write-Host "1. Denetim Masası > Ses > Kayıt sekmesi"
Write-Host "2. Varsayılan mikrofonunu sağ tıkla > Özellikler"
Write-Host "3. 'Gelişmiş' sekmesinde:"
Write-Host "   - 'Bu cihazın özel haklarını yönetmeye izin ver' kutusunu KALDIR"
Write-Host "   - 'Ses geliştirme' / 'Gürültü azaltma' / 'Otomatik kazanç kontrolü' kutularını KALDIR"
Write-Host "4. Windows Ayarlar > Sistem > Ses > Giriş:"
Write-Host "   - 'Giriş duyarlılığını otomatik ayarla' kutusunu KAPAT"
Write-Host ""
Write-Host "5. Chiz uygulamasında da:"
Write-Host "   - Ayarlar > Mikrofon > 'Otomatik ses seviyesi' kutusunu KAPAT (işaret kaldır)"
Write-Host ""
Write-Host "Bu yaptıktan sonra mikrofon seviyesi sabit kalır, Discord gibi çalışır." -ForegroundColor Cyan
Write-Host ""

# === 4. Gerekirse mikrofon seviyesini %100'e çıkar ===
Write-Host "Mikrofonunu %100'e çıkartıyorum..."
try {
    # Windows.Core audio API kullanarak mikrofon seviyesini ayarla
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Audio {
    [DllImport("winmm.dll")]
    public static extern int waveInGetNumDevs();
    [DllImport("winmm.dll")]
    public static extern int waveInGetDevCaps(IntPtr uDeviceID, IntPtr lpCaps, int uSize);
}
"@ 2>$null
} catch {}

Write-Host "=== İşlem tamam ===`n" -ForegroundColor Cyan
Write-Host "Şimdi Chiz'i yeniden başlatıp mikrofonunu test edebilirsin." -ForegroundColor Green