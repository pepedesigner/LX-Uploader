import { mountApiPanel } from './api-panel.mjs';
import { apiLabels,singleAccount } from './api-shared.mjs';
import { supports } from './sites.mjs';
import { mountEditor } from './json-input.mjs';
import { bindDesktopSwitch } from './notifications.mjs';
import { mountRehearsal } from './rehearsal.mjs';
import { t, hasKey, currentLang, initLanguage, saveLanguage, translateDocument, onLanguageChange } from './i18n.mjs';

const $ = id => document.getElementById(id);
await initLanguage();
translateDocument(document);
document.documentElement.lang=currentLang()==='zh'?'zh-CN':'en';
document.title=t('popup.title');

const installed=chrome.runtime.getManifest?.().version;
const outOfDate=!!installed && $('version').dataset.build!==installed;
function updateVersion() {
  if (installed) $('version').textContent=t('popup.version',{version:installed})+(outOfDate?t('popup.reloadSuffix'):'');
}
function updateLangButton() {
  const lang=currentLang();
  $('langToggle').textContent=lang==='zh'?'EN':'中文';
  $('langToggle').title=t('lang.switch');
  $('langToggle').setAttribute('aria-label',t('lang.switch'));
}
updateVersion();
updateLangButton();

const isZh=()=>currentLang()==='zh';
const clock = ms => new Date(ms).toLocaleTimeString(isZh()?'zh-CN':'en-US',{hour12:false});
let state = {phase:'idle',channels:[]};
let selected = new Map();
let initialized = false;
let editorKind = 'empty';
const isSelected = c => selected.get(c.key) === c.name;
const pickedSites = () => state.channels.filter(isSelected);
// 分页只影响显示。全选、批次校验和监测始终使用完整的站点列表。
const maxRows = 4;
let pageSize = maxRows, pageIndex = 0;
function showSitePage() {
  const pages = Math.max(1,Math.ceil(state.channels.length / pageSize));
  pageIndex = Math.min(pages-1,Math.max(0,pageIndex));
  const start = pageIndex * pageSize;
  $('sitePages').hidden = pages === 1;
  $('sitePage').textContent = (pageIndex+1) + '/' + pages;
  $('previousSites').disabled = pageIndex === 0;
  $('nextSites').disabled = pageIndex === pages-1;
  Array.from($('sites').children).forEach((row,i) => {
    row.hidden = i < start || i >= start + pageSize;
  });
  if (!$('batchList').hidden) {
    const visible = state.channels.slice(start,start+pageSize);
    const items = pickedSites();
    Array.from($('batchList').children).forEach((label,i) => {
      const slot = visible.indexOf(items[i]);
      label.hidden = slot < 0;
      label.setAttribute('data-slot',String(slot));
    });
  }
}
$('previousSites').addEventListener('click',()=>{ pageIndex--; showSitePage(); });
$('nextSites').addEventListener('click',()=>{ pageIndex++; showSitePage(); });
// 长错误提示或续期信息需要额外空间时，减少当前页行数，避免挤掉底部按钮。
if (typeof ResizeObserver !== 'undefined') {
  const main = document.querySelector('main'), header = document.querySelector('header');
  function fitSites() {
    const sites = $('sites'), first = sites.querySelector('.row:not([hidden])');
    if (!first?.offsetHeight) return;
    const room = parseFloat(getComputedStyle(document.body).maxHeight) -
      header.offsetHeight - main.offsetHeight + sites.offsetHeight - 2;
    const size = Math.max(1,Math.min(maxRows,Math.floor(room/first.offsetHeight)));
    if (!Number.isFinite(size) || size === pageSize) return;
    pageIndex = Math.floor(pageIndex * pageSize / size);
    pageSize = size;
    showSitePage();
  }
  const observer = new ResizeObserver(()=>requestAnimationFrame(fitSites));
  observer.observe(main);
  observer.observe(header);
}
let pending = false;
let apiUi;
function via(s) {
  const link = s.connection;
  if (!link) return '';
  const source = link.source === 'tab' ? t('via.source.tab') : t('via.source.background');
  const code = link.status ? ' · HTTP ' + link.status : '';
  const fallback = {noTab:t('via.reason.noTab'),tab:t('via.reason.tab'),network:t('via.reason.network')};
  return source + code + (s.error && fallback[link.reason] ? ' · ' + fallback[link.reason] : '');
}
function msgParts(code) {
  if (!code || !hasKey('msg.'+code+'.title')) return null;
  return [t('msg.'+code+'.title'),t('msg.'+code+'.desc')];
}
function msgDesc(code) {
  return code && hasKey('msg.'+code+'.desc') ? t('msg.'+code+'.desc') : t('msg.failed.desc');
}
function report(code) {
  const auth=apiUi?.isApi() && !$('apiPanel').hidden && !$('apiLogin').hidden;
  const inCard=code && code===state.api?.blocked;
  $('problem').hidden=!code || !!auth || !!inCard;
  $('authError').hidden=!code || !auth;
  const text=code ? apiLabels[code] || msgDesc(code) : '';
  $('problem').textContent=auth?'':text;
  $('authError').textContent=auth?text:'';
  $('verifySite').hidden=!(auth && code==='apiDeniedAuthChallenge');
  $('authError').className=['apiCheckOk','apiCheckReachable','apiCheckAuth'].includes(code)?'checked':'';
}
function localFormat() {
  return editorKind === 'rt' ? 'rt' : editorKind === 'object' ? 'otherJson' : null;
}
function configure() {
  const total = state.channels.length;
  const items = pickedSites();
  const count = items.length;
  const locked = !!state.plan;
  const format = localFormat();
  const matches = items.filter(c => supports(c,format));
  const invalid = editorKind === 'invalid';
  const mismatch = count && !matches.length && (format || items.every(c=>c.open));
  $('picker').hidden = !total;
  $('picked').textContent = total ? t('sites.picked',{count,total}) : '';
  $('selectAll').checked = !!total && count === total;
  $('selectAll').indeterminate = count > 0 && count < total;
  $('selectAll').disabled = locked || pending || !total;
  $('start').disabled = pending || locked || !count || !!mismatch || invalid;
  $('start').textContent = invalid ? t('actions.checkJson') : !count ? t('actions.selectSites') :
    mismatch ? t('actions.incompatibleSites') : count > 1 ? t('actions.startMulti',{count}) : t('actions.start');
  $('explain').textContent = mismatch ? t('sites.formatMismatch') :
    format && count ? t(format==='rt'?'sites.matchInfo.rt':'sites.matchInfo.other',{count:matches.length}) : '';
  $('explain').hidden = !$('explain').textContent;
  apiUi?.update(state,items,pending);
  showSitePage();
  if (outOfDate && (apiUi?.isApi() || editorKind==='rt')) {
    $('submitHint').hidden=true;
    $('start').disabled=true;
    $('start').textContent=t('actions.reloadPlugin');
    return;
  }
  if (apiUi?.isApi()) return;
  $('submitHint').hidden=true;
  $('jsonPanel').hidden=!!state.plan?.webOnce;
  $('config').hidden=!total || locked;
  if (state.plan?.webOnce) {
    $('stop').hidden=state.plan.webOnce==='posting';
    $('stop').textContent=t('actions.stopAndRevoke');
    return;
  }
  if (editorKind==='rt') {
    const valid=!!singleAccount($('jsonText').value);
    const allRt=matches.length===count;
    const canStart=!state.error && (!locked || state.phase==='watching' && count===state.plan.sites.length);
    const ready=!!count && valid && allRt && canStart;
    $('config').hidden=!total || (locked && state.phase!=='watching');
    $('submitHint').hidden=!ready;
    $('start').disabled=pending || !ready;
    $('start').textContent=!count?t('actions.selectSites'):!valid?t('actions.fillEmailRt'):!allRt?t('actions.selectRtSites'):
      !canStart?t('actions.checkSiteState'):locked?t('actions.continueAuto'):t('actions.startAuto');
    $('explain').textContent=!count || ready?'':t('sites.rtMatchCount',{count:matches.length})+
      (!valid?t('actions.rtValid'):!allRt?t('actions.rtCancel'):t('actions.refreshRetry'));
    $('explain').hidden=!$('explain').textContent;
  } else if (editorKind==='object' && !mismatch && count) {
    $('start').textContent=t('actions.startManual');
  }
}

