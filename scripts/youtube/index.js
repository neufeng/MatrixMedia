const fs = require('node:fs')
const path = require('node:path')
const { createRadar } = require('../../src/main/services/youtubeRadar')
const root = path.resolve(__dirname, '../../.mm-youtube')
const local = path.join(root, 'bin', 'yt-dlp_macos')
const radar = createRadar(
  root,
  process.env.YT_DLP || (fs.existsSync(local) ? local : 'yt-dlp')
)
function main() {
  const port = 30765
  const origin = 'http://127.0.0.1:' + port

  const server = require('node:http').createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Frame-Options', 'DENY')
    if (req.headers.host !== '127.0.0.1:' + port)
      return res.writeHead(403).end()
    if (req.method === 'GET' && req.url === '/')
      return res
        .writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' })
        .end(fs.readFileSync(path.join(__dirname, 'index.html')))
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.url !== '/api' ||
      req.headers['content-type'] !== 'application/json'
    )
      return res.writeHead(403).end()
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 32768) throw Error('配置太长')
      }
      const data = JSON.parse(body)

      if (
        ![
          'state',
          'daily',
          'save',
          'scan',
          'follow',
          'approve',
          'download',
        ].includes(data.action)
      )
        throw Error('未知操作')
      const result = await radar.execute(data)
      result.downloads = Object.fromEntries(
        result.videos
          .filter((v) => v.available)
          .map((v) => [v.id, result.downloads[v.id]])
      )
      res.end(JSON.stringify(result))
    } catch (e) {
      res.writeHead(400).end(e.message)
    }
  })
  server.listen(port, '127.0.0.1', () => {
    console.log(origin)
    radar.schedule()
  })
}
module.exports = radar
if (require.main === module) main()
