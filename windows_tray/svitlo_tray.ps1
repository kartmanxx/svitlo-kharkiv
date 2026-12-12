# Світло Харків — Windows System Tray Widget (zero dependencies, no console window)
# Features:
#  - Completely silent background launch via launch_hidden.vbs (no black window)
#  - Hover over tray icon -> sleek graphic 24h red/green schedule popup with enlarged current-time slot
#  - 30 minutes before power OFF or ON -> icon switches to a golden BELL (with red/green dot)
#    until you hover your mouse over it (ideal for UPS / inverter users!)
#  - Windows toast/balloon notifications, queue selector (1.1-6.2), time offset, startup toggle

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Prevent duplicate tray instances
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\SvitloKharkivTraySingleInstance', [ref]$createdNew)
if (-not $createdNew) { exit 0 }

# Helper WinForms subclass: borderless popup that shows WITHOUT stealing window focus
$popupTypeCode = @"
using System;
using System.Drawing;
using System.Windows.Forms;

public class HoverPopupForm : Form {
    public HoverPopupForm() {
        this.FormBorderStyle = FormBorderStyle.None;
        this.ShowInTaskbar = false;
        this.TopMost = true;
        this.StartPosition = FormStartPosition.Manual;
        this.DoubleBuffered = true;
        this.BackColor = Color.FromArgb(15, 23, 42);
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
Add-Type -TypeDefinition $popupTypeCode -ReferencedAssemblies System.Windows.Forms, System.Drawing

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
$script:LastMouseOverTray = [DateTime]::MinValue
$script:CurrentState = $null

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

function Fetch-Schedule {
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('User-Agent', 'SvitloKharkivTray/2.0')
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

# Normal circular status icon with queue label
function New-StatusIcon([System.Drawing.Color]$bgColor, [string]$label) {
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $brush = New-Object System.Drawing.SolidBrush $bgColor
    $g.FillEllipse($brush, 1, 1, 30, 30)

    $font = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
    $g.DrawString($label, $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF(0, 1, 32, 31)), $sf)

    $g.Dispose(); $brush.Dispose(); $font.Dispose()
    $hIcon = $bmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($hIcon)
    $bmp.Dispose()
    return $icon
}

# Golden BELL warning icon (30 min before switch) with red/green action dot
function New-BellWarningIcon([bool]$upcomingPowerOn) {
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    # Dark circular backdrop for crisp visibility on light & dark taskbars
    $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(240, 15, 23, 42))
    $g.FillEllipse($bgBrush, 1, 1, 30, 30)
    $ringPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(250, 204, 21)), 2
    $g.DrawEllipse($ringPen, 2, 2, 28, 28)

    # Bell body polygon + dome
    $bellBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(250, 204, 21))
    $g.FillEllipse($bellBrush, 14, 5, 4, 4)
    $g.FillPie($bellBrush, 9, 8, 14, 14, 180, 180)
    $pts = @(
        (New-Object System.Drawing.PointF(9, 15)),
        (New-Object System.Drawing.PointF(23, 15)),
        (New-Object System.Drawing.PointF(25, 22)),
        (New-Object System.Drawing.PointF(7, 22))
    )
    $g.FillPolygon($bellBrush, $pts)
    # Clapper
    $g.FillEllipse($bellBrush, 13, 23, 6, 4)

    # Corner indicator dot: GREEN = power coming ON soon (check grid for UPS!), RED = power going OFF soon
    $dotColor = if ($upcomingPowerOn) { [System.Drawing.Color]::FromArgb(16, 185, 129) } else { [System.Drawing.Color]::FromArgb(239, 68, 68) }
    $dotBrush = New-Object System.Drawing.SolidBrush $dotColor
    $g.FillEllipse([System.Drawing.Brushes]::White, 20, 2, 11, 11)
    $g.FillEllipse($dotBrush, 21, 3, 9, 9)

    $g.Dispose(); $bgBrush.Dispose(); $ringPen.Dispose(); $bellBrush.Dispose(); $dotBrush.Dispose()
    $hIcon = $bmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($hIcon)
    $bmp.Dispose()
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
                text = "Немає світла · увімкнення о $($pair[1])"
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
                text = "Світло є · відключення о $($pair[0])"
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
# Graphic Hover Popup Card (Green/Red 24h bar + Enlarged NOW!)
# =============================================================
$popupForm = New-Object HoverPopupForm
$popupForm.Size = New-Object System.Drawing.Size(440, 218)

