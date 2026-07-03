/**
 * utils/jsonExporter.js
 * ------------------------------------------------------------------
 * Writes an array of product objects to exports/data.json as
 * pretty-printed JSON.
 * ------------------------------------------------------------------
 */

const fs = require('fs');
const path = require('path');

const EXPORT_PATH = path.join(__dirname, '..', 'exports', 'data.json');

/**
 * Writes the given products array to exports/data.json.
 *
 * @param {Array<Object>} products
 * @returns {Promise<string>} absolute path to the written file
 */
async function exportToJson(products) {
  if (!Array.isArray(products) || products.length === 0) {
    throw new Error('Cannot export JSON: no products available.');
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    totalProducts: products.length,
    products,
  };

  await fs.promises.writeFile(EXPORT_PATH, JSON.stringify(payload, null, 2), 'utf-8');
  return EXPORT_PATH;
}

module.exports = { exportToJson, EXPORT_PATH };
