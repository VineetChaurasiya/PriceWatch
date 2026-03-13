import { GoogleGenAI, Type } from '@google/genai';
import * as cheerio from 'cheerio';

async function run() {
  const url = 'https://shop.amul.com/en/product/amul-organic-almonds-250-g';
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });
  const html = await response.text();
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe, img, svg, video, audio').remove();
  const textContent = $('body').text().replace(/\s+/g, ' ').trim().substring(0, 20000);

  const prompt = `
    You are a product monitoring assistant. I will provide you with the text content of a product webpage.
    Your task is to extract the current price of the product and its availability status.
    
    Webpage text:
    ${textContent}
  `;

  const aiResponse = await ai.models.generateContent({
    model: 'gemini-3.1-flash-preview',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          price: {
            type: Type.NUMBER,
            description: "The current price of the product. If not found, return null."
          },
          isAvailable: {
            type: Type.BOOLEAN,
            description: "True if the product is in stock or available to purchase, false otherwise."
          }
        }
      }
    }
  });
  console.log(aiResponse.text);
}
run().catch(console.error);
