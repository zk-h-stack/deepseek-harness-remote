import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {Store,token,hashPassword} from './store.mjs'
const root=resolve(process.env.DSH_CONFIG_DIR??process.cwd()),hostRoot=process.argv[2],dockerGid=process.argv[3]
if(!hostRoot?.startsWith('/')||!/^\d+$/.test(dockerGid??''))throw Error('Usage: migrate.mjs <absolute host deployment path> <docker socket gid>')
process.umask(0o077)
const legacy=JSON.parse(readFileSync(root+'/state/accounts.json','utf8'))
const original=JSON.parse(readFileSync(root+'/compose.json','utf8'))
const dir=root+'/state/gateway';mkdirSync(dir,{recursive:true,mode:0o700})
const store=new Store(dir+'/accounts.sqlite')
if(store.users().length)throw Error('Gateway already initialized. Use its web account management.')
const enabled=Object.keys(legacy.users);if(!enabled.length)throw Error('No active legacy account to migrate')
const firstAdmin=enabled.includes('admin')?'admin':enabled[0]
const baseUser=original.services['dsh-'+firstAdmin]
const authority=legacy.domain?.includes(':')?'['+legacy.domain+']':legacy.domain??baseUser?.environment?.DOMAIN
if(!authority)throw Error('Legacy public address missing')
const config={origin:'https://'+authority,image:'yagnh1368/deepseek-harness:1.0.0',hostRoot,dummyHash:await hashPassword(token()),gatewayContainer:'dsh-account-gateway'}
const gateway={name:'dsh-account',services:{gateway:{image:config.image,pull_policy:'never',container_name:config.gatewayContainer,command:['node','/gateway/main.mjs'],user:String(process.getuid())+':'+String(process.getgid()),group_add:[dockerGid],restart:'unless-stopped',init:true,ports:['127.0.0.1:13090:8090'],volumes:['./gateway:/gateway:ro','./state/gateway:/gateway-state','/var/run/docker.sock:/var/run/docker.sock'],environment:{GATEWAY_CONFIG:'/gateway-state/config.json',GATEWAY_DB:'/gateway-state/accounts.sqlite'},cap_drop:['ALL'],security_opt:['no-new-privileges:true'],mem_limit:'256m',pids_limit:128,networks:['frontend']}},networks:{frontend:{name:'dsh-account-frontend'}}}
for(const username of enabled){
 const service=original.services['dsh-'+username];if(!service)throw Error('Legacy service missing for '+username)
 const net=service.networks[0],networkName=original.networks[net]?.name??(original.name??'dsh-remote')+'_'+net
 const volume=service.volumes.find(v=>v.endsWith(':/home/node')).split(':')[0]
 const volumeName=original.volumes[volume]?.name??(original.name??'dsh-remote')+'_'+volume
 const containerName=service.container_name??(original.name??'dsh-remote')+'-dsh-'+username+'-1'
 const user=store.add({username,passwordHash:legacy.users[username],role:username===firstAdmin?'admin':'user',containerName,volumeName,networkName,legacy:1})
 service.command=['node','/gateway/runtime.mjs']
 delete service.environment.PASSWORD_HASH
 service.ports=[]
 service.volumes=service.volumes.filter(v=>!v.endsWith(':/gateway/runtime.mjs:ro'));service.volumes.push('./gateway/runtime.mjs:/gateway/runtime.mjs:ro')
 service.environment.DOMAIN=authority;service.environment.BRIDGE_SECRET=user.bridgeSecret
 gateway.networks[net]={external:true,name:networkName};gateway.services.gateway.networks.push(net)
}
for(const username of legacy.disabled??[]){
 if(store.byName(username))continue
 store.add({username,passwordHash:await hashPassword(token()),enabled:0,volumeName:(original.name??'dsh-remote')+'_home-'+username})
}
writeFileSync(dir+'/config.json',JSON.stringify(config,null,2)+'\n')
writeFileSync(root+'/gateway.compose.json',JSON.stringify(gateway,null,2)+'\n')
writeFileSync(root+'/compose.next.json',JSON.stringify(original,null,2)+'\n')
const ip=/^[\d.]+(?::\d+)?$/.test(authority)||authority.startsWith('[')
writeFileSync(root+'/dsh.next.caddy',`${config.origin} {\n${ip?'  tls internal\n':''}  header Strict-Transport-Security "max-age=31536000"\n  reverse_proxy 127.0.0.1:13090\n}\n`)
store.close();console.log('Migration staged. Existing credentials, volumes and plugin profiles are preserved. Administrator: '+firstAdmin)
