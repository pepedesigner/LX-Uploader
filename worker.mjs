import { HOME, getChannels, bounded } from './channels.mjs';
import { handleForm } from './form.mjs';
import { selection, openings, supports } from './sites.mjs';
import { singleAccount } from './api-shared.mjs';
import { notifyApi, notifyOpenings, notifySimulation, notifyTest, notifyWeb } from './notifications.mjs';
import {ring,silence} from './sound.mjs';
import {configureApi,prepareApi,submitOnce,pollJob,clearTicket,classify,renewAccess,disableRenewal} from './api-session.mjs';

import {checkApiConnection} from './open-client.mjs';
import {t, ensureLanguage} from './i18n.mjs';

const CLOCK = 'agy-watch';
const AUTH_CLOCK = 'agy-auth-end';
const INTERVAL = 5000;
const REMINDER_INTERVAL = 5 * 60 * 1000;
const STORE = chrome.storage.session;
const TAB_URL = HOME + '/#/accounts';
const terminal = new Set(['login','denied','permission','html','format','json']);
const transient = new Set(['network','timeout','http','limit']);
let running = null;
let stopping = 0;
const apiActions = ['apiConnect','apiRefresh','apiDisconnect','apiArm','apiResume','apiCheck','apiRenewOff'];
let queue = Promise.resolve();
let timer;
let rehearsing = false;

// 持续按上次请求开始时间安排检查，不设置任务截止时间。闹钟仅用于后台被回收后恢复。
function schedule(s) {
  clearTimeout(timer);
  timer = undefined;
  if (s.phase !== 'watching' || !s.plan?.due) return;
  timer = setTimeout(() => enqueue({action:'tick'}), Math.max(0, s.plan.due - Date.now()));
}

function waitForNext(s, started) {
  const due = Math.max(started + INTERVAL, s.next || 0, Date.now() + 50);
  s.plan.due = s.plan.route==='api' ?
    Math.min(Math.max(due,s.apiDelay||0),s.api?.until || Infinity) : due;
  return save(s);
}

async function read() {
  return (await STORE.get('state')).state || {phase:'idle', channels:[], updated:0, next:0};
}

async function save(s) {
  await STORE.set({state:s});
  schedule(s);
  const tone = s.error || ['changed','failed'].includes(s.phase) ? ['!', '#ca5635'] :
    s.plan?.stage==='tracking' ? ['…','#237565'] :
    !s.plan && s.apiResult?.code==='apiComplete' ? ['OK','#107c68'] :
    !s.plan && s.apiResult ? ['!','#ca5635'] :
    s.plan?.available?.length ? ['GO', '#107c68'] :
    s.plan ? ['ON', '#237565'] : ['', '#48576c'];
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({color:tone[1]}),
    chrome.action.setBadgeText({text:tone[0]})
  ]).catch(() => {});
}

async function finish(s, phase) {
  if (s.plan?.route==='api') await clearTicket();
  if (s.plan?.webOnce) await STORE.remove('webTicket');
  delete s.plan;
  s.phase = phase;
  s.ended = Date.now();
  await save(s);
  await chrome.alarms.clear(CLOCK);
}

async function finishApi(s,code) {
  const {name,jobId,openingAt}=s.plan;
  s.apiResult={name,code,at:Date.now()};
  // 需本人验证、授权过期或暂停时，仅保留可恢复查询的任务号。
  if (jobId && !['apiComplete','apiFailed'].includes(code)) s.apiResult.jobId=jobId;
  await finish(s,'idle');
  if (code!=='apiStopped') void notifyApi(code,name,openingAt);
}

async function cancelPlan(s) {
  if (s.plan?.route==='api' && s.plan.stage!=='waiting') return finishApi(s,'apiStopped');
  await finish(s,'stopped');
}

// submitOnce 在站点和批次复核通过后仅调用一次此回调。GET 重试和查询进度不触发提醒。
async function saveApiPosting(s,signal) {
  const plan=s.plan;
  plan.openingAt=Date.now();
  await save(s);
  void notifyOpenings([plan.name],signal,{route:'api',detectedAt:plan.openingAt});
}

