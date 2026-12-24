import {canonical} from './math.js';
export function shuffled(q,random=Math.random){
  const list=q.options.map((text,id)=>({id,text}));
  if(q.fixed||/以上|上述|以下均|前[两三四]|第[一二三四五六\d]项|[A-H]\s*[、和与及或+]\s*[A-H]|选项\s*[A-H]/i.test(q.title+q.options.join(' ')))return list;
  for(let i=list.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));[list[i],list[j]]=[list[j],list[i]];
  }
  return list;
}
function valueOf(raw){
  const s=raw.trim().replace(/^\$([^$]+)\$$/,'$1').replace(/^\\frac\{([+-]?\d+)\}\{([+-]?\d+)\}$/,'$1/$2');
  if(/^[+-]?\d+\.\d{1,12}$/.test(s))return canonical(s.replace('.','')+'/1'+'0'.repeat(s.split('.')[1].length));
  return canonical(s);
}
export function grade(q,values){
  if(q.type!=='填空'){
    if(!values.length)return '未作答';
    if(values.some(v=>!q.keys.includes(v)))return '错选';
    return values.length===q.keys.length?'正确':'漏选';
  }
  if(values.length!==q.keys.length||values.some(x=>!x.trim()))return '未作答';
  let unknown=false;
  for(const [i,key] of q.keys.entries()){
    const v=values[i].trim();
    if(v===key.trim())continue;
    try{if(valueOf(v)!==valueOf(key))return '错误';}
    catch{unknown=true;}
  }
  return unknown?'待人工核对':'正确';
}
export function makeQuestion(type,title,choices,key,fixed){
  if(!title.trim()||!key.trim())throw Error('请填写题干与答案');
  const options=type==='判断'?['对','错']:type==='填空'?[]:choices.split('\n').map(x=>x.trim()).filter(Boolean);
  if(type!=='填空'&&(options.length<2||options.length>8||new Set(options).size!==options.length))throw Error('请写 2 至 8 个不重复的选项');
  const keys=type==='填空'?key.split('|').map(v=>v.trim()):[...new Set(key.toUpperCase().replace(/[\s，,]/g,'').split('').map(x=>x.charCodeAt(0)-65))];
  if(type==='填空'?keys.some(x=>!x):(!keys.length||keys.some(x=>x<0||x>=options.length)||type!=='多选'&&keys.length!==1))throw Error('请按所选题型填写答案');
  return {type,title,options,keys,fixed:fixed||type==='判断'};
}
