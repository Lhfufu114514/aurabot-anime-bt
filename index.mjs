// 番剧磁力（anime-bt）—— 大肥鱼去爱恋动漫帮你找番剧资源
//
// 主人要的样子：
//   「化物语」                    → 默认简中 · 外挂 · 合集（已完结番优先合集）
//   「化物语 第一集 繁中 内嵌」    → 只要第一集、繁中、内嵌
//   「葬送的芙莉莲」              → 这部在连载，优先最新一集的单集资源
// 判断依据：
//   · Bangumi 番组计划 —— 认番、别名、全几话、「播放结束」判断完结没（主依据）
//   · 萌娘百科        —— bgm 查不到时兜底认名字（副依据）
//
// 三条入口：私聊里一句「帮我找化物语的资源」直接接管；/番剧 命令；给她的 anime_bt_search 工具。
// 磁力由模块自己发出去（不让模型转述），只给 magnet:?xt=urn:btih:<hash> 的短形式。
// 资源站默认「爱恋动漫优先」，可以在面板切「只用 RSS（必要时借一次爱恋）」/「完全不碰爱恋」，
// 也可以用 state.json 的 sourceMode 钉死。聚合源 Anime Garden 一次请求就覆盖 花园/蜜柑/萌番组/ANi。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createKisssub } from './lib/kisssub.mjs'
import { createMikan } from './lib/sources/mikan.mjs'
import { createAgarden } from './lib/sources/agarden.mjs'
import { createAcgrip } from './lib/sources/acgrip.mjs'
import { createLiuli } from './lib/sources/liuli.mjs'
import { createSukebei } from './lib/sources/sukebei.mjs'
import { createBili } from './lib/bili.mjs'
import { createBangumi } from './lib/bangumi.mjs'
import { createMoegirl } from './lib/moegirl.mjs'
import { createFinder } from './lib/pipeline.mjs'
import { parseQuery, looksLikeTitle, detectFind } from './lib/query.mjs'
import {
  emptyStore,
  loadStore,
  saveStore,
  addSub,
  removeSub,
  subsOf,
  findSub,
  groupBySubject,
  latestEpisodeOf,
  due,
  dueSlot,
} from './lib/subscriptions.mjs'
import {
  loadGates,
  saveGates,
  openGate,
  closeGate,
  closeAll,
  gateOpen,
  statusOf,
  prune as pruneGates,
  parseGateText,
  FEATURES,
  DEFAULT_MINUTES,
} from './lib/gates.mjs'
import {
  loadQuota,
  saveQuota,
  take as takeQuota,
  peek as peekQuota,
  prune as pruneQuota,
  clearChat as clearChatQuota,
  DEFAULT_LIMIT,
} from './lib/quota.mjs'

const LANG_OPTIONS = [
  { value: 'simp', label: '简中' },
  { value: 'trad', label: '繁中' },
  { value: 'both', label: '简繁都行' },
]
const TYPE_OPTIONS = [
  { value: 'ext', label: '外挂字幕' },
  { value: 'soft', label: '内封字幕' },
  { value: 'hard', label: '内嵌字幕' },
  { value: 'any', label: '不限' },
]

const TYPE_LABEL = { ext: '外挂', soft: '内封', hard: '内嵌', any: '不限' }
const LANG_LABEL = { simp: '简中', trad: '繁中', both: '简繁', any: '不限' }

