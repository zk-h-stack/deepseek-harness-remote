import {createServer,request} from 'node:http'
import {readFileSync} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {Store,token,digest,hashPassword,verifyPassword,checkUsername as validateUsername,checkPassword as validatePassword,publicUser} from './store.mjs'
import {Runtime} from './docker.mjs'
import {MobileApi} from './mobile/api.mjs'
const config=JSON.parse(readFileSync(process.env.GATEWAY_CONFIG??'/gateway-state/config.json','utf8'))
if(process.env.DSH_IMAGE)config.image=process.env.DSH_IMAGE
const origin=new URL(config.origin).origin
if(!origin.startsWith('https://')&&!config.testing)throw Error('HTTPS origin required')
process.umask(0o077)
const store=new Store(process.env.GATEWAY_DB??'/gateway-state/accounts.sqlite')
const runtime=new Runtime(config)
const name='__Host-dsh-gateway',cache=new Map(),sockets=new Map(),attempts=new Map()
const html=readFileSync(new URL('./portal.html',import.meta.url))
const js=readFileSync(new URL('./portal.js',import.meta.url))
const css=readFileSync(new URL('./portal.css',import.meta.url))
const launcher=Buffer.from(`(()=>{if(document.getElementById('dsh-account-link'))return;const a=document.createElement('a');a.id='dsh-account-link';a.href='/_account/settings';a.textContent='账户';a.title='个人设置与用户管理';a.style.cssText='position:fixed;right:14px;bottom:14px;z-index:9999;border:1px solid #cbd5e1;border-radius:20px;background:#ffffffee;color:#253b68;padding:7px 14px;font:13px system-ui;text-decoration:none;box-shadow:0 2px 12px #0001';document.body.append(a)})()`)
class Fault extends Error{constructor(status,message){super(message);this.status=status}}
const reject=(code,message)=>{throw new Fault(code,message)}
function checkPassword(value){try{validatePassword(value)}catch(e){reject(400,e.message)}}
function checkUsername(value){try{validateUsername(value)}catch(e){reject(400,e.message)}}
const cookie=value=>{const match=value?.match(/(?:^|;\s*)__Host-dsh-gateway=([a-f0-9]{64})(?:;|$)/);return match?.[1]}
function send(res,status,value,headers={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});res.end(JSON.stringify(value))}
function redirect(res,path){res.writeHead(303,{Location:path,'Cache-Control':'no-store'});res.end()}
function issue(req,res,user,remember){const result=store.createSession(user,remember,req.headers['user-agent'],ip(req));res.setHeader('Set-Cookie',name+'='+result.raw+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+result.lifetime/1000);return result}
const clearCookie=res=>res.setHeader('Set-Cookie',name+'=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0')
function ip(req){return String(req.headers['x-forwarded-for']??req.socket.remoteAddress).split(',').at(-1).trim()}
function closeSession(id){cache.delete(id);for(const socket of sockets.get(id)??[])socket.destroy();sockets.delete(id)}
function revoke(user,except='',exceptDevice=''){for(const id of store.revoke(user.id,except,exceptDevice))closeSession(id)}
const mobile=new MobileApi({store,runtime,origin,getCookie:upstreamCookie,attempts,dummyHash:config.dummyHash,revokeWeb:(user,exceptDevice)=>revoke(user,'',exceptDevice)})
async function body(req){if(!(req.headers['content-type']??'').startsWith('application/json'))reject(415,'需要 JSON 请求');let size=0,chunks=[];for await(const c of req.iterator({destroyOnReturn:false})){size+=c.length;if(size>32768){req.resume();reject(413,'请求内容过大')}chunks.push(c)}try{const data=JSON.parse(Buffer.concat(chunks).toString());if(!data||typeof data!=='object'||Array.isArray(data))throw Error();return data}catch{reject(400,'请求内容无效')}}
function requireAdmin(session){if(session.user.role!=='admin')reject(403,'此操作需要管理员权限')}
function audit(event,session,subject){store.audit(event,session?.user.id,subject)}
async function account(req,res,url){
 res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 const path=url.pathname,session=store.session(cookie(req.headers.cookie))
 if(req.method==='GET'&&path==='/_account/portal.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-cache'});res.end(js);return}
 if(req.method==='GET'&&path==='/_account/portal.css'){res.writeHead(200,{'Content-Type':'text/css; charset=utf-8','Cache-Control':'no-cache'});res.end(css);return}
 if(req.method==='GET'&&path==='/_account/launcher.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-cache'});res.end(launcher);return}
 if(req.method==='GET'&&!path.startsWith('/_account/api/')){
  if(path==='/_account/logout'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);return}
  if(!['/_account/login','/_account/settings','/_account/admin','/_account/'].includes(path)&&!/^\/_account\/(invite|reset)\/[a-f0-9]{64}$/.test(path))reject(404,'页面不存在')
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);return
 }
 if(!['GET','POST','PATCH','DELETE'].includes(req.method))reject(405,'不支持该操作')
 if(req.method!=='GET'&&req.headers.origin!==origin)reject(403,'请求来源不匹配')
 if(path==='/_account/api/login'&&req.method==='POST'){
  const data=await body(req);if(typeof data.username!=='string'||typeof data.password!=='string'||data.password.length>1024)reject(400,'账号或密码格式无效')
  const key=data.username.toLowerCase(),now=Date.now();const tried=(attempts.get(key)??[]).filter(t=>now-t<60000);if(tried.length>=10)reject(429,'尝试次数过多，请一分钟后再试')
  if(attempts.size>10000)attempts.clear()
  const user=store.byName(key)
  const valid=await verifyPassword(data.password,user?.passwordHash??config.dummyHash)
  if(!valid||!user?.enabled||store.user(user.id).passwordHash!==user.passwordHash){tried.push(now);attempts.set(key,tried);reject(401,'账号或密码错误，或账号已停用')}
  const previous=store.session(cookie(req.headers.cookie));if(previous){store.db.prepare('DELETE FROM sessions WHERE id=?').run(previous.id);closeSession(previous.id)}
  issue(req,res,user,Boolean(data.remember));attempts.delete(key);audit('login',{user},user.id);send(res,200,{ok:true,user:publicUser(user)});return
 }
 if(path==='/_account/api/link'&&req.method==='GET'){
  const kind=url.searchParams.get('kind');if(!['invite','reset'].includes(kind))reject(400,'链接类型无效');const row=store.findInvite(url.searchParams.get('token'),kind);if(!row)reject(410,'链接已过期或已使用');const target=row.userId?store.user(row.userId):null;send(res,200,{kind,username:target?.username,expires:row.expires});return
 }
 if(path==='/_account/api/redeem'&&req.method==='POST'){
  const data=await body(req);if(!['invite','reset'].includes(data.kind))reject(400,'链接类型无效');const invitation=store.findInvite(data.token,data.kind);if(!invitation)reject(410,'链接已过期或已使用')
  checkPassword(data.password);const encoded=await hashPassword(data.password)
  let user
  if(data.kind==='invite'){
   checkUsername(data.username);if(store.byName(data.username))reject(409,'这个账号已存在')
   user=store.consume(invitation.id,()=>store.add({username:data.username,displayName:display(data.displayName??data.username),passwordHash:encoded}))
  }else{
   user=store.user(invitation.userId);if(!user?.enabled)reject(403,'账号已停用，请联系管理员')
   store.consume(invitation.id,()=>store.db.prepare('UPDATE users SET passwordHash=?,forceChange=0 WHERE id=?').run(encoded,user.id));revoke(user);user=store.user(user.id)
  }
  issue(req,res,user,false);store.audit(data.kind+'-redeemed',user.id,user.id);send(res,200,{ok:true,user:publicUser(user)});return
 }
 if(!session)reject(401,'请先登录')
 if(req.method!=='GET'&&req.headers['x-csrf-token']!==session.csrf)reject(403,'页面凭据已失效，请刷新后重试')
 if(path==='/_account/api/me'&&req.method==='GET'){send(res,200,{user:publicUser(session.user),csrf:session.csrf,expires:session.expires});return}
 if(path==='/_account/api/logout'&&req.method==='POST'){store.db.prepare('DELETE FROM sessions WHERE id=?').run(session.id);closeSession(session.id);clearCookie(res);send(res,200,{ok:true});return}
 if(path==='/_account/api/launch'&&req.method==='POST'){if(session.user.forceChange)reject(409,'请先设置自己的密码');await runtime.ensure(session.user);send(res,200,{ok:true});return}
 if(path==='/_account/api/profile'&&req.method==='PATCH'){const data=await body(req);store.db.prepare('UPDATE users SET displayName=? WHERE id=?').run(display(data.displayName),session.user.id);send(res,200,{user:publicUser(store.user(session.user.id))});return}
 if(path==='/_account/api/password'&&req.method==='POST'){
  const data=await body(req);if(typeof data.currentPassword!=='string'||!await verifyPassword(data.currentPassword,session.user.passwordHash))reject(400,'当前密码不正确');checkPassword(data.newPassword);const encoded=await hashPassword(data.newPassword);if(store.user(session.user.id).passwordHash!==session.user.passwordHash)reject(409,'账号已变更，请重新登录');store.db.prepare('UPDATE users SET passwordHash=?,forceChange=0 WHERE id=?').run(encoded,session.user.id);revoke(session.user,session.id);audit('password-changed',session,session.user.id);send(res,200,{ok:true});return
 }
 if(path==='/_account/api/storage'&&req.method==='GET'){send(res,200,{bytes:await runtime.storage(session.user)});return}
 if(path==='/_account/api/sessions'&&req.method==='GET'){const web=store.db.prepare('SELECT id,created,expires,agent,ip FROM sessions WHERE userId=? AND expires>? ORDER BY created DESC').all(session.user.id,Date.now()).map(s=>({...s,current:s.id===session.id}));const devices=mobile.sessions.devices(session.user.id).map(d=>({id:'mobile:'+d.id,created:d.created,expires:d.expires,agent:'Mobile App · '+d.name,ip:'',current:false}));send(res,200,{sessions:[...web,...devices]});return}
 if(path==='/_account/api/sessions/revoke'&&req.method==='POST'){const data=await body(req);if(data.id==='others')revoke(session.user,session.id);else if(typeof data.id==='string'&&data.id.startsWith('mobile:')){const id=data.id.slice(7);if(!mobile.sessions.devices(session.user.id).some(d=>d.id===id))reject(404,'登录记录不存在');mobile.sessions.revoke(id)}else{const target=store.db.prepare('SELECT id FROM sessions WHERE id=? AND userId=?').get(data.id,session.user.id);if(!target)reject(404,'登录记录不存在');store.db.prepare('DELETE FROM sessions WHERE id=?').run(target.id);closeSession(target.id);if(target.id===session.id)clearCookie(res)}send(res,200,{ok:true});return}
 requireAdmin(session)
 if(path==='/_account/api/users'&&req.method==='GET'){send(res,200,{users:await Promise.all(store.users().map(async u=>({...publicUser(u),status:await runtime.status(u)})))});return}
 if(path==='/_account/api/users'&&req.method==='POST'){
  const data=await body(req);checkUsername(data.username);if(store.byName(data.username))reject(409,'账号已存在');checkPassword(data.password);const user=store.add({username:data.username,displayName:display(data.displayName??data.username),passwordHash:await hashPassword(data.password),role:data.role==='admin'?'admin':'user',forceChange:1});audit('user-created',session,user.id);send(res,201,{user:publicUser(user)});return
 }
 if(path.startsWith('/_account/api/users/')&&req.method==='PATCH'){
  const id=path.slice('/_account/api/users/'.length),target=store.user(id);if(!target)reject(404,'账号不存在');const data=await body(req)
  const role=data.role===undefined?target.role:data.role;if(!['admin','user'].includes(role))reject(400,'角色无效');const enabled=data.enabled===undefined?target.enabled:(data.enabled?1:0)
  if(target.role==='admin'&&target.enabled&&(role!=='admin'||!enabled)&&store.db.prepare("SELECT count(*) AS n FROM users WHERE enabled=1 AND role='admin'").get().n<=1)reject(409,'至少保留一个启用的管理员')
  store.db.prepare('UPDATE users SET displayName=?,role=?,enabled=? WHERE id=?').run(data.displayName===undefined?target.displayName:display(data.displayName),role,enabled,id)
  if(!enabled||role!==target.role)revoke(target)
  if(!enabled)await runtime.stop(target)
  audit('user-updated',session,id);send(res,200,{user:publicUser(store.user(id))});return
 }
 if(path==='/_account/api/invitations'&&req.method==='GET'){send(res,200,{invitations:store.db.prepare('SELECT id,kind,userId,created,expires,used FROM invitations ORDER BY created DESC LIMIT 100').all()});return}
 if(path==='/_account/api/invitations'&&req.method==='POST'){
  const data=await body(req),kind=data.kind==='reset'?'reset':'invite';if(kind==='reset'&&!store.user(data.userId))reject(404,'账号不存在');const days=kind==='reset'?1/24:[1,3,7].includes(data.days)?data.days:7;const invitation=store.invitation(kind,session.user.id,kind==='reset'?data.userId:null,days);audit(kind+'-created',session,data.userId??null);send(res,201,{url:origin+'/_account/'+kind+'/'+invitation.raw});return
 }
 if(path.startsWith('/_account/api/invitations/')&&req.method==='DELETE'){const id=path.slice('/_account/api/invitations/'.length);store.db.prepare('UPDATE invitations SET used=1 WHERE id=?').run(id);send(res,200,{ok:true});return}
 reject(404,'接口不存在')
}
function display(value){if(typeof value!=='string'||!value.trim()||value.trim().length>80)reject(400,'显示名称需为 1–80 个字符');return value.trim()}
async function upstreamCookie(session){const entry=cache.get(session.id);if(entry&&entry.expires>Date.now())return entry.cookie;const value=await runtime.cookie(session.user);cache.set(session.id,{cookie:value,expires:Date.now()+180000});return value}
function proxyHeaders(req,backendCookie){const headers={...req.headers,host:new URL(origin).host,cookie:backendCookie};delete headers.authorization;delete headers['x-csrf-token'];delete headers['x-gateway-user'];return headers}
async function proxy(req,res,session){
 const value=await upstreamCookie(session)
 const headers=proxyHeaders(req,value)
 const target=new URL(req.url,origin);if(target.searchParams.has('token'))reject(400,'请通过账户中心登录');
 const index=req.method==='GET'&&['/','/index.html'].includes(new URL(req.url,origin).pathname)
 if(index)headers['accept-encoding']='identity'
 await new Promise((resolve,reject)=>{
  const up=request({host:session.user.containerName,port:3080,path:req.url,method:req.method,headers},response=>{
   const out={...response.headers};delete out['set-cookie'];out['cache-control']='no-store'
   if(index&&response.statusCode===200&&String(out['content-type']).includes('text/html')){
    const chunks=[];let length=0;response.on('data',c=>{length+=c.length;if(length>8*1024*1024)response.destroy();else chunks.push(c)});response.on('error',reject);response.on('end',()=>{const text=Buffer.concat(chunks).toString().replace('</body>','<script src="/_account/launcher.js" defer></script></body>');delete out['content-length'];res.writeHead(200,out);res.end(text);resolve()})
   }else{if(response.statusCode===401)cache.delete(session.id);res.writeHead(response.statusCode,out);pipeline(response,res).then(resolve,reject)}
  });up.on('error',reject);req.on('aborted',()=>up.destroy());req.pipe(up)
 })
}
const server=createServer((req,res)=>{
 Promise.resolve().then(async()=>{
  if(req.headers.host!==new URL(origin).host)reject(403,'访问地址不匹配')
  const url=new URL(req.url,origin)
  if(url.pathname.startsWith('/_mobile/v1/'))return mobile.handle(req,res,url)
  if(url.pathname==='/_account'){redirect(res,'/_account/');return}
  if(url.pathname.startsWith('/_account/'))return account(req,res,url)
  const session=store.session(cookie(req.headers.cookie));if(!session){redirect(res,'/_account/login');return}
  if(session.user.forceChange){redirect(res,'/_account/settings');return}
  if(req.headers.origin&&req.headers.origin!==origin)reject(403,'请求来源不匹配')
  await proxy(req,res,session)
 }).catch(error=>{if(res.headersSent){res.destroy();return}const code=error instanceof Fault?error.status:error.code?.startsWith('SQLITE_CONSTRAINT')?409:503;send(res,code,{error:error instanceof Fault||code===409?error.message:'操作暂未完成，请稍后重试'})})
})
server.on('upgrade',(req,socket,head)=>{
 Promise.resolve().then(async()=>{
  if(req.headers.host===new URL(origin).host&&req.url.startsWith('/_mobile/v1/'))return mobile.upgrade(req,socket,head,new URL(req.url,origin))
  const session=store.session(cookie(req.headers.cookie))
  if(!session||session.user.forceChange||req.headers.host!==new URL(origin).host||req.headers.origin!==origin){socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');return}
  const value=await upstreamCookie(session)
  const up=request({host:session.user.containerName,port:3080,path:req.url,headers:proxyHeaders(req,value)})
  up.on('upgrade',(response,backend,backendHead)=>{
   socket.write('HTTP/1.1 '+response.statusCode+' '+response.statusMessage+'\r\n'+Object.entries(response.headers).filter(([k])=>k!=='set-cookie').map(([k,v])=>k+': '+v+'\r\n').join('')+'\r\n')
   if(backendHead.length)socket.write(backendHead);if(head.length)backend.write(head)
   const held=sockets.get(session.id)??new Set();held.add(socket);sockets.set(session.id,held)
   const release=()=>{held.delete(socket);backend.destroy();if(!held.size)sockets.delete(session.id)}
   socket.on('close',release);socket.on('error',()=>backend.destroy());backend.on('error',()=>socket.destroy());backend.on('close',()=>socket.destroy());socket.pipe(backend).pipe(socket)
  });up.on('response',response=>{response.resume();socket.end('HTTP/1.1 '+response.statusCode+' Rejected\r\nConnection: close\r\n\r\n')});up.on('error',()=>socket.destroy());socket.on('error',()=>up.destroy());up.end()
 }).catch(()=>socket.destroy())
})
setInterval(()=>{const now=Date.now();for(const [id,entry] of cache)if(entry.expires<now)cache.delete(id);for(const id of sockets.keys())if(!store.db.prepare('SELECT id FROM sessions WHERE id=? AND expires>?').get(id,now))closeSession(id)},15000).unref()
const port=Number(process.env.PORT??8090)
server.listen(port,'0.0.0.0',()=>console.log('Account gateway ready on '+port))
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{mobile.close();server.close();for(const set of sockets.values())for(const socket of set)socket.destroy();setTimeout(()=>process.exit(0),2000).unref()})
