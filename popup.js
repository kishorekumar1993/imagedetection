/**
 * Popup Script for Image Crawler & Gallery Capture
 */
let crawledData = {
  url: '',
  title: '',
  count: 0,
  images: []
};

document.addEventListener('DOMContentLoaded', () => {
  initPopup();

  document.getElementById('btnRescan').addEventListener('click', scanCurrentTab);
  document.getElementById('btnCrawlSiteQuick').addEventListener('click', startEntireSiteCrawlFromPopup);
  document.getElementById('btnBatch60Quick').addEventListener('click', start60ScreenshotWorkflow);
  document.getElementById('btnOpenGallery').addEventListener('click', () => openGallery(false));
  document.getElementById('btnAiSafetyScan').addEventListener('click', () => runPopupAiSafetyScan());
  document.getElementById('btnPopupGeminiSettings').addEventListener('click', openGeminiSettingsFromPopup);
  document.getElementById('btnScreenshotPage').addEventListener('click', screenshotPage);
  document.getElementById('btnDownloadAll').addEventListener('click', downloadAllImagesThrottled);
});

async function startEntireSiteCrawlFromPopup() {
  await chrome.storage.local.set({ autoRunSiteCrawl: true, siteCrawlMaxPages: 25 });
  chrome.tabs.create({ url: chrome.runtime.getURL('gallery.html?action=crawlSite&maxPages=25') });
}

async function initPopup() {
  await updatePopupGeminiStatus();
  await scanCurrentTab();
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function scanCurrentTab() {
  const grid = document.getElementById('quickGrid');
  grid.innerHTML = `
    <div class="loading-state">
      <div class="spinner"></div>
      <p>Crawling images from website...</p>
    </div>
  `;

  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      showError('Unable to detect active browser tab.');
      return;
    }

    if (tab.url?.startsWith('chrome://') || tab.url?.startsWith('edge://') || tab.url?.startsWith('chrome-extension://')) {
      showError('Cannot crawl browser internal system pages. Please navigate to any website.');
      return;
    }

    const domain = new URL(tab.url).hostname;
    document.getElementById('siteDomain').textContent = domain;
    document.getElementById('pageTitleTruncated').textContent = tab.title || domain;

    // Execute crawler script
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['crawler.js']
    });

    if (results && results[0] && results[0].result) {
      crawledData = results[0].result;
      // Store in chrome.storage.local so gallery.html can read it immediately
      await chrome.storage.local.set({
        lastCrawl: crawledData,
        lastTabId: tab.id
      });
      renderPopupStats();
    } else {
      showError('No images detected or permission blocked.');
    }
  } catch (err) {
    console.error('Scan error:', err);
    showError('Could not crawl page: ' + (err.message || 'Unknown error'));
  }
}

