import {readFileSync} from 'node:fs'
import {Runtime} from './docker.mjs'
import {Store,hashPassword,token} from './store.mjs'
const store=new Store(process.env.GATEWAY_DB??'/gateway-state/accounts.sqlite')
const [command,username]=process.argv.slice(2)
try{
 if(command==='start-legacy'){const runtime=new Runtime(JSON.parse(readFileSync(process.env.GATEWAY_CONFIG??'/gateway-state/config.json','utf8')));for(const u of store.users())if(u.legacy&&u.enabled)await runtime.ensure(u)}
 else if(command==='list'){for(const u of store.users())console.log(u.username+'\t'+u.containerName+'\t'+(u.enabled?'enabled':'disabled'));}
 else if(command==='container'){const u=store.byName(username);if(!u)throw Error('用户不存在');console.log(u.containerName)}
 else if(command==='recover'){
  const u=store.byName(username);if(!u)throw Error('用户不存在');const password=token().slice(0,24)
  store.db.prepare("UPDATE users SET passwordHash=?,enabled=1,role='admin',forceChange=1 WHERE id=?").run(await hashPassword(password),u.id)
  store.revoke(u.id);store.audit('console-recovery',u.id,u.id);console.log('临时密码 '+password+'；首次登录后请修改。')
 }else throw Error('Usage: cli.mjs list | container USER | recover USER')
}finally{store.close()}
