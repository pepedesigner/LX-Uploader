import {singleAccount,batchKey,apiLabels,denialCode} from './api-shared.mjs';
import {canBind} from './catalogue.mjs';
import {authToken,getCatalogue,createJob,getJob} from './open-client.mjs';
import {selection} from './sites.mjs';
import {t} from './i18n.mjs';

const permissionKey='apiSessionKey';
const ticketKey='apiSingleTicket';
const fail=code=>{throw new Error(code);};
const session=()=>chrome.storage.session;
const read=async key=>(await session().get(key))[key];
const remove=async key=>session().remove(key);
export const clearTicket=()=>remove(ticketKey);
const checkSignal=signal=>{if (signal.aborted) fail('aborted');};
const active=s=>s.api && Date.now()<s.api.until;
function available(s) {
  if (!active(s)) fail('apiAuth');
  if (s.api.stale) fail('apiStale');
  if (!s.api.canCreate) fail('apiQuota');
  if (!s.api.batches.length) fail('apiBatch');
}
async function sessionAccess(s) {
  const auth=await read(permissionKey);
  if (!active(s) || !auth?.token || auth.id!==s.api.id) fail('apiAuth');
  return auth;
}
const access=async s=>(await sessionAccess(s)).token;

// 令牌通常有效 1 小时。预留两分钟，短期令牌按实际有效期缩短提前量。
function nextRenewal(until) {
  const span=until-Date.now();
  if (span<60000) return 0;
  return until-Math.min(120000,Math.floor(span/10));
}

export async function disableRenewal(s) {
  if (!s.api?.renewAt) return;
  const saved=await read(permissionKey);
  if (saved && saved.id===s.api.id) {
    await session().set({[permissionKey]:{id:saved.id,token:saved.token}});
  }
  delete s.api.renewAt;
  delete s.api.renewRetry;
}

// 只允许显式勾选并成功取得批次的同一账户续期，不改变任务身份或重发任务。
export async function renewAccess(s,signal) {
  if (!s.api?.renewAt || s.api.renewAt>Date.now()) return;
  if (s.apiDelay>Date.now()) {
    s.api.renewAt=s.apiDelay;
    return;
  }
  const auth=await read(permissionKey);
  if (auth?.id!==s.api.id || !auth?.login || s.api.blocked) fail('apiAuth');
  checkSignal(signal);
  // 发出请求前先移除续期凭据。进程中断不会导致同一轮密码请求被自动重放。
  await disableRenewal(s);
  checkSignal(signal);
  let result;
  try { result=await authToken(auth.login,signal); }
  catch (error) {
    // 单次短暂断网允许一次延时恢复，拒绝、密码错误和限流均不重试登录。
    if (!signal.aborted && error.message==='apiNetwork' && !auth.retried && s.api.until>Date.now()+30000) {
      await session().set({[permissionKey]:{...auth,retried:true}});
      s.api.renewRetry=true;
      s.api.renewAt=Date.now()+30000;
      return;
    }
    throw error;
  }
  checkSignal(signal);
  const until=Date.now()+result.seconds*1000, renewAt=nextRenewal(until);
  const record={id:auth.id,token:result.token};
  if (renewAt) record.login=auth.login;
  await session().set({[permissionKey]:record});
  s.api.until=until;
  if (renewAt) s.api.renewAt=renewAt;
  delete s.apiDelay;
}

export async function classify(s,error) {
  const code=Object.hasOwn(apiLabels,error.message)?error.message:'apiNetwork';
  if (code==='apiDenied') {
    const blocked=denialCode(error);
    await disableRenewal(s);
    if (s.api && error.stage==='Options') {
      Object.assign(s.api,{blocked,stale:true,canCreate:false,batches:[]});
    }
    return blocked;
  }
  if (code==='apiAuth') {
    await remove(permissionKey);
    delete s.api;
  }
  if (code==='apiLimit') s.apiDelay=Date.now()+Math.max(1000,Number(error.delay)||60000);
  return code;
}

export async function configureApi(s,m,signal) {
  if (s.plan) return 'apiBusy';
  if (m.action==='apiDisconnect') {
    await remove([permissionKey,ticketKey]);
    delete s.api;
    delete s.renewIssue;
    if (s.apiResult?.jobId) delete s.apiResult.jobId;
    return;
  }
  if (s.apiDelay>Date.now()) return 'apiLimit';
  let token,until,id,login,renewAt;
  if (m.action==='apiConnect') {
    const auth=m.auth;
    if (auth?.type==='token') {
      token=auth.token?.trim();
      if (typeof token!=='string' || !/^[\x21-\x7e]{1,16384}$/.test(token)) return 'apiAuth';
      until=Date.now()+3600*1000;
    } else if (auth?.type==='login' && typeof auth.username==='string' && auth.username.trim() &&
               typeof auth.password==='string' && auth.password.length) {
      const response=await authToken({username:auth.username.trim(),password:auth.password},signal);
      token=response.token;
      until=Date.now()+response.seconds*1000;
      if (auth.autoRenew===true) {
        renewAt=nextRenewal(until);
        if (renewAt) login={username:auth.username.trim(),password:auth.password};
      }
    } else return 'apiAuth';
    id=crypto.randomUUID();
  } else {
    ({token,login}=await sessionAccess(s));
    ({id,until,renewAt}=s.api);
  }
  checkSignal(signal);
  let catalogue;
  try {
    catalogue=await getCatalogue(token,signal);
  } catch (error) {
    // 换令牌成功但批次被拒，保留本次签发的短期授权供手动刷新，避免重复提交密码。
    if (error.message==='apiDenied' && m.action==='apiConnect' && m.auth.type==='login' &&
        !signal.aborted && Date.now()<until) {
      await session().set({[permissionKey]:{id,token}});
      s.api={id,until,stale:true,canCreate:false,batches:[]};
    }
    throw error;
  }
  checkSignal(signal);
  if (m.action==='apiConnect') {
    const record={id,token};
    if (login && renewAt) record.login=login;
    await session().set({[permissionKey]:record});
  }
  s.api={id,until,...catalogue};
  if (login && renewAt) s.api.renewAt=renewAt;
  delete s.apiDelay;
  delete s.renewIssue;
}

