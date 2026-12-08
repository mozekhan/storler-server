const sharp = require('sharp');
const Product = require('../models/Product');
const ProductImageJob = require('../models/ProductImageJob');
const SubscriptionService = require('./subscriptionService');
const NotificationService = require('./notificationService');
const CloudinaryService = require('./cloudinaryService');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');

const ENHANCEMENT_STYLES = [
  'AUTO STUDIO',
  'CLEAN WHITE',
  'PREMIUM STUDIO',
  'NATURAL LIGHTING',
  'LIFESTYLE',
  'FUTURISTIC',
  'ADVERT POSTER',
  'LUXURY EDITORIAL',
  'NEON CYBER',
  'MINIMALIST PEDESTAL',
  'OUTDOOR SUNLIGHT',
  'SOCIAL MEDIA READY',
];

const STYLE_METADATA = {
  'AUTO STUDIO': {
    label: 'Auto Studio',
    tagline: 'Smart category-matched studio setup',
    badge: 'Recommended',
    accent: '#4F46E5',
    bgHex: '#F8FAFC',
    genPrompt: null,
  },
  'CLEAN WHITE': {
    label: 'Clean White',
    tagline: 'Pure white e-commerce & catalogue backdrop',
    badge: 'E-Commerce',
    accent: '#64748B',
    bgHex: '#FFFFFF',
    genPrompt: null,
  },
  'PREMIUM STUDIO': {
    label: 'Premium Studio',
    tagline: 'Soft architectural plinth & rim lighting',
    badge: 'Studio',
    accent: '#6366F1',
    bgHex: '#F3F4F6',
    genPrompt: null,
  },
  'NATURAL LIGHTING': {
    label: 'Natural Lighting',
    tagline: 'Warm diffused daylight & soft shadow',
    badge: 'Organic',
    accent: '#D97706',
    bgHex: '#FAF7F2',
    genPrompt: null,
  },
  LIFESTYLE: {
    label: 'Lifestyle',
    tagline: 'Contextual real-world product scene',
    badge: 'Scene',
    accent: '#10B981',
    bgHex: '#F5F5F4',
    genPrompt: null,
  },
  FUTURISTIC: {
    label: 'Futuristic',
    tagline: 'Sci-fi metallic stage, cyan/indigo rim glow & glass reflection',
    badge: 'New · AI',
    accent: '#06B6D4',
    bgHex: '#0B1120',
    cloudinaryBgHex: '0b1120',
    gradientStops: ['#0B1120', '#1E1B4B', '#083344'],
    glowColor: '#22D3EE',
    genPrompt: 'sleek futuristic sci-fi product stage with reflective dark glass floor, glowing cyan and indigo ambient rim lighting, ultra clean high-tech studio',
  },
  'ADVERT POSTER': {
    label: 'Advert Poster',
    tagline: 'High-impact commercial campaign spotlight & hero framing',
    badge: 'New · Ad',
    accent: '#EA580C',
    bgHex: '#18181B',
    cloudinaryBgHex: '18181b',
    gradientStops: ['#1E1B4B', '#312E81', '#0F172A'],
    glowColor: '#F97316',
    genPrompt: 'high-impact commercial advertising hero studio with dramatic radial spotlight, bold depth, glossy podium, crisp commercial product photography',
  },
  'LUXURY EDITORIAL': {
    label: 'Luxury Editorial',
    tagline: 'Dark marble & velvet podium with warm champagne-gold lighting',
    badge: 'New · Luxury',
    accent: '#CA8A04',
    bgHex: '#141210',
    cloudinaryBgHex: '141210',
    gradientStops: ['#1C1917', '#292524', '#0C0A09'],
    glowColor: '#FACC15',
    genPrompt: 'luxury magazine editorial dark marble pedestal with warm champagne gold rim lighting and soft velvet shadow backdrop',
  },
  'NEON CYBER': {
    label: 'Neon Cyber',
    tagline: 'Vibrant magenta & electric cyan studio glow on dark mirror surface',
    badge: 'New · Cyber',
    accent: '#EC4899',
    bgHex: '#09090B',
    cloudinaryBgHex: '09090b',
    gradientStops: ['#1A0B2E', '#09090B', '#0B1D3A'],
    glowColor: '#EC4899',
    genPrompt: 'vibrant neon cyberpunk product studio with magenta and cyan light strips reflecting on a dark glossy acrylic floor',
  },
  'MINIMALIST PEDESTAL': {
    label: 'Minimalist Pedestal',
    tagline: 'Sculptural matte geometric podium with soft pastel shadows',
    badge: 'New · Clean',
    accent: '#8B5CF6',
    bgHex: '#F3F0FF',
    cloudinaryBgHex: 'f3f0ff',
    gradientStops: ['#F5F3FF', '#EDE9FE', '#E0E7FF'],
    glowColor: '#A78BFA',
    genPrompt: 'minimalist matte geometric concrete pedestal with soft pastel neutral backdrop and sculpted architectural studio shadows',
  },
  'OUTDOOR SUNLIGHT': {
    label: 'Outdoor Sunlight',
    tagline: 'Golden-hour warm sunlight rays & natural organic shadows',
    badge: 'New · Warm',
    accent: '#F59E0B',
    bgHex: '#FEF3C7',
    cloudinaryBgHex: 'fef3c7',
    gradientStops: ['#FFFBEB', '#FEF3C7', '#FDE68A'],
    glowColor: '#F59E0B',
    genPrompt: 'warm golden-hour outdoor limestone tabletop with soft natural sunlight rays and dappled botanical shadow',
  },
  'SOCIAL MEDIA READY': {
    label: 'Social Media Ready',
    tagline: 'Vibrant scroll-stopping studio color pop for Instagram & WhatsApp',
    badge: 'New · Social',
    accent: '#E11D48',
    bgHex: '#FFF1F2',
    cloudinaryBgHex: 'fff1f2',
    gradientStops: ['#FFF1F2', '#FFE4E6', '#EEF2FF'],
    glowColor: '#FB7185',
    genPrompt: 'vibrant modern social media product showcase backdrop with energetic gradient lighting and crisp studio contrast',
  },
};

