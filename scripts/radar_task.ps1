<#
热点雷达 Windows 计划任务管理（当前用户、仅登录时运行、无需管理员）。

  .\scripts\radar_task.ps1 register   [-EveryHours 3] [-Drafts 3]
  .\scripts\radar_task.ps1 unregister
  .\scripts\radar_task.ps1 status
  .\scripts\radar_task.ps1 run          # 立即触发一次
#>
param(
    [Parameter(Position = 0)][ValidateSet("register", "unregister", "status", "run")][string]$Action = "status",
    [int]$EveryHours = 3,
    [int]$Drafts = 3,
    [string]$TaskName = "AI_Videos_Radar"
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$root = Split-Path -Parent $PSScriptRoot
$bat = Join-Path $PSScriptRoot "radar_run.bat"

switch ($Action) {
    "register" {
        $act = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"`"$bat`" -n $Drafts`"" -WorkingDirectory $root
        $trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) `
            -RepetitionInterval (New-TimeSpan -Hours $EveryHours)
        $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries `
            -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
        Register-ScheduledTask -TaskName $TaskName -Action $act -Trigger $trg -Settings $set `
            -Description "AI_Videos 热点雷达：每 $EveryHours 小时抓取热点并生成待审核草稿" -Force | Out-Null
        Write-Output "已注册计划任务 $TaskName（每 $EveryHours 小时，每次最多 $Drafts 条草稿）"
    }
    "unregister" {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Output "已删除计划任务 $TaskName"
    }
    "run" {
        Start-ScheduledTask -TaskName $TaskName
        Write-Output "已触发 $TaskName"
    }
    "status" {
        $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        if (-not $t) { Write-Output "未注册"; break }
        $i = Get-ScheduledTaskInfo -TaskName $TaskName
        Write-Output ("状态={0}; 上次运行={1}; 上次结果={2}; 下次运行={3}" -f $t.State, $i.LastRunTime, $i.LastTaskResult, $i.NextRunTime)
    }
}
