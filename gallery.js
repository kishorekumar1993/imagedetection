/**
 * Full Interactive Gallery & Screenshot Studio for "Image Crawler & Gallery Capture"
 * Includes 60-by-60 Image Batch Screenshot Generator and Batch Downloader
 */

let allImages = [];
let filteredImages = [];
let rawCrawledCount = 0;
let selectedIds = new Set();
let currentLightboxIndex = -1;
let currentZoom = 1;
let currentRotation = 0;
let currentLayout = 'grid'; // 'grid' | 'masonry'
let pageMetadata = {
  url: '',
  title: '',
  tabId: null
};

// Batch Screenshot State
let activeBatches = [];
let currentBatchIdx = 0;
let activeScreenshotDataUrl = null;
let isBatchDownloading = false;
let websiteCrawlerInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
  await loadCrawledData();
  await initGeminiAiState();
  initEventListeners();
  checkAutoTrigger();
});

async function checkAutoTrigger() {
  const urlParams = new URLSearchParams(window.location.search);
  const data = await chrome.storage.local.get(['autoRun60BatchScreenshot', 'autoRunSiteCrawl', 'siteCrawlMaxPages']);
  
  if (urlParams.get('action') === 'crawlSite' || data.autoRunSiteCrawl) {
    await chrome.storage.local.remove('autoRunSiteCrawl');
    const paramMax = urlParams.get('maxPages');
    const maxP = paramMax !== null ? parseInt(paramMax, 10) : (data.siteCrawlMaxPages !== undefined ? parseInt(data.siteCrawlMaxPages, 10) : 0);
    setTimeout(() => {
      startEntireSiteCrawl(isNaN(maxP) ? 0 : maxP);
    }, 300);
    return;
  }

  if (urlParams.get('action') === 'batch60' || data.autoRun60BatchScreenshot) {
    await chrome.storage.local.remove('autoRun60BatchScreenshot');
    setTimeout(() => {
      const batchSelect = document.getElementById('screenshotBatchSizeSelect');
      if (batchSelect) batchSelect.value = '60';
      openScreenshotModal();
      setTimeout(() => {
        downloadAllBatchScreenshots();
      }, 600);
    }, 400);
    return;
  }

  if (urlParams.get('action') === 'aiScan' || data.autoRunAiScan) {
    await chrome.storage.local.remove('autoRunAiScan');
    setTimeout(() => {
      triggerFullGalleryAiScan();
    }, 450);
    return;
  }

  if (urlParams.get('action') === 'settings') {
    setTimeout(() => {
      openGeminiSettingsModal();
    }, 200);
    return;
  }
}

/* ==========================================================================
   1. Data Loading & Initialization
   ========================================================================== */
function getResolutionScore(img) {
  if (!img) return 0;
  let score = (img.width || 0) * (img.height || 0);
  if (score > 0) return score;
  try {
    const u = new URL(img.url);
    const w = parseInt(u.searchParams.get('w') || u.searchParams.get('width') || u.searchParams.get('size') || '0', 10);
    const h = parseInt(u.searchParams.get('h') || u.searchParams.get('height') || '0', 10);
    if (w > 0 && h > 0) return w * h;
    if (w > 0) return w * w;
  } catch (e) {}
  return img.url ? img.url.length : 1;
}

