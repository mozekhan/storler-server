// src/config/documentDesignSchema.js
// Strict, secure, declarative design configuration schema for Storler Document Design Studio.
// Never accepts executable JS, raw HTML, or arbitrary CSS from users or AI providers.

const PAGE_SIZES = {
  A4: { width: 595.28, height: 841.89, label: 'A4 (210 × 297 mm)' },
  A5: { width: 419.53, height: 595.28, label: 'A5 (148 × 210 mm)' },
  LETTER: { width: 612, height: 792, label: 'US Letter (8.5 × 11 in)' },
  LEGAL: { width: 612, height: 1008, label: 'US Legal (8.5 × 14 in)' },
};

const ORIENTATIONS = ['PORTRAIT', 'LANDSCAPE'];

const FONT_FAMILIES = {
  MODERN_SANS: {
    key: 'MODERN_SANS',
    label: 'Modern Sans (Helvetica)',
    pdfRegular: 'Helvetica',
    pdfBold: 'Helvetica-Bold',
    pdfItalic: 'Helvetica-Oblique',
    webStack: 'Inter, system-ui, -apple-system, sans-serif',
  },
  CLASSIC_SERIF: {
    key: 'CLASSIC_SERIF',
    label: 'Editorial Serif (Times)',
    pdfRegular: 'Times-Roman',
    pdfBold: 'Times-Bold',
    pdfItalic: 'Times-Italic',
    webStack: 'Georgia, "Times New Roman", serif',
  },
  TECHNICAL_MONO: {
    key: 'TECHNICAL_MONO',
    label: 'Technical Mono (Courier)',
    pdfRegular: 'Courier',
    pdfBold: 'Courier-Bold',
    pdfItalic: 'Courier-Oblique',
    webStack: '"JetBrains Mono", "Courier New", monospace',
  },
};

const LAYOUT_TYPES = [
  'SINGLE_COLUMN',
  'TWO_COLUMN',
  'THREE_COLUMN',
  'GRID',
  'LIST',
  'TABLE',
  'MIXED',
];

const PRODUCT_CARD_STYLES = [
  'IMAGE_TOP',
  'IMAGE_LEFT',
  'IMAGE_ONLY',
  'COMPACT',
  'SHOWCASE',
];

const HEADER_STYLES = ['BANNER', 'MINIMAL', 'SPLIT', 'DARK_LUXURY', 'STRIPE'];
const FOOTER_STYLES = ['SIMPLE', 'BRANDED', 'DETAILED'];
const LOGO_POSITIONS = ['LEFT', 'CENTER', 'RIGHT'];
const IMAGE_CROPS = ['CONTAIN', 'COVER', 'SQUARE', 'PORTRAIT', 'LANDSCAPE'];
const BACKGROUND_PATTERNS = ['NONE', 'SUBTLE_GRID', 'DOTS', 'DIAGONAL_ACCENT', 'TOP_STRIPE'];

