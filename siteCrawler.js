/**
 * Multi-Page Website Deep Crawler Engine
 * Discovers internal links and crawls all subpages across the entire website domain to extract clean images.
 */

class WebsiteCrawler {
  constructor(options = {}) {
    this.maxPages = options.maxPages !== undefined ? options.maxPages : 0; // 0 = All Pages (up to safety cap 1000)
    this.effectiveMaxPages = (this.maxPages === 0 || this.maxPages === 'all') ? 1000 : parseInt(this.maxPages, 10) || 100;
    this.concurrency = options.concurrency || 5;
    this.timeoutMs = options.timeoutMs || 8000;
    this.onProgress = options.onProgress || (() => {});
    this.onPageDiscovered = options.onPageDiscovered || (() => {});
    this.onImageFound = options.onImageFound || (() => {});
    
    this.visitedUrls = new Set();
    this.queuedUrls = new Set();
    this.queue = [];
    this.imagesMap = new Map();
    this.dedupKeysMap = new Map();
    this.coreNamesMap = new Map();
    this.isCrawling = false;
    this.abortController = null;
    this.activeWorkers = 0;
    this.baseOrigin = '';
    this.baseHostNorm = '';
    this.startUrl = '';
  }

  setMaxPages(limit) {
    this.maxPages = limit;
    this.effectiveMaxPages = (limit === 0 || limit === 'all') ? 1000 : (parseInt(limit, 10) || 100);
  }

  getImages() {
    return Array.from(new Map(Array.from(this.dedupKeysMap.values()).map(x => [x.id, x])).values());
  }

  // Regex patterns to filter out logos, labels, badges, social media (LinkedIn, FB), icons, and tracking pixels
  static JUNK_REGEX = /(logo|logos|brand|brand-logo|site-logo|header-logo|footer-logo|nav-logo|svg-logo|label|labels|badge|badges|tag|tags|sticker|stickers|ribbon|trust-seal|trust-badge|guarantee|certified|award|rating|star|stars|payment|visa|mastercard|paypal|amex|stripe|apple-pay|google-pay|icon|icons|favicon|apple-touch-icon|sprite|glyph|chevron|arrow-down|arrow-up|arrow-left|arrow-right|close-icon|search-icon|magnifier|menu-icon|hamburger|loader|spinner|avatar-placeholder|1x1|spacer|pixel\.gif|blank\.gif|beacon|facebook|fb-icon|fb_icon|fb\.png|fb\.svg|fbicon|linkedin|lnkd|twitter|twtr|instagram|insta|tiktok|pinterest|youtube|whatsapp|telegram|share-btn|social-icon|social_icon|social-media|follow-us)/i;

  static BLOCKED_DOMAINS = [
    'facebook.com', 'fbcdn.net', 'facebook.net',
    'linkedin.com', 'licdn.com',
    'twitter.com', 'twimg.com', 'x.com',
    'instagram.com', 'cdninstagram.com',
    'pinterest.com', 'pinimg.com',
    'youtube.com', 'ytimg.com',
    'tiktok.com', 'tiktokcdn.com',
    'whatsapp.com', 'telegram.org',
    'google-analytics.com', 'googletagmanager.com', 'doubleclick.net'
  ];

  static IGNORE_EXTENSIONS = /\.(pdf|zip|rar|tar|gz|exe|dmg|mp3|mp4|avi|mov|wmv|wav|ogg|docx?|xlsx?|pptx?|css|js|json|xml|txt)$/i;

  getBestCandidateFromSrcset(srcsetStr) {
    if (!srcsetStr) return null;
    try {
      const candidates = srcsetStr.split(',').map(s => {
        const parts = s.trim().split(/\s+/);
        const url = parts[0];
        let score = 0;
        if (parts[1]) {
          if (parts[1].endsWith('w')) score = parseInt(parts[1], 10) || 0;
          else if (parts[1].endsWith('x')) score = (parseFloat(parts[1]) || 1) * 1000;
        }
        return { url, score };
      }).filter(c => c.url);
      candidates.sort((a, b) => b.score - a.score);
      return candidates[0]?.url || null;
    } catch (e) {
      return null;
    }
  }