async function progressApi(s,signal,started,site) {
  const p=s.plan;
  let code;
  try {
    if (signal.aborted) return cancelPlan(s);
    if (!s.api || s.api.until<=Date.now()) throw new Error('apiAuth');
    code=site ? await submitOnce(s,site,signal,state=>saveApiPosting(state,signal)) : await pollJob(s,signal);
    delete p.retry;
  } catch (error) {
    if (signal.aborted) return cancelPlan(s);
    code=await classify(s,error);
    // 仅 GET 可重试。复核时中断须重读站点，确认缺口仍存在。
    if (p.stage!=='posting' && ['apiLimit','apiNetwork'].includes(code)) {
      if (p.stage==='waiting') p.available=[];
      p.retry=code;
      return waitForNext(s,started);
    }
  }
  if (code==='apiTracking') {
    if (signal.aborted) return cancelPlan(s);
    return waitForNext(s,started);
  }
  return finishApi(s,code);
}

async function scheduleAuth(s) {
  if (!s.api) return chrome.alarms.clear(AUTH_CLOCK);
  const when=Math.min(s.api.renewAt||Infinity,s.api.until);
  await chrome.alarms.create(AUTH_CLOCK,{when});
}

async function apiCommand(s,m,signal) {
  if (m.action==='apiRenewOff') {
    await disableRenewal(s);
    await scheduleAuth(s);
    return save(s);
  }
  if (s.plan) return 'apiBusy';
  let error;
  try {
    if (m.action==='apiCheck') {
      if (s.apiDelay>Date.now()) return 'apiLimit';
      if (Object.keys(m).length!==1 || s.api) return 'apiBusy';
      return await checkApiConnection(signal);
    }
    if (m.action==='apiArm') error=await prepareApi(s,m,signal);
    else if (m.action==='apiResume') {
      // 继续已受理任务，仅允许后台保存的那一个任务号。
      if (!s.api || s.api.until<=Date.now()) return 'apiAuth';
      if (!s.apiResult?.jobId || m.at!==s.apiResult.at) return 'apiMissing';
      const {name,jobId}=s.apiResult;
      s.plan={route:'api',stage:'tracking',jobId,name,authId:s.api.id,sites:s.picks||[],
        started:Date.now(),available:[],mode:'json',format:'rt'};
      s.phase='watching';
      delete s.apiResult;
      delete s.error;
      if (s.apiDelay>Date.now()) s.plan.due=s.apiDelay;
    } else error=await configureApi(s,m,signal);
  } catch (e) { error=await classify(s,e); }
  if (['apiConnect','apiDisconnect','apiRefresh'].includes(m.action)) await scheduleAuth(s);
  if (s.plan) {
    await chrome.alarms.create(CLOCK,{periodInMinutes:0.5});
    await save(s);
    return scan(s,signal);
  }
  await save(s);
  return error;
}

