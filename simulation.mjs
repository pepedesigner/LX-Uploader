import { selection, openings } from './sites.mjs';
import { inspectJSON } from './json-input.mjs';

// 演示只使用固定样例。界面只收到步骤序号，不接触真实任务或账号。
export const sample = '{"refresh_token":"DEMO_ONLY_INVALID_RT"}';

export function runSimulation({onStep, onComplete, interval = 800}) {
  const site = {key:'simulation', name:'演示站点', json:true, rt:true, gap:0, open:false};
  const plan = {sites:selection([site],[site]), format:inspectJSON(sample).kind};
  plan.available = openings([site],plan).available;
  let cancelled = false, timer;

  function advance(step) {
    if (cancelled) return;
    if (step === 1) {
      const result = openings([{...site, gap:1, open:true}],plan);
      if (!result.first) return;
    }
    onStep(step);
    if (cancelled) return;
    if (step === 3) onComplete();
    else timer = setTimeout(() => advance(step + 1), interval);
  }

  advance(0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
