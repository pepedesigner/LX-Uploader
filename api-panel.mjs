import {apiLabels,singleAccount,batchKey} from './api-shared.mjs';
import {canBind,autoBind} from './catalogue.mjs';
import {t, hasKey, currentLang} from './i18n.mjs';

const time=at=>new Date(at).toLocaleTimeString(currentLang()==='zh'?'zh-CN':'en-US',{hour12:false});
const titleFor=code=>hasKey('apiResult.'+code)?t('apiResult.'+code):t('apiResult.fallback');

export async function mountApiPanel(doc,{send,report,render,configure,editor}) {
  const $=id=>doc.getElementById(id);
  const session=chrome.storage.session;
  let api=false, tokenMode=false, previous='', cache='', defaults=new Map();
  let state, busy, fields=[], connected=false, checking=false;
  try {api=(await session.get('entryRoute')).entryRoute==='api';} catch {}
  $('autoRenew').checked=false;

  function clearAuth() {
    $('apiUser').value=$('apiPass').value=$('apiToken').value='';
    $('autoRenew').checked=false;
  }
  function switchRoute(next) {
    if (busy || !state || state.plan || next===api) return;
    clearAuth();
    report();
    api=next;
    editor.conceal();
    void session.set({entryRoute:api?'api':'web'}).catch(()=>{});
    render(state);
  }
  $('webRoute').addEventListener('click',()=>switchRoute(false));
  $('apiRoute').addEventListener('click',()=>switchRoute(true));
  $('authKind').addEventListener('click',()=>{
    if (busy) return;
    report();
    clearAuth();
    tokenMode=!tokenMode;
    applyAuthKind();
    $('renewLine').hidden=tokenMode;
    $('authHint').hidden=!tokenMode;
    $('authHint').textContent=t('api.authHintToken');
    $('apiFields').hidden=tokenMode;
    $('apiToken').hidden=!tokenMode;
    configure();
  });
  function applyAuthKind() {
    $('authKind').textContent=tokenMode?t('api.useAccount'):t('api.useToken');
    if (!$('authHint').hidden) $('authHint').textContent=t('api.authHintToken');
  }
  $('apiCheck').addEventListener('click',async()=>{
    if (!api || busy || state.plan || connected || !$('simPanel').hidden) return;
    checking=true;
    try { await send('apiCheck'); }
    finally { checking=false; configure(); }
  });
  $('apiConnect').addEventListener('click',()=>{
    if (!api || busy || state.plan || connected) return;
    const auth=tokenMode ? {type:'token',token:$('apiToken').value.trim()} :
      {type:'login',username:$('apiUser').value.trim(),password:$('apiPass').value};
    if (tokenMode ? !auth.token : !auth.username || !auth.password) return report('apiInput');
    if (!tokenMode && $('autoRenew').checked) auth.autoRenew=true;
    clearAuth();
    return send('apiConnect',{auth});
  });
  for (const action of ['apiRefresh','apiDisconnect','apiResume']) {
    $(action).addEventListener('click',()=>{
      if (!api || busy || state.plan || !connected) return;
      if (action==='apiDisconnect') defaults.clear();
      return send(action,action==='apiResume'?{at:state.apiResult?.at}:{});
    });
  }
  $('renewOff').addEventListener('click',()=>{
    if (!busy && state.api?.renewAt) return send('apiRenewOff');
  });
  function conceal() {
    clearAuth();
    editor.conceal();
    configure();
  }

  // 服务端明确关联且唯一的批次才能预选。未关联的候选必须由本人逐站确认。
  function drawBatches(s,items,enabled) {
    $('batchList').setAttribute('data-label',t('api.batchHeading'));
    const id=enabled ? JSON.stringify([currentLang(),s.api.id,s.api.batches,items.map(c=>[c.key,c.name,c.rt])]) : '';
    if (cache!==id) {
      cache=id;
      fields=[];
      $('batchList').replaceChildren();
      if (enabled) for (const site of items) {
        const label=doc.createElement('label'), name=doc.createElement('span'), select=doc.createElement('select');
        const options=s.api.batches.filter(b=>canBind(site,b));
        name.textContent=name.title=site.name;
        select.setAttribute('aria-label',t('sites.batchAria',{name:site.name}));
        function add(value,text) {
          const option=doc.createElement('option');
          option.textContent=text;
          option.value=value;
          select.append(option);
        }
        add('',!site.rt?t('api.batch.noRt'):options.length?t('api.batch.choose'):t('api.batch.none'));
        for (const b of options) add(batchKey(b),b.label);
        const key=JSON.stringify([s.api.id,site.key,site.name]);
        const chosen=options.find(b=>batchKey(b)===defaults.get(key))||autoBind(site,options);
        select.value=chosen?batchKey(chosen):'';
        select.title=chosen?.label||'';
        select.addEventListener('change',()=>{
          defaults.set(key,select.value);
          select.title=options.find(b=>batchKey(b)===select.value)?.label||'';
          configure();
        });
        label.append(name,select);
        $('batchList').append(label);
        fields.push({key:site.key,select});
      }
    }
    for (const {select} of fields) select.disabled=busy;
    $('batchList').hidden=!fields.length;
  }

  function status(s) {
    const p=s.plan, result=s.apiResult;
    if ((s.error && !result) || (!p && !result)) return;
    $('status').hidden=false;
    $('status').className='';
    if (p) {
      const checking=p.stage==='tracking', waiting=p.stage==='waiting';
      $('headline').textContent=waiting?t('api.status.monitoring',{count:p.sites.length}):
        checking?t('api.status.nameChecking',{name:p.name}):t('api.status.nameSubmitting',{name:p.name});
      $('note').textContent=p.retry ? t(p.retry==='apiLimit'?'api.note.retryRate':'api.note.retryConnection')+
        t(checking?'api.note.onlyPoll':'api.note.recheck') :
        waiting?(s.api.renewAt?t('api.note.renewOn'):t('api.note.authorizedUntil',{time:time(s.api.until)}))+t('api.note.waitingSuffix'):
        checking?(p.lastState==='finalizing'?t('api.note.finishing'):t('api.note.accepted'))+t('api.note.pollEvery'):
        t('api.note.awaitJobId');
    } else {
      $('headline').textContent=titleFor(result.code)+' · '+result.name;
      $('note').textContent=time(result.at)+'  '+(apiLabels[result.code]||t('api.note.fallback'))+
        (s.error?t('api.note.siteRefreshError'):'');
      if (result.code!=='apiComplete') $('status').className='warning';
    }
  }
  function update(s,items,pending) {
    state=s;
    busy=pending;
    const locked=!!s.plan;
    if (locked) api=s.plan.route==='api';
    const kind=api?'api':'web';
    $('apiRoute').setAttribute('aria-pressed',String(api));
    $('webRoute').setAttribute('aria-pressed',String(!api));
    $('apiRoute').disabled=$('webRoute').disabled=locked || busy;
    $('apiRoute').title=$('webRoute').title=locked?t('api.lockedSwitchTitle'):'';
    $('apiPanel').hidden=!api || locked;
    $('submitHint').hidden=true;
    $('jsonPanel').hidden=api && locked;
    $('stop').textContent=api && s.plan?.stage==='tracking'?t('api.stopQuery'):t('actions.stop');
    if (previous!==kind) {
      previous=kind;
      editor.setApi(api);
    }
    $('renewBar').hidden=!s.api?.renewAt;
    $('renewTime').textContent=s.api?.renewAt?t(s.api.renewRetry?'api.renewRetry':'api.renewNext',{time:time(s.api.renewAt)}):'';
    $('renewOff').disabled=busy;
    $('renewIssue').hidden=!api || !s.renewIssue || !!s.api || !!s.apiResult;
    $('renewIssue').textContent=s.renewIssue?t('api.renewPaused')+(apiLabels[s.renewIssue]||apiLabels.apiAuth):'';
    if (!api) {
      drawBatches(s,items,false);
      $('authKind').textContent=tokenMode?t('api.useAccount'):t('api.useToken');
      return;
    }
    applyAuthKind();
    status(s);
    const lost=connected && !s.api && !locked && !s.apiResult && !busy;
    connected=!!s.api && s.api.until>Date.now();
    $('apiLogin').hidden=connected;
    if (lost && !s.renewIssue) report('apiAuth');
    $('apiConnected').hidden=!connected;
    $('apiConnect').disabled=$('authKind').disabled=$('apiCheck').disabled=$('autoRenew').disabled=busy;
    $('apiCheck').textContent=checking?t('api.checking'):t('api.check');
    $('apiConnect').textContent=busy && !checking?t('api.connecting'):t('api.connect');
    $('apiRefresh').disabled=$('apiDisconnect').disabled=$('apiResume').disabled=busy;
    $('apiResume').hidden=!connected || !s.apiResult?.jobId;
    $('authTime').textContent=connected?t(s.api.blocked?'api.authTime.blocked':s.api.renewAt?'api.authTime.renew':'api.authTime.connected',{time:time(s.api.until)}):'';
    const unavailable=!connected?'apiAuth':s.api.blocked?s.api.blocked:s.api.stale?'apiStale':!s.api.canCreate?'apiQuota':
      !s.api.batches.length?'apiBatch':'';
    $('apiInfo').className=unavailable?'denied':'';
    $('apiInfo').textContent=connected && s.api.blocked?t('api.info.blocked',{reason:apiLabels[unavailable]}):
      unavailable?apiLabels[unavailable]:t('api.info.ready');
    drawBatches(s,items,!locked && !unavailable);
    $('config').hidden=locked || !connected || !!s.api?.blocked || !s.channels.length;
    if (locked) {
      if (s.plan.stage==='posting') {
        $('stop').hidden=true;
        $('foot').textContent=t('api.foot.posting');
      }
      return;
    }
    const account=singleAccount($('jsonText').value);
    const issue=unavailable || (!items.length?'apiSites':items.some(c=>!c.rt || !c.json)?'apiRt':
      fields.some(f=>!f.select.value)?'apiChoose':!account?'apiAccount':'');
    $('explain').hidden=!issue || !!unavailable || issue==='apiSites' || (issue==='apiAccount' && !$('jsonText').value);
    $('explain').textContent=apiLabels[issue]||'';
    $('submitHint').hidden=!!issue || !!s.error;
    $('start').disabled=busy || !!issue || !!s.error;
    $('start').textContent=!items.length?t('actions.selectSites'):issue==='apiChoose'?t('api.start.chooseBatch'):
      issue==='apiAccount'?t('api.start.fillJson'):issue || s.error?t('api.start.check'):t('api.start.auto');
    if (!s.error) $('foot').textContent=t('api.foot.normal');
  }

  async function arm(sites) {
    const account=singleAccount($('jsonText').value);
    if (!api || busy || state.plan || !connected || $('start').disabled || $('submitHint').hidden ||
        !account || state.api.until<=Date.now() || !$('simPanel').hidden ||
        fields.length!==sites.length || fields.some(f=>!f.select.value)) return;
    const bindings=fields.map(({key,select})=>({key,batch:select.value}));
    const authId=state.api.id;
    editor.conceal();
    const armed=await send('apiArm',{sites,account,confirmed:true,authId,bindings});
    if (armed || state.api?.id!==authId || state.plan?.route==='api') editor.release();
  }
  function checkClock() {
    if (api && !state?.plan && connected && !state.api?.renewAt && state.api?.until<=Date.now()) {
      configure();
      report('apiAuth');
    }
  }
  return {update,arm,conceal,checkClock,isApi:()=>api};
}