export default {
  id: 'anime-bt',
  name: '番剧磁力',
  version: '1.11.0',
  api: 1,
  description: '找番剧资源：爱恋动漫为主，蜜柑计划 / ACG.RIP 兜底；按简繁、内嵌内封外挂、单集合集筛磁力。',
  defaults: {
    enabled: true,
    defaultSubLang: 'simp',
    defaultSubType: 'ext',
    maxResults: 3,
    allowGroup: false,
    fastPath: true,
    directSend: true,
    appendTracker: false,
    fallbackSites: true,
    subscribeEnabled: true,
    biliCheck: true,
    gateEnabled: true,
    gateMinutes: 10,
    quotaPerUserHour: 5,
    notifyHours: '8,20',
    // auto = 爱恋优先；backup = 只用 RSS / 镜像源；rssFirst = RSS 优先、必要时才借一次爱恋
    sourceMode: 'auto',
    // 成人源（琉璃神社 / Sukebei）：只在「里番」需求或正片站空手时兜底
    adultSearch: true,
    quotaPerHour: 30,
    proxy: '',
  },
  settings: [
    { key: 'enabled', label: '打开', type: 'switch', hint: '关掉后私聊不接管、工具也不给她用' },
    {
      key: 'defaultSubLang',
      label: '默认字幕语言',
      type: 'select',
      options: LANG_OPTIONS,
      hint: '对方没说简中/繁中时按这个找',
    },
    {
      key: 'defaultSubType',
      label: '默认字幕形态',
      type: 'select',
      options: TYPE_OPTIONS,
      hint: '外挂=单独字幕文件；内封=字幕在文件里可关；内嵌=烧死在画面上。默认按主人说的「外挂」',
    },
    { key: 'maxResults', label: '一次给几条', type: 'number', min: 1, max: 6, step: 1 },
    { key: 'allowGroup', label: '群里也能用', type: 'switch', hint: '关着时只在主人私聊生效' },
    {
      key: 'directSend',
      label: '磁力由模块直接发出',
      type: 'switch',
      hint: '开着时她调用工具后，清单由模块自己发到聊天里（模型改写会把 magnet 前缀弄丢，迅雷就认不出来）',
    },
    {
      key: 'appendTracker',
      label: '磁力带 tracker',
      type: 'switch',
      hint: '默认只给 magnet:?xt=urn:btih:hash 的短形式；链接太长容易被 QQ 折行截断',
    },
    {
      key: 'sourceMode',
      label: '资源站模式',
      type: 'select',
      options: [
        { value: 'auto', label: '爱恋动漫优先（不灵再换备选）' },
        { value: 'rssFirst', label: '只用 RSS（实在找不到才借一次爱恋）' },
        { value: 'backup', label: '只用 RSS / 聚合源（完全不碰爱恋）' },
        { value: 'kisssub', label: '只用爱恋动漫' },
      ],
      hint: '把模块发给别人用时，建议选「只用 RSS / 镜像源」——不给人小站添压力',
    },
    {
      key: 'fallbackSites',
      label: '主站不行时换备选',
      type: 'switch',
      hint: '只在「爱恋动漫优先」模式里起作用：限流或打不开时改用蜜柑计划、ACG.RIP',
    },
    {
      key: 'quotaPerHour',
      label: '每小时最多搜爱恋动漫几十次',
      type: 'number',
      min: 5,
      max: 120,
      step: 5,
      hint: '爱恋动漫是爱好者在维护的小站。配额用完后这个小时就只用备选源，别把人家当免费 API',
    },
    {
      key: 'adultSearch',
      label: '里番源（琉璃神社 / Sukebei）',
      type: 'switch',
      hint: '只在说了「里番/无修/R18」或正片站空手时用；琉璃神社要借 jina 读（它挂了 Cloudflare），慢一点',
    },
    { key: 'subscribeEnabled', label: '追番订阅', type: 'switch', hint: '定时查更新，有新的就 @ 订阅的人' },
    {
      key: 'biliCheck',
      label: '顺带查 B 站有没有正版',
      type: 'switch',
      hint: '查到就多给一行正版链接（只给链接，不下载）；查不到不显示',
    },
    {
      key: 'notifyHours',
      label: '每天几点查',
      type: 'text',
      placeholder: '8,20',
      hint: '24 小时制，逗号分隔；电脑关着错过了，开机后会补一次',
    },
    {
      key: 'gateEnabled',
      label: '群里按需开启',
      type: 'switch',
      hint: '开了之后，群里要先说「鱼鱼找番」才响应（默认 30 分钟后自动关；说「-永久开启」就不关）',
    },
    {
      key: 'gateMinutes',
      label: '临时开启多少分钟',
      type: 'number',
      min: 5,
      max: 240,
      step: 5,
      hint: '从开启那一刻开始算，不续期',
    },
    {
      key: 'quotaPerUserHour',
      label: '每人每小时几次',
      type: 'number',
      min: 1,
      max: 30,
      step: 1,
      hint: '同一个群里同一个 QQ，1 小时内最多问几次找番；只管找番，不管订阅',
    },
    {
      key: 'fastPath',
      label: '私聊自动接管',
      type: 'switch',
      hint: '主人私聊说「帮我找XX的资源 / 有没有XX的磁力」时直接去找，不绕一遍模型',
    },
    {
      key: 'proxy',
      label: 'HTTP 代理',
      type: 'text',
      placeholder: 'http://127.0.0.1:7897',
      hint: '直连能通就留空；域名被解析成 fake-ip 时填本机代理',
    },
  ],

  setup(api) {
    // 资源站模式可以"钉"在数据目录里（state.json 的 sourceMode），这样不改面板也能生效。
    // 面板里改的话以 state.json 为准，删掉那个键就交回面板。
    let pinnedMode = ''
    const S = () => {
      const s = { ...api.defaults, ...api.settings() }
      if (['backup', 'rssFirst', 'auto', 'kisssub'].includes(pinnedMode)) s.sourceMode = pinnedMode
      return s
    }
    const log = (m) => {
      try {
        api.log.info(m)
      } catch {}
    }
    const warn = (m) => {
      try {
        api.log.warn(m)
      } catch {}
    }

    const dataDir = () => {
      try {
        return api.dataDir()
      } catch {
        return api.dir
      }
    }
    const cachePath = () => join(dataDir(), 'bgm-cache.json')

    let bgmCache = {}
    try {
      bgmCache = JSON.parse(readFileSync(cachePath(), 'utf8')) || {}
    } catch {
      bgmCache = {}
    }
    let saveTimer = null
    const saveBgmCache = (data) => {
      bgmCache = data
      if (saveTimer) return
      saveTimer = setTimeout(() => {
        saveTimer = null
        try {
          mkdirSync(dataDir(), { recursive: true })
          const keys = Object.keys(bgmCache)
          if (keys.length > 300) {
            keys.sort((a, b) => (bgmCache[a].at || 0) - (bgmCache[b].at || 0))
            for (const k of keys.slice(0, keys.length - 300)) delete bgmCache[k]
          }
          writeFileSync(cachePath(), JSON.stringify(bgmCache), 'utf8')
        } catch (e) {
          warn('番组缓存写盘失败：' + e.message)
        }
      }, 1200)
      saveTimer.unref?.()
    }

    // 限流解封时间要跨重启记住，不然模块一重载就又会去撞一次
    const statePath = () => join(dataDir(), 'state.json')
    let runtimeState = {}
    try {
      runtimeState = JSON.parse(readFileSync(statePath(), 'utf8')) || {}
    } catch {
      runtimeState = {}
    }
    const saveBlockedUntil = (until) => {
      runtimeState.kisssubBlockedUntil = until
      try {
        mkdirSync(dataDir(), { recursive: true })
        writeFileSync(statePath(), JSON.stringify(runtimeState))
      } catch (e) {
        warn('限流状态落盘失败：' + e.message)
      }
    }
    if (typeof runtimeState.sourceMode === 'string') {
      pinnedMode = runtimeState.sourceMode
      log(`资源站模式被 state.json 钉住：${pinnedMode}`)
    }

    // 代理可能被改，重建一次引擎
    let engines = null
    let enginesKey = ''
    // 资源站的顺序跟着「资源站模式」走，查询和追番订阅共用这一份
    function sourceList() {
      const cur = S()
      const mode = cur.sourceMode || 'auto'
      // 定时任务可能在第一次查询之前就跑（开机补跑），这时引擎还没建，先建出来
      const e = engines || getEngines()
      if (mode === 'backup') return [e.mikan, e.agarden, e.acgrip]
      if (mode === 'rssFirst') return [e.mikan, e.agarden, e.acgrip, e.kisssub]
      if (mode === 'kisssub') return [e.kisssub]
      return cur.fallbackSites === false ? [e.kisssub] : [e.kisssub, e.mikan, e.agarden, e.acgrip]
    }

    // 成人源：只在「里番」需求或正片站空手时用。琉璃神社要过 jina，慢，所以放前面只试一次；
    // Sukebei 是 RSS，便宜，兜在后面。
    function adultSourceList() {
      const cur = S()
      if (cur.adultSearch === false) return []
      const e = engines || getEngines()
      return [e.sukebei, e.liuli].filter(Boolean)
    }

    function getEngines() {
      const s = S()
      const key = String(s.proxy || '').trim()
      if (engines && enginesKey === key) return engines
      enginesKey = key
      engines = {
        kisssub: createKisssub({
          proxy: key,
          log,
          initialBlockedUntil: runtimeState.kisssubBlockedUntil || 0,
          onBlocked: saveBlockedUntil,
          budget: () => S().quotaPerHour,
        }),
        mikan: createMikan({ proxy: key, log }),
        agarden: createAgarden({ proxy: key, log }),
        acgrip: createAcgrip({ proxy: key, log }),
        liuli: createLiuli({ proxy: key, log }),
        sukebei: createSukebei({ proxy: key, log }),
        bili: createBili({ proxy: key, log }),
        bangumi: createBangumi({
          proxy: key,
          log,
          readCache: () => bgmCache,
          writeCache: saveBgmCache,
        }),
        moegirl: createMoegirl({ proxy: key, log }),
      }
      engines.finder = createFinder({
        proxy: key,
        log,
        bangumi: engines.bangumi,
        kisssub: engines.kisssub,
        srcs: sourceList,
        adultSrcs: adultSourceList,
        bili: engines.bili,
        moegirl: engines.moegirl,
        defaults: S,
      })
      return engines
    }

    // 同一个问题十分钟内问第二遍就用上次的结果：站点会限流，别重复打
    const resultCache = new Map()
    const RESULT_TTL = 10 * 60 * 1000
    async function find(opts) {
      const key = JSON.stringify([
        String(opts.title || ''),
        opts.episode == null ? '' : opts.episode,
        opts.subLang || '',
        opts.subType || '',
        opts.prefer || '',
        opts.limit || '',
      ])
      const hit = resultCache.get(key)
      if (hit && Date.now() - hit.at < RESULT_TTL) return hit.value
      const r = await getEngines().finder.find(opts)
      if (r && r.ok) {
        if (resultCache.size > 50) {
          const oldest = [...resultCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
          if (oldest) resultCache.delete(oldest[0])
        }
        resultCache.set(key, { at: Date.now(), value: r })
      }
      return r
    }

    // ---------- 追番订阅（邮局订阅卡那套） ----------
    const subsPath = () => join(dataDir(), 'subscriptions.json')
    let subsStore = loadStore(subsPath())
    const saveSubs = () => saveStore(subsPath(), subsStore)

    // ---------- 群里的开关（鱼鱼找番 / 鱼鱼订阅） ----------
    const gatesPath = () => join(dataDir(), 'gates.json')
    let gatesStore = loadGates(gatesPath())
    const saveGatesStore = () => saveGates(gatesPath(), gatesStore)

    // 找番的每小时次数（按 群+QQ 计）
    const quotaPath = () => join(dataDir(), 'quota.json')
    let quotaStore = loadQuota(quotaPath())
    const saveQuotaStore = () => saveQuota(quotaPath(), quotaStore)
    const quotaLimit = () => Number(S().quotaPerUserHour) || DEFAULT_LIMIT

    /** 这个聊天现在能不能用某项功能：私聊不拦，群里看窗口 */
    function canUse(chatId, feature) {
      const s = S()
      if (!s.gateEnabled) return true
      if (!String(chatId || '').startsWith('group:')) return true
      return gateOpen(gatesStore, chatId, feature)
    }

    /**
     * 这个人这次要不要算次数。
     * 永久开启是群主/管理员亲手开的常开窗口，再按人头卡 5 次就自相矛盾了；
     * 主人自己调试也别被自己的规则绊住。
     */
    function quotaExempt(chatId, userId) {
      const g = gatesStore.chats[chatId] && gatesStore.chats[chatId].find
      if (g && g.until === 0) return true
      try {
        if (userId && api.isOwner(userId)) return true
      } catch {}
      return false
    }

    /** 花掉一次找番额度；不够就返回差多少 */
    function spendFindQuota(chatId, userId) {
      if (!String(chatId || '').startsWith('group:')) return { ok: true }
      if (quotaExempt(chatId, userId)) return { ok: true, exempt: true }
      const r = takeQuota(quotaStore, chatId, userId, { limit: quotaLimit() })
      if (r.ok) saveQuotaStore()
      return r
    }

    const quotaText = (r) => {
      const mins = Math.max(1, Math.ceil((r.resetInMs || 0) / 60000))
      return `这一小时你问够 ${quotaLimit()} 次了，${mins} 分钟后再来（已经发出去的链接还在，往上翻就行）。`
    }

    const canManage = (msg) =>
      api.isOwner(msg.userId) || msg.role === 'owner' || msg.role === 'admin'

    function gateReply(chatId, feature, action, canPermanent = true) {
      const label = FEATURES[feature] || feature
      const minutes = Number(S().gateMinutes) || DEFAULT_MINUTES
      if (action === 'off') {
        const had = closeGate(gatesStore, chatId, feature)
        saveGatesStore()
        return had ? `${label}关掉了。` : `${label}本来就没开。`
      }
      if (action === 'foreverOff') {
        const cur = statusOf(gatesStore, chatId).find((x) => x.feature === feature)
        if (!cur || !cur.permanent) {
          return `${label}现在不是永久开启（本来就是 ${minutes} 分钟窗口 + 每人每小时 ${quotaLimit()} 次）。`
        }
        // 从永久降级回普通：窗口收回成 10 分钟，次数限制重新生效。
        // 顺手把这个群的次数清零，否则刚关永久就撞上自己之前用掉的额度，看着还是坏的。
        openGate(gatesStore, chatId, feature, { minutes })
        saveGatesStore()
        const n = clearChatQuota(quotaStore, chatId)
        if (n) saveQuotaStore()
        return `${label}的永久开启关掉了，改成 ${minutes} 分钟窗口，每人每小时还是 ${quotaLimit()} 次（次数已清零）。`
      }
      if (action === 'forever') {
        openGate(gatesStore, chatId, feature, { permanent: true })
        saveGatesStore()
        return `${label}永久开启，直到有人发「鱼鱼${label}-关闭」或「鱼鱼${label}-关闭永久开启」。`
      }
      openGate(gatesStore, chatId, feature, { minutes })
      saveGatesStore()
      return canPermanent
        ? `${label}开了，${minutes} 分钟有效（说「鱼鱼${label}-永久开启」可以一直开着）。`
        : `${label}开了，${minutes} 分钟有效（要一直开着得让群主或管理员来）。`
    }

    function gateStatusText(chatId, userId) {
      if (!String(chatId || '').startsWith('group:')) return '私聊不用开，随时能用。'
      const list = statusOf(gatesStore, chatId)
      const on = list.filter((x) => x.on)
      const q = peekQuota(quotaStore, chatId, userId, { limit: quotaLimit() })
      const lines = on.length
        ? ['这个群现在开着：', ...on.map((x) => (x.permanent ? `· ${x.label}（永久）` : `· ${x.label}（还剩 ${x.minutesLeft} 分钟）`))]
        : ['这个群现在什么都没开。发「鱼鱼找番」或「鱼鱼订阅」。']
      if (on.some((x) => x.feature === 'find')) {
        if (quotaExempt(chatId, userId)) lines.push('次数不限（永久开启）。')
        else lines.push(q.left > 0 ? `你这小时还能问 ${q.left} 次找番。` : `你这小时的 ${quotaLimit()} 次找番用完了。`)
      }
      return lines.join('\n')
    }

    // 「鱼鱼找番」「鱼鱼找番-永久开启」「鱼鱼找番-关闭永久开启」「鱼鱼订阅-关闭」「鱼鱼状态」「鱼鱼全关」
    api.on('message', async (msg) => {
      const s = S()
      if (!s.enabled || !s.gateEnabled) return false
      if (msg.kind !== 'group') return false
      const cmd = parseGateText(msg.text)
      if (!cmd) return false

      if (cmd.feature === 'status') {
        await api.reply(msg, gateStatusText(msg.chatId, msg.userId))
        return true
      }
      if (cmd.feature === 'all') {
        if (!canManage(msg)) {
          await api.reply(msg, '关功能得群主或管理员来。')
          return true
        }
        const n = closeAll(gatesStore, msg.chatId)
        saveGatesStore()
        await api.reply(msg, n ? `全关了（${n} 项）。` : '本来就没开。')
        return true
      }

      const feature = cmd.feature
      const action = cmd.action
      // 开 10 分钟窗口谁都能开；「永久开启」「关闭」「只关永久」只有主人 / 群主 / 管理员能动
      if ((action === 'off' || action === 'forever' || action === 'foreverOff') && !canManage(msg)) {
        await api.reply(
          msg,
          action === 'forever'
            ? '永久开启得群主或管理员来；你可以直接发「鱼鱼找番」开 10 分钟。'
            : '关功能得群主或管理员来。',
        )
        return true
      }
      await api.reply(msg, gateReply(msg.chatId, feature, action, canManage(msg)))
      return true
    })



    // 查一部番的更新：只用一两个关键词，别把几个源全打一遍
    async function searchRowsFor(names) {
      const list = [names[0], names[1]].filter(Boolean)
      for (const src of sourceList()) {
        if (!src || typeof src.search !== 'function') continue
        try {
          for (const kw of list) {
            const rows = await src.search(kw)
            if (rows.length) return rows
          }
        } catch (e) {
          log(`查更新时 ${src.label || src.id} 没给结果：${e && e.message}`)
        }
      }
      return []
    }

    async function checkSubject(group) {
      const names = (group.names && group.names.length ? group.names : [group.name]).filter(Boolean)
      const rows = await searchRowsFor(names)
      return { ...latestEpisodeOf(rows, names), names }
    }

    async function subscribe({ chatId, kind, userId, nickname, title }) {
      const s = S()
      if (!s.enabled || !s.subscribeEnabled) return '追番订阅关着呢，先在设置里打开。'
      if (!chatId || !userId) return '得在聊天里说才行。'
      const q = parseQuery(title)
      const name = q.title || String(title || '').trim()
      if (!name) return '用法：/订阅 葬送的芙莉莲'

      let subject = null
      try {
        subject = await getEngines().bangumi.resolve(name)
      } catch (e) {
        log('订阅认番失败：' + (e && e.message))
      }
      const realName = (subject && subject.name) || name
      const names = [...new Set([subject && subject.nameCn, subject && subject.nameJa, name, ...((subject && subject.names) || [])].filter(Boolean))]
      const subjectId = subject ? String(subject.id) : 'kw:' + name

      const existed = findSub(subsStore, { chatId, userId, subjectId })
      const { ep } = await checkSubject({ name: realName, names })
      const r = addSub(subsStore, { chatId, kind, userId, nickname, subjectId, name: realName, names, lastEp: ep })
      saveSubs()
      if (!r.ok) return r.reason
      if (r.duplicate || existed) {
        return `《${realName}》你已经在追了，上次播到第${r.sub.lastEp}集，有新集我会 @ 你。`
      }
      return ep
        ? `记下了：${realName}，现在更新到第${ep}集。之后有新集我在这儿 @ 你。`
        : `记下了：${realName}。现在还没查到更新，一有新集我 @ 你。`
    }

    function unsubscribe({ chatId, userId, title }) {
      const kw = parseQuery(title).title || String(title || '').trim()
      if (!kw) return '用法：/退订 葬送的芙莉莲'
      const n = removeSub(subsStore, { chatId, userId, keyword: kw })
      saveSubs()
      return n ? `退了 ${n} 部，不再给你播了。` : '没找到你订的这部（/我的订阅 看看）。'
    }

    function listSubs({ chatId, userId }) {
      const list = subsOf(subsStore, { chatId, userId })
      if (!list.length) return '你还没订番。发「订阅 葬送的芙莉莲」就行。'
      const lines = [`你在这儿订了 ${list.length} 部：`]
      list.forEach((s, i) => lines.push(`${i + 1}. ${s.name}${s.lastEp ? `（第${s.lastEp}集）` : ''}`))
      return lines.join('\n')
    }

    function buildAnnounce(list) {
      const segs = [{ type: 'text', data: { text: '【追番更新】\n' } }]
      for (const { sub, ep, item, name } of list) {
        if (sub.kind === 'group') segs.push({ type: 'at', data: { qq: String(sub.userId) } })
        segs.push({ type: 'text', data: { text: ` ${name} 第${ep}集\n` } })
        if (item && item.magnet) segs.push({ type: 'text', data: { text: `${item.magnet}\n` } })
      }
      return segs
    }

    async function runChecks() {
      const groups = groupBySubject(subsStore)
      if (!groups.length) return { checked: 0, notified: 0 }
      const updates = new Map()
      let checked = 0
      for (const g of groups) {
        let ep = 0
        let item = null
        try {
          const r = await checkSubject(g)
          ep = r.ep
          item = r.item
          checked++
        } catch (e) {
          for (const sub of g.subs) sub.fails = (sub.fails || 0) + 1
          saveSubs()
          continue
        }
        if (!ep) continue
        const hits = due(g.subs, ep)
        for (const sub of hits) {
          sub.lastEp = Math.max(sub.lastEp || 0, ep)
          sub.lastUpdateAt = Date.now()
          sub.lastCheck = Date.now()
          sub.fails = 0
          const arr = updates.get(sub.chatId) || []
          arr.push({ sub, ep, item, name: g.name })
          updates.set(sub.chatId, arr)
        }
        saveSubs()
      }
      let notified = 0
      for (const [chatId, list] of updates) {
        try {
          await api.sendSegments(chatId, buildAnnounce(list), '追番更新')
          notified += list.length
        } catch (e) {
          warn('追番播报失败：' + (e && e.message))
        }
      }
      return { checked, notified }
    }

    async function tick() {
      const s = S()
      // 顺手把过期的群窗口和过期的次数记录清掉
      if (pruneGates(gatesStore) > 0) saveGatesStore()
      if (pruneQuota(quotaStore) > 0) saveQuotaStore()
      if (!s.enabled || !s.subscribeEnabled) return
      if (!subsStore.subs.length) return
      const hours = String(s.notifyHours || '8,20')
        .split(/[,，\s]+/)
        .map(Number)
        .filter((h) => Number.isFinite(h) && h >= 0 && h <= 23)
      const slot = dueSlot(Date.now(), subsStore.lastRun, hours.length ? hours : [8, 20])
      if (!slot) return
      subsStore.lastRun = { ...(subsStore.lastRun || {}), lastSlot: slot, at: Date.now() }
      saveSubs()
      try {
        const r = await runChecks()
        log(`追番检查（${slot}）：查了 ${r.checked} 部，播报 ${r.notified} 条`)
      } catch (e) {
        warn('追番检查出错：' + (e && e.message))
      }
    }

    const usage = '用法：/番剧 化物语 第一集 繁中 内嵌　　或者直接说「帮我找化物语的资源」'

    // ---------- 命令 ----------
    api.command({
      name: '番剧',
      aliases: ['番', 'anime', 'magnet', '磁力'],
      desc: '找番剧磁力：/番剧 化物语 第一集 繁中 内嵌（不给集数就按番剧状态挑）',
      run: async (arg, msg) => {
        const s = S()
        if (!s.enabled) return '番剧磁力模块关着呢，先在设置里打开。'
        if (msg && msg.chatId && !canUse(msg.chatId, 'find')) {
          return `这个群还没开找番，发一句「鱼鱼找番」就能用（${Number(s.gateMinutes) || DEFAULT_MINUTES} 分钟）。`
        }
        const q = parseQuery(arg)
        if (!q.title) return usage
        if (msg && msg.chatId) {
          const quota = spendFindQuota(msg.chatId, msg.userId)
          if (!quota.ok) return quotaText(quota)
        }
        let r
        try {
          r = await find(q)
        } catch (e) {
          return '找资源的时候出错了：' + (e && e.message)
        }
        // 有封面就先甩一张，像在安利
        if (r.ok && r.subject && r.subject.cover) {
          try {
            await api.sendImage(msg?.chatId, r.subject.cover)
          } catch {}
        }
        return r.text
      },
    })

    // ---------- 工具 ----------
    api.tool(({ level, chat }) => {
      const s = S()
      if (!s.enabled) return []
      const chatId = chat && chat.chatId
      // 私聊主人随时能用；群聊要先「鱼鱼找番」把窗口打开
      if (level !== 'full') {
        const groupOpen = chat && chat.kind === 'group' && canUse(chatId, 'find')
        if (!s.allowGroup || !groupOpen) return []
      }
      return api.defineTool({
        name: 'anime_bt_search',
        description:
          '找番剧的 BT 磁力（爱恋动漫/蜜柑/动漫花园）。对方要资源、种子、磁力、合集时用。查到后清单由模块直接发出，你只需接一句话，别复述链接。',
        properties: {
          title: { type: 'string', description: '番名' },
          episode: { type: 'number', description: '只要某集时填集数' },
          subLang: { type: 'string', enum: ['simp', 'trad', 'both', 'any'], description: 'simp简中 trad繁中 both都行 any没提' },
          subType: { type: 'string', enum: ['hard', 'soft', 'ext', 'any'], description: 'hard内嵌 soft内封 ext外挂 any没提' },
          prefer: { type: 'string', enum: ['auto', 'batch', 'single'], description: 'auto按完结 batch合集 single单集' },
        },
        required: ['title'],
        execute: async (input) => {
          const cur = S()
          if (!cur.enabled) return { ok: false, message: '番剧磁力模块没开。' }
          const title = String(input && input.title ? input.title : '').trim()
          if (!title) return { ok: false, message: '要给我一个番名。' }
          // 群里同样受"每人每小时几次"约束
          const isGroup = String(chatId || '').startsWith('group:')
          if (isGroup) {
            const quota = spendFindQuota(chatId, chat && chat.userId)
            if (!quota.ok) return { ok: false, message: quotaText(quota) }
          }
          try {
            const r = await find({
              title,
              episode: input.episode,
              subLang: input.subLang || 'any',
              subType: input.subType || 'any',
              prefer: input.prefer || 'auto',
              limit: cur.maxResults,
            })
            // 查到就直接由模块发出去：模型转述会把 magnet 前缀吃掉，迅雷就认不出来了
            if (r.ok && cur.directSend && chatId) {
              try {
                await api.sendText(chatId, r.text)
                return {
                  ok: true,
                  message:
                    '完整的资源清单已经由模块直接发到聊天里了，磁力以那条消息为准。你只需要顺着说一句话（比如「找好啦」），不要复述、不要改写链接。',
                }
              } catch (e) {
                warn('直接发送失败，改为交给她转述：' + (e && e.message))
              }
            }
            return { ok: r.ok !== false, message: r.text }
          } catch (e) {
            return { ok: false, message: '找资源失败：' + (e && e.message) }
          }
        },
      })
    })

    // ---------- 快捷通道（主人私聊 / 群里开了窗口） ----------
    api.on('message', async (msg) => {
      const s = S()
      if (!s.enabled || !s.fastPath) return false
      if (msg.kind === 'private') {
        if (!api.isOwner(msg.userId)) return false
      } else if (msg.kind === 'group') {
        // 群里得先「鱼鱼找番」把窗口打开
        if (!canUse(msg.chatId, 'find')) return false
      } else {
        return false
      }
      const query = detectFind(msg.text)
      if (!query) return false
      // 每人每小时有次数上限：超了直接告知，别让她再答一遍
      if (msg.kind === 'group') {
        const quota = spendFindQuota(msg.chatId, msg.userId)
        if (!quota.ok) {
          await api.reply(msg, quotaText(quota))
          return true
        }
      }
      let ackTimer = null
      if (query.adult) {
        // 里番站要过代理，慢起来二十几秒；先说一句，别让人以为没反应
        ackTimer = setTimeout(() => {
          Promise.resolve(api.sendText(msg.chatId, '里番站在翻，稍等一下…')).catch(() => {})
        }, 8000)
      }
      try {
        const r = await find(query)
        if (ackTimer) { clearTimeout(ackTimer); ackTimer = null }
        await api.reply(msg, r.text)
        return true
      } catch (e) {
        if (ackTimer) clearTimeout(ackTimer)
        warn('快捷找资源失败：' + (e && e.message))
        return false
      }
    })

    // ---------- 订阅命令 ----------
    const senderOf = (msg) => ({
      chatId: msg && msg.chatId,
      kind: msg && msg.kind,
      userId: msg && msg.userId,
      nickname: msg && msg.nickname,
    })
    api.command({
      name: '订阅',
      aliases: ['追番', 'sub'],
      desc: '订阅一部番的更新：/订阅 葬送的芙莉莲（有新集就 @ 你）',
      run: async (arg, msg) => {
        if (msg && msg.chatId && !canUse(msg.chatId, 'sub')) return '这个群还没开订阅，发一句「鱼鱼订阅」就能用。'
        const r = await subscribe({ ...senderOf(msg), title: arg })
        return r
      },
    })
    api.command({
      name: '退订',
      aliases: ['取消订阅', 'unsub'],
      desc: '退掉一部番：/退订 葬送的芙莉莲',
      run: async (arg, msg) => {
        if (msg && msg.chatId && !canUse(msg.chatId, 'sub')) return '这个群还没开订阅，发一句「鱼鱼订阅」就能用。'
        const r = unsubscribe({ ...senderOf(msg), title: arg })
        return r
      },
    })
    api.command({
      name: '我的订阅',
      aliases: ['订阅列表', 'mysubs'],
      desc: '看看自己订了哪些番',
      run: async (arg, msg) => {
        if (msg && msg.chatId && !canUse(msg.chatId, 'sub')) return '这个群还没开订阅，发一句「鱼鱼订阅」就能用。'
        return listSubs(senderOf(msg))
      },
    })

    // 说「订阅吧」「帮我订阅XX」也能用，不用打斜杠
    api.on('message', async (msg) => {
      const s = S()
      if (!s.enabled || !s.subscribeEnabled) return false
      const text = String(msg.text || '').trim()
      if (!text || text.length > 40) return false

      let m = text.match(/^(?:帮我|给我|麻烦)?\s*(订阅|追番|订)\s*[:：]?\s*(.+)$/)
      const isSub = Boolean(m)
      const isUnsub = !isSub && /^(?:帮我|给我|麻烦)?\s*(退订|取消订阅)\s*[:：]?\s*(.*)$/.test(text)
      const isList = !isSub && !isUnsub && /^(我的订阅|订阅列表|我在追什么)[？?]?$/.test(text)
      if (!isSub && !isUnsub && !isList) return false
      // 群里要先「鱼鱼订阅」把窗口打开
      if (!canUse(msg.chatId, 'sub')) return false

      if (isSub) {
        const title = m[2].trim()
        if (!title || !looksLikeTitle(title)) return false
        const r = await subscribe({ ...senderOf(msg), title })
        await api.reply(msg, r)
        return true
      }
      if (isUnsub) {
        m = text.match(/^(?:帮我|给我|麻烦)?\s*(退订|取消订阅)\s*[:：]?\s*(.*)$/)
        const r = unsubscribe({ ...senderOf(msg), title: m[2] || '' })
        await api.reply(msg, r)
        return true
      }
      await api.reply(msg, listSubs(senderOf(msg)))
      return true
    })

    // 每 5 分钟看一眼该不该跑（每天 8 点 / 20 点各一次，错过开机补一次）
    api.every(5 * 60 * 1000, tick, '追番检查')
    api.later(45 * 1000, () => {
      tick().catch((e) => warn('追番检查（启动补跑）出错：' + (e && e.message)))
    })

    // ---------- 她的规则 ----------
    api.rule((kind) => {
      const s = S()
      if (!s.enabled) return ''
      if (kind === 'social' && !s.allowGroup) return ''
      return [
        '你会找番剧磁力：要资源/种子/磁力/合集时用 anime_bt_search（title 填番名；提了集数、简繁、内嵌/内封/外挂就填对应参数）。',
        '清单由模块直接发到聊天里，你只需接一句话，别复述磁力；没查到就直说。',
      ].join('\n')
    })

    api.onDispose(() => {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
    })

    log('番剧磁力已就绪（爱恋动漫 + bgm.tv）')
    return {
      search: (opts) => find(opts),
      label: () => `默认 ${LANG_LABEL[S().defaultSubLang] || '简中'} · ${TYPE_LABEL[S().defaultSubType] || '外挂'}`,
    }
  },
}

