import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
const derive=promisify(scrypt)
export const token=()=>randomBytes(32).toString('hex')
export const digest=value=>createHash('sha256').update(value).digest('hex')
export async function hashPassword(password){const salt=randomBytes(16).toString('hex');return salt+':'+(await derive(password,salt,64)).toString('hex')}
export async function verifyPassword(password,encoded){try{const [salt,hash]=encoded.split(':');const key=await derive(password,salt,64);const expected=Buffer.from(hash,'hex');return expected.length===key.length&&timingSafeEqual(key,expected)}catch{return false}}
export function checkPassword(value){if(typeof value!=='string'||value.length<10||Buffer.byteLength(value)>1024)throw Error('密码需要至少 10 个字符，且不超过 1024 字节')}
export function checkUsername(value){if(typeof value!=='string'||!/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/.test(value))throw Error('账号需为 2–32 位小写字母、数字或短横线，以字母开头，以字母或数字结尾')}
export class Store{
 constructor(path){mkdirSync(dirname(path),{recursive:true,mode:0o700});this.db=new DatabaseSync(path);chmodSync(path,0o600);this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,displayName TEXT NOT NULL,passwordHash TEXT NOT NULL,role TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL,containerName TEXT NOT NULL,volumeName TEXT NOT NULL,networkName TEXT NOT NULL,bridgeSecret TEXT NOT NULL,legacy INTEGER NOT NULL DEFAULT 0,forceChange INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),csrf TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,agent TEXT NOT NULL,ip TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS invitations(id TEXT PRIMARY KEY,hash TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,userId TEXT,creator TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,event TEXT NOT NULL,actor TEXT,subject TEXT,created INTEGER NOT NULL);
 `)}
 user(id){return this.db.prepare('SELECT * FROM users WHERE id=?').get(id)}
 byName(name){return this.db.prepare('SELECT * FROM users WHERE username=?').get(name)}
 users(){return this.db.prepare('SELECT * FROM users ORDER BY created').all()}
 add({username,passwordHash,displayName=username,role='user',id=randomUUID(),containerName,volumeName,networkName,bridgeSecret=token(),legacy=0,enabled=1,forceChange=0}){checkUsername(username);this.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,username,displayName,passwordHash,role,enabled,Date.now(),containerName??'dsh-user-'+id,volumeName??'dsh-remote_home-'+id,networkName??'dsh-user-'+id,bridgeSecret,legacy,forceChange);return this.user(id)}
 session(raw){if(typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return;const s=this.db.prepare('SELECT * FROM sessions WHERE id=? AND expires>?').get(digest(raw),Date.now());if(!s)return;const user=this.user(s.userId);if(user?.enabled)return {...s,user}}
 createSession(user,remember,agent,ip){const raw=token(),csrf=token();const lifetime=(remember?7*24:12)*3600*1000;this.db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)').run(digest(raw),user.id,csrf,Date.now(),Date.now()+lifetime,String(agent??'').slice(0,300),String(ip??'').slice(0,100));return {raw,csrf,lifetime}}
 revoke(userId,except='',exceptDevice=''){if(this.mobileSessions)this.mobileSessions.revokeUser(userId,exceptDevice);else if(this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mobile_devices'").get()){this.db.prepare('UPDATE mobile_devices SET revoked=1 WHERE userId=? AND id<>?').run(userId,exceptDevice);this.db.prepare('DELETE FROM mobile_access WHERE deviceId IN (SELECT id FROM mobile_devices WHERE userId=? AND id<>?)').run(userId,exceptDevice)}const ids=this.db.prepare('SELECT id FROM sessions WHERE userId=? AND id<>?').all(userId,except).map(x=>x.id);this.db.prepare('DELETE FROM sessions WHERE userId=? AND id<>?').run(userId,except);return ids}
 invitation(kind,creator,userId,days=7){const raw=token(),id=randomUUID();this.db.prepare('INSERT INTO invitations VALUES(?,?,?,?,?,?,?,0)').run(id,digest(raw),kind,userId??null,creator,Date.now(),Date.now()+days*86400000);return {id,raw}}
 findInvite(raw,kind){if(typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return;return this.db.prepare('SELECT * FROM invitations WHERE hash=? AND kind=? AND used=0 AND expires>?').get(digest(raw),kind,Date.now())}
 consume(id,callback){this.db.exec('BEGIN IMMEDIATE');try{const found=this.db.prepare('SELECT * FROM invitations WHERE id=? AND used=0 AND expires>?').get(id,Date.now());if(!found)throw Error('链接已失效或已使用');const result=callback();this.db.prepare('UPDATE invitations SET used=1 WHERE id=?').run(id);this.db.exec('COMMIT');return result}catch(e){this.db.exec('ROLLBACK');throw e}}
 audit(event,actor,subject){this.db.prepare('INSERT INTO audit(event,actor,subject,created) VALUES(?,?,?,?)').run(event,actor??null,subject??null,Date.now())}
 close(){this.db.close()}
}
export const publicUser=u=>({id:u.id,username:u.username,displayName:u.displayName,role:u.role,enabled:Boolean(u.enabled),created:u.created,forceChange:Boolean(u.forceChange)})
