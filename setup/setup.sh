#!/usr/bin/env bash
# HyperBrain 新电脑配置脚本（macOS / Linux）
# 用法：curl -fsSL https://zyb1313.github.io/HyperBrain_UI/setup/setup.sh | bash
# 可选：先 export HYPERBRAIN_DIR=/path 指定第二大脑放在哪个文件夹。
# 脚本可以重复运行：已经做过的步骤会自动跳过。
set -euo pipefail

OWNER=ZYB1313
REPO=HyperBrain
REPO_URL="git@github.com:$OWNER/$REPO.git"
WEB_URL="https://zyb1313.github.io/HyperBrain_UI/"
KEY="$HOME/.ssh/hyperbrain_ed25519"

say() { printf '\033[36m%s\033[0m\n' "$*"; }
step() { printf '\n\033[35m[%s/5] %s\033[0m\n' "$1" "$2"; }
ask() { local a; read -r -p "$1" a </dev/tty || true; printf '%s' "$a"; }

say "==== HyperBrain 第二大脑：新电脑配置 ===="
command -v git >/dev/null || { say "没有找到 Git，请先安装（macOS: xcode-select --install；Linux: 用包管理器安装 git）。"; exit 1; }
command -v ssh-keygen >/dev/null || { say "没有找到 OpenSSH，请先安装。"; exit 1; }

step 1 "选择第二大脑放在哪里"
DIR="${HYPERBRAIN_DIR:-}"
if [ -z "$DIR" ]; then
  a=$(ask "第二大脑放在哪个文件夹？直接回车使用 $HOME/HyperBrain：")
  DIR="${a:-$HOME/HyperBrain}"
fi
DIR="${DIR/#\~/$HOME}"
say "使用文件夹：$DIR"

step 2 "准备这台电脑专用的 SSH 密钥"
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
if [ -f "$KEY" ]; then say "已经有密钥了，直接使用。"
else ssh-keygen -t ed25519 -q -f "$KEY" -C "hyperbrain-$(hostname -s 2>/dev/null || hostname)" -N "" && say "已生成密钥：$KEY"; fi
touch "$HOME/.ssh/config" && chmod 600 "$HOME/.ssh/config"
if ! grep -q hyperbrain_ed25519 "$HOME/.ssh/config"; then
  { printf '# HyperBrain: GitHub over SSH with a dedicated key\nHost github.com\n    HostName github.com\n    User git\n    IdentityFile ~/.ssh/hyperbrain_ed25519\n    IdentitiesOnly yes\n\n'; cat "$HOME/.ssh/config"; } > "$HOME/.ssh/config.hb" && mv "$HOME/.ssh/config.hb" "$HOME/.ssh/config"
  say "已写入 ~/.ssh/config。"
fi

step 3 "把公钥添加到 GitHub"
test_gh() { ssh -o StrictHostKeyChecking=accept-new -o BatchMode=yes -T git@github.com 2>&1 | grep -q "successfully authenticated"; }
if test_gh; then say "GitHub 已经认识这把密钥，跳过。"
else
  PUB=$(cat "$KEY.pub")
  printf '\n\033[33m%s\033[0m\n\n' "$PUB"
  if command -v pbcopy >/dev/null; then printf '%s' "$PUB" | pbcopy && say "公钥已经复制到剪贴板。"
  elif command -v xclip >/dev/null; then printf '%s' "$PUB" | xclip -selection clipboard && say "公钥已经复制到剪贴板。"; fi
  say "请打开 https://github.com/settings/ssh/new ：标题随意，把公钥粘贴到 Key 里，点 Add SSH key。"
  (command -v open >/dev/null && open "https://github.com/settings/ssh/new") || (command -v xdg-open >/dev/null && xdg-open "https://github.com/settings/ssh/new" >/dev/null 2>&1) || true
  until test_gh; do
    ask "添加好以后，回到这里按回车" >/dev/null
    test_gh && break
    say "还没有连上。请确认公钥已经加在账号的 SSH keys 里（不是仓库的 Deploy keys），然后再按回车。"
  done
  say "连接成功！"
fi

