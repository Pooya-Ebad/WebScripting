
// save_screenshots.js
// نسخهٔ به‌روز: پردازش موازی تب‌ها (دسته‌ای)، بهینه‌سازی عملکرد و کاهش زمان اجرا

const puppeteer = require('puppeteer-core');
const TelegramBot = require('node-telegram-bot-api');
const { SocksProxyAgent } = require('socks-proxy-agent');
const fs = require('fs');
const path = require('path');

// ----------------------- تنظیمات -----------------------
const TELEGRAM_TOKEN = "8032637984:AAHDizAaZJLtBVLUwO7haq3-PlHYKVaLaQQ";
const CHAT_ID = 554864065;
const SOCKS5 = "socks5://127.0.0.1:7890";
const SCREENSHOT_DIR = path.join(__dirname, "screenshots");

// تنظیمات اندازه (تغییر شده برای خروجی استاندارد)
const SINGLE_SHOT_MAX_HEIGHT = 4000; // اگر ارتفاع ≤ این، یک شات تکی می‌گیریم
const SLICE_HEIGHT = 1500;           // هر قطعه در حالت slice حداکثر این ارتفاع را دارد
const MAX_WIDTH = 1280;              // پهنای نهایی عکس (برای استاندارد شدن و کاهش حجم)

// تنظیمات پردازش موازی
const PARALLEL_BATCH_SIZE = 3;       // تعداد تب‌هایی که همزمان پردازش می‌شوند
// --------------------------------------------------------

const agent = new SocksProxyAgent(SOCKS5);
const bot = new TelegramBot(TELEGRAM_TOKEN, {
  polling: false,
  request: { agent }
});

const sleep = (ms) => new Promise(res => setTimeout(res, ms));

/** اطمینان از این‌که زوم/viewport همیشه استاندارد است */
async function enforceStandardViewport(page, width = MAX_WIDTH, height = 900) {
  try {
    const client = await page.target().createCDPSession();
    await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await client.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
      screenOrientation: { type: 'portraitPrimary', angle: 0 }
    });
  } catch (e) {
    console.log('CDP enforce viewport failed:', e && e.message ? e.message : e);
  }

  try {
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
  } catch (e) {
    console.log('setViewport failed:', e && e.message ? e.message : e);
  }

  try {
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1';
      document.body && (document.body.style.zoom = '1');
      document.documentElement.style.transform = '';
    });
  } catch (e) {}
}

