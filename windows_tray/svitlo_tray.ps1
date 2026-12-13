# Світло Харків — Windows System Tray Widget (HiDPI / Retina crisp, zero dependencies)
# Features:
#  - Per-Monitor DPI Aware v2 + 4x supersampled tray icon (zero blur on 125%/150%/200% displays!)
#  - Syncs your created favorites (including custom names, time offsets & MANUAL schedules)
#    directly from the website via clipboard (#fav=... link)!
#  - Exact same data sources as the website: GitHub Pages schedule.json + live OE_OUTAGE_DATA mirror
#    + fast retry after Windows boot while Wi-Fi connects
#  - Native Windows 11 rounded corners & drop shadow, zero flicker hover card with enlarged NOW slot
#  - Golden BELL icon 30 min before power OFF or ON (with red/green dot) until hovered (UPS-friendly)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Prevent duplicate tray instances
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\SvitloKharkivTraySingleInstance', [ref]$createdNew)
if (-not $createdNew) { exit 0 }

$nativeCode = @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class WinNative {
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern bool DestroyIcon(IntPtr hIcon);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    [DllImport("dwmapi.dll", PreserveSig = true)]
    public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public static void EnableCrispDpi() {
        try {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch {}
        }
    }

    public static int GetTrayIconPixelSize() {
        int sz = GetSystemMetrics(49);
        return sz >= 16 ? sz : 32;
    }

    public static bool IsWin11OrNewer() {
        return Environment.OSVersion.Version.Build >= 22000;
    }
}

public class HoverPopupForm : Form {
    public HoverPopupForm() {
        this.FormBorderStyle = FormBorderStyle.None;
        this.ShowInTaskbar = false;
        this.TopMost = true;
        this.StartPosition = FormStartPosition.Manual;
        this.DoubleBuffered = true;
        this.SetStyle(
            ControlStyles.AllPaintingInWmPaint |
            ControlStyles.UserPaint |
            ControlStyles.OptimizedDoubleBuffer |
            ControlStyles.ResizeRedraw,
            true
        );
        this.BackColor = Color.FromArgb(15, 23, 42);
    }

    public void ApplyModernCorners(int radiusPx) {
        bool dwmOk = false;
        try {
            int pref = 2; // DWMWCP_ROUND
            int hr = WinNative.DwmSetWindowAttribute(this.Handle, 33, ref pref, sizeof(int));
            int dark = 1; // DWMWA_USE_IMMERSIVE_DARK_MODE
            WinNative.DwmSetWindowAttribute(this.Handle, 20, ref dark, sizeof(int));
            if (hr == 0 && WinNative.IsWin11OrNewer()) {
                dwmOk = true;
            }
        } catch {}

        if (!dwmOk) {
            GraphicsPath path = new GraphicsPath();
            int d = radiusPx * 2;
            path.AddArc(0, 0, d, d, 180, 90);
            path.AddArc(this.Width - d, 0, d, d, 270, 90);
            path.AddArc(this.Width - d, this.Height - d, d, d, 0, 90);
            path.AddArc(0, this.Height - d, d, d, 90, 90);
            path.CloseFigure();
            this.Region = new Region(path);
        }
    }

    protected override bool ShowWithoutActivation {
        get { return true; }
    }

    protected override CreateParams CreateParams {
        get {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
            return cp;
        }
    }
}
"@
Add-Type -TypeDefinition $nativeCode -ReferencedAssemblies System.Windows.Forms, System.Drawing

[WinNative]::EnableCrispDpi()
[System.Windows.Forms.Application]::EnableVisualStyles()

$tmpBmp = New-Object System.Drawing.Bitmap 1, 1
$tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)
$script:DpiScale = [Math]::Max(1.0, [double]$tmpG.DpiX / 96.0)
$tmpG.Dispose(); $tmpBmp.Dispose()

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$SiteUrl     = 'https://kartmanxx.github.io/svitlo-kharkiv/'
$RemoteJson  = 'https://kartmanxx.github.io/svitlo-kharkiv/data/schedule.json'
$MirrorJson  = 'https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/data/Kharkivoblenerho.json'
$LocalJson   = Join-Path (Split-Path -Parent $PSScriptRoot) 'data\schedule.json'
$VbsLauncher = Join-Path $PSScriptRoot 'launch_hidden.vbs'
$ConfigDir   = Join-Path $env:APPDATA 'SvitloKharkiv'
$ConfigFile  = Join-Path $ConfigDir 'config.json'
$CacheFile   = Join-Path $ConfigDir 'schedule_cache.json'
$Subqueues   = @('1.1','1.2','2.1','2.2','3.1','3.2','4.1','4.2','5.1','5.2','6.1','6.2')
$Offsets     = @(-30, -15, 0, 15, 30, 60)
$WarnLeadMin = 30

if (-not (Test-Path $ConfigDir)) { New-Item -ItemType Directory -Path $ConfigDir -Force | Out-Null }

# Config holds fallback queue/offset + imported site favorites + selected favorite index (-1 = manual queue mode)
$script:Config = [ordered]@{
    queue       = '2.1'
    offsetMin   = 0
    activeFavId = ''
    favorites   = @()
}

if (Test-Path $ConfigFile) {
    try {
        $loaded = Get-Content $ConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($loaded.queue -and ($Subqueues -contains $loaded.queue)) { $script:Config.queue = $loaded.queue }
        if ($null -ne $loaded.offsetMin) { $script:Config.offsetMin = [int]$loaded.offsetMin }
        if ($null -ne $loaded.activeFavId) { $script:Config.activeFavId = [string]$loaded.activeFavId }
        if ($null -ne $loaded.favorites) {
            $favList = @()
            foreach ($f in @($loaded.favorites)) {
                $favList += $f
            }
            $script:Config.favorites = $favList
        }
    } catch {}
}

function Save-Config {
    $script:Config | ConvertTo-Json -Depth 8 | Set-Content -Path $ConfigFile -Encoding UTF8
}

