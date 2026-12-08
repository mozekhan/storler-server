// src/config/officialDocumentTemplates.js
// Official Storler Document Design Studio Template Libraries:
// 15 Catalogue Templates + 10 Quotation Templates.
// Every template uses the validated structured design schema and drives BOTH live previews and PDF rendering.

const { PREDEFINED_PALETTES, sanitizeDesignConfig } = require('./documentDesignSchema');

const paletteById = Object.fromEntries(PREDEFINED_PALETTES.map((p) => [p.id, p.colors]));

function buildTemplate(def) {
  const designConfiguration = sanitizeDesignConfig(def.designConfiguration || {});
  return {
    code: def.code,
    name: def.name,
    description: def.description,
    documentType: def.documentType, // 'CATALOGUE' | 'QUOTATION'
    templateCategory: def.templateCategory || 'OFFICIAL',
    industry: def.industry || 'General Business',
    ownership: 'OFFICIAL',
    isOfficial: true,
    isActive: true,
    featuredCharacteristics: def.featuredCharacteristics || [],
    previewMeta: {
      accentColor: designConfiguration.colors.primary,
      secondaryColor: designConfiguration.colors.secondary,
      backgroundColor: designConfiguration.colors.background,
      layoutType: designConfiguration.layout.type,
      columns: designConfiguration.layout.columns,
      headerStyle: designConfiguration.layout.headerStyle,
      orientation: designConfiguration.page.orientation,
      fontFamily: designConfiguration.typography.fontFamily,
    },
    designConfiguration,
  };
}