  getResolutionScore(url, w, h) {
    const dim = (w || 0) * (h || 0);
    if (dim > 0) return dim;
    try {
      const u = new URL(url, this.startUrl);
      const qw = parseInt(u.searchParams.get('w') || u.searchParams.get('width') || u.searchParams.get('size') || '0', 10);
      const qh = parseInt(u.searchParams.get('h') || u.searchParams.get('height') || '0', 10);
      if (qw > 0 && qh > 0) return qw * qh;
      if (qw > 0) return qw * qw;
    } catch (e) {}
    return url ? url.length : 1;
  }

  getDeduplicationKey(url) {
    if (!url) return '';
    try {
      let parsed;
      try {
        parsed = new URL(url, this.startUrl);
      } catch (e) {
        return url.split('?')[0].replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase();
      }

      // 1. Unwrap image proxy parameters (Next.js, Cloudflare, etc.)
      const proxyUrl = parsed.searchParams.get('url') || parsed.searchParams.get('src') || parsed.searchParams.get('image');
      if (proxyUrl && (proxyUrl.startsWith('/') || proxyUrl.startsWith('http'))) {
        return this.getDeduplicationKey(proxyUrl);
      }

      const cdnCgiMatch = parsed.pathname.match(/\/cdn-cgi\/image\/[^/]+?\/(https?:\/\/.+)/i);
      if (cdnCgiMatch && cdnCgiMatch[1]) {
        return this.getDeduplicationKey(cdnCgiMatch[1]);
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

  getCoreFilenameKey(url, fallback) {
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

  normalizeUrl(rawUrl, base) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:') || trimmed.startsWith('#')) {
      return null;
    }
    try {
      const parsed = new URL(trimmed, base);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      // Strip hash fragments and common tracking query params
      parsed.hash = '';
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'].forEach(p => {
        parsed.searchParams.delete(p);
      });
      return parsed.href;
    } catch (e) {
      return null;
    }
  }

  isSameOrigin(urlStr) {
    try {
      const parsed = new URL(urlStr);
      const normHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
      return normHost === this.baseHostNorm;
    } catch (e) {
      return false;
    }
  }

  shouldCrawlLink(urlStr) {
    if (!urlStr) return false;
    if (this.visitedUrls.has(urlStr) || this.queuedUrls.has(urlStr)) return false;
    if (!this.isSameOrigin(urlStr)) return false;
    if (WebsiteCrawler.IGNORE_EXTENSIONS.test(urlStr.split('?')[0])) return false;
    
    // Avoid auth/logout/cart loops
    const lower = urlStr.toLowerCase();
    if (lower.includes('/logout') || lower.includes('/login') || lower.includes('/signin') || lower.includes('/signup') || lower.includes('/cart') || lower.includes('/checkout')) {
      return false;
    }
    return true;
  }

  enqueueUrl(urlStr) {
    if (!urlStr || !this.shouldCrawlLink(urlStr)) return false;
    this.queuedUrls.add(urlStr);
    this.queue.push(urlStr);
    return true;
  }

  isBlockedImage(url, alt = '', width = 0, height = 0) {
    if (!url) return true;
    if (url.startsWith('data:image') && url.length < 180) return true;

    try {
      const parsed = new URL(url, this.startUrl);
      const host = parsed.hostname.toLowerCase();
      if (WebsiteCrawler.BLOCKED_DOMAINS.some(d => host.includes(d))) return true;
    } catch (e) {}

    const clean = url.split('?')[0].toLowerCase();
    if (WebsiteCrawler.JUNK_REGEX.test(clean)) return true;
    if (alt && WebsiteCrawler.JUNK_REGEX.test(alt)) return true;

    // Small icons or tracking pixels
    if (width > 0 && height > 0) {
      if (width <= 55 || height <= 55) return true;
    }
    return false;
  }

