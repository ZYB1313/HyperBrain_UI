# HyperBrain UI

HyperBrain 第二大脑的可视化网页：https://zyb1313.github.io/HyperBrain_UI/

- 这个仓库是**公开**的，只包含页面代码，**没有任何数据，也没有令牌**。
- 数据在私有仓库 `ZYB1313/HyperBrain`，网页打开后用你粘贴的 fine-grained 令牌通过 GitHub API 读取。
- 没有构建步骤：原生 ES Modules，直接由 GitHub Pages 托管。第三方库只有 `vendor/` 里的 marked 和 DOMPurify。
- 使用说明见网页里的"使用指南"（`docs/guide.md`），技术细节见"技术架构"（`docs/architecture.md`）。
- 新电脑配置脚本：`setup/setup.ps1`（Windows）、`setup/setup.sh`（macOS / Linux）。