const PREDEFINED_PALETTES = [
  {
    id: 'emerald-charcoal',
    name: 'Emerald Green + White + Charcoal',
    colors: {
      primary: '#059669',
      secondary: '#1F2937',
      accent: '#10B981',
      heading: '#111827',
      bodyText: '#374151',
      background: '#FFFFFF',
      surface: '#F9FAFB',
      border: '#E5E7EB',
      tableHeader: '#059669',
      tableRowAlt: '#F0FDF4',
      priceHighlight: '#047857',
      discount: '#DC2626',
      footer: '#6B7280',
    },
  },
  {
    id: 'navy-gold',
    name: 'Navy Blue + Gold + White',
    colors: {
      primary: '#1E3A8A',
      secondary: '#B45309',
      accent: '#D97706',
      heading: '#0F172A',
      bodyText: '#334155',
      background: '#FFFFFF',
      surface: '#F8FAFC',
      border: '#CBD5E1',
      tableHeader: '#1E3A8A',
      tableRowAlt: '#EFF6FF',
      priceHighlight: '#B45309',
      discount: '#DC2626',
      footer: '#64748B',
    },
  },
  {
    id: 'royal-purple-emerald',
    name: 'Royal Purple + Emerald + White',
    colors: {
      primary: '#5145CD',
      secondary: '#059669',
      accent: '#7C3AED',
      heading: '#1E1B4B',
      bodyText: '#374151',
      background: '#FFFFFF',
      surface: '#F5F3FF',
      border: '#DDD6FE',
      tableHeader: '#5145CD',
      tableRowAlt: '#FAF5FF',
      priceHighlight: '#059669',
      discount: '#E11D48',
      footer: '#6B7280',
    },
  },
  {
    id: 'black-gold-ivory',
    name: 'Black + Gold + Ivory',
    colors: {
      primary: '#111827',
      secondary: '#B8860B',
      accent: '#D4AF37',
      heading: '#111827',
      bodyText: '#374151',
      background: '#FFFDF7',
      surface: '#FAF6EB',
      border: '#E5DEC9',
      tableHeader: '#111827',
      tableRowAlt: '#FBF8EE',
      priceHighlight: '#926C0A',
      discount: '#B91C1C',
      footer: '#57534E',
    },
  },
  {
    id: 'burgundy-cream',
    name: 'Burgundy + Cream + Charcoal',
    colors: {
      primary: '#881337',
      secondary: '#27272A',
      accent: '#BE123C',
      heading: '#18181B',
      bodyText: '#3F3F46',
      background: '#FFFBF7',
      surface: '#FDF2F4',
      border: '#F3D5DC',
      tableHeader: '#881337',
      tableRowAlt: '#FFF1F2',
      priceHighlight: '#881337',
      discount: '#EA580C',
      footer: '#52525B',
    },
  },
  {
    id: 'teal-dark-grey',
    name: 'Teal + White + Dark Grey',
    colors: {
      primary: '#0F766E',
      secondary: '#1F2937',
      accent: '#14B8A6',
      heading: '#0F172A',
      bodyText: '#334155',
      background: '#FFFFFF',
      surface: '#F0FDFA',
      border: '#CCFBF1',
      tableHeader: '#0F766E',
      tableRowAlt: '#F0FDFA',
      priceHighlight: '#0F766E',
      discount: '#DC2626',
      footer: '#64748B',
    },
  },
  {
    id: 'blue-silver',
    name: 'Blue + Silver + White',
    colors: {
      primary: '#1D4ED8',
      secondary: '#64748B',
      accent: '#3B82F6',
      heading: '#0F172A',
      bodyText: '#334155',
      background: '#FFFFFF',
      surface: '#F8FAFC',
      border: '#CBD5E1',
      tableHeader: '#1D4ED8',
      tableRowAlt: '#F1F5F9',
      priceHighlight: '#1E40AF',
      discount: '#DC2626',
      footer: '#64748B',
    },
  },
  {
    id: 'forest-beige',
    name: 'Forest Green + Beige + White',
    colors: {
      primary: '#166534',
      secondary: '#78716C',
      accent: '#15803D',
      heading: '#1C1917',
      bodyText: '#44403C',
      background: '#FFFFFF',
      surface: '#FAF8F5',
      border: '#E7E5E4',
      tableHeader: '#166534',
      tableRowAlt: '#F5F5F0',
      priceHighlight: '#166534',
      discount: '#C2410C',
      footer: '#78716C',
    },
  },
  {
    id: 'orange-navy',
    name: 'Orange + Navy + White',
    colors: {
      primary: '#EA580C',
      secondary: '#1E293B',
      accent: '#F97316',
      heading: '#0F172A',
      bodyText: '#334155',
      background: '#FFFFFF',
      surface: '#FFF7ED',
      border: '#FED7AA',
      tableHeader: '#1E293B',
      tableRowAlt: '#FFF7ED',
      priceHighlight: '#EA580C',
      discount: '#DC2626',
      footer: '#475569',
    },
  },
  {
    id: 'charcoal-copper',
    name: 'Charcoal + Copper + White',
    colors: {
      primary: '#292524',
      secondary: '#B45309',
      accent: '#C2410C',
      heading: '#1C1917',
      bodyText: '#44403C',
      background: '#FFFFFF',
      surface: '#FAFAF9',
      border: '#D6D3D1',
      tableHeader: '#292524',
      tableRowAlt: '#F5F5F4',
      priceHighlight: '#B45309',
      discount: '#DC2626',
      footer: '#57534E',
    },
  },
  {
    id: 'monochrome-black',
    name: 'Monochrome Black + White',
    colors: {
      primary: '#111111',
      secondary: '#525252',
      accent: '#262626',
      heading: '#000000',
      bodyText: '#262626',
      background: '#FFFFFF',
      surface: '#FAFAFA',
      border: '#E5E5E5',
      tableHeader: '#111111',
      tableRowAlt: '#F5F5F5',
      priceHighlight: '#000000',
      discount: '#525252',
      footer: '#737373',
    },
  },
  {
    id: 'pastel-modern',
    name: 'Pastel Modern',
    colors: {
      primary: '#6366F1',
      secondary: '#EC4899',
      accent: '#8B5CF6',
      heading: '#1E1B4B',
      bodyText: '#4B5563',
      background: '#FFFFFF',
      surface: '#FDF4FF',
      border: '#E9D5FF',
      tableHeader: '#6366F1',
      tableRowAlt: '#F5F3FF',
      priceHighlight: '#4F46E5',
      discount: '#DB2777',
      footer: '#6B7280',
    },
  },
  {
    id: 'luxury-dark',
    name: 'Luxury Dark',
    colors: {
      primary: '#D4AF37',
      secondary: '#1E293B',
      accent: '#F59E0B',
      heading: '#F8FAFC',
      bodyText: '#CBD5E1',
      background: '#0F172A',
      surface: '#1E293B',
      border: '#334155',
      tableHeader: '#1E293B',
      tableRowAlt: '#172033',
      priceHighlight: '#FBBF24',
      discount: '#F87171',
      footer: '#94A3B8',
    },
  },
  {
    id: 'corporate-blue',
    name: 'Corporate Blue',
    colors: {
      primary: '#0369A1',
      secondary: '#0F172A',
      accent: '#0284C7',
      heading: '#0C4A6E',
      bodyText: '#334155',
      background: '#FFFFFF',
      surface: '#F0F9FF',
      border: '#BAE6FD',
      tableHeader: '#0369A1',
      tableRowAlt: '#F0F9FF',
      priceHighlight: '#0369A1',
      discount: '#DC2626',
      footer: '#64748B',
    },
  },
  {
    id: 'minimal-neutral',
    name: 'Minimal Neutral',
    colors: {
      primary: '#334155',
      secondary: '#64748B',
      accent: '#475569',
      heading: '#0F172A',
      bodyText: '#475569',
      background: '#FFFFFF',
      surface: '#F8FAFC',
      border: '#E2E8F0',
      tableHeader: '#334155',
      tableRowAlt: '#F8FAFC',
      priceHighlight: '#0F172A',
      discount: '#DC2626',
      footer: '#94A3B8',
    },
  },
];

