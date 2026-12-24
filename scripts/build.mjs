import {readdir,readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),source=path.join(root,'public');
async function filesAt(dir){const out=[];for(const entry of await readdir(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())out.push(...await filesAt(full));else out.push(full);}return out;}
const files=(await filesAt(source)).filter(f=>!['sw.js','precache-manifest.js','config.json'].includes(path.basename(f))).sort();
const hasher=createHash('sha256');for(const f of files){hasher.update(path.relative(source,f));hasher.update(await readFile(f));}hasher.update(await readFile(path.join(source,'sw.js')));
const version=hasher.digest('hex').slice(0,16);const manifest=`self.MATCHA_VERSION=${JSON.stringify(version)};\nself.MATCHA_FILES=${JSON.stringify(files.map(f=>'./'+path.relative(source,f).replaceAll('\\','/')),null,2)};\n`;
await writeFile(path.join(source,'precache-manifest.js'),manifest);const target=path.join(root,'dist');await mkdir(target,{recursive:true});for(const f of await filesAt(source)){const dest=path.join(target,path.relative(source,f));await mkdir(path.dirname(dest),{recursive:true});await copyFile(f,dest);}console.log(`构建完成：dist，版本 ${version}，${files.length} 个离线资源。`);
