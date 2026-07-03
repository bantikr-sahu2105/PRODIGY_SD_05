/**
 * public/script.js
 * ------------------------------------------------------------------
 * Vanilla JS frontend controller for the Stackroom dashboard.
 * Handles: fetching data, rendering product cards, search/filter/sort,
 * client-side pagination ("load more"), CSV/JSON export downloads,
 * theme toggling + persistence, and toast notifications.
 * ------------------------------------------------------------------
 */

(() => {
  'use strict';

  // ---------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------
  const state = {
    allProducts: [],      // full cached/scraped product list from the server
    filteredProducts: [],  // after search + filters + sort applied
    visibleCount: 0,       // how many of filteredProducts are currently rendered
    pageSize: 12,
    isLoading: false,
  };

  const SPINE_COLORS = ['var(--spine-1)', 'var(--spine-2)', 'var(--spine-3)', 'var(--spine-4)', 'var(--spine-5)'];

  // ---------------------------------------------------------------------
  // DOM references
  // ---------------------------------------------------------------------
  const el = {
    themeToggle: document.getElementById('themeToggle'),
    refreshBtn: document.getElementById('refreshBtn'),
    scrapeBtn: document.getElementById('scrapeBtn'),
    emptyScrapeBtn: document.getElementById('emptyScrapeBtn'),

    statTotal: document.getElementById('statTotal'),
    statAvgPrice: document.getElementById('statAvgPrice'),
    statHighPrice: document.getElementById('statHighPrice'),
    statLowPrice: document.getElementById('statLowPrice'),
    statAvgRating: document.getElementById('statAvgRating'),

    searchInput: document.getElementById('searchInput'),
    categoryFilter: document.getElementById('categoryFilter'),
    ratingFilter: document.getElementById('ratingFilter'),
    availabilityFilter: document.getElementById('availabilityFilter'),
    sortSelect: document.getElementById('sortSelect'),

    exportCsvBtn: document.getElementById('exportCsvBtn'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),

    resultMeta: document.getElementById('resultMeta'),
    loadingState: document.getElementById('loadingState'),
    loadingMessage: document.getElementById('loadingMessage'),
    emptyState: document.getElementById('emptyState'),
    productGrid: document.getElementById('productGrid'),
    loadMoreBtn: document.getElementById('loadMoreBtn'),

    toastContainer: document.getElementById('toastContainer'),
  };

  // ---------------------------------------------------------------------
  // Toast notifications
  // ---------------------------------------------------------------------
  function showToast(message, type = 'info', duration = 3800) {
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), duration);
  }

  // ---------------------------------------------------------------------
  // Theme handling (persisted in localStorage)
  // ---------------------------------------------------------------------
  function initTheme() {
    const saved = localStorage.getItem('stackroom-theme');
    const theme = saved || 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('stackroom-theme', next);
  }

  // ---------------------------------------------------------------------
  // Loading / button-disabling helpers
  // ---------------------------------------------------------------------
  function setLoading(isLoading, message) {
    state.isLoading = isLoading;
    el.loadingState.hidden = !isLoading;
    if (message) el.loadingMessage.textContent = message;

    [el.scrapeBtn, el.refreshBtn, el.exportCsvBtn, el.exportJsonBtn].forEach((btn) => {
      btn.disabled = isLoading;
    });

    if (isLoading) {
      el.productGrid.hidden = true;
      el.emptyState.hidden = true;
    }
  }

  // ---------------------------------------------------------------------
  // API calls
  // ---------------------------------------------------------------------
  async function fetchCachedProducts() {
    setLoading(true, 'Loading cached catalogue…');
    try {
      const res = await fetch('/api/products');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'Failed to load products.');

      state.allProducts = data.products || [];
      updateStats(data.stats);
      populateCategoryFilter();
      applyFiltersAndRender();

      if (state.allProducts.length) {
        showToast(data.message, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function runScrape() {
    setLoading(true, 'Scraping books.toscrape.com… this can take a few seconds.');
    try {
      const res = await fetch('/api/scrape');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'Scrape failed.');

      state.allProducts = data.products || [];
      updateStats(data.stats);
      populateCategoryFilter();
      applyFiltersAndRender();
      showToast(data.message, 'success');
    } catch (err) {
      showToast(err.message || 'Network error while scraping. Please try again.', 'error');
    } finally {
      setLoading(false);
    }
  }

  function triggerDownload(url, fallbackMessage) {
    // Uses a hidden anchor so the browser handles the download natively
    // while we still get to show a toast + catch failures via a HEAD-less
    // approach (fetch first to validate, then navigate).
    fetch(url)
      .then((res) => {
        if (!res.ok) return res.json().then((d) => Promise.reject(new Error(d.message)));
        return res.blob();
      })
      .then((blob) => {
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = url.includes('csv') ? 'products.csv' : 'products.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(blobUrl);
        showToast('Download started.', 'success');
      })
      .catch((err) => showToast(err.message || fallbackMessage, 'error'));
  }

  // ---------------------------------------------------------------------
  // Stats
  // ---------------------------------------------------------------------
  function updateStats(stats) {
    if (!stats) return;
    el.statTotal.textContent = stats.totalProducts ?? 0;
    el.statAvgPrice.textContent = `£${(stats.averagePrice ?? 0).toFixed(2)}`;
    el.statHighPrice.textContent = `£${(stats.highestPrice ?? 0).toFixed(2)}`;
    el.statLowPrice.textContent = `£${(stats.lowestPrice ?? 0).toFixed(2)}`;
    el.statAvgRating.textContent = `${(stats.averageRating ?? 0).toFixed(1)} ★`;
  }

  // ---------------------------------------------------------------------
  // Category filter population
  // ---------------------------------------------------------------------
  function populateCategoryFilter() {
    const categories = Array.from(new Set(state.allProducts.map((p) => p.category))).sort();
    const currentValue = el.categoryFilter.value;

    el.categoryFilter.innerHTML = '<option value="">All categories</option>';
    categories.forEach((cat) => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      el.categoryFilter.appendChild(opt);
    });

    if (categories.includes(currentValue)) {
      el.categoryFilter.value = currentValue;
    }
  }

  // ---------------------------------------------------------------------
  // Search + Filter + Sort pipeline
  // ---------------------------------------------------------------------
  function applyFiltersAndRender() {
    const query = el.searchInput.value.trim().toLowerCase();
    const category = el.categoryFilter.value;
    const minRating = el.ratingFilter.value;
    const availability = el.availabilityFilter.value;
    const sortBy = el.sortSelect.value;

    let result = [...state.allProducts];

    if (query) {
      result = result.filter((p) => p.name.toLowerCase().includes(query));
    }
    if (category) {
      result = result.filter((p) => p.category === category);
    }
    if (minRating) {
      result = result.filter((p) => p.rating === Number(minRating));
    }
    if (availability) {
      result = result.filter((p) => p.availability === availability);
    }

    switch (sortBy) {
      case 'price-asc':
        result.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        result.sort((a, b) => b.price - a.price);
        break;
      case 'rating-desc':
        result.sort((a, b) => b.rating - a.rating);
        break;
      case 'name-asc':
        result.sort((a, b) => a.name.localeCompare(b.name));
        break;
      default:
        break; // keep original scrape order
    }

    state.filteredProducts = result;
    state.visibleCount = Math.min(state.pageSize, result.length);
    render();
  }

  // ---------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------
  function spineColorFor(category) {
    let hash = 0;
    for (let i = 0; i < category.length; i += 1) {
      hash = (hash * 31 + category.charCodeAt(i)) % 997;
    }
    return SPINE_COLORS[hash % SPINE_COLORS.length];
  }

  function renderCard(product) {
    const card = document.createElement('article');
    card.className = 'product-card';
    card.style.setProperty('--spine-color', spineColorFor(product.category || 'General'));

    const stockClass = product.availability === 'In Stock' ? 'in-stock' : 'out-of-stock';
    const stockDot = product.availability === 'In Stock' ? '●' : '○';
    const stars = '★'.repeat(product.rating) + '☆'.repeat(5 - product.rating);

    card.innerHTML = `
      <div class="product-card__image-wrap">
        <img class="product-card__image" src="${product.imageUrl}" alt="${escapeHtml(product.name)}" loading="lazy" />
      </div>
      <div class="product-card__body">
        <span class="product-card__category">${escapeHtml(product.category || 'General')}</span>
        <h3 class="product-card__title">${escapeHtml(product.name)}</h3>
        <div class="product-card__meta-row">
          <span class="product-card__price">£${product.price.toFixed(2)}</span>
          <span class="product-card__rating" title="${product.rating} out of 5">${stars}</span>
        </div>
        <span class="product-card__availability ${stockClass}">${stockDot} ${escapeHtml(product.availability)}</span>
        <a class="product-card__link" href="${product.productUrl}" target="_blank" rel="noopener noreferrer">Visit product ↗</a>
      </div>
    `;
    return card;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
  }

  function render() {
    const { filteredProducts, visibleCount } = state;

    el.resultMeta.textContent = state.allProducts.length
      ? `Showing ${Math.min(visibleCount, filteredProducts.length)} of ${filteredProducts.length} matching titles (${state.allProducts.length} total cached).`
      : 'No data loaded yet.';

    if (!filteredProducts.length) {
      el.productGrid.hidden = true;
      el.loadMoreBtn.hidden = true;
      el.emptyState.hidden = false;
      return;
    }

    el.emptyState.hidden = true;
    el.productGrid.hidden = false;
    el.productGrid.innerHTML = '';

    filteredProducts.slice(0, visibleCount).forEach((product) => {
      el.productGrid.appendChild(renderCard(product));
    });

    el.loadMoreBtn.hidden = visibleCount >= filteredProducts.length;
  }

  function loadMore() {
    state.visibleCount = Math.min(state.visibleCount + state.pageSize, state.filteredProducts.length);
    render();
  }

  // ---------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------
  function debounce(fn, delay = 250) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  function bindEvents() {
    el.themeToggle.addEventListener('click', toggleTheme);
    el.scrapeBtn.addEventListener('click', runScrape);
    el.emptyScrapeBtn.addEventListener('click', runScrape);
    el.refreshBtn.addEventListener('click', fetchCachedProducts);

    el.searchInput.addEventListener('input', debounce(applyFiltersAndRender, 200));
    el.categoryFilter.addEventListener('change', applyFiltersAndRender);
    el.ratingFilter.addEventListener('change', applyFiltersAndRender);
    el.availabilityFilter.addEventListener('change', applyFiltersAndRender);
    el.sortSelect.addEventListener('change', applyFiltersAndRender);

    el.exportCsvBtn.addEventListener('click', () =>
      triggerDownload('/api/export/csv', 'Could not export CSV.')
    );
    el.exportJsonBtn.addEventListener('click', () =>
      triggerDownload('/api/export/json', 'Could not export JSON.')
    );

    el.loadMoreBtn.addEventListener('click', loadMore);
  }

  // ---------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------
  function init() {
    initTheme();
    bindEvents();
    fetchCachedProducts(); // load whatever is cached on first paint
  }

  document.addEventListener('DOMContentLoaded', init);
})();
