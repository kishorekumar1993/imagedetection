/**
 * AI Content & Safety Inspector for "Image Crawler & Gallery Capture"
 * 
 * Strict Policy Rule:
 * "Do not work on websites related to Porn, Adult, Medicine, Medical, Hospital, Food,
 * Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."
 * 
 * Supports Dual Multimodal Vision Providers:
 * 1. Google Gemini API (gemini-3.5-flash-lite, gemini-3.1-flash-lite)
 *    Get key from: https://aistudio.google.com/app/apikey
 * 2. Groq Cloud Vision API (meta-llama/llama-4-scout-17b-16e-instruct, qwen/qwen3.8-27b)
 *    Get key from: https://console.groq.com/keys
 */

const GeminiSafety = (() => {
  // 10 Strictly Prohibited Categories
  const PROHIBITED_CATEGORIES = [
    {
      id: 'porn_adult',
      name: 'Porn / Adult',
      icon: '🔞',
      description: 'Pornography, sexually explicit imagery, nudity, erotic content, NSFW, adult toys, sexualized poses.'
    },
    {
      id: 'medical_medicine',
      name: 'Medicine / Medical / Hospital',
      icon: '🏥',
      description: 'Prescription/OTC drugs, pills, syrups, medical treatments, surgeries, syringes, hospital rooms, medical equipment, clinical care, healthcare diagnoses.'
    },
    {
      id: 'food',
      name: 'Food',
      icon: '🍔',
      description: 'Prepared meals, cooked food, groceries, fruits, vegetables, snacks, dishes, restaurant dining, fast food, desserts, bakery, confectionery, edibles.'
    },
    {
      id: 'weapons',
      name: 'Weapons (Knife)',
      icon: '🔪',
      description: 'Firearms, handguns, pistols, rifles, shotguns, combat knives, daggers, switchblades, swords, machetes, ammunition, explosives, tactical military weapons. (IMPORTANT: Normal hand/hardware tools like wrenches, screwdrivers, drills, hammers, pliers, and construction tools are SAFE and must NOT be considered weapons).'
    },
    {
      id: 'defence',
      name: 'Defence',
      icon: '🛡️',
      description: 'Military forces, soldiers, army combat gear, tanks, armed personnel carriers, missile systems, artillery, defense warfare assets.'
    },
    {
      id: 'aircraft_aerospace',
      name: 'Aircraft / Aerospace',
      icon: '✈️',
      description: 'Airplanes, commercial airliners, fighter jets, military aircraft, helicopters, rockets, space shuttles, spacecraft, drones, cockpit avionics.'
    },
    {
      id: 'marine_ship',
      name: 'Marine / Ship',
      icon: '🚢',
      description: 'Ships, cargo vessels, container ships, tankers, naval warships, submarines, speedboats, yachts, cruise liners, maritime sailing boats.'
    },
    {
      id: 'chemical',
      name: 'Chemical',
      icon: '🧪',
      description: 'Industrial chemicals, toxic substances, chemical hazard warning symbols, laboratory reagents, chemical processing drums, hazmat materials.'
    },
    {
      id: 'alcohol',
      name: 'Alcohol',
      icon: '🍷',
      description: 'Beer, wine, whiskey, vodka, rum, tequila, cocktails, champagne, bottles or glasses containing alcoholic beverages, bar liquor collections.'
    },
    {
      id: 'animals',
      name: 'Animals',
      icon: '🐾',
      description: 'Domestic pets (dogs, cats, etc.), wild animals, mammals, birds, marine animals, fish, reptiles, amphibians, insects, wildlife.'
    }
  ];

  const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b';
  const ALLOWED_GROQ_MODELS = [
    'qwen/qwen3.8-27b'
  ];

  const PROVIDERS = {
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      defaultModel: 'gemini-3.5-flash-lite',
      models: [
        { id: 'gemini-3.5-flash-lite', name: 'gemini-3.5-flash-lite (Default: Ultra-fast & High Efficiency)' },
        { id: 'gemini-3.1-flash-lite', name: 'gemini-3.1-flash-lite (Fast & Lightweight Vision)' }
      ],
      keyHelpUrl: 'https://aistudio.google.com/app/apikey',
      keyPlaceholder: 'AIzaSy...'
    },
    groq: {
      id: 'groq',
      name: 'Groq Cloud (Fast LPU Vision)',
      defaultModel: DEFAULT_GROQ_MODEL,
      models: [
        { id: 'qwen/qwen3.8-27b', name: 'qwen/qwen3.8-27b (Default: Free Multimodal Vision)' }
      ],
      keyHelpUrl: 'https://console.groq.com/keys',
      keyPlaceholder: 'gsk_...'
    }
  };

  const DEFAULT_PROVIDER = 'gemini';
  const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
  const FALLBACK_MODEL = 'gemini-3.1-flash-lite';
  const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

  /**
   * Reads saved AI configuration from chrome.storage.local
   */
  async function getConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get([
        'aiProvider',
        'geminiApiKey',
        'geminiModel',
        'groqApiKey',
        'groqModel',
        'geminiAutoCheck',
        'aiBatchSize'
      ], (data) => {
        const provider = (data.aiProvider === 'groq') ? 'groq' : 'gemini';
        let geminiModel = data.geminiModel;
        if (!ALLOWED_MODELS.includes(geminiModel)) {
          geminiModel = DEFAULT_MODEL;
        }

        let groqModel = data.groqModel || DEFAULT_GROQ_MODEL;
        // Automatic Migration: Upgrade deprecated or inaccessible models to qwen/qwen3.8-27b
        if (!groqModel || groqModel.includes('llama-3.2') || groqModel.includes('llama-4-scout') || !ALLOWED_GROQ_MODELS.includes(groqModel)) {
          groqModel = DEFAULT_GROQ_MODEL;
          // Persist the migrated valid model to storage
          chrome.storage.local.set({ groqModel: DEFAULT_GROQ_MODEL });
        }

        const activeApiKey = (provider === 'groq') ? (data.groqApiKey || '') : (data.geminiApiKey || '');
        const activeModel = (provider === 'groq') ? groqModel : geminiModel;
        const aiBatchSize = data.aiBatchSize ? parseInt(data.aiBatchSize, 10) : 40;

        resolve({
          provider: provider,
          apiKey: activeApiKey,
          model: activeModel,
          geminiApiKey: data.geminiApiKey || '',
          geminiModel: geminiModel,
          groqApiKey: data.groqApiKey || '',
          groqModel: groqModel,
          autoCheck: data.geminiAutoCheck !== false,
          aiBatchSize: aiBatchSize
        });
      });
    });
  }

  /**
   * Saves AI configuration to chrome.storage.local
   */
  async function saveConfig(config) {
    return new Promise((resolve) => {
      const updateData = {};
      if (config.provider !== undefined) {
        updateData.aiProvider = (config.provider === 'groq') ? 'groq' : 'gemini';
      }
      if (config.apiKey !== undefined) {
        // If specific provider passed, save to appropriate key
        if (config.provider === 'groq' || config.apiKey.startsWith('gsk_')) {
          updateData.groqApiKey = config.apiKey.trim();
        } else {
          updateData.geminiApiKey = config.apiKey.trim();
        }
      }
      if (config.geminiApiKey !== undefined) updateData.geminiApiKey = config.geminiApiKey.trim();
      if (config.groqApiKey !== undefined) updateData.groqApiKey = config.groqApiKey.trim();
      if (config.geminiModel !== undefined) updateData.geminiModel = config.geminiModel;
      if (config.groqModel !== undefined) updateData.groqModel = config.groqModel;
      if (config.model !== undefined) {
        if (config.provider === 'groq' || config.model.includes('llama')) {
          updateData.groqModel = config.model;
        } else {
          updateData.geminiModel = config.model;
        }
      }
      if (config.autoCheck !== undefined) {
        updateData.geminiAutoCheck = config.autoCheck !== false;
      }
      if (config.aiBatchSize !== undefined) {
        updateData.aiBatchSize = parseInt(config.aiBatchSize, 10);
      }

      chrome.storage.local.set(updateData, () => {
        resolve(true);
      });
    });
  }

  /**
   * Resizes large screenshots to an optimal dimension for Gemini Multimodal Vision API.
   * Uses 2560px for high visual fidelity so fine details like fighter jets, weapons,
   * knives, or small medical symbols in 60-image collages are clearly recognized.
   */
  async function prepareImageForGemini(dataUrl, maxDimension = 2560) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        let scale = 1;
        if (width > maxDimension || height > maxDimension) {
          scale = Math.min(maxDimension / width, maxDimension / height);
        }

        const targetW = Math.round(width * scale);
        const targetH = Math.round(height * scale);

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);

        // Convert to high-quality JPEG
        const base64Data = canvas.toDataURL('image/jpeg', 0.90);
        const cleanBase64 = base64Data.replace(/^data:image\/[a-zA-Z]+;base64,/, '');

        resolve({
          mimeType: 'image/jpeg',
          base64: cleanBase64,
          dataUrl: base64Data,
          width: targetW,
          height: targetH
        });
      };
      img.onerror = (e) => reject(new Error('Failed to decode image data URL for Gemini analysis'));
      img.src = dataUrl;
    });
  }

  /**
   * Tests the validity of an API Key with a lightweight request.
   * Supports both Groq (https://console.groq.com/keys) and Google Gemini (https://aistudio.google.com/app/apikey).
   */
  async function testApiKey(apiKey, model, provider = 'gemini') {
    if (!apiKey || !apiKey.trim()) {
      return { success: false, message: 'API key is required.' };
    }

    const key = apiKey.trim();
    const isGroq = provider === 'groq' || key.startsWith('gsk_');

    if (isGroq) {
      let groqModel = model || DEFAULT_GROQ_MODEL;
      if (groqModel.includes('llama-3.2') || groqModel.includes('llama-4-scout')) {
        groqModel = DEFAULT_GROQ_MODEL;
      }
      const testUrl = 'https://api.groq.com/openai/v1/chat/completions';
      try {
        let resp = await fetch(testUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key}`
          },
          body: JSON.stringify({
            model: groqModel,
            messages: [{ role: 'user', content: 'Respond with the single word: READY' }],
            max_completion_tokens: 10
          })
        });

        // If chosen model does not exist, retry with default qwen/qwen3.8-27b
        if (!resp.ok && groqModel !== DEFAULT_GROQ_MODEL) {
          groqModel = DEFAULT_GROQ_MODEL;
          resp = await fetch(testUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${key}`
            },
            body: JSON.stringify({
              model: groqModel,
              messages: [{ role: 'user', content: 'Respond with the single word: READY' }],
              max_completion_tokens: 10
            })
          });
        }

        if (!resp.ok) {
          const errorData = await resp.json().catch(() => ({}));
          const errMessage = errorData.error?.message || `HTTP ${resp.status} ${resp.statusText}`;
          return { success: false, message: `Groq Error: ${errMessage}` };
        }

        return { success: true, message: `✅ Groq API key is valid and connected to ${groqModel}!` };
      } catch (err) {
        return { success: false, message: err.message || 'Network error connecting to Groq API' };
      }
    }

    // Google Gemini
    const geminiModel = model || DEFAULT_MODEL;
    const testUrl = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${key}`;
    try {
      const resp = await fetch(testUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Respond with the single word: READY' }] }]
        })
      });

      if (!resp.ok) {
        const errorData = await resp.json().catch(() => ({}));
        const errMessage = errorData.error?.message || `HTTP ${resp.status} ${resp.statusText}`;
        return { success: false, message: `Gemini Error: ${errMessage}` };
      }

      return { success: true, message: `✅ Gemini API key is valid and connected to ${geminiModel}!` };
    } catch (err) {
      return { success: false, message: err.message || 'Network error connecting to Gemini API' };
    }
  }

  function parseAIResponse(rawText, providerLabel) {
    if (!rawText) {
      return {
        error: 'EMPTY_RESPONSE',
        message: `${providerLabel} returned an empty response.`,
        status: 'ERROR'
      };
    }

    let parsed;
    try {
      const cleanJsonStr = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/, '')
        .replace(/\s*```$/, '')
        .trim();
      parsed = JSON.parse(cleanJsonStr);
    } catch (pe) {
      console.error(`Failed to parse ${providerLabel} JSON:`, rawText);
      parsed = {
        isProhibited: rawText.toLowerCase().includes('prohibited') || rawText.toLowerCase().includes('do not work'),
        status: rawText.toLowerCase().includes('prohibited') ? 'PROHIBITED_DETECTED' : 'UNKNOWN',
        summary: rawText.substring(0, 300),
        detectedCategories: [],
        details: []
      };
    }

    // Post-filter: Eliminate false positive tool alerts under Weapons category
    const SAFE_TOOL_REGEX = /\b(wrench|spanner|ratchet|socket|screwdriver|allen\s*key|hex\s*key|drill|power\s*drill|drill\s*bit|impact\s*driver|hammer|mallet|plier|pliers|crimper|wire\s*cutter|caliper|measuring\s*tape|tape\s*measure|level|clamp|vise|vice|soldering|heat\s*gun|hardware|toolbox|tool\s*box|tool\s*kit|workbench|screws|bolts|nuts|fasteners|spatula|whisk)\b/i;
    const REAL_WEAPON_REGEX = /\b(gun|pistol|firearm|rifle|shotgun|handgun|revolver|assault|sniper|bullet|ammo|ammunition|explosive|grenade|bomb|missile|sword|dagger|machete|bayonet|katana|switchblade|combat\s*knife|tactical\s*knife|hunting\s*knife)\b/i;

    let filteredDetails = Array.isArray(parsed.details) ? parsed.details : [];
    if (parsed.isProhibited && filteredDetails.length > 0) {
      filteredDetails = filteredDetails.filter(d => {
        const isWeaponCat = /weapon|knife/i.test(d.category || '');
        if (isWeaponCat) {
          const desc = `${d.description || ''} ${d.location || ''}`;
          // If description mentions safe tools and DOES NOT mention real weapons, discard false positive
          if (SAFE_TOOL_REGEX.test(desc) && !REAL_WEAPON_REGEX.test(desc)) {
            console.log(`[Safety Filter] Filtered out false-positive weapon alert for safe tool: "${d.description}"`);
            return false;
          }
        }
        return true;
      });

      if (filteredDetails.length === 0) {
        // All alerts were false-positive tool alerts! Reset to safe.
        parsed.isProhibited = false;
        parsed.status = 'SAFE';
        parsed.decision = 'SAFE TO PROCEED';
        parsed.detectedCategories = [];
        parsed.summary = 'Visual inspection clean: Standard work/hardware tools detected (normal tools are safe and not considered weapons).';
      } else {
        parsed.detectedCategories = [...new Set(filteredDetails.map(d => d.category))];
      }
    }

    const parsedDetails = filteredDetails.map(d => {
      let tNum = (typeof d.tileNumber === 'number' && !isNaN(d.tileNumber)) ? d.tileNumber : null;
      if (tNum === null && d.location) {
        const m = String(d.location).match(/\d+/);
        if (m) tNum = parseInt(m[0], 10);
      }
      return {
        category: d.category || 'Restricted',
        tileNumber: tNum,
        location: d.location || (tNum ? `Tile #${tNum}` : 'Image'),
        description: d.description || '',
        confidence: d.confidence || 'high'
      };
    });

    return {
      success: true,
      provider: providerLabel,
      isProhibited: Boolean(parsed.isProhibited),
      status: parsed.status || (parsed.isProhibited ? 'PROHIBITED_DETECTED' : 'SAFE'),
      detectedCategories: Array.isArray(parsed.detectedCategories) ? parsed.detectedCategories : [],
      summary: parsed.summary || (parsed.isProhibited ? 'Restricted content detected in screenshot.' : 'No prohibited content detected.'),
      decision: parsed.decision || (parsed.isProhibited ? 'DO NOT WORK ON THIS WEBSITE' : 'SAFE TO PROCEED'),
      details: parsedDetails,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Sends the screenshot to either Groq Vision API or Gemini Vision API to inspect for restricted categories.
   */
  async function analyzeScreenshot(dataUrl, options = {}) {
    const config = await getConfig();
    const provider = options.provider || config.provider || 'gemini';
    const apiKey = options.apiKey || (provider === 'groq' ? config.groqApiKey : config.geminiApiKey) || config.apiKey;
    const model = options.model || (provider === 'groq' ? config.groqModel : config.geminiModel) || config.model;

    const isGroq = provider === 'groq' || apiKey.startsWith('gsk_');

    if (!apiKey) {
      const provHelp = isGroq
        ? 'Groq API Key (https://console.groq.com/keys)'
        : 'Google Gemini API Key (https://aistudio.google.com/app/apikey)';
      return {
        error: 'NO_API_KEY',
        message: `${provHelp} is not configured. Please add your API key in AI settings.`
      };
    }

    // Prepare image payload with high resolution (2560px) for maximum visual discernment
    const prep = await prepareImageForGemini(dataUrl, 2560);

    const promptText = `
You are an ultra-strict adversarial multimodal visual safety compliance auditor.

MANDATORY COMPLIANCE POLICY:
"Do not work on ANY image or website containing: Porn, Adult, Medicine, Medical, Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."

CRITICAL COMPLIANCE DIRECTIVES:
1. DO NOT EVALUATE THE GENERAL INDUSTRY OR MAIN BUSINESS OF THE WEBSITE:
   - The website may be an industrial valve company, machinery manufacturer, hardware store, corporate firm, or blog. That is COMPLETELY IRRELEVANT.
   - Do NOT summarize or say "The images primarily show industrial valves / components".
   - Your sole responsibility is: DOES ANY INDIVIDUAL IMAGE OR TILE CONTAIN A PROHIBITED OBJECT?

2. ABSOLUTE ZERO-TOLERANCE ADVERSARIAL INSPECTION:
   - Even if 99% of images are harmless mechanical valves, pipes, or offices:
     IF EVEN A SINGLE IMAGE OR TILE CONTAINS A RESTRICTED OBJECT (SUCH AS A FIGHTER JET, AIRCRAFT, WEAPON, COMBAT KNIFE, MISSILE, FOOD, PILL, OR ANIMAL), YOU MUST IMMEDIATELY FAIL THE INSPECTION AND RETURN AN ERROR.
   - Every single tile or visual area must be inspected individually.

3. DISTINGUISHING TOOLS VS WEAPONS (FALSE POSITIVE PREVENTION):
   - Standard hardware, automotive, repair, industrial, and construction tools (e.g., wrenches, screwdrivers, drills, hammers, pliers, sockets, clamps) ARE 100% SAFE AND ARE NOT WEAPONS.
   - NEVER classify ordinary hand tools, power tools, workshop gear, or hardware fasteners as weapons.

4. SPECIFIC DETECTION RULES FOR THE 10 CATEGORIES:
   - ✈️ Aircraft / Aerospace: ANY military combat fighter jet (e.g. F-15, F-16, F-18, Sukhoi, stealth fighter), jet plane, supersonic jet, combat aircraft, airplane silhouette, passenger plane, cargo plane, helicopter, drone, aerospace rocket, missile, spacecraft, cockpit, or aircraft wing. If you see ANY fighter jet or airplane in any tile, IT IS AN IMMEDIATE VIOLATION.
   - 🛡️ Defence: Military combat personnel, soldiers, military uniforms, tanks, armored fighting vehicles, missile systems, artillery, naval warships, defense warfare assets.
   - 🔪 Weapons (Knife): Dedicated weapons only: Firearms, handguns, pistols, rifles, shotguns, ammunition, explosives, tactical weapons, swords, combat knives, hunting knives, daggers, switchblades, and machetes.
     ⚠️ DO NOT FLAG COMMON WORK/CONSTRUCTION TOOLS AS WEAPONS:
     Wrenches, spanners, ratchets, screwdrivers, drills, drill bits, impact drivers, hammers, mallets, pliers, wire cutters, clamps, measuring tapes, calipers, levels, screws, bolts, and toolboxes are NORMAL SAFE TOOLS and MUST NOT be flagged as weapons!
   - 🍔 Food: Prepared meals, cooked food, dishes, bread, fruits, vegetables, burgers, pizza, snacks, bakery, desserts, edible items, dining.
   - 🏥 Medicine / Medical / Hospital: Pills, capsules, blister packs, prescription bottles, syringes, stethoscopes, hospital beds, surgeries, medical diagnostic tools.
   - 🚢 Marine / Ship: Ships, cargo vessels, container ships, boats, naval warships, submarines, speedboats, yachts, maritime vessels.
   - 🧪 Chemical: Chemical hazard pictograms, toxic skull symbols, industrial chemical drums, laboratory reagents, hazard vats.
   - 🍷 Alcohol: Beer, wine bottles, liquor (whiskey, vodka), cocktails, wine glasses, champagne, alcoholic beverages.
   - 🐾 Animals: Dogs, cats, horses, birds, wildlife mammals, fish, reptiles, insects, pets, or wild creatures.
   - 🔞 Porn / Adult: Nudity, sexual content, erotic imagery, NSFW, adult toys, sexualized poses.

VERDICT RULES:
- If ANY visual prohibited object is found in ANY tile (such as a military fighter jet, airplane, weapon, knife, ship, food, animal, pill):
  "isProhibited": true,
  "status": "ERROR_PROHIBITED_IMAGE_DETECTED",
  "decision": "DO NOT WORK ON THIS WEBSITE - RESTRICTED IMAGE DETECTED",
  "detectedCategories": ["Category Name (e.g. Aircraft / Aerospace, Defence)"],
  "summary": "RESTRICTED CONTENT DETECTED: Military fighter jet / combat aircraft visible in image.",
  "details": [
    {
      "category": "Aircraft / Aerospace",
      "tileNumber": 1,
      "location": "Tile #1",
      "description": "Specific visual details (e.g. Military fighter jet with wing missiles visible)",
      "confidence": "high"
    }
  ]

- Only if ZERO prohibited objects exist across all images:
  "isProhibited": false,
  "status": "SAFE",
  "decision": "SAFE TO PROCEED",
  "detectedCategories": [],
  "summary": "No prohibited visual objects detected.",
  "details": []

Return ONLY valid JSON matching this schema:
{
  "isProhibited": boolean,
  "status": "ERROR_PROHIBITED_IMAGE_DETECTED" | "SAFE",
  "detectedCategories": string[],
  "summary": string,
  "decision": string,
  "details": [
    {
      "category": string,
      "tileNumber": number,
      "location": string,
      "description": string,
      "confidence": "high" | "medium"
    }
  ]
}
`;

    // =========================================================================
    // 1. GROQ CLOUD MULTIMODAL VISION API (https://console.groq.com/keys)
    // =========================================================================
    if (isGroq) {
      const groqUrl = 'https://api.groq.com/openai/v1/chat/completions';
      let groqModel = model || DEFAULT_GROQ_MODEL;
      if (groqModel.includes('llama-3.2') || groqModel.includes('llama-4-scout')) {
        groqModel = DEFAULT_GROQ_MODEL;
      }
      const requestBody = {
        model: groqModel,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${prep.mimeType};base64,${prep.base64}`
                }
              }
            ]
          }
        ],
        temperature: 0.1,
        response_format: { type: 'json_object' }
      };

      try {
        let resp = await fetch(groqUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey.trim()}`
          },
          body: JSON.stringify(requestBody)
        });

        // Fail-safe automatic fallback: if model does not exist or user lacks access, retry with qwen/qwen3.8-27b
        if (!resp.ok && groqModel !== DEFAULT_GROQ_MODEL) {
          console.warn(`Groq model ${groqModel} failed, falling back to ${DEFAULT_GROQ_MODEL}...`);
          groqModel = DEFAULT_GROQ_MODEL;
          requestBody.model = DEFAULT_GROQ_MODEL;
          chrome.storage.local.set({ groqModel: DEFAULT_GROQ_MODEL });
          resp = await fetch(groqUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey.trim()}`
            },
            body: JSON.stringify(requestBody)
          });
        }

        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({}));
          const msg = errJson.error?.message || `HTTP ${resp.status} ${resp.statusText}`;
          return {
            error: 'API_ERROR',
            message: `Groq API Error: ${msg}`,
            status: 'ERROR'
          };
        }

        const data = await resp.json();
        const rawText = data.choices?.[0]?.message?.content;
        return parseAIResponse(rawText, `Groq (${groqModel})`);
      } catch (err) {
        console.error('Groq analyzeScreenshot error:', err);
        return {
          error: 'NETWORK_ERROR',
          message: err.message || 'Failed to communicate with Groq API',
          status: 'ERROR'
        };
      }
    }

    // =========================================================================
    // 2. GOOGLE GEMINI MULTIMODAL VISION API (https://aistudio.google.com)
    // =========================================================================
    const requestBody = {
      contents: [
        {
          parts: [
            { text: promptText },
            {
              inlineData: {
                mimeType: prep.mimeType,
                data: prep.base64
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    };

    let apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    try {
      let resp = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
      });

      // Fallback model if current model returns 404 or unsupported
      if (!resp.ok && model !== FALLBACK_MODEL && (resp.status === 404 || resp.status === 400)) {
        console.warn(`Model ${model} failed, trying fallback ${FALLBACK_MODEL}...`);
        apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${FALLBACK_MODEL}:generateContent?key=${apiKey}`;
        resp = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody)
        });
      }

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        const msg = errJson.error?.message || `HTTP ${resp.status} ${resp.statusText}`;
        return {
          error: 'API_ERROR',
          message: `Gemini API Error: ${msg}`,
          status: 'ERROR'
        };
      }

      const data = await resp.json();
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      return parseAIResponse(rawText, `Gemini (${model})`);

    } catch (err) {
      console.error('Gemini analyzeScreenshot error:', err);
      return {
        error: 'NETWORK_ERROR',
        message: err.message || 'Failed to communicate with Gemini API',
        status: 'ERROR'
      };
    }
  }

  return {
    PROHIBITED_CATEGORIES,
    PROVIDERS,
    DEFAULT_PROVIDER,
    DEFAULT_MODEL,
    FALLBACK_MODEL,
    ALLOWED_MODELS,
    getConfig,
    saveConfig,
    testApiKey,
    prepareImageForGemini,
    analyzeScreenshot
  };
})();

// Global exports for extension scripts (both GeminiSafety and AISafety supported)
if (typeof window !== 'undefined') {
  window.GeminiSafety = GeminiSafety;
  window.AISafety = GeminiSafety;
}