$script:Schedule = $null
$script:HasTodayData = $false
$script:NotifiedKeys = @{}
$script:AckedBellKeys = @{}
$script:LastGavAlertId = ''
$script:CurrentState = $null
$script:TrayAnchorPt = [System.Drawing.Point]::Empty
$script:LeaveSince = [DateTime]::MaxValue
$script:PinnedUntil = [DateTime]::MinValue
$script:LastIconHandle = [IntPtr]::Zero

function Get-KyivNow {
    try {
        $tz = [System.TimeZoneInfo]::FindSystemTimeZoneById('FLE Standard Time')
        return [System.TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $tz)
    } catch {
        return [DateTime]::Now
    }
}

function TimeToMin([string]$t) {
    $p = $t.Split(':')
    return ([int]$p[0]) * 60 + ([int]$p[1])
}

function MinToTime([int]$m) {
    $h = [Math]::Floor($m / 60)
    $mm = $m % 60
    return ('{0:D2}:{1:D2}' -f [int]$h, [int]$mm)
}

function Normalize-Intervals($intervals) {
    if ($null -eq $intervals) { return @() }
    # Handle single-pair flattening edge case in PowerShell
    if ($intervals -is [array] -and $intervals.Count -eq 2 -and ($intervals[0] -is [string]) -and ($intervals[1] -is [string])) {
        return ,@($intervals[0], $intervals[1])
    }
    $out = @()
    foreach ($pair in @($intervals)) {
        if ($pair -is [array] -and $pair.Count -ge 2) {
            $out += ,@([string]$pair[0], [string]$pair[1])
        }
    }
    return ,$out
}

function Shift-Intervals($intervals, [int]$offsetMin) {
    $norm = Normalize-Intervals $intervals
    if ($offsetMin -eq 0) { return ,$norm }
    $out = @()
    foreach ($pair in $norm) {
        $s = [Math]::Max(0, [Math]::Min(1440, (TimeToMin $pair[0]) + $offsetMin))
        $e = [Math]::Max(0, [Math]::Min(1440, (TimeToMin $pair[1]) + $offsetMin))
        if ($e -gt $s) { $out += ,@((MinToTime $s), (MinToTime $e)) }
    }
    return ,$out
}

function Build-48Slots($intervals) {
    $slots = New-Object bool[] 48
    $norm = Normalize-Intervals $intervals
    foreach ($pair in $norm) {
        $sm = TimeToMin $pair[0]
        $em = TimeToMin $pair[1]
        for ($i = 0; $i -lt 48; $i++) {
            $s0 = $i * 30
            $s1 = $s0 + 30
            if ($s0 -lt $em -and $s1 -gt $sm) { $slots[$i] = $true }
        }
    }
    return $slots
}

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = [Math]::Min($r * 2, [Math]::Min($w, $h))
    if ($d -le 0.5) {
        $path.AddRectangle((New-Object System.Drawing.RectangleF($x, $y, $w, $h)))
        return $path
    }
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Convert-MirrorQueueHours($hoursObj) {
    $raw = @()
    for ($h = 1; $h -le 24; $h++) {
        $prop = $hoursObj.PSObject.Properties[[string]$h]
        if (-not $prop) { continue }
        $st = [string]$prop.Value
        $hh = $h - 1
        if ($st -eq 'no')     { $raw += ,@($hh * 60, ($hh + 1) * 60) }
        elseif ($st -eq 'first')  { $raw += ,@($hh * 60, $hh * 60 + 30) }
        elseif ($st -eq 'second') { $raw += ,@($hh * 60 + 30, ($hh + 1) * 60) }
    }
    if ($raw.Count -eq 0) { return ,@() }
    $merged = New-Object System.Collections.ArrayList
    foreach ($seg in $raw) {
        if ($merged.Count -gt 0 -and $seg[0] -le $merged[$merged.Count - 1][1]) {
            $merged[$merged.Count - 1][1] = [Math]::Max($merged[$merged.Count - 1][1], $seg[1])
        } else {
            [void]$merged.Add(@($seg[0], $seg[1]))
        }
    }
    $out = @()
    foreach ($seg in $merged) {
        $out += ,@((MinToTime $seg[0]), (MinToTime $seg[1]))
    }
    return ,$out
}

function Merge-MirrorSchedule {
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('User-Agent', 'SvitloKharkivTray/3.1')
        $raw = $wc.DownloadString("$MirrorJson?t=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())")
        $mirror = $raw | ConvertFrom-Json
        if (-not $mirror.fact -or -not $mirror.fact.data) { return $false }

        if ($null -eq $script:Schedule) {
            $script:Schedule = [PSCustomObject]@{ days = [PSCustomObject]@{}; emergency = [PSCustomObject]@{ gavActive = $false } }
        }
        $tz = [System.TimeZoneInfo]::FindSystemTimeZoneById('FLE Standard Time')
        $epoch = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)

        foreach ($prop in $mirror.fact.data.PSObject.Properties) {
            $ts = [long]$prop.Name
            $dtKyiv = [System.TimeZoneInfo]::ConvertTimeFromUtc($epoch.AddSeconds($ts), $tz)
            $dayKey = $dtKyiv.ToString('yyyy-MM-dd')
            if (-not $script:Schedule.days.PSObject.Properties[$dayKey]) {
                $qObj = [ordered]@{}
                foreach ($sq in $Subqueues) {
                    $gpvProp = $prop.Value.PSObject.Properties["GPV$sq"]
                    if ($gpvProp) {
                        $qObj[$sq] = Convert-MirrorQueueHours $gpvProp.Value
                    } else {
                        $qObj[$sq] = @()
                    }
                }
                $dayEntry = [PSCustomObject]@{ date = $dayKey; queues = [PSCustomObject]$qObj }
                $script:Schedule.days | Add-Member -MemberType NoteProperty -Name $dayKey -Value $dayEntry -Force
            }
        }
        return $true
    } catch {
        return $false
    }
}

