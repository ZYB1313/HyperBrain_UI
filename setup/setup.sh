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

用户的第二大脑在本机文件夹 \`$DIR\`（Git 仓库 \`$REPO_URL\`），记录用户和各个 AI 一起做的项目。**按需使用，节省 token：**

- **只在要动手做项目里的事时**（改代码或文档、排查问题、出方案）读一次：运行 \`node "$DIR/tools/brief.mjs" --here --agent <你的ID>\`，约 20 行（进展、下一步、待接手的交接单）。一次对话只读一次。打招呼、闲聊、一般问答、和项目无关的事都不读；它说当前文件夹不属于任何项目就到此为止。不要整篇读 AGENTS.md。
- **只在做完有实际成果的工作时记一条**（改了文件、做了决定、解决了问题），在收尾时记，一次对话最多一条：\`node "$DIR/tools/record.mjs" --here --agent <你的ID> --title "<标题>" --body-file <UTF-8 临时文件> [--progress "<一条进展>"]... [--next "<一条下一步>"]...\`。正文写 3–8 行要点；\`--progress\`/\`--next\` 会整节替换项目 README 的那一节，没变化就不加。闲聊、问答、一两行的小改动、用户说"不要记录"都不记。
- 用户要"读取某项目某时段的上下文"时：运行 \`node "$DIR/tools/context.mjs" "<项目名>" --agent <你的ID> --since <开始日期> --until <结束日期>\`，读到最后"结束"那一行，只用这份输出。
- 用户说"接手/交接给某个 AI"或问"当初为什么……"时：才去读 \`$DIR/AGENTS.md\` 里对应的那一小节，按它运行 \`tools/handoff.mjs\` 或 \`tools/why.mjs\`。
- 绝对不要把密钥、令牌、密码写进第二大脑。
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
for pair in "Claude Code|$HOME/.claude|$HOME/.claude/CLAUDE.md" "Codex|$HOME/.codex|$HOME/.codex/AGENTS.md" "Antigravity / Gemini CLI|$HOME/.gemini|$HOME/.gemini/GEMINI.md" \
  "Qwen Code|$HOME/.qwen|$HOME/.qwen/QWEN.md" "opencode|$HOME/.config/opencode|$HOME/.config/opencode/AGENTS.md" \
  "Windsurf|$HOME/.codeium/windsurf|$HOME/.codeium/windsurf/memories/global_rules.md"; do
  IFS='|' read -r name home file <<<"$pair"
  if [ -d "$home" ]; then set_block "$file"; else say "  没有发现 $name，跳过（以后装了再运行一次本脚本即可）。"; fi
done

say "自动导入对话原文默认是关闭的。确实需要时，在网页「设置 → 自动导入」里开启（需要二次确认）。"

printf '\n'
say "==== 全部完成！===="
say "第二大脑文件夹：$DIR"
say "网页：$WEB_URL"
say "这台电脑上的智能体以后会自动按规则读写第二大脑。"
