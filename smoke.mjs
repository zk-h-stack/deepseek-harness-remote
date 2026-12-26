// Run after npm ci. Uses only temporary homes and loopback ports.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { request } from 'node:https'

const dir = mkdtempSync(tmpdir() + '/dsh-smoke-')
const children = []
const caddy = process.env.CADDY || 'caddy'
const env = { ...process.env, HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir }
function start(bin, args, extra = {}) {
  const child = spawn(bin, args, { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'inherit'] })
  children.push(child)
  return child
}
function call(user, path, cookie = '', form, upgrade = false) {
  const domain = user + '.dsh.test:19443'
  return new Promise((resolve, reject) => {
    const body = form && new URLSearchParams(form).toString()
    const req = request({ hostname: '127.0.0.1', port: 19443, path, servername: domain.split(':')[0],
      rejectUnauthorized: false, method: form ? 'POST' : 'GET', headers: {
        Host: domain, Origin: 'https://' + domain, Cookie: cookie,
        ...(form && { 'Content-Type':'application/x-www-form-urlencoded', 'Content-Length':Buffer.byteLength(body) }),
        ...(upgrade && { Connection:'Upgrade', Upgrade:'websocket', 'Sec-WebSocket-Version':'13',
          'Sec-WebSocket-Key':'dGhlIHNhbXBsZSBub25jZQ==' }),
      } }, res => {
      res.resume()
      resolve(res)
    })
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res) })
    req.on('error', reject)
    req.setTimeout(6000, () => req.destroy(new Error('timeout')))
    req.end(body)
  })
}
try {
  copyFileSync(new URL('./manage.mjs', import.meta.url), dir + '/manage.mjs')
  const manage = (...args) => execFileSync(process.execPath, [dir + '/manage.mjs', ...args], {encoding:'utf8', env: { ...env, DSH_CONFIG_DIR: dir }})
  const users = ['alice','bob']
  const passwords = users.map(u => manage('add',u,'dsh.test').match(/密码 (\S+)/)[1])
  const config = JSON.parse(readFileSync(dir + '/compose.json'))
  assert.deepEqual(Object.keys(config.services), ['dsh-alice', 'dsh-bob'])
  for (const user of users) {
    const service = config.services['dsh-' + user]
    assert.equal(service.image, 'yagnh1368/deepseek-harness:1.0.0')
    assert.equal(service.pull_policy, 'never')
    assert(!('build' in service))
  }
  assert.notDeepEqual(config.services['dsh-alice'].volumes, config.services['dsh-bob'].volumes)
  assert.notDeepEqual(config.services['dsh-alice'].networks, config.services['dsh-bob'].networks)
  const snippet = readFileSync(dir + '/dsh.caddy','utf8')
  writeFileSync(dir + '/Caddyfile', 'import dsh.caddy\n')
  execFileSync(caddy, ['adapt','--config',dir + '/Caddyfile'], {env})
  let file = '{\n  admin off\n  auto_https disable_redirects\n  skip_install_trust\n}\n' + snippet
  const ready = users.map((user,i) => {
    const port = 19390 + 2*i
    const external = 13080 + 2*i
    assert.deepEqual(config.services['dsh-' + user].ports,
      ['127.0.0.1:' + external + ':3080','127.0.0.1:' + (external + 1) + ':3081'])
    const home = dir + '/' + user
    const account = config.services['dsh-' + user].environment
    file = file.replace(account.DOMAIN + ' {', account.DOMAIN + ':19443 {\n  bind 127.0.0.1\n  tls internal')
      .replaceAll('127.0.0.1:' + (external + 1),'127.0.0.1:' + (port + 1))
      .replaceAll('127.0.0.1:' + external,'127.0.0.1:' + port)
    const proc = start(process.execPath, ['server.mjs'], { ...account, DOMAIN: account.DOMAIN + ':19443',
      HOME:home, DSH_HOME:home + '/.dsh', DSH_PORT:port, DSH_BIND:'127.0.0.1' })
    return new Promise((resolve,reject) => {
      proc.stdout.on('data', b => { if (b.toString().includes('DSH ready')) resolve() })
      proc.once('exit', () => reject(new Error('DSH exited')))
      setTimeout(() => reject(new Error('DSH readiness timeout')),30000).unref()
    })
  })
  writeFileSync(dir + '/Caddyfile', file)
  start(caddy,['run','--config',dir + '/Caddyfile'])
  await Promise.all(ready)
  for (const user of users) {
    assert(existsSync(dir + '/' + user + '/.dsh/profiles/web'))
    assert.equal((await call(user,'/')).statusCode,303)
    assert.equal((await call(user,'/_account/login')).statusCode,200)
    assert.equal((await call(user,'/api')).statusCode,303)
    assert.equal((await call(user,'/api/remote.mux','',undefined,true)).statusCode,303)
    assert.equal((await call(user,'/_account/login','',{ user,password:'wrong' })).statusCode,401)
    const login = await call(user,'/_account/login','',{ user,password:passwords[users.indexOf(user)] })
    assert.equal(login.statusCode,303)
    const cookies = login.headers['set-cookie']
    assert.equal(cookies.length,2)
    assert(cookies.every(c => c.includes('Secure') && c.includes('HttpOnly')))
    const cookie = cookies.map(c => c.split(';')[0]).join('; ')
    assert.equal((await call(user,'/',cookie)).statusCode,200)
    assert.equal((await call(user,"/api/remote.mux",cookie,undefined,true)).statusCode,101)
    assert.equal((await call(users.find(u => u !== user),'/',cookie)).statusCode,303)
    assert.equal((await call(user,'/_account/logout',cookie,{})).statusCode,303)
    assert.equal((await call(user,'/',cookie)).statusCode,303)
  }
  manage('disable','alice')
  assert(!readFileSync(dir + '/dsh.caddy','utf8').includes('alice'))
  manage('add','charlie')
  assert(readFileSync(dir + '/dsh.caddy','utf8').includes('127.0.0.1:13084'))
  manage('restore','alice')
  const readConfig = () => JSON.parse(readFileSync(dir + '/compose.json')).services['dsh-alice']
  const restored = readConfig()
  assert.deepEqual(restored.ports, config.services['dsh-alice'].ports)
  assert.deepEqual(restored.volumes,config.services['dsh-alice'].volumes)
  manage('reset','alice')
  assert.notEqual(readConfig().environment.PASSWORD_HASH,restored.environment.PASSWORD_HASH)
  const ipDir = mkdtempSync(dir + '/ip-')
  const manageIP = (...args) => execFileSync(process.execPath,
    [dir + '/manage.mjs', ...args], {encoding: 'utf8', env: {...env, DSH_CONFIG_DIR: ipDir}})
  assert(manageIP('add', 'admin', '192.0.2.10').includes('https://192.0.2.10/'))
  assert(manageIP('add', 'guest').includes('https://192.0.2.10:8443/'))
  let ipConfig = JSON.parse(readFileSync(ipDir + '/compose.json'))
  assert.equal(ipConfig.services['dsh-admin'].environment.DOMAIN, '192.0.2.10')
  assert.equal(ipConfig.services['dsh-guest'].environment.DOMAIN, '192.0.2.10:8443')
  assert(readFileSync(ipDir + '/dsh.caddy', 'utf8').includes('tls internal'))
  manageIP('disable', 'admin')
  assert(manageIP('add', 'third').includes('https://192.0.2.10:8444/'))
  assert(manageIP('restore', 'admin').includes('https://192.0.2.10/'))
  assert(manageIP('reset', 'admin').includes('https://192.0.2.10/'))
  writeFileSync(ipDir + '/Caddyfile', 'import dsh.caddy\n')
  execFileSync(caddy, ['adapt', '--config', ipDir + '/Caddyfile'], {env})
  console.log('Two-user HTTPS smoke test and IP account configuration passed')
} finally {
  await Promise.all(children.map(async p => {
    if (p.exitCode === null && p.signalCode === null && p.pid) {
      const done = once(p,'exit')
      p.kill()
      await done
    }
  }))
  rmSync(dir,{recursive:true,force:true})
}