function getDeduplicationKey(url) {
  if (!url) return '';
  try {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return url.split('?')[0].replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase();
    }

    // 1. Unwrap image proxy parameters (Next.js, Cloudflare, etc.)
    const proxyUrl = parsed.searchParams.get('url') || parsed.searchParams.get('src') || parsed.searchParams.get('image');
    if (proxyUrl && (proxyUrl.startsWith('/') || proxyUrl.startsWith('http'))) {
      return getDeduplicationKey(proxyUrl);
    }

    const cdnCgiMatch = parsed.pathname.match(/\/cdn-cgi\/image\/[^/]+?\/(https?:\/\/.+)/i);
    if (cdnCgiMatch && cdnCgiMatch[1]) {
      return getDeduplicationKey(cdnCgiMatch[1]);
    }

    let cleanPath = parsed.pathname;

    // Cloudinary & Wix path transformations
    cleanPath = cleanPath.replace(/\/image\/upload\/[^/]+\/(?:v\d+\/)?/i, '/');
    cleanPath = cleanPath.replace(/\/v1\/fill\/[^/]+\//i, '/');

    // Strip dimension suffixes
    cleanPath = cleanPath.replace(/[-_]\d+x\d+(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/[-_]\d+x(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/[-_]x\d+(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/[-_]\d+w(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/[-_]\d+h(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/[-_]\d+px(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/@\d+(\.\d+)?x(?=\.[a-zA-Z0-9]+$|$)/i, '');

    // Strip size words
    cleanPath = cleanPath.replace(/[-_](thumb|thumbnail|thumbs|small|mini|medium|med|large|big|huge|grande|compact|original|orig|master|preview|prev|full|scaled|scale|zoom|hires|hi-res|retina|opt|optimized|compressed)(?=\.[a-zA-Z0-9]+$|$)/i, '');

    // Strip hashes & timestamps
    cleanPath = cleanPath.replace(/[-_][a-f0-9]{7,32}(?=\.[a-zA-Z0-9]+$|$)/i, '');
    cleanPath = cleanPath.replace(/[-_]v\d+(?=\.[a-zA-Z0-9]+$|$)/i, '');

    const pathNoExt = cleanPath.replace(/\.[a-zA-Z0-9]+$/, '');

    // Strip subdomains
    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    host = host.replace(/^(cdn|images|media|img|static|assets|upload|files)\d*\./, '');

    return (host + pathNoExt).toLowerCase();
  } catch (e) {
    return url.split('?')[0].replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase();
  }
}

/**
 * Extracts core filename to catch repetitive duplicates across different folders/CDNs.
 */
function getCoreFilenameKey(url, fallback) {
  if (!url) return null;
  try {
    let clean = url.split('?')[0].split('#')[0];
    let parts = clean.split('/');
    let last = parts.pop() || parts.pop() || '';
    if (!last && fallback) last = fallback;
    let name = decodeURIComponent(last).toLowerCase().replace(/\.[a-zA-Z0-9]+$/, '');

    name = name.replace(/[-_]\d+x\d+$/i, '');
    name = name.replace(/[-_]\d+x$/i, '');
    name = name.replace(/[-_]x\d+$/i, '');
    name = name.replace(/[-_]\d+w$/i, '');
    name = name.replace(/[-_]\d+h$/i, '');
    name = name.replace(/[-_]\d+px$/i, '');
    name = name.replace(/@\d+(\.\d+)?x$/i, '');
    name = name.replace(/[-_](thumb|thumbnail|small|medium|large|grande|compact|original|master|preview|scaled|zoom|hires|full)$/i, '');
    name = name.replace(/[-_][a-f0-9]{7,32}$/i, '');
    name = name.trim().replace(/^[-_]+|[-_]+$/g, '');

    const GENERIC_NAMES = new Set([
      'image', 'img', 'photo', 'picture', 'pic', 'bg', 'background', 'banner', 'hero',
      'slide', 'slider', 'thumb', 'thumbnail', 'icon', 'logo', 'default', 'sample',
      'item', 'product', 'media', 'upload', 'asset', '1', '2', '3', '4', '5', '01', '02', '03'
    ]);

    if (!name || name.length < 4 || GENERIC_NAMES.has(name) || /^\d+$/.test(name)) {
      return null;
    }

    return name;
  } catch (e) {
    return null;
  }
}

/**
 * Multi-Tier Deduplication:
 * Tier 1: Canonical Normalized URL & Path
 * Tier 2: Canonical Core Filename across folders and CDNs
 * Always preserves the highest-resolution version.
 */
function deduplicateImages(list) {
  if (!Array.isArray(list)) return [];

  // Tier 1: Canonical URL & Path deduplication
  const tier1Map = new Map();
  for (const img of list) {
    if (!img || !img.url) continue;
    const key = getDeduplicationKey(img.url);
    if (tier1Map.has(key)) {
      const existing = tier1Map.get(key);
      if (getResolutionScore(img) > getResolutionScore(existing)) {
        tier1Map.set(key, img);
      }
    } else {
      tier1Map.set(key, img);
    }
  }

  // Tier 2: Core Filename deduplication (catches duplicates loaded from different subfolders or CDNs)
  const tier2Map = new Map();
  for (const img of tier1Map.values()) {
    const coreName = getCoreFilenameKey(img.url, img.filename);
    if (coreName && tier2Map.has(coreName)) {
      const existing = tier2Map.get(coreName);
      if (getResolutionScore(img) > getResolutionScore(existing)) {
        tier2Map.set(coreName, img);
      }
    } else if (coreName) {
      tier2Map.set(coreName, img);
    } else {
      tier2Map.set('uniq_' + (img.id || img.url), img);
    }
  }

  return Array.from(tier2Map.values());
}

async function loadCrawledData() {
  try {
    const data = await chrome.storage.local.get(['lastCrawl', 'lastTabId']);
    if (data.lastCrawl && data.lastCrawl.images) {
      const rawList = data.lastCrawl.images;
      rawCrawledCount = rawList.length;
      allImages = deduplicateImages(rawList);
      pageMetadata.url = data.lastCrawl.url || '';
      pageMetadata.title = data.lastCrawl.title || 'Webpage';
      pageMetadata.tabId = data.lastTabId || null;
      pageMetadata.pageLinks = data.lastCrawl.pageLinks || [];

      updateHeaderInfo();
      updateFilterCounts();
      applyFilters();
    } else {
      showEmptyState('No images stored. Please scan a webpage from the extension popup.');
    }
  } catch (err) {
    console.error('Failed to load crawled data:', err);
    showEmptyState('Could not read image data.');
  }
}

function updateHeaderInfo() {
  const domainEl = document.getElementById('sourceDomain');
  const linkEl = document.getElementById('sourceLink');
  const timestampEl = document.getElementById('scanTimestamp');

  if (pageMetadata.url) {
    try {
      const u = new URL(pageMetadata.url);
      domainEl.textContent = u.hostname;
      linkEl.href = pageMetadata.url;
      linkEl.style.display = 'inline';
    } catch (e) {
      domainEl.textContent = pageMetadata.url;
      linkEl.style.display = 'none';
    }
  } else {
    domainEl.textContent = 'Active Page';
    linkEl.style.display = 'none';
  }

  timestampEl.textContent = 'Captured at ' + new Date().toLocaleTimeString();
}

function updateFilterCounts() {
  document.getElementById('countAll').textContent = allImages.length;
  
  const photos = allImages.filter(img => ['jpg', 'jpeg', 'png', 'image'].includes(img.format)).length;
  const svgs = allImages.filter(img => img.format === 'svg' || img.type.includes('svg')).length;
  const webp = allImages.filter(img => ['webp', 'avif'].includes(img.format)).length;
  const gifs = allImages.filter(img => img.format === 'gif').length;
  const bgs = allImages.filter(img => img.type === 'background').length;
  const restricted = allImages.filter(img => img._isAiViolator).length;

  document.getElementById('countPhotos').textContent = photos;
  document.getElementById('countSvgs').textContent = svgs;
  document.getElementById('countWebp').textContent = webp;
  document.getElementById('countGifs').textContent = gifs;
  document.getElementById('countBgs').textContent = bgs;

  const restrictedChip = document.getElementById('chipRestrictedFilter');
  const countRestrictedEl = document.getElementById('countRestricted');
  if (restrictedChip && countRestrictedEl) {
    if (restricted > 0) {
      restrictedChip.style.display = 'inline-flex';
      countRestrictedEl.textContent = restricted;
    } else {
      restrictedChip.style.display = 'none';
    }
  }
}

/* ==========================================================================
   2. Event Listeners
   ========================================================================== */
function initEventListeners() {
  // Search
  const searchInput = document.getElementById('searchInput');
  const btnClearSearch = document.getElementById('btnClearSearch');
  searchInput.addEventListener('input', () => {
    btnClearSearch.style.display = searchInput.value ? 'block' : 'none';
    applyFilters();
  });
  btnClearSearch.addEventListener('click', () => {
    searchInput.value = '';
    btnClearSearch.style.display = 'none';
    applyFilters();
  });

  // Filter chips
  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      applyFilters();
    });
  });

  // Dropdowns
  document.getElementById('sizeFilter').addEventListener('change', applyFilters);
  document.getElementById('sortBy').addEventListener('change', applyFilters);
  const chkClean = document.getElementById('chkFilterLogosIcons');
  if (chkClean) chkClean.addEventListener('change', applyFilters);

  // Zoom / Card Size Slider
  const slider = document.getElementById('gridSizeRange');
  slider.addEventListener('input', (e) => {
    document.documentElement.style.setProperty('--grid-item-size', `${e.target.value}px`);
  });

  // Layout toggle
  document.getElementById('btnToggleLayout').addEventListener('click', () => {
    const grid = document.getElementById('galleryGrid');
    currentLayout = currentLayout === 'grid' ? 'masonry' : 'grid';
    grid.className = currentLayout === 'masonry' ? 'gallery-grid masonry-mode' : 'gallery-grid';
  });

  // Image Fit Mode toggle (Cover / Contain for high visibility)
  let isFitCover = false;
  const btnFit = document.getElementById('btnToggleFit');
  if (btnFit) {
    btnFit.addEventListener('click', () => {
      isFitCover = !isFitCover;
      document.getElementById('galleryGrid').classList.toggle('fit-cover-mode', isFitCover);
      const icon = document.getElementById('fitModeIcon');
      if (icon) icon.textContent = isFitCover ? '📐' : '🔍';
      showToast(isFitCover ? 'Image Fit: Filled / High Visibility' : 'Image Fit: Full Aspect Ratio');
    });
  }

  // Selections
  document.getElementById('btnSelectAll').addEventListener('click', selectAll);
  document.getElementById('btnDeselectAll').addEventListener('click', deselectAll);
  document.getElementById('btnInvertSelect').addEventListener('click', invertSelection);

  // Global Actions
  document.getElementById('btnCrawlEntireSite').addEventListener('click', () => startEntireSiteCrawl());
  document.getElementById('btnStopSiteCrawl').addEventListener('click', stopEntireSiteCrawl);
  document.getElementById('btnDownloadSelected').addEventListener('click', downloadSelectedImages);
  document.getElementById('btnRescanPage').addEventListener('click', rescanActivePage);

  // 60-by-60 Batch Screenshot Header Button
  document.getElementById('btnBatchScreenshot60Header').addEventListener('click', () => {
    document.getElementById('screenshotBatchSizeSelect').value = '60';
    openScreenshotModal();
    // Start automated 60-by-60 download directly
    setTimeout(() => {
      downloadAllBatchScreenshots();
    }, 400);
  });

  // Screenshot Studio Modal Controls
  document.getElementById('btnScreenshotGallery').addEventListener('click', openScreenshotModal);
  document.getElementById('btnCloseScreenshotModal').addEventListener('click', closeScreenshotModal);
  document.getElementById('btnRegenerateScreenshot').addEventListener('click', () => refreshScreenshotView());
  document.getElementById('btnDownloadCurrentBatchScreenshot').addEventListener('click', downloadCurrentViewedScreenshot);
  document.getElementById('btnDownloadAllBatchScreenshots').addEventListener('click', downloadAllBatchScreenshots);
  document.getElementById('btnCopyScreenshot').addEventListener('click', copyScreenshotToClipboard);
  
  document.getElementById('screenshotBatchSizeSelect').addEventListener('change', () => {
    currentBatchIdx = 0;
    setupBatchesAndRender();
  });
  document.getElementById('screenshotScopeSelect').addEventListener('change', () => {
    currentBatchIdx = 0;
    setupBatchesAndRender();
  });

  // Lightbox
  document.getElementById('lbBtnAiCheck')?.addEventListener('click', () => {
    const item = filteredImages[currentLightboxIndex];
    if (item) {
      testSingleImageWithAi(item);
    }
  });
  document.getElementById('lbBtnClose').addEventListener('click', closeLightbox);
  document.getElementById('lbPrevBtn').addEventListener('click', () => stepLightbox(-1));
  document.getElementById('lbNextBtn').addEventListener('click', () => stepLightbox(1));
  document.getElementById('lbBtnZoomIn').addEventListener('click', () => zoomLightbox(0.2));
  document.getElementById('lbBtnZoomOut').addEventListener('click', () => zoomLightbox(-0.2));
  document.getElementById('lbBtnReset').addEventListener('click', resetLightboxTransform);
  document.getElementById('lbBtnRotate').addEventListener('click', rotateLightbox);
  document.getElementById('lbBtnCopyUrl').addEventListener('click', copyCurrentLightboxUrl);
  document.getElementById('lbBtnDownload').addEventListener('click', downloadCurrentLightboxImage);

  // Keyboard navigation
  window.addEventListener('keydown', (e) => {
    const lb = document.getElementById('lightboxOverlay');
    if (lb.style.display !== 'none') {
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') stepLightbox(-1);
      if (e.key === 'ArrowRight') stepLightbox(1);
    }
    const sm = document.getElementById('screenshotModal');
    if (sm.style.display !== 'none' && e.key === 'Escape') {
      closeScreenshotModal();
    }
    const gm = document.getElementById('geminiSettingsModal');
    if (gm.style.display !== 'none' && e.key === 'Escape') {
      closeGeminiSettingsModal();
    }
  });

  // AI Content Safety Event Listeners (Gemini & Groq)
  document.getElementById('radioProviderGemini')?.addEventListener('change', () => switchAiProviderUI('gemini'));
  document.getElementById('radioProviderGroq')?.addEventListener('change', () => switchAiProviderUI('groq'));
  document.getElementById('cardProviderGemini')?.addEventListener('click', () => {
    const r = document.getElementById('radioProviderGemini');
    if (r) r.checked = true;
    switchAiProviderUI('gemini');
  });
  document.getElementById('cardProviderGroq')?.addEventListener('click', () => {
    const r = document.getElementById('radioProviderGroq');
    if (r) r.checked = true;
    switchAiProviderUI('groq');
  });
  document.getElementById('btnToggleApiKeyVisibility')?.addEventListener('click', toggleApiKeyVisibility);
  document.getElementById('btnToggleGroqKeyVisibility')?.addEventListener('click', toggleGroqKeyVisibility);
  document.getElementById('btnAiFullGalleryScan')?.addEventListener('click', triggerFullGalleryAiScan);
  document.getElementById('btnHeaderGeminiSettings')?.addEventListener('click', openGeminiSettingsModal);
  document.getElementById('btnOpenGeminiSettingsFromModal')?.addEventListener('click', openGeminiSettingsModal);
  document.getElementById('btnCloseGeminiSettings')?.addEventListener('click', closeGeminiSettingsModal);
  document.getElementById('btnCancelGeminiSettings')?.addEventListener('click', closeGeminiSettingsModal);
  document.getElementById('btnSaveGeminiSettings')?.addEventListener('click', saveGeminiSettingsFromModal);
  document.getElementById('btnTestGeminiKey')?.addEventListener('click', testGeminiSettingsKey);
  document.getElementById('btnToggleApiKeyVisibility')?.addEventListener('click', toggleApiKeyVisibility);
  document.getElementById('btnTriggerAiCheck')?.addEventListener('click', () => {
    if (activeScreenshotDataUrl) {
      runGeminiAiInspection(activeScreenshotDataUrl);
    } else {
      alert('Screenshot is not ready yet.');
    }
  });
  document.getElementById('chkAutoAiScan')?.addEventListener('change', async (e) => {
    if (typeof GeminiSafety !== 'undefined') {
      await GeminiSafety.saveConfig({ autoCheck: e.target.checked });
    }
  });
}

/* ==========================================================================
   3. Filtering & Rendering
   ========================================================================= */
function applyFilters() {
  const search = document.getElementById('searchInput').value.toLowerCase().trim();
  const activeChip = document.querySelector('.chip.active')?.dataset.filter || 'all';
  const sizeOption = document.getElementById('sizeFilter').value;
  const sortOption = document.getElementById('sortBy').value;
  const blockLogosAndSocial = document.getElementById('chkFilterLogosIcons')?.checked ?? true;

  const JUNK_OR_LOGO_REGEX = /(logo|logos|brand|brand-logo|site-logo|header-logo|footer-logo|nav-logo|svg-logo|label|labels|badge|badges|tag|tags|sticker|stickers|ribbon|trust-seal|trust-badge|guarantee|certified|award|rating|star|stars|payment|visa|mastercard|paypal|amex|stripe|apple-pay|google-pay|icon|icons|favicon|apple-touch-icon|sprite|glyph|chevron|arrow-down|arrow-up|arrow-left|arrow-right|close-icon|search-icon|magnifier|menu-icon|hamburger|loader|spinner|avatar-placeholder|1x1|spacer|pixel\.gif|blank\.gif|beacon|facebook|fb-icon|fb_icon|fb\.png|fb\.svg|fbicon|linkedin|lnkd|twitter|twtr|instagram|insta|tiktok|pinterest|youtube|whatsapp|telegram|share-btn|social-icon|social_icon|social-media|follow-us)/i;

  // First deduplicate allImages
  const dedupedPool = deduplicateImages(allImages);

  filteredImages = dedupedPool.filter(img => {
    // 0. Clean Content Filter: Exclude logos, labels, badges, social media (LinkedIn, FB), icons
    if (blockLogosAndSocial) {
      if (JUNK_OR_LOGO_REGEX.test(img.url) || JUNK_OR_LOGO_REGEX.test(img.filename) || JUNK_OR_LOGO_REGEX.test(img.alt || '')) {
        return false;
      }
      if (img.width > 0 && img.height > 0 && (img.width <= 60 || img.height <= 60)) {
        return false;
      }
    }

    // 1. Text Search
    if (search) {
      const matchName = img.filename?.toLowerCase().includes(search);
      const matchUrl = img.url?.toLowerCase().includes(search);
      const matchAlt = img.alt?.toLowerCase().includes(search);
      const matchFormat = img.format?.toLowerCase().includes(search);
      if (!matchName && !matchUrl && !matchAlt && !matchFormat) return false;
    }

    // 2. Format Chip
    if (activeChip === 'restricted' && !img._isAiViolator) return false;
    if (activeChip === 'photo' && !['jpg', 'jpeg', 'png', 'image'].includes(img.format)) return false;
    if (activeChip === 'svg' && img.format !== 'svg' && !img.type.includes('svg')) return false;
    if (activeChip === 'webp' && !['webp', 'avif'].includes(img.format)) return false;
    if (activeChip === 'gif' && img.format !== 'gif') return false;
    if (activeChip === 'bg' && img.type !== 'background') return false;

    // 3. Size Filter
    const maxDim = Math.max(img.width || 0, img.height || 0);
    if (sizeOption === 'large' && maxDim < 800) return false;
    if (sizeOption === 'medium' && (maxDim < 300 || maxDim >= 800)) return false;
    if (sizeOption === 'small' && (maxDim >= 300 && maxDim > 0)) return false;

    return true;
  });

  // Sorting
  if (sortOption === 'size-desc') {
    filteredImages.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  } else if (sortOption === 'size-asc') {
    filteredImages.sort((a, b) => (a.width * a.height) - (b.width * b.height));
  } else if (sortOption === 'name') {
    filteredImages.sort((a, b) => (a.filename || '').localeCompare(b.filename || ''));
  }

  // Update Deduplication stats badge
  const rawCount = allImages.length;
  const dupesRemoved = Math.max(0, rawCount - dedupedPool.length);
  const dedupBadge = document.getElementById('dedupCountBadge');
  if (dedupBadge) {
    dedupBadge.textContent = `✨ ${dupesRemoved} Duplicates Removed`;
  }

  renderGalleryCards();
  updateSelectionDisplay();
}

function renderGalleryCards() {
  const grid = document.getElementById('galleryGrid');
  const emptyState = document.getElementById('emptyState');
  const displayStats = document.getElementById('displayStats');

  grid.innerHTML = '';
  displayStats.textContent = `Showing ${filteredImages.length} of ${allImages.length} unique images`;

  if (filteredImages.length === 0) {
    emptyState.style.display = 'flex';
    return;
  }
  emptyState.style.display = 'none';

  filteredImages.forEach((img, index) => {
    const isSelected = selectedIds.has(img.id);
    const isViolator = Boolean(img._isAiViolator);
    const card = document.createElement('div');
    card.className = `gallery-card ${isSelected ? 'selected' : ''} ${isViolator ? 'danger-flagged' : ''}`;
    card.dataset.id = img.id;

    // Dimension string
    const dimText = img.width && img.height ? `${img.width} × ${img.height}` : 'Vector/Flex';

    card.innerHTML = `
      <div class="card-media" title="Click to expand">
        <div class="card-select-overlay">
          <input type="checkbox" class="custom-checkbox" ${isSelected ? 'checked' : ''} data-id="${img.id}">
        </div>
        <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.alt || img.filename)}" loading="lazy" referrerpolicy="no-referrer">

        <div class="card-hover-actions">
          <button class="action-circle-btn btn-card-ai" title="🤖 Test with AI (Policy Check)" data-index="${index}">
            <span style="font-size: 14px;">🤖</span>
          </button>
          <button class="action-circle-btn btn-view" title="View Fullscreen" data-index="${index}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
          </button>
          <button class="action-circle-btn btn-copy" title="Copy URL" data-url="${escapeHtml(img.url)}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          </button>
          <button class="action-circle-btn btn-dl" title="Download Image" data-url="${escapeHtml(img.url)}" data-name="${escapeHtml(img.filename)}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
        </div>
      </div>
      ${isViolator ? `
        <div class="card-violation-strip">
          <span class="violation-strip-tag">🚨 ${escapeHtml(img._aiCategory || 'RESTRICTED')}</span>
          <span class="violation-strip-desc" title="${escapeHtml(img._aiDescription || '')}">${escapeHtml(img._aiDescription || 'Violation detected visually')}</span>
        </div>
      ` : ''}
      <div class="card-info">
        <p class="card-title" title="${escapeHtml(img.filename)}">${escapeHtml(img.filename)}</p>
        <div class="card-meta-row">
          <span class="card-type-tag">${dimText}</span>
          <span class="card-origin-tag">${img.format.toUpperCase()} • #${index + 1}</span>
        </div>
      </div>
    `;

    // Checkbox click
    const chk = card.querySelector('.custom-checkbox');
    chk.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSelect(img.id, chk.checked);
    });

    // Media click opens lightbox (if not clicking hover actions)
    const media = card.querySelector('.card-media');
    media.addEventListener('click', (e) => {
      if (e.target.closest('.card-select-overlay') || e.target.closest('.card-hover-actions button')) {
        return;
      }
      openLightbox(index);
    });

    // Hover button clicks
    card.querySelector('.btn-card-ai').addEventListener('click', (e) => {
      e.stopPropagation();
      testSingleImageWithAi(img, card);
    });

    card.querySelector('.btn-view').addEventListener('click', (e) => {
      e.stopPropagation();
      openLightbox(index);
    });

    card.querySelector('.btn-copy').addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(img.url, 'Image URL copied!');
    });

    card.querySelector('.btn-dl').addEventListener('click', (e) => {
      e.stopPropagation();
      downloadSingleImage(img.url, img.filename, img.format);
    });

    // Image error fallback: attempt to fetch as blob with extension privileges to bypass hotlinking/CORS blocks
    const imgTag = card.querySelector('img');
    imgTag.onerror = async () => {
      try {
        const resp = await fetch(img.url, { referrerPolicy: 'no-referrer', credentials: 'omit' });
        if (resp.ok) {
          const blob = await resp.blob();
          imgTag.src = URL.createObjectURL(blob);
          return;
        }
      } catch (err) {}
      imgTag.src = 'icons/icon48.png';
      imgTag.style.opacity = '0.35';
    };

    grid.appendChild(card);
  });
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  }[m]));
}

