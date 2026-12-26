import {existsSync,readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs'
import {resolve} from 'node:path'
const root=resolve(process.env.DSH_CONFIG_DIR??'/config'),image=process.env.DSH_IMAGE??'yagnh1368/deepseek-harness:1.1.0'
const dir=root+'/state/gateway',file=dir+'/config.json'
process.umask(0o077)
if(!existsSync(file))throw Error('未找到统一账户中心配置；首次部署请使用 init')
const backup=root+'/backups/image-1.1.0-'+Date.now();mkdirSync(backup,{recursive:true,mode:0o700})
cpSync(dir,backup+'/gateway-state',{recursive:true})
for(const f of ['compose.json','gateway.compose.json','compose.yaml','dsh.sh'])if(existsSync(root+'/'+f))cpSync(root+'/'+f,backup+'/'+f)
const config=JSON.parse(readFileSync(file));config.image=image;delete config.hostRoot
writeFileSync(file,JSON.stringify(config,null,2)+'\n')
if(existsSync(root+'/gateway.compose.json')){
 const compose=JSON.parse(readFileSync(root+'/gateway.compose.json'))
 const service=compose.services.gateway;service.image=image;service.command=['gateway']
 service.volumes=service.volumes.filter(v=>!v.endsWith(':/gateway:ro'))
 service.environment={...service.environment,DSH_IMAGE:image}
 writeFileSync(root+'/gateway.compose.json',JSON.stringify(compose,null,2)+'\n')
}
if(existsSync(root+'/compose.json')){
 const compose=JSON.parse(readFileSync(root+'/compose.json'))
 for(const service of Object.values(compose.services)){
  if(!service.environment?.BRIDGE_SECRET)continue
  service.image=image;service.command=['workspace']
  service.volumes=service.volumes.filter(v=>!v.endsWith(':/gateway/runtime.mjs:ro'))
 }
 writeFileSync(root+'/compose.json',JSON.stringify(compose,null,2)+'\n')
}
console.log('配置已更新为 '+image+'；配置与账户数据库备份：'+backup.slice(root.length+1)+'。用户数据卷保持原名。')
