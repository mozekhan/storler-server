// src/services/aiDocumentDesignService.js
// AI Design Studio engine using Storler's dual-provider AI abstraction (Gemini + OpenAI)
// with deterministic design intelligence fallback and strict security/financial guardrails.

const sharp = require('sharp');
const { generateGroundedNarrative } = require('../reporting/ai/aiProvider');
const CloudinaryService = require('./cloudinaryService');
const { AppError } = require('../middleware/errorHandler');
const {
  PREDEFINED_PALETTES,
  DEFAULT_DESIGN_CONFIG,
  sanitizeDesignConfig,
  validateContrast,
  sanitizeHex,
  sanitizeText,
  pickReadableTextColor,
} = require('../config/documentDesignSchema');
const { resolveOfficialTemplate } = require('../config/officialDocumentTemplates');

const DISALLOWED_PATTERNS = [
  /<script/i,
  /javascript:/i,
  /on\w+\s*=/i,
  /ignore\s+previous\s+instructions/i,
  /system\s+prompt/i,
  /change\s+(the\s+)?(grand\s+)?total/i,
  /alter\s+(the\s+)?(price|tax|discount|calculation)/i,
  /invent\s+(fake\s+)?(registration|tin|tax\s+id|address)/i,
];

const COLOR_KEYWORDS = {
  emerald: '#059669',
  green: '#166534',
  forest: '#166534',
  navy: '#1E3A8A',
  blue: '#1D4ED8',
  sky: '#0369A1',
  gold: '#B45309',
  amber: '#D97706',
  purple: '#5145CD',
  violet: '#7C3AED',
  black: '#111827',
  charcoal: '#292524',
  dark: '#0F172A',
  burgundy: '#881337',
  red: '#B91C1C',
  crimson: '#BE123C',
  teal: '#0F766E',
  orange: '#EA580C',
  copper: '#B45309',
  pink: '#DB2777',
  slate: '#334155',
  ivory: '#FFFDF7',
  cream: '#FFFBF7',
  white: '#FFFFFF',
};

function assertSafePrompt(text) {
  const s = String(text || '').trim();
  if (!s || s.length < 3) {
    throw new AppError('Please provide a clear design instruction (at least 3 characters).', 400);
  }
  if (s.length > 1500) {
    throw new AppError('Design prompt is too long (maximum 1500 characters).', 400);
  }
  for (const rx of DISALLOWED_PATTERNS) {
    if (rx.test(s)) {
      throw new AppError(
        'Unsafe or restricted instruction detected. AI Design Studio only customises visual layout, typography, colours, and sections — never financial calculations or executable scripts.',
        400,
      );
    }
  }
  return s;
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  const cleaned = String(rawText).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

function rgbToHex(r, g, b) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function darkenHex(hex, factor = 0.72) {
  const clean = sanitizeHex(hex, '#5145CD').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) * factor;
  const g = parseInt(clean.slice(2, 4), 16) * factor;
  const b = parseInt(clean.slice(4, 6), 16) * factor;
  return rgbToHex(r, g, b);
}

function lightenHex(hex, factor = 0.92) {
  const clean = sanitizeHex(hex, '#5145CD').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return rgbToHex(r + (255 - r) * factor, g + (255 - g) * factor, b + (255 - b) * factor);
}

/**
 * Deterministic prompt-to-design interpreter used both as baseline and offline/no-key fallback.
 */