  getImageExtension(url) {
    if (!url) return 'image';
    if (url.startsWith('data:image/svg')) return 'svg';
    if (url.startsWith('data:image/png')) return 'png';
    if (url.startsWith('data:image/jpeg') || url.startsWith('data:image/jpg')) return 'jpg';
    if (url.startsWith('data:image/webp')) return 'webp';
    if (url.startsWith('data:image/gif')) return 'gif';
    if (url.startsWith('data:image/avif')) return 'avif';

    try {
      const clean = url.split('?')[0].split('#')[0];
      const match = clean.match(/\.([a-zA-Z0-9]+)$/);
      if (match && match[1]) {
        const ext = match[1].toLowerCase();
        if (['jpg', 'jpeg', 'png', 'webp', 'svg', 'gif', 'avif', 'bmp'].includes(ext)) {
          return ext === 'jpeg' ? 'jpg' : ext;
        }
      }
    } catch (e) {}
    return 'image';
  }

  getFilename(url, fallback = 'image') {
    if (!url) return fallback;
    if (url.startsWith('data:')) return `${fallback}.${this.getImageExtension(url)}`;
    try {
      const clean = url.split('?')[0].split('#')[0];
      const parts = clean.split('/');
      const last = parts.pop() || parts.pop();
      if (last && last.length < 80) return decodeURIComponent(last);
    } catch (e) {}
    return fallback;
  }

  /**
   * Extracts clean content images and internal links from a parsed DOM Document
   */
  extractFromDocument(doc, pageUrl) {
    const pageTitle = doc.title || pageUrl;
    const discoveredLinks = [];
    const newImages = [];

    // 1. Extract clean images from <img>
    const imgs = doc.querySelectorAll('img');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];

      // Skip slider / carousel cloned duplicate elements (Slick, Swiper, Owl, Splide, Glide)
      if (img.closest && img.closest('.slick-cloned, .swiper-slide-duplicate, .owl-item.cloned, .splide__slide--clone, .glide__slide--clone, [data-clone]')) {
        continue;
      }

      const alt = img.getAttribute('alt') || '';
      const w = parseInt(img.getAttribute('width')) || img.naturalWidth || 0;
      const h = parseInt(img.getAttribute('height')) || img.naturalHeight || 0;

      // Drop micro icons / spacer bullets
      if ((w > 0 && w <= 60) || (h > 0 && h <= 60)) continue;

      // Extract all candidate image URLs across all lazy-loading attributes
      const candidates = [];
      const lazyAttrs = [
        'data-zoom-src', 'data-zoom-image', 'data-large', 'data-large-img-url',
        'data-high-res', 'data-hi-res-src', 'data-master', 'data-full-url',
        'data-full', 'data-big', 'data-original', 'data-src', 'data-lazy-src',
        'data-url', 'data-pk-src', 'data-fallback-src', 'data-pin-media',
        'data-original-src', 'lazy-src', 'data-src-retina', 'data-img-url', 'data-image', 'data-asset-url'
      ];
      for (const attr of lazyAttrs) {
        const val = img.getAttribute(attr);
        if (val) candidates.push({ url: val, priority: 3 });
      }

      const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
      if (srcset) {
        const best = this.getBestCandidateFromSrcset(srcset);
        if (best) candidates.push({ url: best, priority: 2 });
      }

      const src = img.getAttribute('src');
      if (src) candidates.push({ url: src, priority: 1 });

      // Sort to pick single highest-resolution master candidate
      candidates.sort((a, b) => {
        const scoreB = this.getResolutionScore(b.url, w, h) + (b.priority * 200);
        const scoreA = this.getResolutionScore(a.url, w, h) + (a.priority * 200);
        return scoreB - scoreA;
      });

      if (candidates.length === 0) continue;
      const bestCandidate = candidates[0].url;

