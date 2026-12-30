/**
 * Takes the homepage pictures from the running app, with recorded City responses.
 * Start `npm run preview -- --port 4173` first, then: npm run pictures [-- plan-66 closing planner]
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import plans from '../src/home/images/plans.json' with { type: 'json' };
import { NAVAN, respond } from '../tests/support.ts';

const { chromium } = createRequire('/')('playwright');
const app = 'http://localhost:4173/';
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' } : undefined;
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'], proxy });

async function open(width: number, height: number, hash = '', only?: number) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1.6, ignoreHTTPSErrors: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.route('https://maps.ottawa.ca/**', (r: any) => {
    const json = respond(r.request().url());
    return json ? r.fulfill({ json, headers: { 'access-control-allow-origin': '*' } }) : r.abort();
  });
  // The homepage starts with its own density. Skipping that search makes the next one start from an empty site.
  await page.addInitScript((density?: number) => {
    const send = Worker.prototype.postMessage;
    if (density !== undefined) Worker.prototype.postMessage = function (this: Worker, m: any) {
      if (m.kind !== 'search' || m.programme.density === density) send.call(this, m);
    };
  }, only);
  await page.goto(app + hash);
  return page;
}

async function save(page: any, name: string, width: number, clip?: object) {
  const png = (await page.screenshot({ clip })).toString('base64');
  const webp = await page.evaluate(async ([data, w]: [string, number]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = Math.round((w * image.height) / image.width);
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.84).split(',')[1];
  }, [png, width]);
  writeFileSync(`src/home/images/${name}.webp`, Buffer.from(webp, 'base64'));
  console.log(name);
}

const slide = (page: any, selector: string, value: number) =>
  page.locator(selector).evaluate((e: HTMLInputElement, v: number) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(e, String(v));
    e.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);

const BARE = '.home-head, .hero-text, .hero-bar { display: none !important } .hero { height: 100vh !important; max-height: none !important }';

/** Drags the model to look at it from higher up. */
async function lift(page: any, by: number) {
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(400, 300 + by, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(2000);
}

async function plan(p: { density: number; image: string; homes: string }) {
  const page = await open(1000, 750, '', p.density);
  await slide(page, '.hero-bar input', p.density);
  await page.waitForFunction((homes: number) => {
    const shown = Number(document.querySelector('.hero-bar dd')?.textContent?.replace(',', ''));
    // Browsers and Node round trigonometry differently, which can move a lot or two.
    return Math.abs(shown - homes) <= homes * 0.01;
  }, Number(p.homes.replace(',', '')), { timeout: 60000 });
  await page.addStyleTag({ content: BARE + '.hero canvas { height: 100vh !important }' });
  await lift(page, 42);
  await save(page, p.image, 1000, { x: 60, y: 130, width: 800, height: 600 });
}

async function closing() {
  const page = await open(1600, 900);
  await page.waitForFunction(() => /\d/.test(document.querySelector('.hero-bar dd')?.textContent ?? ''));
  await page.addStyleTag({ content: BARE });
  await lift(page, 26);
  await save(page, 'closing', 2000, { x: 0, y: 160, width: 1400, height: 600 });
}

async function planner() {
  const page = await open(1280, 800, '#planner');
  const { ring } = NAVAN;
  const file = JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
  await page.setInputFiles('input[type=file]', { name: 'Field near Navan.geojson', mimeType: 'application/json', buffer: Buffer.from(file) });
  await page.getByRole('button', { name: 'Analyse this land' }).click();
  const design = page.getByRole('button', { name: 'Design a neighbourhood' });
  await design.waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Elevation' }).first().click().catch(() => {});
  await page.waitForTimeout(2000);
  await save(page, 'land', 1600);
  await design.click();
  const ready = () => page.waitForSelector('dl.title-block[aria-busy=false]', { timeout: 60000 });
  await ready();
  await page.waitForTimeout(2500);
  await page.mouse.move(700, 440);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -260);
  await page.waitForTimeout(1500);
  await save(page, 'design', 1600);
  await page.getByRole('button', { name: 'Save proposal' }).click();
  for (const density of [10, 64]) {
    await slide(page, '.density input', density);
    await page.waitForTimeout(600);
    await ready();
    await page.getByRole('button', { name: 'Save proposal' }).click();
  }
  await page.getByRole('button', { name: 'Numbers', exact: true }).click();
  await page.waitForTimeout(1500);
  await save(page, 'numbers', 1600);
  await page.getByRole('button', { name: /^Compare/ }).click();
  await page.waitForTimeout(1500);
  await save(page, 'compare', 1600);
}

const wanted = process.argv.slice(2);
const jobs = [...plans.map((p) => ({ name: p.image, run: () => plan(p) })), { name: 'closing', run: closing }, { name: 'planner', run: planner }];
for (const job of jobs) if (!wanted.length || wanted.includes(job.name)) await job.run();
await browser.close();
