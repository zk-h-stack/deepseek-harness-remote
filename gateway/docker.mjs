import {request} from 'node:http'
import {readFileSync} from 'node:fs'
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
export class Runtime{
 constructor(config){this.config=config;this.pending=new Map()}
 api(method,path,data,timeout=20000){return new Promise((resolve,reject)=>{const req=request({socketPath:this.config.socket??'/var/run/docker.sock',path:'/v1.43'+path,method,headers:data===undefined?{}:{'Content-Type':'application/json'}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const buffer=Buffer.concat(chunks);let body;try{body=JSON.parse(buffer.toString())}catch{body=buffer}if(res.statusCode>=400){const e=Error(typeof body?.message==='string'?body.message:'Docker operation failed');e.status=res.statusCode;reject(e)}else resolve(body)})});req.setTimeout(timeout,()=>req.destroy(Error('Docker operation timeout')));req.on('error',reject);req.end(data===undefined?undefined:JSON.stringify(data))})}
 inspect(user){return this.api('GET','/containers/'+encodeURIComponent(user.containerName)+'/json')}
 async create(user){
  const c=this.config
  try{await this.api('POST','/networks/create',{Name:user.networkName,CheckDuplicate:true,Labels:{'dsh.gateway.managed':'true'}})}catch(e){if(e.status!==409)throw e}
  await this.connect(user)
  await this.api('POST','/volumes/create',{Name:user.volumeName,Labels:{'dsh.gateway.managed':'true','dsh.gateway.user':user.id}})
  await this.api('POST','/containers/create?name='+encodeURIComponent(user.containerName),{
   Image:c.image,User:'node',WorkingDir:'/home/node',Cmd:['workspace'],
   Env:['HOME=/home/node','DSH_HOME=/home/node/.dsh','PATH=/home/node/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','ACCOUNT='+user.username,'DOMAIN='+new URL(c.origin).host,'BRIDGE_SECRET='+user.bridgeSecret],
   Labels:{'dsh.gateway.managed':'true','dsh.gateway.user':user.id},
   HostConfig:{Binds:[user.volumeName+':/home/node'],Memory:536870912,NanoCpus:1000000000,PidsLimit:256,Init:true,CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],RestartPolicy:{Name:'unless-stopped'}},
   NetworkingConfig:{EndpointsConfig:{[user.networkName]:{Aliases:[user.containerName]}}}
  })
 }
 async connect(user){try{await this.api('POST','/networks/'+encodeURIComponent(user.networkName)+'/connect',{Container:this.config.gatewayContainer??process.env.HOSTNAME})}catch(e){if(e.status!==409&&!(e.status===403&&e.message.includes('already exists')))throw e}}
 async ensure(user){if(this.pending.has(user.id))return this.pending.get(user.id);const result=this.start(user).finally(()=>this.pending.delete(user.id));this.pending.set(user.id,result);return result}
 async start(user){let info;try{info=await this.inspect(user)}catch(e){if(e.status!==404)throw e;await this.create(user);info=await this.inspect(user)}if(!user.legacy&&info.Config?.Image&&info.Config.Image!==this.config.image&&!info.State.Running){await this.upgradeStopped(user,info);return}await this.connect(user);if(!info.State.Running)await this.api('POST','/containers/'+encodeURIComponent(user.containerName)+'/start');await this.wait(user)}
 async wait(user){for(let i=0;i<40;i++){try{const r=await this.bridge(user,'/internal/health','GET');if(r.status===204)return}catch{}await sleep(500)}throw Error('工作区启动中，请稍后重试')}
 async upgradeStopped(user,info){
  if(info.Config.Labels?.['dsh.gateway.user']!==user.id)throw Error('Container ownership mismatch')
  const name=encodeURIComponent(user.containerName),backup=user.containerName+'-previous-'+Date.now()
  await this.api('POST','/containers/'+name+'/rename?name='+encodeURIComponent(backup))
  try{
   await this.create(user);await this.api('POST','/containers/'+name+'/start');await this.wait(user)
  }catch(error){
   try{await this.api('DELETE','/containers/'+name+'?force=true')}catch{}
   await this.api('POST','/containers/'+encodeURIComponent(backup)+'/rename?name='+name)
   throw error
  }
  await this.api('DELETE','/containers/'+encodeURIComponent(backup))
 }
 bridge(user,path,method='POST'){return new Promise((resolve,reject)=>{const req=request({host:user.containerName,port:3081,path,method,headers:{Authorization:'Bearer '+user.bridgeSecret}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{let data;try{data=JSON.parse(Buffer.concat(chunks).toString())}catch{}resolve({status:res.statusCode,data})})});req.setTimeout(2500,()=>req.destroy(Error('Backend timeout')));req.on('error',reject);req.end()})}
 async cookie(user){await this.ensure(user);const result=await this.bridge(user,'/internal/session');if(result.status!==200||!result.data?.cookie)throw Error('工作区连接未就绪');return result.data.cookie}
 async stop(user){try{await this.api('POST','/containers/'+encodeURIComponent(user.containerName)+'/stop?t=10')}catch(e){if(e.status!==304&&e.status!==404)throw e}}
 async status(user){try{const info=await this.inspect(user);return info.State.Running?'运行中':'已停止'}catch(e){return e.status===404?'首次登录时创建':'状态暂不可用'}}
 async storage(user){try{const info=await this.inspect(user);if(!info.State.Running)return null;const e=await this.api('POST','/containers/'+encodeURIComponent(user.containerName)+'/exec',{Cmd:['du','-sb','/home/node/workspace'],AttachStdout:true,AttachStderr:false});const raw=await this.api('POST','/exec/'+e.Id+'/start',{Detach:false,Tty:false});const text=Buffer.isBuffer(raw)?raw.subarray(8).toString():'';const value=Number.parseInt(text,10);return Number.isFinite(value)?value:null}catch{return null}}
}