      const absUrl = this.normalizeUrl(bestCandidate, pageUrl);
      if (absUrl && !this.isBlockedImage(absUrl, alt, w, h)) {
        // Tier 1: Canonical URL path deduplication
        const dedupKey = this.getDeduplicationKey(absUrl);
        if (this.dedupKeysMap.has(dedupKey)) {
          const existing = this.dedupKeysMap.get(dedupKey);
          const curScore = this.getResolutionScore(absUrl, w, h);
          const exScore = this.getResolutionScore(existing.url, existing.width, existing.height);
          if (curScore > exScore) {
            existing.url = absUrl;
            existing.width = w || existing.width;
            existing.height = h || existing.height;
            existing.format = this.getImageExtension(absUrl);
            existing.pageUrl = pageUrl;
          }
          continue; // Skip duplicate!
        }

        // Tier 2: Core filename deduplication (catches duplicates loaded across subfolders/CDN)
        const ext = this.getImageExtension(absUrl);
        const fname = this.getFilename(absUrl, alt || `img_${this.imagesMap.size + 1}`);
        const coreName = this.getCoreFilenameKey(absUrl, fname);
        if (coreName && this.coreNamesMap.has(coreName)) {
          const existing = this.coreNamesMap.get(coreName);
          const curScore = this.getResolutionScore(absUrl, w, h);
          const exScore = this.getResolutionScore(existing.url, existing.width, existing.height);
          if (curScore > exScore) {
            existing.url = absUrl;
            existing.width = w || existing.width;
            existing.height = h || existing.height;
            existing.format = ext;
            existing.filename = fname;
            existing.pageUrl = pageUrl;
          }
          continue; // Skip repetitive duplicate!
        }

        if (this.imagesMap.has(absUrl)) continue;

        const item = {
          id: 'img_' + Math.random().toString(36).substring(2, 9),
          url: absUrl,
          type: 'img',
          format: ext,
          filename: fname,
          alt: alt || fname,
          width: w,
          height: h,
          pageUrl: pageUrl,
          pageTitle: pageTitle
        };
        this.imagesMap.set(absUrl, item);
        this.dedupKeysMap.set(dedupKey, item);
        if (coreName) {
          this.coreNamesMap.set(coreName, item);
        }
        newImages.push(item);
      }
    }

    // Helper to register any discovered image URL with 2-tier deduplication
    const registerDiscoveredImage = (rawUrl, type, alt = '', w = 0, h = 0) => {
      const absUrl = this.normalizeUrl(rawUrl, pageUrl);
      if (!absUrl || this.isBlockedImage(absUrl, alt, w, h)) return;

      const dedupKey = this.getDeduplicationKey(absUrl);
      if (this.dedupKeysMap.has(dedupKey)) {
        const existing = this.dedupKeysMap.get(dedupKey);
        const curScore = this.getResolutionScore(absUrl, w, h);
        const exScore = this.getResolutionScore(existing.url, existing.width, existing.height);
        if (curScore > exScore) {
          existing.url = absUrl;
          existing.width = w || existing.width;
          existing.height = h || existing.height;
          existing.format = this.getImageExtension(absUrl);
          existing.pageUrl = pageUrl;
        }
        return;
      }

      const ext = this.getImageExtension(absUrl);
      const fname = this.getFilename(absUrl, alt || `img_${this.imagesMap.size + 1}`);
      const coreName = this.getCoreFilenameKey(absUrl, fname);
      if (coreName && this.coreNamesMap.has(coreName)) {
        const existing = this.coreNamesMap.get(coreName);
        const curScore = this.getResolutionScore(absUrl, w, h);
        const exScore = this.getResolutionScore(existing.url, existing.width, existing.height);
        if (curScore > exScore) {
          existing.url = absUrl;
          existing.width = w || existing.width;
          existing.height = h || existing.height;
          existing.format = ext;
          existing.filename = fname;
          existing.pageUrl = pageUrl;
        }
        return;
      }

      if (this.imagesMap.has(absUrl)) return;

      const item = {
        id: 'img_' + Math.random().toString(36).substring(2, 9),
        url: absUrl,
        type: type,
        format: ext,
        filename: fname,
        alt: alt || fname,
        width: w,
        height: h,
        pageUrl: pageUrl,
        pageTitle: pageTitle
      };
      this.imagesMap.set(absUrl, item);
      this.dedupKeysMap.set(dedupKey, item);
      if (coreName) {
        this.coreNamesMap.set(coreName, item);
      }
      newImages.push(item);
    };

    // 2. Extract <picture> <source> elements (modern responsive banners/industry hero images)
    const pictureSources = doc.querySelectorAll('picture source, source[type^="image/"]');
    for (let i = 0; i < pictureSources.length; i++) {
      const sEl = pictureSources[i];
      const srcset = sEl.getAttribute('srcset') || sEl.getAttribute('data-srcset');
      if (srcset) {
        const best = this.getBestCandidateFromSrcset(srcset);
        if (best) registerDiscoveredImage(best, 'picture-source');
      } else {
        const src = sEl.getAttribute('src') || sEl.getAttribute('data-src');
        if (src) registerDiscoveredImage(src, 'picture-source');
      }
    }

    // 3. Extract <noscript> lazy-loaded images
    const noscripts = doc.querySelectorAll('noscript');
    for (let i = 0; i < noscripts.length; i++) {
      try {
        const text = noscripts[i].textContent || '';
        if (text.includes('<img') || text.includes('srcset')) {
          const cleanText = text
            .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
            .replace(/\s+on[a-zA-Z]+\s*=\s*(["'][^"']*["']|[^\s>]+)/gi, '');
          const nDoc = new DOMParser().parseFromString(cleanText, 'text/html');
          nDoc.querySelectorAll('img').forEach(nimg => {
            const nsrcset = nimg.getAttribute('srcset');
            if (nsrcset) {
              const best = this.getBestCandidateFromSrcset(nsrcset);
              if (best) registerDiscoveredImage(best, 'noscript-srcset', nimg.getAttribute('alt') || '');
            }
            const nsrc = nimg.getAttribute('src');
            if (nsrc) registerDiscoveredImage(nsrc, 'noscript-img', nimg.getAttribute('alt') || '');
          });
        }
      } catch (e) {}
    }

    // 4. Extract data-bg / data-background attributes
    const dataBgs = doc.querySelectorAll('[data-bg], [data-background], [data-bg-image], [data-bg-url], [data-background-image]');
    for (let i = 0; i < dataBgs.length; i++) {
      const el = dataBgs[i];
      const bgVal = el.getAttribute('data-bg') || el.getAttribute('data-background') || el.getAttribute('data-bg-image') || el.getAttribute('data-bg-url') || el.getAttribute('data-background-image');
      if (bgVal) {
        const clean = bgVal.replace(/^url\((['"]?)/, '').replace(/(['"]?)\)$/, '').trim();
        if (clean && !clean.startsWith('data:image/svg')) {
          registerDiscoveredImage(clean, 'data-bg');
        }
      }
    }

    // 5. Extract background images from inline style containers
    const bgTargets = doc.querySelectorAll('[style*="background"], header, section, article, main, .hero, .banner, .gallery, .slider');
    for (let i = 0; i < bgTargets.length; i++) {
      const style = bgTargets[i].getAttribute('style') || '';
      const matches = style.match(/url\((['"]?)(.*?)\1\)/g);
      if (matches) {
        for (const m of matches) {
          const clean = m.replace(/^url\((['"]?)/, '').replace(/(['"]?)\)$/, '').trim();
          if (clean && !clean.startsWith('data:image/svg')) {
            registerDiscoveredImage(clean, 'background', 'Background image');
          }
        }
      }
    }

    // 6. Extract <video poster> & OpenGraph hero image
    doc.querySelectorAll('video[poster]').forEach(v => {
      const poster = v.getAttribute('poster');
      if (poster) registerDiscoveredImage(poster, 'video-poster');
    });
    const ogHero = doc.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
    if (ogHero) {
      const heroUrl = ogHero.getAttribute('content');
      if (heroUrl) registerDiscoveredImage(heroUrl, 'meta-hero');
    }

    // 7. Extract JSON-LD schema images
    doc.querySelectorAll('script[type="application/ld+json"]').forEach(sc => {
      try {
        const json = JSON.parse(sc.textContent || '{}');
        const scanObj = (obj) => {
          if (!obj) return;
          if (typeof obj === 'string' && /^https?:\/\//i.test(obj) && /\.(jpg|jpeg|png|webp|avif)/i.test(obj)) {
            registerDiscoveredImage(obj, 'schema-image');
          } else if (Array.isArray(obj)) {
            obj.forEach(scanObj);
          } else if (typeof obj === 'object') {
            if (obj.image) scanObj(obj.image);
            if (obj.contentUrl) scanObj(obj.contentUrl);
            if (obj.thumbnailUrl) scanObj(obj.thumbnailUrl);
          }
        };
        scanObj(json);
      } catch (e) {}
    });

    // 8. Extract internal links for deep crawling & direct image links
    const anchors = doc.querySelectorAll('a[href]');
    for (let i = 0; i < anchors.length; i++) {
      const href = anchors[i].getAttribute('href');
      const absUrl = this.normalizeUrl(href, pageUrl);
      if (!absUrl) continue;
      const ext = this.getImageExtension(absUrl);
      if (['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(ext)) {
        registerDiscoveredImage(absUrl, 'link-image', anchors[i].textContent?.trim() || '');
      } else if (this.shouldCrawlLink(absUrl)) {
        discoveredLinks.push(absUrl);
      }
    }

    return { newImages, discoveredLinks, pageTitle };
  }

  /**
   * Discovers URLs from sitemap.xml / sitemap_index.xml / robots.txt so hidden/JS-menu pages (e.g., Industry) are crawled
   */
  async discoverSitemapLinks() {
    const candidates = [
      `${this.baseOrigin}/sitemap.xml`,
      `${this.baseOrigin}/sitemap_index.xml`,
      `${this.baseOrigin}/wp-sitemap.xml`
    ];

    try {
      const robotsResp = await fetch(`${this.baseOrigin}/robots.txt`, {
        signal: AbortSignal.timeout(2500)
      });
      if (robotsResp.ok) {
        const txt = await robotsResp.text();
        const matches = txt.match(/^Sitemap:\s*(.+)$/gim) || [];
        matches.forEach(line => {
          const url = line.replace(/^Sitemap:\s*/i, '').trim();
          if (url && !candidates.includes(url)) candidates.unshift(url);
        });
      }
    } catch (e) {}

    const parseXmlUrls = async (xmlUrl, depth = 0) => {
      if (depth > 1) return;
      try {
        const resp = await fetch(xmlUrl, { signal: AbortSignal.timeout(3500) });
        if (!resp.ok) return;
        const xmlText = await resp.text();
        if (!xmlText || !xmlText.includes('<loc>')) return;

        const locs = [];
        const locRegex = /<loc>\s*(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?\s*<\/loc>/gi;
        let m;
        while ((m = locRegex.exec(xmlText)) !== null) {
          if (m[1]) locs.push(m[1].trim());
        }

        const isIndex = /<sitemapindex/i.test(xmlText);
        if (isIndex && depth === 0) {
          await Promise.all(locs.slice(0, 8).map(sub => parseXmlUrls(sub, 1)));
        } else {
          for (const u of locs) {
            const norm = this.normalizeUrl(u, this.baseOrigin);
            if (norm) this.enqueueUrl(norm);
          }
        }
      } catch (e) {}
    };

    await Promise.all(candidates.slice(0, 4).map(u => parseXmlUrls(u, 0)));
  }

  /**
   * Starts crawling the website starting from startUrl
   */
  async start(startUrl, initialImages = [], seedLinks = []) {
    this.startUrl = startUrl;
    try {
      const parsedStart = new URL(startUrl);
      this.baseOrigin = parsedStart.origin;
      this.baseHostNorm = parsedStart.hostname.toLowerCase().replace(/^www\./, '');
    } catch (e) {
      console.error('Invalid start URL for website crawl:', startUrl);
      return [];
    }

    this.isCrawling = true;
    this.abortController = new AbortController();
    this.visitedUrls.clear();
    this.queuedUrls.clear();
    this.queue = [];
    this.activeWorkers = 0;
    this.imagesMap.clear();
    this.dedupKeysMap.clear();
    this.coreNamesMap.clear();

    // Queue startUrl, homepage root, and all live-DOM seedLinks (captures JS-rendered menus like Industry)
    const normStart = this.normalizeUrl(startUrl, startUrl);
    if (normStart) this.enqueueUrl(normStart);
    const normRoot = this.normalizeUrl(this.baseOrigin + '/', this.baseOrigin);
    if (normRoot) this.enqueueUrl(normRoot);

    if (Array.isArray(seedLinks)) {
      for (const link of seedLinks) {
        const norm = this.normalizeUrl(link, startUrl);
        if (norm) this.enqueueUrl(norm);
      }
    }

    // Populate initial images if already crawled from active tab with multi-tier deduplication
    if (initialImages && initialImages.length > 0) {
      initialImages.forEach(img => {
        const k = this.getDeduplicationKey(img.url);
        const fname = img.filename || this.getFilename(img.url);
        const core = this.getCoreFilenameKey(img.url, fname);
        if (!this.dedupKeysMap.has(k) && (!core || !this.coreNamesMap.has(core))) {
          this.imagesMap.set(img.url, img);
          this.dedupKeysMap.set(k, img);
          if (core) this.coreNamesMap.set(core, img);
        }
      });
    }

    this.onProgress({
      visitedCount: 0,
      queueLength: this.queue.length,
      currentUrl: 'Discovering site pages & sitemap...',
      totalImagesFound: this.dedupKeysMap.size,
      status: 'started'
    });

    // Discover pages from sitemap.xml in case menus are JS-only or deep
    await this.discoverSitemapLinks();

    // Run concurrent worker pool
    const workers = [];
    for (let i = 0; i < this.concurrency; i++) {
      workers.push(this.workerLoop());
    }

    await Promise.all(workers);
    this.isCrawling = false;

    this.onProgress({
      visitedCount: this.visitedUrls.size,
      queueLength: 0,
      currentUrl: 'Complete',
      totalImagesFound: this.dedupKeysMap.size,
      status: 'finished'
    });

    return this.getImages();
  }

  async workerLoop() {
    const parser = new DOMParser();

    while (this.isCrawling && this.visitedUrls.size < this.effectiveMaxPages) {
      if (this.queue.length === 0) {
        if (this.activeWorkers === 0) break;
        await new Promise(r => setTimeout(r, 120));
        continue;
      }

      const nextUrl = this.queue.shift();
      if (!nextUrl || this.visitedUrls.has(nextUrl)) continue;

      this.visitedUrls.add(nextUrl);
      this.activeWorkers++;

      this.onProgress({
        visitedCount: this.visitedUrls.size,
        queueLength: this.queue.length,
        currentUrl: nextUrl,
        totalImagesFound: this.dedupKeysMap.size,
        status: 'crawling'
      });

      try {
        const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
        const combinedSignal = (typeof AbortSignal.any === 'function' && this.abortController?.signal)
          ? AbortSignal.any([this.abortController.signal, timeoutSignal])
          : (this.abortController?.signal || timeoutSignal);

        const response = await fetch(nextUrl, {
          signal: combinedSignal,
          headers: {
            'Accept': 'text/html,application/xhtml+xml',
            'Cache-Control': 'no-cache'
          }
        });

        if (!response.ok) continue;
        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('text/html')) continue;

        const html = await response.text();
        // Strip scripts and inline event handlers to prevent CSP violations when parsing external HTML
        const cleanHtml = html
          .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
          .replace(/\s+on[a-zA-Z]+\s*=\s*(["'][^"']*["']|[^\s>]+)/gi, '');
        const doc = parser.parseFromString(cleanHtml, 'text/html');

        const { newImages, discoveredLinks, pageTitle } = this.extractFromDocument(doc, nextUrl);

        // Add newly discovered same-origin links to the queue (up to generous queue cap)
        for (const link of discoveredLinks) {
          if (this.queue.length + this.visitedUrls.size < this.effectiveMaxPages * 3) {
            this.enqueueUrl(link);
          }
        }

        // Notify page discovery
        this.onPageDiscovered({
          url: nextUrl,
          title: pageTitle,
          newImagesCount: newImages.length,
          totalImages: this.dedupKeysMap.size
        });

      } catch (err) {
        if (err.name === 'AbortError' && !this.isCrawling) {
          break;
        }
        console.warn(`Could not fetch subpage ${nextUrl}:`, err.message);
      } finally {
        this.activeWorkers--;
      }
    }
  }

  stop() {
    this.isCrawling = false;
    if (this.abortController) {
      this.abortController.abort();
    }
  }
}

// Export for extension scripts
if (typeof window !== 'undefined') {
  window.WebsiteCrawler = WebsiteCrawler;
}