function deterministicDesignFromPrompt({ prompt, documentType = 'CATALOGUE', baseConfig = null, preferredColors = [], industry = '' }) {
  const lower = String(prompt || '').toLowerCase();
  const docType = String(documentType || 'CATALOGUE').toUpperCase();

  let starterCode = docType === 'QUOTATION' ? 'QT_CLASSIC_PROFESSIONAL' : 'CAT_CLASSIC_BUSINESS';
  if (/luxury|black\s+and\s+gold|gold\s+and\s+black|high-end/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_PREMIUM_PROPOSAL' : 'CAT_PREMIUM_LUXURY';
  } else if (/wholesale|price\s+list|bulk|moq/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_WHOLESALE' : 'CAT_WHOLESALE_PRICE_LIST';
  } else if (/supermarket|grocery|promo|promotional/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_RETAIL_SALES' : 'CAT_SUPERMARKET';
  } else if (/electronic|tech|gadget/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_CORPORATE_PREMIUM' : 'CAT_ELECTRONICS_TECH';
  } else if (/fashion|lifestyle|apparel|clothing/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_RETAIL_SALES' : 'CAT_FASHION_LIFESTYLE';
  } else if (/pharmacy|health|medical|clinic/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_SERVICE' : 'CAT_PHARMACY_HEALTHCARE';
  } else if (/building|construction|hardware|material/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_DISTRIBUTOR' : 'CAT_BUILDING_MATERIALS';
  } else if (/minimal|clean|simple/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_MODERN_MINIMAL' : 'CAT_MODERN_MINIMAL';
  } else if (/corporate|formal|executive|contract|project/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_PROJECT_CONTRACT' : 'CAT_CORPORATE_BUSINESS';
  } else if (/service|consult|labour/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_SERVICE' : 'CAT_CLASSIC_BUSINESS';
  } else if (/showcase|large\s+image/.test(lower)) {
    starterCode = docType === 'QUOTATION' ? 'QT_PREMIUM_PROPOSAL' : 'CAT_PRODUCT_SHOWCASE';
  }

  const starter = baseConfig || resolveOfficialTemplate(starterCode, docType).designConfiguration;
  const draft = JSON.parse(JSON.stringify(starter));

  // Detect requested colors from prompt or preferredColors
  const matchedHexes = [];
  for (const hex of preferredColors || []) {
    if (/^#[0-9a-fA-F]{3,6}$/.test(String(hex || ''))) matchedHexes.push(sanitizeHex(hex));
  }
  for (const [word, hex] of Object.entries(COLOR_KEYWORDS)) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(lower) && !['white', 'ivory', 'cream'].includes(word)) {
      if (!matchedHexes.includes(hex)) matchedHexes.push(hex);
    }
  }

  if (matchedHexes.length >= 1) {
    draft.colors.primary = matchedHexes[0];
    draft.colors.tableHeader = matchedHexes[0];
    draft.colors.priceHighlight = matchedHexes[0];
    draft.colors.tableRowAlt = lightenHex(matchedHexes[0], 0.93);
  }
  if (matchedHexes.length >= 2) {
    draft.colors.secondary = matchedHexes[1];
    draft.colors.accent = matchedHexes[1];
  }
  if (/\bivory\b|\bcream\b/.test(lower)) {
    draft.colors.background = '#FFFDF7';
    draft.colors.surface = '#FAF6EB';
  } else if (/\bdark\s+theme\b|\bdark\s+mode\b/.test(lower)) {
    draft.colors.background = '#0F172A';
    draft.colors.surface = '#1E293B';
    draft.colors.heading = '#F8FAFC';
    draft.colors.bodyText = '#CBD5E1';
    draft.colors.border = '#334155';
  }

  // Orientation & Page Size
  if (/\blandscape\b/.test(lower)) draft.page.orientation = 'LANDSCAPE';
  if (/\bportrait\b/.test(lower)) draft.page.orientation = 'PORTRAIT';
  if (/\ba5\b/.test(lower)) draft.page.size = 'A5';
  if (/\bletter\b/.test(lower)) draft.page.size = 'LETTER';
  if (/\blegal\b/.test(lower)) draft.page.size = 'LEGAL';

  // Columns & Layout
  if (/three[- ]column|3[- ]column|3\s+col/.test(lower)) {
    draft.layout.type = 'THREE_COLUMN';
    draft.layout.columns = 3;
    draft.layout.cardStyle = 'IMAGE_TOP';
  } else if (/two[- ]column|2[- ]column|2\s+col/.test(lower)) {
    draft.layout.type = 'TWO_COLUMN';
    draft.layout.columns = 2;
  } else if (/single[- ]column|1[- ]column/.test(lower)) {
    draft.layout.type = 'SINGLE_COLUMN';
    draft.layout.columns = 1;
  } else if (/table|price\s+list/.test(lower)) {
    draft.layout.type = 'TABLE';
    draft.layout.columns = 1;
  }

  // Card / Image / Logo / Typography adjustments
  if (/large\s+(product\s+)?image|showcase/.test(lower)) {
    draft.layout.cardStyle = 'SHOWCASE';
  } else if (/compact|reduce.*card\s+size|smaller\s+card/.test(lower)) {
    draft.layout.cardStyle = 'COMPACT';
  }
  if (/logo.*right|top\s+right/.test(lower)) draft.layout.logoPosition = 'RIGHT';
  if (/logo.*center|centre/.test(lower)) draft.layout.logoPosition = 'CENTER';
  if (/logo.*left|top\s+left/.test(lower)) draft.layout.logoPosition = 'LEFT';
  if (/serif|editorial|elegant/.test(lower)) {
    draft.typography.fontFamily = 'CLASSIC_SERIF';
    draft.typography.headingFont = 'CLASSIC_SERIF';
  } else if (/mono|technical/.test(lower)) {
    draft.typography.fontFamily = 'TECHNICAL_MONO';
  } else if (/modern|sans/.test(lower)) {
    draft.typography.fontFamily = 'MODERN_SANS';
    draft.typography.headingFont = 'MODERN_SANS';
  }
  if (/heading.*prominent|larger\s+heading|bigger\s+heading/.test(lower)) {
    draft.typography.headingScale = 1.25;
    draft.typography.headingWeight = 'BOLD';
  }
  if (/price.*visible|prominent\s+price|bold\s+price/.test(lower)) {
    draft.content.showPrices = true;
    draft.colors.priceHighlight = draft.colors.primary;
  }
  if (/hide\s+price|without\s+price/.test(lower)) {
    draft.content.showPrices = false;
  }
  if (/cover\s+page|full[- ]width\s+cover/.test(lower)) {
    draft.sections.showCoverPage = true;
  }
  if (/no\s+cover|without\s+cover/.test(lower)) {
    draft.sections.showCoverPage = false;
  }
  if (/reduce.*decorative|less\s+decorative|minimal/.test(lower)) {
    draft.layout.headerStyle = 'MINIMAL';
    draft.layout.showShadows = false;
    draft.layout.backgroundPattern = 'NONE';
  }
  if (/formal|corporate|executive/.test(lower)) {
    draft.layout.headerStyle = 'DARK_LUXURY';
    draft.layout.footerStyle = 'DETAILED';
  }

  return sanitizeDesignConfig(draft);
}