$popupForm.Add_Paint({
    param($sender, $e)
    $g = $e.Graphics
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

    $w = $sender.Width
    $h = $sender.Height
    $st = $script:CurrentState
    $q = $script:Config.queue
    $off = [int]$script:Config.offsetMin

    # Dark card background + subtle border
    $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(15, 23, 42))
    $g.FillRectangle($bgBrush, 0, 0, $w, $h)
    $borderColor = if ($st -and $st.gav) {
        [System.Drawing.Color]::FromArgb(249, 115, 22)
    } elseif ($st -and $st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin) {
        [System.Drawing.Color]::FromArgb(250, 204, 21)
    } elseif ($st -and $st.isOff) {
        [System.Drawing.Color]::FromArgb(239, 68, 68)
    } else {
        [System.Drawing.Color]::FromArgb(16, 185, 129)
    }
    $borderPen = New-Object System.Drawing.Pen $borderColor, 2
    $g.DrawRectangle($borderPen, 1, 1, $w - 2, $h - 2)

    $fTitle  = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
    $fStatus = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)
    $fSmall  = New-Object System.Drawing.Font('Segoe UI', 8)
    $fTick   = New-Object System.Drawing.Font('Segoe UI', 7.5)
    $fNowTag = New-Object System.Drawing.Font('Segoe UI', 7.5, [System.Drawing.FontStyle]::Bold)

    $cText   = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(241, 245, 249))
    $cMuted  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(148, 163, 184))
    $cAmber  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(250, 204, 21))
    $cGreen  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(16, 185, 129))
    $cRed    = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(239, 68, 68))

    # Top title + Queue pill
    $offLabel = if ($off -ne 0) { if ($off -gt 0) { " (+$off хв)" } else { " ($off хв)" } } else { '' }
    $g.DrawString("Світло Харків  ·  Черга $q$offLabel", $fTitle, $cText, 14, 10)

    $nowDt = if ($st -and $st.now) { $st.now } else { Get-KyivNow }
    $timeNowStr = $nowDt.ToString('HH:mm')
    $sfRight = New-Object System.Drawing.StringFormat
    $sfRight.Alignment = [System.Drawing.StringAlignment]::Far
    $g.DrawString("Київ $timeNowStr", $fSmall, $cAmber, (New-Object System.Drawing.RectangleF(14, 13, $w - 28, 20)), $sfRight)

    # Status line
    $statusBrush = if ($st -and $st.isOff) { $cRed } else { $cGreen }
    $leftTxt = ''
    if ($st -and $st.minsLeft -ge 0) {
        $lh = [Math]::Floor($st.minsLeft / 60)
        $lm = $st.minsLeft % 60
        $leftTxt = if ($lh -gt 0) { " (через ${lh} год ${lm} хв)" } else { " (через ${lm} хв!)" }
    }
    $statusLine = if ($st) { "$($st.text)$leftTxt" } else { 'Завантаження...' }
    if ($st -and $st.gav) { $statusLine = "ГАВ! $statusLine" }
    $g.DrawString($statusLine, $fStatus, $statusBrush, 14, 36)

    # 30-min UPS check alert hint
    if ($st -and $st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin) {
        $upsMsg = if ($st.isOff) { '🔔 Скоро увімкнення — час перевіряти мережу / ДБЖ!' } else { '🔔 Скоро відключення — підготуйте ДБЖ!' }
        $g.DrawString($upsMsg, $fSmall, $cAmber, 14, 56)
    }

    # 24h Graphic Bar (48 slots) — with ENLARGED current-time slot!
    $barX = 14
    $barY = 92
    $barW = $w - 28
    $barH = 28
    $slots = if ($st) { Build-48Slots $st.intervals } else { New-Object bool[] 48 }
    $nowMin = $nowDt.Hour * 60 + $nowDt.Minute
    $curSlotIdx = [Math]::Min(47, [Math]::Floor($nowMin / 30))
    $stepW = $barW / 48.0

    # Draw regular 47 slots first
    for ($i = 0; $i -lt 48; $i++) {
        if ($i -eq $curSlotIdx) { continue }
        $sx = [float]($barX + $i * $stepW)
        $sw = [float]([Math]::Max(2.0, $stepW - 1.5))
        $b = if ($slots[$i]) { $cRed } else { $cGreen }
        $g.FillRectangle($b, $sx, $barY, $sw, $barH)
    }

    # Draw CURRENT slot ENLARGED (taller, wider, bright white-gold outline + time label above)
    $cx = [float]($barX + $curSlotIdx * $stepW - 2.0)
    $cw = [float]($stepW + 3.0)
    $cy = [float]($barY - 6)
    $ch = [float]($barH + 12)
    $cb = if ($slots[$curSlotIdx]) { $cRed } else { $cGreen }
    $g.FillRectangle($cb, $cx, $cy, $cw, $ch)
    $curPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(253, 224, 71)), 2
    $g.DrawRectangle($curPen, $cx, $cy, $cw, $ch)

    # Exact current-minute vertical needle inside current slot + time pill above
    $exactX = [float]($barX + ($nowMin / 1440.0) * $barW)
    $needlePen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 2
    $g.DrawLine($needlePen, $exactX, $cy - 3, $exactX, $cy + $ch + 3)

    $tagW = 40
    $tagX = [Math]::Max($barX, [Math]::Min($barX + $barW - $tagW, $exactX - ($tagW / 2)))
    $g.FillRectangle($cAmber, $tagX, $cy - 18, $tagW, 14)
    $darkBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(15, 23, 42))
    $sfCenter = New-Object System.Drawing.StringFormat
    $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
    $g.DrawString($timeNowStr, $fNowTag, $darkBrush, (New-Object System.Drawing.RectangleF($tagX, $cy - 18, $tagW, 14)), $sfCenter)

    # Hour ticks 00 .. 24
    for ($hr = 0; $hr -le 24; $hr += 3) {
        $tx = [float]($barX + ($hr / 24.0) * $barW)
        if ($hr -eq 24) { $tx -= 16 } elseif ($hr -gt 0) { $tx -= 8 }
        $g.DrawString(('{0:D2}' -f $hr), $fTick, $cMuted, $tx, $barY + $barH + 9)
    }

    # Intervals list (today + tomorrow if available)
    $todayText = if ($st -and $st.intervals -and $st.intervals.Count -gt 0) {
        'Сьогодні відкл.: ' + (($st.intervals | ForEach-Object { "$($_[0])–$($_[1])" }) -join ', ')
    } else {
        'Сьогодні: без відключень'
    }
    $g.DrawString($todayText, $fSmall, $cText, (New-Object System.Drawing.RectangleF(14, 146, $w - 28, 32)))

    if ($st -and $null -ne $st.tmrIntervals) {
        $tmrText = if ($st.tmrIntervals.Count -gt 0) {
            'Завтра відкл.: ' + (($st.tmrIntervals | ForEach-Object { "$($_[0])–$($_[1])" }) -join ', ')
        } else {
            'Завтра: без відключень'
        }
        $g.DrawString($tmrText, $fSmall, $cAmber, (New-Object System.Drawing.RectangleF(14, 174, $w - 28, 22)))
    } else {
        $g.DrawString('Клік по картці — відкрити сайт · ПКМ по іконці — змінити чергу', $fTick, $cMuted, 14, 194)
    }

    $bgBrush.Dispose(); $borderPen.Dispose(); $fTitle.Dispose(); $fStatus.Dispose(); $fSmall.Dispose()
    $fTick.Dispose(); $fNowTag.Dispose(); $cText.Dispose(); $cMuted.Dispose(); $cAmber.Dispose()
    $cGreen.Dispose(); $cRed.Dispose(); $curPen.Dispose(); $needlePen.Dispose(); $darkBrush.Dispose()
})