function showEmptyState(msg) {
  document.getElementById('galleryGrid').innerHTML = '';
  const empty = document.getElementById('emptyState');
  empty.style.display = 'flex';
  document.getElementById('emptySubtext').textContent = msg;
}

/**
 * Unambiguously locates, centers, and pulsates an identified violating image in the gallery.
 * If the image is currently hidden behind search or format filters, clears the filter and focuses.
 */
function jumpToImageCard(id) {
  if (!id) return;
  const target = allImages.find(img => img.id === id);
  if (!target) return;

  // If filtered out, reset search and switch to 'restricted' or 'all'
  const isVisible = filteredImages.some(img => img.id === id);
  if (!isVisible) {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    const restrictedChip = document.getElementById('chipRestrictedFilter');
    if (restrictedChip && target._isAiViolator) {
      restrictedChip.classList.add('active');
    } else {
      document.querySelector('.chip[data-filter="all"]')?.classList.add('active');
    }
    applyFilters();
  }

  // Scroll into view and flash pulsate with high-visibility target ring
  setTimeout(() => {
    const cardEl = document.querySelector(`.gallery-card[data-id="${id}"]`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      cardEl.classList.remove('pulse-highlight');
      void cardEl.offsetWidth; // Force CSS reflow to re-trigger animation
      cardEl.classList.add('pulse-highlight');
      setTimeout(() => {
        cardEl.classList.remove('pulse-highlight');
      }, 3500);
    }
  }, 60);
}

/* ==========================================================================
   4. Selection & Throttled Batch Downloads
   ========================================================================== */
function toggleSelect(id, isChecked) {
  if (isChecked) {
    selectedIds.add(id);
  } else {
    selectedIds.delete(id);
  }
  updateSelectionDisplay();
  const card = document.querySelector(`.gallery-card[data-id="${id}"]`);
  if (card) card.classList.toggle('selected', isChecked);
}

function selectAll() {
  filteredImages.forEach(img => selectedIds.add(img.id));
  updateSelectionDisplay();
  document.querySelectorAll('.gallery-card').forEach(c => {
    c.classList.add('selected');
    const chk = c.querySelector('.custom-checkbox');
    if (chk) chk.checked = true;
  });
}

function deselectAll() {
  selectedIds.clear();
  updateSelectionDisplay();
  document.querySelectorAll('.gallery-card').forEach(c => {
    c.classList.remove('selected');
    const chk = c.querySelector('.custom-checkbox');
    if (chk) chk.checked = false;
  });
}

function invertSelection() {
  filteredImages.forEach(img => {
    if (selectedIds.has(img.id)) {
      selectedIds.delete(img.id);
    } else {
      selectedIds.add(img.id);
    }
  });
  renderGalleryCards();
  updateSelectionDisplay();
}

function updateSelectionDisplay() {
  const count = selectedIds.size;
  const statusEl = document.getElementById('selectionStatus');
  const btnText = document.getElementById('downloadBtnText');

  if (count > 0) {
    statusEl.textContent = `${count} selected`;
    btnText.textContent = `Download Selected (${count})`;
  } else {
    statusEl.textContent = '0 selected';
    btnText.textContent = 'Download All Items';
  }
}