const OFFICIAL_CATALOGUE_TEMPLATES = [
  buildTemplate({
    code: 'CAT_CLASSIC_BUSINESS',
    name: 'Classic Business',
    description: 'Clean, structured product listings with balanced two-column cards and crisp hierarchy.',
    documentType: 'CATALOGUE',
    industry: 'General Business & Corporate',
    featuredCharacteristics: ['2-Column Cards', 'Cover Page & TOC', 'Balanced Print Spacing'],
    designConfiguration: {
      colors: paletteById['corporate-blue'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.5 },
      layout: { type: 'TWO_COLUMN', columns: 2, cardStyle: 'IMAGE_LEFT', headerStyle: 'BANNER', borderRadius: 6 },
      sections: { showCoverPage: true, showTableOfContents: true, showCategorySections: true, showTermsAndConditions: true },
    },
  }),
  buildTemplate({
    code: 'CAT_PREMIUM_LUXURY',
    name: 'Premium Luxury',
    description: 'Editorial serif typography, refined black & gold tones, generous whitespace, and large product visuals.',
    documentType: 'CATALOGUE',
    industry: 'Luxury, Jewellery & High-End Retail',
    featuredCharacteristics: ['Editorial Serif', 'Black & Gold Ivory', 'Large Showcase Cards'],
    designConfiguration: {
      colors: paletteById['black-gold-ivory'],
      typography: { fontFamily: 'CLASSIC_SERIF', headingFont: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 10, headingScale: 1.15 },
      layout: { type: 'TWO_COLUMN', columns: 2, cardStyle: 'SHOWCASE', headerStyle: 'DARK_LUXURY', borderRadius: 4, logoPosition: 'CENTER', businessInfoAlign: 'CENTER' },
      sections: { showCoverPage: true, showBusinessIntro: true, showTableOfContents: true, showClosingPage: true },
    },
  }),
  buildTemplate({
    code: 'CAT_MODERN_MINIMAL',
    name: 'Modern Minimal',
    description: 'Minimalist white canvas, ultra-clean borders, calm neutral palette, and distraction-free product cards.',
    documentType: 'CATALOGUE',
    industry: 'Design, Homeware & Contemporary Brands',
    featuredCharacteristics: ['Minimal Header', 'Subtle Hairline Borders', 'High Whitespace'],
    designConfiguration: {
      colors: paletteById['minimal-neutral'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.5, lineSpacing: 1.45 },
      layout: { type: 'TWO_COLUMN', columns: 2, cardStyle: 'IMAGE_TOP', headerStyle: 'MINIMAL', borderRadius: 8, showShadows: false },
      sections: { showCoverPage: true, showTableOfContents: false, showCategorySections: true },
    },
  }),
  buildTemplate({
    code: 'CAT_RETAIL_SHOP',
    name: 'Retail Shop',
    description: 'Storefront-ready product layout highlighting bold selling prices, discounts, and clear photography.',
    documentType: 'CATALOGUE',
    industry: 'Retail Stores & Boutiques',
    featuredCharacteristics: ['3-Column Grid', 'Bold Price Badges', 'Discount Highlights'],
    designConfiguration: {
      colors: paletteById['royal-purple-emerald'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9 },
      layout: { type: 'THREE_COLUMN', columns: 3, cardStyle: 'IMAGE_TOP', headerStyle: 'BANNER', borderRadius: 8 },
      content: { showPrices: true, showOriginalAndDiscounted: true, showDiscountPercent: true, showSku: true },
    },
  }),
  buildTemplate({
    code: 'CAT_WHOLESALE_PRICE_LIST',
    name: 'Wholesale Price List',
    description: 'Compact B2B specification table built for trade buyers with SKU codes, units, stock, and bulk pricing.',
    documentType: 'CATALOGUE',
    industry: 'Wholesale & Trade Supply',
    featuredCharacteristics: ['Compact Table Layout', 'SKU & Unit Columns', 'MOQ & Bulk Pricing'],
    designConfiguration: {
      colors: paletteById['emerald-charcoal'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 8.8 },
      layout: { type: 'TABLE', columns: 1, cardStyle: 'COMPACT', headerStyle: 'SPLIT', borderRadius: 2 },
      sections: { showCoverPage: true, showTableOfContents: true, showTermsAndConditions: true },
      content: { showSku: true, showStockQty: true, showPricePerUnit: true, showMoq: true, showWholesaleAndRetail: true },
    },
  }),
  buildTemplate({
    code: 'CAT_SUPERMARKET',
    name: 'Supermarket Catalogue',
    description: 'High-density promotional 3-column grid organised by aisles/categories with vibrant offer pricing.',
    documentType: 'CATALOGUE',
    industry: 'Supermarkets, Groceries & FMCG',
    featuredCharacteristics: ['3-Column Promo Grid', 'Category Banners', 'Promotional Offers'],
    designConfiguration: {
      colors: paletteById['orange-navy'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 8.8 },
      layout: { type: 'THREE_COLUMN', columns: 3, cardStyle: 'COMPACT', headerStyle: 'STRIPE', borderRadius: 6 },
      content: { showPrices: true, showOriginalAndDiscounted: true, showDiscountPercent: true, showBrand: true },
    },
  }),
  buildTemplate({
    code: 'CAT_CORPORATE_BUSINESS',
    name: 'Corporate Business',
    description: 'Formal executive catalogue with authoritative navy-and-gold cover, company overview, and structured indices.',
    documentType: 'CATALOGUE',
    industry: 'B2B Enterprises & Institutions',
    featuredCharacteristics: ['Executive Cover', 'Company Profile Intro', 'Formal TOC & Footer'],
    designConfiguration: {
      colors: paletteById['navy-gold'],
      typography: { fontFamily: 'MODERN_SANS', headingFont: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 9.5 },
      layout: { type: 'TWO_COLUMN', columns: 2, cardStyle: 'IMAGE_LEFT', headerStyle: 'BANNER', footerStyle: 'DETAILED', borderRadius: 4 },
      sections: { showCoverPage: true, showBusinessIntro: true, showTableOfContents: true, showTermsAndConditions: true, showClosingPage: true },
    },
  }),
  buildTemplate({
    code: 'CAT_ECOMMERCE_STYLE',
    name: 'E-Commerce Style',
    description: 'Modern digital-storefront cards with prominent imagery, crisp pricing, brand tags, and short descriptions.',
    documentType: 'CATALOGUE',
    industry: 'Online Retail & Omnichannel Stores',
    featuredCharacteristics: ['Digital Storefront Grid', 'Large Product Imagery', 'Brand & Category Tags'],
    designConfiguration: {
      colors: paletteById['blue-silver'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.2 },
      layout: { type: 'GRID', columns: 3, cardStyle: 'IMAGE_TOP', headerStyle: 'MINIMAL', borderRadius: 10 },
      content: { showImages: true, preferEnhancedImages: true, showDescription: true, showBrand: true, showPrices: true },
    },
  }),
  buildTemplate({
    code: 'CAT_PRODUCT_SHOWCASE',
    name: 'Product Showcase',
    description: 'Single-column hero showcase dedicating generous space to photography, full descriptions, and specs.',
    documentType: 'CATALOGUE',
    industry: 'Furniture, Equipment & Flagship Collections',
    featuredCharacteristics: ['Single-Column Hero', 'Large Imagery', 'Detailed Specs & Story'],
    designConfiguration: {
      colors: paletteById['charcoal-copper'],
      typography: { fontFamily: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 10, headingScale: 1.2 },
      layout: { type: 'SINGLE_COLUMN', columns: 1, cardStyle: 'SHOWCASE', headerStyle: 'DARK_LUXURY', borderRadius: 8 },
      content: { showDescription: true, showSpecifications: true, showVariants: true, showPrices: true },
    },
  }),
  buildTemplate({
    code: 'CAT_INDUSTRIAL_DISTRIBUTOR',
    name: 'Industrial / Distributor',
    description: 'Technical supply sheet displaying SKUs, units, specifications, bulk rates, and ordering terms.',
    documentType: 'CATALOGUE',
    industry: 'Industrial Supply & Distribution',
    featuredCharacteristics: ['Technical Table', 'SKU & Specs Focus', 'Distributor Ordering Terms'],
    designConfiguration: {
      page: { size: 'A4', orientation: 'LANDSCAPE' },
      colors: paletteById['teal-dark-grey'],
      typography: { fontFamily: 'TECHNICAL_MONO', headingFont: 'MODERN_SANS', bodyFont: 'MODERN_SANS', baseFontSize: 8.8 },
      layout: { type: 'TABLE', columns: 1, cardStyle: 'COMPACT', headerStyle: 'SPLIT', footerStyle: 'DETAILED', borderRadius: 2 },
      content: { showSku: true, showBarcode: true, showSpecifications: true, showMoq: true, showStockQty: true },
    },
  }),
  buildTemplate({
    code: 'CAT_FASHION_LIFESTYLE',
    name: 'Fashion & Lifestyle',
    description: 'Editorial lookbook layout with portrait imagery, burgundy & cream warmth, and variant details.',
    documentType: 'CATALOGUE',
    industry: 'Fashion, Apparel, Footwear & Beauty',
    featuredCharacteristics: ['Lookbook Aesthetic', 'Portrait Image Focus', 'Variants & Colours'],
    designConfiguration: {
      colors: paletteById['burgundy-cream'],
      typography: { fontFamily: 'CLASSIC_SERIF', headingFont: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 9.5 },
      layout: { type: 'TWO_COLUMN', columns: 2, cardStyle: 'IMAGE_TOP', headerStyle: 'MINIMAL', imageCrop: 'PORTRAIT', borderRadius: 6, logoPosition: 'CENTER' },
      content: { showVariants: true, showBrand: true, showPrices: true, showSku: false },
    },
  }),
  buildTemplate({
    code: 'CAT_PHARMACY_HEALTHCARE',
    name: 'Pharmacy & Healthcare',
    description: 'Clean clinical presentation with high-contrast legibility, product codes, and authorised specification fields.',
    documentType: 'CATALOGUE',
    industry: 'Pharmacy, Medical & Healthcare Supply',
    featuredCharacteristics: ['Clinical Clarity', 'High Contrast Print', 'Structured Spec Table'],
    designConfiguration: {
      colors: paletteById['teal-dark-grey'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9 },
      layout: { type: 'TABLE', columns: 1, cardStyle: 'COMPACT', headerStyle: 'BANNER', borderRadius: 4 },
      content: { showSku: true, showBarcode: true, showSpecifications: true, showPricePerUnit: true, showStockQty: true },
    },
  }),
  buildTemplate({
    code: 'CAT_ELECTRONICS_TECH',
    name: 'Electronics & Technology',
    description: 'Sleek modern tech layout highlighting device imagery, model SKUs, specifications, and bold pricing.',
    documentType: 'CATALOGUE',
    industry: 'Electronics, Gadgets & IT Hardware',
    featuredCharacteristics: ['Tech Dark Header', 'Specs & Model SKU', 'Crisp Product Cards'],
    designConfiguration: {
      colors: paletteById['navy-gold'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.2 },
      layout: { type: 'TWO_COLUMN', columns: 2, cardStyle: 'IMAGE_LEFT', headerStyle: 'DARK_LUXURY', borderRadius: 8 },
      content: { showSku: true, showSpecifications: true, showBrand: true, showDescription: true, showPrices: true },
    },
  }),
  buildTemplate({
    code: 'CAT_BUILDING_MATERIALS',
    name: 'Building Materials',
    description: 'Practical trade layout showcasing measurements, units, bulk packaging, and clear unit pricing.',
    documentType: 'CATALOGUE',
    industry: 'Construction, Hardware & Building Materials',
    featuredCharacteristics: ['Units & Dimensions', 'Landscape Trade Table', 'Bulk & Package Pricing'],
    designConfiguration: {
      colors: paletteById['forest-beige'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9 },
      layout: { type: 'TABLE', columns: 1, cardStyle: 'COMPACT', headerStyle: 'STRIPE', borderRadius: 3 },
      content: { showSku: true, showSpecifications: true, showPricePerUnit: true, showMoq: true, showStockQty: true },
    },
  }),
  buildTemplate({
    code: 'CAT_CUSTOM_AI_DESIGN',
    name: 'Custom AI Design',
    description: 'Flexible AI-ready starter template crafted to be customised through natural-language prompts in AI Design Studio.',
    documentType: 'CATALOGUE',
    industry: 'Any Industry (AI-Customisable)',
    featuredCharacteristics: ['AI-Ready Canvas', 'Full Customisation', 'Brand Adaptive'],
    designConfiguration: {
      colors: paletteById['pastel-modern'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.5 },
      layout: { type: 'MIXED', columns: 2, cardStyle: 'IMAGE_LEFT', headerStyle: 'BANNER', borderRadius: 8 },
      sections: { showCoverPage: true, showBusinessIntro: true, showTableOfContents: true, showTermsAndConditions: true },
    },
  }),
];