function safeName(name) {
  if (!name) return "untitled";
  return name.replace(/[\/\\:?<>|"\*\n\r\t]/g, "_").replace(/\s+/g, " ").trim().slice(0, 140);
}

/** استخراج اسم هدف از span یا title */
function extractNameFromText(text) {
  if (!text || typeof text !== "string") return null;
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;

  // find last token containing digit
  let lastDigitIdx = -1;
  for (let i = tokens.length - 1; i >= 0; --i) {
    if (/\d/.test(tokens[i])) {
      lastDigitIdx = i;
      break;
    }
  }

  if (lastDigitIdx >= 0) {
    const start = lastDigitIdx + 1;
    const endExclusive = Math.max(tokens.length - 1, start);
    let slice = tokens.slice(start, endExclusive);
    if (slice.length === 0) {
      if (tokens.length >= 2) slice = tokens.slice(Math.max(0, tokens.length - 2), tokens.length - 1);
      else slice = tokens.slice(-1);
    }
    return slice.join(" ").trim();
  }

  if (tokens.length >= 3) {
    return tokens.slice(Math.max(0, tokens.length - 3), tokens.length - 1).join(" ").trim();
  } else if (tokens.length >= 2) {
    return tokens.slice(0, tokens.length).join(" ").trim();
  } else {
    return tokens[0];
  }
}

/** safeClick — بدون تغییر اساسی (محافظت در برابر overlay/mobile menu) */
async function safeClick(page, selectors, matchText = null, timeout = 5000, name = '') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    for (const sel of selectors) {
      try {
        const info = await page.evaluate((s, m) => {
          const el = document.querySelector(s);
          if (!el) return { found: false };
          const text = (el.innerText || '').trim();
          if (m && !text.includes(m)) return { found: false, text };
          el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          const cx = Math.round(r.left + r.width / 2);
          const cy = Math.round(r.top + r.height / 2);
          const topEl = document.elementFromPoint(cx, cy);
          const ok = topEl === el || el.contains(topEl) || topEl.contains(el);
          return { found: true, cx, cy, ok, tag: el.tagName, text };
        }, sel, matchText);

        if (!info || !info.found) continue;

        if (!info.ok) {
          await page.keyboard.press('Escape').catch(()=>{});
          await sleep(100);
          const closed = await page.evaluate(() => {
            const closeSel = [
              '.offcanvas .btn-close',
              '.modal .btn-close',
              '.modal .close',
              '.btn-close',
              '.close',
              '.overlay .close',
              '.drawer .close'
            ];
            for (const s of closeSel) {
              const c = document.querySelector(s);
              if (c) { try { c.click(); } catch(e){}; return true; }
            }
            const toggler = document.querySelector('.navbar-toggler, button.navbar-toggler');
            if (toggler) { try { toggler.click(); } catch(e){}; return true; }
            return false;
          });
          if (closed) { await sleep(150); continue; }
          await sleep(100);
          continue;
        }

        await page.mouse.click(info.cx, info.cy, { delay: 40 });
        await sleep(100);
        console.log(`Clicked: ${name} (selector: ${sel})`);
        return true;
      } catch (err) {
        // ignore and try next selector
      }
    }
    await sleep(100);
  }
  console.log(`Not found / not clicked: ${name}`);
  return false;
}

/** autoScrollToBottom: trigger lazy-load */
async function autoScrollToBottom(page, step = 800, delay = 200, maxScrollTime = 12000) {
  const start = Date.now();
  try {
    await page.evaluate(async (step, delay, startTime, maxScrollTime) => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let lastHeight = document.body.scrollHeight || document.documentElement.scrollHeight || 0;
      while (true) {
        window.scrollBy(0, step);
        await sleep(delay);
        const newHeight = document.body.scrollHeight || document.documentElement.scrollHeight || 0;
        if (newHeight === lastHeight) break;
        lastHeight = newHeight;
        if (Date.now() - startTime > maxScrollTime) break;
      }
    }, step, delay, start, maxScrollTime);
  } catch (e) {}
  await sleep(100);
}

