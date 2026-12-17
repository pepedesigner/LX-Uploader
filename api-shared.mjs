import {t, currentLang} from './i18n.mjs';

// 接口模式只接受本人明确交给这一次任务的单号数据，拒绝演示样例和短期访问令牌。
export function singleAccount(value) {
  let data=value;
  if (typeof value==='string') {
    if (value.length>65536) return null;
    try {data=JSON.parse(value);} catch {return null;}
  }
  if (!data || Array.isArray(data) || typeof data!=='object' ||
    typeof data.email!=='string' || typeof data.refresh_token!=='string') return null;
  const email=data.email.trim(), rt=data.refresh_token.trim();
  if (!/^[^@\s\u0000-\u001f]+@[^@\s\u0000-\u001f]+\.[^@\s\u0000-\u001f]+$/u.test(email) ||
      email.length>254 || /\.invalid$/i.test(email) ||
      !rt || rt.length>16384 || /[\s\u0000-\u001f\u007f]/.test(rt) ||
      /^(?:ya29\.|DEMO_ONLY|仅供演示|<)/i.test(rt)) return null;
  return {email,refresh_token:rt};
}
export const batchKey = b => JSON.stringify([b.templateKey,b.templateRevision,b.batchId]);

const baseKeys=[
  'apiInput','apiSites','apiRt','apiChoose','apiAuth','apiDenied','apiCheckOk','apiCheckAuth',
  'apiCheckReachable','apiCheckOther','apiCheckDenied','apiCheckPage','apiLimit','apiConflict',
  'apiRequest','apiNetwork','apiFormat','apiAccount','apiBatch','apiQuota','apiStale','apiBusy',
  'apiMissing','apiUncertain','apiReview','apiFailed','apiComplete','apiTracking','apiStopped'
];
const deniedStages=['Auth','Options','Create','Status'];
const deniedKinds=['Json','Credentials','Other','Page','Challenge','Origin','Disabled','Permission','Locked'];

let cachedLang='', cachedLabels=null;
function buildLabels() {
  const labels={};
  for (const key of baseKeys) labels[key]=t('apiLabel.'+key);
  const hintKey={
    Create:'apiLabel.hint.Create',Status:'apiLabel.hint.Status',
    Auth:'apiLabel.hint.Auth',Options:'apiLabel.hint.Other'
  };
  for (const stage of deniedStages) {
    const stageLabel=t('apiLabel.stage.'+stage);
    for (const kind of deniedKinds) {
      labels['apiDenied'+stage+kind]=t('apiLabel.deniedCombo',{
        stage:stageLabel,reason:t('apiLabel.kind.'+kind),hint:t(hintKey[stage])
      });
    }
  }
  labels.apiDeniedAuthChallenge=t('apiLabel.apiDeniedAuthChallenge');
  return labels;
}
function labels() {
  const lang=currentLang();
  if (cachedLang!==lang || !cachedLabels) {
    cachedLang=lang;
    cachedLabels=buildLabels();
  }
  return cachedLabels;
}

export const apiLabels=new Proxy({},{
  get(_,key) { return typeof key==='string' ? labels()[key] : undefined; },
  has(_,key) { return typeof key==='string' && Object.hasOwn(labels(),key); },
  ownKeys() { return Reflect.ownKeys(labels()); },
  getOwnPropertyDescriptor(_,key) {
    if (typeof key==='string' && Object.hasOwn(labels(),key)) {
      return {enumerable:true,configurable:true,value:labels()[key]};
    }
    return undefined;
  }
});

export function denialCode(error) {
  const code='apiDenied'+error.stage+error.kind;
  return Object.hasOwn(apiLabels,code)?code:'apiDenied';
}
