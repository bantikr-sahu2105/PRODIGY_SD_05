/**
 * server.js
 * ------------------------------------------------------------------
 * Application entry point.
 *
 * Responsibilities:
 *   1. Load environment variables
 *   2. Configure the Express application (middleware, static assets)
 *   3. Mount API routes
 *   4. Register a centralized error-handling middleware
 *   5. Start the HTTP server
 *
 * All scraping / business logic lives in services & controllers,
 * NOT in this file, to keep the entry point thin and readable.
 * ------------------------------------------------------------------
 */

require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');

const scraperRoutes = require('./routes/scraper');

const app = express();
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Ensure required folders exist (exports/ and data/) so the app never
// crashes on first run just because a directory is missing.
// ---------------------------------------------------------------------------
['exports', 'data'].forEach((dir) => {
  const fullPath = path.join(__dirname, dir);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// Core middleware
// ---------------------------------------------------------------------------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve the frontend (public/) as static assets
app.use(express.static(path.join(__dirname, 'public')));

// Allow the browser to directly download previously-exported files
app.use('/exports', express.static(path.join(__dirname, 'exports')));

// ---------------------------------------------------------------------------
// API routes
// ---------------------------------------------------------------------------
app.use('/api', scraperRoutes);

// Fallback: serve the dashboard for any unknown non-API route (SPA-style)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------------------------------------------------------------------
// 404 handler (for unmatched /api/* routes)
// ---------------------------------------------------------------------------
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: `API route not found: ${req.method} ${req.originalUrl}`,
  });
});

// ---------------------------------------------------------------------------
// Centralized error-handling middleware
// Any controller that calls next(err) will end up here.
// ---------------------------------------------------------------------------
app.use((err, req, res, next) => {
  console.error('[Unhandled Error]', err.stack || err.message);

  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log('======================================================');
  console.log(`  Web Scraper Dashboard running on http://localhost:${PORT}`);
  console.log(`  Target site: ${process.env.BASE_URL || 'https://books.toscrape.com'}`);
  console.log('======================================================');
});

module.exports = app;
