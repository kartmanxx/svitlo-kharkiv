# Світло Харків — Windows System Tray Widget (HiDPI / Retina crisp, zero dependencies)
# Features:
#  - Per-Monitor DPI Aware v2 + 4x supersampled tray icon (zero blur on 125%/150%/200% displays!)
#  - Native Windows 11 hardware-antialiased rounded corners & drop shadow
#  - Rock-solid hover card (no flicker, stays open while cursor rests on tray icon or card)
#  - Golden BELL warning icon 30 min before power OFF or ON (with red/green dot) until hovered

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Prevent duplicate tray instances
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\SvitloKharkivTraySingleInstance', [ref]$createdNew)
if (-not $createdNew) { exit 0 }

# Native HiDPI awareness + borderless focus-free Win11 Fluent popup + Icon handle cleanup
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
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch {}
        }
    }

    public static int GetTrayIconPixelSize() {
        // SM_CXSMICON = 49 (returns physical small icon size for current DPI, e.g. 20, 24, 32)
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
            int pref = 2; // DWMWCP_ROUND (hardware anti-aliased rounded corners + Win11 shadow)
            int hr = WinNative.DwmSetWindowAttribute(this.Handle, 33, ref pref, sizeof(int));
            int dark = 1; // DWMWA_USE_IMMERSIVE_DARK_MODE
            WinNative.DwmSetWindowAttribute(this.Handle, 20, ref dark, sizeof(int));
            if (hr == 0 && WinNative.IsWin11OrNewer()) {
                dwmOk = true;
            }
        } catch {}

        // Only clip Region on Windows 10 (on Win11 DWM gives smooth hardware AA corners!)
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

# Enable Per-Monitor DPI v2 BEFORE creating any UI controls or measuring DPI!
[WinNative]::EnableCrispDpi()
[System.Windows.Forms.Application]::EnableVisualStyles()

# Measure physical display DPI scale (1.0, 1.25, 1.5, 1.75, 2.0, etc.)
$tmpBmp = New-Object System.Drawing.Bitmap 1, 1
$tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)
$script:DpiScale = [Math]::Max(1.0, [double]$tmpG.DpiX / 96.0)
$tmpG.Dispose(); $tmpBmp.Dispose()

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$SiteUrl     = 'https://kartmanxx.github.io/svitlo-kharkiv/'
$RemoteJson  = 'https://kartmanxx.github.io/svitlo-kharkiv/data/schedule.json'
$LocalJson   = Join-Path (Split-Path -Parent $PSScriptRoot) 'data\schedule.json'
$VbsLauncher = Join-Path $PSScriptRoot 'launch_hidden.vbs'
$ConfigDir   = Join-Path $env:APPDATA 'SvitloKharkiv'
$ConfigFile  = Join-Path $ConfigDir 'config.json'
$Subqueues   = @('1.1','1.2','2.1','2.2','3.1','3.2','4.1','4.2','5.1','5.2','6.1','6.2')
$Offsets     = @(-30, -15, 0, 15, 30, 60)
$WarnLeadMin = 30

if (-not (Test-Path $ConfigDir)) { New-Item -ItemType Directory -Path $ConfigDir -Force | Out-Null }

$script:Config = @{ queue = '2.1'; offsetMin = 0 }
if (Test-Path $ConfigFile) {
    try {
        $loaded = Get-Content $ConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($loaded.queue -and ($Subqueues -contains $loaded.queue)) { $script:Config.queue = $loaded.queue }
        if ($null -ne $loaded.offsetMin) { $script:Config.offsetMin = [int]$loaded.offsetMin }
    } catch {}
}

function Save-Config {
    $script:Config | ConvertTo-Json | Set-Content -Path $ConfigFile -Encoding UTF8
}

$script:Schedule = $null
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

function Shift-Intervals($intervals, [int]$offsetMin) {
    if ($null -eq $intervals) { return $null }
    if ($offsetMin -eq 0) { return $intervals }
    $out = @()
    foreach ($pair in $intervals) {
        $s = [Math]::Max(0, [Math]::Min(1440, (TimeToMin $pair[0]) + $offsetMin))
        $e = [Math]::Max(0, [Math]::Min(1440, (TimeToMin $pair[1]) + $offsetMin))
        if ($e -gt $s) { $out += ,@((MinToTime $s), (MinToTime $e)) }
    }
    return $out
}