step 4 "下载第二大脑"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --rebase && say "已更新到最新。"
else mkdir -p "$(dirname "$DIR")" && git clone "$REPO_URL" "$DIR"; fi
git -C "$DIR" config user.name >/dev/null || git -C "$DIR" config user.name "$OWNER"
git -C "$DIR" config user.email >/dev/null || git -C "$DIR" config user.email "$OWNER@users.noreply.github.com"

step 5 "给这台电脑上的智能体写好全局规则"
RULES=$(cat <<EOF
<!-- HYPERBRAIN:BEGIN（由 HyperBrain 配置脚本生成，重新运行脚本会更新这一段） -->
## HyperBrain 第二大脑

用户的第二大脑在本机文件夹 \`$DIR\`（Git 仓库 \`$REPO_URL\`），用来记录用户和各个 AI 智能体一起做的所有项目。

- 开始一个项目的工作前：先运行 \`git -C "$DIR" pull --rebase\`，再按 \`$DIR/AGENTS.md\` 里的规则找到当前项目，读取它的 README.md 了解进展。
- 完成一段有意义的工作后（改了代码或文档、做了决定、解决了问题）：按 \`$DIR/AGENTS.md\` 的规则写会话记录、更新项目进展，然后提交并推送。
- 用户说"不要记录"时就不记录。绝对不要把密钥、令牌、密码写进第二大脑。
<!-- HYPERBRAIN:END -->
EOF
)
set_block() {
  local file="$1"; mkdir -p "$(dirname "$file")"; touch "$file"
  # Drop any old HyperBrain block and trailing blank lines, then append the new block.
  awk '/<!-- HYPERBRAIN:BEGIN/{skip=1} !skip{l[++n]=$0} /<!-- HYPERBRAIN:END -->/{skip=0}
       END{while(n>0 && l[n]=="") n--; for(i=1;i<=n;i++) print l[i]}' "$file" > "$file.hb"
  { cat "$file.hb"; if [ -s "$file.hb" ]; then printf '\n'; fi; printf '%s\n' "$RULES"; } > "$file" && rm -f "$file.hb"
  say "  已写入 $file"
}
for pair in "Claude Code|$HOME/.claude|$HOME/.claude/CLAUDE.md" "Codex|$HOME/.codex|$HOME/.codex/AGENTS.md" "Antigravity|$HOME/.gemini|$HOME/.gemini/GEMINI.md"; do
  IFS='|' read -r name home file <<<"$pair"
  if [ -d "$home" ]; then set_block "$file"; else say "  没有发现 $name，跳过（以后装了再运行一次本脚本即可）。"; fi
done

printf '\n\033[35m[附加] 自动导入对话原文\033[0m\n'
AUTO="${HYPERBRAIN_AUTO:-}"
if [ -z "$AUTO" ]; then
  a=$(ask "每 2 小时自动把 Claude Code、Codex、Antigravity 的对话原文导入第二大脑并推送到 GitHub？(Y/n) ")
  case "$a" in n|N|no|否) AUTO=0 ;; *) AUTO=1 ;; esac
fi
CRON_TAG="# HYPERBRAIN_AUTO"
if [ "$AUTO" = 1 ]; then
  if ! command -v node >/dev/null; then say "没有找到 Node.js（需要 22.5 以上），安装后重新运行本脚本才能开启自动导入。"
  elif ! command -v crontab >/dev/null; then say "这台电脑没有 crontab，无法开启自动导入。"
  else
    LINE="0 */2 * * * export PATH=\"$PATH\"; cd \"$DIR\" && \"$(command -v node)\" tools/import-transcripts.mjs --all --push --quiet >> \"$DIR/.auto-import.log\" 2>&1 $CRON_TAG"
    { crontab -l 2>/dev/null | grep -v "$CRON_TAG"; printf '%s\n' "$LINE"; } | crontab -
    say "已开启：每 2 小时自动导入一次。运行记录在 $DIR/.auto-import.log；想关闭就重新运行本脚本并回答 n。"
  fi
else
  if crontab -l 2>/dev/null | grep -q "$CRON_TAG"; then crontab -l | grep -v "$CRON_TAG" | crontab - ; say "已关闭自动导入。"; fi
fi

printf '\n'
say "==== 全部完成！===="
say "第二大脑文件夹：$DIR"
say "网页：$WEB_URL"
say "这台电脑上的智能体以后会自动按规则读写第二大脑。"
