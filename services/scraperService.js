/**
 * services/scraperService.js
 * ------------------------------------------------------------------
 * All scraping business logic lives here. Nothing in this file knows
 * about Express (req/res) — it just fetches HTML, parses it with
 * Cheerio, and returns plain JavaScript data structures.
 *
 * Target site: https://books.toscrape.com
 * This site is explicitly built and maintained by Zyte as a public
 * sandbox for practicing web scraping, so it is safe and appropriate
 * for this educational project.
 *
 * Strategy:
 *   1. Fetch the homepage and read the category sidebar to get a list
 *      of category names + URLs.
 *   2. For a bounded number of categories (MAX_CATEGORIES), visit each
 *      category's paginated listing pages (up to MAX_PAGES_PER_CATEGORY)
 *      and parse every product card (.product_pod).
 *   3. Normalize each product into a flat, UI-friendly object.
 *   4. Cache the aggregated result in memory (and on disk) so that
 *      /api/products can serve instantly without re-scraping.
 * ------------------------------------------------------------------
 */

const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');

const BASE_URL = process.env.BASE_URL || 'https://books.toscrape.com';
const MAX_CATEGORIES = parseInt(process.env.MAX_CATEGORIES, 10) || 8;
const MAX_PAGES_PER_CATEGORY = parseInt(process.env.MAX_PAGES_PER_CATEGORY, 10) || 2;
const REQUEST_DELAY_MS = parseInt(process.env.REQUEST_DELAY_MS, 10) || 250;
const REQUEST_TIMEOUT_MS = parseInt(process.env.REQUEST_TIMEOUT_MS, 10) || 10000;

const CACHE_FILE = path.join(__dirname, '..', 'data', 'cache.json');

// In-memory cache so repeated /api/products calls are instant.
let productCache = {
  products: [],
  lastScrapedAt: null,
};

// Maps the CSS class books.toscrape.com uses for star ratings
// (e.g. "star-rating Three") to a numeric value.
const RATING_WORD_TO_NUMBER = {
  One: 1,
  Two: 2,
  Three: 3,
  Four: 4,
  Five: 5,
};

/**
 * Small helper to politely pace outgoing requests so we don't
 * hammer the target server with a burst of concurrent calls.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wraps axios.get with a sane timeout + descriptive error message,
 * so callers get a clean error instead of a raw axios stack trace.
 */
async function fetchHtml(url) {
  try {
    const response = await axios.get(url, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        // A descriptive UA is good scraping etiquette.
        'User-Agent': 'Mozilla/5.0 (compatible; EducationalScraperBot/1.0; +https://books.toscrape.com)',
      },
    });
    return response.data;
  } catch (err) {
    if (err.code === 'ECONNABORTED') {
      throw new Error(`Request to ${url} timed out after ${REQUEST_TIMEOUT_MS}ms`);
    }
    if (err.response) {
      throw new Error(`Website responded with status ${err.response.status} for ${url}`);
    }
    throw new Error(`Network error while fetching ${url}: ${err.message}`);
  }
}

/**
 * Resolves a relative href/src found in the HTML against the page
 * it was found on, returning a fully-qualified absolute URL.
 */
function resolveUrl(relativeUrl, pageUrl) {
  try {
    return new URL(relativeUrl, pageUrl).href;
  } catch {
    return relativeUrl;
  }
}

/**
 * Parses the homepage sidebar to build a list of
 * { name, url } category entries.
 */
async function getCategories() {
  const html = await fetchHtml(`${BASE_URL}/index.html`);
  const $ = cheerio.load(html);
  const categories = [];

  $('.side_categories ul.nav-list > li > ul > li > a').each((_, el) => {
    const name = $(el).text().trim();
    const href = $(el).attr('href');
    if (name && href) {
      categories.push({
        name,
        url: resolveUrl(href, `${BASE_URL}/index.html`),
      });
    }
  });

  return categories;
}

/**
 * Parses a single category listing page and extracts all product
 * cards on it, tagging each with the given category name.
 * Also returns the URL of the "next" page, if pagination exists.
 */
