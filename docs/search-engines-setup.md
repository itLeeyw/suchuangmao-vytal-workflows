# 速创猫Vytal 搜索引擎接入与权重提升手册

本文档记录 `https://agent.ai-tools.cn` 面向国内外主流搜索引擎与 AI 搜索引擎的接入架构与日常运维方式。

## 一、已自动生效的能力（零人工维护）

1. **全量零 JS 静态预渲染**：全站核心页、10 大赛道专题页（`/tracks/*`）与全部 249+ 上架工作流详情页（`/workflow/<id>`）在构建期输出独立静态 HTML（含 `<title>`、`<meta description>`、`<link rel="canonical">`、`Product / SoftwareApplication / CollectionPage / FAQPage / BreadcrumbList` JSON-LD 与完整 `<noscript>` 正文）。
2. **零 301 直出**：Nginx 采用 `try_files $uri $uri/index.html /index.html`，所有无尾斜杠规范地址直出 HTTP 200 且自带 `HSTS` / `nosniff` / `no-cache`。
3. **IndexNow 主动推送（Bing / Yandex / Naver / Seznam / Yep）**：
   - 验证文件：`https://agent.ai-tools.cn/c8f4a21d9e7b4056a31c8d2f6e59b047.txt`
   - 每次前端生产发布与每日 GitHub Actions 巡检均自动向 `api.indexnow.org` 与 `www.bing.com/indexnow` 推送全量 URL。
4. **AI 引擎发现协议 (`vytal-ai-protocol@1`)**：
   - `/llms.txt` · `/llms-full.txt` · `/llms-workflows.txt` · `/workflows-catalog.json`
   - `/ai-site-manifest.json` · `/.well-known/ai-discovery.json`
   - `/video-workflow-skill.json` · `/video-workflow-skill/SKILL.md`
5. **全爬虫友好 `robots.txt`**：明确放行 `Googlebot`、`Bingbot`、`Baiduspider`、`Baiduspider-render`、`Sogou web spider`、`Sogou inst spider`、`360Spider`、`HaoSouSpider`、`Sosospider`、`YisouSpider`、`ToutiaoSpider` 及 `OAI-SearchBot / GPTBot / ClaudeBot / PerplexityBot / DoubaoBot / DeepSeekBot / KimiBot / QwenBot / YuanbaoBot`。

## 二、站长平台一键接入清单（填入 GitHub Variables / Secrets 即生效）

主站构建流程（`coze-plugin-fe/.github/workflows/deploy.yml`）已原生打通以下环境变量，后续拿到验证码或推送密钥只需配置到仓库 Variables / Secrets，无需修改任何代码：

| 搜索引擎 / 生态 | 站长平台入口 | 配置位置（`coze-plugin-fe` 仓库） | 提交的 Sitemap 地址 |
| --- | --- | --- | --- |
| **Google** | Google Search Console (`search.google.com/search-console`) | Variable: `VITE_GOOGLE_SITE_VERIFICATION` | `https://agent.ai-tools.cn/sitemap-index.xml` |
| **Bing** | Bing Webmaster Tools (`bing.com/webmasters`)（IndexNow 已自动生效） | Variable: `VITE_BING_SITE_VERIFICATION`；Secret: `BING_WEBMASTER_API_KEY` | `https://agent.ai-tools.cn/sitemap-index.xml` |
| **百度** | 百度搜索资源平台 (`ziyuan.baidu.com`) | Variable: `VITE_BAIDU_SITE_VERIFICATION`；Secret: `BAIDU_PUSH_TOKEN` | `https://agent.ai-tools.cn/sitemap-index.xml`（开启普通收录 API 推送） |
| **搜狗 / 搜狐生态** | 搜狗站长平台 (`zhanzhang.sogou.com`) + 搜狐号内容外链 | Variable: `VITE_SOGOU_SITE_VERIFICATION` | `https://agent.ai-tools.cn/sitemap-index.xml` + `sitemap-tracks.xml` + `sitemap-workflows.xml` |
| **360 搜索** | 360 站长平台 (`zhanzhang.so.com`) | Variable: `VITE_360_SITE_VERIFICATION` | `https://agent.ai-tools.cn/sitemap-index.xml` |
| **神马搜索** | 神马站长平台 (`zhanzhang.sm.cn`) | Variable: `VITE_SHENMA_SITE_VERIFICATION` | `https://agent.ai-tools.cn/sitemap-index.xml` |

> 注：搜狐本身当前以「搜狐号 / 搜狐新闻」高权重内容分发和微信/搜狗搜索联动为主，无独立全网网页搜索引擎；建议在搜狐号、知乎、CSDN、掘金与本 GitHub 仓库持续同步发布「速创猫Vytal」各赛道工作流拆解文章，并附规范链接指向 `https://agent.ai-tools.cn/tracks/<slug>`，即可同时拉升百度、搜狗、搜狐站内、Bing、Google 与各大 AI 搜索引擎的引用权重。
