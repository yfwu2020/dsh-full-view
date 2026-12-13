import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const chrome = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const available = await access(chrome).then(() => true, () => false)

// Host layout 0.2.2-rc.1 pins the resident center column with grid-area: 1/2.
// JSDOM does not lay out absolute children of CSS grids, so measure in Chrome.
const page = `<!doctype html><html><head><style>
* { box-sizing: border-box; }
body { margin: 0; }
#frame { position: relative; display: grid; grid-template-columns: 280px 0 minmax(0,1fr); grid-template-rows: minmax(0,1fr) auto; width: 1100px; height: 700px; margin: 24px; overflow: hidden; }
#sidebar { grid-area: 1/1; }
#chat { grid-area: 1/2; display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
[data-rightbar-col] { grid-area: 1/3; position: relative; }
[data-sidebar-right-panel] { position: absolute; right: 0; width: 100%; height: 100%; }
[data-slot="main"] { display: contents; }
[data-slot="main.conversation"] { display: flex; flex-direction: column; height: 100%; }
[data-conversation-content], [data-conversation-scroll] { display: flex; flex-direction: column; flex: 1; min-height: 0; }
[data-conversation-scroll] { overflow-y: auto; }
[data-conversation-region="messages"] { flex: 1 0 auto; }
[data-composer-seat] { position: sticky; bottom: 0; flex: none; }
[data-composer-card] { display: flex; flex-direction: column; }
[data-input-scroll] + div { display: flex; justify-content: space-between; }
@media (prefers-reduced-motion: no-preference) { [data-dsh-floating-chat] { transition: none !important; } }
</style></head><body>
<div id="frame" data-rightbar-fullscreen>
 <aside id="sidebar"></aside>
 <main id="chat"><div data-slot="main"><div data-slot="main.conversation"><div data-conversation-content data-conversation-session="s1"><div data-conversation-scroll>
  <section data-conversation-region="messages">已有回复</section>
  <div data-composer-seat><div><div><div data-composer-card>
   <div data-input-scroll><div data-composer-input contenteditable="true">草稿</div></div>
   <div><div><button>附件</button></div><div><button>发送</button></div></div>
  </div><div>统计</div></div></div></div>
 </div></div></div></div></main>
 <div data-rightbar-col><div data-sidebar-right-session="s1"><section data-sidebar-right-panel="fullscreen" data-sidebar-right-open><button data-sidebar-right-mode="push">返回分栏</button></section></div></div>
</div><pre id="out"></pre>
<script type="module">
import { installFullView } from '/src/client/index.js';
const checks = [];
const check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
// Timers keep the test deterministic under Chrome's virtual clock.
window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16);
window.cancelAnimationFrame = clearTimeout;
const settle = () => new Promise(resolve => setTimeout(resolve, 100));
const frame = document.querySelector('#frame'), chat = document.querySelector('#chat');
const draft = document.querySelector('[data-composer-input]');
const number = key => parseFloat(chat.style.getPropertyValue('--dsh-fv-' + key));
let dispose;
try {
 dispose = installFullView(document, { rememberGeometry: false, compactIdleSeconds: 0 });
 await settle();
 const measure = name => {
  const f = frame.getBoundingClientRect(), c = chat.getBoundingClientRect(), input = draft.getBoundingClientRect();
  check(name + ': frame-relative position', Math.abs(c.left - f.left - number('x')) < 1 && Math.abs(c.top - f.top - number('y')) < 1, { frame: f.toJSON(), chat: c.toJSON(), x: number('x'), y: number('y') });
  check(name + ': chat stays on screen', c.left >= f.left && c.top >= f.top && c.right <= f.right && c.bottom <= f.bottom, c.toJSON());
  check(name + ': editor stays inside chat', input.left >= c.left && input.right <= c.right && input.top >= c.top && input.bottom <= c.bottom, input.toJSON());
 };
 measure('compact with sidebar');
 draft.focus(); await settle(); measure('expanded with sidebar');
 frame.style.width = '600px'; window.dispatchEvent(new Event('resize')); await settle(); measure('narrow workspace');
 frame.style.gridTemplateColumns = '0 0 minmax(0,1fr)'; await settle(); measure('collapsed sidebar');
 frame.style.width = '1100px'; frame.style.gridTemplateColumns = '280px 0 minmax(0,1fr)'; window.dispatchEvent(new Event('resize')); await settle();
 document.querySelector('[data-dsh-minimize-chat]').click(); await settle();
 const badge = document.querySelector('[data-dsh-restore-chat]').getBoundingClientRect(), f = frame.getBoundingClientRect();
 check('whale stays on screen', badge.left >= f.left && badge.right <= f.right && badge.bottom <= f.bottom, badge.toJSON());
 document.querySelector('[data-dsh-restore-chat]').click(); await settle(); measure('restored chat');
 frame.removeAttribute('data-rightbar-fullscreen'); await settle();
 check('split restores host grid placement', getComputedStyle(chat).gridArea === '1 / 2' && getComputedStyle(chat).position === 'static', getComputedStyle(chat).gridArea);
 check('original editor and draft survive', document.querySelector('[data-composer-input]') === draft && draft.textContent === '草稿');
} catch (error) { check('browser execution', false, error.stack); }
finally { dispose?.(); document.querySelector('#out').textContent = JSON.stringify(checks); }
</script></body></html>`