const DEFAULT_DESIGN_CONFIG = {
  page: {
    size: 'A4',
    orientation: 'PORTRAIT',
    marginTop: 36,
    marginBottom: 42,
    marginLeft: 36,
    marginRight: 36,
  },
  colors: { ...PREDEFINED_PALETTES[2].colors }, // Royal Purple + Emerald + White
  typography: {
    fontFamily: 'MODERN_SANS',
    headingFont: 'MODERN_SANS',
    bodyFont: 'MODERN_SANS',
    baseFontSize: 9.5,
    headingScale: 1.0,
    headingWeight: 'BOLD',
    lineSpacing: 1.35,
  },
  layout: {
    type: 'TWO_COLUMN',
    columns: 2,
    cardStyle: 'IMAGE_LEFT',
    headerStyle: 'BANNER',
    footerStyle: 'BRANDED',
    borderRadius: 6,
    showBorders: true,
    showShadows: true,
    backgroundPattern: 'NONE',
    sectionSeparator: 'LINE',
    imageCrop: 'CONTAIN',
    logoPosition: 'LEFT',
    businessInfoAlign: 'LEFT',
  },
  sections: {
    showCoverPage: true,
    showBusinessIntro: true,
    showTableOfContents: true,
    showCategorySections: true,
    showTermsAndConditions: true,
    showContactPage: false,
    showClosingPage: false,
    showPageNumbers: true,
    showSignatureBlock: true,
    showQrCode: true,
    watermarkText: '',
  },
  content: {
    showImages: true,
    preferEnhancedImages: true,
    showPrices: true,
    showOriginalAndDiscounted: false,
    showWholesaleAndRetail: false,
    showPricePerUnit: true,
    showMoq: false,
    showDiscountPercent: false,
    showSku: true,
    showBarcode: false,
    showStockQty: false,
    showDescription: true,
    showSpecifications: false,
    showVariants: false,
    showBrand: true,
    showCategory: true,
    showSlogan: true,
    showRegistrationDetails: true,
    showContactDetails: true,
    groupByCategory: true,
  },
};