const OFFICIAL_QUOTATION_TEMPLATES = [
  buildTemplate({
    code: 'QT_CLASSIC_PROFESSIONAL',
    name: 'Classic Professional',
    description: 'Formal commercial quotation with crisp item tables, clear business credentials, and structured totals.',
    documentType: 'QUOTATION',
    industry: 'General Business & Commercial Sales',
    featuredCharacteristics: ['Formal Header Banner', 'Structured Line Table', 'Dual Signature Block'],
    designConfiguration: {
      colors: paletteById['corporate-blue'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.2 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'BANNER', footerStyle: 'BRANDED', borderRadius: 6 },
      sections: { showCoverPage: false, showTermsAndConditions: true, showSignatureBlock: true, showQrCode: true },
    },
  }),
  buildTemplate({
    code: 'QT_CORPORATE_PREMIUM',
    name: 'Corporate Premium',
    description: 'Executive navy-and-gold branding with polished hierarchy, formal company profile, and commercial terms.',
    documentType: 'QUOTATION',
    industry: 'Enterprise B2B & Corporate Procurement',
    featuredCharacteristics: ['Executive Branding', 'Navy & Gold Hierarchy', 'Detailed Commercial Terms'],
    designConfiguration: {
      colors: paletteById['navy-gold'],
      typography: { fontFamily: 'CLASSIC_SERIF', headingFont: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 9.5 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'DARK_LUXURY', footerStyle: 'DETAILED', borderRadius: 4 },
      sections: { showCoverPage: false, showBusinessIntro: true, showTermsAndConditions: true, showSignatureBlock: true },
    },
  }),
  buildTemplate({
    code: 'QT_MODERN_MINIMAL',
    name: 'Modern Minimal',
    description: 'Clean contemporary typography, subtle dividers, generous margins, and crystal-clear financial summary.',
    documentType: 'QUOTATION',
    industry: 'Agencies, Studios & Modern Retailers',
    featuredCharacteristics: ['Minimal Header', 'Clean Dividers', 'Print-Friendly Ink Usage'],
    designConfiguration: {
      colors: paletteById['minimal-neutral'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.2, lineSpacing: 1.4 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'MINIMAL', footerStyle: 'SIMPLE', borderRadius: 6, showShadows: false },
      sections: { showCoverPage: false, showTermsAndConditions: true, showSignatureBlock: true },
    },
  }),
  buildTemplate({
    code: 'QT_WHOLESALE',
    name: 'Wholesale Quotation',
    description: 'Optimised for bulk trade orders with SKU codes, unit measures, volume discounts, and delivery notes.',
    documentType: 'QUOTATION',
    industry: 'Wholesale & Bulk Trading',
    featuredCharacteristics: ['SKU & Unit Columns', 'Volume Discount Focus', 'Emerald Trade Palette'],
    designConfiguration: {
      colors: paletteById['emerald-charcoal'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 8.8 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'SPLIT', footerStyle: 'DETAILED', borderRadius: 3 },
      content: { showSku: true, showPricePerUnit: true, showMoq: true, showOriginalAndDiscounted: true },
    },
  }),
  buildTemplate({
    code: 'QT_RETAIL_SALES',
    name: 'Retail Sales Quotation',
    description: 'Customer-friendly sales quote with product thumbnails, clear discounts, and prominent final payable total.',
    documentType: 'QUOTATION',
    industry: 'Retail Showrooms & Direct Sales',
    featuredCharacteristics: ['Product Thumbnails', 'Prominent Payable Total', 'Friendly Modern Look'],
    designConfiguration: {
      colors: paletteById['royal-purple-emerald'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.2 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'BANNER', footerStyle: 'BRANDED', borderRadius: 8 },
      content: { showImages: true, preferEnhancedImages: true, showDiscountPercent: true },
    },
  }),
  buildTemplate({
    code: 'QT_SERVICE',
    name: 'Service Quotation',
    description: 'Tailored for professional services, labour, consulting, and maintenance with generous description space.',
    documentType: 'QUOTATION',
    industry: 'Professional Services & Maintenance',
    featuredCharacteristics: ['Wide Service Descriptions', 'Payment & Scope Terms', 'Clean Teal Identity'],
    designConfiguration: {
      colors: paletteById['teal-dark-grey'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.5, lineSpacing: 1.45 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'SPLIT', footerStyle: 'BRANDED', borderRadius: 6 },
      content: { showImages: false, showSku: false, showDescription: true },
    },
  }),
  buildTemplate({
    code: 'QT_PROJECT_CONTRACT',
    name: 'Project / Contract Quotation',
    description: 'Formal business proposal layout featuring an executive cover, scope of work, milestones, and acceptance area.',
    documentType: 'QUOTATION',
    industry: 'Contractors, Engineering & Projects',
    featuredCharacteristics: ['Executive Cover Page', 'Scope & Deliverables', 'Formal Acceptance Block'],
    designConfiguration: {
      colors: paletteById['charcoal-copper'],
      typography: { fontFamily: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 9.5 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'DARK_LUXURY', footerStyle: 'DETAILED', borderRadius: 4 },
      sections: { showCoverPage: true, showBusinessIntro: true, showTermsAndConditions: true, showSignatureBlock: true },
    },
  }),
  buildTemplate({
    code: 'QT_DISTRIBUTOR',
    name: 'Distributor Quotation',
    description: 'Structured supply quote with product codes, pack units, delivery schedules, and trade terms.',
    documentType: 'QUOTATION',
    industry: 'Distributors & Supply Chain',
    featuredCharacteristics: ['Product Codes & Units', 'Delivery & Trade Terms', 'High-Density Table'],
    designConfiguration: {
      colors: paletteById['forest-beige'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 8.8 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'STRIPE', footerStyle: 'DETAILED', borderRadius: 3 },
      content: { showSku: true, showMoq: true, showPricePerUnit: true },
    },
  }),
  buildTemplate({
    code: 'QT_PREMIUM_PROPOSAL',
    name: 'Premium Proposal',
    description: 'High-impact luxury quotation with full cover page, black & gold styling, and executive closing.',
    documentType: 'QUOTATION',
    industry: 'High-Value Proposals & Luxury Brands',
    featuredCharacteristics: ['Luxury Cover Page', 'Black & Gold Ivory', 'Executive Presentation'],
    designConfiguration: {
      colors: paletteById['black-gold-ivory'],
      typography: { fontFamily: 'CLASSIC_SERIF', headingFont: 'CLASSIC_SERIF', bodyFont: 'MODERN_SANS', baseFontSize: 9.8, headingScale: 1.15 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'DARK_LUXURY', footerStyle: 'DETAILED', borderRadius: 4, logoPosition: 'CENTER' },
      sections: { showCoverPage: true, showBusinessIntro: true, showTermsAndConditions: true, showSignatureBlock: true, showClosingPage: true },
    },
  }),
  buildTemplate({
    code: 'QT_CUSTOM_AI',
    name: 'Custom AI Quotation',
    description: 'AI-ready quotation canvas designed to adapt instantly to your industry and prompt instructions.',
    documentType: 'QUOTATION',
    industry: 'Any Industry (AI-Customisable)',
    featuredCharacteristics: ['AI-Ready Canvas', 'Brand Adaptive', 'Iterative Prompt Editing'],
    designConfiguration: {
      colors: paletteById['blue-silver'],
      typography: { fontFamily: 'MODERN_SANS', baseFontSize: 9.3 },
      layout: { type: 'TABLE', columns: 1, headerStyle: 'BANNER', footerStyle: 'BRANDED', borderRadius: 6 },
      sections: { showCoverPage: false, showTermsAndConditions: true, showSignatureBlock: true, showQrCode: true },
    },
  }),
];