function render(s) {
  state = s;
  const locked = !!s.plan;
  $('simNote').textContent = locked ? t('popup.simNoteLocked') : t('popup.simNoteUnlocked');
  if (s.plan) selected = new Map(s.plan.sites.map(c => [c.key,c.name]));
  else {
    if (!initialized && s.picks) selected = new Map(s.picks.map(c => [c.key,c.name]));
    if (!s.error) selected = new Map(pickedSites().map(c => [c.key,c.name]));
  }
  initialized = true;
  const rows = s.channels.map((c,i) => {
    const row = document.createElement('div');
    row.className = 'row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'site-' + i;
    input.name = 'site';
    input.checked = isSelected(c);
    input.disabled = locked;
    input.addEventListener('change', () => {
      if (input.checked) selected.set(c.key,c.name);
      else selected.delete(c.key);
      report();
      configure();
    });
    const make = (cls, value, tag='span') => {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = value;
      return el;
    };
    const detail = c.rt ? t('sites.format.rt') : c.json ? t('sites.format.other') : t('sites.format.none');
    const status = c.remaining === 0 && c.gap > 0 ? t('sites.status.noSlots') : c.gap === null ? t('sites.status.unknown') :
      c.open ? t('sites.status.open',{count:c.gap}) : c.gap === 0 ? t('sites.status.full') : t('sites.status.paused',{count:c.gap});
    const label = make('name',c.name,'label');
    label.htmlFor = input.id;
    label.title = c.name;
    row.append(input, label, make('detail', detail), make(c.open ? 'tag green' : 'tag', status));
    return row;
  });
  $('sites').replaceChildren(...rows);
  $('empty').hidden = rows.length > 0 || !!s.error;
  $('empty').textContent = s.updated ? t('sites.emptyNone') : t('sites.loading');
  $('stamp').textContent = s.updated ? t('sites.stampUpdated',{time:clock(s.updated)}) : t('sites.stampLoading');
  $('stamp').title = via(s);
  const base = msgParts(s.error) || msgParts(s.phase);
  $('diagnostic').textContent = s.error ? via(s) : '';
  $('diagnostic').hidden = !$('diagnostic').textContent;
  $('status').hidden = !locked && !base;
  const event = s.lastEvent;
  const needsCheck = locked && event?.phase === 'review';
  $('status').className = s.error || needsCheck || (!locked && base && s.phase !== 'stopped') ? 'warning' : '';
  if (s.error || !locked && base) {
    const [title,desc] = base || msgParts('failed');
    $('headline').textContent = title;
    $('note').textContent = desc;
  } else if (locked) {
    const format = s.plan.format === 'rt' ? t('popup.format.rt') : s.plan.format === 'otherJson' ? t('popup.format.other') : t('popup.format.json');
    const count = s.plan.compatible ?? s.plan.sites.filter(site =>
      s.channels.some(c=>c.key === site.key && c.name === site.name && supports(c,s.plan.format))).length;
    $('headline').textContent = s.phase === 'opening' ? t('popup.headline.opening',{name:event.name}) :
      t('popup.headline.monitoring',{total:s.plan.sites.length,matched:count,format});
    $('note').textContent = s.phase === 'opening' ? t('popup.note.locating') :
      s.plan.found === 0 ? t('popup.note.noSitesFound') :
      s.plan.found < s.plan.sites.length ? t('popup.note.someFound',{found:s.plan.found}) :
      !count ? t('popup.note.noCompatible') :
      event ? t(needsCheck ? 'popup.note.eventCheck' : 'popup.note.eventOpened',{time:clock(event.at),name:event.name}) :
      t('popup.note.default');
    if (s.plan.webOnce) {
      $('headline').textContent=s.plan.webOnce==='posting'?t('popup.headline.posting',{name:event.name}):
        s.phase==='opening'?t('popup.headline.opening',{name:event.name}):t('popup.headline.authorized',{count:s.plan.sites.length});
      $('note').textContent=s.plan.webOnce==='posting'?t('popup.note.posting'):t('popup.note.armed');
    } else if (s.webResult && !s.plan.route && s.phase!=='opening' &&
               (!event || event.phase===s.webResult.code)) {
      const r=s.webResult;
      const result=hasKey('webResult.'+r.code)?t('webResult.'+r.code):t('webResult.webUnknown');
      $('note').textContent=t('popup.webResultNote',{time:clock(r.at),name:r.name,result,resumed:t('popup.webResumed')});
      if (['webReview','webFailed','webUnknown'].includes(r.code)) $('status').className='warning';
    }
  }
  $('config').hidden = locked || !rows.length;
  $('stop').hidden = !locked;
  $('login').hidden = !s.error;
  $('retry').hidden = !s.error;
  $('dot').className = locked ? 'on' : '';
  $('foot').textContent = locked ? t('popup.footLocked') :
    s.error ? t('popup.footNotStarted') : t('popup.footIdle');
  countdown();
  configure();
  rehearsal.update();
}

