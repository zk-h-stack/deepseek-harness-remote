import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {initialize} from './init.mjs'
import {Store,verifyPassword} from './store.mjs'
test('image initialization creates one private admin and refuses to overwrite accounts',async()=>{
 const root=mkdtempSync(join(tmpdir(),'dsh-init-'))
 try{
  await assert.rejects(initialize({origin:'http://host.test',directory:root+'/bad'}))
  const result=await initialize({origin:'https://dsh.example.com',directory:root+'/state'})
  const store=new Store(root+'/state/accounts.sqlite'),u=store.byName('admin')
  assert.equal(u.role,'admin');assert.equal(u.forceChange,1);assert(await verifyPassword(result.password,u.passwordHash));store.close()
  assert.equal(JSON.parse(readFileSync(root+'/state/config.json')).image,'yagnh1368/deepseek-harness:1.1.0')
  assert.equal(statSync(root+'/state/initial-login.txt').mode&0o777,0o600)
  await assert.rejects(initialize({origin:'https://dsh.example.com',directory:root+'/state'}),/拒绝覆盖/)
 }finally{rmSync(root,{recursive:true,force:true})}
})