$popupForm.Add_Click({ Start-Process $SiteUrl })

function Show-HoverPopup {
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $px = $wa.Right - $popupForm.Width - 12
    $py = $wa.Bottom - $popupForm.Height - 10
    $popupForm.Location = New-Object System.Drawing.Point($px, $py)
    if (-not $popupForm.Visible) { $popupForm.Show() }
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
    $script:LastMouseOverTray = [DateTime]::Now.AddSeconds(4)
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
    [System.Windows.Forms.Application]::Exit()
})

$notifyIcon.ContextMenuStrip = $menu
$notifyIcon.Add_DoubleClick({ Start-Process $SiteUrl })

# On mouse hover over tray icon:
#  1) Show graphic 24h popup card
#  2) Acknowledge active 30-min bell warning so icon returns from bell to normal status
$notifyIcon.Add_MouseMove({
    $script:LastMouseOverTray = [DateTime]::Now
    if ($script:CurrentState -and $script:CurrentState.eventKey -and -not $script:AckedBellKeys.ContainsKey($script:CurrentState.eventKey)) {
        if ($script:CurrentState.minsLeft -ge 0 -and $script:CurrentState.minsLeft -le $WarnLeadMin) {
            $script:AckedBellKeys[$script:CurrentState.eventKey] = $true
            Update-TrayUI
        }
    }
    Show-HoverPopup
})