// 检查页面加载状态，不假定创建标签后应用已经挂载。
async function openAccountTab(signal) {
  const tab = await chrome.tabs.create({url:TAB_URL, active:true});
  const until = Date.now() + 18000;
  while (!signal.aborted && Date.now() < until) {
    const current = await chrome.tabs.get(tab.id);
    if (current.status === 'complete' && current.url?.startsWith(HOME + '/')) return tab.id;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('page');
}

// 打开新标签会关闭工具栏弹窗。演示由后台独立完成，不占用定时监测队列或复用正式表单。
async function rehearse(m) {
  if (rehearsing) return 'busy';
  if (Object.keys(m).length !== 2 || !Array.isArray(m.keys) || !m.keys.length ||
      m.keys.length > 200 || new Set(m.keys).size !== m.keys.length) return 'changed';
  rehearsing = true;
  const saveResult = (status,name='') => STORE.set({rehearsal:{status,name,at:Date.now()}});
  try {
    await ensureLanguage();
    const s = await read();
    const keys = new Set(m.keys);
    const candidates = channels => channels.filter(c=>c.json && c.rt && keys.has(c.key));
    let sites = candidates(s.channels);
    if (s.error || sites.length !== keys.size || !selection(s.channels,sites)) return 'changed';
    const controller = new AbortController();
    // 开着弹窗等了一段时间再点演示时，先更新一次缺口。正式监测中直接使用当前轮快照。
    if (!s.plan && Date.now()-s.updated >= INTERVAL) {
      if (s.next > Date.now() || s.retryAfter > Date.now()) return 'busy';
      const fresh = (await getChannels(controller.signal)).channels;
      if (!selection(fresh,sites)) return 'changed';
      sites = candidates(fresh);
      if (sites.length !== keys.size) return 'changed';
    }
    const {first} = openings(sites,{sites});
    // 都已满时选另一个 RT 站展示下拉切换，绝不修改网站的名额或可提交状态。
    const site = sites.find(c=>c.key === first?.key) || sites.find((c,i)=>i>0 && c.rt) ||
      sites.find(c=>c.rt) || sites[0];
    await saveResult('opening',site.name);
    const tabId = await openAccountTab(controller.signal);
    const [result] = await bounded(chrome.scripting.executeScript({
      target:{tabId},world:'ISOLATED',func:handleForm,
      args:[{phase:'rehearse',mode:'json',name:site.name,rt:site.rt,simulatedGap:!first,demoText:{
        filled:t('siteDemo.filled'),simulated:t('siteDemo.simulated'),
        gapSimulated:t('siteDemo.gapSimulated'),gapDetected:t('siteDemo.gapDetected'),
        single:t('siteDemo.singleJson'),note:t('siteDemo.note')
      }}]
    }),controller.signal,74000);
    const phase = result?.result;
    const status = ['simulated','product','page','form','options','station','jsonMethod','jsonField','submitButton','occupied'].includes(phase) ? phase : 'failed';
    await saveResult(status,site.name);
    if (status !== 'simulated') return status;
    await notifySimulation();
  } catch {
    await saveResult('failed').catch(()=>{});
    return 'failed';
  } finally { rehearsing=false; }
}

async function requestOptions(s, signal) {
  if (s.next > Date.now()) return false;
  try {
    const data = await getChannels(signal);
    s.channels = data.channels;
    s.connection = data.connection;
    s.updated = Date.now();
    s.next = s.errors = s.retryAfter = 0;
    delete s.error;
    return true;
  } catch (err) {
    if (signal.aborted) return false;
    s.errors = (s.errors || 0) + 1;
    s.error = terminal.has(err.message) || transient.has(err.message) ? err.message : 'failed';
    s.connection = err.connection || null;
    s.channels = [];
    s.updated = 0;
    const delay = Number.isFinite(err.delay) ? err.delay : 0;
    // 服务端指定的等待时间不能被手动刷新绕过。普通连接失败允许立即重试。
    s.retryAfter = delay > 0 ? Date.now() + delay : 0;
    const backoff = INTERVAL * 2 ** Math.min(s.errors - 1, 4);
    s.next = s.retryAfter || (transient.has(s.error) ? Date.now() + backoff : 0);
    return false;
  }
}

// 同一站点再次开放时，只复用本轮由插件打开且仍匹配的原文档。
async function resumeForm(ref, site, signal) {
  if (!ref) return false;
  const {tabId, documentId} = ref;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (signal.aborted || tab.discarded || tab.frozen || tab.status !== 'complete' ||
        !tab.url?.startsWith(HOME + '/') || tab.pendingUrl) return false;
    const [result] = await bounded(chrome.scripting.executeScript({
      target:{tabId,documentIds:[documentId]}, func:handleForm,
      args:[{phase:'locate',mode:'json',name:site.name}]
    }),signal,2500);
    if (signal.aborted || result?.documentId !== documentId || result?.result !== 'jsonReady') return false;
    const active = await chrome.tabs.update(tabId,{active:true});
    try { await chrome.windows.update(active.windowId,{focused:true}); } catch {}
    return true;
  } catch { return false; }
}

async function openJson(s, site, signal) {
  const tabs = s.plan.tabs;
  const previous = tabs.find(t => t.key === site.key);
  if (await resumeForm(previous,site,signal)) return 'jsonReady';
  if (signal.aborted) return 'stopped';
  s.plan.tabs = tabs.filter(t => t.key !== site.key);
  const tabId = await openAccountTab(signal);
  if (signal.aborted) return 'stopped';
  const [opened] = await bounded(chrome.scripting.executeScript({
    target:{tabId},func:handleForm,args:[{phase:'prepare',mode:'json',name:site.name}]
  }),signal,70000);
  if (opened?.result !== 'jsonReady') return 'review';
  if (opened.documentId) s.plan.tabs.push({key:site.key,tabId,documentId:opened.documentId});
  return 'jsonReady';
}