async function downloadSingleImage(url, filename, format = 'jpg') {
  try {
    const clean = (filename || 'image').replace(/[<>:"/\\|?*]+/g, '_');
    await chrome.downloads.download({
      url: url,
      filename: `crawled_images/${clean}.${format}`,
      conflictAction: 'uniquify'
    });
  } catch (err) {
    alert('Failed to download: ' + err.message);
  }
}

/**
 * Downloads all images with smooth throttling to prevent browser crashes
 */
async function downloadSelectedImages() {
  let targets = [];
  if (selectedIds.size > 0) {
    targets = allImages.filter(img => selectedIds.has(img.id));
  } else {
    targets = filteredImages.length > 0 ? filteredImages : allImages;
  }

  if (targets.length === 0) {
    alert('No images available to download.');
    return;
  }

  const confirmMsg = `Download ${targets.length} items to your computer?`;
  if (!confirm(confirmMsg)) return;

  showToast(`Starting download of ${targets.length} items...`);

  let index = 0;
  for (const img of targets) {
    index++;
    const ext = img.format || 'jpg';
    const clean = (img.filename || `image_${index}`).replace(/[<>:"/\\|?*]+/g, '_');
    const path = `crawled_images/${String(index).padStart(4, '0')}_${clean}.${ext}`;

    try {
      await chrome.downloads.download({
        url: img.url,
        filename: path,
        conflictAction: 'uniquify'
      });
      // Minimal pause between downloads to keep browser responsive
      if (index % 10 === 0) {
        await new Promise(r => setTimeout(r, 30));
      }
    } catch (e) {
      console.warn('Download error:', img.url, e);
    }
  }

  showToast(`Completed download of ${targets.length} items!`);
}

/* ==========================================================================
   5. 60-BY-60 IMAGE BATCH SCREENSHOT ENGINE (User Request)
   ========================================================================== */
function openScreenshotModal() {
  const modal = document.getElementById('screenshotModal');
  modal.style.display = 'flex';
  setupBatchesAndRender();
}

function closeScreenshotModal() {
  if (isBatchDownloading) {
    if (!confirm('Batch screenshot download is in progress. Are you sure you want to exit?')) return;
    isBatchDownloading = false;
  }
  const modal = document.getElementById('screenshotModal');
  modal.style.display = 'none';
}

function getSelectedScopeItems() {
  const scope = document.getElementById('screenshotScopeSelect').value;
  if (scope === 'selected' && selectedIds.size > 0) {
    return allImages.filter(img => selectedIds.has(img.id));
  } else if (scope === 'visible') {
    return filteredImages;
  }
  return allImages.length > 0 ? allImages : filteredImages;
}

/**
 * Calculates batches (chunks of 60 images by default)
 */
function setupBatchesAndRender() {
  const items = getSelectedScopeItems();
  const batchSizeSetting = document.getElementById('screenshotBatchSizeSelect').value;
  const batchSize = batchSizeSetting === 'all' ? Math.max(1, items.length) : parseInt(batchSizeSetting, 10) || 60;

  activeBatches = [];
  for (let i = 0; i < items.length; i += batchSize) {
    activeBatches.push(items.slice(i, i + batchSize));
  }

  if (activeBatches.length === 0) {
    activeBatches = [[]];
  }

  if (currentBatchIdx >= activeBatches.length) {
    currentBatchIdx = 0;
  }

  renderBatchNavigationPills();
  renderCurrentBatchScreenshot();
}

function renderBatchNavigationPills() {
  const navContainer = document.getElementById('batchNavButtons');
  navContainer.innerHTML = '';

  const batchSizeSetting = document.getElementById('screenshotBatchSizeSelect').value;
  const batchSize = batchSizeSetting === 'all' ? 999999 : parseInt(batchSizeSetting, 10) || 60;

  activeBatches.forEach((batch, idx) => {
    const startNum = idx * batchSize + 1;
    const endNum = startNum + batch.length - 1;
    const pill = document.createElement('button');
    pill.className = `batch-pill ${idx === currentBatchIdx ? 'active' : ''}`;
    pill.textContent = `Part ${idx + 1} (${startNum}-${endNum})`;
    pill.title = `View batch screenshot of items ${startNum} to ${endNum}`;
    
    pill.addEventListener('click', () => {
      currentBatchIdx = idx;
      document.querySelectorAll('.batch-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      renderCurrentBatchScreenshot();
    });

    navContainer.appendChild(pill);
  });

  const totalBatches = activeBatches.length;
  document.getElementById('downloadAllBatchesText').textContent = totalBatches > 1
    ? `⚡ Download All ${totalBatches} Parts (60-by-60)`
    : `⚡ Download Screenshot`;
}

function refreshScreenshotView() {
  renderCurrentBatchScreenshot();
}

async function renderCurrentBatchScreenshot() {
  if (activeBatches.length === 0 || activeBatches[currentBatchIdx].length === 0) {
    alert('No items to capture in screenshot.');
    return;
  }

  const batchItems = activeBatches[currentBatchIdx];
  const batchSizeSetting = document.getElementById('screenshotBatchSizeSelect').value;
  const batchSize = batchSizeSetting === 'all' ? 999999 : parseInt(batchSizeSetting, 10) || 60;
  const startNum = currentBatchIdx * batchSize + 1;
  const endNum = startNum + batchItems.length - 1;

  const loading = document.getElementById('screenshotLoading');
  const progressText = document.getElementById('screenshotProgressText');
  const resultImg = document.getElementById('screenshotResultImg');
  const indicatorPill = document.getElementById('batchIndicatorPill');

  loading.style.display = 'flex';
  resultImg.style.display = 'none';
  indicatorPill.textContent = `Part ${currentBatchIdx + 1} of ${activeBatches.length} (Items ${startNum} - ${endNum})`;
  progressText.textContent = `Rendering Part ${currentBatchIdx + 1} (${batchItems.length} images)...`;

  const dataUrl = await createBatchScreenshotDataUrl(batchItems, currentBatchIdx, activeBatches.length, startNum, endNum);
  activeScreenshotDataUrl = dataUrl;

  resultImg.src = dataUrl;
  resultImg.style.display = 'block';
  loading.style.display = 'none';

  // Automatically send entire screenshot to Gemini AI if auto-check is enabled
  const autoCheck = document.getElementById('chkAutoAiScan')?.checked;
  if (autoCheck) {
    runGeminiAiInspection(dataUrl);
  }
}

/**
 * Creates high-resolution canvas screenshot collage for a batch (up to 60 images)
 */
async function createBatchScreenshotDataUrl(batchItems, batchIdx, totalBatches, startNum, endNum) {
  const canvas = document.getElementById('screenshotCanvas');
  const ctx = canvas.getContext('2d');

  // Compute clean grid geometry for up to 60 items
  // 6 columns x 10 rows = 60 items, or 5 columns x 12 rows
  const count = batchItems.length;
  let cols = 5;
  if (count <= 4) cols = count;
  else if (count <= 12) cols = 3;
  else if (count <= 24) cols = 4;
  else if (count <= 45) cols = 5;
  else cols = 6; // 6 cols fits 60 items cleanly (10 rows)

  const rows = Math.ceil(count / cols);

  const cardWidth = 420;
  const cardHeight = 350;
  const padding = 20;
  const headerHeight = 140;

  const totalWidth = padding * 2 + cols * cardWidth + (cols - 1) * padding;
  const totalHeight = headerHeight + padding + rows * cardHeight + (rows - 1) * padding + padding;

  canvas.width = totalWidth;
  canvas.height = totalHeight;

  // High quality image smoothing
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Background
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, totalWidth, totalHeight);

  // Header Banner - Clean, minimal, no site text or domain strings that could bias visual testing
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, totalWidth, headerHeight);

  // Gradient Top Bar
  const grad = ctx.createLinearGradient(0, 0, totalWidth, 0);
  grad.addColorStop(0, '#10b981');
  grad.addColorStop(0.5, '#3b82f6');
  grad.addColorStop(1, '#8b5cf6');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, totalWidth, 6);

  // Title - Pure image inspection title with NO domain or webpage URL text
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Visual Content Inspection Grid • Part ${batchIdx + 1} of ${totalBatches}`, padding, 48);

  // Batch Range only (pure numerical range, no filenames or text)
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Pure Image Collage • Items ${startNum} - ${endNum} (${count} visual tiles)`, padding, 82);

  // SPEEDUP & HIGH VISIBILITY: Preload all batch images in parallel with blob conversion (bypasses CORS/hotlink blocks)
  const loadedResults = await Promise.all(batchItems.map(item => loadImageWithTimeout(item.url, 3500)));

  // Draw each item card - PURE IMAGE ONLY, NO FILENAME TEXT, NO CAPTION LABELS
  for (let i = 0; i < count; i++) {
    const item = batchItems[i];
    const globalItemIndex = startNum + i;
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = padding + c * (cardWidth + padding);
    const y = headerHeight + padding + r * (cardHeight + padding);

    // Card background
    ctx.fillStyle = '#1e293b';
    roundRect(ctx, x, y, cardWidth, cardHeight, 10, true, false);

    // Inner Image Area - High contrast clean white background so transparent dark silhouettes (fighter jets, weapons, knives) stand out sharply
    const imgAreaX = x + 8;
    const imgAreaY = y + 8;
    const imgAreaW = cardWidth - 16;
    const imgAreaH = cardHeight - 16;

    ctx.fillStyle = '#ffffff';
    roundRect(ctx, imgAreaX, imgAreaY, imgAreaW, imgAreaH, 8, true, false);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Draw Image directly into the tile
    const loadedResult = loadedResults[i];
    const loadedImg = loadedResult ? loadedResult.img : null;
    if (loadedImg && loadedImg.naturalWidth && loadedImg.naturalHeight) {
      try {
        const scale = Math.min(imgAreaW / loadedImg.naturalWidth, imgAreaH / loadedImg.naturalHeight);
        const dw = loadedImg.naturalWidth * scale;
        const dh = loadedImg.naturalHeight * scale;
        const dx = imgAreaX + (imgAreaW - dw) / 2;
        const dy = imgAreaY + (imgAreaH - dh) / 2;

        ctx.save();
        ctx.beginPath();
        roundRect(ctx, imgAreaX, imgAreaY, imgAreaW, imgAreaH, 8, false, false);
        ctx.clip();
        ctx.drawImage(loadedImg, dx, dy, dw, dh);
        ctx.restore();
      } catch (e) {}
    }

    // High-visibility item index label for AI vision model
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    roundRect(ctx, imgAreaX + 8, imgAreaY + 8, 80, 24, 6, true, false);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`Tile #${globalItemIndex}`, imgAreaX + 16, imgAreaY + 24);
  }

  // Clean up object URLs created during batch capture
  for (const res of loadedResults) {
    if (res && res.blobUrl) {
      try { URL.revokeObjectURL(res.blobUrl); } catch (e) {}
    }
  }

  document.getElementById('screenshotDimensionsBadge').textContent = `${totalWidth} × ${totalHeight} px`;
  return canvas.toDataURL('image/png');
}

/**
 * Downloads the currently viewed screenshot part
 */