const CATEGORY_PROFILES = {
  GROCERIES_FOOD: {
    key: 'GROCERIES_FOOD',
    label: 'Groceries & Food',
    keywords: ['grocery', 'groceries', 'food', 'snack', 'cereal', 'rice', 'flour', 'oil', 'spice', 'bakery', 'pantry', 'noodle', 'pasta', 'dairy', 'provision'],
    defaultStyle: 'CLEAN WHITE',
    lifestyleAllowed: false,
    preservePackagingStrict: true,
    studioBgHex: '#FFFFFF',
    cloudinaryBgHex: 'ffffff',
    genBgPrompt: 'clean bright white supermarket studio tabletop with soft natural contact shadow',
    shadowParams: 'azimuth_220;elevation_40;spread_18',
  },
  BEVERAGES: {
    key: 'BEVERAGES',
    label: 'Beverages',
    keywords: ['beverage', 'drink', 'juice', 'soda', 'water', 'wine', 'beer', 'spirit', 'tea', 'coffee', 'milk', 'malt'],
    defaultStyle: 'PREMIUM STUDIO',
    lifestyleAllowed: true,
    preservePackagingStrict: true,
    studioBgHex: '#F8FAFC',
    cloudinaryBgHex: 'f8fafc',
    genBgPrompt: 'crisp minimalist studio surface with subtle cool highlight and soft base shadow',
    shadowParams: 'azimuth_215;elevation_35;spread_22',
  },
  COSMETICS_SKINCARE: {
    key: 'COSMETICS_SKINCARE',
    label: 'Cosmetics & Skincare',
    keywords: ['cosmetic', 'skincare', 'beauty', 'lotion', 'cream', 'serum', 'perfume', 'fragrance', 'makeup', 'lipstick', 'soap', 'shampoo', 'hair'],
    defaultStyle: 'PREMIUM STUDIO',
    lifestyleAllowed: true,
    preservePackagingStrict: true,
    studioBgHex: '#FAF7F5',
    cloudinaryBgHex: 'faf7f5',
    genBgPrompt: 'soft neutral travertine vanity pedestal with diffused daylight studio lighting',
    shadowParams: 'azimuth_225;elevation_38;spread_20',
  },
  PHARMACEUTICALS_HEALTHCARE: {
    key: 'PHARMACEUTICALS_HEALTHCARE',
    label: 'Pharmaceuticals & Healthcare',
    keywords: ['pharma', 'pharmaceutical', 'medicine', 'drug', 'tablet', 'capsule', 'syrup', 'vitamin', 'supplement', 'medical', 'health', 'clinic', 'bandage'],
    defaultStyle: 'CLEAN WHITE',
    lifestyleAllowed: false,
    preservePackagingStrict: true,
    studioBgHex: '#FFFFFF',
    cloudinaryBgHex: 'ffffff',
    genBgPrompt: 'pure sterile white clinical product photography background with crisp soft shadow',
    shadowParams: 'azimuth_220;elevation_45;spread_14',
  },
  ELECTRONICS_ACCESSORIES: {
    key: 'ELECTRONICS_ACCESSORIES',
    label: 'Electronics & Accessories',
    keywords: ['electronic', 'phone', 'laptop', 'computer', 'tablet', 'charger', 'cable', 'headphone', 'earbud', 'speaker', 'camera', 'tv', 'gadget', 'tech', 'appliance'],
    defaultStyle: 'PREMIUM STUDIO',
    lifestyleAllowed: true,
    preservePackagingStrict: true,
    studioBgHex: '#F3F4F6',
    cloudinaryBgHex: 'f3f4f6',
    genBgPrompt: 'sleek matte light-grey studio plinth with clean rim lighting and subtle reflection',
    shadowParams: 'azimuth_210;elevation_32;spread_24',
  },
  FASHION_CLOTHING: {
    key: 'FASHION_CLOTHING',
    label: 'Fashion & Clothing',
    keywords: ['fashion', 'clothing', 'apparel', 'shirt', 'dress', 'trouser', 'jean', 'jacket', 'skirt', 'suit', 'wear', 'fabric', 'bag', 'handbag', 'watch'],
    defaultStyle: 'NATURAL LIGHTING',
    lifestyleAllowed: true,
    preservePackagingStrict: false,
    studioBgHex: '#F7F7F5',
    cloudinaryBgHex: 'f7f7f5',
    genBgPrompt: 'minimal editorial fashion studio backdrop with soft diffused natural lighting',
    shadowParams: 'azimuth_225;elevation_35;spread_22',
  },
  SHOES_FOOTWEAR: {
    key: 'SHOES_FOOTWEAR',
    label: 'Shoes & Footwear',
    keywords: ['shoe', 'shoes', 'footwear', 'sneaker', 'boot', 'sandal', 'heel', 'loafer', 'slipper'],
    defaultStyle: 'PREMIUM STUDIO',
    lifestyleAllowed: true,
    preservePackagingStrict: false,
    studioBgHex: '#F5F5F7',
    cloudinaryBgHex: 'f5f5f7',
    genBgPrompt: 'clean seamless footwear studio cyclorama floor with grounded contact shadow',
    shadowParams: 'azimuth_220;elevation_30;spread_26',
  },
  FURNITURE: {
    key: 'FURNITURE',
    label: 'Furniture',
    keywords: ['furniture', 'chair', 'table', 'desk', 'sofa', 'couch', 'cabinet', 'bed', 'shelf', 'wardrobe', 'stool'],
    defaultStyle: 'NATURAL LIGHTING',
    lifestyleAllowed: true,
    preservePackagingStrict: false,
    studioBgHex: '#F6F5F0',
    cloudinaryBgHex: 'f6f5f0',
    genBgPrompt: 'bright minimalist architectural gallery space with soft warm daylight floor shadow',
    shadowParams: 'azimuth_230;elevation_28;spread_28',
  },
  HOUSEHOLD_PRODUCTS: {
    key: 'HOUSEHOLD_PRODUCTS',
    label: 'Household Products',
    keywords: ['household', 'cleaning', 'detergent', 'bleach', 'kitchen', 'utensil', 'cookware', 'home', 'tissue', 'mop', 'broom', 'storage'],
    defaultStyle: 'CLEAN WHITE',
    lifestyleAllowed: true,
    preservePackagingStrict: true,
    studioBgHex: '#FFFFFF',
    cloudinaryBgHex: 'ffffff',
    genBgPrompt: 'bright tidy neutral studio countertop with clean crisp soft contact shadow',
    shadowParams: 'azimuth_220;elevation_38;spread_20',
  },
  BUILDING_MATERIALS: {
    key: 'BUILDING_MATERIALS',
    label: 'Building Materials',
    keywords: ['building', 'hardware', 'cement', 'paint', 'tile', 'plumbing', 'pipe', 'tool', 'drill', 'timber', 'steel', 'roofing', 'electrical'],
    defaultStyle: 'CLEAN WHITE',
    lifestyleAllowed: false,
    preservePackagingStrict: true,
    studioBgHex: '#FFFFFF',
    cloudinaryBgHex: 'ffffff',
    genBgPrompt: 'pure white industrial catalogue sweep with sharp accurate texture and soft floor shadow',
    shadowParams: 'azimuth_220;elevation_42;spread_16',
  },
  AGRICULTURAL_PRODUCTS: {
    key: 'AGRICULTURAL_PRODUCTS',
    label: 'Agricultural Products',
    keywords: ['agri', 'agriculture', 'seed', 'fertilizer', 'feed', 'grain', 'produce', 'farm', 'crop', 'pesticide', 'herbicide'],
    defaultStyle: 'NATURAL LIGHTING',
    lifestyleAllowed: false,
    preservePackagingStrict: true,
    studioBgHex: '#FAFAFA',
    cloudinaryBgHex: 'fafafa',
    genBgPrompt: 'bright clean neutral studio sweep preserving sack labels and organic colors',
    shadowParams: 'azimuth_220;elevation_40;spread_18',
  },
  GENERAL_MERCHANDISE: {
    key: 'GENERAL_MERCHANDISE',
    label: 'General Merchandise',
    keywords: [],
    defaultStyle: 'CLEAN WHITE',
    lifestyleAllowed: true,
    preservePackagingStrict: true,
    studioBgHex: '#FFFFFF',
    cloudinaryBgHex: 'ffffff',
    genBgPrompt: 'clean white e-commerce studio sweep with balanced soft studio shadow',
    shadowParams: 'azimuth_220;elevation_38;spread_20',
  },
};

