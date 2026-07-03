/**
 * utils/csvExporter.js
 * ------------------------------------------------------------------
 * Converts an array of product objects into a CSV file on disk
 * using the csv-writer package.
 * ------------------------------------------------------------------
 */

const path = require('path');
const { createObjectCsvWriter } = require('csv-writer');

const EXPORT_PATH = path.join(__dirname, '..', 'exports', 'data.csv');

/**
 * Writes the given products array to exports/data.csv.
 * Column order matches the spec: Name, Price, Rating, Availability,
 * Category, Image URL, Product URL.
 *
 * @param {Array<Object>} products
 * @returns {Promise<string>} absolute path to the written file
 */
async function exportToCsv(products) {
  if (!Array.isArray(products) || products.length === 0) {
    throw new Error('Cannot export CSV: no products available.');
  }

  const csvWriter = createObjectCsvWriter({
    path: EXPORT_PATH,
    header: [
      { id: 'name', title: 'Product Name' },
      { id: 'price', title: 'Price' },
      { id: 'rating', title: 'Rating' },
      { id: 'availability', title: 'Availability' },
      { id: 'category', title: 'Category' },
      { id: 'imageUrl', title: 'Image URL' },
      { id: 'productUrl', title: 'Product URL' },
    ],
  });

  await csvWriter.writeRecords(products);
  return EXPORT_PATH;
}

module.exports = { exportToCsv, EXPORT_PATH };
