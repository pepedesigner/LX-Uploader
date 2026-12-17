import {t} from './i18n.mjs';

// 本地编辑区与监测状态分开。只向弹窗控制逻辑传递格式类别。
const CACHE = 'localJsonDraft';
const REMEMBER = 'localJsonRemember';

export function inspectJSON(text) {
  if (!text?.trim()) return {kind:'empty',message:t('json.defaultHint')};
  let data;
  try { data = JSON.parse(text.trim()); }
  catch { return {kind:'invalid',message:t('json.hint.invalid')}; }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
    return {kind:'invalid',message:t('json.hint.notObject')};
  if (!Object.hasOwn(data,'refresh_token'))
    return {kind:'object',message:t('json.hint.object')};
  if (typeof data.refresh_token !== 'string' || !data.refresh_token.trim())
    return {kind:'invalid',message:t('json.hint.badRt')};
  return {kind:'rt',message:t('json.hint.rt')};
}

export async function mountEditor(doc,store,notify) {
  const input = doc.getElementById('jsonText');
  const remember = doc.getElementById('jsonRemember');
  const reveal = doc.getElementById('jsonReveal');
  const clear = doc.getElementById('jsonClear');
  const hint = doc.getElementById('jsonHint');
  let shown = false, revision = 0, writes = 0;
  input.disabled = remember.disabled = true;
  remember.checked = true;
  input.value = '';
  let error = '', api=false, saving=false;
  try {
    const session = await store.get([CACHE,REMEMBER]);
    remember.checked = session[REMEMBER] !== false;
    const saved = session[CACHE];
    if (remember.checked && typeof saved === 'string' && saved.trim()) input.value = saved;
  } catch {
    remember.checked = false;
    error = t('json.error.unavailable');
  }

  function mask() {
    if (!input.value) shown = false;
    input.classList.toggle('masked',!shown && !!input.value);
    reveal.setAttribute('aria-pressed',String(shown));
    reveal.textContent = shown ? t('json.reveal.hide') : t('json.reveal.show');
    reveal.disabled = clear.disabled = !input.value;
  }
  function updateHint({kind,message}) {
    const invalid = kind === 'invalid';
    const suffix = kind==='empty' ? '' : !remember.checked ? t('json.suffix.noSave') :
      saving ? t('json.suffix.saving') : t('json.suffix.saved');
    const apiHint=kind==='empty' ? t('json.apiHint.empty') :
      invalid ? message : t('json.apiHint.other');
    hint.textContent = error || (api ? apiHint : message) + suffix;
    hint.className = invalid || error ? 'warning' : kind === 'rt' ? 'valid' : '';
  }
  function refresh() {
    mask();
    const inspected = inspectJSON(input.value);
    input.setAttribute('aria-invalid',String(inspected.kind === 'invalid'));
    updateHint(inspected);
    notify(inspected.kind);
  }
  // 草稿和手动选择仅存于本次扩展会话，关闭暂存会移除已有正文。
  async function update(toggled = false) {
    const id = ++revision;
    const enabled = remember.checked;
    const remove = !enabled || !input.value.trim();
    error = '';
    saving = !remove;
    refresh();
    if (!enabled && !toggled) return;
    writes++;
    try {
      const values = toggled ? {[REMEMBER]:enabled} : {};
      if (remove) {
        await Promise.all([store.remove(CACHE), toggled && store.set(values)]);
      } else {
        await store.set({...values,[CACHE]:input.value});
      }
    } catch {
      if (id !== revision) return;
      error = remove ? t('json.error.sync') : t('json.error.save');
      if (!remove) {
        remember.checked = false;
        try { await store.remove(CACHE); }
        catch { error = t('json.error.updateFailed'); }
      }
    } finally {
      writes--;
      if (id===revision) {
        saving=false;
        updateHint(inspectJSON(input.value));
      }
    }
  }
  input.addEventListener('input',() => update());
  reveal.addEventListener('click',() => { shown = !shown; mask(); });
  remember.addEventListener('change',() => update(true));
  clear.addEventListener('click', () => {
    input.value = '';
    return update();
  });
  const conceal = () => { shown = false; mask(); };
  const onCache = (changes,area) => {
    if (writes || area !== 'session') return;
    const preferenceChanged = Object.hasOwn(changes,REMEMBER);
    if (preferenceChanged) {
      remember.checked = changes[REMEMBER].newValue !== false;
      shown = false;
      if (!remember.checked || !Object.hasOwn(changes,CACHE)) {
        // 其他弹窗开启暂存时，不能把本地尚未写入的内容标成已保存。
        error = remember.checked && input.value.trim() ? t('json.error.notSaved') : '';
        refresh();
        return;
      }
    }
    if (!remember.checked || !Object.hasOwn(changes,CACHE)) return;
    const value = changes[CACHE].newValue;
    if (!preferenceChanged && (value === input.value || (value === undefined && !input.value))) return;
    input.value = typeof value === 'string' ? value : '';
    error = '';
    shown = false;
    refresh();
  };
  input.disabled = remember.disabled = false;
  refresh();
  function setApi(value) {
    if (api===value) return;
    api=value;
    shown=false;
    refresh();
  }
  function release() {
    if (remember.checked) return;
    input.value='';
    refresh();
  }
  return {conceal,onCache,setApi,release,refresh};
}