function renderPopupStats() {
  const { images, count } = crawledData;

  document.getElementById('totalCount').textContent = count;
  const largeCount = images.filter((img) => (img.width >= 800 || img.height >= 800)).length;
  const cleanCount = images.filter((img) => ['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(img.format)).length;

  document.getElementById('largeCount').textContent = largeCount;
  const cleanEl = document.getElementById('cleanCount');
  if (cleanEl) cleanEl.textContent = cleanCount;
  document.getElementById('previewSubtext').textContent = `${count} clean items`;

  const grid = document.getElementById('quickGrid');
  grid.innerHTML = '';

  if (images.length === 0) {
    grid.innerHTML = `
      <div class="loading-state">
        <p>No images found on this page.</p>
      </div>
    `;
    return;
  }

  // Display first 16 images in quick preview
  const previewSlice = images.slice(0, 16);
  previewSlice.forEach((img) => {
    const card = document.createElement('div');
    card.className = 'thumb-card';
    card.title = `${img.filename} (${img.width}x${img.height})`;

    const imageEl = document.createElement('img');
    imageEl.src = img.url;
    imageEl.loading = 'lazy';
    imageEl.alt = img.alt || 'Crawled image';
    imageEl.onerror = () => {
      card.style.display = 'none';
    };

    card.appendChild(imageEl);

    card.addEventListener('click', () => {
      openGallery(false);
    });

    grid.appendChild(card);
  });
}

function showError(msg) {
  const grid = document.getElementById('quickGrid');
  grid.innerHTML = `
    <div class="loading-state" style="color: #f87171; text-align: center; padding: 12px;">
      <p style="font-weight: 600; margin-bottom: 4px;">Notice</p>
      <p style="font-size: 11px;">${msg}</p>
    </div>
  `;
  document.getElementById('previewSubtext').textContent = '0 items';
}

async function start60ScreenshotWorkflow() {
  await chrome.storage.local.set({ autoRun60BatchScreenshot: true });
  openGallery(true);
}

function openGallery(autoScreenshot = false, action = '') {
  let query = '';
  if (action) {
    query = `?action=${encodeURIComponent(action)}`;
  } else if (autoScreenshot) {
    query = '?action=batch60';
  }
  chrome.tabs.create({ url: chrome.runtime.getURL('gallery.html' + query) });
}

async function screenshotPage() {
  try {
    const tab = await getActiveTab();
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    
    // Download tab screenshot
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `tab-screenshot-${timestamp}.png`;
    
    await chrome.downloads.download({
      url: dataUrl,
      filename: filename,
      saveAs: false
    });

  } catch (err) {
    alert('Failed to capture tab screenshot: ' + err.message);
  }
}

async function downloadAllImagesThrottled() {
  if (!crawledData.images || crawledData.images.length === 0) {
    alert('No images available to download.');
    return;
  }

  const confirmDownload = confirm(`Download all ${crawledData.images.length} images from this page?`);
  if (!confirmDownload) return;

  let downloadIndex = 0;
  for (const item of crawledData.images) {
    try {
      downloadIndex++;
      const ext = item.format || 'jpg';
      const cleanName = (item.filename || `image_${downloadIndex}`).replace(/[<>:"/\\|?*]+/g, '_');
      const filename = `crawled_images/${String(downloadIndex).padStart(4, '0')}_${cleanName}.${ext}`;

      await chrome.downloads.download({
        url: item.url,
        filename: filename,
        conflictAction: 'uniquify'
      });

      // Throttle slightly every 10 downloads to prevent browser blocking
      if (downloadIndex % 10 === 0) {
        await new Promise(r => setTimeout(r, 200));
      }
    } catch (e) {
      console.warn('Failed to download image:', item.url, e);
    }
  }
}

/* ==========================================================================
   AI Content Safety Helpers for Popup (Gemini & Groq Cloud)
   ========================================================================== */
async function updatePopupGeminiStatus() {
  if (typeof GeminiSafety === 'undefined') return;
  try {
    const config = await GeminiSafety.getConfig();
    const provider = config.provider || 'gemini';
    const provName = provider === 'groq' ? 'Groq' : 'Gemini';
    const provIcon = provider === 'groq' ? '⚡' : '✨';

    const badge = document.getElementById('popupAiBadgeText');
    if (badge) {
      if (config.apiKey) {
        badge.textContent = `${provName} ✓`;
        badge.style.color = provider === 'groq' ? '#34d399' : '#a78bfa';
      } else {
        badge.textContent = `Set ${provName}`;
        badge.style.color = '#fef08a';
      }
    }

    const aiBtnText = document.getElementById('aiScanBtnText');
    if (aiBtnText) {
      aiBtnText.textContent = `${provIcon} ${provName} AI Full Scan (All Images)`;
    }
  } catch (e) {}
}

async function openGeminiSettingsFromPopup() {
  // Open the interactive gallery directly with the settings modal open
  const url = chrome.runtime.getURL('gallery.html?action=settings');
  chrome.tabs.create({ url: url });
}

async function runPopupAiSafetyScan() {
  const card = document.getElementById('popupAiAssessmentCard');
  if (!card) return;

  if (typeof GeminiSafety === 'undefined') {
    alert('GeminiSafety module not loaded.');
    return;
  }

  const config = await GeminiSafety.getConfig();
  const provider = config.provider || 'gemini';
  const provName = provider === 'groq' ? 'Groq' : 'Gemini';

  if (!config.apiKey) {
    card.style.display = 'block';
    card.className = 'popup-ai-card popup-ai-no-key';
    card.innerHTML = `
      <div><strong>${provName} Key Required:</strong> Add ${provName} API Key to inspect for restricted categories.</div>
      <button id="btnSetKeyInline" style="background:#3b82f6; color:#fff; border:none; padding:4px 8px; border-radius:4px; font-size:10px; cursor:pointer;">Set Key</button>
    `;
    document.getElementById('btnSetKeyInline')?.addEventListener('click', openGeminiSettingsFromPopup);
    return;
  }

  // Open the Interactive Gallery directly to run the complete AI Scan on all crawled images!
  await chrome.storage.local.set({ autoRunAiScan: true });
  openGallery(false, 'aiScan');
}