function Fetch-Schedule {
    $todayKey = (Get-KyivNow).ToString('yyyy-MM-dd')
    $loadedRemote = $false

    try {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('User-Agent', 'SvitloKharkivTray/3.1')
        $raw = $wc.DownloadString("$RemoteJson?t=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())")
        $script:Schedule = $raw | ConvertFrom-Json
        $raw | Set-Content -Path $CacheFile -Encoding UTF8
        $loadedRemote = $true
    } catch {
        # Offline fallback: prefer our fresh AppData cache over repo static file
        foreach ($fallback in @($CacheFile, $LocalJson)) {
            if (Test-Path $fallback) {
                try {
                    $script:Schedule = Get-Content $fallback -Raw -Encoding UTF8 | ConvertFrom-Json
                    break
                } catch {}
            }
        }
    }

    # Always merge live OE_OUTAGE_DATA mirror if today/tomorrow is missing (exact match with website!)
    $tmrKey = (Get-KyivNow).AddDays(1).ToString('yyyy-MM-dd')
    $hasToday = ($script:Schedule -and $script:Schedule.days -and $script:Schedule.days.PSObject.Properties[$todayKey])
    $hasTmr   = ($script:Schedule -and $script:Schedule.days -and $script:Schedule.days.PSObject.Properties[$tmrKey])
    if (-not $hasToday -or -not $hasTmr) {
        Merge-MirrorSchedule | Out-Null
    }

    $script:HasTodayData = [bool]($script:Schedule -and $script:Schedule.days -and $script:Schedule.days.PSObject.Properties[$todayKey])
    return ($loadedRemote -or $script:HasTodayData)
}

function Get-ActiveFavorite {
    if ($script:Config.activeFavId -and $script:Config.favorites) {
        foreach ($f in @($script:Config.favorites)) {
            if ([string]$f.id -eq [string]$script:Config.activeFavId) { return $f }
        }
    }
    return $null
}

# Import favorites directly from website share URL (#fav=...) in clipboard!
function Import-FavoritesFromClipboard {
    try {
        $clip = [System.Windows.Forms.Clipboard]::GetText()
    } catch {
        $clip = ''
    }
    if (-not $clip -or ($clip -notmatch '#fav=([A-Za-z0-9\-_]+)')) {
        $notifyIcon.ShowBalloonTip(
            6000,
            'Світло Харків — Імпорт',
            'У буфері немає посилання #fav=... Спочатку натисніть на сайті кнопку «📱 Телефон / 🖥️ Трей»!',
            [System.Windows.Forms.ToolTipIcon]::Info
        )
        return $false
    }

    try {
        $b64 = $Matches[1].Replace('-', '+').Replace('_', '/')
        $pad = $b64.Length % 4
        if ($pad -gt 0) { $b64 += ('=' * (4 - $pad)) }
        $bytes = [Convert]::FromBase64String($b64)
        $jsonStr = [System.Text.Encoding]::UTF8.GetString($bytes)
        $items = $jsonStr | ConvertFrom-Json

        $imported = @()
        $idx = 0
        foreach ($it in @($items)) {
            if ($idx -ge 5) { break }
            $idx++
            $isManual = ([string]$it.m -eq 'manual')
            $q = if ($it.q -and ($Subqueues -contains [string]$it.q)) { [string]$it.q } else { '1.1' }
            $off = if ($null -ne $it.o) { [int]$it.o } else { 0 }
            $ci = if ($isManual -and $it.ci) { Normalize-Intervals $it.ci } else { @() }
            $name = if ($it.n) { [string]$it.n } elseif ($isManual) { "Мій графік $idx" } else { "Черга $q" }
            $imported += [PSCustomObject]@{
                id              = "site-$idx"
                name            = $name
                address         = if ($it.a) { [string]$it.a } else { '' }
                mode            = if ($isManual) { 'manual' } else { 'queue' }
                queue           = $q
                offsetMin       = $off
                customIntervals = $ci
            }
        }

        if ($imported.Count -eq 0) { return $false }
        $script:Config.favorites = $imported
        $script:Config.activeFavId = $imported[0].id
        Save-Config
        Rebuild-FavoritesSubmenu
        Update-TrayUI
        $notifyIcon.ShowBalloonTip(
            6000,
            '✅ Адреси імпортовано з сайту!',
            "Додано $($imported.Count) шт. Активна: $($imported[0].name). Перемикайте через ПКМ → «⭐ Мої адреси».",
            [System.Windows.Forms.ToolTipIcon]::Info
        )
        return $true
    } catch {
        $notifyIcon.ShowBalloonTip(
            6000,
            'Помилка імпорту',
            'Не вдалося розпізнати посилання з буфера. Скопіюйте його ще раз кнопкою «📱 Телефон / 🖥️ Трей».',
            [System.Windows.Forms.ToolTipIcon]::Error
        )
        return $false
    }
}

function Convert-HiResBitmapToTrayIcon([System.Drawing.Bitmap]$hiBmp) {
    $targetSz = [WinNative]::GetTrayIconPixelSize()
    $outBmp = New-Object System.Drawing.Bitmap $targetSz, $targetSz, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($outBmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($hiBmp, 0, 0, $targetSz, $targetSz)
    $g.Dispose()

    $hIcon = $outBmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($hIcon)
    $outBmp.Dispose()

    if ($script:LastIconHandle -ne [IntPtr]::Zero) {
        [WinNative]::DestroyIcon($script:LastIconHandle) | Out-Null
    }
    $script:LastIconHandle = $hIcon
    return $icon
}

function New-StatusIcon([System.Drawing.Color]$topColor, [System.Drawing.Color]$botColor, [string]$label) {
    $hi = New-Object System.Drawing.Bitmap 128, 128, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($hi)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $rect = New-Object System.Drawing.Rectangle(4, 4, 120, 120)
    $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $topColor, $botColor, 90.0)
    $g.FillEllipse($grad, $rect)

    $rimPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(75, 255, 255, 255)), 4
    $g.DrawEllipse($rimPen, 6, 6, 116, 116)

    $fontSize = if ($label.Length -le 2) { 54 } else { 48 }
    $font = New-Object System.Drawing.Font('Segoe UI', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    $shBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 0, 0, 0))
    $g.DrawString($label, $font, $shBrush, (New-Object System.Drawing.RectangleF(0, 8, 128, 124)), $sf)
    $g.DrawString($label, $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF(0, 4, 128, 124)), $sf)

    $g.Dispose(); $grad.Dispose(); $rimPen.Dispose(); $font.Dispose(); $shBrush.Dispose()
    $icon = Convert-HiResBitmapToTrayIcon $hi
    $hi.Dispose()
    return $icon
}

