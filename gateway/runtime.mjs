import {bootstrapProfile} from '../image/bootstrap.mjs'
import {spawn} from 'node:child_process'
import {createServer,get} from 'node:http'
import {networkInterfaces} from 'node:os'
import {createInterface} from 'node:readline'
import {mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {timingSafeEqual} from 'node:crypto'
process.umask(0o077)
if(process.env.DSH_BUNDLED_PLUGINS!=='0'){const result=bootstrapProfile(process.env.DSH_HOME??process.env.HOME+'/.dsh');if(result.added.length)console.log('Bundled plugins ready: '+result.added.join(', '))}
const host=Object.values(networkInterfaces()).flat().find(i=>i.family==='IPv4'&&!i.internal)?.address
if(!host||!process.env.BRIDGE_SECRET||!process.env.DOMAIN)throw Error('Gateway runtime configuration missing')
const root=process.env.HOME+'/workspace';mkdirSync(root,{recursive:true,mode:0o700});process.umask(0o077)
const env={...process.env};delete env.BRIDGE_SECRET;delete env.PASSWORD_HASH
const cli=process.env.DSH_CLI??'/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const child=spawn(process.execPath,[cli,'--profile','web','--patch','/opt/dsh/image/remote.patch.yml','--no-open','--host',host,'--port','3080','--trusted-host',process.env.DOMAIN,'--public-url','https://'+process.env.DOMAIN+'/'],{env,cwd:root,stdio:['ignore','pipe','pipe']})
let launchToken
for(const input of [child.stdout,child.stderr])createInterface({input}).on('line',line=>{
 const prefix='dsh web: https://'+process.env.DOMAIN+'/?token='
 if(line.startsWith(prefix)){launchToken=line.slice(prefix.length);console.log('DSH ready for '+process.env.ACCOUNT)}
 else console.log(line.replace(/token=\S+/gi,'token=[hidden]'))
})
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal))
child.on('exit',code=>process.exit(code??1));child.on('error',()=>process.exit(1))
function authorized(value){if(typeof value!=='string')return false;const a=Buffer.from(value),b=Buffer.from('Bearer '+process.env.BRIDGE_SECRET);return a.length===b.length&&timingSafeEqual(a,b)}
createServer((req,res)=>{
 res.setHeader('Cache-Control','no-store')
 if(!authorized(req.headers.authorization)){res.writeHead(401);res.end();return}
 if(req.url==='/internal/health'){res.writeHead(launchToken?204:503);res.end();return}
 if(req.url!=='/internal/session'||req.method!=='POST'||!launchToken){res.writeHead(503);res.end();return}
 const exchange=get({host,port:3080,path:'/?token='+encodeURIComponent(launchToken),headers:{Host:process.env.DOMAIN}},up=>{
  up.resume();const cookie=up.headers['set-cookie']?.find(v=>v.startsWith('dsh-auth-'))
  if(up.statusCode!==303||!cookie){res.writeHead(503);res.end();return}
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({cookie:cookie.split(';')[0]}))
 });exchange.setTimeout(5000,()=>exchange.destroy());exchange.on('error',()=>{if(!res.headersSent)res.writeHead(503);res.end()})
}).listen(3081,host)