// 授权与只打开表单的监测相互独立。弹窗关闭后，只有本轮确认过的任务可以取走这份账号。
async function armWeb(s,m,signal) {
  const previous=s.plan;
  if (signal.aborted || s.error || previous && (previous.route==='api' || previous.webOnce ||
      previous.started!==m.started || s.phase!=='watching')) return 'busy';
  const fields=previous ? 5 : 4;
  if (Object.keys(m).length!==fields || m.confirmed!==true) return 'webConsent';
  const sites=selection(s.channels,m.sites);
  if (!sites || previous && JSON.stringify(sites)!==JSON.stringify(previous.sites)) return 'changed';
  if (sites.some(site=>!supports(s.channels.find(c=>c.key===site.key),'rt'))) return 'apiRt';
  const account=singleAccount(m.account);
  if (!account) return 'apiAccount';
  const id=crypto.randomUUID();
  const name=sites.length===1 ? sites[0].name : t('plan.multiSites',{count:sites.length});
  s.plan={sites,name,mode:'json',format:'rt',started:Date.now(),available:[],tabs:[],
    webOnce:'waiting',webId:id};
  s.picks=sites;
  s.phase='watching';
  delete s.ended;
  delete s.lastEvent;
  delete s.apiResult;
  delete s.webResult;
  await chrome.alarms.create(CLOCK,{periodInMinutes:0.5});
  // 同一次会话写入，避免生成没有任务归属的暂存。state 不包含账号或令牌。
  await STORE.set({state:s,webTicket:{id,account}});
  return scan(s,signal);
}

function webOutcome(s,code) {
  const name=s.lastEvent?.name || s.plan.name;
  s.webResult={name,at:Date.now(),code};
  delete s.plan.webOnce;
  delete s.plan.webId;
  if (s.lastEvent) s.lastEvent.phase=code;
  void notifyWeb(code,name,s.lastEvent?.at);
}

async function runWebOnce(s,site,signal) {
  const p=s.plan;
  let code='webReview';
  try {
    // 永不向已存在的工作台、演示标签或复用表单传入账号。
    const prepared=await openJson(s,site,signal);
    const ref=p.tabs.find(t=>t.key===site.key);
    p.tabs=[];
    if (prepared!=='jsonReady' || !ref?.documentId || signal.aborted) return;
    const tab=await chrome.tabs.get(ref.tabId);
    if (tab.pendingUrl || tab.url!==TAB_URL || tab.discarded || tab.frozen || tab.status!=='complete') return;
    const {webTicket}=await STORE.get('webTicket');
    const account=singleAccount(webTicket?.account);
    if (!p.webId || webTicket?.id!==p.webId || !account || signal.aborted) return;
    // 点击前先持久标记已消费，销毁暂存。后台重启、超时或回包丢失均不得重发。
    p.webOnce='posting';
    await save(s);
    await STORE.remove('webTicket');
    if (signal.aborted) return;
    code='webUnknown';
    const [result]=await bounded(chrome.scripting.executeScript({
      target:{tabId:ref.tabId,documentIds:[ref.documentId]},world:'ISOLATED',func:handleForm,
      args:[{phase:'webOnce',mode:'json',name:site.name,account,confirmed:true}]
    }),signal,16500);
    const allowed=['webClicked','webAccepted','webSuccess','webFailed','webReview'];
    if (result?.documentId===ref.documentId && allowed.includes(result.result)) code=result.result;
  } catch {
    // 不把页面或脚本异常的详细内容写入监测记录。
  } finally {
    await STORE.remove('webTicket');
    if (!signal.aborted || code!=='webReview') webOutcome(s,code);
  }
}

// 只在站点请求成功后推进提醒时间。各站单独计时，休眠后不补发错过的多轮提醒。
// 计时只控制通知，打开表单与单次提交仍然只看本轮新开放的站点。
function gapNotices(plan,previous,now) {
  const times=new Map(plan.gapTimes || []);
  const active=new Set(plan.available);
  const fresh=[], ongoing=[], keep=[];
  for (const {key,name} of plan.sites) {
    if (!active.has(key)) continue;
    const last=times.get(key);
    const first=!previous.has(key);
    const reset=first || !Number.isFinite(last) || last>now;
    const due=!reset && now-last>=REMINDER_INTERVAL;
    if (first) fresh.push(name);
    if (due) ongoing.push(name);
    keep.push([key,reset || due ? now : last]);
  }
  plan.gapTimes=keep;
  return {fresh,ongoing};
}