function parseListingPage(html, pageUrl, categoryName) {
  const $ = cheerio.load(html);
  const products = [];

  $('.product_pod').each((_, el) => {
    const card = $(el);

    const titleAnchor = card.find('h3 a');
    const name = titleAnchor.attr('title') || titleAnchor.text().trim();
    const relativeProductUrl = titleAnchor.attr('href');
    const productUrl = resolveUrl(relativeProductUrl, pageUrl);

    const priceText = card.find('.price_color').text().trim();
    // Site uses a currency symbol (£) — strip anything that isn't
    // a digit or a decimal point before parsing.
    const price = parseFloat(priceText.replace(/[^0-9.]/g, '')) || 0;

    const ratingClass = card.find('.star-rating').attr('class') || '';
    const ratingWord = ratingClass.replace('star-rating', '').trim();
    const rating = RATING_WORD_TO_NUMBER[ratingWord] || 0;

    const availabilityText = card.find('.instock.availability').text().trim();
    const inStock = /in stock/i.test(availabilityText);

    const relativeImageUrl = card.find('img').attr('src');
    const imageUrl = resolveUrl(relativeImageUrl, pageUrl);

    products.push({
      name,
      price,
      currency: 'GBP',
      rating,
      availability: inStock ? 'In Stock' : 'Out of Stock',
      category: categoryName,
      imageUrl,
      productUrl,
    });
  });

  // Determine if there's a "next" page for this category.
  const nextHref = $('.pager .next a').attr('href');
  const nextPageUrl = nextHref ? resolveUrl(nextHref, pageUrl) : null;

  return { products, nextPageUrl };
}

/**
 * Scrapes a single category, following pagination up to
 * MAX_PAGES_PER_CATEGORY pages.
 */
async function scrapeCategory(category) {
  const allProducts = [];
  let currentUrl = category.url;
  let pagesVisited = 0;

  while (currentUrl && pagesVisited < MAX_PAGES_PER_CATEGORY) {
    const html = await fetchHtml(currentUrl);
    const { products, nextPageUrl } = parseListingPage(html, currentUrl, category.name);

    allProducts.push(...products);
    pagesVisited += 1;
    currentUrl = nextPageUrl;

    if (currentUrl) {
      // Be polite to the target server between page requests.
      await sleep(REQUEST_DELAY_MS);
    }
  }

  return allProducts;
}

/**
 * Orchestrates a full scrape run:
 *   - fetch category list
 *   - scrape each category (bounded by MAX_CATEGORIES)
 *   - flatten + de-duplicate results
 *   - persist to memory cache and disk
 *
 * Returns the freshly scraped product array.
 */
async function scrapeAllProducts() {
  const categories = await getCategories();

  if (!categories.length) {
    throw new Error('No categories found on the target site. It may be unavailable or its markup has changed.');
  }

  const categoriesToScrape = categories.slice(0, MAX_CATEGORIES);
  const allProducts = [];

  for (const category of categoriesToScrape) {
    try {
      const categoryProducts = await scrapeCategory(category);
      allProducts.push(...categoryProducts);
    } catch (err) {
      // Don't let one bad category kill the entire scrape run —
      // log it and continue with the rest.
      console.warn(`[scraperService] Skipping category "${category.name}": ${err.message}`);
    }
    await sleep(REQUEST_DELAY_MS);
  }

  if (!allProducts.length) {
    throw new Error('Scrape completed but no products were found. The site structure may have changed.');
  }

  // De-duplicate by productUrl, just in case a book appears under
  // more than one category page.
  const uniqueByUrl = new Map();
  allProducts.forEach((p) => uniqueByUrl.set(p.productUrl, p));
  const dedupedProducts = Array.from(uniqueByUrl.values());

  productCache = {
    products: dedupedProducts,
    lastScrapedAt: new Date().toISOString(),
  };

  persistCacheToDisk();

  return dedupedProducts;
}

/**
 * Writes the current in-memory cache to data/cache.json so that
 * products survive a server restart without requiring a re-scrape.
 */
function persistCacheToDisk() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(productCache, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`[scraperService] Could not persist cache to disk: ${err.message}`);
  }
}

/**
 * Loads a previously persisted cache from disk into memory, if present.
 * Called once at startup (lazily, on first /api/products call).
 */
function loadCacheFromDisk() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, 'utf-8');
      productCache = JSON.parse(raw);
    }
  } catch (err) {
    console.warn(`[scraperService] Could not load cache from disk: ${err.message}`);
  }
}

/**
 * Returns the currently cached products (loading from disk first
 * if the in-memory cache is empty, e.g. right after a server restart).
 */
function getCachedProducts() {
  if (!productCache.products.length) {
    loadCacheFromDisk();
  }
  return productCache;
}

/**
 * Computes summary statistics used by the dashboard's stat cards.
 */
function computeStats(products) {
  if (!products.length) {
    return {
      totalProducts: 0,
      averagePrice: 0,
      highestPrice: 0,
      lowestPrice: 0,
      averageRating: 0,
    };
  }

  const prices = products.map((p) => p.price);
  const ratings = products.map((p) => p.rating);

  const sum = (arr) => arr.reduce((acc, val) => acc + val, 0);

  return {
    totalProducts: products.length,
    averagePrice: Number((sum(prices) / prices.length).toFixed(2)),
    highestPrice: Number(Math.max(...prices).toFixed(2)),
    lowestPrice: Number(Math.min(...prices).toFixed(2)),
    averageRating: Number((sum(ratings) / ratings.length).toFixed(2)),
  };
}

module.exports = {
  scrapeAllProducts,
  getCachedProducts,
  computeStats,
};
