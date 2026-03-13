import 'dotenv/config';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import db, { initDb } from './src/db.js';
import * as cheerio from 'cheerio';
import nodemailer from 'nodemailer';
import * as fs from 'fs';

const app = express();
const PORT = 3000;

app.set('json replacer', (key: string, value: any) =>
  typeof value === 'bigint' ? Number(value) : value
);

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.example.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

app.use(express.json());

// API Routes
app.get('/api/monitors', async (req, res) => {
  const rs = await db.execute('SELECT * FROM monitors ORDER BY created_at DESC');
  res.json(rs.rows);
});

app.post('/api/monitors', async (req, res) => {
  const { url, target_price, check_availability, notify_push, email } = req.body;
  
  // Do an initial check to set the baseline state
  let initialPrice = null;
  let initialAvailability: number | null = null;
  
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5'
      }
    });
    if (response.ok) {
      const html = await response.text();
      const result = extractProductInfo(html);
      initialPrice = result.price;
      initialAvailability = result.isAvailable ? 1 : 0;
      
      // Prevent false positives on initial check
      if (initialPrice === null && result.isAvailable) {
        initialAvailability = null; // Default to unknown if we can't verify
      }
    }
  } catch (err) {
    console.error(`Initial check failed for ${url}:`, err);
  }

  const rs = await db.execute({
    sql: 'INSERT INTO monitors (url, target_price, check_availability, notify_push, email, current_price, is_available) VALUES (?, ?, ?, ?, ?, ?, ?)',
    args: [url, target_price || null, check_availability ? 1 : 0, notify_push ? 1 : 0, email || null, initialPrice, initialAvailability]
  });
  
  const newId = rs.lastInsertRowid ? Number(rs.lastInsertRowid) : null;
  
  if (newId) {
    await db.execute({
      sql: 'INSERT INTO monitor_history (monitor_id, price, is_available) VALUES (?, ?, ?)',
      args: [newId, initialPrice, initialAvailability]
    });
  }
  
  res.json({ id: newId });
});

app.delete('/api/monitors/:id', async (req, res) => {
  await db.execute({ sql: 'DELETE FROM alerts WHERE monitor_id = ?', args: [req.params.id] });
  await db.execute({ sql: 'DELETE FROM monitor_history WHERE monitor_id = ?', args: [req.params.id] });
  await db.execute({ sql: 'DELETE FROM monitors WHERE id = ?', args: [req.params.id] });
  res.json({ success: true });
});

app.get('/api/monitors/:id/history', async (req, res) => {
  const rs = await db.execute({
    sql: 'SELECT * FROM monitor_history WHERE monitor_id = ? ORDER BY created_at ASC',
    args: [req.params.id]
  });
  res.json(rs.rows);
});

app.get('/api/alerts', async (req, res) => {
  const rs = await db.execute(`
    SELECT alerts.*, monitors.url, monitors.notify_push
    FROM alerts 
    LEFT JOIN monitors ON alerts.monitor_id = monitors.id 
    ORDER BY alerts.created_at DESC
  `);
  res.json(rs.rows);
});

app.post('/api/alerts/:id/read', async (req, res) => {
  await db.execute({ sql: 'UPDATE alerts SET is_read = 1 WHERE id = ?', args: [req.params.id] });
  res.json({ success: true });
});

function extractProductInfo(html: string) {
  const $ = cheerio.load(html);
  
  // Check for CAPTCHA or bot detection
  if ($('form[action="/errors/validateCaptcha"]').length > 0 || $('body').text().includes('Enter the characters you see below')) {
    throw new Error('CAPTCHA_DETECTED');
  }

  let price: number | null = null;
  let isAvailable = true;

  // Try to find price in JSON-LD
  const jsonLdScripts = $('script[type="application/ld+json"]');
  jsonLdScripts.each((_, el) => {
    try {
      const data = JSON.parse($(el).html() || '{}');
      const processSchema = (obj: any) => {
        if (!obj) return;
        if (obj['@type'] === 'Product' && obj.offers) {
          const offers = Array.isArray(obj.offers) ? obj.offers : [obj.offers];
          for (const offer of offers) {
            if (offer.price) {
              const p = parseFloat(offer.price);
              if (!isNaN(p)) {
                price = p;
                if (offer.availability) {
                  isAvailable = offer.availability.includes('InStock');
                }
              }
            }
          }
        } else if (typeof obj === 'object') {
          for (const key in obj) {
            processSchema(obj[key]);
          }
        }
      };
      processSchema(data);
    } catch (e) {
      // ignore
    }
  });

  // Try meta tags
  if (price === null) {
    const metaPrice = $('meta[property="product:price:amount"]').attr('content') ||
                      $('meta[name="twitter:data1"]').attr('content');
    if (metaPrice) {
      const p = parseFloat(metaPrice.replace(/[^0-9.]/g, ''));
      if (!isNaN(p)) price = p;
    }
  }

  // Try common CSS selectors
  if (price === null) {
    const priceSelectors = [
      '#corePriceDisplay_desktop_feature_div .a-price-whole',
      '#corePrice_feature_div .a-price-whole',
      '.a-price-whole',
      '#priceblock_ourprice',
      '#priceblock_dealprice',
      '[data-price]', '.price', '.product-price', '[itemprop="price"]',
      '.current-price', '.sale-price', '.regular-price'
    ];

    for (const selector of priceSelectors) {
      const el = $(selector).first();
      if (el.length > 0) {
        let text = el.text() || el.attr('content') || el.attr('data-price') || '';
        // For Amazon .a-price-whole, it might have a decimal point in a separate span, but usually it's just the whole number.
        // We just need to remove commas and non-digits.
        text = text.replace(/,/g, '').replace(/[^0-9.]/g, '');
        const parsed = parseFloat(text);
        if (!isNaN(parsed) && parsed > 0) {
          price = parsed;
          break;
        }
      }
    }
  }

  // Fallback regex
  if (price === null) {
    const bodyText = $('body').text();
    const match = bodyText.match(/(?:Rs\.?|INR|₹|\$|€|£)\s*([0-9,]+\.[0-9]{2})/i);
    if (match && match[1]) {
      const parsed = parseFloat(match[1].replace(/,/g, ''));
      if (!isNaN(parsed) && parsed > 0) {
        price = parsed;
      }
    }
  }

  // Check availability
  const amazonAvailability = $('#availability').text().toLowerCase();
  if (amazonAvailability) {
    if (amazonAvailability.includes('currently unavailable') || amazonAvailability.includes('out of stock')) {
      isAvailable = false;
    } else if (amazonAvailability.includes('in stock')) {
      isAvailable = true;
    }
  } else {
    const outOfStockText = $('body').text().toLowerCase();
    // Be more specific to avoid false positives from related products
    const outOfStockIndicators = [
      'this item is currently out of stock',
      'this product is currently out of stock',
      'currently unavailable.',
      'we don\'t know when or if this item will be back in stock.'
    ];
    
    for (const indicator of outOfStockIndicators) {
      if (outOfStockText.includes(indicator)) {
        isAvailable = false;
        break;
      }
    }
    
    // Also check add to cart buttons
    const addToCartBtn = $('#add-to-cart-button, .add-to-cart, button:contains("Add to Cart")').first();
    if (addToCartBtn.length > 0) {
      if (addToCartBtn.attr('disabled') !== undefined || addToCartBtn.hasClass('disabled')) {
        isAvailable = false;
      }
    }
  }

  return { price, isAvailable };
}

