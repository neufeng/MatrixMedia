// 分类记录的是命中的搜索方向，不代表已审核视频内容。
const presets = {
  社会搞笑段子: [
    'relatable everyday life comedy skits unexpected ending shorts',
    'funny public situations silent comedy shorts',
  ],
  儿童趣味解说: [
    'kids explain things funny interviews shorts',
    'fun science facts for kids explained shorts',
  ],
  创意物品: [
    'funny novelty gifts quirky household items shorts',
    'cute interactive plush toys funny reactions shorts',
    'clever everyday gadgets demonstration shorts',
    'amazing inventions shorts',
  ],
}

function categoryFor(topic) {
  return Object.keys(presets).find((key) => presets[key].includes(topic))
}

// 只调整分方向浏览顺序，保留标题未命中的候选供人工判断。
function relevance(category, title = '') {
  if (!category) return 1
  if (/official (trailer|clip)|movie trailer|series recap/i.test(title))
    return 0
  if (category === '创意物品') {
    if (
      /novelty|quirky|interactive|touch activated|talking .{0,30}toy|3d rug|funny gift|搞怪|互动|会说话/i.test(
        title
      )
    )
      return 3
    if (/gadget|invention|clever|plush|weird|创意|发明/i.test(title)) return 2
  }
  if (
    category === '社会搞笑段子' &&
    /skit|sketch|relatable|silent comedy|prank|laughter|段子|搞笑/i.test(title)
  )
    return 2
  if (
    category === '儿童趣味解说' &&
    /kids?.{0,25}(explain|question)|facts|science|explain.{0,20}kids?|科普|解说/i.test(
      title
    )
  )
    return 2
  return 1
}

function rank(s, category = '') {
  const videos = Object.values(s.videos)
    .filter((v) => !category || v.categories?.includes(category))
    .filter((v) => !s.only || s.following.includes(v.channel))
    .sort(
      (a, b) =>
        relevance(category, b.title) - relevance(category, a.title) ||
        b.views - a.views
    )
  const groups = new Map()
  for (const v of videos) {
    if (v.platform === 'x') continue
    if (!groups.has(v.channel))
      groups.set(v.channel, {
        id: v.channel,
        name: v.name,
        count: 0,
        views: 0,
        score: 0,
      })
    const g = groups.get(v.channel)
    g.count++
    g.score += relevance(category, v.title) * Math.log10(1 + v.views)
    g.views += v.views
  }
  const creators = [...groups.values()].sort(
    (a, b) => b.score / Math.sqrt(b.count) - a.score / Math.sqrt(a.count)
  )
  if (!category && s.manualCreators) {
    const pinned = []
    for (const [id, name] of Object.entries(s.manualCreators)) {
      if (s.only && !s.following.includes(id)) continue
      pinned.push({ count: 0, views: 0, score: 0, ...groups.get(id), id, name })
    }
    return {
      creators: [...pinned, ...creators.filter((c) => !s.manualCreators[c.id])],
      videos,
    }
  }
  return { creators, videos }
}
module.exports = { presets, categoryFor, rank }