function countdown() {
  const blocked = state.retryAfter > Date.now();
  $('retry').disabled = $('refresh').disabled = pending || blocked || state.phase === 'opening';
  $('retry').textContent = pending ? t('popup.connecting') : blocked ?
    t('popup.retryWait',{seconds:Math.ceil((state.retryAfter-Date.now())/1000)}) : t('popup.retryNow');
  if (!state.plan && state.error && state.next) {
    const secs = Math.ceil((state.next - Date.now())/1000);
    $('foot').textContent = (pending || secs <= 0 ? t('popup.reconnecting') : t('popup.retryIn',{seconds:secs})) + ' · ' + t('popup.footNotStarted');
    return;
  }
  if (state.phase !== 'watching' || !state.plan?.due) return;
  const secs = Math.max(0, Math.ceil((state.plan.due - Date.now()) / 1000));
  const hint = state.error || state.plan.retry ? t('popup.waitingRetry') : state.plan.stage==='tracking' ? t('popup.nextPoll') : t('popup.nextCheck');
  $('foot').textContent = (secs ? t('popup.nextTick',{hint,seconds:secs}) : t('popup.checkingNow')) + ' · ' + t('popup.interval');
}
setInterval(() => {
  apiUi?.checkClock();
  countdown();
  if ($('simPanel').hidden && !pending && !state.plan && state.error && state.next && Date.now() >= state.next) {
    send('recheck');
  }
}, 250);

