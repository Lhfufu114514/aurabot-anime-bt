// lib/adult.mjs —— 成人向资源的口子
//
// 这里只做两件事：判断「这句话是不是在要里番」，以及挡掉明显不该出的东西。
// 挡的是**标题里自己写着**的幼女向标签，不是靠猜：猜错过一次比漏一次难解释得多。

// 「里番 / 肉番 / 无修 / R18 / エロ」这些词一出现，就不用再绕正片站了
const ADULT_QUERY =
  /里番|裏番|肉番|无修|無修|无码|無碼|r18|18禁|エロ|成人向|成漫|拔作|同人动画|里区/i

// 标题自带这些标签的一律不出：幼女向、以及明确的真人色情
const BLOCKED_TITLE =
  /loli|lolita|ロリ|ろり|幼女|幼児|小女儿|正太|shota|ショタ|js\b|jc\b|女子小学生|小学生|女児|萝莉|蘿莉|児童|ちびっこ/i

export function isAdultQuery(text) {
  return ADULT_QUERY.test(String(text || ''))
}

export function isBlockedTitle(title) {
  return BLOCKED_TITLE.test(String(title || ''))
}

export function filterTitles(rows) {
  const kept = []
  let dropped = 0
  for (const r of rows || []) {
    if (isBlockedTitle(r && r.title)) {
      dropped++
      continue
    }
    kept.push(r)
  }
  return { rows: kept, dropped }
}
