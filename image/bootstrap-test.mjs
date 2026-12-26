import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,symlinkSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {bootstrapProfile} from './bootstrap.mjs'
test('fresh profile is private, existing user settings and custom versions survive repeated initialization',()=>{
 const root=mkdtempSync(join(tmpdir(),'dsh-bundled-')),template=join(root,'template')
 try{
  mkdirSync(template);const defaults={dependencies:{'plugin-one':'1.0.0','plugin-two':'2.0.0'},dsh:{profile:{bundles:['base','plugin-one','plugin-two']}}}
  writeFileSync(join(template,'package.json'),JSON.stringify(defaults));writeFileSync(join(template,'cordis.patch.yml'),'[]\n')
  for(const name of ['plugin-one','plugin-two']){mkdirSync(join(template,'node_modules/.pnpm',name),{recursive:true});writeFileSync(join(template,'node_modules/.pnpm',name,'package.json'),JSON.stringify({name}));symlinkSync('.pnpm/'+name,join(template,'node_modules',name))}
  const first=join(root,'first'),second=join(root,'second')
  assert(bootstrapProfile(first,template).created);assert(bootstrapProfile(second,template).created)
  writeFileSync(join(first,'profiles/web/cordis.patch.yml'),'personal overrides');assert.equal(readFileSync(join(second,'profiles/web/cordis.patch.yml'),'utf8'),'[]\n')
  assert(realpathSync(join(first,'profiles/web/node_modules/plugin-one')).startsWith(realpathSync(first)))
  assert.deepEqual(bootstrapProfile(first,template).added,[])
  const existing=join(root,'existing'),profile=join(existing,'profiles/web');mkdirSync(profile,{recursive:true})
  writeFileSync(join(profile,'package.json'),JSON.stringify({dependencies:{'plugin-one':'9.0.0'},dsh:{profile:{bundles:['base']}}}));writeFileSync(join(profile,'cordis.patch.yml'),'secret configuration');writeFileSync(join(profile,'pnpm-lock.yaml'),'existing lock')
  assert.deepEqual(bootstrapProfile(existing,template).added,['plugin-two'])
  const manifest=JSON.parse(readFileSync(join(profile,'package.json')))
  assert.equal(manifest.dependencies['plugin-one'],'9.0.0');assert(!manifest.dsh.profile.bundles.includes('plugin-one'));assert(manifest.dsh.profile.bundles.includes('plugin-two'))
  assert.equal(readFileSync(join(profile,'cordis.patch.yml'),'utf8'),'secret configuration');assert.equal(readFileSync(join(profile,'pnpm-lock.yaml'),'utf8'),'existing lock')
  assert(realpathSync(join(profile,'node_modules/plugin-two')).startsWith(realpathSync(existing)));assert(existsSync(join(profile,'package.json.before-bundled-1.1.0')))
  assert.deepEqual(bootstrapProfile(existing,template).added,[])
 }finally{rmSync(root,{recursive:true,force:true})}
})