async function downloadCurrentViewedScreenshot() {
  if (!activeScreenshotDataUrl) {
    alert('Screenshot is not ready yet.');
    return;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const domain = pageMetadata.url ? new URL(pageMetadata.url).hostname : 'gallery';
  const filename = `gallery-screenshot-part${currentBatchIdx + 1}-${domain}-${timestamp}.png`;

  try {
    await chrome.downloads.download({
      url: activeScreenshotDataUrl,
      filename: filename,
      saveAs: false
    });
    showToast(`Part ${currentBatchIdx + 1} screenshot downloaded!`);
  } catch (err) {
    alert('Failed to save screenshot: ' + err.message);
  }
}

/**
 * User Request: "take 60 60 image screenshot like download all the items"
 * Generates and downloads EVERY 60-image batch screenshot automatically!
 */
async function downloadAllBatchScreenshots() {
  if (activeBatches.length === 0) {
    alert('No items to capture.');
    return;
  }

  if (isBatchDownloading) {
    alert('Batch download is already in progress.');
    return;
  }

  // Gemini AI Safety Policy Check before starting batch download
  if (lastAiAssessment && lastAiAssessment.isProhibited) {
    const cats = (lastAiAssessment.detectedCategories || []).join(', ');
    const proceed = confirm(`⚠️ POLICY WARNING: Gemini AI detected RESTRICTED CONTENT on this website (${cats}).\n\nRule: "Do not work on websites related to Porn, Adult, Medicine, Medical, Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."\n\nAre you sure you want to proceed with downloading screenshots from this restricted site?`);
    if (!proceed) return;
  }

  isBatchDownloading = true;

  const progressContainer = document.getElementById('batchProgressContainer');
  const progressFill = document.getElementById('batchProgressFill');
  const progressTitle = document.getElementById('batchProgressTitle');
  const progressPercent = document.getElementById('batchProgressPercent');
  const batchSizeSetting = document.getElementById('screenshotBatchSizeSelect').value;
  const batchSize = batchSizeSetting === 'all' ? 999999 : parseInt(batchSizeSetting, 10) || 60;
  const totalBatches = activeBatches.length;

  progressContainer.style.display = 'block';

  const domain = pageMetadata.url ? new URL(pageMetadata.url).hostname.replace(/[^a-zA-Z0-9]/g, '_') : 'website';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  try {
    for (let i = 0; i < totalBatches; i++) {
      if (!isBatchDownloading) break; // User cancelled

      currentBatchIdx = i;
      const batchItems = activeBatches[i];
      const startNum = i * batchSize + 1;
      const endNum = startNum + batchItems.length - 1;

      // Update progress bar
      const pct = Math.round(((i) / totalBatches) * 100);
      progressFill.style.width = `${pct}%`;
      progressPercent.textContent = `${pct}%`;
      progressTitle.textContent = `Generating Part ${i + 1} of ${totalBatches} (Items ${startNum} - ${endNum})...`;

      // Highlight active pill
      document.querySelectorAll('.batch-pill').forEach((p, idx) => {
        p.classList.toggle('active', idx === i);
      });

      // Render 60-image canvas poster
      const batchDataUrl = await createBatchScreenshotDataUrl(batchItems, i, totalBatches, startNum, endNum);
      activeScreenshotDataUrl = batchDataUrl;
      document.getElementById('screenshotResultImg').src = batchDataUrl;

      // Download file
      const filename = `gallery_screenshots/screenshot_part${String(i + 1).padStart(2, '0')}_items_${startNum}-${endNum}_${domain}_${timestamp}.png`;
      await chrome.downloads.download({
        url: batchDataUrl,
        filename: filename,
        conflictAction: 'uniquify'
      });

      // Fast minimal delay between batch screenshot downloads
      await new Promise(r => setTimeout(r, 120));
    }

    // Done
    progressFill.style.width = '100%';
    progressPercent.textContent = '100%';
    progressTitle.textContent = `✅ All ${totalBatches} batch screenshots downloaded successfully!`;
    showToast(`✅ Successfully downloaded all ${totalBatches} 60-image screenshots!`);

    setTimeout(() => {
      if (progressContainer) progressContainer.style.display = 'none';
    }, 3500);

  } catch (err) {
    console.error('Batch screenshot download error:', err);
    alert('Error during batch download: ' + err.message);
  } finally {
    isBatchDownloading = false;
  }
}

async function loadImageWithTimeout(url, timeoutMs = 3500) {
  try {
    let src = url;
    let isBlob = false;

    // Use extension's host permissions to fetch as Blob
    // This completely bypasses canvas CORS tainting and anti-hotlink 403 Forbidden blocks
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const resp = await fetch(url, {
        signal: controller.signal,
        referrerPolicy: 'no-referrer',
        credentials: 'omit'
      });
      clearTimeout(timer);
      if (resp.ok) {
        const blob = await resp.blob();
        src = URL.createObjectURL(blob);
        isBlob = true;
      }
    } catch (e) {
      // Fallback to direct URL if fetch was blocked or timed out
    }

    return await new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      let settled = false;
      const imgTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          if (isBlob) {
            try { URL.revokeObjectURL(src); } catch (e) {}
          }
          resolve(null);
        }
      }, timeoutMs);

      img.onload = () => {
        if (!settled) {
          settled = true;
          clearTimeout(imgTimer);
          resolve({ img, isBlob, blobUrl: isBlob ? src : null });
        }
      };
      img.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(imgTimer);
          if (isBlob) {
            try { URL.revokeObjectURL(src); } catch (e) {}
          }
          resolve(null);
        }
      };
      img.src = src;
    });
  } catch (err) {
    return null;
  }
}

function roundRect(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
}

async function copyScreenshotToClipboard() {
  if (!activeScreenshotDataUrl) return;

  try {
    const response = await fetch(activeScreenshotDataUrl);
    const blob = await response.blob();
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
    showToast('📸 Screenshot copied to clipboard!');
  } catch (err) {
    console.warn('Clipboard write error:', err);
    alert('Could not copy to clipboard directly: ' + err.message);
  }
}

/* ==========================================================================
   6. Lightbox
   ========================================================================== */
function openLightbox(index) {
  if (index < 0 || index >= filteredImages.length) return;
  currentLightboxIndex = index;
  currentZoom = 1;
  currentRotation = 0;

  const item = filteredImages[index];
  const overlay = document.getElementById('lightboxOverlay');
  const mainImg = document.getElementById('lbMainImg');

  mainImg.src = item.url;
  document.getElementById('lbCounter').textContent = `${index + 1} / ${filteredImages.length}`;
  document.getElementById('lbFilename').textContent = item.filename;
  document.getElementById('lbResolution').textContent = item.width && item.height ? `${item.width} × ${item.height} px` : 'Vector/SVG';
  document.getElementById('lbTypeBadge').textContent = item.format.toUpperCase();
  document.getElementById('lbUrlDisplay').textContent = item.url;

  updateLightboxTransform();
  overlay.style.display = 'flex';
}

function closeLightbox() {
  document.getElementById('lightboxOverlay').style.display = 'none';
  document.getElementById('lbMainImg').src = '';
}

function stepLightbox(direction) {
  let nextIndex = currentLightboxIndex + direction;
  if (nextIndex < 0) nextIndex = filteredImages.length - 1;
  if (nextIndex >= filteredImages.length) nextIndex = 0;
  openLightbox(nextIndex);
}

function zoomLightbox(delta) {
  currentZoom = Math.max(0.3, Math.min(5, currentZoom + delta));
  updateLightboxTransform();
}

function resetLightboxTransform() {
  currentZoom = 1;
  currentRotation = 0;
  updateLightboxTransform();
}

function rotateLightbox() {
  currentRotation = (currentRotation + 90) % 360;
  updateLightboxTransform();
}

function updateLightboxTransform() {
  const wrapper = document.getElementById('lbImgWrapper');
  wrapper.style.transform = `scale(${currentZoom}) rotate(${currentRotation}deg)`;
}

function copyCurrentLightboxUrl() {
  const item = filteredImages[currentLightboxIndex];
  if (item) {
    copyToClipboard(item.url, 'Image URL copied!');
  }
}

function downloadCurrentLightboxImage() {
  const item = filteredImages[currentLightboxIndex];
  if (item) {
    downloadSingleImage(item.url, item.filename, item.format);
  }
}

/* ==========================================================================
   7. Re-scan & Helpers
   ========================================================================== */
async function rescanActivePage() {
  try {
    let tabId = pageMetadata.tabId;
    if (!tabId) {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = activeTab?.id;
    }

    if (!tabId) {
      alert('Unable to find tab to re-scan.');
      return;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: tabId },
      files: ['crawler.js']
    });

    if (results && results[0] && results[0].result) {
      const freshData = results[0].result;
      const rawList = freshData.images || [];
      rawCrawledCount = rawList.length;
      allImages = deduplicateImages(rawList);
      pageMetadata.url = freshData.url;
      pageMetadata.title = freshData.title;

      await chrome.storage.local.set({ lastCrawl: { ...freshData, images: allImages, count: allImages.length } });
      updateHeaderInfo();
      updateFilterCounts();
      applyFilters();
      alert(`Re-scan completed! Found ${allImages.length} clean unique images.`);
    }
  } catch (err) {
    alert('Re-scan error: ' + err.message);
  }
}

async function copyToClipboard(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg || 'Copied to clipboard!');
  } catch (err) {
    prompt('Copy URL manually:', text);
  }
}

