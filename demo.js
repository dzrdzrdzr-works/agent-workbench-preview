// This walkthrough only switches between authored examples. It never calls a model.
const demo = document.querySelector('#demo');
const steps = [...demo.querySelectorAll('[data-step]')];
const panels = [...demo.querySelectorAll('article[data-stage]')];
const roles = [...demo.querySelectorAll('.agent')];
const next = demo.querySelector('.next');
const zh = document.documentElement.lang === 'zh-CN';
let current = 0;
function show(i) {
  current = i;
  steps.forEach((el,j) => el.setAttribute('aria-pressed', String(i === j)));
  panels.forEach((el,j) => el.hidden = i !== j);
  roles.forEach((el,j) => {
    el.classList.toggle('active', j === [0,1,0,2][i]);
    el.querySelector('small').textContent = el.dataset.states.split('|')[i];
  });
  next.textContent = i === 3 ? (zh ? '重新查看 ↺' : 'Start over ↺') : (zh ? '下一步 →' : 'Next step →');
  demo.dataset.phase = String(i);
}
steps.forEach((el,i) => el.addEventListener('click', () => show(i)));
next.addEventListener('click', () => show((current + 1) % steps.length));
show(0);
demo.classList.add('ready');
const copy = document.querySelector('#copy');
const promptText = document.querySelector('#prompt');
copy.hidden = false;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(promptText.textContent);
    copy.textContent = zh ? '已复制' : 'Copied';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(promptText);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    copy.textContent = zh ? '已选中，请手动复制' : 'Selected. Copy manually';
  }
});
