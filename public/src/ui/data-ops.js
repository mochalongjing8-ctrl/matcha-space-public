// 导入预览/合并、V4/V5 JSON 导出、内置示例加载、待核实来源展示。
// 负责人：Claude。完整保留 3.4.1 V4 导入/导出/归档与来源追溯逻辑，并增量支持 V5 全部备份（含知识网络）。
import * as db from '../db.js';
import {
  parseImport,mergeImport,mergeImportWithIdMap,today,
  mergePendingSources,remapSourceLeads,normalizeCard,organizeRecord
} from '../core.js';
import {KNOWLEDGE_STORES,normalizeKnowledgeEntity} from '../knowledge/model.js';
import {parseV5Backup,planKnowledgeImport} from '../knowledge/backup.js';
import {planCquCatalogUpgrade,readKnowledgeState,upgradeCquCatalogPack} from '../knowledge/repository.js';
import {samples} from '../samples.js';
import {$,esc,fail,toast} from './dom.js';
import {S} from './state.js';

const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
let hooks={onRender:async()=>{},onSync:()=>{},onFlushEditor:async()=>{}};

export function setDataHooks(nextHooks){
  hooks={...hooks,...nextHooks};
}

export function download(data,name){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

export async function downloadBackup(){
  await hooks.onFlushEditor();
  download(await db.exportData(),'抹茶学习空间-'+today()+'.json');
  toast('完整 JSON（V4 学习记录）已生成。');
}

export async function downloadFullBackup(){
  await hooks.onFlushEditor();
  download(await db.exportFullData(),'抹茶学习空间-V5全部数据-'+today()+'.json');
  toast('V5 全部数据备份（含知识网络）已生成。');
}

export async function loadSamples(){
  const result=await db.importData({schemaVersion:4,cards:samples()},'内置示例内容更新');
  await hooks.onRender();
  toast(result.added?`已加入 ${result.added} 道示例，${result.copies} 个更新副本；原卡片保留。`:'示例内容已是本版，未重复收录。');
  hooks.onSync();
}

export function pendingHTML(){
  const linked=item=>S.cards.filter(c=>c.sourceLeadIds.includes(item.id));
  const count=S.pendingSources.filter(item=>linked(item).length).length;
  return `<section class="panel"><h3>待核实来源 · ${S.pendingSources.length}</h3><p>旧清单的原始出处完整保留，已有 ${count} 条已关联学习记录。正式卡片分别说明已确认的学习经历与仍缺的原题材料；旧出处本身不重复计入学习统计。</p>${S.pendingSources.map(item=>`<details class="pending-source"><summary>${esc(item.title)}${linked(item).length?' · 已建档':''}</summary><p>旧出处：助手回顾<br>原文：${esc(item.source.quote)}<br>对话：${esc(item.source.conversationId)}<br>消息：${esc(item.source.messageId)}</p>${linked(item).map(c=>`<button class="text-link" data-source-record="${esc(c.id)}" ${c.deleted?'disabled':''} data-open="${esc(c.id)}">${c.deleted?'在回收站中 · ':''}${c.recordType==='pending'?'查看待整理记录':'查看学习记录'}：${esc(c.title)}</button>`).join('')||'<p>尚未关联正式记录。</p>'}</details>`).join('')||'<p>尚未导入清单。可导入真实学习记录，或单独预览旧阶段一清单。</p>'}</section>`;
}

export async function previewImport(raw,name){
  const box=$('#import-preview');
  if(raw?.schemaVersion===5){
    const parsed=parseV5Backup(raw,{parseLegacy:parseImport});
    const preRead=await db.withStores(['archives','meta',...KNOWLEDGE_STORES],'readonly',async s=>{
      const archives=await req(s.archives.getAll());
      const pathsBucket=(await req(s.meta.get('learningPathsV1')))?.value??{revision:0,plans:[]};
      const knowledge={};
      for(const k of KNOWLEDGE_STORES){
        knowledge[k]=(await req(s[k].getAll())).map(row=>normalizeKnowledgeEntity(k,row));
      }
      return {archives,knowledge,pathsBucket};
    });
    const pending=mergePendingSources(S.pendingSources,parsed.legacy.pendingSources);
    const cardMerge=mergeImportWithIdMap(
      S.cards.map(c=>organizeRecord(normalizeCard(c))),
      remapSourceLeads(parsed.legacy.cards.map(organizeRecord),pending.idMap),
      {migrationId:parsed.legacy.migrationId}
    );
    const plan=await planKnowledgeImport({
      current:preRead.knowledge,
      incoming:parsed.knowledge,
      cardMerge,
      existingArchives:preRead.archives,
      currentLearningPaths:preRead.pathsBucket?.plans??[],
      incomingLearningPaths:parsed.learningPaths??[]
    });
    const kTotal=KNOWLEDGE_STORES.reduce((sum,k)=>sum+parsed.knowledge[k].length,0)+(parsed.learningPaths?.length||0);
    box.innerHTML=`<div class="hint"><b>${esc(name)}（V5 全部数据备份）</b><br>学习记录：含 ${parsed.legacy.cards.length} 条记录、${parsed.legacy.pendingSources.length} 条待核实来源；预计新增 ${cardMerge.added} 条（${cardMerge.copies} 个副本）、${pending.added} 条来源。<br>知识网络：含 ${kTotal} 条知识实体；预计新增 ${plan.counts.added} 条（${plan.counts.copies} 个副本）、唯一键归并 ${plan.counts.mergedUnique} 条、冲突留档 ${plan.counts.archivedConflicts} 条。所有原始档案将保留。<br><button class="primary" id="confirm-import">确认合并 V5 全部备份（保留本地记录与冲突档案）</button></div>`;
    $('#confirm-import').onclick=async()=>{
      try{
        const result=await db.importData(raw,name);
        await hooks.onRender();
        hooks.onSync();
        toast(`已合并：新增 ${result.added} 条学习记录（${result.copies} 个副本）、${result.pendingAdded} 条来源；知识网络新增 ${result.knowledgeAdded} 条（${result.knowledgeCopies} 个副本、${result.knowledgeMergedUnique} 唯一归并、${result.knowledgeConflicts} 冲突留档）。`);
      }catch(e){fail(e);}
    };
    return;
  }

  const parsed=parseImport(raw);
  const pending=mergePendingSources(S.pendingSources,parsed.pendingSources);
  const preview=mergeImport(S.cards,remapSourceLeads(parsed.cards,pending.idMap),{migrationId:parsed.migrationId});
  box.innerHTML=`<div class="hint"><b>${esc(name)}（仅学习记录格式，不含知识网络）</b><br>文件含 ${parsed.cards.length} 条学习记录、${parsed.pendingSources.length} 条待核实来源；新增 ${preview.added} 条学习记录（${preview.copies} 个副本）、${pending.added} 条待核实来源。本地已有知识网络数据将完整保留不变。<br><button class="primary" id="confirm-import">确认合并并保留原记录</button></div>`;
  $('#confirm-import').onclick=async()=>{
    try{
      const result=await db.importData(raw,name);
      await hooks.onRender();
      hooks.onSync();
      toast(`已合并：新增 ${result.added} 条学习记录、${result.copies} 个副本、${result.pendingAdded} 条待核实来源。`);
    }catch(e){fail(e);}
  };
}

export async function previewRealMigration(){
  const r=await fetch('./data/phase1-final-migration.json');
  if(!r.ok)throw Error('无法读取真实学习记录迁移包。');
  await previewImport(await r.json(),'真实学习记录迁移包');
}

export async function importCquTextbookPack({skipGlobalRender=false}={}){
  await hooks.onFlushEditor();
  const r=await fetch('./data/textbook-catalog-cqu-2026-pending.json');
  if(!r.ok)throw Error('无法读取高数/线代/C++教材目录包。');
  const pack=await r.json();
  const localKnowledge=await readKnowledgeState();
  const localNodeIds=new Set(localKnowledge.knowledgeNodes.map(n=>n.id));
  const localBookIds=new Set(localKnowledge.textbooks.map(t=>t.id));
  const hasExistingPackData=pack.knowledge.knowledgeNodes.some(n=>localNodeIds.has(n.id))
    ||pack.knowledge.textbooks.some(t=>localBookIds.has(t.id));

  if(hasExistingPackData){
    const prePlan=planCquCatalogUpgrade(localKnowledge,pack.knowledge);
    if(prePlan.hasChanges){
      await db.backup('升级三门教材精讲讲义前自动快照');
    }
    const up=await upgradeCquCatalogPack(pack.knowledge);
    if(!skipGlobalRender)await hooks.onRender();
    const totalTouched=up.addedSubjects+up.addedTextbooks+up.addedSections+up.addedNodes+up.upgradedNodes+up.addedMappings+up.addedRelations;
    if(totalTouched>0){
      const parts=[];
      if(up.addedNodes>0)parts.push(`新增 ${up.addedNodes} 个空白小节讲义`);
      if(up.upgradedNodes>0)parts.push(`原地补全 ${up.upgradedNodes} 个旧骨架讲义`);
      if(up.addedMappings>0)parts.push(`补充 ${up.addedMappings} 条章节映射`);
      if(up.addedRelations>0)parts.push(`补充 ${up.addedRelations} 条知识关系`);
      if(up.preservedUserEdited>0)parts.push(`完整保留 ${up.preservedUserEdited} 个手工编辑节点`);
      if(up.skippedCycleRelations>0)parts.push(`安全跳过 ${up.skippedCycleRelations} 条会与本地自建边成环的关系`);
      toast(`已补齐完整自学讲义（${parts.join('、')}；已有记录与手动掌握状态全部保留）。`);
    }else{
      toast('三门教材目录与全部 87 篇自学讲义已是最新版本，未重复写入。');
    }
    return {
      added:0,copies:0,pendingAdded:0,
      knowledgeAdded:up.addedSubjects+up.addedTextbooks+up.addedSections+up.addedNodes+up.addedMappings+up.addedRelations,
      knowledgeCopies:0,knowledgeMergedUnique:0,knowledgeConflicts:0,
      lectureAddedNodes:up.addedNodes,
      lectureUpgraded:up.upgradedNodes,
      lecturePreserved:up.preservedUserEdited,
      addedMappings:up.addedMappings,
      addedRelations:up.addedRelations
    };
  }

  const result=await db.importData(pack,'三门实拍教材目录与自学讲义包');
  if(!skipGlobalRender)await hooks.onRender();
  if(result.knowledgeAdded===0&&result.knowledgeCopies===0&&result.knowledgeConflicts===0){
    toast('三门教材目录与自学讲义已存在于本地知识网络中，未重复写入。');
  }else{
    toast(`已导入高数/线代/C++待核对教材目录与 ${pack.knowledge.knowledgeNodes.length} 篇自学讲义（新增 ${result.knowledgeAdded} 条知识实体，原学习记录保持不变）。`);
  }
  return result;
}