function showToast(msg) {
  const toast = document.createElement('div');
  toast.style.cssText = `
    position: fixed;
    bottom: 24px;
    right: 24px;
    background: #059669;
    color: #fff;
    padding: 10px 18px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 8px 20px rgba(0,0,0,0.4);
    z-index: 999;
    transition: opacity 0.3s;
  `;
  toast.textContent = msg;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

/* ==========================================================================
   8. Multi-Page Website Deep Crawler Controller (User Request)
   ========================================================================== */
async function startEntireSiteCrawl(maxPagesCap) {
  if (!pageMetadata.url) {
    alert('No website URL available to crawl.');
    return;
  }

  const banner = document.getElementById('siteCrawlBanner');
  const titleEl = document.getElementById('siteCrawlStatusTitle');
  const urlEl = document.getElementById('siteCrawlCurrentUrl');
  const badgeEl = document.getElementById('siteCrawlStatsBadge');
  const fillEl = document.getElementById('siteCrawlProgressFill');
  const selectLimit = document.getElementById('crawlMaxPagesSelect');
  const btnCrawl = document.getElementById('btnCrawlEntireSite');

  const maxPages = (maxPagesCap !== undefined && maxPagesCap !== null && !isNaN(maxPagesCap))
    ? parseInt(maxPagesCap, 10)
    : (selectLimit && selectLimit.value !== '' ? parseInt(selectLimit.value, 10) : 0);
  if (selectLimit) selectLimit.value = String(maxPages);

  const isUnlimited = maxPages === 0;
  const limitLabel = isUnlimited ? 'All' : String(maxPages);

  // Allow changing limit dynamically during an active crawl
  if (selectLimit && !selectLimit.dataset.boundCrawlListener) {
    selectLimit.dataset.boundCrawlListener = 'true';
    selectLimit.addEventListener('change', () => {
      const newLimit = parseInt(selectLimit.value, 10);
      if (websiteCrawlerInstance && typeof websiteCrawlerInstance.setMaxPages === 'function') {
        websiteCrawlerInstance.setMaxPages(isNaN(newLimit) ? 0 : newLimit);
      }
    });
  }

  banner.style.display = 'flex';
  btnCrawl.disabled = true;
  btnCrawl.style.opacity = '0.6';
  titleEl.textContent = isUnlimited
    ? 'Deep crawling ALL website pages (including Industry & subpages)...'
    : `Deep crawling website pages (up to ${maxPages} pages)...`;
  badgeEl.textContent = isUnlimited
    ? `0 pages • ${allImages.length} images`
    : `0 / ${maxPages} pages • ${allImages.length} images`;
  fillEl.style.width = '2%';

  websiteCrawlerInstance = new WebsiteCrawler({
    maxPages: maxPages,
    concurrency: 5,
    timeoutMs: 8000,
    onProgress: (p) => {
      const curLimit = websiteCrawlerInstance.maxPages;
      const curUnlimited = curLimit === 0;
      const pct = curUnlimited
        ? Math.min(95, Math.round((p.visitedCount / Math.max(1, p.visitedCount + p.queueLength)) * 100))
        : Math.min(100, Math.round((p.visitedCount / Math.max(1, curLimit)) * 100));
      fillEl.style.width = `${p.status === 'finished' ? 100 : Math.max(4, pct)}%`;
      badgeEl.textContent = curUnlimited
        ? `${p.visitedCount} pages (${p.queueLength} queued) • ${p.totalImagesFound} images`
        : `${p.visitedCount} / ${curLimit} pages • ${p.totalImagesFound} images`;
      urlEl.textContent = p.currentUrl ? p.currentUrl.substring(0, 70) : '';
      if (p.status === 'finished') {
        titleEl.textContent = `✅ Website crawl complete! Visited ${p.visitedCount} pages.`;
      }
    },
    onPageDiscovered: () => {
      // Live streaming of discovered images into the active gallery
      if (websiteCrawlerInstance && typeof websiteCrawlerInstance.getImages === 'function') {
        allImages = deduplicateImages(websiteCrawlerInstance.getImages());
      }
      updateFilterCounts();
      applyFilters();
    }
  });

  try {
    const crawledImages = await websiteCrawlerInstance.start(
      pageMetadata.url,
      allImages,
      pageMetadata.pageLinks || []
    );
    rawCrawledCount = crawledImages.length;
    allImages = deduplicateImages(crawledImages);
    updateFilterCounts();
    applyFilters();

    // Persist to storage
    await chrome.storage.local.set({
      lastCrawl: {
        url: pageMetadata.url,
        title: pageMetadata.title + ' (Complete Website Crawled)',
        count: allImages.length,
        images: allImages,
        pageLinks: pageMetadata.pageLinks || []
      }
    });

    showToast(`🌐 Site crawl finished! Collected ${allImages.length} images across all website pages.`);
    setTimeout(() => {
      banner.style.display = 'none';
      btnCrawl.disabled = false;
      btnCrawl.style.opacity = '1';
    }, 4000);
  } catch (err) {
    console.error('Site crawl error:', err);
    alert('Website crawl failed: ' + err.message);
    banner.style.display = 'none';
    btnCrawl.disabled = false;
    btnCrawl.style.opacity = '1';
  }
}

function stopEntireSiteCrawl() {
  if (websiteCrawlerInstance) {
    websiteCrawlerInstance.stop();
    const titleEl = document.getElementById('siteCrawlStatusTitle');
    if (titleEl) titleEl.textContent = '⏹️ Crawl stopped by user.';
    showToast('Website crawl stopped.');
  }
}

/* ==========================================================================
   8. Gemini AI Content Safety & Policy Inspector
   Policy: "Do not work on websites related to Porn, Adult, Medicine, Medical,
   Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship,
   Chemical, Alcohol, Animals."
   ========================================================================== */
let lastAiAssessment = null;
let isAiChecking = false;

async function initGeminiAiState() {
  if (typeof GeminiSafety === 'undefined') return;
  try {
    const config = await GeminiSafety.getConfig();
    updateHeaderGeminiStatus(config.apiKey, config.provider);
    const chk = document.getElementById('chkAutoAiScan');
    if (chk) chk.checked = config.autoCheck !== false;
  } catch (e) {
    console.warn('Could not init AI state:', e);
  }
}

function updateHeaderGeminiStatus(apiKey, provider = 'gemini') {
  const statusText = document.getElementById('headerAiStatusText');
  const btnScan = document.getElementById('btnAiFullGalleryScan');
  const provName = provider === 'groq' ? 'Groq' : 'Gemini';
  const icon = provider === 'groq' ? '⚡' : '✨';

  if (statusText) {
    if (apiKey) {
      statusText.textContent = `AI: ${provName} (Active)`;
      statusText.style.color = provider === 'groq' ? '#34d399' : '#a78bfa';
    } else {
      statusText.textContent = `AI: Set Key (${provName})`;
      statusText.style.color = '#fef08a';
    }
  }

  if (btnScan) {
    btnScan.innerHTML = `<span class="ai-sparkle">${icon}</span><span>${provName} AI Scan All Images</span>`;
  }
}

function switchAiProviderUI(provider) {
  const isGroq = provider === 'groq';
  const cardGemini = document.getElementById('cardProviderGemini');
  const cardGroq = document.getElementById('cardProviderGroq');
  const secGemini = document.getElementById('sectionGeminiSettings');
  const secGroq = document.getElementById('sectionGroqSettings');
  const radioGemini = document.getElementById('radioProviderGemini');
  const radioGroq = document.getElementById('radioProviderGroq');

  if (cardGemini) cardGemini.classList.toggle('active', !isGroq);
  if (cardGroq) cardGroq.classList.toggle('active', isGroq);
  if (secGemini) secGemini.style.display = isGroq ? 'none' : 'block';
  if (secGroq) secGroq.style.display = isGroq ? 'block' : 'none';
  if (radioGemini) radioGemini.checked = !isGroq;
  if (radioGroq) radioGroq.checked = isGroq;
}

async function openGeminiSettingsModal() {
  const modal = document.getElementById('geminiSettingsModal');
  if (!modal) return;
  const config = await GeminiSafety.getConfig();

  // Populate Gemini values
  document.getElementById('geminiApiKeyInput').value = config.geminiApiKey || '';
  document.getElementById('geminiModelSelect').value = config.geminiModel || 'gemini-3.5-flash-lite';

  // Populate Groq values
  document.getElementById('groqApiKeyInput').value = config.groqApiKey || '';
  let activeGroqModel = config.groqModel || 'qwen/qwen3.8-27b';
  if (activeGroqModel.includes('llama-3.2') || activeGroqModel.includes('llama-4-scout')) activeGroqModel = 'qwen/qwen3.8-27b';
  document.getElementById('groqModelSelect').value = activeGroqModel;

  document.getElementById('geminiAutoCheckSetting').checked = config.autoCheck !== false;
  const batchSelect = document.getElementById('aiBatchSizeSelect');
  if (batchSelect) batchSelect.value = String(config.aiBatchSize || 40);

  // Set active provider radio
  switchAiProviderUI(config.provider || 'gemini');

  const testRes = document.getElementById('geminiKeyTestResult');
  testRes.style.display = 'none';
  testRes.className = 'key-test-result';
  testRes.innerHTML = '';
  modal.style.display = 'flex';
}

function closeGeminiSettingsModal() {
  const modal = document.getElementById('geminiSettingsModal');
  if (modal) modal.style.display = 'none';
}

async function saveGeminiSettingsFromModal() {
  const isGroq = document.getElementById('radioProviderGroq')?.checked;
  const provider = isGroq ? 'groq' : 'gemini';

  const geminiApiKey = document.getElementById('geminiApiKeyInput').value.trim();
  const geminiModel = document.getElementById('geminiModelSelect').value;
  const groqApiKey = document.getElementById('groqApiKeyInput').value.trim();
  const groqModel = document.getElementById('groqModelSelect').value;
  const autoCheck = document.getElementById('geminiAutoCheckSetting').checked;
  const aiBatchSize = document.getElementById('aiBatchSizeSelect')?.value || '40';

  await GeminiSafety.saveConfig({
    provider,
    geminiApiKey,
    geminiModel,
    groqApiKey,
    groqModel,
    autoCheck,
    aiBatchSize: parseInt(aiBatchSize, 10)
  });

  const activeKey = isGroq ? groqApiKey : geminiApiKey;
  updateHeaderGeminiStatus(activeKey, provider);

  const autoScanChk = document.getElementById('chkAutoAiScan');
  if (autoScanChk) autoScanChk.checked = autoCheck;

  showToast(`✅ AI Safety settings saved (${isGroq ? 'Groq Cloud' : 'Google Gemini'})!`);
  closeGeminiSettingsModal();

  // If a screenshot is already active in the modal, run inspection immediately
  if (activeScreenshotDataUrl && document.getElementById('screenshotModal')?.style.display !== 'none') {
    runGeminiAiInspection(activeScreenshotDataUrl);
  }
}

async function testGeminiSettingsKey() {
  const isGroq = document.getElementById('radioProviderGroq')?.checked;
  const provider = isGroq ? 'groq' : 'gemini';

  const apiKey = isGroq
    ? document.getElementById('groqApiKeyInput').value.trim()
    : document.getElementById('geminiApiKeyInput').value.trim();

  const model = isGroq
    ? document.getElementById('groqModelSelect').value
    : document.getElementById('geminiModelSelect').value;

  const testRes = document.getElementById('geminiKeyTestResult');
  const btn = document.getElementById('btnTestGeminiKey');

  if (!apiKey) {
    testRes.style.display = 'block';
    testRes.className = 'key-test-result error';
    testRes.textContent = `Please enter your ${isGroq ? 'Groq' : 'Gemini'} API key first.`;
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Testing connection...';
  testRes.style.display = 'block';
  testRes.className = 'key-test-result';
  testRes.style.background = '#1e293b';
  testRes.style.color = '#93c5fd';
  testRes.textContent = `Connecting to ${isGroq ? 'Groq Cloud (api.groq.com)' : 'Google Gemini API'}...`;

  const res = await GeminiSafety.testApiKey(apiKey, model, provider);
  btn.disabled = false;
  btn.textContent = '🔍 Test Key Connection';

  if (res.success) {
    testRes.className = 'key-test-result success';
    testRes.textContent = '✅ ' + res.message;
  } else {
    testRes.className = 'key-test-result error';
    testRes.textContent = '❌ ' + res.message;
  }
}

function toggleApiKeyVisibility() {
  const input = document.getElementById('geminiApiKeyInput');
  if (!input) return;
  input.type = input.type === 'password' ? 'text' : 'password';
}

function toggleGroqKeyVisibility() {
  const input = document.getElementById('groqApiKeyInput');
  if (!input) return;
  input.type = input.type === 'password' ? 'text' : 'password';
}

/**
 * Runs Gemini Multimodal AI vision analysis on the entire screenshot
 */
async function runGeminiAiInspection(dataUrl) {
  if (!dataUrl) return;
  const card = document.getElementById('geminiAssessmentCard');
  const triggerBtn = document.getElementById('btnTriggerAiCheck');
  if (!card) return;

  const config = await GeminiSafety.getConfig();
  if (!config.apiKey) {
    card.style.display = 'block';
    card.innerHTML = `
      <div class="ai-card-no-key">
        <div class="msg-left">
          <span style="font-size: 16px;">⚠️</span>
          <div>
            <strong>Gemini API Key Required:</strong>
            <span> Add your free Google Gemini API key to check this screenshot against the 10 restricted categories (Porn, Medical, Food, Weapons, Animals, etc.).</span>
          </div>
        </div>
        <button id="btnPromptSetKey" class="btn btn-secondary" style="font-size: 11px; padding: 4px 10px;">⚙️ Enter API Key</button>
      </div>
    `;
    document.getElementById('btnPromptSetKey')?.addEventListener('click', openGeminiSettingsModal);
    return;
  }

  if (isAiChecking) return;
  isAiChecking = true;
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<span>⏳ Analyzing with Gemini...</span>';
  }

  card.style.display = 'block';
  card.innerHTML = `
    <div class="ai-card-loading">
      <div class="ai-spinner-small"></div>
      <div>
        <strong>Gemini AI is inspecting entire screenshot...</strong>
        <div style="font-size: 11px; color: #a5b4fc; margin-top: 2px;">
          Checking for: Porn/Adult, Medical/Hospital, Food, Weapons (Knife), Defence, Aircraft, Marine, Chemical, Alcohol, Animals.
        </div>
      </div>
    </div>
  `;

  try {
    const result = await GeminiSafety.analyzeScreenshot(dataUrl, {
      apiKey: config.apiKey,
      model: config.model
    });

    lastAiAssessment = result;

    if (result.error) {
      card.innerHTML = `
        <div class="ai-card-error">
          <div>
            <strong>Gemini AI Inspection Failed:</strong> ${escapeHtml(result.message)}
          </div>
          <button id="btnRetryAiCheck" class="btn btn-secondary" style="font-size: 11px; padding: 4px 8px;">🔄 Retry</button>
        </div>
      `;
      document.getElementById('btnRetryAiCheck')?.addEventListener('click', () => runGeminiAiInspection(dataUrl));
      return;
    }

    if (result.isProhibited) {
      // PROHIBITED CONTENT DETECTED!
      const catPills = (result.detectedCategories || []).map(c => `
        <span class="ai-category-pill">🚨 ${escapeHtml(c)}</span>
      `).join('');

      const detailsHtml = (result.details && result.details.length > 0)
        ? `<ul class="ai-details-list">
            ${result.details.map(d => `
              <li><strong>[${escapeHtml(d.category)}] ${escapeHtml(d.location || 'Screenshot')}:</strong> ${escapeHtml(d.description)}</li>
            `).join('')}
          </ul>`
        : '';

      card.innerHTML = `
        <div class="ai-card-danger">
          <div class="ai-status-row">
            <div class="ai-danger-title">
              <span>🚨</span>
              <span>ERROR: RESTRICTED IMAGE DETECTED (VISUAL TEST FAILED)</span>
            </div>
            <span class="ai-decision-badge">DO NOT WORK ON THIS WEBSITE</span>
          </div>

          <div class="ai-categories-container">
            ${catPills}
          </div>

          <div class="ai-danger-summary">
            <strong>Policy Error Notice:</strong> "Do not work on websites related to Porn, Adult, Medicine, Medical, Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."<br>
            <span>${escapeHtml(result.summary)}</span>
          </div>

          ${detailsHtml}
        </div>
      `;

      showToast('🚨 ERROR: Restricted category image detected visually! Do not work on this website.');

    } else {
      // CLEAN / SAFE
      card.innerHTML = `
        <div class="ai-card-safe">
          <div class="ai-status-row">
            <span>✅ SAFE TO PROCEED: No Restricted Categories Detected</span>
          </div>
          <div class="ai-summary-text">
            ${escapeHtml(result.summary)}<br>
            <small style="color: #6ee7b7;">✓ Porn/Adult, Medical/Hospital, Food, Weapons, Defence, Aircraft, Marine, Chemical, Alcohol, Animals are all clear.</small>
          </div>
        </div>
      `;
    }

  } catch (err) {
    card.innerHTML = `
      <div class="ai-card-error">
        <div><strong>Error running Gemini inspection:</strong> ${escapeHtml(err.message)}</div>
      </div>
    `;
  } finally {
    isAiChecking = false;
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = '<span>🤖 Scan Screenshot with Gemini AI</span>';
    }
  }
}