async function scan(s, signal) {
  // 服务进程上次在打开页面期间被回收时，保留已记录的缺口，避免重复打开。
  if (s.plan?.webOnce && (s.phase==='opening' || s.plan.webOnce!=='waiting')) {
    await STORE.remove('webTicket');
    webOutcome(s,s.plan.webOnce==='posting'?'webUnknown':'webReview');
    s.phase='watching';
    return waitForNext(s,Date.now());
  }
  if (s.phase === 'opening' && s.plan) {
    s.phase = 'watching';
    if (s.lastEvent) s.lastEvent.phase = 'review';
  }
  const started = Date.now();
  const api=s.plan?.route==='api';
  if (api && s.plan.stage==='posting') return finishApi(s,'apiUncertain');
  if (api && (!s.api || s.api.until<=started)) {
    return finishApi(s,await classify(s,new Error('apiAuth')));
  }
  if (s.plan?.due > started) return schedule(s);
  if (api && s.plan.stage==='tracking') return progressApi(s,signal,started);
  if (api && s.plan.stage!=='waiting') return finishApi(s,'apiUncertain');
  const ok = await requestOptions(s, signal);
  if (signal.aborted) {
    if (s.plan) await finish(s,'stopped');
    return;
  }
  if (!s.plan) {
    if (ok && terminal.has(s.phase)) s.phase = 'idle';
    return save(s);
  }
  if (!ok) {
    if (!transient.has(s.error)) return finish(s, s.error);
    return waitForNext(s, started);
  }
  const {first,available,found,compatible} = openings(s.channels,s.plan);
  const previous = new Set(s.plan.available);
  s.plan.available = available;
  s.plan.compatible = compatible;
  s.plan.found = found;
  if (api) return first ? progressApi(s,signal,started,first) : waitForNext(s,started);
  const now=Date.now();
  const {fresh,ongoing}=gapNotices(s.plan,previous,now);
  if (!first) {
    await waitForNext(s,started);
    if (ongoing.length && !signal.aborted) void notifyOpenings([],signal,{ongoing});
    return;
  }

  // 弹窗之前就保存本次所有可用站点。一次检查最多唤起一张表。
  s.lastEvent = {name:first.name,at:now,phase:'opening'};
  s.phase = 'opening';
  await save(s);
  // 发现时立即通知，不等工作台加载或返回结果。同一轮只发一条缺口提醒。
  const automatic=s.plan.webOnce==='waiting';
  void notifyOpenings(fresh,signal,automatic?{route:'web',detectedAt:now,ongoing}:{ongoing});
  if (automatic) {
    await runWebOnce(s,first,signal);
    if (signal.aborted) return finish(s,'stopped');
    s.phase='watching';
    return waitForNext(s,started);
  }
  try {
    if (!signal.aborted) s.lastEvent.phase = await openJson(s,first,signal);
  } catch {
    s.lastEvent.phase = 'review';
  }
  if (signal.aborted) return finish(s,'stopped');
  s.phase = 'watching';
  return waitForNext(s,started);
}

