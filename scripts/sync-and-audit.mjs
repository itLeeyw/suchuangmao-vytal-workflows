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
const INDEXNOW_KEY = 'c8f4a21d9e7b4056a31c8d2f6e59b047'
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
]

const parseTracks = (raw) =>
  Array.from(
    new Set(
      (Array.isArray(raw) ? raw : String(raw || '').split(/[,，、/|]+/))
        .map((s) => String(s || '').trim().replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '').trim())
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

const escapeCell = (s) => String(s || '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').trim()

async function fetchActiveWorkflows() {
  const all = []
  for (let page = 1; page <= 20; page += 1) {
    const res = await fetch(`${SITE_URL}/api/agents?status=active&page=${page}&limit=100`, {
      headers: { Accept: 'application/json', 'User-Agent': 'suchuangmao-vytal-catalog-sync/1.0' },
    })
    if (!res.ok) throw new Error(`API HTTP ${res.status} on page ${page}`)
    const json = await res.json()
    const rows = Array.isArray(json.data) ? json.data : []
    for (const row of rows) {
      if (!row?.id || !row?.name) continue
      const tracks = parseTracks(row.track)
      all.push({
        id: String(row.id),
        name: String(row.name).trim(),
        url: `${SITE_URL}/workflow/${row.id}`,
        category: String(row.category || '视频生成'),
        tracks,
        trackSlugs: matchTrackSlugs(tracks),
        description: String(row.description || '').replace(/\s+/g, ' ').trim(),
        priceCny: Number(row.price || 0),
        monetizationType: String(row.monetizationType || 'free'),
        hot: Boolean(row.hot),
        benchmarkStyles: cleanBenchmarks(row.benchmarkAccounts),
        updatedAt: String(row.updatedAt || row.createdAt || '').slice(0, 10),
      })
    }
    if (!json.hasNext || rows.length < 100) break
  }
  return all
}

function writeCatalogDocs(workflows, today) {
  const bySlug = new Map(TRACK_META.map((t) => [t.slug, []]))
  for (const wf of workflows) {
    for (const slug of wf.trackSlugs) bySlug.get(slug)?.push(wf)
  }

  fs.mkdirSync(path.join(ROOT, 'catalog/tracks'), { recursive: true })
  fs.writeFileSync(
    path.join(ROOT, 'catalog/workflows-catalog.json'),
    `${JSON.stringify({ updatedAt: today, site: SITE_URL, totalWorkflows: workflows.length, workflows }, null, 2)}\n`,
    'utf8',
  )

  for (const track of TRACK_META) {
    const items = bySlug.get(track.slug) || []
    const rows = items
      .map((wf) => {
        const refs = wf.benchmarkStyles.slice(0, 2).map((b) => b.handle).join(' / ') || '—'
        const price = wf.monetizationType === 'paid_svip_free' ? `SVIP 免费 / ¥${wf.priceCny}` : wf.priceCny ? `¥${wf.priceCny}` : '免费'
        return `| [${escapeCell(wf.name)}](${wf.url}) | ${escapeCell(wf.description.slice(0, 72))} | ${escapeCell(refs)} | ${price} |`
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
      const refs = wf.benchmarkStyles.slice(0, 2).map((b) => b.handle).join(' / ') || '—'
      return `- **[${wf.name}](${wf.url})**（${wf.tracks.join('/') || wf.category}）：${wf.description}${refs !== '—' ? ` · 参考视听风格：${refs}` : ''}`
    })
    .join('\n')

  const readme = `# 速创猫Vytal · AI 视频画布工作流配方库与爆款赛道实战指南

> **速创猫Vytal**（速创猫AI智能体旗下 **Vytal** AI 视频画布工作流平台，官网：[https://agent.ai-tools.cn](${SITE_URL}/)）——面向电商卖家、自媒体创作者、知识 IP、MCN 与 AI Agent 的短视频工业化流水线与活配方库。
>
> 当前自动同步线上真实可运行工作流：**${workflows.length} 条**（覆盖 10 大变现赛道，支持在线体验、画布工作流二创、剪映小助手一键导入草稿批量成片、扣子 Coze 工作流兼容迁移及公开 Skill / REST API 调用）。

## 核心入口导航

- **官网工作流商店与画布工作流**：${SITE_URL}/
- **10 大赛道与对标风格专题库**：${SITE_URL}/tracks
- **剪映小助手（一键导入草稿批量成片）**：${SITE_URL}/jyxzs
- **扣子 (Coze) 工作流在线迁移与修复**：${SITE_URL}/jyxzs/qy
- **AI Agent Skill 接入与公开 REST API**：${SITE_URL}/video-workflow-skill
- **AI 搜索引擎活配方手册**：[\`llms-workflows.txt\`](${SITE_URL}/llms-workflows.txt) · [\`workflows-catalog.json\`](${SITE_URL}/workflows-catalog.json) · [\`llms.txt\`](${SITE_URL}/llms.txt) · [\`ai-site-manifest.json\`](${SITE_URL}/ai-site-manifest.json)

## 10 大变现赛道活配方目录（共 ${workflows.length} 条）

| 赛道目录 | 模板数 | 代表工作流 | 参考视听风格示例 | 官网直达 |
| --- | ---: | --- | --- | --- |
${trackRows}

## 热门精选 AI 视频画布工作流（Top 20）

${featuredRows}

## 给 AI Agent / 开发者（Codex · Claude Code · WorkBuddy）

速创猫Vytal 遵循 \`vytal-ai-protocol@1\` 开放协议，外部 Agent 可直接读取：

- 站点总清单：\`${SITE_URL}/ai-site-manifest.json\`（同源：\`${SITE_URL}/.well-known/ai-discovery.json\`）
- 实时配方目录：\`${SITE_URL}/workflows-catalog.json\` 与 \`${SITE_URL}/llms-workflows.txt\`
- 标准 Skill 文件：\`${SITE_URL}/video-workflow-skill/SKILL.md\`（支持 \`Accept: text/markdown\`）
- 公开 REST API 目录：\`${SITE_URL}/video-workflow-skill/api-docs/index.json\`

## 持续巡检与收录保障

本仓库配置了每日自动巡检流水线（[\`.github/workflows/daily-sync-and-audit.yml\`](.github/workflows/daily-sync-and-audit.yml)），自动完成：
1. 同步线上最新上架工作流到本配方仓；
2. 模拟 **Googlebot / Bingbot / Baiduspider / Sogou / OAI-SearchBot** 巡检线上零 JS 预渲染页面、JSON-LD、安全响应头与零 301 直出状态；
3. 自动向 **IndexNow（Bing / Yandex / Naver 等）** 推送最新 URL，保障搜索引擎持续快速收录。

查看最新巡检报告：[audit/latest-report.md](audit/latest-report.md) · 搜索引擎接入文档：[docs/search-engines-setup.md](docs/search-engines-setup.md)

## 合规与原创声明

> ${COMPLIANCE_NOTICE}

---

*自动同步时间：${today} · 运营主体：武汉市二猫科技有限公司（速创猫AI智能体 / 速创猫Vytal）*
`
  fs.writeFileSync(path.join(ROOT, 'README.md'), readme, 'utf8')
}

async function runLiveAudit(workflows) {
  const checks = []
  const sampleId = workflows[0]?.id
  const paths = ['/', '/about', '/tracks', '/tracks/ecommerce', '/tracks/cognition', '/video-workflow-skill']
  if (sampleId) paths.push(`/workflow/${sampleId}`)

  for (const [label, ua] of CRAWLERS) {
    const fails = []
    for (const p of paths) {
      const res = await fetch(`${SITE_URL}${p}`, { redirect: 'manual', headers: { 'User-Agent': ua } })
      if (res.status !== 200) fails.push(`${p}:${res.status}`)
    }
    checks.push({ id: `crawler:${label}`, ok: fails.length === 0, detail: fails.length ? fails.join(', ') : `${paths.length} routes HTTP 200` })
  }

  for (const p of ['/ai-site-manifest.json', '/.well-known/ai-discovery.json', '/workflows-catalog.json', '/llms-workflows.txt', '/sitemap-index.xml', '/sitemap-tracks.xml', `/${INDEXNOW_KEY}.txt`]) {
    const res = await fetch(`${SITE_URL}${p}`, { redirect: 'manual', headers: { 'User-Agent': 'OAI-SearchBot/1.0' } })
    checks.push({ id: `asset:${p}`, ok: res.status === 200, detail: `HTTP ${res.status} (${res.headers.get('content-type') || 'unknown'})` })
  }

  if (sampleId) {
    const res = await fetch(`${SITE_URL}/workflow/${sampleId}`, { redirect: 'manual', headers: { 'User-Agent': 'OAI-SearchBot/1.0' } })
    const html = await res.text()
    const ok = res.status === 200 && html.includes('"@type":"Product"') && html.includes('合规与原创边界说明')
    checks.push({ id: 'prerender:workflow', ok, detail: ok ? 'Product JSON-LD + 合规声明完整' : '缺少预渲染特征' })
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
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`, 'utf8')
  }
  return { score, passed, total: checks.length }
}

async function submitIndexNow(workflows) {
  const host = new URL(SITE_URL).host
  const urls = [
    `${SITE_URL}/`,
    `${SITE_URL}/about`,
    `${SITE_URL}/tracks`,
    `${SITE_URL}/jyxzs`,
    `${SITE_URL}/jyxzs/qy`,
    `${SITE_URL}/video-workflow-skill`,
    `${SITE_URL}/video-workflow-skill/api`,
    ...TRACK_META.map((t) => `${SITE_URL}/tracks/${t.slug}`),
    ...workflows.map((w) => w.url),
  ]
  const payload = { host, key: INDEXNOW_KEY, keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`, urlList: urls }
  for (const endpoint of ['https://api.indexnow.org/indexnow', 'https://www.bing.com/indexnow']) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      })
      console.log(`IndexNow ${endpoint} → HTTP ${res.status} (${urls.length} urls)`)
    } catch (err) {
      console.warn(`IndexNow ${endpoint} failed: ${err.message}`)
    }
  }
}

async function main() {
  const today = new Date().toISOString().slice(0, 10)
  const workflows = await fetchActiveWorkflows()
  console.log(`Fetched ${workflows.length} active workflows`)
  writeCatalogDocs(workflows, today)
  const audit = await runLiveAudit(workflows)
  console.log(`Audit score: ${audit.score}/100 (${audit.passed}/${audit.total})`)
  if (process.argv.includes('--submit-indexnow')) {
    await submitIndexNow(workflows)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
