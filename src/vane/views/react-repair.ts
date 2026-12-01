/// <reference types="vite/client" />
import { escape } from './html'

const repairWorkerUrl = import.meta.env.DEV ? '/src/vane/instrumentation/react-repair.worker.ts' : '/assets/vane-react-repair.js'

export function reactRepairPanel(pages: string[], origin: string, siteId: string, countSignals: boolean): string {
  if (!pages.length) return ''
  return `<details data-react-repair data-worker="${escape(repairWorkerUrl)}" data-script-src="${escape(new URL('/vane.js', origin).href)}" data-site="${escape(siteId)}" data-count-signals="${countSignals}">
    <summary>Draft a React tracking repair</summary>
    <p>Choose the server-rendered React page file for a missing tracker. Vane reads the file in this browser and drafts a patch for you to review and apply.</p>
    <fieldset disabled data-repair-controls>
      <legend>React source for the missing tracker</legend>
      <label>Page missing the tracker<select data-repair-page>${pages.map(page => `<option>${escape(page)}</option>`).join('')}</select></label>
      <label>React source file (.tsx)<input type="file" accept=".tsx" data-repair-file></label>
      <label>Repository-relative file path<input type="text" maxlength="300" data-repair-path placeholder="src/pages/pricing.tsx" autocomplete="off" spellcheck="false"></label>
      <button type="button" class="vane-secondary" data-repair-preview disabled>Preview patch</button>
    </fieldset>
    <p role="status" data-repair-status></p>
    <pre class="vane-code" data-repair-diff hidden><code></code></pre>
    <a data-repair-download download="vane-tracking-repair.patch" hidden>Download patch</a>
  </details>`
}

export const reactRepairScript = `document.querySelectorAll('[data-react-repair]').forEach(panel => {
  const file = panel.querySelector('[data-repair-file]');
  const path = panel.querySelector('[data-repair-path]');
  const page = panel.querySelector('[data-repair-page]');
  const status = panel.querySelector('[data-repair-status]');
  const preview = panel.querySelector('[data-repair-preview]');
  const diff = panel.querySelector('[data-repair-diff]');
  const code = diff.querySelector('code');
  const download = panel.querySelector('[data-repair-download]');
  let worker;
  let downloadUrl;
  function clear() {
    worker?.terminate();
    worker = undefined;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
    download.removeAttribute('href');
    download.hidden = diff.hidden = true;
    code.textContent = status.textContent = '';
    preview.disabled = !file.files.length || !path.value.trim();
  }
  file.addEventListener('change', () => {
    path.value = file.files[0]?.name ?? '';
    clear();
  });
  path.addEventListener('input', clear);
  page.addEventListener('change', () => {
    file.value = path.value = '';
    clear();
  });
  preview.addEventListener('click', () => {
    clear();
    if (preview.disabled) return;
    preview.disabled = true;
    status.textContent = 'Preparing patch…';
    const failed = () => {
      clear();
      status.textContent = 'The patch tool could not load. Reload Settings and try again.';
    };
    try {
      const draft = new Worker(panel.dataset.worker, { type: 'module' });
      worker = draft;
      draft.addEventListener('error', () => { if (worker === draft) failed(); });
      draft.addEventListener('message', ({ data }) => {
        if (worker !== draft) return;
        clear();
        if (data.error) {
          status.textContent = data.error;
          return;
        }
        code.textContent = data.patch;
        diff.hidden = false;
        downloadUrl = URL.createObjectURL(new Blob([data.patch], { type: 'text/x-diff' }));
        download.href = downloadUrl;
        download.hidden = false;
        status.textContent = 'Draft for ' + page.value + '. Review the patch before applying it.';
      });
      draft.postMessage({ file: file.files[0], path: path.value.trim(), src: panel.dataset.scriptSrc,
        siteId: panel.dataset.site, countSignals: panel.dataset.countSignals === 'true' });
    } catch {
      failed();
    }
  });
  panel.querySelector('[data-repair-controls]').disabled = false;
  clear();
});`