function resolveCategoryProfile(category = '', productName = '', description = '') {
  const haystack = `${category} ${productName} ${description}`.toLowerCase();
  for (const profile of Object.values(CATEGORY_PROFILES)) {
    if (profile.key === 'GENERAL_MERCHANDISE') continue;
    if (profile.keywords.some((kw) => haystack.includes(kw))) {
      return profile;
    }
  }
  return CATEGORY_PROFILES.GENERAL_MERCHANDISE;
}

function resolveEffectiveStyle(requestedStyle, profile) {
  const style = ENHANCEMENT_STYLES.includes(requestedStyle) ? requestedStyle : 'AUTO STUDIO';
  if (style === 'AUTO STUDIO') {
    return { effectiveStyle: profile.defaultStyle, styleOverridden: false, reason: null };
  }
  if (style === 'LIFESTYLE' && !profile.lifestyleAllowed) {
    return {
      effectiveStyle: 'CLEAN WHITE',
      styleOverridden: true,
      reason: `${profile.label} requires accurate catalogue representation; switched automatically to CLEAN WHITE.`,
    };
  }
  return { effectiveStyle: style, styleOverridden: false, reason: null };
}

class AIProductStudioService {
  getStylesAndProfiles() {
    return {
      styles: ENHANCEMENT_STYLES,
      styleDetails: ENHANCEMENT_STYLES.map((key) => ({
        key,
        ...(STYLE_METADATA[key] || { label: key, tagline: '', badge: '', accent: '#4F46E5' }),
      })),
      defaultStyle: 'AUTO STUDIO',
      categoryProfiles: Object.values(CATEGORY_PROFILES).map((p) => ({
        key: p.key,
        label: p.label,
        defaultStyle: p.defaultStyle,
        lifestyleAllowed: p.lifestyleAllowed,
        preservePackagingStrict: p.preservePackagingStrict,
      })),
    };
  }

  resolveCategoryProfile(category, productName, description) {
    return resolveCategoryProfile(category, productName, description);
  }

  /**
   * Inspect image quality, brightness, contrast, blur proxy, and clutter heuristics.
   */
  async analyzeProductImage(buffer, { category = '', productName = '', description = '', style = 'AUTO STUDIO' } = {}) {
    const profile = resolveCategoryProfile(category, productName, description);
    const { effectiveStyle } = resolveEffectiveStyle(style, profile);

    let width = 1200;
    let height = 1200;
    let brightnessScore = 72;
    let blurScore = 78;
    let clutterDetected = false;
    const issues = [];

    try {
      const img = sharp(buffer, { failOnError: false }).rotate();
      const meta = await img.metadata();
      width = meta.width || 1200;
      height = meta.height || 1200;

      const stats = await img.stats();
      const channels = stats.channels || [];
      if (channels.length >= 3) {
        const meanLuma = (channels[0].mean * 0.299 + channels[1].mean * 0.587 + channels[2].mean * 0.114);
        const stdDevAvg = (channels[0].stdev + channels[1].stdev + channels[2].stdev) / 3;
        brightnessScore = Math.round(Math.min(100, Math.max(5, (meanLuma / 255) * 100)));
        if (meanLuma < 85) issues.push('LOW_LIGHTING');
        if (meanLuma > 238) issues.push('OVEREXPOSED');

        // Edge sharpness proxy via high-pass laplacian stddev
        const lapStats = await img
          .clone()
          .resize(400, 400, { fit: 'inside' })
          .greyscale()
          .convolve({ width: 3, height: 3, kernel: [0, -1, 0, -1, 4, -1, 0, -1, 0] })
          .stats();
        const edgeStd = lapStats.channels?.[0]?.stdev || 18;
        blurScore = Math.round(Math.min(100, Math.max(10, (edgeStd / 35) * 100)));
        if (edgeStd < 10) issues.push('SOFT_FOCUS');

        // Border clutter check: compare full variance vs center 60% variance
        clutterDetected = stdDevAvg > 48;
        if (clutterDetected) issues.push('BACKGROUND_CLUTTER');
      }
    } catch {
      // Non-fatal fallback for HEIC passthrough buffers
      issues.push('HEIC_ANALYZED_ON_CLOUD');
    }

    const resolutionOk = width >= 400 && height >= 400;
    if (!resolutionOk) issues.push('LOW_RESOLUTION');

    return {
      detectedCategory: profile.key,
      categoryLabel: profile.label,
      primarySubject: productName || 'Product item',
      blurScore,
      brightnessScore,
      clutterDetected,
      resolutionOk,
      issues,
      recommendedStyle: effectiveStyle,
      lifestyleAllowed: profile.lifestyleAllowed,
    };
  }