const ALL_OFFICIAL_TEMPLATES = [
  ...OFFICIAL_CATALOGUE_TEMPLATES,
  ...OFFICIAL_QUOTATION_TEMPLATES,
];

const OFFICIAL_TEMPLATES_BY_CODE = Object.fromEntries(
  ALL_OFFICIAL_TEMPLATES.map((t) => [t.code, t]),
);

// Backward-compatible mapping from legacy 4 catalogue template enums to official templates
const LEGACY_CATALOGUE_TEMPLATE_MAP = {
  CLASSIC: 'CAT_CLASSIC_BUSINESS',
  PREMIUM: 'CAT_PREMIUM_LUXURY',
  WHOLESALE_PRICE_LIST: 'CAT_WHOLESALE_PRICE_LIST',
  RETAIL: 'CAT_RETAIL_SHOP',
};

function resolveOfficialTemplate(codeOrLegacy, documentType = 'CATALOGUE') {
  if (codeOrLegacy && OFFICIAL_TEMPLATES_BY_CODE[codeOrLegacy]) {
    return OFFICIAL_TEMPLATES_BY_CODE[codeOrLegacy];
  }
  if (documentType === 'CATALOGUE' && codeOrLegacy && LEGACY_CATALOGUE_TEMPLATE_MAP[codeOrLegacy]) {
    return OFFICIAL_TEMPLATES_BY_CODE[LEGACY_CATALOGUE_TEMPLATE_MAP[codeOrLegacy]];
  }
  return documentType === 'QUOTATION'
    ? OFFICIAL_QUOTATION_TEMPLATES[0]
    : OFFICIAL_CATALOGUE_TEMPLATES[0];
}

module.exports = {
  OFFICIAL_CATALOGUE_TEMPLATES,
  OFFICIAL_QUOTATION_TEMPLATES,
  ALL_OFFICIAL_TEMPLATES,
  OFFICIAL_TEMPLATES_BY_CODE,
  LEGACY_CATALOGUE_TEMPLATE_MAP,
  resolveOfficialTemplate,
};
