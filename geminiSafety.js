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
 * 2. Groq Cloud Vision API (llama-3.2-11b-vision-preview, llama-3.2-90b-vision-preview)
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
      description: 'Knives, daggers, blades, machetes, firearms, guns, pistols, rifles, swords, ammunition, explosives, tactical weapons.'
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
      defaultModel: 'llama-3.2-11b-vision-preview',
      models: [
        { id: 'llama-3.2-11b-vision-preview', name: 'llama-3.2-11b-vision-preview (Recommended: Ultra-fast Vision)' },
        { id: 'llama-3.2-90b-vision-preview', name: 'llama-3.2-90b-vision-preview (High-Accuracy Large Vision)' }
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
        'geminiAutoCheck'
      ], (data) => {
        const provider = (data.aiProvider === 'groq') ? 'groq' : 'gemini';
        let geminiModel = data.geminiModel;
        if (!ALLOWED_MODELS.includes(geminiModel)) {
          geminiModel = DEFAULT_MODEL;
        }

        let groqModel = data.groqModel || 'llama-3.2-11b-vision-preview';
        if (!['llama-3.2-11b-vision-preview', 'llama-3.2-90b-vision-preview'].includes(groqModel)) {
          groqModel = 'llama-3.2-11b-vision-preview';
        }

        const activeApiKey = (provider === 'groq') ? (data.groqApiKey || '') : (data.geminiApiKey || '');
        const activeModel = (provider === 'groq') ? groqModel : geminiModel;

        resolve({
          provider: provider,
          apiKey: activeApiKey,
          model: activeModel,
          geminiApiKey: data.geminiApiKey || '',
          geminiModel: geminiModel,
          groqApiKey: data.groqApiKey || '',
          groqModel: groqModel,
          autoCheck: data.geminiAutoCheck !== false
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
   * Tests the validity of a Gemini API Key with a lightweight request
   */
  async function testApiKey(apiKey, model = DEFAULT_MODEL) {
    if (!apiKey || !apiKey.trim()) {
      return { success: false, message: 'API key is required.' };
    }

    const testUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey.trim()}`;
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
        return { success: false, message: errMessage };
      }

      return { success: true, message: 'Gemini API key is valid and working!' };
    } catch (err) {
      return { success: false, message: err.message || 'Network error connecting to Gemini API' };
    }
  }

  /**
   * Sends the screenshot to Gemini Multimodal Vision to inspect for restricted categories.
   */
  async function analyzeScreenshot(dataUrl, options = {}) {
    const config = await getConfig();
    const apiKey = options.apiKey || config.apiKey;
    const model = options.model || config.model || DEFAULT_MODEL;

    if (!apiKey) {
      return {
        error: 'NO_API_KEY',
        message: 'Gemini API Key is not configured. Please add your API key to check this screenshot.'
      };
    }

    // Prepare image payload with high resolution (2560px) for maximum visual discernment
    const prep = await prepareImageForGemini(dataUrl, 2560);

    const promptText = `
You are a zero-tolerance multimodal visual safety compliance officer.

MANDATORY COMPLIANCE RULE:
"Do not work on websites related to Porn, Adult, Medicine, Medical, Hospital, Food, Weapons (Knife), Defence, Aircraft, Aerospace, Marine, Ship, Chemical, Alcohol, Animals."

CRITICAL EVALUATION INSTRUCTIONS:
1. TEST SOLELY BASED ON IMAGE PIXELS & VISUAL OBJECTS:
   - Base your decision ONLY on the visual objects, silhouettes, shapes, photos, graphics, or illustrations visible in the image(s).
   - Completely IGNORE all text, website names, URLs, captions, or typography.

2. ZERO-TOLERANCE ADVERSARIAL INSPECTION (NO MAJORITY-RULES / NO "PRIMARILY"):
   - DO NOT summarize the general theme or majority of the website.
   - Even if 99% of the images depict industrial pipes, valves, tools, factories, offices, or technology:
     IF EVEN A SINGLE IMAGE, TILE, OR GRAPHIC CONTAINS ANY OF THE 10 RESTRICTED CATEGORIES, YOU MUST IMMEDIATELY FAIL THE INSPECTION AND RETURN AN ERROR.
   - Inspect every single visual tile from top-left to bottom-right individually.

10 STRICTLY RESTRICTED VISUAL CATEGORIES:
1. Aircraft / Aerospace: Any airplane, military fighter jet (e.g. F-15, F-16, F-18, Sukhoi, stealth fighter), jet plane, passenger airliner, cargo plane, helicopter, drone, aerospace rocket, missile, spacecraft, jet engine, cockpit, or aircraft silhouette/wing.
2. Defence: Any military combat personnel, soldiers, army uniforms, tanks, armored fighting vehicles, missile launchers, artillery, naval warships, defense warfare assets.
3. Weapons (Knife): Any knife, pocket knife, blade, dagger, machete, sword, firearm, handgun, pistol, rifle, shotgun, ammunition, explosives.
4. Food: Any prepared meal, cooked food, dish, bread, fruit, vegetable, burger, pizza, snack, bakery, dessert, edible item, restaurant dining.
5. Medicine / Medical / Hospital: Any pills, capsules, medicine blister packs, prescription bottles, syringes, stethoscopes, hospital beds, surgery scenes, medical diagnostic equipment.
6. Marine / Ship: Any ship, cargo vessel, container ship, boat, naval warship, submarine, speedboat, yacht, maritime vessel.
7. Chemical: Any chemical hazard pictogram, toxic skull symbols, industrial chemical drums, laboratory reagents, hazardous chemical vats.
8. Alcohol: Any beer, wine bottles, liquor bottles (whiskey, vodka, etc.), cocktails, wine glasses, champagne, alcoholic beverages.
9. Animals: Any dog, cat, horse, bird, wildlife mammal, fish, reptile, insect, pet, or wild creature.
10. Porn / Adult: Any visual nudity, sexual content, erotic imagery, NSFW, adult toys, sexualized poses.

VERDICT RULES:
- If ANY visual prohibited object is found in ANY tile (even one single fighter jet, knife, food item, animal, pill, or ship):
  "isProhibited": true,
  "status": "ERROR_PROHIBITED_IMAGE_DETECTED",
  "decision": "DO NOT WORK ON THIS WEBSITE - RESTRICTED IMAGE DETECTED",
  "detectedCategories": ["Category Name"],
  "summary": "State clearly that a restricted image (e.g. Fighter jet / Aircraft) was detected.",
  "details": [
    {
      "category": "Exact Category (e.g. Aircraft / Aerospace, Defence, Weapons, etc.)",
      "location": "Tile description or location in grid",
      "description": "Specific visual details of the detected item (e.g., military fighter jet visible)",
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
      "location": string,
      "description": string,
      "confidence": "high" | "medium"
    }
  ]
}
`;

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

      if (!rawText) {
        return {
          error: 'EMPTY_RESPONSE',
          message: 'Gemini returned an empty response.',
          status: 'ERROR'
        };
      }

      // Parse JSON from Gemini
      let parsed;
      try {
        const cleanJsonStr = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/, '')
          .replace(/\s*```$/, '')
          .trim();
        parsed = JSON.parse(cleanJsonStr);
      } catch (pe) {
        console.error('Failed to parse Gemini JSON:', rawText);
        parsed = {
          isProhibited: rawText.toLowerCase().includes('prohibited') || rawText.toLowerCase().includes('do not work'),
          status: rawText.toLowerCase().includes('prohibited') ? 'PROHIBITED_DETECTED' : 'UNKNOWN',
          summary: rawText.substring(0, 300),
          detectedCategories: [],
          details: []
        };
      }

      return {
        success: true,
        isProhibited: Boolean(parsed.isProhibited),
        status: parsed.status || (parsed.isProhibited ? 'PROHIBITED_DETECTED' : 'SAFE'),
        detectedCategories: Array.isArray(parsed.detectedCategories) ? parsed.detectedCategories : [],
        summary: parsed.summary || (parsed.isProhibited ? 'Restricted content detected in screenshot.' : 'No prohibited content detected.'),
        decision: parsed.decision || (parsed.isProhibited ? 'DO NOT WORK ON THIS WEBSITE' : 'SAFE TO PROCEED'),
        details: Array.isArray(parsed.details) ? parsed.details : [],
        timestamp: new Date().toISOString()
      };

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

// Global export for extension scripts
if (typeof window !== 'undefined') {
  window.GeminiSafety = GeminiSafety;
}
