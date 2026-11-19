# Browser tests (real Chromium)
Drive the real UI: `smoke-all-pages` opens all 21 pages and fails on any JavaScript error or failed request; `user-journeys` performs 13 end-to-end journeys
(add tenant → contract → generate rent → partial payment → receipt PDF → void → report → search → create staff user & check restricted access → mobile layout).

```bash
# terminal 1: API (scheduler off)  cd backend && SCHEDULER=off npm run dev
# terminal 2: UI                   cd frontend && npm run dev
cd e2e && npm install
E2E_USER=<super admin> E2E_PASS=<password> npm run smoke
E2E_USER=<super admin> E2E_PASS=<password> npm run journeys
```
Run against a **development** database (the journeys create records). `@sparticuz/chromium` bundles a headless Chromium inside the npm package; on a normal desktop you can swap in `puppeteer` instead.
