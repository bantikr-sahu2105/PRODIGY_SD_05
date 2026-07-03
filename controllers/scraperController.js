/**
 * controllers/scraperController.js
 * ------------------------------------------------------------------
 * Thin request/response layer. Controllers translate HTTP requests
 * into calls against the service layer, and translate service
 * results/errors back into HTTP responses. No scraping logic or
 * file-writing logic lives here — that belongs in services/ and
 * utils/ respectively.
 * ------------------------------------------------------------------
 */

const scraperService = require('../services/scraperService');
const { exportToCsv } = require('../utils/csvExporter');
const { exportToJson } = require('../utils/jsonExporter');

/**
 * GET /api/scrape
 * Triggers a fresh scrape of the target website and returns the
 * resulting products + stats. Also refreshes the in-memory/disk cache.
 */
async function handleScrape(req, res, next) {
  try {
    const products = await scraperService.scrapeAllProducts();
    const stats = scraperService.computeStats(products);

    res.status(200).json({
      success: true,
      message: `Scraped ${products.length} products successfully.`,
      scrapedAt: new Date().toISOString(),
      stats,
      products,
    });
  } catch (err) {
    err.statusCode = err.statusCode || 502; // Bad Gateway: upstream site issue
    next(err);
  }
}

/**
 * GET /api/products
 * Returns whatever is currently cached (in memory, or loaded from
 * disk) without hitting the network. If nothing has been scraped
 * yet, responds with an empty list and a helpful message rather
 * than an error.
 */
async function handleGetProducts(req, res, next) {
  try {
    const cache = scraperService.getCachedProducts();
    const stats = scraperService.computeStats(cache.products);

    res.status(200).json({
      success: true,
      message: cache.products.length
        ? `Returning ${cache.products.length} cached products.`
        : 'No products cached yet. Trigger a scrape via /api/scrape first.',
      lastScrapedAt: cache.lastScrapedAt,
      stats,
      products: cache.products,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/export/csv
 * Exports the currently cached products to CSV and streams the
 * resulting file back to the client as a download.
 */
async function handleExportCsv(req, res, next) {
  try {
    const cache = scraperService.getCachedProducts();

    if (!cache.products.length) {
      const err = new Error('No products to export yet. Please scrape data first.');
      err.statusCode = 400;
      throw err;
    }

    const filePath = await exportToCsv(cache.products);
    res.download(filePath, 'products.csv', (err) => {
      if (err) next(err);
    });
  } catch (err) {
    err.statusCode = err.statusCode || 500;
    next(err);
  }
}

/**
 * GET /api/export/json
 * Exports the currently cached products to JSON and streams the
 * resulting file back to the client as a download.
 */
async function handleExportJson(req, res, next) {
  try {
    const cache = scraperService.getCachedProducts();

    if (!cache.products.length) {
      const err = new Error('No products to export yet. Please scrape data first.');
      err.statusCode = 400;
      throw err;
    }

    const filePath = await exportToJson(cache.products);
    res.download(filePath, 'products.json', (err) => {
      if (err) next(err);
    });
  } catch (err) {
    err.statusCode = err.statusCode || 500;
    next(err);
  }
}

module.exports = {
  handleScrape,
  handleGetProducts,
  handleExportCsv,
  handleExportJson,
};
