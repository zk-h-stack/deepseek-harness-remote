import {cpSync,existsSync,mkdirSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync,lstatSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'

// Copy only the clean build-time profile, never a user's home or credentials.
export function bootstrapProfile(home=process.env.DSH_HOME,template='/opt/dsh/default-profile'){
 if(!home)throw Error('DSH_HOME is required')
 const target=join(home,'profiles/web'),manifestPath=join(target,'package.json')
 const defaults=JSON.parse(readFileSync(join(template,'package.json'),'utf8'))
 mkdirSync(dirname(target),{recursive:true,mode:0o700})
 if(!existsSync(target)){
  const staging=target+'.init-'+randomUUID()
  try{cpSync(template,staging,{recursive:true,verbatimSymlinks:true});renameSync(staging,target)}finally{rmSync(staging,{recursive:true,force:true})}
  return {created:true,added:Object.keys(defaults.dependencies)}
 }
 // A partial profile needs operator recovery; do not replace its user files.
 if(!existsSync(manifestPath))throw Error('Existing web profile has no package.json; restore it before starting')
 const manifest=JSON.parse(readFileSync(manifestPath,'utf8'))
 const missing=Object.keys(defaults.dependencies).filter(name=>!manifest.dependencies?.[name])
 if(!missing.length)return {created:false,added:[]}
 const seed=join(home,'bundled-plugins','1.1.0')
 if(!existsSync(join(seed,'node_modules'))){
  mkdirSync(dirname(seed),{recursive:true,mode:0o700})
  const staging=seed+'.init-'+randomUUID()
  try{mkdirSync(staging,{mode:0o700});cpSync(join(template,'node_modules'),join(staging,'node_modules'),{recursive:true,verbatimSymlinks:true});renameSync(staging,seed)}finally{rmSync(staging,{recursive:true,force:true})}
 }
 // Add missing packages only. Existing versions, disabled bundles, patches and locks stay intact.
 for(const name of missing){
  const modulePath=join(target,'node_modules',name)
  mkdirSync(dirname(modulePath),{recursive:true})
  try{lstatSync(modulePath)}catch(e){if(e.code!=='ENOENT')throw e;symlinkSync(join(seed,'node_modules',name),modulePath,'dir')}
 }
 if(!existsSync(manifestPath+'.before-bundled-1.1.0'))cpSync(manifestPath,manifestPath+'.before-bundled-1.1.0',{errorOnExist:true,force:false})
 manifest.dependencies={...manifest.dependencies}
 manifest.dsh??={};manifest.dsh.profile??={};manifest.dsh.profile.bundles??=[]
 for(const name of missing){manifest.dependencies[name]=defaults.dependencies[name];if(!manifest.dsh.profile.bundles.includes(name))manifest.dsh.profile.bundles.push(name)}
 const pending=manifestPath+'.new';writeFileSync(pending,JSON.stringify(manifest,null,2)+'\n',{mode:0o600});renameSync(pending,manifestPath)
 return {created:false,added:missing}
}
