/**
 * High-Speed Image Crawler Engine for "Image Crawler & Gallery Capture"
 * Extracts real content images while strictly removing duplicate images, logos, label images, social media, and icons.
 */
(() => {
  function crawlImages() {
    const startTime = performance.now();
    const imagesMap = new Map();
    const dedupKeysMap = new Map(); // Tier 1: canonical URL path key -> imageObject
    const coreNamesMap = new Map(); // Tier 2: core filename key -> imageObject
    const baseURI = document.baseURI || window.location.href;

    // Blocked social media and tracking domains
    const BLOCKED_DOMAINS = [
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

    // Comprehensive regex to catch logos, labels, badges, icon images, and social buttons
    const JUNK_OR_LOGO_REGEX = /(logo|logos|brand|brand-logo|site-logo|header-logo|footer-logo|nav-logo|svg-logo|label|labels|badge|badges|tag|tags|sticker|stickers|ribbon|trust-seal|trust-badge|guarantee|certified|award|rating|star|stars|payment|visa|mastercard|paypal|amex|stripe|apple-pay|google-pay|icon|icons|favicon|apple-touch-icon|sprite|glyph|chevron|arrow-down|arrow-up|arrow-left|arrow-right|close-icon|search-icon|magnifier|menu-icon|hamburger|loader|spinner|avatar-placeholder|1x1|spacer|pixel\.gif|blank\.gif|beacon|facebook|fb-icon|fb_icon|fb\.png|fb\.svg|fbicon|linkedin|lnkd|twitter|twtr|instagram|insta|tiktok|pinterest|youtube|whatsapp|telegram|share-btn|social-icon|social_icon|social-media|follow-us)/i;

    function getResolutionScore(url, w, h) {
      const dim = (w || 0) * (h || 0);
      if (dim > 0) return dim;
      try {
        const u = new URL(url, baseURI);
        const qw = parseInt(u.searchParams.get('w') || u.searchParams.get('width') || u.searchParams.get('size') || '0', 10);
        const qh = parseInt(u.searchParams.get('h') || u.searchParams.get('height') || '0', 10);
        if (qw > 0 && qh > 0) return qw * qh;
        if (qw > 0) return qw * qw;
      } catch (e) {}
      return url ? url.length : 1;
    }

    /**
     * Extracts a normalized canonical key from a URL, stripping:
     * - Image proxy wrappers (Next.js, Cloudflare cdn-cgi, Cloudinary fetch)
     * - Dynamic CDN transformations (Cloudinary, Wix, Imgix)
     * - Dimension suffixes (-300x200, _600x, -x600, _1200w, @2x)
     * - Size modifier words (-thumb, -small, -medium, -large, -master, -zoom, -scaled, -hires, -full)
     * - Content hashes (-a1b2c3d4)
     * - All query parameters (cache busters, resizing query params)
     * - Image extensions (so webp/avif and jpg/png variants match)
     * - Subdomain noise (www, cdn, images, media, assets)
     */
    function getDeduplicationKey(url) {
      if (!url) return '';
      try {
        let parsed;
        try {
          parsed = new URL(url, baseURI);
        } catch (e) {
          return url.split('?')[0].replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase();
        }

        // 1. Unwrap image proxies
        // Next.js: /_next/image?url=%2Fimages%2Fphoto.jpg
        const proxyUrl = parsed.searchParams.get('url') || parsed.searchParams.get('src') || parsed.searchParams.get('image');
        if (proxyUrl && (proxyUrl.startsWith('/') || proxyUrl.startsWith('http'))) {
          return getDeduplicationKey(proxyUrl);
        }

        // Cloudflare cdn-cgi: /cdn-cgi/image/.../https://example.com/photo.jpg
        const cdnCgiMatch = parsed.pathname.match(/\/cdn-cgi\/image\/[^/]+?\/(https?:\/\/.+)/i);
        if (cdnCgiMatch && cdnCgiMatch[1]) {
          return getDeduplicationKey(cdnCgiMatch[1]);
        }

        let cleanPath = parsed.pathname;

        // Cloudinary transformations: /image/upload/w_300,c_scale/v1234/sample.jpg -> /sample.jpg
        cleanPath = cleanPath.replace(/\/image\/upload\/[^/]+\/(?:v\d+\/)?/i, '/');

        // Wix fills: /v1/fill/w_300,h_200,.../foo.jpg -> /foo.jpg
        cleanPath = cleanPath.replace(/\/v1\/fill\/[^/]+\//i, '/');

        // Strip dimensions
        cleanPath = cleanPath.replace(/[-_]\d+x\d+(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/[-_]\d+x(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/[-_]x\d+(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/[-_]\d+w(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/[-_]\d+h(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/[-_]\d+px(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/@\d+(\.\d+)?x(?=\.[a-zA-Z0-9]+$|$)/i, '');

        // Strip size words
        cleanPath = cleanPath.replace(/[-_](thumb|thumbnail|thumbs|small|mini|medium|med|large|big|huge|grande|compact|original|orig|master|preview|prev|full|scaled|scale|zoom|hires|hi-res|retina|opt|optimized|compressed)(?=\.[a-zA-Z0-9]+$|$)/i, '');

        // Strip hash suffixes: -a1b2c3d4 or _v1234
        cleanPath = cleanPath.replace(/[-_][a-f0-9]{7,32}(?=\.[a-zA-Z0-9]+$|$)/i, '');
        cleanPath = cleanPath.replace(/[-_]v\d+(?=\.[a-zA-Z0-9]+$|$)/i, '');

        // Strip file extension to deduplicate jpg/webp/avif variants
        const pathNoExt = cleanPath.replace(/\.[a-zA-Z0-9]+$/, '');

        // Normalize domain (strip www and standard asset subdomains)
        let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
        host = host.replace(/^(cdn|images|media|img|static|assets|upload|files)\d*\./, '');

        return (host + pathNoExt).toLowerCase();
      } catch (e) {
        return url.split('?')[0].replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase();
      }
    }

    /**
     * Extracts the core filename to catch repetitive duplicates loaded across different paths or subfolders.
     * Only applies to non-generic filenames with >= 4 characters.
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

    function isBlockedAsset(url, alt = '', element = null, width = 0, height = 0) {
      if (!url) return true;

      // 1. Tiny data-URIs or tracking spacers
      if (url.startsWith('data:image') && url.length < 200) return true;

      // 2. Check blocked domains
      try {
        const parsed = new URL(url, baseURI);
        const host = parsed.hostname.toLowerCase();
        if (BLOCKED_DOMAINS.some(d => host.includes(d))) return true;
      } catch (e) {}

      // 3. URL path, filename, and query check for logos, labels, icons, social
      const cleanUrl = url.split('?')[0].toLowerCase();
      if (JUNK_OR_LOGO_REGEX.test(cleanUrl)) return true;

      // 4. Alt text check
      if (alt && JUNK_OR_LOGO_REGEX.test(alt)) return true;

      // 5. Element class, ID, aria-label, and parent check
      if (element) {
        const cls = (element.className || '').toString().toLowerCase();
        const id = (element.id || '').toLowerCase();
        const ariaLabel = (element.getAttribute('aria-label') || '').toLowerCase();

        if (JUNK_OR_LOGO_REGEX.test(cls) || JUNK_OR_LOGO_REGEX.test(id) || JUNK_OR_LOGO_REGEX.test(ariaLabel)) {
          return true;
        }

        const parentJunk = element.closest('a[href*="facebook"], a[href*="linkedin"], a[href*="twitter"], a[href*="instagram"], .social, .social-links, .social-share, .share-buttons, .navbar-brand, .brand, .site-logo, .logo, header .logo, footer .logo, .badge, .label, .icon');
        if (parentJunk) return true;
      }

      // 6. Size check: drop images under 60px (icons, badges, bullets, tracking pixels)
      if (width > 0 && height > 0) {
        if (width <= 60 || height <= 60) return true;
      }

      return false;
    }

    function toAbsoluteUrl(rawUrl) {
      if (!rawUrl || typeof rawUrl !== 'string') return null;
      const trimmed = rawUrl.trim();
      if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) return null;
      if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
      try {
        const parsed = new URL(trimmed, baseURI);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return parsed.href;
        }
      } catch (e) {}
      return null;
    }

    function getFileExtension(url) {
      if (!url) return 'unknown';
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

    function getFileName(url, fallback = 'image') {
      if (!url) return fallback;
      if (url.startsWith('data:')) return `${fallback}.${getFileExtension(url)}`;
      try {
        const clean = url.split('?')[0].split('#')[0];
        const parts = clean.split('/');
        const last = parts.pop() || parts.pop();
        if (last && last.length < 80) return decodeURIComponent(last);
      } catch (e) {}
      return fallback;
    }

    function addImage({ url, type = 'img', width = 0, height = 0, alt = '', element = null }) {
      const absUrl = toAbsoluteUrl(url);
      if (!absUrl) return;

      let finalW = width;
      let finalH = height;

      if (element) {
        if (element.naturalWidth && element.naturalHeight) {
          finalW = element.naturalWidth;
          finalH = element.naturalHeight;
        } else if (element.offsetWidth && element.offsetHeight) {
          finalW = element.offsetWidth;
          finalH = element.offsetHeight;
        }
      }

      // Filter out logos, labels, social media, and icon images
      if (isBlockedAsset(absUrl, alt, element, finalW, finalH)) {
        return;
      }

      // SMART MULTI-LAYER DEDUPLICATION
      // Tier 1: Canonical URL & normalized path check
      const dedupKey = getDeduplicationKey(absUrl);
      if (dedupKeysMap.has(dedupKey)) {
        const existing = dedupKeysMap.get(dedupKey);
        const curScore = getResolutionScore(absUrl, finalW, finalH);
        const exScore = getResolutionScore(existing.url, existing.width, existing.height);
        // If the new version has higher resolution, replace the smaller thumbnail duplicate!
        if (curScore > exScore) {
          existing.url = absUrl;
          existing.width = finalW || existing.width;
          existing.height = finalH || existing.height;
          existing.format = getFileExtension(absUrl);
          if (alt && !existing.alt) existing.alt = alt;
        }
        return; // Duplicate removed
      }

      // Tier 2: Core filename check (catches repetitive duplicates across CDN/paths/folders)
      const ext = getFileExtension(absUrl);
      const filename = getFileName(absUrl, alt || `${type}_${imagesMap.size + 1}`);
      const coreName = getCoreFilenameKey(absUrl, filename);
      if (coreName && coreNamesMap.has(coreName)) {
        const existing = coreNamesMap.get(coreName);
        const curScore = getResolutionScore(absUrl, finalW, finalH);
        const exScore = getResolutionScore(existing.url, existing.width, existing.height);
        if (curScore > exScore) {
          existing.url = absUrl;
          existing.width = finalW || existing.width;
          existing.height = finalH || existing.height;
          existing.format = ext;
          existing.filename = filename;
          if (alt && !existing.alt) existing.alt = alt;
        }
        return; // Repetitive duplicate removed
      }

      if (imagesMap.has(absUrl)) {
        const existing = imagesMap.get(absUrl);
        if ((!existing.width || existing.width === 0) && finalW > 0) {
          existing.width = finalW;
          existing.height = finalH;
        }
        return;
      }

      const item = {
        id: 'img_' + Math.random().toString(36).substring(2, 9),
        url: absUrl,
        type,
        format: ext,
        filename,
        alt: alt || filename,
        width: finalW || 0,
        height: finalH || 0,
        pageUrl: window.location.href,
        pageTitle: document.title || 'Webpage'
      };

      imagesMap.set(absUrl, item);
      dedupKeysMap.set(dedupKey, item);
      if (coreName) {
        coreNamesMap.set(coreName, item);
      }
    }

    function getBestCandidateFromSrcset(srcsetStr) {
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

    // 1. FAST CRAWL: All <img> elements
    const imgs = document.querySelectorAll('img');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];

      // Skip slider / carousel cloned duplicate elements (Slick, Swiper, Owl, Splide, Glide)
      if (img.closest('.slick-cloned, .swiper-slide-duplicate, .owl-item.cloned, .splide__slide--clone, .glide__slide--clone, [data-clone]')) {
        continue;
      }

      const nw = img.naturalWidth || img.offsetWidth || 0;
      const nh = img.naturalHeight || img.offsetHeight || 0;

      // Drop micro images and icons immediately
      if ((nw > 0 && nw <= 60) || (nh > 0 && nh <= 60)) continue;

      // Collect all candidate URLs for this single <img> and pick the single best master photo
      const candidates = [];
      const lazyAttrs = [
        'data-zoom-src', 'data-zoom-image', 'data-large-img-url', 'data-large',
        'data-high-res', 'data-hi-res-src', 'data-master', 'data-full-url',
        'data-full', 'data-big', 'data-original', 'data-src', 'data-lazy-src',
        'data-url', 'data-pk-src', 'data-fallback-src', 'data-pin-media',
        'data-original-src', 'lazy-src', 'data-src-retina', 'data-img-url', 'data-thumb', 'data-image', 'data-asset-url'
      ];
      for (let j = 0; j < lazyAttrs.length; j++) {
        const val = img.getAttribute(lazyAttrs[j]);
        if (val) candidates.push({ url: val, priority: 3 });
      }

      const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
      if (srcset) {
        const bestUrl = getBestCandidateFromSrcset(srcset);
        if (bestUrl) candidates.push({ url: bestUrl, priority: 2 });
      }

      if (img.currentSrc) candidates.push({ url: img.currentSrc, priority: 1 });
      if (img.src && img.src !== img.currentSrc) candidates.push({ url: img.src, priority: 1 });

      // Sort by priority and resolution score to select single highest-quality master
      candidates.sort((a, b) => {
        const scoreB = getResolutionScore(b.url, nw, nh) + (b.priority * 200);
        const scoreA = getResolutionScore(a.url, nw, nh) + (a.priority * 200);
        return scoreB - scoreA;
      });

      if (candidates.length > 0) {
        addImage({ url: candidates[0].url, type: 'img', width: nw, height: nh, alt: img.alt, element: img });
      }
    }

    // 2. FAST CRAWL: <picture> and <source>
    const sources = document.querySelectorAll('picture source, source[type^="image/"]');
    for (let i = 0; i < sources.length; i++) {
      const srcEl = sources[i];
      const srcset = srcEl.getAttribute('srcset');
      if (srcset) {
        const bestUrl = getBestCandidateFromSrcset(srcset);
        if (bestUrl) addImage({ url: bestUrl, type: 'picture-source' });
      } else {
        const src = srcEl.getAttribute('src');
        if (src) addImage({ url: src, type: 'picture-source' });
      }
    }

    // 3. COMPLETE NOSCRIPT EXTRACTION (Finds hidden real photos on lazy-loaded CMS sites)
    const noscripts = document.querySelectorAll('noscript');
    for (let i = 0; i < noscripts.length; i++) {
      try {
        const text = noscripts[i].textContent || '';
        if (text.includes('<img') || text.includes('srcset')) {
          // Strip scripts and inline handlers to prevent CSP execution warnings
          const cleanText = text
            .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
            .replace(/\s+on[a-zA-Z]+\s*=\s*(["'][^"']*["']|[^\s>]+)/gi, '');
          const parser = new DOMParser();
          const doc = parser.parseFromString(cleanText, 'text/html');
          const nimgs = doc.querySelectorAll('img');
          for (let j = 0; j < nimgs.length; j++) {
            const nimg = nimgs[j];
            const nsrcset = nimg.getAttribute('srcset');
            if (nsrcset) {
              const best = getBestCandidateFromSrcset(nsrcset);
              if (best) addImage({ url: best, type: 'noscript-srcset', alt: nimg.getAttribute('alt') || '' });
            }
            const nsrc = nimg.getAttribute('src');
            if (nsrc) addImage({ url: nsrc, type: 'noscript-img', alt: nimg.getAttribute('alt') || '' });
          }
        }
      } catch (e) {}
    }

    // 4. DATA-BG EXTRACTION (Modern sites storing background images in data attributes)
    const dataBgs = document.querySelectorAll('[data-bg], [data-background], [data-bg-image], [data-bg-url], [data-background-image]');
    for (let i = 0; i < dataBgs.length; i++) {
      const el = dataBgs[i];
      const bgVal = el.getAttribute('data-bg') || el.getAttribute('data-background') || el.getAttribute('data-bg-image') || el.getAttribute('data-bg-url') || el.getAttribute('data-background-image');
      if (bgVal) {
        const clean = bgVal.replace(/^url\((['"]?)/, '').replace(/(['"]?)\)$/, '').trim();
        if (clean && !clean.startsWith('data:image/svg')) {
          addImage({ url: clean, type: 'data-bg', width: el.offsetWidth || 0, height: el.offsetHeight || 0, element: el });
        }
      }
    }

    // 5. UNLIMITED BACKGROUND-IMAGE SCAN ACROSS COMPLETE DOM
    const bgTargets = document.querySelectorAll('[style*="background"], header, section, article, main, .hero, .banner, .gallery, .slider, .carousel, div[class*="image"], div[class*="banner"], div[class*="photo"]');
    for (let i = 0; i < bgTargets.length; i++) {
      const el = bgTargets[i];
      if (el.offsetWidth > 0 && el.offsetWidth < 100) continue;
      
      const style = window.getComputedStyle(el);
      const bg = style.backgroundImage;
      if (bg && bg !== 'none' && bg.includes('url(')) {
        const matches = bg.match(/url\((['"]?)(.*?)\1\)/g);
        if (matches) {
          for (let m = 0; m < matches.length; m++) {
            const clean = matches[m].replace(/^url\((['"]?)/, '').replace(/(['"]?)\)$/, '').trim();
            if (clean && !clean.startsWith('data:image/svg')) {
              addImage({
                url: clean,
                type: 'background',
                width: el.offsetWidth || 0,
                height: el.offsetHeight || 0,
                element: el
              });
            }
          }
        }
      }
    }

    // 6. JSON-LD SCHEMA METADATA EXTRACTION (Extracts complete high-res photo arrays)
    const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (let i = 0; i < jsonLdScripts.length; i++) {
      try {
        const json = JSON.parse(jsonLdScripts[i].textContent || '{}');
        const extractImages = (obj) => {
          if (!obj) return;
          if (typeof obj === 'string' && (obj.startsWith('http://') || obj.startsWith('https://')) && /\.(jpg|jpeg|png|webp|avif)/i.test(obj)) {
            addImage({ url: obj, type: 'schema-image' });
          } else if (Array.isArray(obj)) {
            obj.forEach(extractImages);
          } else if (typeof obj === 'object') {
            if (obj.image) extractImages(obj.image);
            if (obj.contentUrl) extractImages(obj.contentUrl);
            if (obj.thumbnailUrl) extractImages(obj.thumbnailUrl);
          }
        };
        extractImages(json);
      } catch (e) {}
    }

    // 7. Content links (<a> pointing to full-size photos) & Same-site page links for deep crawl seeding
    const pageLinksSet = new Set();
    const baseHostNorm = window.location.hostname.toLowerCase().replace(/^www\./, '');
    const links = document.querySelectorAll('a[href]');
    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      const href = a.getAttribute('href');
      if (href) {
        const ext = getFileExtension(href);
        if (['jpg', 'jpeg', 'png', 'webp', 'avif'].includes(ext)) {
          addImage({ url: href, type: 'link-image', alt: a.textContent?.trim() || '' });
        } else {
          try {
            const trimmed = href.trim();
            if (trimmed && !trimmed.startsWith('javascript:') && !trimmed.startsWith('mailto:') && !trimmed.startsWith('tel:') && !trimmed.startsWith('#')) {
              const absPageUrl = new URL(trimmed, window.location.href);
              if ((absPageUrl.protocol === 'http:' || absPageUrl.protocol === 'https:') &&
                  absPageUrl.hostname.toLowerCase().replace(/^www\./, '') === baseHostNorm) {
                absPageUrl.hash = '';
                pageLinksSet.add(absPageUrl.href);
              }
            }
          } catch (e) {}
        }
      }
    }

    // 8. OpenGraph Hero Image
    const ogHero = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
    if (ogHero) {
      const heroUrl = ogHero.getAttribute('content');
      if (heroUrl) addImage({ url: heroUrl, type: 'meta-hero' });
    }

    const elapsed = Math.round(performance.now() - startTime);
    const uniqueImages = Array.from(dedupKeysMap.values());

    return {
      success: true,
      url: window.location.href,
      title: document.title || 'Webpage',
      count: uniqueImages.length,
      scanTimeMs: elapsed,
      images: uniqueImages,
      pageLinks: Array.from(pageLinksSet)
    };
  }

  return crawlImages();
})();