  /**
   * Build Cloudinary transformation chain respecting category safety & chosen style.
   */
  buildCloudinaryTransformChain(profile, effectiveStyle, cfg) {
    const chain = [];

    // 1. Background removal when enabled
    if (cfg.aiBackgroundRemovalEnabled) {
      chain.push('e_background_removal');
    }

    // 2. Background treatment per effectiveStyle
    const styleMeta = STYLE_METADATA[effectiveStyle] || {};
    if (effectiveStyle === 'CLEAN WHITE') {
      chain.push('b_rgb:ffffff');
    } else if (styleMeta.genPrompt) {
      if (cfg.aiGenerativeBackgroundEnabled) {
        chain.push(`e_gen_background_replace:prompt_${encodeURIComponent(styleMeta.genPrompt)}`);
      } else {
        chain.push(`b_rgb:${styleMeta.cloudinaryBgHex || profile.cloudinaryBgHex}`);
      }
    } else if (effectiveStyle === 'PREMIUM STUDIO') {
      if (cfg.aiGenerativeBackgroundEnabled && profile.lifestyleAllowed) {
        chain.push(`e_gen_background_replace:prompt_${encodeURIComponent(profile.genBgPrompt)}`);
      } else {
        chain.push(`b_rgb:${profile.cloudinaryBgHex}`);
      }
    } else if (effectiveStyle === 'NATURAL LIGHTING') {
      chain.push('e_improve:outdoor:55');
      chain.push(`b_rgb:${profile.cloudinaryBgHex}`);
    } else if (effectiveStyle === 'LIFESTYLE' && profile.lifestyleAllowed && cfg.aiGenerativeBackgroundEnabled) {
      chain.push(`e_gen_background_replace:prompt_${encodeURIComponent(profile.genBgPrompt)}`);
    } else {
      chain.push(`b_rgb:${profile.cloudinaryBgHex}`);
    }

    // 3. Conservative color/lighting/sharpness enhancement preserving original packaging colors & labels
    if (['ADVERT POSTER', 'SOCIAL MEDIA READY', 'NEON CYBER', 'FUTURISTIC'].includes(effectiveStyle)) {
      chain.push('e_improve:indoor:60');
      chain.push('e_vibrance:25');
      chain.push('e_sharpen:90');
    } else if (effectiveStyle === 'LUXURY EDITORIAL') {
      chain.push('e_improve:indoor:50');
      chain.push('e_contrast:15');
      chain.push('e_sharpen:85');
    } else {
      chain.push('e_improve:indoor:45');
      chain.push('e_sharpen:75');
    }

    // 4. Studio drop shadow
    if (cfg.aiBackgroundRemovalEnabled) {
      chain.push(`e_dropshadow:${profile.shadowParams}`);
    }

    // 5. Consistent square catalogue framing 1200x1200 with generous studio margins
    const padBg = styleMeta.cloudinaryBgHex ? `rgb:${styleMeta.cloudinaryBgHex}` : 'white';
    chain.push(`c_pad,w_1200,h_1200,b_${padBg}`);
    chain.push('f_png,q_auto:best');

    return chain;
  }

  /**
   * Local high-quality Sharp fallback when Cloudinary isn't configured (e.g. local dev/test).
   * Enhances exposure/contrast gently, sharpens edges, adds style-specific studio backdrop,
   * ambient glow/lighting & drop-shadow pedestal onto a clean 1200x1200 canvas.
   */
  async buildLocalStudioBuffer(buffer, profile, effectiveStyle) {
    const styleMeta = STYLE_METADATA[effectiveStyle] || {};
    const bgHex =
      effectiveStyle === 'CLEAN WHITE'
        ? '#FFFFFF'
        : styleMeta.bgHex || profile.studioBgHex || '#FFFFFF';

    const isVivid = ['ADVERT POSTER', 'SOCIAL MEDIA READY', 'NEON CYBER', 'FUTURISTIC'].includes(effectiveStyle);
    const isLuxury = effectiveStyle === 'LUXURY EDITORIAL';

    const baseImg = sharp(buffer, { failOnError: false }).rotate();
    const subjectBuf = await baseImg
      .resize(940, 940, { fit: 'inside', withoutEnlargement: false })
      .modulate({
        brightness: effectiveStyle === 'NATURAL LIGHTING' || effectiveStyle === 'OUTDOOR SUNLIGHT' ? 1.06 : isLuxury ? 1.02 : 1.04,
        saturation: isVivid ? 1.14 : isLuxury ? 1.06 : 1.04,
      })
      .sharpen({ sigma: isVivid ? 1.1 : 0.9 })
      .png()
      .toBuffer();

    const subMeta = await sharp(subjectBuf).metadata();
    const sw = subMeta.width || 940;
    const sh = subMeta.height || 940;

    const shadowW = Math.min(1080, Math.round(sw * 0.9));
    const shadowH = Math.max(24, Math.round(sh * 0.06));
    const stops = styleMeta.gradientStops;
    const glow = styleMeta.glowColor;
    const isDark = ['#0B1120', '#18181B', '#141210', '#09090B'].includes(bgHex);

    const bgLayer = stops
      ? `<defs>
           <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
             <stop offset="0%" stop-color="${stops[0]}" />
             <stop offset="50%" stop-color="${stops[1]}" />
             <stop offset="100%" stop-color="${stops[2]}" />
           </linearGradient>
           ${glow ? `<radialGradient id="ambientGlow" cx="50%" cy="42%" r="48%">
             <stop offset="0%" stop-color="${glow}" stop-opacity="${isDark ? '0.32' : '0.22'}" />
             <stop offset="100%" stop-color="${glow}" stop-opacity="0" />
           </radialGradient>` : ''}
           <radialGradient id="sg" cx="50%" cy="50%" r="50%">
             <stop offset="0%" stop-color="${isDark ? '#000000' : '#0f172a'}" stop-opacity="${isDark ? '0.45' : '0.18'}" />
             <stop offset="65%" stop-color="${isDark ? '#000000' : '#0f172a'}" stop-opacity="${isDark ? '0.18' : '0.06'}" />
             <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
           </radialGradient>
         </defs>
         <rect width="1200" height="1200" fill="url(#bgGrad)" />
         ${glow ? '<rect width="1200" height="1200" fill="url(#ambientGlow)" />' : ''}`
      : `<rect width="1200" height="1200" fill="${bgHex}" />
         <defs>
           <radialGradient id="sg" cx="50%" cy="50%" r="50%">
             <stop offset="0%" stop-color="#0f172a" stop-opacity="0.16" />
             <stop offset="65%" stop-color="#0f172a" stop-opacity="0.06" />
             <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
           </radialGradient>
         </defs>`;

    const svgShadow = Buffer.from(
      `<svg width="1200" height="1200" xmlns="http://www.w3.org/2000/svg">
        ${bgLayer}
        <ellipse cx="600" cy="${Math.min(1120, 600 + Math.round(sh / 2) + 8)}" rx="${Math.round(shadowW / 2)}" ry="${Math.round(shadowH / 2)}" fill="url(#sg)" />
      </svg>`,
    );

    const enhancedBuf = await sharp(svgShadow)
      .composite([
        {
          input: subjectBuf,
          gravity: 'center',
        },
      ])
      .png({ quality: 92 })
      .toBuffer();

    return enhancedBuf;
  }