/**
 * Direct Gemini AI Full Scan across ALL crawled images in the gallery.
 * Scans ALL 60-image batches sequentially until all images are verified clean
 * or a restricted image is detected. Stops immediately if any violation is found.
 */
async function triggerFullGalleryAiScan() {
  const banner = document.getElementById('galleryAiStatusBanner');
  const card = document.getElementById('galleryAiStatusCard');
  if (!banner || !card) return;

  if (allImages.length === 0) {
    alert('No images crawled yet to inspect. Please scan a webpage first.');
    return;
  }

  const config = await GeminiSafety.getConfig();
  const provider = config.provider || 'gemini';
  const provLabel = provider === 'groq' ? 'Groq' : 'Gemini';
  const provIcon = provider === 'groq' ? '⚡' : '✨';
  const provHelpUrl = provider === 'groq' ? 'https://console.groq.com/keys' : 'https://aistudio.google.com/app/apikey';

  if (!config.apiKey) {
    banner.style.display = 'block';
    card.innerHTML = `
      <div class="ai-card-no-key">
        <div class="msg-left">
          <span style="font-size: 18px;">${provIcon}</span>
          <div>
            <strong>${provLabel} API Key Required:</strong>
            <span>Add your ${provLabel} API key (${provHelpUrl}) to run AI content safety checks for restricted categories (Porn, Medical, Food, Weapons, Defence, Aircraft, Marine, Chemical, Alcohol, Animals).</span>
          </div>
        </div>
        <button id="btnPromptSetKeyBanner" class="btn btn-secondary" style="font-size: 11px; padding: 6px 12px;">⚙️ Configure API Key</button>
      </div>
    `;
    document.getElementById('btnPromptSetKeyBanner')?.addEventListener('click', openGeminiSettingsModal);
    openGeminiSettingsModal();
    return;
  }

  // Determine items to scan (filtered items if search/filter is active, otherwise all crawled images)
  const hasActiveFilter = filteredImages.length > 0 && filteredImages.length < allImages.length;
  const targetImages = hasActiveFilter ? filteredImages : allImages;
  const filterDesc = hasActiveFilter ? ` (${filteredImages.length} filtered items)` : '';

  // For high visual fidelity, scan in batches of 40 (or customizable in AI Settings)
  const batchSize = config.aiBatchSize ? parseInt(config.aiBatchSize, 10) : 40;
  const totalBatches = Math.max(1, Math.ceil(targetImages.length / batchSize));

  banner.style.display = 'block';
  banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const aiHeaderBtn = document.getElementById('btnAiFullGalleryScan');
  if (aiHeaderBtn) {
    aiHeaderBtn.disabled = true;
    aiHeaderBtn.innerHTML = `<span class="ai-sparkle">⏳</span><span>Analyzing with ${provLabel}...</span>`;
  }

  try {
    let prohibitedResult = null;
    let failedBatchNum = 1;
    let failedItemsRange = '';
    let failedItemsList = [];
    let detectedViolators = [];

    for (let b = 0; b < totalBatches; b++) {
      const startIdx = b * batchSize;
      const scanItems = targetImages.slice(startIdx, startIdx + batchSize);
      const startNum = startIdx + 1;
      const endNum = startIdx + scanItems.length;

      card.innerHTML = `
        <div class="ai-card-loading">
          <div class="ai-spinner-small"></div>
          <div>
            <strong>${provIcon} ${provLabel} AI (${escapeHtml(config.model)}) scanning Batch ${b + 1} of ${totalBatches}${filterDesc} (Items ${startNum} - ${endNum})...</strong>
            <div style="font-size: 11px; color: #a5b4fc; margin-top: 2px;">
              Strict Visual Policy Check: 🔞 Porn, 🏥 Medical, 🍔 Food, 🔪 Weapons, 🛡️ Defence, ✈️ Aircraft (Fighter Jets), 🚢 Marine, 🧪 Chemical, 🍷 Alcohol, 🐾 Animals.
            </div>
          </div>
        </div>
      `;

      let result;
      if (scanItems.length === 1) {
        // High fidelity: test the single image directly in full resolution!
        result = await GeminiSafety.analyzeScreenshot(scanItems[0].url, {
          apiKey: config.apiKey,
          model: config.model,
          provider: provider
        });
      } else {
        // Render high-contrast batch screenshot collage
        const dataUrl = await createBatchScreenshotDataUrl(scanItems, b, totalBatches, startNum, endNum);
        activeScreenshotDataUrl = dataUrl;
        result = await GeminiSafety.analyzeScreenshot(dataUrl, {
          apiKey: config.apiKey,
          model: config.model,
          provider: provider
        });
      }

      lastAiAssessment = result;

      if (result.error) {
        card.innerHTML = `
          <div class="ai-card-error">
            <div><strong>${provLabel} AI Scan Error on Part ${b + 1}:</strong> ${escapeHtml(result.message)}</div>
            <button id="btnRetryAiBanner" class="btn btn-secondary" style="font-size: 11px; padding: 4px 8px;">🔄 Retry Scan</button>
          </div>
        `;
        document.getElementById('btnRetryAiBanner')?.addEventListener('click', triggerFullGalleryAiScan);
        return;
      }

      if (result.isProhibited) {
        prohibitedResult = result;
        failedBatchNum = b + 1;
        failedItemsRange = `${startNum} - ${endNum}`;
        failedItemsList = scanItems;

        // Map AI detected violation(s) to exact image items
        detectedViolators = [];
        if (result.details && result.details.length > 0) {
          result.details.forEach(d => {
            let matchedItem = null;
            // 1. Try matching by numerical tile index
            let tNum = (typeof d.tileNumber === 'number' && !isNaN(d.tileNumber)) ? d.tileNumber : null;
            if (tNum === null && d.location) {
              const m = String(d.location).match(/\d+/);
              if (m) tNum = parseInt(m[0], 10);
            }

            if (tNum !== null) {
              // Check if tNum is global index (startNum <= tNum <= endNum)
              if (tNum >= startNum && tNum <= endNum) {
                matchedItem = scanItems[tNum - startNum];
              } else if (tNum >= 1 && tNum <= scanItems.length) {
                // Check if tNum is relative batch index (1 <= tNum <= scanItems.length)
                matchedItem = scanItems[tNum - 1];
              }
            }

            if (matchedItem) {
              matchedItem._isAiViolator = true;
              matchedItem._aiCategory = d.category || (result.detectedCategories || []).join(', ');
              matchedItem._aiDescription = d.description || result.summary || '';
              if (!detectedViolators.some(v => v.id === matchedItem.id)) {
                detectedViolators.push(matchedItem);
              }
            }
          });
        }

        // Fail-safe: if no exact tile index was extracted or single image scanned
        if (detectedViolators.length === 0) {
          if (scanItems.length === 1) {
            scanItems[0]._isAiViolator = true;
            scanItems[0]._aiCategory = (result.detectedCategories || []).join(', ');
            scanItems[0]._aiDescription = (result.details && result.details[0]?.description) || result.summary || '';
            detectedViolators.push(scanItems[0]);
          } else {
            // Flag entire batch so user can inspect any of them
            scanItems.forEach(item => {
              item._isAiViolator = true;
              item._aiCategory = (result.detectedCategories || []).join(', ');
              item._aiDescription = result.summary || 'Restricted category detected in this batch';
              detectedViolators.push(item);
            });
          }
        }

        // Highlight violating cards and refresh filter counts
        updateFilterCounts();
        renderGalleryCards();
        break; // ZERO TOLERANCE: Halt scan immediately on first detected violation!
      }
    }

    if (prohibitedResult) {
      // VIOLATION DETECTED!
      const catPills = (prohibitedResult.detectedCategories || []).map(c => `
        <span class="ai-category-pill">🚨 ${escapeHtml(c)}</span>
      `).join('');

      const detailsHtml = (prohibitedResult.details && prohibitedResult.details.length > 0)
        ? `<ul class="ai-details-list">
            ${prohibitedResult.details.map(d => `
              <li><strong>[${escapeHtml(d.category)}] ${escapeHtml(d.location || 'Images')}:</strong> ${escapeHtml(d.description)}</li>
            `).join('')}
          </ul>`
        : '';

      const violatorsListHtml = (detectedViolators && detectedViolators.length > 0)
        ? `
          <div class="ai-violators-section">
            <div class="ai-violators-header">
              <span class="ai-violators-title">🚨 Identified Restricted Image(s) (${detectedViolators.length}):</span>
              <button id="btnFilterToViolations" class="btn-filter-violators" title="Show only violating images in the gallery">🔍 Filter to Restricted Only (${detectedViolators.length})</button>
            </div>
            <div class="ai-violators-grid">
              ${detectedViolators.map(v => `
                <div class="ai-violator-card" data-violator-id="${escapeHtml(v.id)}">
                  <div class="violator-thumb-wrapper">
                    <img src="${escapeHtml(v.url)}" class="violator-thumb" alt="${escapeHtml(v.filename)}">
                  </div>
                  <div class="violator-info">
                    <div class="violator-title" title="${escapeHtml(v.filename)}">${escapeHtml(v.filename)}</div>
                    <span class="violator-category-badge">🚨 ${escapeHtml(v._aiCategory || 'RESTRICTED')}</span>
                    <div class="violator-desc">${escapeHtml(v._aiDescription || 'Violation detected visually by AI')}</div>
                    <div class="violator-actions">
                      <button class="btn-violator-locate" data-target-id="${escapeHtml(v.id)}">🎯 Jump to Image</button>
                      <button class="btn btn-secondary btn-violator-view" data-target-id="${escapeHtml(v.id)}" style="font-size: 11px; padding: 4px 10px;">👁️ Inspect Fullscreen</button>
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `
        : '';

      card.innerHTML = `
        <div class="ai-card-danger">
          <div class="ai-status-row">
            <div class="ai-danger-title">
              <span>🚨</span>
              <span>ERROR: RESTRICTED IMAGE DETECTED IN PART ${failedBatchNum} (Items ${failedItemsRange})</span>
            </div>
            <div style="display: flex; gap: 8px; align-items: center;">
              <span class="ai-decision-badge">DO NOT WORK ON THIS WEBSITE</span>
              <button id="btnViewAiScreenshot" class="btn btn-secondary" style="font-size: 11px; padding: 3px 8px;">View Screenshot</button>
            </div>
          </div>

          <div class="ai-categories-container">
            ${catPills}
          </div>

          <div class="ai-danger-summary">
            <strong>Policy Error Notice:</strong> "Do not work on websites related to Porn, Adult, Medicine, Medical, Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."<br>
            <span>${escapeHtml(prohibitedResult.summary)}</span>
          </div>

          ${detailsHtml}
          ${violatorsListHtml}
        </div>
      `;

      document.getElementById('btnViewAiScreenshot')?.addEventListener('click', openScreenshotModal);

      // Wire up Filter to Restricted Only button
      document.getElementById('btnFilterToViolations')?.addEventListener('click', () => {
        const restrictedChip = document.getElementById('chipRestrictedFilter');
        if (restrictedChip) {
          document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
          restrictedChip.classList.add('active');
          applyFilters();
          showToast(`🚨 Showing only ${detectedViolators.length} restricted image(s)`);
        }
      });

      // Wire up Jump to Image buttons
      card.querySelectorAll('.btn-violator-locate').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.targetId;
          jumpToImageCard(targetId);
        });
      });

      // Wire up Inspect Fullscreen buttons
      card.querySelectorAll('.btn-violator-view').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.targetId;
          const idx = filteredImages.findIndex(img => img.id === targetId);
          if (idx !== -1) {
            openLightbox(idx);
          } else {
            jumpToImageCard(targetId);
            const newIdx = filteredImages.findIndex(img => img.id === targetId);
            if (newIdx !== -1) openLightbox(newIdx);
          }
        });
      });

      showToast(`🚨 ERROR: Prohibited [${(prohibitedResult.detectedCategories || []).join(', ')}] detected visually! Do not work on this website.`);

    } else {
      // ALL BATCHES CLEAN & SAFE
      card.innerHTML = `
        <div class="ai-card-safe">
          <div class="ai-status-row" style="display: flex; justify-content: space-between; align-items: center;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span>✅</span>
              <span>SAFE TO PROCEED: All ${targetImages.length} Images Verified Clean (${totalBatches} Parts Checked)</span>
            </div>
            <button id="btnCloseAiBanner" class="btn btn-secondary" style="font-size: 11px; padding: 2px 8px;">Dismiss</button>
          </div>
          <div class="ai-summary-text">
            ${escapeHtml(lastAiAssessment?.summary || 'No restricted visual content detected across all scanned images.')}<br>
            <small style="color: #6ee7b7;">✓ Porn/Adult, Medical/Hospital, Food, Weapons, Defence, Aircraft, Marine, Chemical, Alcohol, Animals are all clear.</small>
          </div>
        </div>
      `;
      document.getElementById('btnCloseAiBanner')?.addEventListener('click', () => {
        banner.style.display = 'none';
      });
      showToast(`✅ ${provLabel} AI Safety Check: All ${targetImages.length} images 100% clean! Safe to proceed.`);
    }

  } catch (err) {
    console.error('triggerFullGalleryAiScan error:', err);
    card.innerHTML = `
      <div class="ai-card-error">
        <div><strong>Error running ${provLabel} inspection:</strong> ${escapeHtml(err.message)}</div>
      </div>
    `;
  } finally {
    if (aiHeaderBtn) {
      aiHeaderBtn.disabled = false;
      aiHeaderBtn.innerHTML = `<span class="ai-sparkle">${provIcon}</span><span>${provLabel} AI Scan All Images</span>`;
    }
  }
}

/**
 * Tests an individual image with Gemini Multimodal Vision API in native resolution.
 * Triggered from the 🤖 button on gallery card hover actions or Lightbox toolbar.
 */
async function testSingleImageWithAi(img, cardEl) {
  if (!img || !img.url) return;

  const config = await GeminiSafety.getConfig();
  const provider = config.provider || 'gemini';
  const provLabel = provider === 'groq' ? 'Groq' : 'Gemini';
  const provIcon = provider === 'groq' ? '⚡' : '🤖';

  if (!config.apiKey) {
    openGeminiSettingsModal();
    return;
  }

  showToast(`${provIcon} ${provLabel} AI analyzing: ${img.filename}...`);
  const banner = document.getElementById('galleryAiStatusBanner');
  const card = document.getElementById('galleryAiStatusCard');

  if (banner && card) {
    banner.style.display = 'block';
    card.innerHTML = `
      <div class="ai-card-loading">
        <div class="ai-spinner-small"></div>
        <div>
          <strong>${provIcon} ${provLabel} AI (${escapeHtml(config.model)}) analyzing single image: ${escapeHtml(img.filename)}...</strong>
          <div style="font-size: 11px; color: #a5b4fc; margin-top: 2px;">
            Checking for: 🔞 Porn, 🏥 Medical, 🍔 Food, 🔪 Weapons, 🛡️ Defence, ✈️ Aircraft, 🚢 Marine, 🧪 Chemical, 🍷 Alcohol, 🐾 Animals.
          </div>
        </div>
      </div>
    `;
    banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  try {
    const result = await GeminiSafety.analyzeScreenshot(img.url, {
      apiKey: config.apiKey,
      model: config.model,
      provider: provider
    });

    if (result.error) {
      if (card) {
        card.innerHTML = `
          <div class="ai-card-error">
            <div><strong>${provLabel} AI Error:</strong> ${escapeHtml(result.message)}</div>
          </div>
        `;
      }
      return;
    }

    if (result.isProhibited) {
      img._isAiViolator = true;
      img._aiCategory = (result.detectedCategories || []).join(', ');
      img._aiDescription = (result.details && result.details[0]?.description) || result.summary || '';

      updateFilterCounts();
      renderGalleryCards();

      const catPills = (result.detectedCategories || []).map(c => `
        <span class="ai-category-pill">🚨 ${escapeHtml(c)}</span>
      `).join('');

      const detailsHtml = (result.details && result.details.length > 0)
        ? `<ul class="ai-details-list">
            ${result.details.map(d => `
              <li><strong>[${escapeHtml(d.category)}] ${escapeHtml(d.location || img.filename)}:</strong> ${escapeHtml(d.description)}</li>
            `).join('')}
          </ul>`
        : '';

      if (card) {
        card.innerHTML = `
          <div class="ai-card-danger">
            <div class="ai-status-row">
              <div class="ai-danger-title">
                <span>🚨</span>
                <span>ERROR: RESTRICTED IMAGE DETECTED (${escapeHtml(img.filename)})</span>
              </div>
              <span class="ai-decision-badge">DO NOT WORK ON THIS WEBSITE</span>
            </div>

            <div class="ai-categories-container">
              ${catPills}
            </div>

            <div class="ai-danger-summary">
              <strong>Policy Error Notice:</strong> "Do not work on websites related to Porn, Adult, Medicine, Medical, Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."<br>
              <span>${escapeHtml(result.summary)}</span>
            </div>

            ${detailsHtml}

            <div class="ai-violators-section">
              <div class="ai-violators-header">
                <span class="ai-violators-title">🚨 Identified Restricted Image:</span>
                <button id="btnFilterToViolationsSingle" class="btn-filter-violators" title="Show only violating images in the gallery">🔍 Filter to Restricted Only</button>
              </div>
              <div class="ai-violators-grid">
                <div class="ai-violator-card" data-violator-id="${escapeHtml(img.id)}">
                  <div class="violator-thumb-wrapper">
                    <img src="${escapeHtml(img.url)}" class="violator-thumb" alt="${escapeHtml(img.filename)}">
                  </div>
                  <div class="violator-info">
                    <div class="violator-title" title="${escapeHtml(img.filename)}">${escapeHtml(img.filename)}</div>
                    <span class="violator-category-badge">🚨 ${escapeHtml(img._aiCategory || 'RESTRICTED')}</span>
                    <div class="violator-desc">${escapeHtml(img._aiDescription || 'Violation detected visually by AI')}</div>
                    <div class="violator-actions">
                      <button class="btn-violator-locate" data-target-id="${escapeHtml(img.id)}">🎯 Jump to Image</button>
                      <button class="btn btn-secondary btn-violator-view" data-target-id="${escapeHtml(img.id)}" style="font-size: 11px; padding: 4px 10px;">👁️ Inspect Fullscreen</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;

        document.getElementById('btnFilterToViolationsSingle')?.addEventListener('click', () => {
          const restrictedChip = document.getElementById('chipRestrictedFilter');
          if (restrictedChip) {
            document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
            restrictedChip.classList.add('active');
            applyFilters();
          }
        });

        card.querySelectorAll('.btn-violator-locate').forEach(btn => {
          btn.addEventListener('click', () => {
            jumpToImageCard(btn.dataset.targetId);
          });
        });

        card.querySelectorAll('.btn-violator-view').forEach(btn => {
          btn.addEventListener('click', () => {
            const targetId = btn.dataset.targetId;
            const idx = filteredImages.findIndex(i => i.id === targetId);
            if (idx !== -1) openLightbox(idx);
          });
        });
      }

      showToast(`🚨 ERROR: Prohibited [${(result.detectedCategories || []).join(', ')}] detected in ${img.filename}!`);

    } else {
      if (card) {
        card.innerHTML = `
          <div class="ai-card-safe">
            <div class="ai-status-row" style="display: flex; justify-content: space-between; align-items: center;">
              <div style="display: flex; align-items: center; gap: 8px;">
                <span>✅</span>
                <span>SAFE: ${escapeHtml(img.filename)} has no restricted categories.</span>
              </div>
              <button id="btnCloseAiBanner" class="btn btn-secondary" style="font-size: 11px; padding: 2px 8px;">Dismiss</button>
            </div>
            <div class="ai-summary-text">
              ${escapeHtml(result.summary)}
            </div>
          </div>
        `;
        document.getElementById('btnCloseAiBanner')?.addEventListener('click', () => {
          banner.style.display = 'none';
        });
      }
      showToast(`✅ Clean: ${img.filename} is safe to work on.`);
    }

  } catch (err) {
    if (card) {
      card.innerHTML = `
        <div class="ai-card-error">
          <div><strong>Error inspecting image:</strong> ${escapeHtml(err.message)}</div>
        </div>
      `;
    }
  }
}



