/**
 * routes/scraper.js
 * ------------------------------------------------------------------
 * Declares the REST API surface and wires each endpoint to its
 * corresponding controller function. Kept intentionally thin.
 * ------------------------------------------------------------------
 */

const express = require('express');
const router = express.Router();

const {
  handleScrape,
  handleGetProducts,
  handleExportCsv,
  handleExportJson,
} = require('../controllers/scraperController');

// GET /api/scrape        -> scrape the target site fresh, return products
router.get('/scrape', handleScrape);

// GET /api/products       -> return the cached product list
router.get('/products', handleGetProducts);

// GET /api/export/csv     -> download cached products as CSV
router.get('/export/csv', handleExportCsv);

// GET /api/export/json    -> download cached products as JSON
router.get('/export/json', handleExportJson);

module.exports = router;