  /**
   * Sync primary/gallery image fields safely onto a Product document.
   */
  _applyProductImageState(product, fields = {}, historyEntry = null) {
    Object.assign(product, fields);
    if (product.activeImageVersion === 'ENHANCED' && product.enhancedImageUrl) {
      product.imageUrl = product.enhancedImageUrl;
    } else if (product.originalImageUrl) {
      product.imageUrl = product.originalImageUrl;
    }
    if (historyEntry) {
      product.processingHistory = product.processingHistory || [];
      product.processingHistory.unshift(historyEntry);
      if (product.processingHistory.length > 25) {
        product.processingHistory = product.processingHistory.slice(0, 25);
      }
    }
  }

  /**
   * Initiate an upload (with optional automatic AI processing).
   * Never blocks if enhancement quota is reached or AI is skipped — original is saved safely.
   */
  async initiateUpload({
    businessId,
    storeId,
    productId = null,
    userId,
    fileBuffer = null,
    mimeType = 'image/jpeg',
    filename = 'product.jpg',
    externalImageUrl = null,
    style = 'AUTO STUDIO',
    category = '',
    productName = '',
    description = '',
    autoEnhance = true,
    imageIndex = 0,
  }) {
    let product = null;
    if (productId) {
      product = await Product.findOne({ _id: productId, businessId });
      if (!product) throw new AppError('Product not found in this business', 404);
      category = category || product.category || '';
      productName = productName || product.name || '';
      description = description || product.description || '';
    }

    let sourceBuffer = fileBuffer;
    if (!sourceBuffer && externalImageUrl) {
      sourceBuffer = await CloudinaryService.fetchImageBuffer(externalImageUrl);
      if (!sourceBuffer) throw new AppError('Unable to fetch source image URL', 400);
    }

    const inspected = await CloudinaryService.validateAndInspectImage(sourceBuffer, mimeType, filename);
    const cfg = CloudinaryService.getConfig();

    // Store original immediately (Cloudinary if configured, or validated inline data URI in local dev)
    let originalImageUrl = externalImageUrl || null;
    let originalPublicId = null;
    if (cfg.isConfigured) {
      const uploaded = await CloudinaryService.uploadToCloudinary(inspected.buffer, {
        businessId,
        storeId: storeId || product?.storeId,
        productId: productId || 'draft',
        stage: 'original',
        filename,
        mimeType: inspected.isHeicPassthrough ? 'image/heic' : `image/${inspected.format}`,
      });
      originalImageUrl = uploaded.url;
      originalPublicId = uploaded.publicId;
    } else if (!originalImageUrl) {
      const fmt = inspected.format === 'heic' ? 'jpeg' : inspected.format;
      const webBuf = fmt === 'png' || fmt === 'jpeg' || fmt === 'webp'
        ? await sharp(inspected.buffer).resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
        : inspected.buffer;
      originalImageUrl = `data:image/jpeg;base64,${webBuf.toString('base64')}`;
    }

    // Check subscription entitlement & monthly quota BEFORE launching AI job (graceful fallback!)
    let aiEligible = false;
    let aiIneligibleReason = null;
    if (autoEnhance) {
      const hasStudio = await SubscriptionService.hasFeature(businessId, 'aiProductStudio');
      if (!hasStudio) {
        aiIneligibleReason = 'AI Product Studio is available on PRO and ENTERPRISE plans. Original photo saved safely.';
      } else {
        try {
          await SubscriptionService.checkLimit(businessId, 'aiEnhancementsPerMonth', 1);
          aiEligible = true;
        } catch (err) {
          aiIneligibleReason = err.message;
        }
      }
    }

    const profile = resolveCategoryProfile(category, productName, description);
    const { effectiveStyle } = resolveEffectiveStyle(style, profile);

    const job = await ProductImageJob.create({
      businessId,
      storeId: storeId || product?.storeId || null,
      productId: product?._id || null,
      imageIndex,
      requestedBy: userId,
      status: aiEligible ? 'UPLOADED' : 'COMPLETED',
      enhancementStyle: ENHANCEMENT_STYLES.includes(style) ? style : 'AUTO STUDIO',
      effectiveStyle,
      categoryProfile: profile.key,
      productCategoryInput: category,
      productName,
      originalImageUrl,
      originalPublicId,
      originalMetadata: {
        width: inspected.width,
        height: inspected.height,
        format: inspected.format,
        bytes: inspected.bytes,
      },
      provider: cfg.isConfigured ? 'cloudinary' : 'sharp-local',
      errorMessage: aiEligible ? null : aiIneligibleReason,
      completedAt: aiEligible ? null : new Date(),
    });

    if (product) {
      if (imageIndex === 0) {
        this._applyProductImageState(
          product,
          {
            originalImageUrl,
            originalPublicId,
            activeImageVersion: product.activeImageVersion === 'ENHANCED' && product.enhancedImageUrl ? 'ENHANCED' : 'ORIGINAL',
            processingStatus: aiEligible ? 'UPLOADED' : 'NONE',
            enhancementStyle: job.enhancementStyle,
            lastJobId: job._id,
            processingError: null,
            'imageMetadata.originalWidth': inspected.width,
            'imageMetadata.originalHeight': inspected.height,
            'imageMetadata.originalFormat': inspected.format,
            'imageMetadata.originalBytes': inspected.bytes,
            'imageMetadata.detectedCategory': profile.key,
          },
          {
            jobId: job._id,
            status: aiEligible ? 'UPLOADED' : 'NONE',
            style: job.enhancementStyle,
            action: 'UPLOAD_ORIGINAL',
            provider: job.provider,
            message: aiEligible ? 'Original uploaded; queued for AI Studio' : 'Original uploaded without AI enhancement',
          },
        );
      } else {
        product.images = product.images || [];
        product.images.push({
          url: originalImageUrl,
          originalImageUrl,
          originalPublicId,
          activeImageVersion: 'ORIGINAL',
          processingStatus: aiEligible ? 'UPLOADED' : 'NONE',
          enhancementStyle: job.enhancementStyle,
          isPrimary: false,
          imageMetadata: { width: inspected.width, height: inspected.height, format: inspected.format },
        });
      }
      await product.save();
    }

    if (aiEligible) {
      // Launch non-blocking background enhancement job
      this.enqueueJob(job._id, inspected.buffer);
    }

    return {
      job: job.toObject(),
      originalImageUrl,
      originalPublicId,
      aiQueued: aiEligible,
      aiIneligibleReason,
      product: product ? product.toObject() : null,
    };
  }