const browserOptions = { skip: !available && 'Set CHROME_PATH to run browser regression', timeout: 45000 }

async function runBrowserChecks(page, { reducedMotion = true } = {}) {
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      if (path === '/') { res.end(page); return }
      const file = resolve(root, '.' + path)
      if (!file.startsWith(resolve(root, 'src') + '/')) { res.writeHead(404); res.end(); return }
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      res.end(await readFile(file))
    } catch { res.writeHead(404); res.end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const profile = await mkdtemp(resolve(tmpdir(), 'dsh-layout-test-'))
  try {
    const { stdout } = await promisify(execFile)(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', ...(reducedMotion ? ['--force-prefers-reduced-motion'] : []), '--window-size=1200,850', '--user-data-dir=' + profile, '--virtual-time-budget=5000', '--dump-dom', 'http://127.0.0.1:' + server.address().port + '/'], { maxBuffer: 4 * 1024 * 1024, timeout: 40000 })
    const raw = stdout.match(/<pre id="out">([\s\S]*?)<\/pre>/)?.[1]
    assert.ok(raw, 'Browser returned no layout checks')
    const checks = JSON.parse(raw.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"'))
    assert.ok(checks.length > 0, 'Browser returned empty checks')
    assert.deepEqual(checks.filter(check => !check.ok), [], JSON.stringify(checks.filter(check => !check.ok), null, 2))
  } finally {
    server.closeAllConnections(); server.close()
    await rm(profile, { recursive: true, force: true })
  }
}

test('新版宿主网格布局中浮窗和输入框保持在工作区内，退出后恢复分栏', browserOptions, () => runBrowserChecks(page))

test('运行中缺少宿主动画时仍显示鱼尾遮罩，不显示实心方块', browserOptions, () => runBrowserChecks(`<!doctype html><html><head></head><body>
<button data-dsh-restore-chat data-dsh-running><span data-dsh-whale-icon></span></button><pre id="out"></pre>
<script type="module">
import { style } from '/src/client/style.js';
import { syncNativeWhale } from '/src/client/whale.js';
const sheet = document.createElement('style'); sheet.textContent = style; document.head.append(sheet);
const badge = document.querySelector('button'), icon = badge.firstElementChild;
syncNativeWhale(document, badge);
const checks = [], check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
check('normal motion branch is active', matchMedia('(prefers-reduced-motion: no-preference)').matches);
const mask = getComputedStyle(icon).maskImage;
check('running whale retains its vector silhouette without host animation', mask.includes('data:image/svg+xml,'), mask);
badge.removeAttribute('data-dsh-running');
check('resting whale retains its vector silhouette', getComputedStyle(icon).maskImage.includes('data:image/svg+xml,'), getComputedStyle(icon).maskImage);
document.querySelector('#out').textContent = JSON.stringify(checks);
</script></body></html>`, { reducedMotion: false }))