function Update-TrayUI {
    $st = Get-LiveState
    $script:CurrentState = $st
    $q = $script:Config.queue

    foreach ($k in $queueItems.Keys) { $queueItems[$k].Checked = ($k -eq $q) }
    foreach ($k in $offsetItems.Keys) { $offsetItems[$k].Checked = ($k -eq [int]$script:Config.offsetMin) }

    # Check if we should show the 30-minute BELL warning icon (until hovered!)
    $inWarnWindow = ($st.known -and $st.minsLeft -ge 0 -and $st.minsLeft -le $WarnLeadMin -and $st.eventKey)
    $bellPending = ($inWarnWindow -and -not $script:AckedBellKeys.ContainsKey($st.eventKey))

    if ($bellPending) {
        $notifyIcon.Icon = New-BellWarningIcon ([bool]$st.isOff)
    } else {
        $color = if ($st.gav) {
            [System.Drawing.Color]::FromArgb(249, 115, 22)
        } elseif (-not $st.known) {
            [System.Drawing.Color]::FromArgb(100, 116, 139)
        } elseif ($st.isOff) {
            [System.Drawing.Color]::FromArgb(239, 68, 68)
        } else {
            [System.Drawing.Color]::FromArgb(16, 185, 129)
        }
        $notifyIcon.Icon = New-StatusIcon $color $q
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

    # 30-minute Windows notification (fires once per event)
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

    # GAV alert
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

# Auto-hide hover popup once cursor leaves both tray area and popup card
$hoverWatchTimer = New-Object System.Windows.Forms.Timer
$hoverWatchTimer.Interval = 220
$hoverWatchTimer.Add_Tick({
    if ($popupForm.Visible) {
        $cursor = [System.Windows.Forms.Cursor]::Position
        $overPopup = $popupForm.Bounds.Contains($cursor)
        $sinceTrayHover = ([DateTime]::Now - $script:LastMouseOverTray).TotalMilliseconds
        if (-not $overPopup -and $sinceTrayHover -gt 550) {
            $popupForm.Hide()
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
