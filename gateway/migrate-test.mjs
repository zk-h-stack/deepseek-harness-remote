import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Store,hashPassword,verifyPassword} from './store.mjs'
test('migration retains hashes and volumes, generates a single public origin',async()=>{
 const root=mkdtempSync(join(tmpdir(),'dsh-migration-'))
 try{
  mkdirSync(join(root,'state'));const passwordHash=await hashPassword('Original-password-123')
  writeFileSync(join(root,'state/accounts.json'),JSON.stringify({domain:'dsh.example.com',users:{admin:passwordHash},disabled:['alice']}))
  writeFileSync(join(root,'compose.json'),JSON.stringify({name:'dsh-remote',services:{'dsh-admin':{environment:{DOMAIN:'admin.dsh.example.com',PASSWORD_HASH:passwordHash},networks:['dsh-admin'],volumes:['home-admin:/home/node'],ports:['127.0.0.1:13080:3080']}},volumes:{'home-admin':{}},networks:{'dsh-admin':{}}}))
  const run=()=>execFileSync(process.execPath,[new URL('./migrate.mjs',import.meta.url).pathname,'/srv/dsh','992'],{env:{...process.env,DSH_CONFIG_DIR:root},stdio:'pipe'})
  run();const store=new Store(join(root,'state/gateway/accounts.sqlite'))
  assert(await verifyPassword('Original-password-123',store.byName('admin').passwordHash))
  assert.equal(store.byName('admin').volumeName,'dsh-remote_home-admin')
  assert.equal(store.byName('alice').enabled,0);assert.equal(store.byName('alice').volumeName,'dsh-remote_home-alice')
  assert.equal(JSON.parse(readFileSync(join(root,'state/gateway/config.json'))).origin,'https://dsh.example.com')
  const next=JSON.parse(readFileSync(join(root,'compose.next.json'))).services['dsh-admin']
  assert.equal(next.environment.PASSWORD_HASH,undefined);assert.deepEqual(next.ports,[])
  assert(readFileSync(join(root,'dsh.next.caddy'),'utf8').includes('127.0.0.1:13090'))
  assert.throws(run);store.close()
 }finally{rmSync(root,{recursive:true,force:true})}
})
