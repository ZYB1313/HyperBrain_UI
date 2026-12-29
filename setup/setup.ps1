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

用户的第二大脑在本机文件夹 ``$Dir``（Git 仓库 ``$RepoUrl``），记录用户和各个 AI 一起做的项目。**按需使用，节省 token：**

- **只在要动手做项目里的事时**（改代码或文档、排查问题、出方案）读一次：运行 ``node "$Dir\tools\brief.mjs" --here --agent <你的ID>``，约 20 行（进展、下一步、待接手的交接单）。一次对话只读一次。打招呼、闲聊、一般问答、和项目无关的事都不读；它说当前文件夹不属于任何项目就到此为止。不要整篇读 AGENTS.md。
- **只在做完有实际成果的工作时记一条**（改了文件、做了决定、解决了问题），在收尾时记，一次对话最多一条：``node "$Dir\tools\record.mjs" --here --agent <你的ID> --title "<标题>" --body-file <UTF-8 临时文件> [--progress "<一条进展>"]... [--next "<一条下一步>"]...``。正文写 3–8 行要点；``--progress``/``--next`` 会整节替换项目 README 的那一节，没变化就不加。闲聊、问答、一两行的小改动、用户说"不要记录"都不记。
- 用户要"读取某项目某时段的上下文"时：运行 ``node "$Dir\tools\context.mjs" "<项目名>" --agent <你的ID> --since <开始日期> --until <结束日期>``，读到最后"结束"那一行，只用这份输出。
- 用户说"接手/交接给某个 AI"或问"当初为什么……"时：才去读 ``$Dir\AGENTS.md`` 里对应的那一小节，按它运行 ``tools\handoff.mjs`` 或 ``tools\why.mjs``。
- 绝对不要把密钥、令牌、密码写进第二大脑。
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
  @{ Name = 'Antigravity / Gemini CLI'; Home = (Join-Path $HOME '.gemini'); File = (Join-Path $HOME '.gemini\GEMINI.md') },
  @{ Name = 'Qwen Code'; Home = (Join-Path $HOME '.qwen'); File = (Join-Path $HOME '.qwen\QWEN.md') },
  @{ Name = 'opencode'; Home = (Join-Path $HOME '.config\opencode'); File = (Join-Path $HOME '.config\opencode\AGENTS.md') },
  @{ Name = 'Windsurf'; Home = (Join-Path $HOME '.codeium\windsurf'); File = (Join-Path $HOME '.codeium\windsurf\memories\global_rules.md') }
)
foreach ($t in $targets) {
  if (Test-Path $t.Home) { Set-HyperBrainBlock $t.File }
  else { Say "  没有发现 $($t.Name)，跳过（以后装了再运行一次本脚本即可）。" 'DarkGray' }
}

# 自动导入对话原文：默认关闭，这个脚本不会开启它。
Write-Host ''
Say '自动导入对话原文默认是关闭的。确实需要时，在网页「设置 → 自动导入」里开启（需要二次确认）。' 'DarkGray'

Write-Host ''
Say '==== 全部完成！====' 'Green'
Say "第二大脑文件夹：$Dir"
Say "网页：$WebUrl"
Say '这台电脑上的智能体以后会自动按规则读写第二大脑。'