function sanitizeHex(val, fallback = '#5145CD') {
  const s = String(val || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  return fallback;
}

function hexToRgb(hex) {
  const clean = sanitizeHex(hex, '#000000').slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function computeContrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function pickReadableTextColor(bgHex) {
  const whiteContrast = computeContrastRatio(bgHex, '#FFFFFF');
  const darkContrast = computeContrastRatio(bgHex, '#0F172A');
  return whiteContrast >= darkContrast ? '#FFFFFF' : '#0F172A';
}

function validateContrast(colors = {}) {
  const warnings = [];
  const bg = sanitizeHex(colors.background, '#FFFFFF');
  const surface = sanitizeHex(colors.surface, '#F8FAFC');
  const heading = sanitizeHex(colors.heading, '#0F172A');
  const body = sanitizeHex(colors.bodyText, '#334155');
  const price = sanitizeHex(colors.priceHighlight, '#5145CD');

  const bodyRatio = computeContrastRatio(body, bg);
  if (bodyRatio < 4.5) {
    warnings.push({
      pair: 'bodyText/background',
      ratio: bodyRatio,
      severity: bodyRatio < 3 ? 'high' : 'medium',
      message: `Body text contrast against background is ${bodyRatio}:1 (recommended >= 4.5:1 for print clarity).`,
    });
  }

  const headingRatio = computeContrastRatio(heading, bg);
  if (headingRatio < 3.5) {
    warnings.push({
      pair: 'heading/background',
      ratio: headingRatio,
      severity: 'high',
      message: `Heading contrast against background is ${headingRatio}:1 (recommended >= 3.5:1).`,
    });
  }

  const priceRatio = computeContrastRatio(price, surface);
  if (priceRatio < 3.0) {
    warnings.push({
      pair: 'priceHighlight/surface',
      ratio: priceRatio,
      severity: 'medium',
      message: `Price highlight contrast on card surfaces is ${priceRatio}:1 (recommended >= 3.0:1).`,
    });
  }

  return {
    isAccessible: warnings.length === 0,
    scores: {
      bodyOnBackground: bodyRatio,
      headingOnBackground: headingRatio,
      priceOnSurface: priceRatio,
    },
    warnings,
  };
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeText(val, maxLen = 80) {
  return String(val || '')
    .replace(/<[^>]*>/g, '')
    .replace(/javascript:/gi, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Deeply validates and sanitizes a design configuration object against the allowed schema.
 * Drops unknown/dangerous keys and clamps numeric values.
 */
function sanitizeDesignConfig(input = {}, base = DEFAULT_DESIGN_CONFIG) {
  const src = input && typeof input === 'object' ? input : {};
  const b = base || DEFAULT_DESIGN_CONFIG;

  const pageIn = src.page || {};
  const sizeKey = PAGE_SIZES[String(pageIn.size || b.page.size).toUpperCase()]
    ? String(pageIn.size || b.page.size).toUpperCase()
    : b.page.size;
  const orientation = ORIENTATIONS.includes(String(pageIn.orientation || b.page.orientation).toUpperCase())
    ? String(pageIn.orientation || b.page.orientation).toUpperCase()
    : b.page.orientation;

  const colorsIn = src.colors || {};
  const colors = {};
  for (const key of Object.keys(DEFAULT_DESIGN_CONFIG.colors)) {
    colors[key] = sanitizeHex(colorsIn[key], b.colors[key] || DEFAULT_DESIGN_CONFIG.colors[key]);
  }

  const typoIn = src.typography || {};
  const pickFont = (k, fb) => (FONT_FAMILIES[k] ? k : fb);
  const fontFamily = pickFont(typoIn.fontFamily, b.typography.fontFamily);
  const typography = {
    fontFamily,
    headingFont: pickFont(typoIn.headingFont || fontFamily, b.typography.headingFont),
    bodyFont: pickFont(typoIn.bodyFont || fontFamily, b.typography.bodyFont),
    baseFontSize: clampNum(typoIn.baseFontSize, 7.5, 13, b.typography.baseFontSize),
    headingScale: clampNum(typoIn.headingScale, 0.85, 1.4, b.typography.headingScale),
    headingWeight: ['REGULAR', 'MEDIUM', 'BOLD'].includes(String(typoIn.headingWeight || '').toUpperCase())
      ? String(typoIn.headingWeight).toUpperCase()
      : b.typography.headingWeight,
    lineSpacing: clampNum(typoIn.lineSpacing, 1.1, 1.8, b.typography.lineSpacing),
  };

  const layoutIn = src.layout || {};
  const layoutType = LAYOUT_TYPES.includes(String(layoutIn.type || '').toUpperCase())
    ? String(layoutIn.type).toUpperCase()
    : b.layout.type;
  const columns = clampNum(
    layoutIn.columns ?? (layoutType === 'THREE_COLUMN' ? 3 : layoutType === 'SINGLE_COLUMN' || layoutType === 'LIST' || layoutType === 'TABLE' ? 1 : b.layout.columns),
    1,
    3,
    b.layout.columns,
  );
  const layout = {
    type: layoutType,
    columns,
    cardStyle: PRODUCT_CARD_STYLES.includes(String(layoutIn.cardStyle || '').toUpperCase())
      ? String(layoutIn.cardStyle).toUpperCase()
      : b.layout.cardStyle,
    headerStyle: HEADER_STYLES.includes(String(layoutIn.headerStyle || '').toUpperCase())
      ? String(layoutIn.headerStyle).toUpperCase()
      : b.layout.headerStyle,
    footerStyle: FOOTER_STYLES.includes(String(layoutIn.footerStyle || '').toUpperCase())
      ? String(layoutIn.footerStyle).toUpperCase()
      : b.layout.footerStyle,
    borderRadius: clampNum(layoutIn.borderRadius, 0, 16, b.layout.borderRadius),
    showBorders: typeof layoutIn.showBorders === 'boolean' ? layoutIn.showBorders : b.layout.showBorders,
    showShadows: typeof layoutIn.showShadows === 'boolean' ? layoutIn.showShadows : b.layout.showShadows,
    backgroundPattern: BACKGROUND_PATTERNS.includes(String(layoutIn.backgroundPattern || '').toUpperCase())
      ? String(layoutIn.backgroundPattern).toUpperCase()
      : b.layout.backgroundPattern,
    sectionSeparator: ['LINE', 'DASHED', 'ACCENT_BAR', 'NONE'].includes(String(layoutIn.sectionSeparator || '').toUpperCase())
      ? String(layoutIn.sectionSeparator).toUpperCase()
      : b.layout.sectionSeparator,
    imageCrop: IMAGE_CROPS.includes(String(layoutIn.imageCrop || '').toUpperCase())
      ? String(layoutIn.imageCrop).toUpperCase()
      : b.layout.imageCrop,
    logoPosition: LOGO_POSITIONS.includes(String(layoutIn.logoPosition || '').toUpperCase())
      ? String(layoutIn.logoPosition).toUpperCase()
      : b.layout.logoPosition,
    businessInfoAlign: LOGO_POSITIONS.includes(String(layoutIn.businessInfoAlign || '').toUpperCase())
      ? String(layoutIn.businessInfoAlign).toUpperCase()
      : b.layout.businessInfoAlign,
  };

  const secIn = src.sections || {};
  const sections = {};
  for (const key of Object.keys(DEFAULT_DESIGN_CONFIG.sections)) {
    if (key === 'watermarkText') {
      sections[key] = sanitizeText(secIn[key] !== undefined ? secIn[key] : b.sections[key], 40);
    } else {
      sections[key] = typeof secIn[key] === 'boolean' ? secIn[key] : Boolean(b.sections[key]);
    }
  }

  const contentIn = src.content || {};
  const content = {};
  for (const key of Object.keys(DEFAULT_DESIGN_CONFIG.content)) {
    content[key] = typeof contentIn[key] === 'boolean' ? contentIn[key] : Boolean(b.content[key]);
  }

  return {
    page: {
      size: sizeKey,
      orientation,
      marginTop: clampNum(pageIn.marginTop, 20, 72, b.page.marginTop),
      marginBottom: clampNum(pageIn.marginBottom, 28, 72, b.page.marginBottom),
      marginLeft: clampNum(pageIn.marginLeft, 20, 72, b.page.marginLeft),
      marginRight: clampNum(pageIn.marginRight, 20, 72, b.page.marginRight),
    },
    colors,
    typography,
    layout,
    sections,
    content,
  };
}

module.exports = {
  PAGE_SIZES,
  ORIENTATIONS,
  FONT_FAMILIES,
  LAYOUT_TYPES,
  PRODUCT_CARD_STYLES,
  HEADER_STYLES,
  FOOTER_STYLES,
  LOGO_POSITIONS,
  IMAGE_CROPS,
  BACKGROUND_PATTERNS,
  PREDEFINED_PALETTES,
  DEFAULT_DESIGN_CONFIG,
  sanitizeHex,
  hexToRgb,
  computeContrastRatio,
  pickReadableTextColor,
  validateContrast,
  sanitizeDesignConfig,
  sanitizeText,
};