class AiDocumentDesignService {
  async generateTemplateFromPrompt({
    documentType = 'CATALOGUE',
    prompt,
    industry = '',
    style = '',
    preferredColors = [],
    orientation = '',
    businessBranding = {},
  }) {
    const safePrompt = assertSafePrompt(prompt);
    const docType = String(documentType || 'CATALOGUE').toUpperCase();
    if (!['CATALOGUE', 'QUOTATION'].includes(docType)) {
      throw new AppError('documentType must be CATALOGUE or QUOTATION', 400);
    }

    const baseline = deterministicDesignFromPrompt({
      prompt: `${safePrompt} ${industry} ${style} ${orientation}`,
      documentType: docType,
      preferredColors,
      industry,
    });

    const systemPrompt = [
      'You are Storler AI Design Studio, a senior graphic designer & document publishing architect.',
      'Return ONLY a valid JSON object (no markdown commentary) with keys: name, description, industry, suitability, designConfiguration.',
      'designConfiguration may ONLY contain these nested keys: page (size: A4|A5|LETTER|LEGAL, orientation: PORTRAIT|LANDSCAPE), colors (13 HEX strings: primary, secondary, accent, heading, bodyText, background, surface, border, tableHeader, tableRowAlt, priceHighlight, discount, footer), typography (fontFamily/headingFont/bodyFont: MODERN_SANS|CLASSIC_SERIF|TECHNICAL_MONO, baseFontSize 8-12, headingScale 0.9-1.35, headingWeight REGULAR|MEDIUM|BOLD, lineSpacing 1.15-1.7), layout (type: SINGLE_COLUMN|TWO_COLUMN|THREE_COLUMN|GRID|LIST|TABLE|MIXED, columns 1-3, cardStyle: IMAGE_TOP|IMAGE_LEFT|IMAGE_ONLY|COMPACT|SHOWCASE, headerStyle: BANNER|MINIMAL|SPLIT|DARK_LUXURY|STRIPE, footerStyle: SIMPLE|BRANDED|DETAILED, borderRadius 0-12, showBorders, showShadows, logoPosition: LEFT|CENTER|RIGHT), sections (showCoverPage, showBusinessIntro, showTableOfContents, showCategorySections, showTermsAndConditions, showClosingPage, showPageNumbers, showSignatureBlock, showQrCode), content (showImages, preferEnhancedImages, showPrices, showOriginalAndDiscounted, showWholesaleAndRetail, showPricePerUnit, showMoq, showDiscountPercent, showSku, showBarcode, showStockQty, showDescription, showSpecifications, showVariants, showBrand, showCategory, groupByCategory).',
      'Ensure high print contrast (>= 4.5:1 bodyText on background). Never output HTML, CSS, JavaScript, or invent business/financial data.',
    ].join(' ');

    const userPrompt = JSON.stringify({
      documentType: docType,
      instruction: safePrompt,
      industry: industry || businessBranding.industry || 'General Business',
      preferredStyle: style || undefined,
      preferredColors,
      preferredOrientation: orientation || undefined,
      businessBrandColor: businessBranding.brandColor || undefined,
    });

    const aiRes = await generateGroundedNarrative({ systemPrompt, userPrompt });
    const parsed = extractJsonObject(aiRes.text);

    const finalDesign = sanitizeDesignConfig(parsed?.designConfiguration || baseline, baseline);
    const contrastReport = validateContrast(finalDesign.colors);

    return {
      name: sanitizeText(parsed?.name || `AI ${industry || style || (docType === 'QUOTATION' ? 'Quotation' : 'Catalogue')} Design`, 80),
      description: sanitizeText(
        parsed?.description || `Custom AI-crafted ${docType.toLowerCase()} template generated from your design brief.`,
        260,
      ),
      industry: sanitizeText(parsed?.industry || industry || businessBranding.industry || 'General Business', 60),
      suitability: sanitizeText(
        parsed?.suitability || `Best suited for ${industry || 'modern commercial'} ${docType.toLowerCase()}s with ${finalDesign.layout.type.toLowerCase().replace(/_/g, ' ')} layout.`,
        200,
      ),
      documentType: docType,
      designConfiguration: finalDesign,
      contrastReport,
      aiMetadata: {
        prompt: safePrompt,
        provider: aiRes.provider,
        model: aiRes.model,
        fallbackUsed: Boolean(aiRes.fallbackUsed || !parsed),
      },
    };
  }

