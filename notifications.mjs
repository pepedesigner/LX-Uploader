import {ring,soundEnabled} from './sound.mjs';
import {t, ensureLanguage} from './i18n.mjs';

// 桌面通知使用 Chrome 的可选权限。声音只保存一个本地开关。
const permission = {permissions:['notifications']};

export async function notificationState() {
  try {
    if (!await chrome.permissions.contains(permission)) return 'off';
    return await chrome.notifications.getPermissionLevel() === 'granted' ? 'on' : 'blocked';
  } catch { return 'unavailable'; }
}

export async function bindDesktopSwitch(input, hint, sound) {
  let busy = false;
  const refresh = async (reason = '') => {
    const state = await notificationState();
    input.checked = state === 'on' || state === 'blocked';
    input.disabled = busy || state === 'unavailable';
    if (sound) {
      sound.checked = state === 'on' && await soundEnabled();
      sound.disabled = busy || state !== 'on';
    }
    hint.textContent = state === 'blocked' ? t('notice.blockedHint') :
      state === 'unavailable' ? t('notice.unavailableHint') : reason;
    hint.hidden = !hint.textContent;
  };
  sound?.addEventListener('change',async()=>{
    if (sound.disabled) return;
    sound.disabled=true;
    try {
      await chrome.storage.local.set({soundEnabled:sound.checked});
      await refresh();
    } catch {await refresh(t('notice.saveSoundFailed'));}
  });
  input.addEventListener('change',async () => {
    if (busy) return;
    busy = input.disabled = true;
    const enable = input.checked;
    let reason = '';
    try {
      // request 必须在用户操作中调用。
      const ok = enable ? await chrome.permissions.request(permission) : await chrome.permissions.remove(permission);
      if (!ok) reason = enable ? t('notice.noPermissionEnable') : t('notice.disableFailed');
    } catch { reason = t('notice.changeFailed'); }
    busy = false;
    await refresh(reason);
  });
  const changed = change => {
    if (!busy && change.permissions?.includes('notifications')) void refresh();
  };
  chrome.permissions?.onAdded?.addListener(changed);
  chrome.permissions?.onRemoved?.addListener(changed);
  await refresh();
}

async function playAlert() {
  // 系统横幅和提示音相互独立。后台重新检查声音开关和通知权限。
  try {
    if (!chrome.storage?.local) return;
    if (typeof document==='undefined') await ring();
    else await chrome.runtime.sendMessage({action:'demoSound'});
  } catch {}
}

let noticeSequence=0;
async function deliver(id,title,message,{signal,detectedAt,replyTo}={}) {
  const at=detectedAt ?? Date.now();
  const sequence=++noticeSequence;
  let status=await notificationState();
  if (signal?.aborted) return 'cancelled';
  const notice={at};
  if (status==='on') {
    // 同一次录入的两条横幅只在发现缺口时响铃。单独的接口授权或验证提醒保持原有提示音。
    if (replyTo===undefined) void playAlert();
    try {
      await chrome.notifications.create(id,{
        type:'basic',iconUrl:chrome.runtime.getURL('icon128.png'),title,message,
        silent:true,requireInteraction:true
      });
      status='sent';
    } catch {status='failed';}
    // 只有同轮缺口开启过提示音时，才让结果横幅沿用那次播放反馈。
    try {
      if (detectedAt!==undefined && await soundEnabled()) notice.soundAt=detectedAt;
      if (replyTo!==undefined && (await chrome.storage.session.get('lastNotice')).lastNotice?.soundAt===replyTo) {
        notice.soundAt=replyTo;
      }
    } catch {}
  }
  // sent 仅表示 Chrome 接受请求。只保留最近一次状态，不保存正文或错误原文。
  if (sequence===noticeSequence) {
    try {await chrome.storage.session.set({lastNotice:{...notice,status}});} catch {}
  }
  return status;
}

function brand(title) {
  return t('notify.brandPrefix',{title});
}

export async function notifyTest() {
  await ensureLanguage();
  return deliver('agy-test',brand(t('notify.test.title')),t('notify.test.body'));
}

export async function notifySimulation() {
  await ensureLanguage();
  return deliver('agy-simulation',t('notify.simulation.title'),t('notify.simulation.body'));
}

function siteLabel(name) {
  return typeof name==='string' && /^[\p{L}\p{N} .·_-]+$/u.test(name) ? name.slice(0,24) : '';
}

function siteSummary(names) {
  const summary = names.slice(0,3).map(name=>siteLabel(name)||t('notify.siteFallback')).join(t('notify.summary.join'));
  return names.length > 3 ? summary+t('notify.summary.more',{count:names.length}) : summary;
}

export async function notifyOpenings(names,signal,{route,detectedAt,ongoing=[]}={}) {
  if (!names.length && !ongoing.length) return;
  await ensureLanguage();
  const reminder=ongoing.length ? t('notify.opening.ongoing.reminder',{sites:siteSummary(ongoing)}) : '';
  if (!names.length) {
    return deliver('agy-opening',brand(t('notify.opening.ongoing.title')),
      t('notify.opening.ongoing.body',{reminder}),{signal});
  }
  const next=route==='web' ? t('notify.opening.next.web',{target:siteLabel(names[0])||t('notify.opening.targetFallback')}) :
    route==='api' ? t('notify.opening.next.api') : t('notify.opening.next.plain');
  return deliver('agy-opening',brand(t('notify.opening.title')),
    t('notify.opening.body',{sites:siteSummary(names),next,reminder}),{signal,detectedAt});
}

export async function notifyWeb(code,name,replyTo) {
  await ensureLanguage();
  const titleKey = {webSuccess:'success',webAccepted:'accepted',webClicked:'clicked',
    webFailed:'failed',webReview:'review'}[code] || 'unknown';
  const title = t('notify.web.title.'+titleKey);
  const message = code==='webSuccess' ? t('notify.web.body.success') :
      code==='webReview' ? t('notify.web.body.review') :
      t('notify.web.body.default');
  const site = siteLabel(name);
  return deliver('agy-web',brand(title),(site?site+' · ':'')+message,{replyTo});
}

export async function notifyApi(code,name,replyTo) {
  await ensureLanguage();
  const titleKey = {apiComplete:'complete',apiReview:'review',apiUncertain:'uncertain',
    apiAuth:'auth',apiFailed:'failed'}[code] || 'default';
  const title = t('notify.api.title.'+titleKey);
  const message = code==='apiComplete' ? t('notify.api.body.complete') : t('notify.api.body.default');
  const site = siteLabel(name);
  return deliver('agy-api',brand(title),(site?site+' · ':'')+message,{replyTo});
}
