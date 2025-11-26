const puppeteer = require('puppeteer-core');

const BASE_URL = 'https://new.hamkadeh.com/dashboard/showLandings?title=';
const BUTTON_SELECTOR = 'button.btn.btn-dark.btn-sm.mx-1';
const CONNECT_URL = 'http://127.0.0.1:9222';

const TARGETS = [
  { name: 'ریحانا', code: '120855' },
  { name: 'عرشیا', code: '120885' },
  { name: 'راحله', code: '120882' },
  { name: 'یگانه رضایی', code: '120884' },
  { name: 'مژگان توسلی', code: '120863' },
  { name: 'مریم خاتمی', code: '120879' },
  { name: 'الهه بانو', code: '120890' },
  { name: 'ایدا بابایی', code: '120887' },
  { name: 'سید ممد', code: '120889' },
  { name: 'دریا فلورا', code: '120893' },
  { name: 'سمیه طاهری', code: '120853' },
  { name: 'رها بها', code: '120892' },
  { name: 'شیوا نصرتی', code: '120846' },
  { name: 'روشا', code: '120849' },
  { name: 'کلوا', code: '120838' },
  { name: 'ندا انلی', code: '120871' },
  { name: 'حدیث جوادی', code: '120821' },
  { name: 'شکی سادات', code: '120843' },
  { name: 'گندم', code: '120876' },
  { name: 'فرندلی کوکو', code: '120881' },
  { name: 'یاشار', code: '120806' },
  { name: 'مینا لایف', code: '120856' },
  { name: 'نکیسا', code: '120875' },
  { name: 'پوریا وریج', code: '120883' },
  { name: 'امیر بابائیان', code: '120909' },
  { name: 'زویا بیوتی', code: '120160' },
  { name: 'سادات نفیس', code: '120904' },
  { name: 'نازی گیلانی', code: '120834' },
  { name: 'محمد افخمی', code: '120900' }
];

async function clickDetailsButton(page, label) {
  try {
    await page.waitForSelector(BUTTON_SELECTOR, { visible: true, timeout: 15000 });
  } catch (err) {
    console.warn(`Button missing for ${label}: ${err.message}`);
    return false;
  }

  const clicked = await page.evaluate(selector => {
    const btn = Array.from(document.querySelectorAll(selector))
      .find(el => (el.innerText || '').trim().includes('جزئیات'));
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center', behavior: 'instant' });
    btn.click();
    return true;
  }, BUTTON_SELECTOR);

  if (!clicked) {
    console.warn(`Button text mismatch for ${label}`);
    return false;
  }

  await page.waitForTimeout(400);
  return true;
}

async function openTabs() {
  const browser = await puppeteer.connect({ browserURL: CONNECT_URL });
  console.log(`Connected to Chrome, creating ${TARGETS.length} tabs...`);

  for (const target of TARGETS) {
    const page = await browser.newPage();
    const url = `${BASE_URL}${encodeURIComponent(target.code)}`;
    console.log(`Opening ${target.name} -> ${url}`);

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForNetworkIdle({ idleTime: 500, timeout: 15000 }).catch(() => {});
      const clicked = await clickDetailsButton(page, target.name);
      if (clicked) {
        console.log(`Clicked جزئیات for ${target.name}`);
      }
    } catch (err) {
      console.error(`Failed to load ${target.name}: ${err.message}`);
    }
  }

  console.log(`All tabs opened in the requested order. Total tabs: ${TARGETS.length}`);
}

openTabs().catch(err => {
  console.error('Fatal error:', err);
});