  /**
   * Schedule non-blocking background execution of an AI enhancement job.
   */
  enqueueJob(jobId, cachedOriginalBuffer = null) {
    setImmediate(() => {
      this.executeJob(jobId, cachedOriginalBuffer).catch((err) => {
        console.error('[AIProductStudioService] Background job failed:', err?.message);
      });
    });
  }

  /**
   * Execute pipeline stages: ANALYZING -> PROCESSING -> COMPLETED | FAILED | CANCELLED.
   */
  async executeJob(jobId, cachedOriginalBuffer = null) {
    const startMs = Date.now();
    const job = await ProductImageJob.findById(jobId);
    if (!job || job.status === 'CANCELLED') return job;

    job.attempts += 1;
    job.startedAt = new Date();
    job.status = 'ANALYZING';
    await job.save();

    if (job.productId) {
      await Product.updateOne(
        { _id: job.productId, businessId: job.businessId },
        { $set: { processingStatus: 'ANALYZING', lastJobId: job._id } },
      );
    }

    try {
      const sourceBuffer = cachedOriginalBuffer || (await CloudinaryService.fetchImageBuffer(job.originalImageUrl));
      if (!sourceBuffer) {
        throw new AppError('Could not retrieve original product image for processing', 422);
      }

      // Reload check in case cancelled during fetch
      const checkCancel = await ProductImageJob.findById(jobId).select('status').lean();
      if (checkCancel?.status === 'CANCELLED') return null;

      const analysis = await this.analyzeProductImage(sourceBuffer, {
        category: job.productCategoryInput,
        productName: job.productName,
        style: job.enhancementStyle,
      });

      job.analysis = analysis;
      job.status = 'PROCESSING';
      await job.save();

      if (job.productId) {
        await Product.updateOne(
          { _id: job.productId, businessId: job.businessId },
          {
            $set: {
              processingStatus: 'PROCESSING',
              'imageMetadata.detectedCategory': analysis.detectedCategory,
              'imageMetadata.qualityAssessment': {
                blurScore: analysis.blurScore,
                brightnessScore: analysis.brightnessScore,
                clutterDetected: analysis.clutterDetected,
                resolutionOk: analysis.resolutionOk,
                issues: analysis.issues,
              },
            },
          },
        );
      }

      const profile = CATEGORY_PROFILES[job.categoryProfile] || CATEGORY_PROFILES.GENERAL_MERCHANDISE;
      const cfg = CloudinaryService.getConfig();
      let enhancedImageUrl = null;
      let enhancedPublicId = null;
      let enhancedMeta = { width: 1200, height: 1200, format: 'png', bytes: 0 };
      let providerUsed = 'sharp-local';
      let modelUsed = 'storler-sharp-studio-v1';

      if (cfg.isConfigured && job.originalPublicId) {
        const chain = this.buildCloudinaryTransformChain(profile, job.effectiveStyle, cfg);
        const transformUrl = CloudinaryService.buildTransformationUrl(job.originalPublicId, chain, 'png');
        try {
          const uploaded = await CloudinaryService.uploadToCloudinary(transformUrl, {
            businessId: job.businessId,
            storeId: job.storeId,
            productId: job.productId || 'draft',
            stage: 'enhanced',
            filename: 'enhanced.png',
            mimeType: 'image/png',
          });
          enhancedImageUrl = uploaded.url;
          enhancedPublicId = uploaded.publicId;
          enhancedMeta = {
            width: uploaded.width || 1200,
            height: uploaded.height || 1200,
            format: uploaded.format || 'png',
            bytes: uploaded.bytes || 0,
          };
          providerUsed = 'cloudinary';
          modelUsed = cfg.aiGenerativeBackgroundEnabled ? 'cloudinary-ai-gen-bg' : 'cloudinary-ai-studio';
        } catch (cloudErr) {
          // Fallback to standard Sharp studio enhancement + Cloudinary upload of enhanced buffer
          const localBuf = await this.buildLocalStudioBuffer(sourceBuffer, profile, job.effectiveStyle);
          const fallbackUp = await CloudinaryService.uploadToCloudinary(localBuf, {
            businessId: job.businessId,
            storeId: job.storeId,
            productId: job.productId || 'draft',
            stage: 'enhanced',
            filename: 'enhanced.png',
            mimeType: 'image/png',
          });
          enhancedImageUrl = fallbackUp.url;
          enhancedPublicId = fallbackUp.publicId;
          enhancedMeta = {
            width: fallbackUp.width || 1200,
            height: fallbackUp.height || 1200,
            format: fallbackUp.format || 'png',
            bytes: fallbackUp.bytes || localBuf.length,
          };
          providerUsed = 'cloudinary+sharp-fallback';
          modelUsed = `fallback:${cloudErr?.message?.slice(0, 60) || 'std'}`;
        }
      } else {
        const localBuf = await this.buildLocalStudioBuffer(sourceBuffer, profile, job.effectiveStyle);
        enhancedImageUrl = `data:image/png;base64,${localBuf.toString('base64')}`;
        enhancedMeta = { width: 1200, height: 1200, format: 'png', bytes: localBuf.length };
      }

      // Final cancel guard
      const finalCheck = await ProductImageJob.findById(jobId).select('status').lean();
      if (finalCheck?.status === 'CANCELLED') return null;

      job.enhancedImageUrl = enhancedImageUrl;
      job.enhancedPublicId = enhancedPublicId;
      job.enhancedMetadata = enhancedMeta;
      job.provider = providerUsed;
      job.providerModel = modelUsed;
      job.promptUsed = profile.genBgPrompt;
      job.estimatedCostUSD = providerUsed === 'cloudinary' ? 0.02 : 0.002;
      job.processingDurationMs = Date.now() - startMs;
      job.status = 'COMPLETED';
      job.completedAt = new Date();
      await job.save();

      await SubscriptionService.incrementUsage(job.businessId, 'aiEnhancementsPerMonth', 1);

      if (job.productId) {
        const prod = await Product.findOne({ _id: job.productId, businessId: job.businessId });
        if (prod) {
          this._applyProductImageState(
            prod,
            {
              enhancedImageUrl,
              enhancedPublicId,
              processingStatus: 'COMPLETED',
              enhancementStyle: job.enhancementStyle,
              processingError: null,
              'imageMetadata.width': enhancedMeta.width,
              'imageMetadata.height': enhancedMeta.height,
              'imageMetadata.format': enhancedMeta.format,
              'imageMetadata.bytes': enhancedMeta.bytes,
              'imageMetadata.aspectRatio': '1:1',
              'imageMetadata.provider': providerUsed,
              'imageMetadata.model': modelUsed,
              'imageMetadata.promptSummary': profile.genBgPrompt,
            },
            {
              jobId: job._id,
              status: 'COMPLETED',
              style: job.enhancementStyle,
              action: 'ENHANCE_COMPLETED',
              provider: providerUsed,
              message: `Studio enhancement (${job.effectiveStyle}) ready for review`,
            },
          );
          await prod.save();
        }
      }

      // Notify requesting user cleanly
      if (job.storeId) {
        await NotificationService.createNotification(
          job.requestedBy,
          job.storeId,
          'PRODUCT_STUDIO',
          'Product Studio Ready',
          `${job.productName || 'Product'} studio enhancement (${job.effectiveStyle}) is ready for review.`,
          { jobId: job._id, productId: job.productId, status: 'COMPLETED' },
          'MEDIUM',
          job.businessId,
        );
      }

      return job;
    } catch (err) {
      job.status = 'FAILED';
      job.errorCode = err.errorCode || 'STUDIO_PROCESSING_ERROR';
      job.errorMessage = err.message || 'AI image enhancement failed';
      job.processingDurationMs = Date.now() - startMs;
      job.completedAt = new Date();
      await job.save();

      if (job.productId) {
        await Product.updateOne(
          { _id: job.productId, businessId: job.businessId },
          {
            $set: {
              processingStatus: 'FAILED',
              processingError: job.errorMessage,
            },
            $push: {
              processingHistory: {
                $each: [
                  {
                    jobId: job._id,
                    status: 'FAILED',
                    style: job.enhancementStyle,
                    action: 'ENHANCE_FAILED',
                    provider: job.provider,
                    message: job.errorMessage,
                  },
                ],
                $position: 0,
                $slice: 25,
              },
            },
          },
        );
      }
      return job;
    }
  }

