# Світло Харків — Windows System Tray Widget (zero dependencies, built-in .NET WinForms)
# Displays live power status near the Windows clock, countdown tooltip, 15-min notifications,
# queue picker (1.1-6.2), time offset, and optional Windows startup toggle.

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$SiteUrl     = 'https://kartmanxx.github.io/svitlo-kharkiv/'
$RemoteJson  = 'https://kartmanxx.github.io/svitlo-kharkiv/data/schedule.json'
$LocalJson   = Join-Path (Split-Path -Parent $PSScriptRoot) 'data\schedule.json'
$ConfigDir   = Join-Path $env:APPDATA 'SvitloKharkiv'
$ConfigFile  = Join-Path $ConfigDir 'config.json'
$Subqueues   = @('1.1','1.2','2.1','2.2','3.1','3.2','4.1','4.2','5.1','5.2','6.1','6.2')
$Offsets     = @(-30, -15, 0, 15, 30, 60)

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
$script:LastGavAlertId = ''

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

function Fetch-Schedule {
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add('User-Agent', 'SvitloKharkivTray/1.0')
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

    $g.Dispose()
    $brush.Dispose()
    $font.Dispose()
    $hIcon = $bmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($hIcon)
    $bmp.Dispose()
    return $icon
}

function Get-LiveState {
    $now = Get-KyivNow
    $todayKey = $now.ToString('yyyy-MM-dd')
    $q = $script:Config.queue
    $off = [int]$script:Config.offsetMin

    $gavActive = $false
    if ($script:Schedule -and $script:Schedule.emergency -and $script:Schedule.emergency.gavActive) {
        $gavActive = $true
    }

    if (-not $script:Schedule -or -not $script:Schedule.days) {
        return @{ known = $false; isOff = $false; gav = $gavActive; text = 'Немає даних'; intervals = @(); minsLeft = -1 }
    }

    $dayObj = $script:Schedule.days.PSObject.Properties[$todayKey]
    if (-not $dayObj) {
        return @{ known = $false; isOff = $false; gav = $gavActive; text = "Немає графіка на $todayKey"; intervals = @(); minsLeft = -1 }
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
                text = "Немає світла · увімк. о $($pair[1])"
                nextEvent = "Увімкнення о $($pair[1])"
                minsLeft = $left
                intervals = $intervals
            }
        }
    }

    foreach ($pair in $intervals) {
        $s = TimeToMin $pair[0]
        if ($s -gt $nowMin) {
            $left = $s - $nowMin
            return @{
                known = $true; isOff = $false; gav = $gavActive
                text = "Світло є · відкл. о $($pair[0])"
                nextEvent = "Відключення о $($pair[0])"
                minsLeft = $left
                intervals = $intervals
            }
        }
    }

    return @{
        known = $true; isOff = $false; gav = $gavActive
        text = 'Світло є до кінця доби'
        nextEvent = ''
        minsLeft = -1
        intervals = $intervals
    }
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
        $cmd = "powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
        Set-ItemProperty -Path $reg -Name 'SvitloKharkivTray' -Value $cmd
        return $true
    }
}

# Build Tray Icon & Context Menu
$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miStatus    = $menu.Items.Add('Завантаження...')
$miStatus.Enabled = $false
$miSchedule  = $menu.Items.Add('Сьогодні: —')
$miSchedule.Enabled = $false
$menu.Items.Add('-') | Out-Null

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

$miStartup = New-Object System.Windows.Forms.ToolStripMenuItem 'Автозапуск з Windows'
$miStartup.Checked = Get-StartupEnabled
$miStartup.Add_Click({
    $miStartup.Checked = Toggle-Startup
})
$menu.Items.Add($miStartup) | Out-Null

$menu.Items.Add('-') | Out-Null
$miExit = $menu.Items.Add('Вихід')
$miExit.Add_Click({
    $notifyIcon.Visible = $false
    $notifyIcon.Dispose()
    [System.Windows.Forms.Application]::Exit()
})

$notifyIcon.ContextMenuStrip = $menu
$notifyIcon.Add_DoubleClick({ Start-Process $SiteUrl })

function Update-TrayUI {
    $st = Get-LiveState
    $q = $script:Config.queue

    foreach ($k in $queueItems.Keys) { $queueItems[$k].Checked = ($k -eq $q) }
    foreach ($k in $offsetItems.Keys) { $offsetItems[$k].Checked = ($k -eq [int]$script:Config.offsetMin) }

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

    $leftStr = ''
    if ($st.minsLeft -ge 0) {
        $lh = [Math]::Floor($st.minsLeft / 60)
        $lm = $st.minsLeft % 60
        $leftStr = (' ({0:D2}:{1:D2})' -f [int]$lh, [int]$lm)
    }

    $gavPrefix = if ($st.gav) { 'ГАВ! ' } else { '' }
    $tip = "${gavPrefix}Черга ${q}: $($st.text)$leftStr"
    if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
    $notifyIcon.Text = $tip

    $miStatus.Text = "${gavPrefix}Черга ${q} — $($st.text)$leftStr"
    if ($st.intervals -and $st.intervals.Count -gt 0) {
        $list = ($st.intervals | ForEach-Object { "$($_[0])-$($_[1])" }) -join ', '
        $miSchedule.Text = "Сьогодні: $list"
    } else {
        $miSchedule.Text = 'Сьогодні: без відключень / немає даних'
    }

    # 15-minute warning balloon notification
    $todayKey = (Get-KyivNow).ToString('yyyy-MM-dd')
    if ($st.known -and $st.minsLeft -le 15 -and $st.minsLeft -ge 12 -and $st.nextEvent) {
        $nKey = "$todayKey-$q-$($st.nextEvent)"
        if (-not $script:NotifiedKeys.ContainsKey($nKey)) {
            $script:NotifiedKeys[$nKey] = $true
            $notifyIcon.ShowBalloonTip(
                8000,
                "⚡ Світло Харків (Черга $q)",
                "Через $($st.minsLeft) хв: $($st.nextEvent)",
                [System.Windows.Forms.ToolTipIcon]::Warning
            )
        }
    }

    # Alert once if GAV becomes active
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

# Refresh remote JSON every 5 minutes
$fetchTimer = New-Object System.Windows.Forms.Timer
$fetchTimer.Interval = 300000
$fetchTimer.Add_Tick({
    Fetch-Schedule | Out-Null
    Update-TrayUI
})
$fetchTimer.Start()

# Update countdown & 15-min notification check every 30 seconds
$uiTimer = New-Object System.Windows.Forms.Timer
$uiTimer.Interval = 30000
$uiTimer.Add_Tick({ Update-TrayUI })
$uiTimer.Start()

[System.Windows.Forms.Application]::Run()