/** waitForStableHeight: poll تا ارتفاع واقعی ثابت شود - محاسبه دقیق محتوای نمایش داده شده */
async function waitForStableHeight(page, maxWait = 8000, stableFor = 700) {
  const start = Date.now();
  let last = -1;
  let stableSince = null;

  while (Date.now() - start < maxWait) {
    const current = await page.evaluate(() => {
      try {
        // محاسبه ارتفاع واقعی محتوای نمایش داده شده
        // استفاده از offsetHeight که ارتفاع واقعی المان را نشان می‌دهد
        const body = document.body;
        const html = document.documentElement;
        
        // ارتفاع از offsetHeight (ارتفاع واقعی محتوا)
        const bodyOffset = body ? body.offsetHeight : 0;
        const htmlOffset = html ? html.offsetHeight : 0;
        const bodyScroll = body ? body.scrollHeight : 0;
        const htmlScroll = html ? html.scrollHeight : 0;
        
        // پیدا کردن آخرین المان قابل مشاهده
        let maxVisibleBottom = 0;
        const mainContainer = document.querySelector('main, .main-content, [role="main"], .content, .container') || body;
        
        if (mainContainer) {
          try {
            const rect = mainContainer.getBoundingClientRect();
            const scrollTop = window.scrollY || document.documentElement.scrollTop;
            maxVisibleBottom = Math.ceil(rect.bottom + scrollTop);
          } catch(e){}
        }
        
        // بررسی المان‌های اصلی در body
        try {
          const bodyChildren = Array.from(body?.children || []);
          for (const el of bodyChildren) {
            try {
              const r = el.getBoundingClientRect();
              if (r && r.height > 0 && r.bottom > 0) {
                const scrollTop = window.scrollY || document.documentElement.scrollTop;
                const bottom = Math.ceil(r.bottom + scrollTop);
                if (bottom > maxVisibleBottom) maxVisibleBottom = bottom;
              }
            } catch(e){}
          }
        } catch(e){}
        
        // استفاده از کوچک‌ترین مقدار منطقی
        // اول offsetHeight را چک می‌کنیم (ارتفاع واقعی)
        const realHeight = Math.max(bodyOffset, htmlOffset, maxVisibleBottom);
        const scrollHeight = Math.max(bodyScroll, htmlScroll);
        
        // استفاده از مقدار کوچک‌تر یا maxVisibleBottom (که دقیق‌تر است)
        return Math.min(scrollHeight, Math.max(realHeight, maxVisibleBottom || 800));
      } catch(e){
        // fallback ساده
        const scrollH = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
        const offsetH = Math.max(document.body?.offsetHeight || 0, document.documentElement?.offsetHeight || 0);
        return Math.min(scrollH, Math.max(offsetH, window.innerHeight || 800));
      }
    });

    if (current === last) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince >= stableFor) return current;
    } else {
      stableSince = null;
    }
    last = current;
    await sleep(200);
  }
  
  // fallback نهایی
  const fallback = await page.evaluate(() => {
    const offsetH = Math.max(document.body?.offsetHeight || 0, document.documentElement?.offsetHeight || 0);
    const scrollH = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
    const viewport = window.innerHeight || 900;
    // استفاده از offsetHeight که دقیق‌تر است، با حداکثر محدودیت
    return Math.min(Math.max(offsetH, scrollH), Math.max(viewport * 2, 800));
  });
  
  return last > 0 ? last : fallback;
}

