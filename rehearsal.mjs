import { runSimulation, sample } from './simulation.mjs';
import { notifySimulation } from './notifications.mjs';
import { t, hasKey } from './i18n.mjs';

// 只发送候选站点的标识，不接触账号正文，也不改变正式监测任务。
export function mountRehearsal(doc,conceal,eligible) {
  const el = id => doc.getElementById(id);
  const panel = el('simPanel');
  const start = el('runSim');
  const stages = [0,1,2,3].map(i=>el('stage'+i));
  let cancel, generation = 0;
  let pending=false, offlineActive=false, currentStep=-1, lastRecord=null;
  const web=el('webDemo');

  function update() {
    const sites=eligible();
    const count=sites.filter(c=>c.open).length;
    el('webScope').textContent = !sites.length ? t('rehearsal.scope.noSites') :
      t('rehearsal.scope.count',{total:sites.length,detail:count ?
        t('rehearsal.scope.open',{count}) : t('rehearsal.scope.noOpen')});
    web.disabled=pending || !sites.length;
  }
  function renderResult(record) {
    const status = record.status === 'opening' && Date.now()-record.at > 95000 ? 'failed' : record.status;
    const key='rehearsal.result.'+status;
    const label = hasKey(key) ? t(key) : t('rehearsal.result.fallback');
    el('webResult').textContent=(record.name ? record.name+' · ' : '')+label;
    el('webResult').hidden=false;
  }
  function result(record) {
    if (!record?.status) return;
    lastRecord=record;
    renderResult(record);
  }
  const offline = active => {
    offlineActive=active;
    el('webPreview').hidden=active;
    el('offlinePreview').hidden=!active;
    el('toWebDemo').hidden=!active;
    start.className=active ? 'primary' : 'offlineLink';
    if (!active) start.textContent=t('rehearsal.runOffline');
  };
  function reset() {
    stop();
    showStep(-1);
    offline(false);
    update();
  }
  web.addEventListener('click',async()=>{
    if (panel.hidden || web.disabled || el('webPreview').hidden) return;
    const keys=eligible().map(c=>c.key);
    if (!keys.length) return update();
    pending=true;
    update();
    result({status:'opening',at:Date.now()});
    try {
      const response=await chrome.runtime.sendMessage({action:'rehearse',keys});
      if (response?.error) result({status:response.error});
    } catch {result({status:'failed'});}
    finally {pending=false;update();}
  });
  el('toWebDemo').addEventListener('click',reset);

  function showStep(step) {
    currentStep=step;
    const complete = step === 3;
    stages.forEach((row,i)=>{
      row.className = complete || i < step ? 'done' : i === step ? 'current' : '';
    });
    el('simGap').textContent = step >= 1 ? t('rehearsal.gap.open') : t('rehearsal.gap.full');
    el('simInput').textContent = step >= 2 ? sample : t('rehearsal.input.waiting');
    el('simGap').className = step >= 1 ? 'tag green' : 'tag';
    el('simTitle').textContent = step >= 0 ? t('rehearsal.stage.'+step) : t('rehearsal.title.default');
    el('simDetail').textContent = step >= 0 ? t('rehearsal.detail.'+step) : t('rehearsal.detail.default');
    el('simSummary').className = complete ? 'complete' : '';
    start.disabled = step >= 0 && !complete;
    start.textContent = complete ? t('rehearsal.start.again') : start.disabled ? t('rehearsal.start.running') : t('rehearsal.start');
  }
  function stop() {
    generation++;
    cancel?.();
    cancel = undefined;
  }
  function switchMode(demo) {
    if (demo === !panel.hidden) return;
    conceal();
    panel.hidden = !demo;
    el('livePanel').hidden = demo;
    el('home').hidden = demo;
    el('simMode').setAttribute('aria-pressed',String(demo));
    el('liveMode').setAttribute('aria-pressed',String(!demo));
    reset();
    if (demo) chrome.storage.session.get('rehearsal').then(data=>result(data.rehearsal)).catch(()=>{});
  }
  el('liveMode').addEventListener('click',()=>switchMode(false));
  el('simMode').addEventListener('click',()=>switchMode(true));
  doc.addEventListener('visibilitychange',()=>{
    if (doc.hidden && !panel.hidden) switchMode(false);
  });
  start.addEventListener('click',()=>{
    if (panel.hidden || start.disabled) return;
    stop();
    offline(true);
    const run = generation;
    cancel = runSimulation({
      onStep:showStep,
      async onComplete() {
        const result = await notifySimulation();
        if (run !== generation || panel.hidden) return;
        if (result === 'sent') el('simDetail').textContent = t('rehearsal.noticeSent');
        else if (result !== 'off') el('simDetail').textContent = t('rehearsal.noticeFailed');
      }
    });
  });
  function refresh() {
    update();
    if (lastRecord) renderResult(lastRecord);
    if (currentStep >= 0) showStep(currentStep);
    else if (offlineActive) {
      if (panel.hidden) return;
      start.textContent = start.disabled ? t('rehearsal.start.running') : t('rehearsal.runOffline');
    } else {
      start.textContent=t('rehearsal.runOffline');
    }
  }
  return {update,result,refresh};
}
