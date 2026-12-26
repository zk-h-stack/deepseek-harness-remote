import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Runtime} from './docker.mjs'
test('existing user network reconnects after gateway recreation and concurrent starts coalesce',async()=>{
 const r=new Runtime({gatewayContainer:'dsh-account-gateway'}),calls=[]
 r.inspect=async()=>({State:{Running:true}})
 r.api=async(method,path,data)=>{calls.push({method,path,data});if(path.endsWith('/connect')){const e=Error('endpoint already exists in network');e.status=403;throw e}}
 r.bridge=async()=>({status:204})
 const user={id:'user1',networkName:'private-user1'}
 await Promise.all([r.ensure(user),r.ensure(user)])
 assert.equal(calls.length,1);assert.equal(calls[0].path,'/networks/private-user1/connect');assert.equal(calls[0].data.Container,'dsh-account-gateway')
 r.api=async()=>{const e=Error('permission denied');e.status=403;throw e}
 await assert.rejects(r.ensure(user),/permission denied/)
})
test('stopped workspace upgrade keeps its volume and restores the old container on failure',async()=>{
 const r=new Runtime({image:'new-image'}),user={id:'user1',containerName:'dsh-user1'},calls=[]
 r.api=async(method,path)=>calls.push({method,path})
 r.create=async()=>{throw Error('create failed')}
 await assert.rejects(r.upgradeStopped(user,{Config:{Labels:{'dsh.gateway.user':'wrong'}}}),/ownership/)
 assert.equal(calls.length,0)
 await assert.rejects(r.upgradeStopped(user,{Config:{Labels:{'dsh.gateway.user':'user1'}}}),/create failed/)
 assert.equal(calls[0].method,'POST');assert(calls[0].path.includes('rename'))
 assert.equal(calls[1].method,'DELETE');assert(!calls.some(c=>c.path.includes('/volumes/')))
 assert(calls[2].path.endsWith('/rename?name=dsh-user1'))
})
