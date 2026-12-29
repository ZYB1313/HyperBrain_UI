# HyperBrain 新电脑配置脚本（Windows PowerShell 5.1+）
# 用法（PowerShell）：
#   iwr https://zyb1313.github.io/HyperBrain_UI/setup/setup.ps1 -OutFile "$env:TEMP\hb-setup.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\hb-setup.ps1"
# 可选：先设置 $env:HYPERBRAIN_DIR 指定第二大脑放在哪个文件夹。
# 脚本可以重复运行：已经做过的步骤会自动跳过。

$ErrorActionPreference = 'Stop'
$Owner = 'ZYB1313'
$Repo = 'HyperBrain'
$RepoUrl = "git@github.com:$Owner/$Repo.git"
$WebUrl = 'https://zyb1313.github.io/HyperBrain_UI/'
$SshDir = Join-Path $HOME '.ssh'
$Key = Join-Path $SshDir 'hyperbrain_ed25519'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Say($msg, $color = 'Cyan') { Write-Host $msg -ForegroundColor $color }
function Step($n, $msg) { Write-Host ''; Write-Host "[$n/5] $msg" -ForegroundColor Magenta }

Say '==== HyperBrain 第二大脑：新电脑配置 ===='

# 0. 检查 Git 和 SSH
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Say '没有找到 Git。请先从 https://git-scm.com 下载安装（一路默认），然后重新运行本脚本。' 'Red'
  exit 1
}
$sshKeygen = (Get-Command ssh-keygen -ErrorAction SilentlyContinue)
$sshExe = (Get-Command ssh -ErrorAction SilentlyContinue)
if (-not $sshKeygen -or -not $sshExe) {
  Say '没有找到 OpenSSH。请在 设置 → 应用 → 可选功能 里添加"OpenSSH 客户端"，然后重新运行。' 'Red'
  exit 1
}

# 1. 选择文件夹
Step 1 '选择第二大脑放在哪里'
$Dir = $env:HYPERBRAIN_DIR
if (-not $Dir) {
  $default = Join-Path $HOME 'HyperBrain'
  $answer = Read-Host "第二大脑放在哪个文件夹？直接回车使用 $default"
  if ($answer) { $Dir = $answer.Trim('"', ' ') } else { $Dir = $default }
}
Say "使用文件夹：$Dir"

# 2. SSH 密钥
Step 2 '准备这台电脑专用的 SSH 密钥'
if (-not (Test-Path $SshDir)) { New-Item -ItemType Directory -Path $SshDir | Out-Null }
if (Test-Path $Key) {
  Say '已经有密钥了，直接使用。'
} else {
  $comment = "hyperbrain-$env:COMPUTERNAME"
  Start-Process -FilePath $sshKeygen.Source -ArgumentList "-t ed25519 -q -f `"$Key`" -C `"$comment`" -N `"`"" -Wait -NoNewWindow
  if (-not (Test-Path $Key)) { Say '生成密钥失败。' 'Red'; exit 1 }
  Say "已生成密钥：$Key"
}
$cfgPath = Join-Path $SshDir 'config'
$cfg = ''
if (Test-Path $cfgPath) { $cfg = [IO.File]::ReadAllText($cfgPath) }
if ($cfg -notmatch 'hyperbrain_ed25519') {
  $block = "# HyperBrain: GitHub over SSH with a dedicated key`nHost github.com`n    HostName github.com`n    User git`n    IdentityFile ~/.ssh/hyperbrain_ed25519`n    IdentitiesOnly yes`n`n"
  [IO.File]::WriteAllText($cfgPath, $block + $cfg, $Utf8)
  Say '已写入 ~/.ssh/config。'
}

# 3. 把公钥加到 GitHub
Step 3 '把公钥添加到 GitHub'
function Test-GitHub {
  $out = & cmd /c "`"$($sshExe.Source)`" -o StrictHostKeyChecking=accept-new -o BatchMode=yes -T git@github.com 2>&1"
  return ($out -join "`n") -match 'successfully authenticated'
}
if (Test-GitHub) {
  Say 'GitHub 已经认识这把密钥，跳过。' 'Green'
} else {
  $pub = (Get-Content "$Key.pub" -Raw).Trim()
  try { Set-Clipboard -Value $pub; $copied = $true } catch { $copied = $false }
  Write-Host ''
  Write-Host $pub -ForegroundColor Yellow
  Write-Host ''
  if ($copied) { Say '上面这行公钥已经复制到剪贴板。' }
  Say '马上会打开 GitHub 添加密钥的页面：标题随意，把公钥粘贴到 Key 里，点 Add SSH key。'
  Start-Process 'https://github.com/settings/ssh/new'
  while ($true) {
    Read-Host '添加好以后，回到这里按回车' | Out-Null
    if (Test-GitHub) { Say '连接成功！' 'Green'; break }
    Say '还没有连上。请确认公钥已经保存到 GitHub（要加在账号的 SSH keys 里，不是仓库的 Deploy keys），然后再按回车。' 'Yellow'
  }
}

