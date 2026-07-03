# Stackroom — Web Scraping Dashboard

A production-quality web scraping dashboard built with **Node.js, Express, Axios, and Cheerio**. It scrapes live product data from [books.toscrape.com](https://books.toscrape.com) — a public sandbox site explicitly built for practicing web scraping — and presents it in a glassmorphism-styled, filterable, sortable, exportable dashboard.

---

## 1. Installation

```bash
npm install
cp .env.example .env
npm run dev
```

Then open **http://localhost:3000** in your browser and click **"Run scrape"**.

`npm run dev` uses `nodemon` for auto-reload during development. Use `npm start` to run it once in production mode.

---

## 2. Project Architecture

```
web-scraper/
│── package.json
│── server.js                  # Express app bootstrap (thin entry point)
│── .env.example                # Environment variable template
│── routes/
│      scraper.js               # REST route declarations
│── controllers/
│      scraperController.js     # req/res translation layer
│── services/
│      scraperService.js        # Axios + Cheerio scraping logic, caching, stats
│── utils/
│      csvExporter.js           # csv-writer wrapper
│      jsonExporter.js          # JSON file writer
│── public/
│      index.html               # Dashboard markup
│      style.css                # Glassmorphism UI
│      script.js                 # Vanilla JS frontend controller
│── exports/                    # Generated data.csv / data.json land here
│── data/
│      cache.json               # Persisted scrape cache (survives restarts)
```

The project follows a classic **Route → Controller → Service → Utility** layering:

- **Routes** only declare `HTTP method + path → controller function`. No logic.
- **Controllers** translate HTTP requests into service calls and format the JSON/file response. They contain no scraping or file-writing code.
- **Services** hold all business logic: fetching HTML, parsing it, computing stats, and managing the in-memory + on-disk cache.
- **Utils** are small, single-purpose helpers (CSV writing, JSON writing) that services/controllers can reuse anywhere.

This separation means you could swap Cheerio for Puppeteer, or swap CSV for XLSX, by touching only one file.

---

## 3. Why Axios?

Axios is used to perform the actual HTTP `GET` requests against `books.toscrape.com`. It was chosen over the native `fetch` (in older Node versions) because it offers:

- Built-in request **timeouts** (`timeout: REQUEST_TIMEOUT_MS`), so a hung request doesn't stall the whole scrape.
- Automatic JSON handling and clear error objects (`err.response`, `err.code`) that make it easy to distinguish *network failures* from *HTTP error statuses* — used directly in `services/scraperService.js`'s `fetchHtml()`.
- Easy custom headers (a descriptive `User-Agent`), which is good scraping etiquette.

## 4. Why Cheerio?

Cheerio parses the raw HTML string returned by Axios into a **jQuery-like DOM** you can query with familiar CSS selectors (`$('.product_pod')`, `$('h3 a').attr('title')`, etc.) without spinning up a full headless browser. Since books.toscrape.com is server-rendered (no client-side JavaScript needed to see the data), Cheerio is dramatically faster and lighter than a browser-automation tool like Puppeteer — ideal for this use case.

### DOM parsing walkthrough

For every `.product_pod` card on a category listing page, the service extracts:

| Field | Selector | Notes |
|---|---|---|
| Name | `h3 a` (`title` attribute) | The `title` attr holds the untruncated name |
| Price | `.price_color` | Currency symbol stripped, parsed as float |
| Rating | `.star-rating` class name | `"star-rating Three"` → mapped to `3` |
| Availability | `.instock.availability` | Text tested against `/in stock/i` |
| Image | `img[src]` | Resolved to an absolute URL |
| Product URL | `h3 a[href]` | Resolved to an absolute URL |
| Category | *(inherited)* | Taken from the category page being scraped, not the card itself |

Categories are discovered once from the homepage sidebar (`.side_categories`), then each category's paginated listing pages are visited (following the `.pager .next a` link) up to `MAX_PAGES_PER_CATEGORY`.

---

## 5. REST API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/scrape` | Performs a fresh scrape, updates the cache, returns products + stats |
| GET | `/api/products` | Returns the current cache (in-memory, or loaded from `data/cache.json`) without hitting the network |
| GET | `/api/export/csv` | Writes `exports/data.csv` and streams it as a download |
| GET | `/api/export/json` | Writes `exports/data.json` and streams it as a download |

All responses follow a consistent shape: `{ success, message, ...data }`, and errors are funneled through a single Express error-handling middleware in `server.js` so every failure path returns the same JSON error format.

---

## 6. CSV & JSON Generation

- **CSV** (`utils/csvExporter.js`) uses the `csv-writer` package's `createObjectCsvWriter`, mapping each product's fields to the exact column order requested: Product Name, Price, Rating, Availability, Category, Image URL, Product URL.
- **JSON** (`utils/jsonExporter.js`) writes a pretty-printed object containing an `exportedAt` timestamp, a `totalProducts` count, and the full `products` array — using Node's native `fs.promises.writeFile`, no extra dependency needed.

Both are exposed as downloads via `res.download()` in the controller, so the browser saves the file directly instead of just displaying JSON/CSV text.

---

## 7. Error Handling

- **Network errors / timeouts**: `fetchHtml()` in the service layer catches Axios errors and re-throws a clear, human-readable `Error` (timeout vs. bad status vs. connection failure).
- **Website unavailable**: if the homepage or a category page fails to load, the scrape either skips that category (logging a warning) or, if *no* categories/products were found at all, throws a `502 Bad Gateway` that the frontend surfaces as a toast.
- **No products found**: `/api/products` responds successfully with an empty array and a friendly message rather than an error, so the UI can show its "empty shelf" state instead of crashing.
- **Export failures**: both export utilities check for an empty product list up front and throw a `400` with a clear message ("Please scrape data first") before ever touching the filesystem.
- **Frontend**: every `fetch()` call in `script.js` is wrapped in `try/catch`, surfaces failures as toast notifications, and re-enables buttons in a `finally` block so the UI never gets stuck mid-loading.

---

## 8. Complexity Notes

**Scraping (`scrapeAllProducts`)**
- Let `C` = categories scraped (bounded by `MAX_CATEGORIES`), `P` = pages per category (bounded by `MAX_PAGES_PER_CATEGORY`), `N` = products per page (~20 on this site).
- **Time:** `O(C × P × N)` — one HTTP round-trip per page, linear parsing of each page's product cards. Because `C` and `P` are both capped by environment variables, total requests are bounded regardless of site size.
- **Space:** `O(C × P × N)` to hold all parsed products in memory before de-duplication and caching.

**Filtering / Sorting (frontend `applyFiltersAndRender`)**
- **Time:** `O(M log M)` where `M` is the cached product count (filtering is `O(M)`, sorting is `O(M log M)` via native `Array.sort`).
- **Space:** `O(M)` for the filtered result array.

**CSV/JSON export**
- **Time:** `O(M)` — one pass to write each product as a row/object.
- **Space:** `O(M)` for the in-memory array being serialized before it's flushed to disk.

---

## 9. Bonus Features Implemented

- ✅ Dark/Light mode with `localStorage` persistence
- ✅ Toast notifications for success/error states
- ✅ Refresh (cache) vs. Scrape (live) as separate actions
- ✅ Client-side "Load more" pagination
- ✅ On-disk cache (`data/cache.json`) survives server restarts
- ✅ Responsive glassmorphism layout down to mobile widths
- ✅ Reduced-motion support for accessibility

---

## 10. Ethical Scraping Notes

- Only scrapes **books.toscrape.com**, a site built and maintained specifically to be scraped for learning purposes.
- Requests are paced with a configurable delay (`REQUEST_DELAY_MS`) and bounded by `MAX_CATEGORIES` / `MAX_PAGES_PER_CATEGORY` so the app never floods the target server.
- Sends a descriptive `User-Agent` string rather than spoofing a browser.
#   P R O D I G Y _ S D _ 0 5  
 