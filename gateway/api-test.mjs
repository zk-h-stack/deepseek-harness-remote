import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createServer} from 'node:net'
import {Store,hashPassword} from './store.mjs'
test('HTTP account lifecycle, authorization and CSRF',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'dsh-api-')),db=join(dir,'db.sqlite'),config=join(dir,'config.json')
 const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r))
 const origin='https://127.0.0.1:'+port,base='http://127.0.0.1:'+port
 const store=new Store(db),admin=store.add({username:'admin',passwordHash:await hashPassword('Admin-password-123'),role:'admin'})
 writeFileSync(config,JSON.stringify({origin,dummyHash:await hashPassword('dummy-password'),socket:join(dir,'absent.sock')}))
 const child=spawn(process.execPath,[new URL('./main.mjs',import.meta.url).pathname],{env:{...process.env,PORT:String(port),GATEWAY_CONFIG:config,GATEWAY_DB:db},stdio:['ignore','pipe','pipe']})
 let cookie='',csrf=''
 async function api(path,method='GET',data,headers={}){const r=await fetch(base+'/_account/api/'+path,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':csrf,...headers},body:data===undefined?undefined:JSON.stringify(data)});if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,data:await r.json()}}
 try{
  await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('exit',c=>reject(Error('gateway exit '+c)))})
  assert.equal((await api('me')).status,401)
  assert.equal((await api('login','POST',{username:'admin',password:'wrong'})).status,401)
  assert.equal((await api('login','POST',{username:'admin',password:'Admin-password-123'})).status,200)
  const me=await api('me');csrf=me.data.csrf
  assert.equal((await api('profile','PATCH',{displayName:'test'},{'X-CSRF-Token':'bad'})).status,403)
  assert.equal((await api('profile','PATCH',{displayName:'test'},{Origin:'https://other.test'})).status,403)
  assert.equal((await api('users/'+admin.id,'PATCH',{enabled:false})).status,409)
  const invite=await api('invitations','POST',{kind:'invite',days:1});assert.equal(invite.status,201)
  const token=invite.data.url.split('/').at(-1)
  assert.equal((await api('redeem','POST',{kind:'invite',token,username:'alice',password:'Alice-password-123'})).status,200)
  assert.equal((await api('redeem','POST',{kind:'invite',token,username:'bob',password:'Alice-password-123'})).status,410)
  csrf=(await api('me')).data.csrf
  assert.equal((await api('users')).status,403)
  const device=store.createSession(store.byName('alice'),false,'other device','127.0.0.1')
  assert.equal((await api('password','POST',{currentPassword:'Alice-password-123',newPassword:'Alice-password-456'})).status,200)
  assert.equal(store.session(device.raw),undefined)
  assert.equal((await api('me')).status,200)
  assert.equal((await api('logout','POST',{})).status,200)
  assert.equal((await api('me')).status,401)
 }finally{child.kill('SIGTERM');await new Promise(r=>child.once('exit',r));store.close();rmSync(dir,{recursive:true,force:true})}
})
