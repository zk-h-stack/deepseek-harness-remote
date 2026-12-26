import { spawn } from 'node:child_process'
import { scrypt, timingSafeEqual, randomBytes } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { createServer, get } from 'node:http'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const { ACCOUNT, DOMAIN, PASSWORD_HASH } = process.env
const [salt, digest] = PASSWORD_HASH.split(':')
const host = process.env.DSH_BIND ?? Object.values(networkInterfaces()).flat().find(i => !i.internal && i.family === 'IPv4').address
const port = Number(process.env.DSH_PORT ?? 3080)
const origin = 'https://' + DOMAIN
const template = readFileSync(new URL('./login.html', import.meta.url), 'utf8')
const workspace = process.env.HOME + '/workspace'
mkdirSync(workspace, { recursive: true, mode: 0o700 })
process.umask(0o077)
const env = { ...process.env }
delete env.PASSWORD_HASH
const child = spawn(process.execPath, [
  fileURLToPath(new URL('./node_modules/@deepseek-ai/dsh/lib/bin.js', import.meta.url)),
  'web', '--no-open', '--host', host, '--port', String(port),
  '--trusted-host', DOMAIN, '--public-url', origin + '/',
], { env, cwd: workspace, stdio: ['ignore','pipe','pipe'] })
let bootstrap
for (const input of [child.stdout, child.stderr]) {
  createInterface({ input }).on('line', line => {
    const prefix = 'dsh web: ' + origin + '/?token='
    if (line.startsWith(prefix)) {
      bootstrap = line.slice(prefix.length)
      console.log('DSH ready for ' + ACCOUNT)
    } else console.log(line.replace(/token=\S+/gi, 'token=[hidden]'))
  })
}
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', code => process.exit(code ?? 1))

// Exchange on the private network only. Preserve the public Host for DSH's signed cookie.
function exchange() {
  return new Promise((resolve, reject) => {
    const req = get({ hostname: host, port, path: '/?token=' + bootstrap,
      headers: { Host: DOMAIN } }, res => {
      res.resume()
      const cookie = res.headers['set-cookie']?.find(v => v.startsWith('dsh-auth-'))
      if (res.statusCode !== 303 || !cookie) return reject(new Error('DSH login failed'))
      resolve(cookie + '; Secure')
    })
    req.setTimeout(5000, () => req.destroy(new Error('DSH timeout')))
    req.on('error', reject)
  })
}

const sessions = new Map()
const ttl = 12 * 3600
const name = '__Host-dsh-session'
const flags = '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='
let attempts = []
async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
  function finish(code, body = '', headers = {}) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', ...headers })
    res.end(body)
  }
  const page = (code, message = '') => finish(code, template.replace('{{message}}', message))
  if (req.headers.host !== DOMAIN || (req.headers.origin && req.headers.origin !== origin)) return finish(403)
  const id = req.headers.cookie?.match(/(?:^|;\s*)__Host-dsh-session=([a-f0-9]{64})(?:;|$)/)?.[1]
  const session = sessions.get(id)
  const path = req.url.split('?')[0]
  if (path === '/verify') {
    if (session?.expires > Date.now() && req.headers.cookie.split(/;\s*/).includes(session.cookie)) return finish(204)
    return finish(303, '', { Location: '/_account/login' })
  }
  if (path === '/_account/logout') {
    if (req.method === 'GET') return finish(200, '<meta charset="utf-8"><form method="post"><button>退出 DeepSeek Harness</button></form>')
    if (req.method !== 'POST' || req.headers.origin !== origin) return finish(403)
    sessions.delete(id)
    const cookies = [name + '=' + flags + '0']
    if (session) cookies.push(session.cookie.split('=')[0] + '=' + flags + '0')
    return finish(303, '', { Location: '/_account/login', 'Set-Cookie': cookies })
  }
  if (path !== '/_account/login') return finish(404)
  if (req.method === 'GET') return page(200)
  if (req.method !== 'POST' || req.headers.origin !== origin) return finish(403)
  if (!bootstrap) return page(503, '工作空间启动中，请稍后重试。')
  attempts = attempts.filter(t => Date.now() - t < 60000)
  if (attempts.length >= 10) return page(429, '尝试次数过多，请一分钟后重试。')
  if (!/^\d+$/.test(req.headers['content-length']) || Number(req.headers['content-length']) > 4096) return finish(413)
  attempts.push(Date.now())
  let body = ''
  for await (const chunk of req.setEncoding('utf8')) body += chunk
  const form = new URLSearchParams(body)
  const key = await promisify(scrypt)(form.get('password') ?? '', salt, 64)
  if (!timingSafeEqual(key, Buffer.from(digest, 'hex')) || form.get('user') !== ACCOUNT)
    return page(401, '用户名或密码错误。')
  const cookie = await exchange()
  const next = randomBytes(32).toString('hex')
  sessions.delete(id)
  for (const [key, value] of sessions) if (value.expires <= Date.now()) sessions.delete(key)
  sessions.set(next, { expires: Date.now() + ttl * 1000, cookie: cookie.split(';')[0] })
  finish(303, '', { Location: '/', 'Set-Cookie': [cookie, name + '=' + next + flags + ttl] })
}
createServer((req, res) => handle(req, res).catch(() => {
  if (!res.headersSent) res.writeHead(503)
  res.end()
})).listen(port + 1, host)