function Build-48Slots($intervals) {
    $slots = New-Object bool[] 48
    if ($null -eq $intervals) { return $slots }
    foreach ($pair in $intervals) {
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

function Fetch-Schedule {
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('User-Agent', 'SvitloKharkivTray/3.0')
        $raw = $wc.DownloadString("$RemoteJson?t=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())")
        $script:Schedule = $raw | ConvertFrom-Json
        return $true
    } catch {
        if (Test-Path $LocalJson) {
            try {
                $script:Schedule = Get-Content $LocalJson -Raw -Encoding UTF8 | ConvertFrom-Json
                return $true
            } catch {}
        }
        return $false
    }
}

# Downscale a 128x128 supersampled bitmap cleanly to the physical system tray icon size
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

    # Release previous GDI icon handle to prevent handle leaks
    if ($script:LastIconHandle -ne [IntPtr]::Zero) {
        [WinNative]::DestroyIcon($script:LastIconHandle) | Out-Null
    }
    $script:LastIconHandle = $hIcon
    return $icon
}

# Crisp 4x-supersampled circular status icon with subtle gradient & queue number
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

    $font = New-Object System.Drawing.Font('Segoe UI', 48, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    # Subtle text drop shadow for legibility
    $shBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 0, 0, 0))
    $g.DrawString($label, $font, $shBrush, (New-Object System.Drawing.RectangleF(0, 8, 128, 124)), $sf)
    $g.DrawString($label, $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF(0, 4, 128, 124)), $sf)

    $g.Dispose(); $grad.Dispose(); $rimPen.Dispose(); $font.Dispose(); $shBrush.Dispose()
    $icon = Convert-HiResBitmapToTrayIcon $hi
    $hi.Dispose()
    return $icon
}

# Crisp 4x-supersampled golden BELL warning icon (30 min before switch)
function New-BellWarningIcon([bool]$upcomingPowerOn) {
    $hi = New-Object System.Drawing.Bitmap 128, 128, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($hi)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    # Dark slate circle + golden ring
    $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(250, 15, 23, 42))
    $g.FillEllipse($bgBrush, 4, 4, 120, 120)
    $ringPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(250, 204, 21)), 7
    $g.DrawEllipse($ringPen, 8, 8, 112, 112)

    # Smooth golden bell shape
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

    # Corner indicator dot (green = power coming ON soon for UPS check, red = power going OFF soon)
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
    $q = $script:Config.queue
    $off = [int]$script:Config.offsetMin

    $gavActive = $false
    if ($script:Schedule -and $script:Schedule.emergency -and $script:Schedule.emergency.gavActive) {
        $gavActive = $true
    }

    $tmrIntervals = $null
    if ($script:Schedule -and $script:Schedule.days) {
        $tmrProp = $script:Schedule.days.PSObject.Properties[$tmrKey]
        if ($tmrProp) {
            $tq = $tmrProp.Value.queues.PSObject.Properties[$q]
            if ($tq) { $tmrIntervals = Shift-Intervals $tq.Value $off }
        }
    }

    if (-not $script:Schedule -or -not $script:Schedule.days) {
        return @{ known = $false; isOff = $false; gav = $gavActive; text = 'Немає даних'; nextEvent = ''; eventKey = ''; minsLeft = -1; intervals = @(); tmrIntervals = $tmrIntervals; now = $now }
    }

    $dayObj = $script:Schedule.days.PSObject.Properties[$todayKey]
    if (-not $dayObj) {
        return @{ known = $false; isOff = $false; gav = $gavActive; text = "Немає графіка на $todayKey"; nextEvent = ''; eventKey = ''; minsLeft = -1; intervals = @(); tmrIntervals = $tmrIntervals; now = $now }
    }

    $qProp = $dayObj.Value.queues.PSObject.Properties[$q]
    $rawIntervals = if ($qProp) { $qProp.Value } else { @() }
    $intervals = Shift-Intervals $rawIntervals $off

    $nowMin = $now.Hour * 60 + $now.Minute
    foreach ($pair in $intervals) {
        $s = TimeToMin $pair[0]
        $e = TimeToMin $pair[1]
        if ($nowMin -ge $s -and $nowMin -lt $e) {
            $left = $e - $nowMin
            return @{
                known = $true; isOff = $true; gav = $gavActive
                text = "Немає світла · вкл о $($pair[1])"
                nextEvent = "Увімкнення о $($pair[1])"
                eventKey = "$todayKey-on-$($pair[1])-$q-$off"
                minsLeft = $left
                intervals = $intervals
                tmrIntervals = $tmrIntervals
                now = $now
            }
        }
    }

    foreach ($pair in $intervals) {
        $s = TimeToMin $pair[0]
        if ($s -gt $nowMin) {
            $left = $s - $nowMin
            return @{
                known = $true; isOff = $false; gav = $gavActive
                text = "Світло є · відкл о $($pair[0])"
                nextEvent = "Відключення о $($pair[0])"
                eventKey = "$todayKey-off-$($pair[0])-$q-$off"
                minsLeft = $left
                intervals = $intervals
                tmrIntervals = $tmrIntervals
                now = $now
            }
        }
    }

    return @{
        known = $true; isOff = $false; gav = $gavActive
        text = 'Світло є до кінця доби'
        nextEvent = ''
        eventKey = ''
        minsLeft = -1
        intervals = $intervals
        tmrIntervals = $tmrIntervals
        now = $now
    }
}