function New-BellWarningIcon([bool]$upcomingPowerOn) {
    $hi = New-Object System.Drawing.Bitmap 128, 128, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($hi)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(250, 15, 23, 42))
    $g.FillEllipse($bgBrush, 4, 4, 120, 120)
    $ringPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(250, 204, 21)), 7
    $g.DrawEllipse($ringPen, 8, 8, 112, 112)

    $bellGrad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(24, 20, 80, 88)),
        [System.Drawing.Color]::FromArgb(254, 240, 138),
        [System.Drawing.Color]::FromArgb(245, 158, 11),
        90.0
    )
    $g.FillEllipse($bellGrad, 56, 20, 16, 16)
    $g.FillPie($bellGrad, 36, 30, 56, 56, 180, 180)
    $pts = @(
        (New-Object System.Drawing.PointF(36, 58)),
        (New-Object System.Drawing.PointF(92, 58)),
        (New-Object System.Drawing.PointF(100, 88)),
        (New-Object System.Drawing.PointF(28, 88))
    )
    $g.FillPolygon($bellGrad, $pts)
    $g.FillEllipse($bellGrad, 52, 92, 24, 16)

    $dotColor = if ($upcomingPowerOn) { [System.Drawing.Color]::FromArgb(16, 185, 129) } else { [System.Drawing.Color]::FromArgb(239, 68, 68) }
    $dotBrush = New-Object System.Drawing.SolidBrush $dotColor
    $g.FillEllipse([System.Drawing.Brushes]::White, 80, 8, 42, 42)
    $g.FillEllipse($dotBrush, 86, 14, 30, 30)

    $g.Dispose(); $bgBrush.Dispose(); $ringPen.Dispose(); $bellGrad.Dispose(); $dotBrush.Dispose()
    $icon = Convert-HiResBitmapToTrayIcon $hi
    $hi.Dispose()
    return $icon
}

function Get-LiveState {
    $now = Get-KyivNow
    $todayKey = $now.ToString('yyyy-MM-dd')
    $tmrKey = $now.AddDays(1).ToString('yyyy-MM-dd')

    $fav = Get-ActiveFavorite
    $isManual = ($null -ne $fav -and [string]$fav.mode -eq 'manual')
    $q = if ($null -ne $fav) { [string]$fav.queue } else { [string]$script:Config.queue }
    $off = if ($null -ne $fav) { [int]$fav.offsetMin } else { [int]$script:Config.offsetMin }
    $displayTitle = if ($null -ne $fav) { [string]$fav.name } else { "Черга $q" }
    $iconLabel = if ($isManual) { 'Р' } else { $q }
    $pillLabel = if ($isManual) { $displayTitle } elseif ($off -ne 0) { $sgn = if ($off -gt 0) { '+' } else { '' }; "$displayTitle ($q $sgn$off)" } elseif ($null -ne $fav) { "$displayTitle · $q" } else { "Черга $q" }
    if ($pillLabel.Length -gt 24) { $pillLabel = $pillLabel.Substring(0, 23) + '…' }

    $gavActive = $false
    if (-not $isManual -and $script:Schedule -and $script:Schedule.emergency -and $script:Schedule.emergency.gavActive) {
        $gavActive = $true
    }

    $intervals = $null
    $tmrIntervals = $null

    if ($isManual) {
        $intervals = Normalize-Intervals $fav.customIntervals
        $tmrIntervals = $intervals
    } else {
        if ($script:Schedule -and $script:Schedule.days) {
            $dayObj = $script:Schedule.days.PSObject.Properties[$todayKey]
            if ($dayObj) {
                $qProp = $dayObj.Value.queues.PSObject.Properties[$q]
                $rawIntervals = if ($qProp) { $qProp.Value } else { @() }
                $intervals = Shift-Intervals $rawIntervals $off
            }
            $tmrProp = $script:Schedule.days.PSObject.Properties[$tmrKey]
            if ($tmrProp) {
                $tq = $tmrProp.Value.queues.PSObject.Properties[$q]
                if ($tq) { $tmrIntervals = Shift-Intervals $tq.Value $off }
            }
        }
    }

    if ($null -eq $intervals) {
        return @{
            known = $false; isOff = $false; isManual = $isManual; gav = $gavActive
            title = $displayTitle; pillLabel = $pillLabel; iconLabel = $iconLabel
            text = "Немає графіка на $todayKey"; nextEvent = ''; eventKey = ''; minsLeft = -1
            intervals = @(); tmrIntervals = $tmrIntervals; now = $now
        }
    }

    $nowMin = $now.Hour * 60 + $now.Minute
    $idSalt = if ($null -ne $fav) { $fav.id } else { "$q-$off" }

    foreach ($pair in $intervals) {
        $s = TimeToMin $pair[0]
        $e = TimeToMin $pair[1]
        if ($nowMin -ge $s -and $nowMin -lt $e) {
            $left = $e - $nowMin
            return @{
                known = $true; isOff = $true; isManual = $isManual; gav = $gavActive
                title = $displayTitle; pillLabel = $pillLabel; iconLabel = $iconLabel
                text = "Немає світла · вкл о $($pair[1])"
                nextEvent = "Увімкнення о $($pair[1])"
                eventKey = "$todayKey-on-$($pair[1])-$idSalt"
                minsLeft = $left
                intervals = $intervals; tmrIntervals = $tmrIntervals; now = $now
            }
        }
    }

    foreach ($pair in $intervals) {
        $s = TimeToMin $pair[0]
        if ($s -gt $nowMin) {
            $left = $s - $nowMin
            return @{
                known = $true; isOff = $false; isManual = $isManual; gav = $gavActive
                title = $displayTitle; pillLabel = $pillLabel; iconLabel = $iconLabel
                text = "Світло є · відкл о $($pair[0])"
                nextEvent = "Відключення о $($pair[0])"
                eventKey = "$todayKey-off-$($pair[0])-$idSalt"
                minsLeft = $left
                intervals = $intervals; tmrIntervals = $tmrIntervals; now = $now
            }
        }
    }

    return @{
        known = $true; isOff = $false; isManual = $isManual; gav = $gavActive
        title = $displayTitle; pillLabel = $pillLabel; iconLabel = $iconLabel
        text = 'Світло є до кінця доби'
        nextEvent = ''; eventKey = ''; minsLeft = -1
        intervals = $intervals; tmrIntervals = $tmrIntervals; now = $now
    }
}

