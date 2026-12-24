import {randomBytes,createHash,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {variant,verifyCandidate} from '../public/src/lab/math.js';
const hash=s=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('hex');
const derive=promisify(scrypt);
const sessions=new Map(),limits=new Map();
let db;
function store(){
  if(!db){
    const dir=process.env.MATCHA_DATA||join(homedir(),'.matcha-phase4');
    mkdirSync(dir,{recursive:true,mode:0o700});
    db=new DatabaseSync(join(dir,'students.sqlite'));
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS student(id TEXT PRIMARY KEY,name TEXT UNIQUE,salt TEXT,password BLOB,recovery TEXT,balance INTEGER DEFAULT 3,draft TEXT);
      CREATE TABLE IF NOT EXISTS exercise(owner TEXT REFERENCES student(id) ON DELETE CASCADE,request TEXT,question TEXT,PRIMARY KEY(owner,request));
      CREATE TABLE IF NOT EXISTS ledger(owner TEXT REFERENCES student(id) ON DELETE CASCADE,request TEXT,delta INTEGER,stamp TEXT,seed INTEGER,fingerprint TEXT,PRIMARY KEY(owner,request));`);
  }
  return db;
}
const find=(name)=>store().prepare('SELECT * FROM student WHERE name=?').get(name);
function user(token){
  if(typeof token!=='string')return;
  const s=sessions.get(hash(token));
  if(!s||s.expires<Date.now())return;
  return store().prepare('SELECT * FROM student WHERE id=?').get(s.id);
}
function invalidate(id){
  for(const [k,s] of sessions)if(s.id===id)sessions.delete(k);
}
function info(row){
  return {name:row.name,id:row.id,balance:row.balance,hasBackup:!!row.draft,ledger:store().prepare('SELECT stamp,delta FROM ledger WHERE owner=? ORDER BY rowid DESC LIMIT 80').all(row.id)};
}
function transaction(fn){
  store().exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}
  catch(err){db.exec('ROLLBACK');throw err;}
}
function log(id,key,delta,seed=null,fingerprint=null){
  store().prepare('INSERT INTO ledger VALUES(?,?,?,?,?,?)').run(id,key,delta,new Date().toISOString(),seed,fingerprint);
}
export async function accountAction({action,name,password,token,recovery,draft}){
  if(['register','login','reset'].includes(action)){
    if(typeof name!=='string'||!/^[\p{L}\d_-]{2,32}$/u.test(name)||typeof password!=='string'||password.length<10||password.length>128)return {error:'用户名 2 到 32 个字母、汉字、数字、下划线或短横线，密码 10 到 128 位'};
    const now=Date.now(),recent=(limits.get(name)||[]).filter(t=>now-t<60000);
    if(recent.length>=8)return {error:'稍后重试'};
    limits.set(name,[...recent,now]);
    const row=find(name),salt=action==='login'&&row?row.salt:random(),digest=await derive(password,salt,64);
    let secret;
    if(action==='register'){
      if(find(name))return {error:'用户名不可用'};
      const id=random();secret=random();
      transaction(()=>{store().prepare('INSERT INTO student(id,name,salt,password,recovery) VALUES(?,?,?,?,?)').run(id,name,salt,digest,hash(secret));log(id,'initial',3);});
    }else if(action==='reset'){
      if(!row||typeof recovery!=='string'||find(name)?.recovery!==hash(recovery))return {error:'恢复码无效'};
      secret=random();invalidate(row.id);
      store().prepare('UPDATE student SET salt=?,password=?,recovery=? WHERE id=?').run(salt,digest,hash(secret),row.id);
    }else if(!row||row.salt!==find(name)?.salt||!timingSafeEqual(digest,row.password))return {error:'用户名或密码错误'};
    const t=random(),student=find(name);
    sessions.set(hash(t),{id:student.id,expires:now+8*3600000});
    return {...info(student),token:t,recovery:secret};
  }
  const row=user(token);if(!row)return {error:'请重新登录'};
  if(action==='logout'){sessions.delete(hash(token));return {out:true};}
  if(action==='delete'){
    if(typeof password!=='string'||password.length>128||!timingSafeEqual(row.password,await derive(password,row.salt,64))||!user(token))return {error:'密码错误'};
    invalidate(row.id);store().prepare('DELETE FROM student WHERE id=?').run(row.id);return {out:true};
  }
  if(action==='checkin'){
    const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    transaction(()=>{
      if(store().prepare('SELECT 1 FROM ledger WHERE owner=? AND request=?').get(row.id,day))return;
      log(row.id,day,1);store().prepare('UPDATE student SET balance=balance+1 WHERE id=?').run(row.id);
    });
  }
  if(action==='backup'&&typeof draft==='string'&&draft.length<2900000){
    JSON.parse(draft);
    store().prepare('UPDATE student SET draft=? WHERE id=?').run(draft,row.id);
  }else if(action==='backup')return {error:'备份过大'};
  if(action==='download')return {draft:row.draft};
  return info(find(row.name));
}
export function issue(body,seed,candidate){
  const {token,request,before,op}=body;
  if(!token)return {error:'请登录学生账户'};
  const row=user(token);
  if(!row||typeof request!=='string'||!/^[\da-f-]{36}$/i.test(request))return {error:'请重新登录'};
  const fingerprint=hash(JSON.stringify([before,op]));
  return transaction(()=>{
    const past=store().prepare('SELECT * FROM ledger WHERE owner=? AND request=?').get(row.id,request);
    if(past){
      if(past.fingerprint!==fingerprint)return {error:'请求冲突'};
      const saved=store().prepare('SELECT question FROM exercise WHERE owner=? AND request=?').get(row.id,request);
      return {seed:past.seed,balance:row.balance,matrix:saved?JSON.parse(saved.question):variant(before,op,past.seed).matrix};
    }
    if(row.balance<=0)return {error:'额度已用完，仍可本地加练'};
    if(seed===undefined)return null;
    const {matrix}=candidate?verifyCandidate(before,op,candidate):variant(before,op,seed);
    store().prepare('INSERT INTO exercise VALUES(?,?,?)').run(row.id,request,JSON.stringify(matrix));
    log(row.id,request,-1,seed,fingerprint);
    store().prepare('UPDATE student SET balance=balance-1 WHERE id=?').run(row.id);
    return {seed,matrix,balance:row.balance-1};
  });
}