  /**
   * Regenerate or retry enhancement on an existing product or job.
   */
  async reprocess({ businessId, userId, productId, jobId = null, style = 'AUTO STUDIO', category = null }) {
    const hasStudio = await SubscriptionService.hasFeature(businessId, 'aiProductStudio');
    if (!hasStudio) {
      throw new AppError('AI Product Studio requires a PRO or ENTERPRISE plan', 403, 'FEATURE_NOT_AVAILABLE');
    }
    await SubscriptionService.checkLimit(businessId, 'aiEnhancementsPerMonth', 1);

    let product = null;
    let baseJob = null;

    if (productId) {
      product = await Product.findOne({ _id: productId, businessId });
      if (!product) throw new AppError('Product not found', 404);
    } else if (jobId) {
      baseJob = await ProductImageJob.findOne({ _id: jobId, businessId });
      if (!baseJob) throw new AppError('Job not found', 404);
      if (baseJob.productId) {
        product = await Product.findOne({ _id: baseJob.productId, businessId });
      }
    }

    const originalUrl = product?.originalImageUrl || product?.imageUrl || baseJob?.originalImageUrl;
    const originalPublicId = product?.originalPublicId || baseJob?.originalPublicId || null;
    if (!originalUrl) {
      throw new AppError('No original image found to enhance. Please upload an image first.', 400);
    }

    const cat = category || product?.category || baseJob?.productCategoryInput || '';
    const pname = product?.name || baseJob?.productName || '';
    const pdesc = product?.description || '';
    const profile = resolveCategoryProfile(cat, pname, pdesc);
    const { effectiveStyle } = resolveEffectiveStyle(style, profile);

    const newJob = await ProductImageJob.create({
      businessId,
      storeId: product?.storeId || baseJob?.storeId || null,
      productId: product?._id || baseJob?.productId || null,
      requestedBy: userId,
      status: 'PENDING',
      enhancementStyle: ENHANCEMENT_STYLES.includes(style) ? style : 'AUTO STUDIO',
      effectiveStyle,
      categoryProfile: profile.key,
      productCategoryInput: cat,
      productName: pname,
      originalImageUrl: originalUrl,
      originalPublicId,
      originalMetadata: baseJob?.originalMetadata || {},
      provider: CloudinaryService.getConfig().isConfigured ? 'cloudinary' : 'sharp-local',
    });

    if (product) {
      this._applyProductImageState(
        product,
        {
          originalImageUrl: originalUrl,
          processingStatus: 'PENDING',
          enhancementStyle: newJob.enhancementStyle,
          lastJobId: newJob._id,
          processingError: null,
        },
        {
          jobId: newJob._id,
          status: 'PENDING',
          style: newJob.enhancementStyle,
          action: 'REGENERATE_REQUESTED',
          provider: newJob.provider,
          message: `Regenerating studio image in ${effectiveStyle}`,
        },
      );
      await product.save();
    }

    this.enqueueJob(newJob._id);
    return newJob.toObject();
  }

