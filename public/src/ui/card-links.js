import {esc,rich} from './dom.js';
import {builtinSubjectIdForCardSubject} from '../knowledge/model.js';
import {effectiveKnowledgeState} from '../knowledge/relations.js';
import {recommendNodesForCard} from '../knowledge/recommend.js';
import {readKnowledgeState,linkRecordKnowledge,unlinkRecordKnowledge,saveKnowledgeEntity,listKnowledgeForRecord} from '../knowledge/repository.js';

export function wireCardLinks(form,getCard,save){
  const root=form.querySelector('#capture-links'),box=root.querySelector('#capture-picker');
  const count=root.querySelector('#capture-count');
  let serial=0,timer,working=false;
  const active=id=>form.closest('dialog').open&&getCard()?.id===id;
  const button=(attr,text)=>`<button type="button" ${attr}>${esc(text)}</button>`;
  for(const event of ['input','change','keydown'])box.addEventListener(event,e=>{
    e.stopPropagation();
    if(e.key==='Enter'&&e.target.tagName==='INPUT')e.preventDefault();
  });
  async function load(message=''){
    if(!root.open||working)return;
    const card=getCard();
    if(!card)return;
    const version=++serial;
    try{
      const state=effectiveKnowledgeState(await readKnowledgeState());
      if(version!==serial||!active(card.id))return;
      if(!message&&box.contains(document.activeElement)&&box.querySelector('input')?.value)return;
      const links=state.recordKnowledgeLinks.filter(l=>l.recordId===card.id);
      const subjectId=builtinSubjectIdForCardSubject(card.subject);
      const nodes=state.knowledgeNodes.filter(n=>n.subjectId===subjectId);
      const linked=new Map(links.map(l=>[l.nodeId,l]));
      const suggestions=recommendNodesForCard(card,{...state,knowledgeNodes:nodes},new Set(linked.keys()));
      count.textContent=links.length?' · '+links.length:'';
      const listed=state.knowledgeNodes.filter(n=>linked.has(n.id));
      box.innerHTML=`<div class="cap-tags">${listed.map(n=>button(`data-unlink="${esc(n.id)}" aria-label="解除关联 ${esc(n.name)}"`,n.name+' ×')).join('')}</div>
        ${suggestions.length?'<small>根据题目推荐，点击关联</small><div class="cap-tags">'+suggestions.map(x=>button('data-link="'+esc(x.node.id)+'" title="'+esc(x.reason)+'"','＋ '+x.node.name)).join('')+'</div>':''}
        <label>${esc(card.subject)} · 查找或新建<input form="cap-detached" type="search" maxlength="200" placeholder="输入知识点名称"></label>
        <label hidden class="cap-definition">知识点说明（选填）<input form="cap-detached" maxlength="500" placeholder="写一句复习时想看到的提醒"></label>
        <div class="cap-tags cap-results"></div><small role="status">${esc(message||'仅在主动选择后建立关联，不改变掌握状态。')}</small>`;
      const field=box.querySelector('input'),results=box.querySelector('.cap-results'),status=box.querySelector('[role=status]');
      const definition=box.querySelector('.cap-definition');
      function search(){
        const value=field.value.trim();
        const found=nodes.filter(n=>(value||!suggestions.some(x=>x.node.id===n.id))&&!linked.has(n.id)&&n.name.toLowerCase().includes(value.toLowerCase()));
        results.innerHTML=found.slice(0,6).map(n=>button('data-link="'+esc(n.id)+'"','＋ '+n.name)).join('');
        definition.hidden=!value||nodes.some(n=>n.name===value);
        if(!definition.hidden)results.insertAdjacentHTML('beforeend',button('data-create','新建并关联「'+value+'」'));
      }
      field.oninput=search;search();
      box.onclick=async ev=>{
        const b=ev.target.closest('button');
        if(!b||working||!active(card.id)||version!==serial)return;
        const fresh=getCard();
        if(fresh.subject!==card.subject)return load();
        if(!fresh.statement.trim()&&!fresh.images.length&&!fresh.originalAnswer.trim()&&!fresh.analysis.trim()){
          status.textContent='请先添加题干、题图或作答。';return;
        }
        const {unlink,link,create}=b.dataset;
        const name=field.value.trim(),note=definition.querySelector('input').value.trim();
        if(unlink&&!confirm('只解除这道题和知识点的关联？'))return;
        if(create!==undefined&&(!name||!confirm('在'+card.subject+'知识网络新建「'+name+'」并关联本题？')))return;
        working=true;clearTimeout(timer);
        box.inert=true;status.textContent='正在保存关联…';
        let msg='';
        try{
          await save();
          if(!active(card.id)||getCard().subject!==card.subject)return;
          if(unlink){
            const pair=linked.get(unlink);
            await unlinkRecordKnowledge(pair.id,pair.revision);msg='已解除关联。';
          }else{
            let nodeId=link;
            if(create!==undefined){
              const {entity}=await saveKnowledgeEntity('knowledgeNodes',{subjectId,name,definition:note,sortOrder:nodes.length});
              nodeId=entity.id;
            }
            await linkRecordKnowledge({recordId:card.id,nodeId,note:'录题时关联'});
            msg='已关联，复习揭晓后可以回看。';
          }
        }catch(err){msg=err.message||'操作没有完成，请重试。';}
        finally{
          working=false;box.inert=false;
          if(active(card.id))load(msg);
        }
      };
    }catch{if(version===serial)box.textContent='暂时无法读取知识网络，可稍后重新展开。';}
  }
  root.ontoggle=()=>{if(root.open)load();};
  form.addEventListener('input',ev=>{
    if(!root.open||!['title','chapter','subject','statement','analysis','points'].includes(ev.target.name))return;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(!box.contains(document.activeElement))load();},450);
  });
  form.elements.subject.addEventListener('change',()=>{box.replaceChildren();load();});
  return {reset(){serial++;clearTimeout(timer);box.replaceChildren();box.onclick=null;root.open=false;count.textContent='';},
    open(){if(root.open)load();else root.open=true;},busy:()=>working};
}

export async function mountRecallLinks(host,card){
  const {activeLinks}=await listKnowledgeForRecord(card.id);
  if(!host.isConnected)return [];
  if(activeLinks.length){
    host.innerHTML='<h3>回看知识点</h3>';
    for(const {node} of activeLinks){
      const details=document.createElement('details');
      details.innerHTML=`<summary>${esc(node.name)}</summary>`;
      const content=document.createElement('div');
      rich(content,[node.definition,node.description,...node.formulas,...node.methods,...node.examples,node.pitfalls].filter(Boolean).join('\n\n')||'这个知识点还没有讲义内容。');
      details.append(content);host.append(details);
    }
  }else if(card.knowledgePoints.length){
    host.textContent='原题标签 · '+card.knowledgePoints.join('、');
  }
  return activeLinks.map(entry=>entry.node);
}