async function dispatch(m, signal) {
  await ensureLanguage();
  const s = await read();
  const skipRenewal=['stop','apiDisconnect','apiConnect','apiCheck','apiRenewOff'].includes(m.action);
  if (!skipRenewal && s.api?.renewAt<=Date.now() && s.plan?.stage!=='posting') {
    try {
      await renewAccess(s,signal);
    } catch (error) {
      if (signal.aborted) {
        await disableRenewal(s);
      } else {
        const code=await classify(s,error);
        await classify(s,new Error('apiAuth'));
        s.renewIssue=code;
        await scheduleAuth(s);
        if (s.plan?.route==='api') return finishApi(s,code);
        void notifyApi('apiAuth',t('plan.autoRenew'));
      }
    }
    await save(s);
    await scheduleAuth(s);
  }
  if (s.plan?.route!=='api' && s.api && s.api.until<=Date.now()) {
    await classify(s,new Error('apiAuth'));
    await save(s);
  }
  if (m.action==='authEnd') {
    if (s.api && s.api.until>Date.now()) return scheduleAuth(s);
    if (s.plan?.route==='api') return scan(s,signal);
    return;
  }
  if (apiActions.includes(m.action)) return apiCommand(s,m,signal);
  if (m.action==='webArm') return armWeb(s,m,signal);
  if (m.action === 'stop') {
    if (s.plan) await cancelPlan(s);
    return;
  }
  if (m.action === 'tick' && !s.plan) {
    await chrome.alarms.clear(CLOCK);
    return;
  }
  if (m.action === 'arm') {
    if (s.plan || s.error) return 'busy';
    if (m.mode !== 'json' || (m.format !== undefined && !['rt','otherJson'].includes(m.format))) return 'jsonMethod';
    const sites = selection(s.channels,m.sites);
    if (!sites) return 'changed';
    const name = sites.length === 1 ? sites[0].name : t('plan.multiSites',{count:sites.length});
    delete s.apiResult;
    delete s.webResult;
    s.plan = {sites,name,mode:'json',started:Date.now(),available:[],tabs:[]};
    if (m.format) s.plan.format = m.format;
    s.picks = sites;
    s.phase = 'watching';
    delete s.ended;
    delete s.lastEvent;
    await chrome.alarms.create(CLOCK,{periodInMinutes:0.5});
    await save(s);
  }
  if (m.action === 'reset' && !s.plan) {
    s.phase = 'idle';
    delete s.ended;
    delete s.lastEvent;
    return save(s);
  }
  if (m.action === 'restore') {
    if (s.api?.until>Date.now()) await scheduleAuth(s);
    if (!s.plan) {
      await chrome.alarms.clear(CLOCK);
      await save(s);
      return;
    }
    await chrome.alarms.create(CLOCK, {periodInMinutes:0.5});
  }
  if (m.action === 'view' && !s.plan && Date.now() - s.updated < INTERVAL) return;
  if (m.action === 'refresh' || (m.action === 'view' && !s.plan)) {
    if (s.retryAfter > Date.now()) return;
    if (s.error) {
      s.next = 0;
      if (s.plan && s.phase === 'watching') s.plan.due = 0;
    }
  }
  if (m.action === 'recheck' && (s.plan || !transient.has(s.error) || Date.now() < s.next)) return;
  await scan(s, signal);
}

// 将弹窗和定时器的请求排队。停止按钮还能中断当前的网络读取。
function enqueue(m) {
  if (m.action === 'stop') { stopping++; running?.abort(); }
  const run = queue.then(async () => {
    if (stopping && !['stop','authEnd'].includes(m.action)) return 'busy';
    running = new AbortController();
    try {
      return await dispatch(m, running.signal);
    } catch {
      const s = await read();
      if (s.plan?.route==='api' && s.plan.stage!=='waiting') await finishApi(s,'apiUncertain');
      else {
        if (m.action==='apiArm') await clearTicket();
        await finish(s, 'failed');
      }
      return 'failed';
    } finally {
      if (m.action==='stop') stopping--;
      running = null;
    }
  });
  queue = run.catch(() => {});
  return run;
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false;
  if (m?.action==='testNotice' && Object.keys(m).length===1) {
    notifyTest().then(status=>reply({status}),()=>reply({status:'failed'}));
    return true;
  }
  if (m?.action === 'demoSound' && Object.keys(m).length===1) {
    void ring();
    reply({});
    return false;
  }
  if (m?.action === 'rehearse') {
    rehearse(m).then(error=>reply({error}),()=>reply({error:'failed'}));
    return true;
  }
  if (!['arm','webArm','stop','reset','refresh','view','recheck',...apiActions].includes(m?.action)) return false;
  enqueue(m).then(error => reply({error}), () => reply({error:'failed'}));
  return true;
});
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === CLOCK) enqueue({action:'tick'});
  if (a.name === AUTH_CLOCK) enqueue({action:'authEnd'});
});
chrome.runtime.onStartup.addListener(() => { enqueue({action:'restore'}); });
chrome.runtime.onInstalled.addListener(() => { enqueue({action:'restore'}); });
chrome.storage.onChanged?.addListener((changes,area)=>{
  if (area==='local' && changes.soundEnabled?.newValue===false) void silence();
});
chrome.permissions?.onRemoved?.addListener(change=>{
  if (change.permissions?.includes('notifications')) void silence();
});
