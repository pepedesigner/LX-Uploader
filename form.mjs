// 在 Chrome 隔离环境内执行。参数和内部函数必须自包含，不使用网页暴露的 JS 对象。
// prepare 和 locate 只定位。演示只用固定虚构样例。只有 webOnce 可消费本轮单独授权。
export async function handleForm({ phase, name, mode, rt, simulatedGap, account, confirmed, demoText } = {}) {
  const demo = phase === 'rehearse';
  if (mode !== 'json' || !['prepare','locate','rehearse','webOnce'].includes(phase) ||
      typeof name !== 'string' || !name.trim() || name.includes('氦') ||
      (demo && (rt !== true || typeof simulatedGap !== 'boolean'))) return 'review';
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const text = el => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  const normalize = s => s.replace(/\s+/g, '');
  const visible = el => el && el.isConnected && el.getClientRects().length &&
    getComputedStyle(el).visibility === 'visible';
  const enabled = el => visible(el) && !el.matches(':disabled, [aria-disabled="true"], [data-disabled]') &&
    !el.closest('[inert],[aria-hidden="true"]');
  const list = (root, selector) => [...(root?.querySelectorAll(selector) || [])].filter(visible);
  const single = items => items.length === 1 ? items[0] : null;
  const button = (root, caption) => single(list(root, 'button').filter(el => text(el) === caption));
  const target = el => {
    const rendered = el?.tagName === 'SELECT' ? text(el.selectedOptions?.[0]) : text(el);
    if (rendered === name) return true;
    if (!rendered.startsWith(name)) return false;
    const status = normalize(rendered.slice(name.length));
    // 站点下拉与回显都可能带“缺口 171 号”。只接受完整的状态后缀以避免同名前缀误选。
    return /^·(?:当前)?(?:账号)?缺口(?:已满|[：:]?\d+(?:,\d{3})*(?:个号?|号)?)(?:[（(](?:暂停收号|收号中|开放收号)[)）])?$/.test(status) ||
      /^·(?:暂停收号|收号中|开放收号|可上号|可录入)$/.test(status);
  };
  const product = () => list(document, '[role="tab"][aria-selected="true"],[role="tab"][data-state="active"]')
    .some(el => text(el).startsWith('Antigravity'));
  const here = () => location.origin === 'https://agy.bykey.ai' &&
    location.pathname === '/' && ['#/accounts', '#/accounts/', '#/', ''].includes(location.hash);
  const intake = () => single(list(document, '[role="dialog"], dialog[open]').filter(d =>
    list(d, 'h1,h2,h3,[role="heading"]').some(h => text(h) === '录入账号')));
  const dialog = () => {
    const d = intake();
    return d?.querySelector('#intake-channel') ? d : null;
  };
  const channel = d => d?.querySelector('#intake-channel');
  const checked = el => el?.checked === true || el?.getAttribute('aria-checked') === 'true' ||
    el?.getAttribute('data-state') === 'checked';
  const radio = d => single(list(d, '[role="radio"],input[type="radio"]').filter(el => {
    const labelId = el.getAttribute('aria-labelledby');
    const labels = [text(el), el.getAttribute('aria-label') || '', text(el.closest('label')),
      ...Array.from(el.labels || [], text), ...(labelId || '').split(' ').filter(Boolean).map(id => text(document.getElementById(id)))];
    return labels.some(value => normalize(value) === '单个账号JSON');
  }));
  function currentEditor() {
    if (!here() || !product() || list(document, '[role="listbox"]').length) return null;
    const node = dialog();
    if (!node || !visible(channel(node)) || !target(channel(node)) || !checked(radio(node))) return null;
    const editor = single(list(node, 'textarea').filter(el => demo || (!el.readOnly && enabled(el))));
    return editor && editor === node.querySelector('#intake-cred') ? editor : null;
  }
  async function until(fn, limit = 4000) {
    const end = Date.now() + limit;
    do {
      if (!here()) return null;
      const found = fn();
      if (found) return found;
      await pause(120);
    } while (Date.now() < end);
    return null;
  }

  if (phase === 'locate') return currentEditor() ? 'jsonReady' : 'review';
  if (phase==='webOnce') {
    if (confirmed!==true || !account || typeof account.email!=='string' ||
        typeof account.refresh_token!=='string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(account.email) ||
        /\.invalid$/i.test(account.email) || !account.refresh_token ||
        /^(?:DEMO_ONLY|ya29\.|仅供演示|<)|\s/i.test(account.refresh_token)) return 'webReview';
    const exactPage=()=>here() && !location.search && location.hash==='#/accounts';
    if (!exactPage()) return 'webReview';
    const container=dialog(), editor=currentEditor();
    if (!editor || !container || editor.textLength!==0) return 'webReview';
    const submit=button(container,'提交上号'), selector=channel(container);
    const available=()=>{
      if (!exactPage() || !submit || dialog()!==container || currentEditor()!==editor ||
          !enabled(selector) || channel(container)!==selector || selector.getAttribute('aria-expanded')==='true' ||
          submit!==button(container,'提交上号') || (submit.form && !container.contains(submit.form) &&
          !submit.form.contains(container)) || submit.hasAttribute?.('formaction')) return false;
      const label=text(selector.tagName==='SELECT'?selector.selectedOptions?.[0]:selector);
      const suffix=normalize(label.slice(name.length));
      const gap=suffix.match(/^·(?:当前)?(?:账号)?缺口[：:]?(\d+(?:,\d{3})*)(?:个号?|号)?(?:[（(](?:收号中|开放收号)[)）])?$/);
      return gap && Number(gap[1].replaceAll(',',''))>0 &&
        !/暂停上号|暂停收号|当前缺口已满|暂无可用槽位/.test(text(container));
    };
    if (!available() || editor.textLength!==0) return 'webReview';
    const payload=JSON.stringify({email:account.email,refresh_token:account.refresh_token});
    editor.setRangeText(payload,0,0,'end');
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    // 不覆盖用户输入，也不向已换站、禁用或重新挂载的控件发送点击。
    const unchanged=()=>available() && editor.textLength===payload.length && editor.value===payload;
    const ready=await until(()=>!unchanged()?'changed':enabled(submit)&&'ready',1500);
    if (ready!=='ready' || !unchanged() || !enabled(submit)) return 'webReview';
    const notices=()=>list(container,'[role="status"],[role="alert"],[aria-live="polite"],[aria-live="assertive"]')
      .map(text).filter(value=>value && value.length<=180);
    const baseline=new Set(notices());
    submit.click();
    // 只接受本次弹窗新出现的明确回执。关闭、跳转、未返回结果都不能当作入池成功。
    let outcome='webClicked';
    await until(()=>{
      if (!exactPage() || dialog()!==container || !target(channel(container))) return true;
      for (const value of notices()) {
        if (baseline.has(value)) continue;
        if (/^(?:提交失败|入池失败|录入失败|上号失败)/.test(value)) {
          outcome='webFailed';
          return true;
        }
        if (/^(?:账号已成功入池|入池成功|已成功入池)[！!。.\s]*$/.test(value)) {
          outcome='webSuccess';
          return true;
        }
        if (/^(?:提交成功|已受理|已提交|等待入池|排队中)(?:$|[，、。！\s])/.test(value)) outcome='webAccepted';
      }
      return false;
    },3000);
    return outcome;
  }
  if (!here()) return 'page';
  const add = await until(() => button(document, '录入账号'), 10000);
  if (!enabled(add) || list(document, '[role="dialog"], dialog[open]').length) return 'page';
  // 不在其他产品线操作。
  if (!product()) return 'product';
  add.click();
  // 工作台先挂载标题，另行请求录入选项。只等待这一个弹窗，关闭或替换后立即退出。
  const d = await until(intake,6000);
  if (!d) return 'form';
  const optionsReady = await until(()=>{
    if (intake() !== d) return 'closed';
    return enabled(channel(d)) && 'ready';
  },35000);
  if (optionsReady !== 'ready') return optionsReady === 'closed' ? 'form' : channel(d) ? 'station' : 'options';
  if (!product()) return 'product';
  const select = channel(d);
  if (demo || !target(select)) {
    if (!enabled(select)) return 'station';
    if (demo) {
      select.scrollIntoView({block:'center',behavior:'instant'});
      await pause(430);
      if (!here() || d !== dialog() || !enabled(select) || !product()) return 'station';
    }
    select.focus();
    if (select.tagName === 'SELECT') {
      const option = single([...select.options].filter(target));
      if (!option || option.disabled) return 'station';
      option.selected = true;
      select.dispatchEvent(new Event('change', {bubbles:true}));
    } else {
      // Radix Select 以 pointerdown 打开，选项可以挂在 dialog 外。
      select.dispatchEvent(new PointerEvent('pointerdown', {
        pointerType:'mouse', button:0, buttons:1, bubbles:true, cancelable:true
      }));
      await pause(180);
      if (!list(document, '[role="listbox"]').length && select.getAttribute('aria-expanded') !== 'true') {
        select.click();
      }
      const option = await until(() => single(list(document, '[role="option"]').filter(target)));
      if (!enabled(option)) return 'station';
      option.focus();
      if (demo) {
        option.scrollIntoView({block:'nearest',behavior:'instant'});
        await pause(850);
        if (!here() || !product() || d !== dialog() || !enabled(option) || !target(option) ||
            !list(document,'[role="listbox"]').length) return 'station';
      }
      option.dispatchEvent(new KeyboardEvent('keydown', {key:' ', code:'Space', bubbles:true, cancelable:true}));
      await pause(180);
      // 选中项本来就带勾时，键盘事件可能未关闭菜单。仅补点仍展开的同一个选项。
      if (here() && product() && d === dialog() && channel(d) === select && enabled(option) &&
          list(document,'[role="listbox"]').length === 1 &&
          single(list(document,'[role="option"]').filter(target)) === option) option.click();
    }
  }
  const ok = await until(() => d === dialog() && target(channel(d)) &&
    channel(d).getAttribute('aria-expanded') !== 'true' && !list(document, '[role="listbox"]').length);
  if (!ok) return 'station';

  const choice = await until(() => radio(dialog()));
  if (!enabled(choice) || !target(channel(dialog())) || !product()) return 'jsonMethod';
  if (demo) {
    choice.scrollIntoView({block:'center',behavior:'instant'});
    await pause(620);
    if (!here() || !product() || d !== dialog() || !enabled(choice) || radio(d) !== choice ||
        !target(channel(d)) || choice.form && choice.type === 'submit') return 'jsonMethod';
  }
  if (!checked(choice)) choice.click();
  const editor = await until(currentEditor);
  if (!editor || currentEditor() !== editor) return 'jsonField';
  editor.scrollIntoView({block:'center', behavior:'instant'});
  if (demo) {
    // 只检查长度，不读取原有正文、剪贴板或插件暂存。
    const submit = button(d,'提交上号');
    if (!submit || d !== dialog()) return 'submitButton';
    const sample = JSON.stringify({email:'demo@example.invalid',refresh_token:'DEMO_ONLY_INVALID_RT'},null,2);
    const unchanged = () => d === dialog() && currentEditor() === editor && enabled(editor) &&
      !editor.readOnly && submit === button(d,'提交上号');
    await pause(500);
    if (!unchanged()) return 'jsonField';
    if (editor.textLength !== 0) return 'occupied';
    // 保护仅限新建演示标签页的本次弹窗，正式表单不安装这些拦截器。
    const block = event => {event.preventDefault();event.stopImmediatePropagation();};
    const blockClick = event => {
      const control = event.target?.closest?.('button');
      if (control && (control === submit || control.type === 'submit' || text(control) === '提交上号')) block(event);
    };
    d.addEventListener('click',blockClick,true);
    d.addEventListener('submit',block,true);
    if (editor.form && !d.contains(editor.form)) {
      editor.form.addEventListener('submit',event=>{if (d.isConnected) block(event);},true);
    }
    submit.disabled=true;
    editor.setRangeText(sample,0,0,'end');
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    if (!unchanged() || editor.textLength !== sample.length) return 'jsonField';
    const card = document.createElement('aside');
    card.setAttribute('role','status');
    card.setAttribute('aria-live','polite');
    card.style.cssText='display:block;margin:10px 0;padding:13px 15px;background:#10262a;color:#effffb;border:1px solid #3f8474;border-radius:12px;font:14px/1.6 system-ui,sans-serif;text-align:left;';
    const row = (tag,style,value)=>{
      const node = document.createElement(tag);
      node.style.cssText = style;
      node.textContent = value;
      card.append(node);
      return node;
    };
    const demoLabels = demoText && typeof demoText === 'object' ? demoText : {};
    const demoLabel = (key,fallback) => typeof demoLabels[key] === 'string' ? demoLabels[key] : fallback;
    const status = row('strong','display:block;color:#84ebcb;font-size:16px',demoLabel('filled','演示模式 · 已填入虚构 RT'));
    const gap = simulatedGap || text(channel(d)).includes('已满') ?
      demoLabel('gapSimulated','模拟缺口 1 个') : demoLabel('gapDetected','检测到可用名额');
    row('div','font-size:13px;color:#d5eee6;overflow-wrap:anywhere',name + '　·　' + gap + '　·　' + demoLabel('single','单个账号 JSON'));
    row('div','font-size:12px;color:#b8d8d3',demoLabel('note','账号 JSON 已填入虚构 RT。演示已拦截提交，关闭此弹窗即可退出。'));
    editor.after(card);
    const remove = ()=>card.remove();
    editor.addEventListener('input',remove,{once:true});
    editor.scrollIntoView({block:'center',behavior:'instant'});
    await pause(800);
    if (!visible(card) || !unchanged() || editor.textLength !== sample.length) {
      remove();
      return 'review';
    }
    submit.disabled=true;
    status.textContent = demoLabel('simulated','演示模式 · 已模拟提交');
    return 'simulated';
  }
  editor.focus({preventScroll:true});
  return document.activeElement === editor && currentEditor() === editor ? 'jsonReady' : 'jsonField';
}
