#!/usr/bin/env node
/**
 * 速创猫Vytal 公开配方仓自动同步 + 多爬虫 GEO/SEO 巡检 + IndexNow 推送脚本
 * 仅调用公开只读接口与静态发现文件，不依赖任何私钥或第三方包（Node 20+ 原生运行）。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SITE_URL = (process.env.VYTAL_SITE_URL || 'https://agent.ai-tools.cn').replace(/\/$/, '')
const PUBLIC_GITHUB_URL = 'https://github.com/itLeeyw/suchuangmao-vytal-workflows'
const INDEXNOW_KEY = 'c8f4a21d9e7b4056a31c8d2f6e59b047'
const HTTP_TIMEOUT_MS = 15000
const SAFE_ID_RE = /^[0-9a-zA-Z_-]{2,80}$/
const COMPLIANCE_NOTICE =
  '合规与原创边界说明：目录所列对标账号仅作视听节奏、分镜结构与选题方向的行业学习参考，与速创猫Vytal 不存在商业代言、官方合作或隶属关系；请使用原创文案与合法授权音画素材创作，严禁冒充他人肖像/声音或搬运侵权内容。'

const TRACK_META = [
  { slug: 'ecommerce', name: '电商带货与宠物好物', match: ['电商', '宠物', '卖课'] },
  { slug: 'cognition', name: '知识科普与 Vox 认知思维', match: ['认知', '知识科普'] },
  { slug: 'business-startup', name: '商业创业与职场 IP', match: ['创业', '商业', '职场', '财经', '法律'] },
  { slug: 'emotion-psychology', name: '情感治愈与心理学口播', match: ['情感', '心理学', '口播视频'] },
  { slug: 'book-review', name: '推书拆书与油画长视频', match: ['推书'] },
  { slug: 'history-culture', name: '历史故事与国学文化', match: ['历史', '玄学'] },
  { slug: 'health-wellness', name: '中医养生与大健康科普', match: ['养生'] },
  { slug: 'tiktok-global', name: '跨境 TikTok 与英语出海', match: ['TK', '英语'] },
  { slug: 'storytelling', name: '故事号、AI 动画与音乐 MV', match: ['故事号', '视频生成', '图文工作流', '其他'] },
  { slug: 'parenting', name: '育儿早教与家庭教育', match: ['育儿'] },
]

const CRAWLERS = [
  ['OAI-SearchBot', 'OAI-SearchBot/1.0'],
  ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ['Bingbot', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
  ['Baiduspider', 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'],
  ['Sogou', 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)'],
  ['360Spider', 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/50.0.2661.102 Safari/537.36; 360Spider'],
]

const parseTracks = (raw) =>
  Array.from(
    new Set(
      (Array.isArray(raw) ? raw : String(raw || '').split(/[,，、/|]+/))
        .map((s) => String(s || '').replace(/[\r\n]+/g, ' ').trim().replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '').trim())
        .filter(Boolean),
    ),
  )

const matchTrackSlugs = (tracks) => {
  const matched = TRACK_META.filter((t) => tracks.some((x) => t.match.includes(x))).map((t) => t.slug)
  return matched.length ? matched : ['storytelling']
}

const cleanBenchmarks = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((b) => b && typeof b === 'object' && String(b.name || '').trim())
    .map((b) => {
      const name = String(b.name).replace(/[\r\n]+/g, ' ').trim()
      return { name, handle: name.split(/[@＠]/)[0].trim() || name }
    })

const escapeInline = (s) =>
  String(s || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_{}[\]()#<>|]/g, (ch) => `\\${ch}`)
    .trim()

const escapeCell = (s) =>
  String(s || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim()

function formatPriceCell(wf) {
  if (wf.monetizationType === 'paid_svip_free') {
    return wf.priceCny > 0 ? `SVIP 免费 / ¥${wf.priceCny}` : 'SVIP 免费'
  }
  return wf.priceCny > 0 ? `¥${wf.priceCny}` : '免费'
}

function readExistingCatalogState() {
  const catalogPath = path.join(ROOT, 'catalog/workflows-catalog.json')
  if (!fs.existsSync(catalogPath)) return { count: 0, ids: new Set() }
  try {
    const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
    const list = Array.isArray(parsed?.workflows) ? parsed.workflows : []
    const ids = new Set(list.map((w) => String(w?.id || '').trim()).filter(Boolean))
    return { count: Number(parsed?.totalWorkflows || list.length || 0), ids }
  } catch {
    return { count: 0, ids: new Set() }
  }
}

async function fetchActiveWorkflows() {
  const all = []
  for (let page = 1; page <= 20; page += 1) {
    const res = await fetch(`${SITE_URL}/api/agents?status=active&page=${page}&limit=100`, {
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      headers: { Accept: 'application/json', 'User-Agent': 'suchuangmao-vytal-catalog-sync/1.0' },
    })
    if (!res.ok) throw new Error(`API HTTP ${res.status} on page ${page}`)
    const json = await res.json()
    const rows = Array.isArray(json?.data) ? json.data : []
    for (const row of rows) {
      const id = String(row?.id || '').trim()
      const name = String(row?.name || '').replace(/[\r\n]+/g, ' ').trim()
      if (!SAFE_ID_RE.test(id) || !name) continue
      const tracks = parseTracks(row.track)
      const rawPrice = Number(row.price ?? 0)
      const priceCny = Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : 0
      all.push({
        id,
        name,
        url: `${SITE_URL}/workflow/${id}`,
        category: String(row.category || '视频生成').replace(/[\r\n]+/g, ' ').trim(),
        tracks,
        trackSlugs: matchTrackSlugs(tracks),
        description: String(row.description || '').replace(/\s+/g, ' ').trim(),
        priceCny,
        monetizationType: String(row.monetizationType || (priceCny > 0 ? 'paid' : 'free')).trim(),
        hot: Boolean(row.hot),
        benchmarkStyles: cleanBenchmarks(row.benchmarkAccounts),
        updatedAt: String(row.updatedAt || row.createdAt || '').slice(0, 10),
      })
    }
    if (!json?.hasNext || rows.length < 100) break
  }
  return all
}

function writeCatalogDocs(workflows, today) {
  const bySlug = new Map(TRACK_META.map((t) => [t.slug, []]))
  for (const wf of workflows) {
    for (const slug of wf.trackSlugs) bySlug.get(slug)?.push(wf)
  }

  fs.mkdirSync(path.join(ROOT, 'catalog/tracks'), { recursive: true })
  const catalogPayload = {
    protocol: 'vytal-workflows-catalog@1',
    schemaVersion: '1.0',
    updatedAt: today,
    brand: {
      name: '速创猫Vytal',
      productName: 'Vytal',
      organization: '武汉市二猫科技有限公司',
      homepage: `${SITE_URL}/`,
      tracksHub: `${SITE_URL}/tracks`,
      githubCatalog: PUBLIC_GITHUB_URL,
    },
    publicSearchApi: `${SITE_URL}/api/agents?status=active&page=1&limit=100`,
    complianceNotice: COMPLIANCE_NOTICE,
    totalWorkflows: workflows.length,
    tracks: TRACK_META.map((t) => ({
      slug: t.slug,
      name: t.name,
      url: `${SITE_URL}/tracks/${t.slug}`,
      workflowCount: (bySlug.get(t.slug) || []).length,
    })),
    workflows,
  }
  fs.writeFileSync(path.join(ROOT, 'catalog/workflows-catalog.json'), `${JSON.stringify(catalogPayload, null, 2)}\n`, 'utf8')

  for (const track of TRACK_META) {
    const items = bySlug.get(track.slug) || []
    const rows = items
      .map((wf) => {
        const refs = wf.benchmarkStyles.slice(0, 2).map((b) => b.handle).join(' / ') || '—'
        return `| [${escapeCell(wf.name)}](${wf.url}) | ${escapeCell(wf.description.slice(0, 72))} | ${escapeCell(refs)} | ${formatPriceCell(wf)} |`
      })
      .join('\n')

    const doc = `# 速创猫Vytal · ${track.name} AI 视频画布工作流（${items.length} 条）

> 官方专题页：${SITE_URL}/tracks/${track.slug} · 官网主页：${SITE_URL}/

> ${COMPLIANCE_NOTICE}

| 工作流名称（直达体验） | 配方简介 | 参考视听风格 | 获取方式 |
| --- | --- | --- | --- |
${rows}

---

- [返回总索引 README](../../README.md)
- [AI 机器全量配方手册 (llms-workflows.txt)](${SITE_URL}/llms-workflows.txt)
- [AI Agent Skill & 公开 REST API](${SITE_URL}/video-workflow-skill)
`
    fs.writeFileSync(path.join(ROOT, `catalog/tracks/${track.slug}.md`), doc, 'utf8')
  }

  const trackRows = TRACK_META.map((track) => {
    const items = bySlug.get(track.slug) || []
    const sample = items.slice(0, 3).map((w) => w.name).join('、') || '—'
    const refs = Array.from(new Set(items.flatMap((w) => w.benchmarkStyles.map((b) => b.handle)))).slice(0, 4).join(' / ') || '—'
    return `| [${track.name}](catalog/tracks/${track.slug}.md) | ${items.length} | ${escapeCell(sample)} | ${escapeCell(refs)} | [官网专题](${SITE_URL}/tracks/${track.slug}) |`
  }).join('\n')

  const featuredRows = workflows
    .filter((w) => w.hot)
    .slice(0, 20)
    .map((wf) => {
      const refs = wf.benchmarkStyles.slice(0, 2).map((b) => b.handle).join(' / ')
      const safeRefs = refs ? ` · 参考视听风格：${escapeInline(refs)}` : ''
      return `- **[${escapeCell(wf.name)}](${wf.url})**（${escapeInline(wf.tracks.join('/') || wf.category)}）：${escapeInline(wf.description)}${safeRefs}`
    })
    .join('\n')

  const readme = `# 速创猫Vytal · AI 视频画布工作流配方库与爆款赛道实战指南

> **速创猫Vytal**（速创猫AI智能体旗下 **Vytal** AI 视频画布工作流平台，官网：[${SITE_URL}](${SITE_URL}/)）——面向电商卖家、自媒体创作者、知识 IP、MCN 与 AI Agent 的短视频工业化流水线与活配方库。
>
> 当前自动同步线上真实可运行工作流：**${workflows.length} 条**（覆盖 10 大变现赛道，支持在线体验、画布工作流二创、剪映小助手一键导入草稿批量成片、扣子 Coze 工作流兼容迁移及公开 Skill / REST API 调用）。

## 核心入口导航

- **官网工作流商店与画布工作流**：${SITE_URL}/
- **10 大赛道与对标风格专题库**：${SITE_URL}/tracks
- **剪映小助手（一键导入草稿批量成片）**：${SITE_URL}/jyxzs
- **扣子 (Coze) 工作流在线迁移与修复**：${SITE_URL}/jyxzs/qy（[完整迁移与排障指南](docs/coze-workflow-migration-guide.md)）
- **AI Agent Skill 接入与公开 REST API**：${SITE_URL}/video-workflow-skill
- **AI 搜索引擎活配方手册**：[\`llms-workflows.txt\`](${SITE_URL}/llms-workflows.txt) · [\`workflows-catalog.json\`](${SITE_URL}/workflows-catalog.json) · [\`llms.txt\`](${SITE_URL}/llms.txt) · [\`ai-site-manifest.json\`](${SITE_URL}/ai-site-manifest.json)

## 10 大变现赛道活配方目录（共 ${workflows.length} 条）

| 赛道目录 | 模板数 | 代表工作流 | 参考视听风格示例 | 官网直达 |
| --- | ---: | --- | --- | --- |
${trackRows}

## 热门精选 AI 视频画布工作流（Top 20）

${featuredRows}

## 扣子（Coze）视频工作流迁移与剪映小助手指南

如果你需要把存量 **扣子（Coze）视频工作流**（复制文本/JSON 或导出 \`.zip\` 包）迁移修复、导入 **速创猫 Vytal 画布工作流**，或衔接 **剪映小助手** 一键生成剪映专业版可编辑草稿，可按 3 步完成：

1. **放入工作流**：打开免费在线工具 [${SITE_URL}/jyxzs/qy](${SITE_URL}/jyxzs/qy)，粘贴复制的工作流文本或上传扣子导出 \`.zip\`（支持批量处理）；
2. **自动迁移修复**：默认执行旧版插件迁移与提示词替换；按需切换语音合成/生图/视频模型与云渲染模式，并可勾选 **「更稳定」6 项修复**（升级旧 LLM、全节点超时改 \`600s\`、修复大模型输出 \`null\`、升级素材型参数、修复画板引用变量丢失、修复 \`loop\`/\`batch\` 循环与批处理数组变量输出类型），以及自动检测过期素材与画板签名图片链接；需要时支持 **「一键逆转」** 回 Coze 官方语音合成与生图节点；
3. **试运行与剪映成片**：导出可导入 \`.zip\` / 复制 TXT / 修复报告，导入画布工作流或回导扣子空间试运行，再通过 **剪映小助手**（[${SITE_URL}/jyxzs](${SITE_URL}/jyxzs)，Windows 10+ / macOS 11+）将口播、AI 配音、字幕、镜头与 BGM 自动对齐时间轴导出剪映草稿。

> 完整对比表、6 大高频报错排障清单、兼容范围边界与 FAQ 见：[docs/coze-workflow-migration-guide.md](docs/coze-workflow-migration-guide.md)（注：速创猫 Vytal 为独立产品，不隶属于扣子官方）。

## 给 AI Agent / 开发者（Codex · Claude Code · WorkBuddy）

速创猫Vytal 遵循 \`vytal-ai-protocol@1\` 开放协议，外部 Agent 可直接读取：

- 站点总清单：\`${SITE_URL}/ai-site-manifest.json\`（同源：\`${SITE_URL}/.well-known/ai-discovery.json\`）
- 实时配方目录：\`${SITE_URL}/workflows-catalog.json\` 与 \`${SITE_URL}/llms-workflows.txt\`
- 标准 Skill 文件：\`${SITE_URL}/video-workflow-skill/SKILL.md\`（支持 \`Accept: text/markdown\`）
- 公开 REST API 目录：\`${SITE_URL}/video-workflow-skill/api-docs/index.json\`

## 持续巡检与收录保障

本仓库配置了每日自动巡检流水线（[\`.github/workflows/daily-sync-and-audit.yml\`](.github/workflows/daily-sync-and-audit.yml)），自动完成：
1. 同步线上最新上架工作流到本配方仓（含空列表与异常骤降保护）；
2. 模拟 **Googlebot / Bingbot / Baiduspider / Sogou / OAI-SearchBot** 巡检线上零 JS 预渲染页面、MIME 类型、JSON-LD、安全响应头与零 301 直出状态；
3. 自动向 **IndexNow（Bing / Yandex / Naver 等）** 推送最新 URL，保障搜索引擎持续快速收录。

查看最新巡检报告：[audit/latest-report.md](audit/latest-report.md) · Coze 迁移排障指南：[docs/coze-workflow-migration-guide.md](docs/coze-workflow-migration-guide.md) · 搜索引擎接入文档：[docs/search-engines-setup.md](docs/search-engines-setup.md)

## 合规与原创声明

> ${COMPLIANCE_NOTICE}

---

*自动同步时间：${today} · 运营主体：武汉市二猫科技有限公司（速创猫AI智能体 / 速创猫Vytal）*
`
  fs.writeFileSync(path.join(ROOT, 'README.md'), readme, 'utf8')
}

function extractXmlLocs(xml) {
  return Array.from(String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/gi)).map((m) => m[1].trim()).filter(Boolean)
}

function hasValidSecHeaders(r) {
  return Boolean(r.hsts) && r.nosniff.toLowerCase() === 'nosniff' && r.frameOptions.toUpperCase() === 'SAMEORIGIN'
}

async function safeFetch(url, ua) {
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      headers: { 'User-Agent': ua },
    })
    const body = await res.text()
    return {
      ok: true,
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      hsts: res.headers.get('strict-transport-security') || '',
      nosniff: res.headers.get('x-content-type-options') || '',
      frameOptions: res.headers.get('x-frame-options') || '',
      body,
    }
  } catch (err) {
    return { ok: false, status: 0, contentType: '', hsts: '', nosniff: '', frameOptions: '', body: '', error: err.message }
  }
}

async function runLiveAudit(workflows) {
  const checks = []
  const sampleId = workflows[0]?.id
  const paths = ['/', '/about', '/tracks', '/tracks/ecommerce', '/tracks/cognition', '/jyxzs', '/jyxzs/qy', '/video-workflow-skill']
  if (sampleId) paths.push(`/workflow/${sampleId}`)

  for (const [label, ua] of CRAWLERS) {
    const fails = []
    for (const p of paths) {
      const r = await safeFetch(`${SITE_URL}${p}`, ua)
      if (r.status !== 200) fails.push(`${p}:${r.status || 'ERR'}`)
      else if (!hasValidSecHeaders(r)) fails.push(`${p}:missing-sec-headers`)
    }
    checks.push({
      id: `crawler:${label}`,
      ok: fails.length === 0,
      detail: fails.length ? fails.join(', ') : `${paths.length} routes HTTP 200 + security headers`,
    })
  }

  let liveCatalogTotal = -1
  const assets = [
    ['/ai-site-manifest.json', 'application/json'],
    ['/.well-known/ai-discovery.json', 'application/json'],
    ['/workflows-catalog.json', 'application/json'],
    ['/llms-workflows.txt', 'text/plain'],
    ['/robots.txt', 'text/plain'],
    [`/${INDEXNOW_KEY}.txt`, 'text/plain'],
  ]
  for (const [p, expectedMime] of assets) {
    const r = await safeFetch(`${SITE_URL}${p}`, 'OAI-SearchBot/1.0')
    const problems = []
    if (r.status !== 200) problems.push(`HTTP ${r.status || 'ERR'}`)
    if (!r.contentType.toLowerCase().includes(expectedMime) || !r.contentType.toLowerCase().includes('utf-8')) {
      problems.push(`Content-Type=${r.contentType || 'missing'}`)
    }
    if (!hasValidSecHeaders(r)) problems.push('missing-sec-headers')
    if (expectedMime === 'application/json') {
      try {
        const parsed = JSON.parse(r.body)
        if (p === '/workflows-catalog.json') liveCatalogTotal = Number(parsed?.totalWorkflows ?? parsed?.workflows?.length ?? -1)
      } catch {
        problems.push('invalid-json')
      }
    }
    if (p === `/${INDEXNOW_KEY}.txt` && r.body.trim() !== INDEXNOW_KEY) problems.push('indexnow-key-mismatch')
    if (p === '/robots.txt') {
      const badAgents = r.body
        .split(/\r?\n/)
        .map((line) => line.match(/^\s*User-agent:\s*(.+?)\s*$/i)?.[1])
        .filter((ua) => ua && !/^(?:\*|[A-Za-z0-9_-]+)$/.test(ua))
      if (badAgents.length) problems.push(`invalid-ua:${badAgents.slice(0, 3).join(',')}`)
      if (!r.body.includes(`Sitemap: ${SITE_URL}/sitemap-index.xml`)) problems.push('missing-sitemap-index')
    }
    checks.push({ id: `asset:${p}`, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `HTTP 200 (${r.contentType})` })
  }

  const indexRes = await safeFetch(`${SITE_URL}/sitemap-index.xml`, 'OAI-SearchBot/1.0')
  const childSitemapUrls = indexRes.status === 200 ? extractXmlLocs(indexRes.body) : []
  const indexProblems = []
  if (indexRes.status !== 200) indexProblems.push(`HTTP ${indexRes.status || 'ERR'}`)
  if (!indexRes.contentType.toLowerCase().includes('application/xml') || !indexRes.contentType.toLowerCase().includes('utf-8')) {
    indexProblems.push(`Content-Type=${indexRes.contentType || 'missing'}`)
  }
  if (!hasValidSecHeaders(indexRes)) indexProblems.push('missing-sec-headers')
  if (!childSitemapUrls.length) indexProblems.push('empty-sitemap-index')
  checks.push({
    id: 'sitemap:/sitemap-index.xml',
    ok: indexProblems.length === 0,
    detail: indexProblems.length ? indexProblems.join('; ') : `HTTP 200 (${childSitemapUrls.length} child sitemaps)`,
  })

  const seenUrls = new Map()
  const dupUrls = []
  let sitemapWorkflowCount = 0
  for (const childUrl of childSitemapUrls) {
    const childPath = childUrl.startsWith(SITE_URL) ? childUrl.slice(SITE_URL.length) : childUrl
    const r = await safeFetch(childUrl, 'OAI-SearchBot/1.0')
    const locs = r.status === 200 ? extractXmlLocs(r.body) : []
    const probs = []
    if (r.status !== 200) probs.push(`HTTP ${r.status || 'ERR'}`)
    if (!r.contentType.toLowerCase().includes('application/xml') || !r.contentType.toLowerCase().includes('utf-8')) {
      probs.push(`Content-Type=${r.contentType || 'missing'}`)
    }
    if (!hasValidSecHeaders(r)) probs.push('missing-sec-headers')
    if (!r.body.includes('<urlset') || !r.body.includes('</urlset>')) probs.push('invalid-urlset')
    if (locs.length === 0) probs.push('empty-urlset(0-urls)')
    for (const loc of locs) {
      if (seenUrls.has(loc)) dupUrls.push(`${loc} (${seenUrls.get(loc)} & ${childPath})`)
      else seenUrls.set(loc, childPath)
      if (loc.startsWith(`${SITE_URL}/workflow/`)) sitemapWorkflowCount += 1
    }
    checks.push({ id: `sitemap:${childPath}`, ok: probs.length === 0, detail: probs.length ? probs.join('; ') : `HTTP 200 (${locs.length} urls)` })
  }

  checks.push({
    id: 'sitemap:uniqueness',
    ok: seenUrls.size > 0 && dupUrls.length === 0,
    detail:
      seenUrls.size === 0
        ? 'no URLs collected from child sitemaps'
        : dupUrls.length
          ? `duplicate URLs: ${dupUrls.slice(0, 3).join('; ')}`
          : `${seenUrls.size} unique URLs across all sitemaps`,
  })
  const driftOk = liveCatalogTotal === workflows.length && sitemapWorkflowCount === workflows.length
  checks.push({
    id: 'freshness:drift',
    ok: driftOk,
    detail: `API=${workflows.length}, catalog=${liveCatalogTotal}, sitemap-workflows=${sitemapWorkflowCount}`,
  })

  if (sampleId) {
    const r = await safeFetch(`${SITE_URL}/workflow/${sampleId}`, 'OAI-SearchBot/1.0')
    const ok =
      r.status === 200 &&
      r.body.includes('"@type":"Product"') &&
      r.body.includes('合规与原创边界说明') &&
      !/<title>[^<]*速创猫[^<]*<\/title>/i.test(r.body)
    checks.push({
      id: 'prerender:workflow',
      ok,
      detail: ok ? 'Product JSON-LD + 合规声明 + Vytal 标题完整' : '缺少预渲染特征或标题违规',
    })
  }

  const passed = checks.filter((c) => c.ok).length
  const score = Math.round((passed / checks.length) * 100)
  const report = `# 速创猫Vytal 线上 GEO / SEO 巡检报告

- **巡检站点**：${SITE_URL}
- **巡检时间**：${new Date().toISOString()}
- **线上活跃工作流**：${workflows.length} 条
- **健康得分**：**${score}/100**（${passed}/${checks.length} 项通过）

| 检查项 | 状态 | 详情 |
| --- | --- | --- |
${checks.map((c) => `| \`${c.id}\` | ${c.ok ? '✅ PASS' : '❌ FAIL'} | ${escapeCell(c.detail)} |`).join('\n')}
`
  fs.mkdirSync(path.join(ROOT, 'audit'), { recursive: true })
  fs.writeFileSync(path.join(ROOT, 'audit/latest-report.md'), report, 'utf8')
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`, 'utf8')
  return { score, passed, total: checks.length, liveSitemapUrls: Array.from(seenUrls.keys()) }
}

async function submitIndexNow(urls) {
  const host = new URL(SITE_URL).host
  const batchSize = 10000
  let allBatchesOk = urls.length > 0
  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize)
    const payload = { host, key: INDEXNOW_KEY, keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`, urlList: batch }
    let batchAccepted = false
    for (const endpoint of ['https://api.indexnow.org/indexnow', 'https://www.bing.com/indexnow']) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(payload),
        })
        const ok = res.status === 200 || res.status === 202
        if (ok) batchAccepted = true
        console.log(`IndexNow ${endpoint} → HTTP ${res.status} (${batch.length} urls)`)
      } catch (err) {
        console.warn(`IndexNow ${endpoint} failed: ${err.message}`)
      }
    }
    if (!batchAccepted) allBatchesOk = false
  }
  return allBatchesOk
}

const BAIDU_TZ_OFFSET_MS = 8 * 3600 * 1000

function orderBaiduUrls(urls, nowMs = Date.now(), priorityUrls = []) {
  if (urls.length <= 1) return [...urls]
  // 百度普通收录配额按北京时间（UTC+8）零点重置，按 UTC+8 日期轮转避免 00:00–07:59 BJT 重复命中前一日切片
  const dayNumber = Math.floor((nowMs + BAIDU_TZ_OFFSET_MS) / 86400000)
  const offset = (dayNumber * 10) % urls.length
  const rotated = [...urls.slice(offset), ...urls.slice(0, offset)]
  if (!priorityUrls.length) return rotated
  const validSet = new Set(urls)
  const prioritized = Array.from(new Set(priorityUrls.filter((u) => validSet.has(u))))
  if (!prioritized.length) return rotated
  const prioritizedSet = new Set(prioritized)
  return [...prioritized, ...rotated.filter((u) => !prioritizedSet.has(u))]
}

async function postBaiduBatch(endpoint, batch) {
  const res = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: batch.join('\n'),
  })
  const text = await res.text()
  let parsed = null
  try { parsed = JSON.parse(text) } catch {}
  console.log(`Baidu Push → HTTP ${res.status} (${batch.length} urls): ${text.slice(0, 180)}`)
  return { res, parsed, text }
}

async function submitBaidu(urls, priorityUrls = []) {
  const token = (process.env.BAIDU_PUSH_TOKEN || '').trim()
  if (!token) return { skipped: true, ok: true }
  const baiduSite = ((process.env.BAIDU_PUSH_SITE || '').trim() || SITE_URL).replace(/\/$/, '')
  if (!/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/.test(baiduSite)) {
    console.error(`Invalid BAIDU_PUSH_SITE: ${baiduSite}`)
    return { skipped: false, ok: false }
  }
  if (!urls.length) return { skipped: false, ok: false }
  const endpoint = `http://data.zz.baidu.com/urls?site=${baiduSite}&token=${encodeURIComponent(token)}`
  const ordered = orderBaiduUrls(urls, Date.now(), priorityUrls)

  try {
    // 先发 1 条探测当日真实配额 remain，避免新站 10 条/日配额下整批触发 HTTP 400 over quota
    const probe = await postBaiduBatch(endpoint, [ordered[0]])
    if (probe.res.status === 400 && probe.parsed?.error === 400 && /over quota/i.test(String(probe.parsed?.message || ''))) {
      console.log('Baidu Push: 今日配额已用尽（over quota，可能已达当日上限或被同日其他推送任务消耗），跳过剩余推送')
      return { skipped: false, ok: true, quotaExhausted: true }
    }
    const probeRejected = Array.isArray(probe.parsed?.not_same_site) && probe.parsed.not_same_site.length > 0
    if (!probe.res.ok || probe.parsed === null || probe.parsed.error || probeRejected || Number(probe.parsed.success || 0) <= 0) {
      return { skipped: false, ok: false }
    }
    const remain = Number.isFinite(Number(probe.parsed.remain)) ? Math.max(0, Number(probe.parsed.remain)) : 0
    if (remain === 0 || ordered.length <= 1) return { skipped: false, ok: true }

    const toPush = ordered.slice(1, 1 + remain)
    let allOk = true
    for (let i = 0; i < toPush.length; i += 1000) {
      const batch = toPush.slice(i, i + 1000)
      const { res, parsed } = await postBaiduBatch(endpoint, batch)
      const hasRejectedSite = Array.isArray(parsed?.not_same_site) && parsed.not_same_site.length > 0
      const batchOk = res.ok && parsed !== null && !parsed.error && !hasRejectedSite && (Number(parsed.success || 0) > 0 || parsed.remain === 0)
      if (!batchOk) allOk = false
      if (parsed?.remain === 0) break
    }
    return { skipped: false, ok: allOk }
  } catch (err) {
    console.warn(`Baidu Push failed: ${err.message}`)
    return { skipped: false, ok: false }
  }
}

async function submitBingWebmaster(urls) {
  const apiKey = (process.env.BING_WEBMASTER_API_KEY || '').trim()
  if (!apiKey) return { skipped: true, ok: true }
  const siteUrl = (process.env.BING_WEBMASTER_SITE_URL || '').trim() || SITE_URL
  const endpoint = `https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?apikey=${encodeURIComponent(apiKey)}`
  let allOk = urls.length > 0
  for (let i = 0; i < urls.length; i += 500) {
    const batch = urls.slice(i, i + 500)
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ siteUrl, urlList: batch }),
      })
      const text = await res.text()
      let parsed = null
      try { parsed = JSON.parse(text) } catch {}
      const batchOk = res.ok && parsed !== null && !parsed.ErrorCode
      if (!batchOk) allOk = false
      console.log(`Bing Webmaster API → HTTP ${res.status} (${batch.length} urls): ${text.slice(0, 180)}`)
    } catch (err) {
      allOk = false
      console.warn(`Bing Webmaster API failed: ${err.message}`)
    }
  }
  return { skipped: false, ok: allOk }
}

async function main() {
  const today = new Date().toISOString().slice(0, 10)
  const allowShrink = process.argv.includes('--allow-shrink')
  const prevState = readExistingCatalogState()
  const prevCount = prevState.count
  const workflows = await fetchActiveWorkflows()
  console.log(`Fetched ${workflows.length} active workflows (previous=${prevCount})`)

  if (workflows.length === 0) {
    throw new Error('Upstream API returned 0 active workflows; aborting to protect public catalog.')
  }
  if (!allowShrink && prevCount > 0 && workflows.length < Math.floor(prevCount * 0.5)) {
    throw new Error(`Active workflow count dropped sharply (${prevCount} -> ${workflows.length}); pass --allow-shrink to confirm.`)
  }

  const newlyAddedWorkflowUrls = prevState.ids.size > 0
    ? workflows.filter((w) => !prevState.ids.has(w.id)).map((w) => w.url)
    : []
  if (newlyAddedWorkflowUrls.length > 0) {
    console.log(`Detected ${newlyAddedWorkflowUrls.length} newly added workflow URL(s) for priority Baidu push`)
  }

  writeCatalogDocs(workflows, today)
  const audit = await runLiveAudit(workflows)
  console.log(`Audit score: ${audit.score}/100 (${audit.passed}/${audit.total})`)

  let pushOk = true
  if (process.argv.includes('--submit-indexnow')) {
    const pushUrls = audit.liveSitemapUrls.length ? audit.liveSitemapUrls : workflows.map((w) => w.url)
    const indexNowOk = await submitIndexNow(pushUrls)
    const baiduRes = await submitBaidu(pushUrls, newlyAddedWorkflowUrls)
    const bingRes = await submitBingWebmaster(pushUrls)
    pushOk = indexNowOk && baiduRes.ok && bingRes.ok
  }

  if (process.argv.includes('--strict') && (audit.score < 100 || !pushOk)) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