# 4. 下载第二大脑
Step 4 '下载第二大脑'
if (Test-Path (Join-Path $Dir '.git')) {
  git -C "$Dir" pull --rebase
  Say '已更新到最新。'
} else {
  $parent = Split-Path $Dir -Parent
  if ($parent -and -not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
  git clone $RepoUrl "$Dir"
}
if (-not (git -C "$Dir" config user.name)) { git -C "$Dir" config user.name $Owner }
if (-not (git -C "$Dir" config user.email)) { git -C "$Dir" config user.email "$Owner@users.noreply.github.com" }

# 5. 告诉每个智能体第二大脑在哪里
Step 5 '给这台电脑上的智能体写好全局规则'
$agentsMd = (Join-Path $Dir 'AGENTS.md')
$rules = @"
<!-- HYPERBRAIN:BEGIN（由 HyperBrain 配置脚本生成，重新运行脚本会更新这一段） -->
## HyperBrain 第二大脑

用户的第二大脑在本机文件夹 ``$Dir``（Git 仓库 ``$RepoUrl``），用来记录用户和各个 AI 智能体一起做的所有项目。

- 开始一个项目的工作前：先运行 ``git -C "$Dir" pull --rebase``，再按 ``$agentsMd`` 里的规则找到当前项目，读取它的 README.md 了解进展。
- 完成一段有意义的工作后（改了代码或文档、做了决定、解决了问题）：按 ``$agentsMd`` 的规则写会话记录、更新项目进展，然后提交并推送。
- 用户说"不要记录"时就不记录。绝对不要把密钥、令牌、密码写进第二大脑。
<!-- HYPERBRAIN:END -->
"@

function Set-HyperBrainBlock($file) {
  $dir = Split-Path $file -Parent
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $text = ''
  if (Test-Path $file) { $text = [IO.File]::ReadAllText($file) }
  $text = [regex]::Replace($text, '(?s)\r?\n?<!-- HYPERBRAIN:BEGIN.*?<!-- HYPERBRAIN:END -->\r?\n?', "`n")
  $text = $text.TrimEnd() + "`n`n" + $rules.Replace("`r`n", "`n") + "`n"
  [IO.File]::WriteAllText($file, $text.TrimStart(), $Utf8)
  Say "  已写入 $file"
}

$targets = @(
  @{ Name = 'Claude Code'; Home = (Join-Path $HOME '.claude'); File = (Join-Path $HOME '.claude\CLAUDE.md') },
  @{ Name = 'Codex'; Home = (Join-Path $HOME '.codex'); File = (Join-Path $HOME '.codex\AGENTS.md') },
  @{ Name = 'Antigravity'; Home = (Join-Path $HOME '.gemini'); File = (Join-Path $HOME '.gemini\GEMINI.md') }
)
foreach ($t in $targets) {
  if (Test-Path $t.Home) { Set-HyperBrainBlock $t.File }
  else { Say "  没有发现 $($t.Name)，跳过（以后装了再运行一次本脚本即可）。" 'DarkGray' }
}

# 6. 自动导入对话原文（可选）
Write-Host ''
Write-Host '[附加] 自动导入对话原文' -ForegroundColor Magenta
$auto = $env:HYPERBRAIN_AUTO
if (-not $auto) {
  $a = Read-Host '每 2 小时自动把 Claude Code、Codex、Antigravity 的对话原文导入第二大脑并推送到 GitHub？(Y/n)'
  if ($a -match '^(n|no|否)$') { $auto = '0' } else { $auto = '1' }
}
$taskName = 'HyperBrain 自动导入对话'
if ($auto -eq '1') {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) {
    Say '没有找到 Node.js（需要 22.5 以上版本）。请从 https://nodejs.org 安装后重新运行本脚本，自动导入才能开启。' 'Yellow'
  } else {
    $vbs = Join-Path $Dir '.auto-import.vbs'
    $logFile = Join-Path $Dir '.auto-import.log'
    $script = Join-Path $Dir 'tools\import-transcripts.mjs'
    $vbsText = @"
' 由 HyperBrain 配置脚本生成：隐藏窗口运行对话导入，结果写入 .auto-import.log
Set sh = CreateObject("WScript.Shell")
q = Chr(34)
sh.CurrentDirectory = "$Dir"
sh.Run "cmd /c " & q & q & "$($node.Source)" & q & " " & q & "$script" & q & " --all --push --quiet >> " & q & "$logFile" & q & " 2>&1" & q, 0, True
"@
    [IO.File]::WriteAllText($vbs, $vbsText, (New-Object System.Text.UnicodeEncoding($false, $true)))
    $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(10) -RepetitionInterval (New-TimeSpan -Hours 2) -RepetitionDuration (New-TimeSpan -Days 3650)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'HyperBrain：定时导入各 AI 智能体的对话原文并推送到 GitHub' -Force | Out-Null
    Say "已开启：每 2 小时自动导入一次（任务计划程序里的「$taskName」）。运行记录在 $logFile" 'Green'
    Say "  想立刻导入一次：Start-ScheduledTask -TaskName '$taskName'"
    Say "  想关闭：Unregister-ScheduledTask -TaskName '$taskName' -Confirm:`$false"
  }
} else {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false; Say '已关闭自动导入。' }
  else { Say '没有开启自动导入。以后想开启，重新运行本脚本即可。' 'DarkGray' }
}

Write-Host ''
Say '==== 全部完成！====' 'Green'
Say "第二大脑文件夹：$Dir"
Say "网页：$WebUrl"
Say '这台电脑上的智能体以后会自动按规则读写第二大脑。'