# =============================================================
# Crisp HiDPI Hover Popup Card (logical 396x156 scaled by DPI!)
# =============================================================
$LogicalW = 396
$LogicalH = 156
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
    $q = $script:Config.queue
    $off = [int]$script:Config.offsetMin

    # Smooth Fluent dark slate gradient
    $rectAll = New-Object System.Drawing.RectangleF(0, 0, $w, $h)
    $bgGrad = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rectAll,
        [System.Drawing.Color]::FromArgb(15, 23, 42),
        [System.Drawing.Color]::FromArgb(24, 34, 56),
        135.0
    )
    $g.FillRectangle($bgGrad, $rectAll)

    # Top accent hairline (sleek subtle indicator strip)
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

    # Subtle 1px inner border
    $outerPath = New-RoundedRectPath 0.5 0.5 ($w - 1) ($h - 1) 11
    $borderPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(65, 148, 163, 184)), 1
    $g.DrawPath($borderPen, $outerPath)

    # Fonts in Pixel units (so ScaleTransform renders them razor-sharp at native physical DPI!)
    $fBadge  = New-Object System.Drawing.Font('Segoe UI', 11.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $fStatus = New-Object System.Drawing.Font('Segoe UI', 12.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $fSmall  = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $fTick   = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $fNowTag = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)

    $cText   = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(241, 245, 249))
    $cMuted  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(148, 163, 184))
    $cAmber  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(250, 204, 21))
    $cGreen  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(52, 211, 153))
    $cGreenBar = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(16, 185, 129))
    $cRed    = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(248, 113, 113))
    $cRedBar = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(239, 68, 68))
    $cDark   = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(15, 23, 42))

    $sfCenter = New-Object System.Drawing.StringFormat
    $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
    $sfCenter.LineAlignment = [System.Drawing.StringAlignment]::Center

    # Row 1: Queue pill + Crisp status text
    $offLabel = if ($off -ne 0) { if ($off -gt 0) { "+$off" } else { "$off" } } else { '' }
    $pillText = if ($offLabel) { "$q ($offLabel)" } else { "Черга $q" }
    $pillW = [float][Math]::Max(68, ($g.MeasureString($pillText, $fBadge).Width + 16))
    $pillPath = New-RoundedRectPath 14 13 $pillW 22 11
    $pillBg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(45, 245, 158, 11))
    $g.FillPath($pillBg, $pillPath)
    $g.DrawString($pillText, $fBadge, $cAmber, (New-Object System.Drawing.RectangleF(14, 13, $pillW, 22)), $sfCenter)

    $leftTxt = ''
    if ($st -and $st.minsLeft -ge 0) {
        $lh = [Math]::Floor($st.minsLeft / 60)
        $lm = $st.minsLeft % 60
        $leftTxt = if ($lh -gt 0) { " · ${lh}г ${lm}хв" } else { " · ${lm} хв!" }
    }
    $statusBrush = if ($st -and $st.isOff) { $cRed } else { $cGreen }
    $statusLine = if ($st) { "$($st.text)$leftTxt" } else { 'Завантаження...' }
    if ($st -and $st.gav) { $statusLine = "ГАВ! $statusLine" }
    $g.DrawString($statusLine, $fStatus, $statusBrush, (14 + $pillW + 9), 16)

    # Optional 30-min UPS warning line
    $nowDt = if ($st -and $st.now) { $st.now } else { Get-KyivNow }
    $timeNowStr = $nowDt.ToString('HH:mm')
    $inWarn = ($st -and $st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin)
    if ($inWarn) {
        $upsMsg = if ($st.isOff) { 'Скоро увімкнення — час перевіряти мережу / ДБЖ!' } else { 'Скоро відключення — підготуйте ДБЖ!' }
        $g.DrawString($upsMsg, $fSmall, $cAmber, 14, 39)
    }

    # Row 2: Razor-sharp 24h Rounded Bar (48 slots) with enlarged NOW slot
    $barX = 14.0
    $barY = if ($inWarn) { 73.0 } else { 64.0 }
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

    # Enlarged current 30-min slot (raised & wider + crisp gold frame + exact white needle)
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

    # Time pill above current slot
    $tagW = 38.0
    $tagX = [float][Math]::Max($barX, [Math]::Min($barX + $barW - $tagW, $exactX - ($tagW / 2)))
    $tagPath = New-RoundedRectPath $tagX ($cy - 17) $tagW 14 5
    $g.FillPath($cAmber, $tagPath)
    $g.DrawString($timeNowStr, $fNowTag, $cDark, (New-Object System.Drawing.RectangleF($tagX, $cy - 17, $tagW, 14)), $sfCenter)

    # Hour ticks 00 .. 24
    for ($hr = 0; $hr -le 24; $hr += 3) {
        $tx = [float]($barX + ($hr / 24.0) * $barW)
        if ($hr -eq 24) { $tx -= 13 } elseif ($hr -gt 0) { $tx -= 6.5 }
        $g.DrawString(('{0:D2}' -f $hr), $fTick, $cMuted, $tx, $barY + $barH + 7)
    }

    # Row 3: Crisp outage intervals
    $row3Y = $barY + $barH + 25
    $todayText = if ($st -and $st.intervals -and $st.intervals.Count -gt 0) {
        'Відкл.: ' + (($st.intervals | ForEach-Object { "$($_[0])–$($_[1])" }) -join '  ·  ')
    } else {
        'Сьогодні без відключень'
    }
    $g.DrawString($todayText, $fSmall, $cText, (New-Object System.Drawing.RectangleF(14, $row3Y, $w - 28, 16)))

    if ($st -and $null -ne $st.tmrIntervals) {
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
    $cText.Dispose(); $cMuted.Dispose(); $cAmber.Dispose(); $cGreen.Dispose(); $cGreenBar.Dispose()
    $cRed.Dispose(); $cRedBar.Dispose(); $cDark.Dispose()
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
# Tray Icon & Context Menu
# =============================================================
$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miStatus    = $menu.Items.Add('Завантаження...')
$miStatus.Enabled = $false
$miSchedule  = $menu.Items.Add('Сьогодні: —')
$miSchedule.Enabled = $false
$menu.Items.Add('-') | Out-Null

$miShowCard = $menu.Items.Add('📊 Показати картку графіка')
$miShowCard.Add_Click({
    $script:PinnedUntil = [DateTime]::Now.AddSeconds(4)
    $script:LeaveSince = [DateTime]::MaxValue
    Show-HoverPopup
})

# Queue submenu
$miQueue = New-Object System.Windows.Forms.ToolStripMenuItem 'Оберіть чергу (1.1 – 6.2)'
$queueItems = @{}
foreach ($sq in $Subqueues) {
    $item = New-Object System.Windows.Forms.ToolStripMenuItem "Черга $sq"
    $item.Tag = $sq
    $item.Add_Click({
        $script:Config.queue = $this.Tag
        Save-Config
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
    $q = $script:Config.queue

    foreach ($k in $queueItems.Keys) { $queueItems[$k].Checked = ($k -eq $q) }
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
        $notifyIcon.Icon = New-StatusIcon $c1 $c2 $q
    }

    $leftStr = ''
    if ($st.minsLeft -ge 0) {
        $lh = [Math]::Floor($st.minsLeft / 60)
        $lm = $st.minsLeft % 60
        $leftStr = (' ({0:D2}:{1:D2})' -f [int]$lh, [int]$lm)
    }

    $gavPrefix = if ($st.gav) { 'ГАВ! ' } else { '' }
    $tip = "${gavPrefix}Черга ${q}$leftStr"
    if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
    $notifyIcon.Text = $tip

    $miStatus.Text = "${gavPrefix}Черга ${q} — $($st.text)$leftStr"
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
            "🔔 Світло Харків (Черга $q) — за $($st.minsLeft) хв",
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

# Initial fetch & UI render
Fetch-Schedule | Out-Null
Update-TrayUI

# Stable hover watcher (scaled radius for HiDPI displays)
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

# Refresh remote JSON every 5 minutes
$fetchTimer = New-Object System.Windows.Forms.Timer
$fetchTimer.Interval = 300000
$fetchTimer.Add_Tick({
    Fetch-Schedule | Out-Null
    Update-TrayUI
})
$fetchTimer.Start()

# Update countdown, enlarged slot & 30-min bell check every 20 seconds
$uiTimer = New-Object System.Windows.Forms.Timer
$uiTimer.Interval = 20000
$uiTimer.Add_Tick({ Update-TrayUI })
$uiTimer.Start()

[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex() | Out-Null
