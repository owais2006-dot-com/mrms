import chromium from '@sparticuz/chromium'; import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const b = await puppeteer.launch({ args: [...chromium.args, '--window-size=1400,900'], executablePath: await chromium.executablePath(), headless: 'shell', defaultViewport: { width: 1400, height: 900 } });
const page = await b.newPage(); const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text().slice(0, 200)); });
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message.slice(0, 200)));
page.on('response', (r) => { if (r.status() >= 400 && !/auth\/refresh/.test(r.url())) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace('http://127.0.0.1:5173', '')}`); });
const B = 'http://127.0.0.1:5173'; fs.mkdirSync('/tmp/shots', { recursive: true });
const text = async () => (await page.evaluate(() => document.body.innerText));
await page.goto(B + '/login'); await page.type('input[autocomplete=username]', (process.env.E2E_USER ?? 'owner')); await page.type('input[type=password]', (process.env.E2E_PASS ?? 'Secure#Market2026')); await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), page.click('button[type=submit]')]);
await new Promise((r) => setTimeout(r, 1500)); console.log('after login ->', page.url(), '|', (await text()).slice(0, 60).replace(/\n/g, ' '));
const pages = ['/', '/sections', '/units', '/units/vacant', '/tenants', '/contracts', '/rent', '/rent/pending', '/rent/overdue', '/payments', '/reports', '/documents', '/notifications', '/admin/users', '/admin/roles', '/admin/audit', '/admin/recycle-bin', '/admin/backups', '/admin/import', '/settings', '/profile'];
for (const p of pages) { const before = problems.length; await page.goto(B + p, { waitUntil: 'networkidle0' }); await new Promise((r) => setTimeout(r, 500)); const t = await text(); const h1 = await page.$eval('h1', (e) => e.textContent).catch(() => '(no h1)');
  console.log(`${problems.length === before ? 'OK ' : 'ERR'} ${p.padEnd(20)} h1="${h1}" len=${t.length}`); if (p === '/' || p === '/sections' || p === '/rent') await page.screenshot({ path: `/tmp/shots/${p === '/' ? 'dashboard' : p.slice(1)}.png` }); }
console.log('--- problems:', problems.length); problems.slice(0, 15).forEach((x) => console.log(x)); await b.close();