/** captureFullSmart: اندازه دقیق + single یا slice با محدودیت‌های جدید (عرض <= MAX_WIDTH) */
async function captureFullSmart(page, baseFilepath, maxSingle = SINGLE_SHOT_MAX_HEIGHT, sliceHeight = SLICE_HEIGHT) {
  await enforceStandardViewport(page, MAX_WIDTH, 900);

  const dims = await page.evaluate(() => {
    const w = Math.max(document.documentElement.clientWidth || 0, document.body.scrollWidth || 0, document.documentElement.scrollWidth || 0);
    return { width: Math.min(w || 1200, 1280) };
  }).catch(()=>({ width: 1200 }));

  const fullHeight = Math.max(800, await waitForStableHeight(page, 10000, 700));
  const width = Math.min(dims.width || 1200, MAX_WIDTH);

  console.log(`Computed fullHeight=${fullHeight}, width=${width}`);

  // بازگشت به بالای صفحه برای عکس‌برداری کامل
  try { await page.evaluate(() => { window.scrollTo(0, 0); }); } catch(e){}
  await sleep(100);

  if (fullHeight <= maxSingle) {
    // تنظیم viewport به اندازه دقیق محتوای واقعی صفحه
    const viewportHeight = Math.min(fullHeight, 4000);
    try { 
      await page.setViewport({ width, height: viewportHeight, deviceScaleFactor: 1 }); 
    } catch(e){}
    await sleep(150);
    
    // مطمئن شویم که در بالای صفحه هستیم
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await sleep(100);
    
    // گرفتن عکس viewport که دقیقاً به اندازه محتوای واقعی است
    await page.screenshot({ 
      path: baseFilepath, 
      fullPage: false  // فقط viewport را می‌گیرد که به اندازه fullHeight تنظیم شده
    });
    
    console.log(`Captured single shot: ${baseFilepath} (${fullHeight}px height, ${width}px width)`);
    return [baseFilepath];
  }

  // slice fallback - تقسیم صفحه به قطعات
  const parts = [];
  const totalParts = Math.ceil(fullHeight / sliceHeight);

  for (let i = 0; i < totalParts; ++i) {
    const startY = i * sliceHeight;
    const endY = Math.min(startY + sliceHeight, fullHeight);
    const currentSliceHeight = endY - startY;
    const partPath = baseFilepath.replace(/\.png$/, `_part${i+1}.png`);

    // تنظیم viewport به اندازه slice برای گرفتن دقیق آن قسمت
    try { 
      await page.setViewport({ width, height: currentSliceHeight + 50, deviceScaleFactor: 1 }); 
    } catch(e){}
    await sleep(100);

    // اسکرول به موقعیت شروع slice تا آن قسمت در viewport قرار بگیرد
    try { 
      await page.evaluate((scrollY) => { window.scrollTo(0, scrollY); }, startY); 
    } catch(e){}
    await sleep(200);

    // گرفتن عکس viewport که شامل محتوای slice است
    try {
      await page.screenshot({ path: partPath, fullPage: false });
    } catch (e) {
      // fallback: استفاده از clip
      try {
        await page.screenshot({ 
          path: partPath, 
          clip: { 
            x: 0, 
            y: 0, 
            width: width, 
            height: currentSliceHeight 
          } 
        });
      } catch (err) {
        console.log('Failed to capture part', i+1, err && err.message ? err.message : err);
        continue;
      }
    }

    parts.push(partPath);
    console.log(`Captured part ${i+1}/${totalParts}: ${partPath} (y: ${startY}-${endY})`);
  }
  
  // بازگشت به بالای صفحه بعد از تمام شدن
  try { await page.evaluate(() => { window.scrollTo(0, 0); }); } catch(e){}

  return parts;
}