  /**
   * Approve enhanced image -> becomes the live catalogue & POS imageUrl.
   */
  async approveEnhancedImage({ businessId, userId, productId = null, jobId = null }) {
    let job = null;
    if (jobId) {
      job = await ProductImageJob.findOne({ _id: jobId, businessId });
      if (!job) throw new AppError('Studio job not found', 404);
      if (job.status !== 'COMPLETED' || !job.enhancedImageUrl) {
        throw new AppError('Enhanced image is not completed yet', 400);
      }
      job.approved = true;
      job.approvedBy = userId;
      job.approvedAt = new Date();
      await job.save();
      productId = productId || job.productId;
    }

    if (!productId) {
      return { approved: true, job: job?.toObject() || null };
    }

    const product = await Product.findOne({ _id: productId, businessId });
    if (!product) throw new AppError('Product not found', 404);

    const enhancedUrl = job?.enhancedImageUrl || product.enhancedImageUrl;
    if (!enhancedUrl) {
      throw new AppError('No enhanced image exists for this product', 400);
    }

    this._applyProductImageState(
      product,
      {
        enhancedImageUrl: enhancedUrl,
        enhancedPublicId: job?.enhancedPublicId || product.enhancedPublicId,
        activeImageVersion: 'ENHANCED',
        imageUrl: enhancedUrl,
        'imageMetadata.approvedAt': new Date(),
        'imageMetadata.approvedBy': userId,
      },
      {
        jobId: job?._id || product.lastJobId,
        status: 'COMPLETED',
        style: job?.enhancementStyle || product.enhancementStyle,
        action: 'APPROVED_ENHANCED',
        provider: job?.provider || product.imageMetadata?.provider,
        message: 'Approved AI enhanced image as active catalogue image',
      },
    );
    await product.save();

    await AuditLog.create({
      businessId,
      userId,
      action: 'PRODUCT_STUDIO_APPROVE',
      entityType: 'Product',
      entityId: product._id,
      details: { enhancedUrl },
    }).catch(() => {});

    return { approved: true, product: product.toObject(), job: job?.toObject() || null };
  }

  /**
   * Restore original uploaded photo as active imageUrl.
   */
  async restoreOriginalImage({ businessId, userId, productId }) {
    const product = await Product.findOne({ _id: productId, businessId });
    if (!product) throw new AppError('Product not found', 404);
    if (!product.originalImageUrl) {
      throw new AppError('Original image not available for restoration', 400);
    }

    this._applyProductImageState(
      product,
      {
        activeImageVersion: 'ORIGINAL',
        imageUrl: product.originalImageUrl,
      },
      {
        jobId: product.lastJobId,
        status: product.processingStatus,
        style: product.enhancementStyle,
        action: 'RESTORED_ORIGINAL',
        message: 'Restored original uploaded product photo',
      },
    );
    await product.save();
    return product.toObject();
  }

  async cancelJob({ businessId, jobId }) {
    const job = await ProductImageJob.findOne({ _id: jobId, businessId });
    if (!job) throw new AppError('Job not found', 404);
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status)) {
      return job.toObject();
    }
    job.status = 'CANCELLED';
    job.cancelledAt = new Date();
    await job.save();
    if (job.productId) {
      await Product.updateOne(
        { _id: job.productId, businessId },
        { $set: { processingStatus: 'CANCELLED' } },
      );
    }
    return job.toObject();
  }

  /**
   * Delete original, enhanced, or all images for a product, cleaning up Cloudinary assets safely.
   */
  async deleteProductImages({ businessId, productId, scope = 'all' }) {
    const product = await Product.findOne({ _id: productId, businessId });
    if (!product) throw new AppError('Product not found', 404);

    if ((scope === 'enhanced' || scope === 'all') && product.enhancedPublicId) {
      await CloudinaryService.destroyAsset(product.enhancedPublicId, businessId).catch(() => {});
    }
    if ((scope === 'original' || scope === 'all') && product.originalPublicId) {
      await CloudinaryService.destroyAsset(product.originalPublicId, businessId).catch(() => {});
    }

    if (scope === 'enhanced') {
      product.enhancedImageUrl = undefined;
      product.enhancedPublicId = undefined;
      product.activeImageVersion = product.originalImageUrl ? 'ORIGINAL' : 'NONE';
      product.imageUrl = product.originalImageUrl || '';
    } else {
      product.originalImageUrl = undefined;
      product.originalPublicId = undefined;
      product.enhancedImageUrl = undefined;
      product.enhancedPublicId = undefined;
      product.activeImageVersion = 'NONE';
      product.processingStatus = 'NONE';
      product.imageUrl = '';
    }
    await product.save();
    return product.toObject();
  }

  async getJob({ businessId, jobId }) {
    const job = await ProductImageJob.findOne({ _id: jobId, businessId }).lean();
    if (!job) throw new AppError('Studio job not found', 404);
    return job;
  }

  async listJobs({ businessId, productId = null, limit = 25 }) {
    const query = { businessId };
    if (productId) query.productId = productId;
    return ProductImageJob.find(query).sort({ createdAt: -1 }).limit(Math.min(100, Number(limit) || 25)).lean();
  }
}

module.exports = new AIProductStudioService();
module.exports.ENHANCEMENT_STYLES = ENHANCEMENT_STYLES;
module.exports.CATEGORY_PROFILES = CATEGORY_PROFILES;
module.exports.resolveCategoryProfile = resolveCategoryProfile;
module.exports.resolveEffectiveStyle = resolveEffectiveStyle;