app.post('/api/check-price', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5'
      }
    });

    if (!response.ok) {
      console.error('Fetch failed:', response.statusText);
      return res.status(400).json({ error: `Failed to fetch URL: ${response.statusText}` });
    }

    const html = await response.text();
    const result = extractProductInfo(html);
    
    console.log('Scraped Result:', result);
    res.json(result);
  } catch (error: any) {
    console.error('Error checking price:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/monitors/:id/resume', async (req, res) => {
  await db.execute({ sql: "UPDATE monitors SET status = 'active' WHERE id = ?", args: [req.params.id] });
  res.json({ success: true });
});

// Background Job
async function checkMonitors() {
  const rs = await db.execute("SELECT * FROM monitors WHERE status = 'active'");
  const monitors = rs.rows as any[];
  
  for (const monitor of monitors) {
    try {
      console.log(`Checking monitor ${monitor.id}: ${monitor.url}`);
      const response = await fetch(monitor.url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5'
        }
      });
      
      if (!response.ok) {
        console.error(`Failed to fetch ${monitor.url}: ${response.statusText}`);
        continue;
      }
      
      const html = await response.text();
      const result = extractProductInfo(html);
      
      // Prevent false positives: if we couldn't find a price, don't assume it's available
      // if it was previously out of stock. It might be a CAPTCHA or error page.
      let finalAvailability: number | null = result.isAvailable ? 1 : 0;
      if (result.price === null && result.isAvailable) {
        finalAvailability = monitor.is_available; // Keep previous state (1, 0, or null)
      }
      
      console.log(`Result for ${monitor.id}:`, result);
      
      let alerted = false;
      let alertMessage = '';
      
      if (monitor.check_availability && finalAvailability === 1 && monitor.is_available === 0) {
        alerted = true;
        alertMessage = 'Product is now available!';
      }
      
      if (monitor.target_price && result.price !== null && result.price !== undefined && result.price <= monitor.target_price && finalAvailability === 1) {
        alerted = true;
        alertMessage = `Price dropped to $${result.price}! (Target: $${monitor.target_price})`;
      }
      
      await db.execute({
        sql: 'UPDATE monitors SET current_price = ?, is_available = ?, last_checked = CURRENT_TIMESTAMP WHERE id = ?',
        args: [result.price || null, finalAvailability, monitor.id]
      });
      
      await db.execute({
        sql: 'INSERT INTO monitor_history (monitor_id, price, is_available) VALUES (?, ?, ?)',
        args: [monitor.id, result.price || null, finalAvailability]
      });
        
      if (alerted) {
        await db.execute({ sql: 'INSERT INTO alerts (monitor_id, message) VALUES (?, ?)', args: [monitor.id, alertMessage] });
        await db.execute({ sql: "UPDATE monitors SET status = 'alerted' WHERE id = ?", args: [monitor.id] });
        
        if (monitor.email && process.env.SMTP_HOST && process.env.SMTP_USER) {
          transporter.sendMail({
            from: process.env.SMTP_FROM || '"PriceWatch" <noreply@pricewatch.local>',
            to: monitor.email,
            subject: `PriceWatch Alert: ${alertMessage}`,
            text: `Your monitor for ${monitor.url} triggered an alert:\n\n${alertMessage}\n\nCheck it out here: ${monitor.url}`,
          }).catch(err => console.error('Failed to send email:', err));
        }
      }
      
    } catch (error) {
      console.error(`Error checking monitor ${monitor.id}:`, error);
    }
  }
}

// Run check every 1 minute
setInterval(checkMonitors, 60000);
// Initial check after 5 seconds
setTimeout(checkMonitors, 5000);

async function startServer() {
  await initDb();
  
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