async function captureTabsAndSend() {
  try {
    const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222' });

    const targets = await browser.targets();
    const pageTargets = targets.filter(t => t.type() === 'page');
    const pages = [];
    for (const t of pageTargets) {
      try {
        const p = await t.page();
        if (p) {
          const u = await (async () => { try { return p.url(); } catch(e){ return null; }} )();
          if (u && !u.startsWith('about:') && !u.startsWith('chrome://') && u !== 'about:blank') {
            pages.push(p);
          }
        }
      } catch (e) { /* ignore */ }
    }

    if (!pages.length) {
      console.log('No user pages found to capture.');
      await browser.disconnect();
      return;
    }

    console.log(`Found ${pages.length} pages to process.`);

    const timestamp = Date.now(); // برای یکتا کردن اسم فایل
    const batchDir = path.join(SCREENSHOT_DIR, new Date().toISOString().replace(/[:.]/g, "-"));
    fs.mkdirSync(batchDir, { recursive: true });

    const allImages = [];

    for (let i = 0; i < pages.length; ++i) {
      const page = pages[i];
      let url = 'unknown';
      try { url = page.url(); } catch(e){}
      console.log(`Processing tab ${i+1}/${pages.length}: ${url}`);

      try {
        try { await page.bringToFront(); } catch(e){}
        await enforceStandardViewport(page, MAX_WIDTH, 900);

        // reload to apply desktop layout if needed
        await page.reload({ waitUntil: 'domcontentloaded' }).catch(()=>{});
        await sleep(200);

        // close overlays
        await page.keyboard.press('Escape').catch(()=>{});
        await page.evaluate(() => {
          document.querySelectorAll('.overlay, .modal-backdrop, .mobile-menu, .drawer, .offcanvas-backdrop').forEach(n => { try { n.remove(); } catch(e){} });
        }).catch(()=>{});
        await sleep(150);

        // click sequence
        await safeClick(
          page,
          ['div.DetailLanding_btnPlus__c8UOA button.btn.btn-secondary.btn-sm', 'button.btn.btn-secondary.btn-sm'],
          'اطلاعات بیشتر',
          5000,
          'اطلاعات بیشتر +'
        );

        await safeClick(
          page,
          ['div.DetailLanding_btnPlus__c8UOA button.btn.btn-sm.btn-success.me-2', 'button.btn.btn-sm.btn-success.me-2'],
          'زیرمجموعه',
          5000,
          'زیرمجموعه ها CTR'
        );

        await sleep(1000);

        await safeClick(
          page,
          ['button.btn.btn-warning.me-2[style*="color: rgb(255, 255, 255)"]', 'button.btn.btn-warning.me-2', 'button.btn.btn-warning'],
          'اطلاعات پارامتر فیکس شده',
          3000,
          'اطلاعات پارامتر فیکس شده (اختیاری)'
        );

        await sleep(300);
        try { await page.waitForNetworkIdle({ idleTime: 600, timeout: 5000 }); } catch(e){}

        // trigger lazy loads
        await autoScrollToBottom(page, 800, 200, 9000);
        
        // بازگشت به بالای صفحه برای محاسبه صحیح ارتفاع کامل
        try { await page.evaluate(() => { window.scrollTo(0, 0); }); } catch(e){}
        await sleep(200);

        // extract raw title text from span.DetailLanding_title__7HPfO or fallback to document.title
        let rawTitleText = null;
        try {
          rawTitleText = await page.evaluate(() => {
            const el = document.querySelector('span.DetailLanding_title__7HPfO');
            if (el && el.innerText && el.innerText.trim()) return el.innerText.trim();
            const alt = document.querySelector('[class*="DetailLanding_title"]');
            if (alt && alt.innerText) return alt.innerText.trim();
            return null;
          });
        } catch (e) {
          rawTitleText = null;
        }

        if (!rawTitleText) {
          try { rawTitleText = await page.title(); } catch(e) { rawTitleText = `tab_${i+1}`; }
        }

        let extracted = extractNameFromText(rawTitleText) || '';
        extracted = extracted.trim();
        if (!extracted) {
          extracted = (rawTitleText || `tab_${i+1}`).split(/\s+/).slice(-2).join(" ");
        }

        const filenameCore = safeName(extracted) || `tab_${i+1}`;
        // make filename unique with timestamp + tab index to avoid overwrite on disk
        const uniqueNameBase = `${filenameCore}_${timestamp}_tab${i+1}`;
        const baseFilepath = path.join(batchDir, `${uniqueNameBase}.png`);

        // capture (single or parts)
        const produced = await captureFullSmart(page, baseFilepath, SINGLE_SHOT_MAX_HEIGHT, SLICE_HEIGHT);
        // push produced paths
        allImages.push({ paths: produced, caption: extracted });

        console.log(`Done tab ${i+1}: produced ${produced.length} file(s).`);

      } catch (err) {
        console.log('Error while processing tab:', err && err.message ? err.message : err);
      }
    }

    await browser.disconnect();

    // ارسال همه تصاویر — هر مسیر با کپشنِ استخراج‌شده (بدون tab و بدون پسوند)
    console.log('Sending images to Telegram, count=', allImages.reduce((s, it) => s + it.paths.length, 0));
    for (const item of allImages) {
      for (let p of item.paths) {
        try {
          // caption only the extracted name (no suffix, no .png)
          await bot.sendPhoto(CHAT_ID, p, { caption: item.caption });
          await sleep(200);
        } catch (e) {
          console.log('Telegram send error:', e && e.message ? e.message : e);
        }
      }
    }
    await bot.sendMessage(CHAT_ID, "_____________________________________");
    console.log('All done.');

  } catch (err) {
    console.error('Fatal error:', err && err.message ? err.message : err);
  }
}

captureTabsAndSend();