# =============================================================
# Crisp HiDPI Hover Popup Card (logical 406x158 scaled by DPI!)
# =============================================================
$LogicalW = 406
$LogicalH = 158
$popupForm = New-Object HoverPopupForm
$popupForm.Size = New-Object System.Drawing.Size(
    [int][Math]::Round($LogicalW * $script:DpiScale),
    [int][Math]::Round($LogicalH * $script:DpiScale)
)

$popupForm.Add_Shown({
    $popupForm.ApplyModernCorners([int][Math]::Round(12 * $script:DpiScale))
})

$popupForm.Add_Paint({
    param($sender, $e)
    $g = $e.Graphics
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.ScaleTransform([float]$script:DpiScale, [float]$script:DpiScale)

    $w = [float]$LogicalW
    $h = [float]$LogicalH
    $st = $script:CurrentState

    $rectAll = New-Object System.Drawing.RectangleF(0, 0, $w, $h)
    $bgGrad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rectAll,
        [System.Drawing.Color]::FromArgb(15, 23, 42),
        [System.Drawing.Color]::FromArgb(24, 34, 56),
        135.0
    )
    $g.FillRectangle($bgGrad, $rectAll)

    $accentColor = if ($st -and $st.gav) {
        [System.Drawing.Color]::FromArgb(249, 115, 22)
    } elseif ($st -and $st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin) {
        [System.Drawing.Color]::FromArgb(250, 204, 21)
    } elseif ($st -and $st.isOff) {
        [System.Drawing.Color]::FromArgb(239, 68, 68)
    } else {
        [System.Drawing.Color]::FromArgb(16, 185, 129)
    }
    $accentBrush = New-Object System.Drawing.SolidBrush $accentColor
    $g.FillRectangle($accentBrush, 0, 0, $w, 3)

    $outerPath = New-RoundedRectPath 0.5 0.5 ($w - 1) ($h - 1) 11
    $borderPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(65, 148, 163, 184)), 1
    $g.DrawPath($borderPen, $outerPath)

    $fBadge  = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $fStatus = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $fSmall  = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $fTick   = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $fNowTag = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)

    $cText     = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(241, 245, 249))
    $cMuted    = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(148, 163, 184))
    $cAmber    = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(250, 204, 21))
    $cPurple   = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(216, 180, 254))
    $cGreen    = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(52, 211, 153))
    $cGreenBar = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(16, 185, 129))
    $cRed      = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(248, 113, 113))
    $cRedBar   = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(239, 68, 68))
    $cDark     = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(15, 23, 42))

    $sfCenter = New-Object System.Drawing.StringFormat
    $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
    $sfCenter.LineAlignment = [System.Drawing.StringAlignment]::Center

    # Row 1: Address/Queue pill + Crisp status text
    $pillText = if ($st) { $st.pillLabel } else { 'Світло' }
    $pillW = [float][Math]::Min(165, [Math]::Max(68, ($g.MeasureString($pillText, $fBadge).Width + 16)))
    $pillPath = New-RoundedRectPath 14 13 $pillW 22 11
    $pillBgColor = if ($st -and $st.isManual) { [System.Drawing.Color]::FromArgb(55, 168, 85, 247) } else { [System.Drawing.Color]::FromArgb(45, 245, 158, 11) }
    $pillBg = New-Object System.Drawing.SolidBrush $pillBgColor
    $pillTextBrush = if ($st -and $st.isManual) { $cPurple } else { $cAmber }
    $g.FillPath($pillBg, $pillPath)
    $g.DrawString($pillText, $fBadge, $pillTextBrush, (New-Object System.Drawing.RectangleF(14, 13, $pillW, 22)), $sfCenter)

    $leftTxt = ''
    if ($st -and $st.minsLeft -ge 0) {
        $lh = [Math]::Floor($st.minsLeft / 60)
        $lm = $st.minsLeft % 60
        $leftTxt = if ($lh -gt 0) { " · ${lh}г ${lm}хв" } else { " · ${lm} хв!" }
    }
    $statusBrush = if ($st -and $st.isOff) { $cRed } else { $cGreen }
    $statusLine = if ($st) { "$($st.text)$leftTxt" } else { 'Завантаження...' }
    if ($st -and $st.gav) { $statusLine = "ГАВ! $statusLine" }
    $statusX = 14 + $pillW + 8
    $g.DrawString($statusLine, $fStatus, $statusBrush, (New-Object System.Drawing.RectangleF($statusX, 16, ($w - $statusX - 10), 20)))

    $nowDt = if ($st -and $st.now) { $st.now } else { Get-KyivNow }
    $timeNowStr = $nowDt.ToString('HH:mm')
    $inWarn = ($st -and $st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin)
    if ($inWarn) {
        $upsMsg = if ($st.isOff) { 'Скоро увімкнення — час перевіряти мережу / ДБЖ!' } else { 'Скоро відключення — підготуйте ДБЖ!' }
        $g.DrawString($upsMsg, $fSmall, $cAmber, 14, 39)
    }

    # Row 2: Razor-sharp 24h Rounded Bar (48 slots) with enlarged NOW slot
    $barX = 14.0
    $barY = if ($inWarn) { 74.0 } else { 65.0 }
    $barW = $w - 28.0
    $barH = 24.0
    $slots = if ($st) { Build-48Slots $st.intervals } else { New-Object bool[] 48 }
    $nowMin = $nowDt.Hour * 60 + $nowDt.Minute
    $curSlotIdx = [Math]::Min(47, [Math]::Floor($nowMin / 30))
    $stepW = $barW / 48.0

    $trackPath = New-RoundedRectPath ($barX - 2) ($barY - 2) ($barW + 4) ($barH + 4) 6
    $trackBg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(110, 2, 6, 23))
    $g.FillPath($trackBg, $trackPath)

    for ($i = 0; $i -lt 48; $i++) {
        if ($i -eq $curSlotIdx) { continue }
        $sx = [float]($barX + $i * $stepW + 0.7)
        $sw = [float]([Math]::Max(2.2, $stepW - 1.5))
        $sp = New-RoundedRectPath $sx $barY $sw $barH 2.2
        $b = if ($slots[$i]) { $cRedBar } else { $cGreenBar }
        $g.FillPath($b, $sp)
        $sp.Dispose()
    }

    $cx = [float]($barX + $curSlotIdx * $stepW - 1.8)
    $cw = [float]($stepW + 3.6)
    $cy = [float]($barY - 4.5)
    $ch = [float]($barH + 9.0)
    $curPath = New-RoundedRectPath $cx $cy $cw $ch 3.2
    $cb = if ($slots[$curSlotIdx]) { $cRedBar } else { $cGreenBar }
    $g.FillPath($cb, $curPath)
    $curPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(253, 224, 71)), 1.6
    $g.DrawPath($curPen, $curPath)

    $exactX = [float]($barX + ($nowMin / 1440.0) * $barW)
    $needlePen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 1.6
    $g.DrawLine($needlePen, $exactX, $cy - 2, $exactX, $cy + $ch + 2)

    $tagW = 38.0
    $tagX = [float][Math]::Max($barX, [Math]::Min($barX + $barW - $tagW, $exactX - ($tagW / 2)))
    $tagPath = New-RoundedRectPath $tagX ($cy - 17) $tagW 14 5
    $g.FillPath($cAmber, $tagPath)
    $g.DrawString($timeNowStr, $fNowTag, $cDark, (New-Object System.Drawing.RectangleF($tagX, $cy - 17, $tagW, 14)), $sfCenter)

    for ($hr = 0; $hr -le 24; $hr += 3) {
        $tx = [float]($barX + ($hr / 24.0) * $barW)
        if ($hr -eq 24) { $tx -= 13 } elseif ($hr -gt 0) { $tx -= 6.5 }
        $g.DrawString(('{0:D2}' -f $hr), $fTick, $cMuted, $tx, $barY + $barH + 7)
    }

    $row3Y = $barY + $barH + 25
    $todayText = if ($st -and $st.intervals -and $st.intervals.Count -gt 0) {
        'Відкл.: ' + (($st.intervals | ForEach-Object { "$($_[0])–$($_[1])" }) -join '  ·  ')
    } else {
        'Сьогодні без відключень'
    }
    $g.DrawString($todayText, $fSmall, $cText, (New-Object System.Drawing.RectangleF(14, $row3Y, $w - 28, 16)))

    if ($st -and -not $st.isManual -and $null -ne $st.tmrIntervals) {
        $tmrText = if ($st.tmrIntervals.Count -gt 0) {
            'Завтра: ' + (($st.tmrIntervals | ForEach-Object { "$($_[0])–$($_[1])" }) -join '  ·  ')
        } else {
            'Завтра без відключень'
        }
        $g.DrawString($tmrText, $fTick, $cAmber, (New-Object System.Drawing.RectangleF(14, $row3Y + 17, $w - 28, 15)))
    }

    $bgGrad.Dispose(); $accentBrush.Dispose(); $outerPath.Dispose(); $borderPen.Dispose()
    $pillPath.Dispose(); $pillBg.Dispose(); $trackPath.Dispose(); $trackBg.Dispose()
    $curPath.Dispose(); $curPen.Dispose(); $needlePen.Dispose(); $tagPath.Dispose()
    $fBadge.Dispose(); $fStatus.Dispose(); $fSmall.Dispose(); $fTick.Dispose(); $fNowTag.Dispose()
    $cText.Dispose(); $cMuted.Dispose(); $cAmber.Dispose(); $cPurple.Dispose()
    $cGreen.Dispose(); $cGreenBar.Dispose(); $cRed.Dispose(); $cRedBar.Dispose(); $cDark.Dispose()
})