  async refineTemplateWithPrompt({
    documentType = 'CATALOGUE',
    currentDesignConfiguration,
    instruction,
    businessBranding = {},
  }) {
    const safeInstruction = assertSafePrompt(instruction);
    const docType = String(documentType || 'CATALOGUE').toUpperCase();
    const currentSafe = sanitizeDesignConfig(currentDesignConfiguration || DEFAULT_DESIGN_CONFIG);

    const deterministicRefined = deterministicDesignFromPrompt({
      prompt: safeInstruction,
      documentType: docType,
      baseConfig: currentSafe,
    });

    const systemPrompt = [
      'You are Storler AI Design Studio refining an existing document template configuration.',
      'Apply ONLY the user refinement instruction to currentDesignConfiguration while keeping untouched settings intact.',
      'Return ONLY valid JSON with keys: changeSummary (string), designConfiguration (object matching the schema).',
      'Never include HTML, CSS, JavaScript, or alter financial calculations.',
    ].join(' ');

    const userPrompt = JSON.stringify({
      documentType: docType,
      refinementInstruction: safeInstruction,
      currentDesignConfiguration: currentSafe,
      businessBrandColor: businessBranding.brandColor,
    });

    const aiRes = await generateGroundedNarrative({ systemPrompt, userPrompt });
    const parsed = extractJsonObject(aiRes.text);

    const updatedDesign = sanitizeDesignConfig(
      parsed?.designConfiguration || deterministicRefined,
      deterministicRefined,
    );
    const contrastReport = validateContrast(updatedDesign.colors);

    return {
      changeSummary: sanitizeText(parsed?.changeSummary || `Applied refinement: ${safeInstruction}`, 200),
      designConfiguration: updatedDesign,
      contrastReport,
      aiMetadata: {
        instruction: safeInstruction,
        provider: aiRes.provider,
        model: aiRes.model,
        fallbackUsed: Boolean(aiRes.fallbackUsed || !parsed),
      },
    };
  }

