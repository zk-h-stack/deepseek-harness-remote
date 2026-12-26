import {mkdirSync,existsSync,writeFileSync,rmSync} from 'node:fs'
import {dirname} from 'node:path'
import {Store,hashPassword,token,checkUsername} from './store.mjs'

export async function initialize({origin,username='admin',directory='/gateway-state',image=process.env.DSH_IMAGE??'yagnh1368/deepseek-harness:1.1.0'}){
 const url=new URL(origin)
 if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('请输入 HTTPS 站点地址，例如 https://dsh.example.com 或 https://39.98.47.217')
 checkUsername(username);process.umask(0o077)
 mkdirSync(directory,{recursive:true,mode:0o700})
 const config=directory+'/config.json',db=directory+'/accounts.sqlite'
 if(existsSync(config)||existsSync(db))throw Error('已有账户配置，拒绝覆盖。请使用账户中心或 recover 命令。')
 const password=token().slice(0,24),store=new Store(db)
 try{
  store.add({username,passwordHash:await hashPassword(password),role:'admin',forceChange:1})
  writeFileSync(config,JSON.stringify({origin:url.origin,image,gatewayContainer:'dsh-account-gateway',dummyHash:await hashPassword(token())},null,2)+'\n',{mode:0o600})
  writeFileSync(directory+'/initial-login.txt',`地址 ${url.origin}/\n用户名 ${username}\n密码 ${password}\n首次登录后请修改密码。\n`,{mode:0o600})
 }finally{store.close()}
 return {origin:url.origin,username,password}
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const [origin,username]=process.argv.slice(2)
 if(!origin)throw Error('Usage: docker run ... IMAGE init https://YOUR_HOST [admin]')
 const result=await initialize({origin,username,directory:dirname(process.env.GATEWAY_CONFIG??'/gateway-state/config.json')})
 console.log('初始化成功。地址 '+result.origin+'/；用户名 '+result.username+'；初始密码 '+result.password+'。首次登录后请修改。')
}
