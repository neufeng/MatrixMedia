const { presets, categoryFor, rank } = require('../../shared/youtubeTopics')
const { progressArgs, watchProgress } = require('./youtubeProgress')
const fs = require('fs')
const path = require('path')
const { promisify } = require('util')
const exec = promisify(require('child_process').execFile)
function createRadar(root, binary, fetcher) {
  const file = path.join(root, 'state.json')

  binary = binary || 'yt-dlp'
  const day = () => new Date().toLocaleDateString('sv-SE')
  const initial = () => ({
    limit: 5,
    approved: [],
    topics: [
      'funny animal moments shorts',
      ...Object.values(presets).flat(),
      'unexpected ending shorts',
    ],
    only: false,
    following: [],
    videos: {},
    downloads: {},
  })
  const channelId = /^UC[\w-]{22}$/
  const videoId = /^[\w-]{11}$/
  const localId = /^(?:[\w-]{11}|x\.\d{1,20})$/
  const sourceUrl = (id) =>
    id.startsWith('x.')
      ? 'https://x.com/i/status/' + id.slice(2)
      : 'https://www.youtube.com/watch?v=' + id
  const save = (s) => {
    fs.writeFileSync(file + '.tmp', JSON.stringify(s, null, 2))
    fs.renameSync(file + '.tmp', file)
  }
  async function run(args, notify) {
    const job = exec(
      binary,
      [
        '--ignore-config',
        ...(notify ? progressArgs : ['--no-progress']),
        '--socket-timeout',
        '15',
        '--retries',
        '1',
        ...args,
      ],
      { timeout: args.includes('-o') ? 600000 : 120000, maxBuffer: 8388608 }
    )
    if (notify) watchProgress(job.child, notify)
    const { stdout } = await job
    return stdout.trim()
  }
  async function scan(s, fetch = fetcher || run, notify) {
    const names = new Map([
      ...Object.entries(s.manualCreators || {}),
      ...Object.values(s.videos).map((v) => [v.channel, v.name]),
    ])
    const sources = s.following.map((id) => ({
      id,
      label: '博主 · ' + (names.get(id) || id),
      url: 'https://www.youtube.com/channel/' + id + '/shorts',
    }))
    if (!s.only)
      for (const topic of s.topics)
        sources.push({
          category: categoryFor(topic),
          label: '关键词 · ' + topic,
          url:
            'https://www.youtube.com/results?search_query=' +
            encodeURIComponent(topic) +
            '&sp=EgQQARgB',
        })
    if (!sources.length) throw Error('请先关注博主或填写关键词')
    const errors = []
    let hits = 0
    let added = 0
    let completed = 0
    function report(source) {
      if (notify)
        notify({
          stage: 'scan',
          source,
          completed,
          total: sources.length,
          percent: Math.floor((100 * completed) / sources.length),
          hits,
          added,
          failed: errors.length,
        })
    }
    for (const { id, url, label, category } of sources) {
      report(label)
      try {
        const data = await fetch([
          '--flat-playlist',
          '--playlist-end',
          '30',
          '-j',
          url,
        ])
        for (const line of data.split('\n').filter(Boolean)) {
          const x = JSON.parse(line)
          const channel = id || x.channel_id
          if (
            !videoId.test(x.id) ||
            !channelId.test(channel) ||
            (!(id && x.duration == null) &&
              !(x.duration >= 5 && x.duration <= 180))
          )
            continue
          const name =
            x.channel ||
            x.uploader ||
            names.get(channel) ||
            Object.values(s.videos).find((v) => v.channel === channel)?.name ||
            channel
          if (!s.videos[x.id]) added++
          const categories = new Set(s.videos[x.id]?.categories || [])
          if (category) categories.add(category)
          s.videos[x.id] = {
            categories: [...categories],
            id: x.id,
            title: x.title,
            channel,
            name,
            views: x.view_count || 0,
            duration: x.duration ?? s.videos[x.id]?.duration ?? null,
            seen: day(),
          }
          hits++
        }
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'EACCES') {
          errors.push(
            '无法启动 yt-dlp，请检查安装位置和执行权限。可执行文件路径为 ' +
              binary
          )
          break
        }
        errors.push(e.message.slice(-300))
      } finally {
        completed++
      }
    }
    report('正在保存采集结果')
    s.scanWarning = errors.length
      ? [...new Set(errors)].slice(0, 3).join('\n')
      : !hits
      ? '没有符合时长和频道条件的视频，请更换关键词或检查关注列表。'
      : ''
    return (
      '本轮命中 ' +
      hits +
      ' 条（含重复），新增 ' +
      added +
      ' 条，失败来源 ' +
      errors.length +
      ' 个。' +
      errors.join('\n')
    )
  }
  const used = (s) =>
    Object.values(s.downloads).filter((d) => d === day()).length
  function tool(dir, name) {
    const file = process.platform === 'win32' ? name + '.exe' : name
    return [
      path.join(dir, 'bin'),
      ...(process.platform === 'darwin'
        ? ['/opt/homebrew/bin', '/usr/local/bin']
        : []),
      ...(process.env.PATH || '').split(path.delimiter),
    ]
      .filter(path.isAbsolute)
      .map((folder) => path.join(folder, file))
      .find((candidate) => {
        try {
          fs.accessSync(candidate, fs.constants.X_OK)
          return fs.statSync(candidate).isFile()
        } catch {
          return false
        }
      })
  }
  async function download(s, id, fetch = fetcher || run, dir = root, notify) {
    if (!localId.test(id) || !s.videos[id]) throw Error('未知视频')
    if (s.downloads[id]) throw Error('已下载')
    if (used(s) >= s.limit) throw Error('今日下载已达上限')
    fs.mkdirSync(path.join(dir, 'videos'), { recursive: true })
    const output = path.join(dir, 'videos', id + '.mp4')
    const deno = tool(dir, 'deno')
    const ffmpeg = tool(dir, 'ffmpeg')
    try {
      await fetch(
        [
          '--no-playlist',
          '--no-overwrites',
          ...(id.startsWith('x.') ? ['--playlist-items', '1'] : []),
          ...(deno ? ['--js-runtimes', 'deno:' + deno] : []),
          ...(ffmpeg
            ? ['--ffmpeg-location', ffmpeg, '--merge-output-format', 'mp4']
            : []),
          '-f',
          ffmpeg
            ? 'bv[ext=mp4][vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4]/bv[ext=mp4]+ba[ext=m4a]'
            : 'b[ext=mp4]',
          '-o',
          output,
          sourceUrl(id),
        ],
        notify
      )
    } catch (e) {
      const why = e.stderr || e.message
      if (/sign in|not a bot|login required/i.test(why))
        throw Error(
          (id.startsWith('x.') ? 'X' : 'YouTube') +
            ' 要求登录验证。请打开原片在浏览器中核验账号；浏览器登录不会自动授权下载。可使用创作者提供的原文件。'
        )
      if (/requested format is not available/i.test(why))
        throw Error(
          ffmpeg
            ? '此视频没有可用的 MP4 音视频组合，请查看原片。'
            : '此视频需要合并音视频，请先安装 FFmpeg。'
        )
      if (e.killed) throw Error('下载超时，请检查网络后重试。')
      if (e.code === 'ENOENT') throw Error('未找到 yt-dlp，请检查安装路径。')
      throw Error(
        '下载失败：' +
          String(why)
            .trim()
            .split('\n')
            .pop()
            .replace(/https?:\/\/\S+/g, '[链接]')
            .slice(0, 220)
      )
    }
    if (!fs.statSync(output).size) throw Error('文件为空')
    s.downloads[id] = day()
    return output
  }
  function settings(s, { limit, topics, only }) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 0 ||
      typeof topics !== 'string' ||
      typeof only !== 'boolean'
    )
      throw Error('配置无效')
    Object.assign(s, {
      limit,
      only,
      topics: [
        ...new Set(
          topics
            .split('\n')
            .map((t) => t.trim())
            .filter(Boolean)
        ),
      ],
    })
  }

  async function daily(s, persist = save, fetch = fetcher || run, dir = root) {
    const report = [await scan(s, fetch)]
    persist(s)
    const candidates = rank(s).videos.filter(
      (v) =>
        s.approved.includes(v.channel) &&
        s.following.includes(v.channel) &&
        !s.downloads[v.id] &&
        v.seen === day()
    )
    for (const v of candidates) {
      if (used(s) >= s.limit) break
      try {
        report.push(await download(s, v.id, fetch, dir))
      } catch (e) {
        report.push(e.message.slice(-300))
        continue
      }
      persist(s)
    }
    s.lastRun = day()
    s.report = report.join('\n')
    persist(s)
    return s.report
  }

  function read() {
    const s = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file))
      : initial()
    s.manualCreators ??= {}
    s.approved ??= []
    return s
  }
  function videoPath(id) {
    if (typeof id !== 'string' || !localId.test(id)) throw Error('视频编号无效')
    return path.join(root, 'videos', id + '.mp4')
  }
  function exists(id) {
    const f = videoPath(id)
    return (
      fs.existsSync(f) && fs.lstatSync(f).isFile() && fs.statSync(f).size > 0
    )
  }
  function view(s, message = '', filePath = '') {
    const { creators, videos } = rank(s)
    return {
      ...s,
      creators,
      videos: videos.map((v) => ({
        ...v,
        available: !!s.downloads[v.id] && exists(v.id),
      })),
      used: used(s),
      message,
      filePath,
    }
  }
  function parseLink(input, creator) {
    const invalid = Error(
      creator
        ? '请输入 YouTube 博主主页链接'
        : '请输入 YouTube 视频链接或 X 帖子链接'
    )
    let url
    try {
      url = new URL(input)
    } catch {
      throw invalid
    }
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port
    )
      throw invalid
    if (
      !creator &&
      /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.hostname)
    ) {
      const post = url.pathname.match(
        /^\/(?:[a-zA-Z0-9_]{1,15}|i\/web)\/status\/(\d{1,20})\/?$/
      )
      if (post) return 'x.' + post[1]
      throw invalid
    }
    const short = url.hostname === 'youtu.be'
    if (
      !short &&
      ![
        'youtube.com',
        'www.youtube.com',
        'm.youtube.com',
        'music.youtube.com',
      ].includes(url.hostname)
    )
      throw invalid
    const route = url.pathname.replace(/\/$/, '')
    if (creator) {
      const match = route.match(
        /^\/(@[^/]+|channel\/UC[\w-]{22}|(?:c|user)\/[^/]+)(?:\/(?:videos|shorts|featured|streams|about))?$/
      )
      if (!short && match) return 'https://www.youtube.com/' + match[1]
    } else {
      const id = short
        ? route.slice(1)
        : route === '/watch'
        ? url.searchParams.get('v')
        : route.match(/^\/(?:shorts|embed|live)\/([\w-]+)$/)?.[1]
      if (id && videoId.test(id)) return id
    }
    throw invalid
  }

  async function metadata(url, creator) {
    const args = creator
      ? ['--flat-playlist', '--playlist-end', '1']
      : ['--no-playlist', '--skip-download', '--ignore-no-formats-error']
    const deno = tool(root, 'deno')
    if (deno) args.push('--js-runtimes', 'deno:' + deno)
    const isX = url.startsWith('https://x.com/')
    if (isX) args.push('--playlist-items', '1')
    try {
      return JSON.parse(await (fetcher || run)([...args, '-J', url]))
    } catch (e) {
      if (e.code === 'ENOENT') throw Error('未找到 yt-dlp，请检查安装路径')
      if (isX)
        throw Error('无法读取 X 视频，请检查帖子是否公开、包含视频且网络可用')
      throw Error('无法读取 YouTube 信息，请检查链接、网络和访问权限')
    }
  }

  async function execute(data, notify) {
    const { action } = data
    let { id } = data
    if (action === 'state') return view(read())
    fs.mkdirSync(root, { recursive: true })
    const lock = path.join(root, 'task.lock')
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      const pid = Number(fs.readFileSync(lock, 'utf8'))
      try {
        process.kill(pid, 0)
      } catch (err) {
        if (err.code === 'ESRCH') {
          fs.unlinkSync(lock)
          return execute(data)
        }
      }
      throw Error('选片任务执行中，请稍后重试')
    }
    try {
      const s = read()
      if (action === 'tick') {
        if (
          s.lastRun === day() ||
          new Date().getHours() < 9 ||
          (!s.following.length && (s.only || !s.topics.length))
        )
          return
        return await daily(s)
      }
      if (action === 'addCreator') {
        const x = await metadata(parseLink(data.url, true), true)
        const channel = [x.channel_id, x.id, x.uploader_id].find(
          (value) => typeof value === 'string' && channelId.test(value)
        )
        if (!channelId.test(channel))
          throw Error('无法识别频道，请检查主页链接')
        const name = x.channel || x.uploader || x.title || channel
        const duplicate = !!s.manualCreators[channel]
        delete s.manualCreators[channel]
        s.manualCreators = { [channel]: name, ...s.manualCreators }
        save(s)
        const hidden = s.only && !s.following.includes(channel)
        return view(
          s,
          name +
            (duplicate ? ' 已在推荐列表' : ' 已添加') +
            (hidden ? '，关闭「只看关注」即可查看' : '')
        )
      }
      if (action === 'downloadLink') {
        id = parseLink(data.url, false)
        if (!s.videos[id]) {
          if (used(s) >= s.limit) throw Error('今日下载已达上限')
          const isX = id.startsWith('x.')
          const info = await metadata(sourceUrl(id), false)
          const x = isX && info.entries ? info.entries[0] : info
          if (isX && (!x || !x.formats?.length))
            throw Error('X 帖子没有可下载的视频')
          if (!isX && (x.id !== id || !channelId.test(x.channel_id)))
            throw Error('无法识别视频或所属频道')
          s.videos[id] = {
            id,
            title: x.title || id,
            ...(isX
              ? {
                  platform: 'x',
                  thumbnail: /^https:\/\/pbs\.twimg\.com\//.test(x.thumbnail)
                    ? x.thumbnail
                    : '',
                }
              : { channel: x.channel_id }),
            name: x.channel || x.uploader || (isX ? 'X' : x.channel_id),
            views: x.view_count || 0,
            duration: x.duration ?? null,
            seen: day(),
            categories: [],
          }
        }
      }
      if (['prepare', 'download', 'downloadLink'].includes(action)) {
        const f = videoPath(id)
        if (!s.videos[id]) throw Error('未知视频')
        if (!s.downloads[id] || !exists(id)) {
          if (s.downloads[id]) {
            if (s.downloads[id] === day())
              throw Error('今日已下载但文件已移除，请明日重试')
            delete s.downloads[id]
          }
          if (notify) notify({ stage: 'resolve' })
          await download(s, id, fetcher || run, root, notify)
          save(s)
        }
        if (notify) notify({ stage: 'verify' })
        if (!exists(id)) throw Error('视频文件不可用')
        return view(s, action === 'prepare' ? '' : '已下载', f)
      }

      let message = ''
      if (action === 'daily') message = await daily(s)
      else if (action === 'approve') {
        if (!s.following.includes(id)) throw Error('请先关注')
        s.approved = s.approved.includes(id)
          ? s.approved.filter((x) => x !== id)
          : [...s.approved, id]
      } else if (action === 'follow') {
        if (
          !channelId.test(id) ||
          (!s.manualCreators[id] &&
            !Object.values(s.videos).some((v) => v.channel === id))
        )
          throw Error('频道无效')
        s.following = s.following.includes(id)
          ? s.following.filter((x) => x !== id)
          : [...s.following, id]
        if (!s.following.includes(id))
          s.approved = s.approved.filter((x) => x !== id)
      } else if (action === 'scan' || action === 'save') {
        settings(s, data)
        save(s)
        message =
          action === 'scan' ? await scan(s, undefined, notify) : '已保存'
      } else if (action !== 'state') throw Error('未知操作')
      if (action !== 'state') save(s)

      return view(s, message)
    } finally {
      fs.unlinkSync(lock)
    }
  }
  function schedule() {
    const timer = setInterval(
      () =>
        execute({ action: 'tick' }).catch((e) =>
          console.warn('[海外选片]', e.message)
        ),
      60000
    )
    timer.unref()
    return timer
  }
  return {
    initial,
    rank,
    scan,
    download,
    settings,
    used,
    daily,
    execute,
    schedule,
  }
}
function createAppRadar(electronApp) {
  // dev-runner 直接启动 dist/electron/main.js，electron . 则从项目根启动。
  const base = electronApp.getAppPath()
  const project =
    path.basename(base) === 'electron' &&
    path.basename(path.dirname(base)) === 'dist'
      ? path.resolve(base, '../..')
      : base
  const radarRoot = electronApp.isPackaged
    ? path.join(electronApp.getPath('userData'), 'youtube')
    : path.join(project, '.mm-youtube')
  const tools = [
    path.join(
      radarRoot,
      'bin',
      process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
    ),
    ...(process.platform === 'darwin'
      ? [
          path.join(radarRoot, 'bin', 'yt-dlp_macos'),
          '/opt/homebrew/bin/yt-dlp',
          '/usr/local/bin/yt-dlp',
        ]
      : []),
  ]
  return createRadar(
    radarRoot,
    process.env.YT_DLP || tools.find((p) => fs.existsSync(p))
  )
}
module.exports = { createRadar, createAppRadar }