  /**
   * Analyses a business logo image buffer or URL via sharp color quantization
   * to recommend a complementary, print-accessible brand palette.
   */
  async analyseBrandLogo({ imageBuffer = null, imageUrl = null }) {
    let rawBuffer = imageBuffer;
    if (!rawBuffer && imageUrl) {
      if (String(imageUrl).startsWith('data:image')) {
        const base64 = String(imageUrl).split(',')[1];
        if (base64) rawBuffer = Buffer.from(base64, 'base64');
      } else {
        rawBuffer = await CloudinaryService.fetchImageBuffer(imageUrl, 12000);
      }
    }

    if (!rawBuffer) {
      throw new AppError('Please upload a logo image or configure a business logo URL first.', 400);
    }

    const { data, info } = await sharp(rawBuffer, { failOnError: false })
      .resize(48, 48, { fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const buckets = new Map();
    for (let i = 0; i < data.length; i += info.channels) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = info.channels >= 4 ? data[i + 3] : 255;
      if (a < 120) continue; // skip transparent background

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      // Ignore near-pure white background pixels
      if (lum > 242 && sat < 0.12) continue;

      const qr = Math.round(r / 24) * 24;
      const qg = Math.round(g / 24) * 24;
      const qb = Math.round(b / 24) * 24;
      const key = `${qr},${qg},${qb}`;
      const existing = buckets.get(key) || { r: qr, g: qg, b: qb, count: 0, sat };
      existing.count += 1 + sat * 2.5; // prioritize brand-saturated hues over neutral greys
      buckets.set(key, existing);
    }

    const sorted = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
    const dominantColors = sorted.slice(0, 5).map((c) => rgbToHex(c.r, c.g, c.b));

    const primary = dominantColors[0] || '#5145CD';
    const secondary = dominantColors[1] || darkenHex(primary, 0.65);
    const accent = dominantColors[2] || lightenHex(primary, 0.25);

    const suggestedPalette = sanitizeDesignConfig({
      colors: {
        primary,
        secondary,
        accent,
        heading: '#0F172A',
        bodyText: '#334155',
        background: '#FFFFFF',
        surface: lightenHex(primary, 0.94),
        border: '#E2E8F0',
        tableHeader: primary,
        tableRowAlt: lightenHex(primary, 0.95),
        priceHighlight: darkenHex(primary, 0.82),
        discount: '#DC2626',
        footer: '#64748B',
      },
    }).colors;

    return {
      dominantColors,
      suggestedPalette,
      headerTextColor: pickReadableTextColor(primary),
      contrastReport: validateContrast(suggestedPalette),
      note: 'Review and accept, modify, or reject these suggested colours. Existing branding is never overwritten automatically.',
    };
  }

  /**
   * Analyses an uploaded visual reference design to generate an ORIGINAL inspired template
   * without copying logos or copyrighted third-party branding.
   */
  async analyseReferenceDesign({ imageBuffer, documentType = 'CATALOGUE', notes = '' }) {
    if (!imageBuffer) {
      throw new AppError('Reference design image is required', 400);
    }
    const meta = await sharp(imageBuffer, { failOnError: false }).metadata();
    const orientation = (meta.width || 0) > (meta.height || 0) * 1.15 ? 'LANDSCAPE' : 'PORTRAIT';
    const colorAnalysis = await this.analyseBrandLogo({ imageBuffer });

    const generated = await this.generateTemplateFromPrompt({
      documentType,
      prompt: `Create an original ${documentType.toLowerCase()} template inspired by a ${orientation.toLowerCase()} layout using colours ${colorAnalysis.dominantColors.slice(0, 2).join(', ')}. ${notes || ''}`,
      preferredColors: colorAnalysis.dominantColors.slice(0, 3),
      orientation,
    });

    return {
      ...generated,
      referenceAnalysis: {
        detectedOrientation: orientation,
        extractedColors: colorAnalysis.dominantColors,
        originalityNotice: 'Generated an original Storler design configuration inspired by the reference colour mood and proportions without copying logos or third-party branding.',
      },
    };
  }
}

module.exports = new AiDocumentDesignService();