export async function prepareApi(s,m,signal) {
  if (s.plan || s.error || s.apiDelay>Date.now()) return s.apiDelay>Date.now()?'apiLimit':'apiBusy';
  available(s);
  if (s.api.id!==m.authId || m.confirmed!==true) return 'apiMissing';
  const account=singleAccount(m.account);
  if (!account) return 'apiAccount';
  const sites=selection(s.channels,m.sites);
  if (!sites || !Array.isArray(m.bindings) || sites.length!==m.bindings.length) return 'apiBatch';
  const targets=[];
  for (const site of sites) {
    const channel=s.channels.find(c=>c.key===site.key);
    const entry=m.bindings.find(v=>v?.key===site.key);
    const batch=s.api.batches.find(b=>batchKey(b)===entry?.batch);
    if (!channel?.json || !canBind(channel,batch)) return 'apiBatch';
    targets.push({key:site.key,batch:batchKey(batch)});
  }
  const auth=await sessionAccess(s);
  checkSignal(signal);
  // 接受确认后立即作废旧确认号。另一个旧弹窗和重复消息都不能重放。
  const id=crypto.randomUUID(), authId=crypto.randomUUID();
  await session().set({[ticketKey]:{id,account},[permissionKey]:{...auth,id:authId}});
  s.api.id=authId;
  s.plan={route:'api',stage:'waiting',sites,targets,id,authId:s.api.id,mode:'json',format:'rt',
    started:Date.now(),available:[],name:t('plan.multiSites',{count:sites.length})};
  s.picks=sites;
  s.phase='watching';
  delete s.ended;
  delete s.lastEvent;
  delete s.apiResult;
}

function outcome(s,job) {
  s.plan.jobId=job.jobId;
  s.plan.stage='tracking';
  s.plan.lastState=job.state==='finalizing'?'finalizing':'accepted';
  if (job.state==='completed') return 'apiComplete';
  if (['verification_required','awaiting_verification','waiting_for_verification','requires_action','waiting_for_credentials','needs_credentials'].includes(job.state)) return 'apiReview';
  if (['failed','rejected','cancelled','canceled','expired','error','terminated'].includes(job.state)) return 'apiFailed';
  return job.verify?'apiReview':'apiTracking';
}

// 在正式请求前重新核对站点、模板版本和批次。保存已尝试状态后，即使扩展被回收也不会再次发出 POST。
export async function submitOnce(s,site,signal,save) {
  const p=s.plan;
  if (p.stage!=='waiting' || p.authId!==s.api?.id || !active(s)) fail('apiAuth');
  const channel=s.channels.find(c=>c.key===site.key && c.name===site.name);
  const chosen=p.targets.find(v=>v.key===site.key)?.batch;
  if (!channel?.open || !channel.rt || !chosen) fail('apiBatch');
  const token=await access(s);
  checkSignal(signal);
  const fresh=await getCatalogue(token,signal);
  checkSignal(signal);
  const previous=s.api.batches.find(b=>batchKey(b)===chosen);
  s.api={...s.api,...fresh};
  available(s);
  const batch=fresh.batches.find(b=>batchKey(b)===chosen);
  if (!previous || !canBind(channel,batch) || previous.label!==batch.label ||
      previous.channelKey!==batch.channelKey || previous.channelName!==batch.channelName) fail('apiBatch');
  const one=await read(ticketKey);
  const account=singleAccount(one?.account);
  if (!account || one.id!==p.id) fail('apiMissing');
  checkSignal(signal);
  p.stage='posting';
  p.name=site.name;
  delete p.due;
  await save(s);
  await clearTicket();
  checkSignal(signal);
  if (!active(s)) fail('apiAuth');
  try {
    return outcome(s,await createJob(token,batch,account,p.id,signal));
  } catch (error) {
    if (['apiRequest','apiConflict','apiAuth','apiDenied','apiLimit'].includes(error.message)) throw error;
    return 'apiUncertain';
  }
}

export async function pollJob(s,signal) {
  if (s.plan.stage!=='tracking' || !s.plan.jobId || s.plan.authId!==s.api?.id) fail('apiUncertain');
  const token=await access(s);
  checkSignal(signal);
  const job=await getJob(token,s.plan.jobId,signal);
  if (job.jobId!==s.plan.jobId) fail('apiUncertain');
  return outcome(s,job);
}