$popupForm.Add_Click({ Start-Process $SiteUrl })

function Show-HoverPopup {
    if ($popupForm.Visible) { return }
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $pad = [int][Math]::Round(12 * $script:DpiScale)
    $px = $wa.Right - $popupForm.Width - $pad
    $py = $wa.Bottom - $popupForm.Height - $pad
    $popupForm.Location = New-Object System.Drawing.Point($px, $py)
    $popupForm.Show()
    $popupForm.ApplyModernCorners([int][Math]::Round(12 * $script:DpiScale))
    $popupForm.Invalidate()
}

function Get-StartupEnabled {
    $reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $val = (Get-ItemProperty -Path $reg -Name 'SvitloKharkivTray' -ErrorAction SilentlyContinue).SvitloKharkivTray
    return [bool]$val
}

function Toggle-Startup {
    $reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if (Get-StartupEnabled) {
        Remove-ItemProperty -Path $reg -Name 'SvitloKharkivTray' -ErrorAction SilentlyContinue
        return $false
    } else {
        $cmd = "wscript.exe `"$VbsLauncher`""
        Set-ItemProperty -Path $reg -Name 'SvitloKharkivTray' -Value $cmd
        return $true
    }
}

# =============================================================
# Tray Icon & Context Menu (with Site Favorites Sync!)
# =============================================================
$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miStatus    = $menu.Items.Add('Завантаження...')
$miStatus.Enabled = $false
$miSchedule  = $menu.Items.Add('Сьогодні: —')
$miSchedule.Enabled = $false
$menu.Items.Add('-') | Out-Null

# Submenu: My Created Addresses from Website (including Manual Schedules!)
$miFavs = New-Object System.Windows.Forms.ToolStripMenuItem '⭐ Мої адреси (з сайту)'
$menu.Items.Add($miFavs) | Out-Null

function Rebuild-FavoritesSubmenu {
    $miFavs.DropDownItems.Clear()
    $favs = @($script:Config.favorites)
    if ($favs.Count -gt 0) {
        foreach ($f in $favs) {
            $tag = if ([string]$f.mode -eq 'manual') { 'Ручний' } else {
                $of = [int]$f.offsetMin
                if ($of -ne 0) { "Черга $($f.queue), $(if($of -gt 0){"+$of"}else{"$of"}) хв" } else { "Черга $($f.queue)" }
            }
            $item = New-Object System.Windows.Forms.ToolStripMenuItem "$($f.name) ($tag)"
            $item.Tag = [string]$f.id
            $item.Checked = ([string]$script:Config.activeFavId -eq [string]$f.id)
            $item.Add_Click({
                $script:Config.activeFavId = [string]$this.Tag
                Save-Config
                Rebuild-FavoritesSubmenu
                Update-TrayUI
            })
            $miFavs.DropDownItems.Add($item) | Out-Null
        }
        $miFavs.DropDownItems.Add('-') | Out-Null
    }

    $miImport = New-Object System.Windows.Forms.ToolStripMenuItem '📥 Імпортувати адреси з сайту (з буфера)'
    $miImport.Add_Click({ Import-FavoritesFromClipboard | Out-Null })
    $miFavs.DropDownItems.Add($miImport) | Out-Null
}

# Queue submenu (switches back to direct queue mode)
$miQueue = New-Object System.Windows.Forms.ToolStripMenuItem 'Оберіть чергу (1.1 – 6.2)'
$queueItems = @{}
foreach ($sq in $Subqueues) {
    $item = New-Object System.Windows.Forms.ToolStripMenuItem "Черга $sq"
    $item.Tag = $sq
    $item.Add_Click({
        $script:Config.activeFavId = ''
        $script:Config.queue = $this.Tag
        Save-Config
        Rebuild-FavoritesSubmenu
        Update-TrayUI
    })
    $miQueue.DropDownItems.Add($item) | Out-Null
    $queueItems[$sq] = $item
}
$menu.Items.Add($miQueue) | Out-Null

# Offset submenu
$miOffset = New-Object System.Windows.Forms.ToolStripMenuItem 'Зсув часу'
$offsetItems = @{}
foreach ($of in $Offsets) {
    $lbl = if ($of -eq 0) { 'Без зсуву (0 хв)' } elseif ($of -gt 0) { "+$of хв" } else { "$of хв" }
    $item = New-Object System.Windows.Forms.ToolStripMenuItem $lbl
    $item.Tag = $of
    $item.Add_Click({
        $script:Config.offsetMin = [int]$this.Tag
        Save-Config
        Update-TrayUI
    })
    $miOffset.DropDownItems.Add($item) | Out-Null
    $offsetItems[$of] = $item
}
$menu.Items.Add($miOffset) | Out-Null

$miShowCard = $menu.Items.Add('📊 Показати картку графіка')
$miShowCard.Add_Click({
    $script:PinnedUntil = [DateTime]::Now.AddSeconds(4)
    $script:LeaveSince = [DateTime]::MaxValue
    Show-HoverPopup
})

$miRefresh = $menu.Items.Add('🔄 Оновити графік зараз')
$miRefresh.Add_Click({
    Fetch-Schedule | Out-Null
    Update-TrayUI
})

$miOpen = $menu.Items.Add('🌐 Відкрити сайт Світло Харків')
$miOpen.Add_Click({ Start-Process $SiteUrl })

$miStartup = New-Object System.Windows.Forms.ToolStripMenuItem 'Автозапуск з Windows (тихий)'
$miStartup.Checked = Get-StartupEnabled
$miStartup.Add_Click({
    $miStartup.Checked = Toggle-Startup
})
$menu.Items.Add($miStartup) | Out-Null

$menu.Items.Add('-') | Out-Null
$miExit = $menu.Items.Add('Вихід')
$miExit.Add_Click({
    $popupForm.Close()
    $notifyIcon.Visible = $false
    $notifyIcon.Dispose()
    if ($script:LastIconHandle -ne [IntPtr]::Zero) { [WinNative]::DestroyIcon($script:LastIconHandle) | Out-Null }
    [System.Windows.Forms.Application]::Exit()
})

$notifyIcon.ContextMenuStrip = $menu
$notifyIcon.Add_DoubleClick({ Start-Process $SiteUrl })

$notifyIcon.Add_MouseMove({
    $script:TrayAnchorPt = [System.Windows.Forms.Cursor]::Position
    $script:LeaveSince = [DateTime]::MaxValue
    if ($script:CurrentState -and $script:CurrentState.eventKey -and -not $script:AckedBellKeys.ContainsKey($script:CurrentState.eventKey)) {
        if ($script:CurrentState.minsLeft -ge 0 -and $script:CurrentState.minsLeft -le $WarnLeadMin) {
            $script:AckedBellKeys[$script:CurrentState.eventKey] = $true
            Update-TrayUI
        }
    }
    if (-not $popupForm.Visible) {
        Show-HoverPopup
    }
})

function Update-TrayUI {
    $st = Get-LiveState
    $script:CurrentState = $st
    $usingFav = ($null -ne (Get-ActiveFavorite))

    foreach ($k in $queueItems.Keys) { $queueItems[$k].Checked = (-not $usingFav -and $k -eq $script:Config.queue) }
    foreach ($k in $offsetItems.Keys) { $offsetItems[$k].Checked = ($k -eq [int]$script:Config.offsetMin) }

    $inWarnWindow = ($st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin -and $st.eventKey)
    $bellPending = ($inWarnWindow -and -not $script:AckedBellKeys.ContainsKey($st.eventKey))

    if ($bellPending) {
        $notifyIcon.Icon = New-BellWarningIcon ([bool]$st.isOff)
    } else {
        if ($st.gav) {
            $c1 = [System.Drawing.Color]::FromArgb(251, 146, 60)
            $c2 = [System.Drawing.Color]::FromArgb(234, 88, 12)
        } elseif (-not $st.known) {
            $c1 = [System.Drawing.Color]::FromArgb(148, 163, 184)
            $c2 = [System.Drawing.Color]::FromArgb(71, 85, 105)
        } elseif ($st.isOff) {
            $c1 = [System.Drawing.Color]::FromArgb(248, 113, 113)
            $c2 = [System.Drawing.Color]::FromArgb(220, 38, 38)
        } else {
            $c1 = [System.Drawing.Color]::FromArgb(52, 211, 153)
            $c2 = [System.Drawing.Color]::FromArgb(5, 150, 105)
        }
        $notifyIcon.Icon = New-StatusIcon $c1 $c2 $st.iconLabel
    }

    $leftStr = ''
    if ($st.minsLeft -ge 0) {
        $lh = [Math]::Floor($st.minsLeft / 60)
        $lm = $st.minsLeft % 60
        $leftStr = (' ({0:D2}:{1:D2})' -f [int]$lh, [int]$lm)
    }

    $gavPrefix = if ($st.gav) { 'ГАВ! ' } else { '' }
    $tip = "${gavPrefix}$($st.title)$leftStr"
    if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
    $notifyIcon.Text = $tip

    $miStatus.Text = "${gavPrefix}$($st.title) — $($st.text)$leftStr"
    if ($st.intervals -and $st.intervals.Count -gt 0) {
        $list = ($st.intervals | ForEach-Object { "$($_[0])-$($_[1])" }) -join ', '
        $miSchedule.Text = "Сьогодні: $list"
    } else {
        $miSchedule.Text = 'Сьогодні: без відключень / немає даних'
    }

    if ($popupForm.Visible) { $popupForm.Invalidate() }

    if ($inWarnWindow -and -not $script:NotifiedKeys.ContainsKey($st.eventKey)) {
        $script:NotifiedKeys[$st.eventKey] = $true
        $upsHint = if ($st.isOff) { 'Час перевіряти мережу / ДБЖ!' } else { 'Підготуйте ДБЖ!' }
        $notifyIcon.ShowBalloonTip(
            8000,
            "🔔 $($st.title) — за $($st.minsLeft) хв",
            "$($st.nextEvent). $upsHint",
            [System.Windows.Forms.ToolTipIcon]::Warning
        )
    }

    if ($st.gav -and $script:Schedule.emergency.latestGav.id -and $script:LastGavAlertId -ne $script:Schedule.emergency.latestGav.id) {
        $script:LastGavAlertId = $script:Schedule.emergency.latestGav.id
        $notifyIcon.ShowBalloonTip(
            10000,
            '🚨 УВАГА! Харківщина: ГАВ',
            'Застосовано графіки аварійних відключень електроенергії!',
            [System.Windows.Forms.ToolTipIcon]::Error
        )
    }
}

# Initial load
Rebuild-FavoritesSubmenu
Fetch-Schedule | Out-Null
Update-TrayUI

# Fast startup retry timer: if PC just booted before Wi-Fi connected, retry every 15s until today's data loads!
$bootRetryTimer = New-Object System.Windows.Forms.Timer
$bootRetryTimer.Interval = 15000
$bootRetryTimer.Add_Tick({
    if ($script:HasTodayData) {
        $bootRetryTimer.Stop()
        return
    }
    Fetch-Schedule | Out-Null
    Update-TrayUI
    if ($script:HasTodayData) { $bootRetryTimer.Stop() }
})
if (-not $script:HasTodayData) { $bootRetryTimer.Start() }

$hoverRadius = [int][Math]::Round(36 * $script:DpiScale)
$hoverWatchTimer = New-Object System.Windows.Forms.Timer
$hoverWatchTimer.Interval = 140
$hoverWatchTimer.Add_Tick({
    if (-not $popupForm.Visible) { return }
    if ([DateTime]::Now -lt $script:PinnedUntil) { return }

    $cursor = [System.Windows.Forms.Cursor]::Position
    $overPopup = $popupForm.Bounds.Contains($cursor)
    $nearTray = (
        (-not $script:TrayAnchorPt.IsEmpty) -and
        ([Math]::Abs($cursor.X - $script:TrayAnchorPt.X) -le $hoverRadius) -and
        ([Math]::Abs($cursor.Y - $script:TrayAnchorPt.Y) -le $hoverRadius)
    )

    if ($overPopup -or $nearTray) {
        $script:LeaveSince = [DateTime]::MaxValue
    } else {
        if ($script:LeaveSince -eq [DateTime]::MaxValue) {
            $script:LeaveSince = [DateTime]::Now
        } elseif (([DateTime]::Now - $script:LeaveSince).TotalMilliseconds -ge 350) {
            $popupForm.Hide()
            $script:LeaveSince = [DateTime]::MaxValue
        }
    }
})
$hoverWatchTimer.Start()

$fetchTimer = New-Object System.Windows.Forms.Timer
$fetchTimer.Interval = 300000
$fetchTimer.Add_Tick({
    Fetch-Schedule | Out-Null
    Update-TrayUI
})
$fetchTimer.Start()

$uiTimer = New-Object System.Windows.Forms.Timer
$uiTimer.Interval = 20000
$uiTimer.Add_Tick({ Update-TrayUI })
$uiTimer.Start()

[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex() | Out-Null
