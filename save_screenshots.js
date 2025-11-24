
const puppeteer = require('puppeteer-core');
const TelegramBot = require('node-telegram-bot-api');
const { SocksProxyAgent } = require('socks-proxy-agent');
const fs = require('fs');
const path = require('path');
const os = require('os');

// ----------------------- تنظیمات -----------------------
const TELEGRAM_TOKEN = "8032637984:AAHDizAaZJLtBVLUwO7haq3-PlHYKVaLaQQ";        // توکن ربات
const CHAT_ID = 554864065;              // chat id عددی
const SOCKS5 = "socks5://127.0.0.1:10808"; // پورت SOCKS5 v2ray
const SCREENSHOT_DIR = path.join(__dirname, "screenshots");
// --------------------------------------------------------

const agent = new SocksProxyAgent(SOCKS5);
const bot = new TelegramBot(TELEGRAM_TOKEN, {
  polling: false,
  request: { agent }
});

function safeName(name) {
  return name.replace(/[\/\\:?<>|"]/g, "_").slice(0, 150);
}

async function captureTabsAndSend() {
  try {
    // وصل شدن به Chrome Debugging
    const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222' });
    const pages = await browser.pages();
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const batchDir = path.join(SCREENSHOT_DIR, timestamp);
    fs.mkdirSync(batchDir, { recursive: true });

    const takenImages = [];

    // پردازش تب‌ها به صورت async با concurrency بالا
    await Promise.all(pages.map(async (page, index) => {
      const url = page.url();
      if (!url || url.startsWith('chrome://') || url.startsWith('about:')) return;

      try {
        console.log(`Refreshing: ${url}`);
        await page.reload({ waitUntil: 'domcontentloaded' }); // سریعتر از networkidle2

        // کلیک روی دکمه "اطلاعات بیشتر +"
        try {
          const moreInfoButton = await page.$('button.btn.btn-secondary.btn-sm');
          if (moreInfoButton) {
            console.log(`Clicking "اطلاعات بیشتر +" button`);
            await moreInfoButton.click();
            await page.waitForTimeout(1000); // صبر برای بارگذاری
          }
        } catch (err) {
          console.log("Could not click 'اطلاعات بیشتر +' button:", err.message);
        }

        // کلیک روی دکمه "زیرمجموعه ها CTR"
        try {
          const subsetButton = await page.$('button.btn.btn-sm.btn-success.me-2');
          if (subsetButton) {
            console.log(`Clicking "زیرمجموعه ها CTR" button`);
            await subsetButton.click();
            await page.waitForTimeout(1000); // صبر برای بارگذاری
          }
        } catch (err) {
          console.log("Could not click 'زیرمجموعه ها CTR' button:", err.message);
        }

        // کلیک روی دکمه "اطلاعات پارامتر فیکس شده" (اختیاری)
        try {
          const fixedParamButton = await page.$('button.btn.btn-warning.me-2[style*="color: rgb(255, 255, 255)"]');
          if (fixedParamButton) {
            console.log(`Clicking "اطلاعات پارامتر فیکس شده" button`);
            await fixedParamButton.click();
            await page.waitForTimeout(1000); // صبر برای بارگذاری
          }
        } catch (err) {
          console.log("'اطلاعات پارامتر فیکس شده' button not found (optional)");
        }

        // صبر برای نمایش کامل نتیجه
        await page.waitForTimeout(2000); // صبر اضافی برای اطمینان از نمایش کامل
        await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => {}); // صبر برای اتمام درخواست‌های شبکه

        // گرفتن اسکرین‌شات
        let title = await page.title().catch(() => `tab_${index+1}`);
        const filename = safeName(title) + ".png";
        const filepath = path.join(batchDir, filename);
        await page.screenshot({ path: filepath, fullPage: true });
        takenImages.push(filepath);
      } catch (err) {
        console.log("Error on page:", err.message);
      }
    }));

    await browser.disconnect();

    console.log("All screenshots taken. Sending to Telegram...");

    // ارسال همه عکس‌ها یکجا
    for (let img of takenImages) {
      await bot.sendPhoto(CHAT_ID, img, {
        caption: `📸 Screenshot: ${path.basename(img)}`
      });
    }
    await bot.sendMessage(CHAT_ID, "_____________________________________")

    console.log("All images sent successfully!");

  } catch (err) {
    console.error("Fatal error:", err);
  }
}

// اجرا یکبار
captureTabsAndSend();

// اگر خواستی هر 10 دقیقه اجرا بشه:
// setInterval(captureTabsAndSend, 10 * 60 * 1000);