async function sync() { const {state:s} = await chrome.storage.session.get('state'); if (s) render(s); }
async function send(action, data = {}) {
  report();
  pending = true;
  $('retry').disabled = $('refresh').disabled = true;
  configure();
  try {
    const reply = await chrome.runtime.sendMessage({action, ...data});
    await sync();
    report(reply?.error);
    return !!reply && !reply.error;
  } catch {
    // 连接被 Chrome 重置时不要让倒计时不断发送失效消息。
    state.next = 0;
    report('failed');
  }
  finally {
    pending = false;
    $('retry').disabled = $('refresh').disabled = state.phase === 'opening' || state.retryAfter > Date.now();
    configure();
  }
}

$('selectAll').addEventListener('change', () => {
  if (pending || state.plan) return;
  selected = new Map($('selectAll').checked ? state.channels.map(c => [c.key,c.name]) : []);
  report();
  render(state);
});
// 输入、恢复草稿和更新列表只决定按钮状态，任务仅由启动按钮发起。
const editor = await mountEditor(document,chrome.storage.session,kind => {
  editorKind = kind;
  configure();
});
apiUi=await mountApiPanel(document,{send,report,render,configure,editor});
const conceal=apiUi.conceal;
document.addEventListener('visibilitychange', () => { if (document.hidden) conceal(); });
const rehearsal=mountRehearsal(document,conceal,()=>{
  const scope = state.plan || selected.size ? pickedSites() : state.channels;
  return scope.filter(c=>supports(c,'rt'));
});
let lastNotice,lastSound;
function showNotice() {
  const status=lastNotice?.status;
  const label=hasKey('notice.'+status)?t('notice.'+status):t('notice.retest');
  $('noticeResult').textContent=!status?t('tools.noticeDefault'):
    lastNotice.at ? t('notice.resultTime',{time:clock(lastNotice.at),status:label}) : label;
  $('noticeResult').title=status==='sent'?t('notice.tooltip'):'';
  $('noticeResult').className=['blocked','failed','unavailable'].includes(status)?'warning':'';
  const current=lastSound?.at && lastSound.at>=(lastNotice?.soundAt ?? lastNotice?.at) && ['sent','failed'].includes(status);
  $('soundResult').hidden=!current;
  $('soundResult').textContent=current?t(lastSound.played?'sound.played':'sound.failed'):'';
  $('soundResult').className=current && !lastSound.played?'warning':'';
}
void bindDesktopSwitch($('desktop'),$('desktopHint'),$('sound'));
void Promise.all(['lastNotice','lastSound'].map(key=>chrome.storage.session.get(key))).then(([notice,sound])=>{
  lastNotice??=notice.lastNotice;
  lastSound??=sound.lastSound;
  showNotice();
}).catch(()=>{});
$('testNotice').addEventListener('click',async()=>{
  if ($('testNotice').disabled) return;
  $('testNotice').disabled=true;
  const at=Date.now();
  lastNotice={at,status:'pending'};
  showNotice();
  try {
    const reply=await chrome.runtime.sendMessage({action:'testNotice'});
    if (lastNotice.status==='pending') lastNotice={at,status:reply?.status||'failed'};
  } catch {lastNotice={at,status:'failed'};}
  finally {showNotice();$('testNotice').disabled=false;}
});
$('config').addEventListener('submit', async e => {
  e.preventDefault();
  if (!$('simPanel').hidden || $('config').hidden || document.hidden) return;
  const sites = pickedSites().map(({key,name}) => ({key,name}));
  if (!sites.length || $('start').disabled || pending) return;
  if (apiUi.isApi()) return apiUi.arm(sites);
  if (editorKind==='rt') {
    const account=singleAccount($('jsonText').value);
    if ($('submitHint').hidden || !account || outOfDate || state.plan?.webOnce) return;
    editor.conceal();
    const data={sites,account,confirmed:true};
    if (state.plan) data.started=state.plan.started;
    if (await send('webArm',data)) editor.release();
    return;
  }
  if (state.plan) return;
  const options = {sites,mode:'json'};
  if (localFormat()) options.format = localFormat();
  editor.conceal();
  send('arm', options);
});
$('login').onclick = () => $('home').click();
$('retry').onclick = $('refresh').onclick = () => send('refresh');
$('stop').onclick = () => send('stop');
$('langToggle').addEventListener('click', () => { void saveLanguage(currentLang()==='zh'?'en':'zh'); });
onLanguageChange(() => {
  document.documentElement.lang=currentLang()==='zh'?'zh-CN':'en';
  document.title=t('popup.title');
  translateDocument(document);
  updateVersion();
  updateLangButton();
  editor.refresh();
  showNotice();
  render(state);
  rehearsal.refresh();
});
chrome.storage.onChanged.addListener((changes, area) => {
  editor.onCache(changes,area);
  if (area === 'session' && changes.rehearsal?.newValue) rehearsal.result(changes.rehearsal.newValue);
  if (area === 'session' && (changes.lastSound || changes.lastNotice)) {
    if (changes.lastNotice) lastNotice=changes.lastNotice.newValue;
    if (changes.lastSound) lastSound=changes.lastSound.newValue;
    showNotice();
  }
  if (area === 'session' && changes.state?.newValue) render(changes.state.newValue);
});
await sync();
await send('view');
