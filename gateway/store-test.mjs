import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Store,hashPassword,verifyPassword,digest,checkPassword,checkUsername} from './store.mjs'
test('migrated passwords, persistent sessions, invitations and reset tokens',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'dsh-gateway-store-'));let store
 try{
  const encoded=await hashPassword('correct horse battery')
  assert(await verifyPassword('correct horse battery',encoded));assert(!await verifyPassword('incorrect',encoded))
  assert.throws(()=>checkPassword('short'));assert.throws(()=>checkUsername('../invalid'));checkUsername('al')
  store=new Store(dir+'/db.sqlite');const user=store.add({username:'admin',passwordHash:encoded,role:'admin',volumeName:'dsh-remote_home-admin'})
  const s=store.createSession(user,true,'browser','127.0.0.1');assert.equal(store.session(s.raw).user.volumeName,'dsh-remote_home-admin')
  assert.equal(store.session(digest(s.raw)),undefined)
  store.close();store=new Store(dir+'/db.sqlite');assert.equal(store.session(s.raw).user.id,user.id)
  const invitation=store.invitation('invite',user.id,null);const found=store.findInvite(invitation.raw,'invite');assert(found)
  store.consume(found.id,()=>store.add({username:'guest',passwordHash:encoded}));assert.equal(store.findInvite(invitation.raw,'invite'),undefined)
  assert.throws(()=>store.consume(found.id,()=>{}));assert.equal(store.users().length,2)
  const token=store.invitation('reset',user.id,user.id,1/24);assert(store.findInvite(token.raw,'reset'));assert.equal(store.findInvite(token.raw,'invite'),undefined)
  const expired=store.invitation('invite',user.id,null,-1);assert.equal(store.findInvite(expired.raw,'invite'),undefined)
  const rollback=store.invitation('invite',user.id,null);assert.throws(()=>store.consume(rollback.id,()=>{throw Error('rollback')}));assert(store.findInvite(rollback.raw,'invite'))
  store.revoke(user.id);assert.equal(store.session(s.raw),undefined)
  assert.equal(store.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
 }finally{store?.close();rmSync(dir,{recursive:true,force:true})}
})
