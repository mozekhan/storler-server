// src/services/unifiedDocumentRenderer.js
// Single reusable PDFKit rendering engine powering BOTH Product Catalogues and Quotations.
// Faithfully applies every property of the validated designConfiguration & brandingSnapshot
// across every page, including dynamic page size/orientation, brand colours, typography,
// repeating table headers, cover/closing pages, QR codes, watermarks, and pagination.

const QRCode = require('qrcode');
const {
  PAGE_SIZES,
  FONT_FAMILIES,
  sanitizeDesignConfig,
  pickReadableTextColor,
} = require('../config/documentDesignSchema');
const {
  formatMoney,
  loadPdfImageBuffer,
  renderPdfToBuffer,
} = require('../utils/documentPdfHelpers');

function getFonts(typography = {}) {
  const headingFam =
    FONT_FAMILIES[typography.headingFont] ||
    FONT_FAMILIES[typography.fontFamily] ||
    FONT_FAMILIES.MODERN_SANS;
  const bodyFam =
    FONT_FAMILIES[typography.bodyFont] ||
    FONT_FAMILIES[typography.fontFamily] ||
    FONT_FAMILIES.MODERN_SANS;
  return {
    headingBold: headingFam.pdfBold,
    headingRegular: headingFam.pdfRegular,
    bodyRegular: bodyFam.pdfRegular,
    bodyBold: bodyFam.pdfBold,
    bodyItalic: bodyFam.pdfItalic,
  };
}

function getPageDimensions(pageCfg = {}) {
  const base = PAGE_SIZES[pageCfg.size] || PAGE_SIZES.A4;
  if (pageCfg.orientation === 'LANDSCAPE') {
    return [base.height, base.width];
  }
  return [base.width, base.height];
}

function getSafeMargins(pageCfg = {}) {
  return {
    top: Math.max(24, Number(pageCfg.marginTop) || 36),
    bottom: Math.max(38, Number(pageCfg.marginBottom) || 44),
    left: Math.max(24, Number(pageCfg.marginLeft) || 36),
    right: Math.max(24, Number(pageCfg.marginRight) || 36),
  };
}

/**
 * Temporarily zero PDFKit's bottom margin while drawing fixed-position overlays
 * (footers, watermarks, cover footers) so doc.text() NEVER triggers accidental auto-pagination.
 */
function withNoAutoBreak(doc, fn) {
  const savedBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  try {
    return fn();
  } finally {
    doc.page.margins.bottom = savedBottom;
  }
}

function paintPageBackdrop(doc, design) {
  const { colors, layout, sections } = design;
  const w = doc.page.width;
  const h = doc.page.height;

  if (colors.background && colors.background.toUpperCase() !== '#FFFFFF') {
    doc.save();
    doc.rect(0, 0, w, h).fill(colors.background);
    doc.restore();
  }

  if (layout.backgroundPattern === 'TOP_STRIPE') {
    doc.save();
    doc.rect(0, 0, w, 6).fill(colors.primary);
    doc.restore();
  } else if (layout.backgroundPattern === 'DIAGONAL_ACCENT') {
    doc.save();
    doc
      .moveTo(w - 110, 0)
      .lineTo(w, 0)
      .lineTo(w, 110)
      .closePath()
      .fillOpacity(0.08)
      .fill(colors.accent);
    doc.restore();
  } else if (layout.backgroundPattern === 'SUBTLE_GRID') {
    doc.save();
    doc.strokeColor(colors.border).strokeOpacity(0.28).lineWidth(0.35);
    const step = 28;
    for (let gx = step; gx < w; gx += step) {
      doc.moveTo(gx, 0).lineTo(gx, h).stroke();
    }
    for (let gy = step; gy < h; gy += step) {
      doc.moveTo(0, gy).lineTo(w, gy).stroke();
    }
    doc.restore();
  } else if (layout.backgroundPattern === 'DOTS') {
    doc.save();
    doc.fillColor(colors.border).fillOpacity(0.38);
    const step = 24;
    for (let dx = 18; dx < w; dx += step) {
      for (let dy = 18; dy < h; dy += step) {
        doc.circle(dx, dy, 0.85).fill();
      }
    }
    doc.restore();
  }

  if (sections.watermarkText) {
    withNoAutoBreak(doc, () => {
      doc.save();
      doc.fillOpacity(0.06);
      doc.fillColor(colors.heading);
      doc.font('Helvetica-Bold').fontSize(44);
      doc.rotate(-35, { origin: [w / 2, h / 2] });
      doc.text(sections.watermarkText, w / 2 - 200, h / 2 - 22, {
        width: 400,
        align: 'center',
        lineBreak: false,
      });
      doc.restore();
    });
  }
}

function addStyledPage(doc, design) {
  doc.addPage();
  paintPageBackdrop(doc, design);
}

function drawStyledFooter(doc, design, footerLabel, branding = {}) {
  const range = doc.bufferedPageRange();
  const { colors, layout, sections } = design;
  const margins = getSafeMargins(design.page);
  const fonts = getFonts(design.typography);
  const ml = margins.left;
  const mr = margins.right;

  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const usableW = pageW - ml - mr;
    const bottomY = pageH - Math.max(22, margins.bottom - 16);

    withNoAutoBreak(doc, () => {
      doc.save();

      if (layout.footerStyle === 'BRANDED') {
        doc.rect(0, bottomY - 8, pageW, pageH - (bottomY - 8)).fill(colors.surface);
        doc.rect(0, bottomY - 8, pageW, 1.5).fill(colors.primary);
      } else {
        doc
          .strokeColor(colors.border)
          .lineWidth(0.6)
          .moveTo(ml, bottomY - 6)
          .lineTo(pageW - mr, bottomY - 6)
          .stroke();
      }

      const detailText =
        layout.footerStyle === 'DETAILED'
          ? [footerLabel, branding.branchPhone || branding.phone, branding.website]
              .filter(Boolean)
              .join('  •  ')
          : footerLabel;

      doc.font(fonts.bodyRegular).fontSize(7.6).fillColor(colors.footer);
      doc.text(detailText, ml, bottomY, {
        width: usableW - 92,
        align: 'left',
        lineBreak: false,
        ellipsis: true,
      });

      if (sections.showPageNumbers !== false) {
        doc.text(`Page ${i + 1} of ${range.count}`, pageW - mr - 86, bottomY, {
          width: 86,
          align: 'right',
          lineBreak: false,
        });
      }

      doc.restore();
    });
  }
}

async function makeQrBuffer(text) {
  if (!text) return null;
  try {
    return await QRCode.toBuffer(String(text), {
      type: 'png',
      width: 140,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
  } catch {
    return null;
  }
}

function buildSocialLine(branding = {}) {
  const s = branding.socialHandles || {};
  return [
    s.instagram ? `IG: ${s.instagram}` : '',
    s.facebook ? `FB: ${s.facebook}` : '',
    s.twitter ? `X: ${s.twitter}` : '',
    s.linkedin ? `IN: ${s.linkedin}` : '',
    s.whatsapp ? `WA: ${s.whatsapp}` : '',
  ]
    .filter(Boolean)
    .join('  •  ');
}

function drawSectionSeparator(doc, design, y, ml, usableW) {
  const sep = design.layout?.sectionSeparator || 'NONE';
  if (sep === 'NONE') return;
  doc.save();
  if (sep === 'LINE') {
    doc.strokeColor(design.colors.border).lineWidth(0.8).moveTo(ml, y).lineTo(ml + usableW, y).stroke();
  } else if (sep === 'DASHED') {
    doc
      .strokeColor(design.colors.border)
      .lineWidth(0.8)
      .dash(4, { space: 3 })
      .moveTo(ml, y)
      .lineTo(ml + usableW, y)
      .stroke()
      .undash();
  } else if (sep === 'ACCENT_BAR') {
    doc.rect(ml, y - 1, Math.min(84, usableW * 0.2), 2.5).fill(design.colors.accent);
    doc.strokeColor(design.colors.border).lineWidth(0.5).moveTo(ml + Math.min(84, usableW * 0.2) + 8, y).lineTo(ml + usableW, y).stroke();
  }
  doc.restore();
}

function drawDocumentHeader(doc, { design, branding, logoBuffer, title, subtitle, rightMeta = [] }) {
  const { colors, layout, typography } = design;
  const margins = getSafeMargins(design.page);
  const fonts = getFonts(typography);
  const pageW = doc.page.width;
  const ml = margins.left;
  const mr = margins.right;
  const usableW = pageW - ml - mr;
  const scale = typography.headingScale || 1.0;

  const isDarkHeader = ['BANNER', 'DARK_LUXURY'].includes(layout.headerStyle);
  const headerBg = layout.headerStyle === 'DARK_LUXURY' ? colors.secondary : colors.primary;
  const headerText = isDarkHeader ? pickReadableTextColor(headerBg) : colors.heading;
  const headerSub = isDarkHeader
    ? headerText === '#FFFFFF'
      ? '#E2E8F0'
      : '#334155'
    : colors.bodyText;

  const topY = layout.headerStyle === 'STRIPE' ? 22 : 18;
  const logoSize = 46;
  const logoPos = logoBuffer ? layout.logoPosition || 'LEFT' : null;

  // Compute non-overlapping horizontal columns for LEFT / CENTER / RIGHT logo positions
  let logoX = ml;
  let textX = ml;
  let textW = usableW * 0.56;
  let rightX = pageW - mr - usableW * 0.38;
  let rightW = usableW * 0.38;

  if (logoPos === 'LEFT') {
    logoX = ml;
    textX = ml + logoSize + 12;
    textW = usableW * 0.58 - logoSize - 12;
    rightW = usableW * 0.38;
    rightX = pageW - mr - rightW;
  } else if (logoPos === 'CENTER') {
    logoX = (pageW - logoSize) / 2;
    textX = ml;
    textW = (usableW - logoSize - 24) * 0.52;
    rightW = (usableW - logoSize - 24) * 0.48;
    rightX = pageW - mr - rightW;
  } else if (logoPos === 'RIGHT') {
    logoX = pageW - mr - logoSize;
    textX = ml;
    textW = usableW * 0.50;
    rightW = usableW * 0.44 - logoSize - 10;
    rightX = logoX - 10 - rightW;
  }

  const bizName = branding.tradingName || branding.name || 'Storler Enterprise';
  const branchLabel = branding.branchName
    ? `Branch: ${branding.branchName}${branding.branchCode ? ` (${branding.branchCode})` : ''}`
    : '';
  const contactLine = [
    branding.branchPhone || branding.phone,
    branding.branchEmail || branding.email,
    branding.website,
  ]
    .filter(Boolean)
    .join(' • ');
  const regLine =
    design.content.showRegistrationDetails !== false
      ? [
          branding.registrationNumber ? `RC: ${branding.registrationNumber}` : '',
          branding.taxId ? `TIN: ${branding.taxId}` : '',
        ]
          .filter(Boolean)
          .join(' • ')
      : '';
  const addrLine = branding.branchAddress || branding.address || '';
  const contactBlock = [addrLine, contactLine, regLine].filter(Boolean).join('\n');

  // Measure left and right block heights first so the header never clips or overflows
  doc.font(fonts.headingBold).fontSize(13.5 * scale);
  let leftNeeded = doc.heightOfString(bizName, { width: textW }) + 3;
  if (branchLabel) leftNeeded += 12;
  if (design.content.showSlogan && branding.slogan) leftNeeded += 11;
  if (design.content.showContactDetails !== false && contactBlock) {
    doc.font(fonts.bodyRegular).fontSize(7.5);
    leftNeeded += Math.min(44, doc.heightOfString(contactBlock, { width: textW }) + 4);
  }

  doc.font(fonts.headingBold).fontSize(16.5 * scale);
  let rightNeeded = doc.heightOfString(title, { width: rightW }) + 4;
  if (subtitle) rightNeeded += 14;
  rightNeeded += rightMeta.filter(Boolean).length * 11;

  const contentMaxH = Math.max(leftNeeded, rightNeeded, logoBuffer ? logoSize : 0);
  const headerH = Math.max(isDarkHeader ? 104 : 88, topY + contentMaxH + 14);

  if (isDarkHeader) {
    doc.rect(0, 0, pageW, headerH).fill(headerBg);
    if (layout.headerStyle === 'DARK_LUXURY') {
      doc.rect(0, headerH - 4, pageW, 4).fill(colors.accent);
    }
  } else if (layout.headerStyle === 'STRIPE') {
    doc.rect(0, 0, pageW, 10).fill(colors.primary);
    doc.rect(0, 10, pageW, 3).fill(colors.accent);
  } else if (layout.headerStyle === 'SPLIT') {
    const splitAt = logoPos === 'RIGHT' ? textX + textW + 8 : pageW * 0.56;
    doc.rect(0, 0, splitAt, headerH).fill(colors.surface);
    doc.rect(splitAt, 0, pageW - splitAt, headerH).fill(colors.primary);
  }

  if (logoBuffer) {
    try {
      doc.image(logoBuffer, logoX, topY, { fit: [logoSize, logoSize], align: 'center', valign: 'center' });
    } catch {}
  }

  const leftFg = layout.headerStyle === 'SPLIT' ? colors.heading : headerText;
  const leftSub = layout.headerStyle === 'SPLIT' ? colors.bodyText : headerSub;

  doc
    .fillColor(leftFg)
    .font(fonts.headingBold)
    .fontSize(13.5 * scale)
    .text(bizName, textX, topY, { width: textW, lineBreak: false, ellipsis: true });

  let infoY = topY + 17 * scale;
  if (branchLabel) {
    doc
      .fillColor(layout.headerStyle === 'SPLIT' ? colors.primary : headerText)
      .font(fonts.bodyBold)
      .fontSize(8.3)
      .text(branchLabel, textX, infoY, { width: textW, lineBreak: false, ellipsis: true });
    infoY += 12;
  }
  if (design.content.showSlogan && branding.slogan) {
    doc
      .fillColor(leftSub)
      .font(fonts.bodyItalic)
      .fontSize(7.8)
      .text(branding.slogan, textX, infoY, { width: textW, lineBreak: false, ellipsis: true });
    infoY += 11;
  }
  if (design.content.showContactDetails !== false && contactBlock) {
    doc
      .fillColor(leftSub)
      .font(fonts.bodyRegular)
      .fontSize(7.5)
      .text(contactBlock, textX, infoY, {
        width: textW,
        height: 44,
        ellipsis: true,
      });
  }

  const rightTitleColor =
    layout.headerStyle === 'SPLIT' ? pickReadableTextColor(colors.primary) : headerText;
  const rightSubColor =
    layout.headerStyle === 'SPLIT'
      ? rightTitleColor === '#FFFFFF'
        ? '#E2E8F0'
        : '#334155'
      : headerSub;

  doc
    .fillColor(rightTitleColor)
    .font(fonts.headingBold)
    .fontSize(16.5 * scale)
    .text(title, rightX, topY, { width: rightW, align: 'right', lineBreak: false, ellipsis: true });

  let ry = topY + 21 * scale;
  if (subtitle) {
    doc
      .fillColor(rightSubColor)
      .font(fonts.bodyBold)
      .fontSize(9.2)
      .text(subtitle, rightX, ry, { width: rightW, align: 'right', lineBreak: false, ellipsis: true });
    ry += 14;
  }
  for (const line of rightMeta) {
    if (!line) continue;
    doc
      .fillColor(rightSubColor)
      .font(fonts.bodyRegular)
      .fontSize(7.9)
      .text(line, rightX, ry, { width: rightW, align: 'right', lineBreak: false, ellipsis: true });
    ry += 11;
  }

  if (!isDarkHeader && layout.headerStyle !== 'SPLIT') {
    doc
      .strokeColor(colors.border)
      .lineWidth(1)
      .moveTo(ml, headerH + 2)
      .lineTo(pageW - mr, headerH + 2)
      .stroke();
  }

  return headerH + 14;
}

/**
 * Compact branded running header for Product Catalogue content pages.
 */
function drawCatalogueRunningHeader(doc, { design, branding, logoBuffer, title, catalogueNumber }) {
  const { colors, typography } = design;
  const margins = getSafeMargins(design.page);
  const fonts = getFonts(typography);
  const pageW = doc.page.width;
  const ml = margins.left;
  const mr = margins.right;
  const usableW = pageW - ml - mr;
  const topY = Math.max(16, margins.top - 16);

  let leftX = ml;
  if (logoBuffer) {
    try {
      doc.image(logoBuffer, ml, topY - 2, { fit: [20, 20], align: 'center', valign: 'center' });
      leftX = ml + 26;
    } catch {}
  }

  const bizLabel = [
    branding.tradingName || branding.name || 'Storler Enterprise',
    branding.branchName ? `• ${branding.branchName}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  doc
    .fillColor(colors.heading)
    .font(fonts.headingBold)
    .fontSize(8.8)
    .text(bizLabel, leftX, topY + 3, {
      width: usableW * 0.56 - (leftX - ml),
      lineBreak: false,
      ellipsis: true,
    });

  const rightLabel = [title || 'Product Catalogue', catalogueNumber || ''].filter(Boolean).join(' • ');
  doc
    .fillColor(colors.footer)
    .font(fonts.bodyRegular)
    .fontSize(8)
    .text(rightLabel, ml + usableW * 0.56, topY + 4, {
      width: usableW * 0.44,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });

  const ruleY = topY + 22;
  doc.strokeColor(colors.border).lineWidth(0.6).moveTo(ml, ruleY).lineTo(pageW - mr, ruleY).stroke();
  doc.rect(ml, ruleY - 0.5, 42, 1.8).fill(colors.primary);

  return ruleY + 12;
}

class UnifiedDocumentRenderer {
  /**
   * Renders a full multi-page Product Catalogue PDF using the shared design engine.
   */
  async renderCataloguePdf({ catalogue, designConfiguration, brandingSnapshot, publicShareUrl = null }) {
    const design = sanitizeDesignConfig(designConfiguration || catalogue.designConfiguration || {});
    const branding = brandingSnapshot || catalogue.brandingSnapshot || catalogue.businessProfileSnapshot || {};
    const items = catalogue.itemsSnapshot || [];
    const opts = {
      ...(catalogue.options || {}),
      ...(design.content || {}),
    };
    const fonts = getFonts(design.typography);
    const { colors, layout, page, sections, typography } = design;
    const margins = getSafeMargins(page);

    const logoBuffer = await loadPdfImageBuffer(branding.logoUrl, 180);
    const qrBuffer = sections.showQrCode && publicShareUrl ? await makeQrBuffer(publicShareUrl) : null;

    const imageMap = new Map();
    if (opts.showImages !== false) {
      const uniqueUrls = [...new Set(items.map((i) => i.imageUrl).filter(Boolean))].slice(0, 150);
      for (let i = 0; i < uniqueUrls.length; i += 8) {
        const slice = uniqueUrls.slice(i, i + 8);
        const loaded = await Promise.all(slice.map((u) => loadPdfImageBuffer(u, 480)));
        slice.forEach((u, idx) => {
          if (loaded[idx]) imageMap.set(u, loaded[idx]);
        });
      }
    }

    const grouped = new Map();
    for (const item of items) {
      const cat = opts.groupByCategory !== false ? item.category || 'Uncategorized' : 'All Products';
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(item);
    }

    const [dimW, dimH] = getPageDimensions(page);

    return renderPdfToBuffer(
      async (doc) => {
        paintPageBackdrop(doc, design);
        const pageW = doc.page.width;
        const pageH = doc.page.height;
        const ml = margins.left;
        const mr = margins.right;
        const usableW = pageW - ml - mr;
        const bottomLimit = pageH - margins.bottom - 8;
        const scale = typography.headingScale || 1.0;

        // ===== OPTIONAL COVER PAGE =====
        if (sections.showCoverPage !== false) {
          const isMinimal = layout.headerStyle === 'MINIMAL';
          const heroBg = layout.headerStyle === 'DARK_LUXURY' ? colors.secondary : colors.primary;
          const heroText = pickReadableTextColor(heroBg);
          const heroSub = heroText === '#FFFFFF' ? '#E2E8F0' : '#334155';
          const coverFg = isMinimal ? colors.heading : heroText;
          const coverMuted = isMinimal ? colors.bodyText : heroSub;

          const topY = 40;
          const logoSize = 62;
          const logoPos = logoBuffer ? layout.logoPosition || 'LEFT' : null;
          const bizTextAlign = logoPos === 'CENTER' ? 'center' : 'left';
          const bizTextX = logoPos === 'LEFT' ? ml + logoSize + 14 : ml;
          const bizTextW =
            logoPos === 'LEFT' || logoPos === 'RIGHT' ? usableW - logoSize - 14 : usableW;
          const nameY = logoPos === 'CENTER' ? topY + logoSize + 10 : topY + 6;
          const titleY = Math.max(
            logoPos === 'CENTER' ? nameY + 46 : topY + logoSize + 18,
            122,
          );

          const titleStr = catalogue.title || 'Product Catalogue';
          const subtitleStr = catalogue.subtitle || '';
          doc.font(fonts.headingBold).fontSize(23 * scale);
          const titleH = doc.heightOfString(titleStr, { width: usableW });
          doc.font(fonts.bodyRegular).fontSize(11);
          const subtitleH = subtitleStr ? doc.heightOfString(subtitleStr, { width: usableW }) + 8 : 0;

          const minHeroH = layout.headerStyle === 'DARK_LUXURY' ? 245 : 210;
          const heroH = Math.max(minHeroH, titleY + titleH + subtitleH + 24);

          if (isMinimal) {
            doc.rect(0, 0, pageW, 10).fill(colors.primary);
            doc.rect(0, 10, pageW, 3).fill(colors.accent);
          } else {
            doc.rect(0, 0, pageW, heroH).fill(heroBg);
            doc.rect(0, heroH - 5, pageW, 5).fill(colors.accent);
          }

          if (logoBuffer) {
            try {
              let lx = ml;
              if (logoPos === 'CENTER') lx = (pageW - logoSize) / 2;
              else if (logoPos === 'RIGHT') lx = pageW - mr - logoSize;
              doc.image(logoBuffer, lx, topY, { fit: [logoSize, logoSize], align: 'center', valign: 'center' });
            } catch {}
          }

          doc
            .fillColor(coverFg)
            .font(fonts.headingBold)
            .fontSize(15 * scale)
            .text(branding.tradingName || branding.name || 'Storler Enterprise', bizTextX, nameY, {
              width: bizTextW,
              align: bizTextAlign,
              lineBreak: false,
              ellipsis: true,
            });

          let subCursor = nameY + 20;
          if (branding.branchName) {
            doc
              .fillColor(coverMuted)
              .font(fonts.bodyBold)
              .fontSize(9)
              .text(
                `Branch: ${branding.branchName}${branding.branchCode ? ` (${branding.branchCode})` : ''}`,
                bizTextX,
                subCursor,
                { width: bizTextW, align: bizTextAlign, lineBreak: false, ellipsis: true },
              );
            subCursor += 14;
          }

          if (branding.slogan && opts.showSlogan !== false) {
            doc
              .fillColor(coverMuted)
              .font(fonts.bodyItalic)
              .fontSize(9.2)
              .text(branding.slogan, bizTextX, subCursor, {
                width: bizTextW,
                align: bizTextAlign,
                lineBreak: false,
                ellipsis: true,
              });
          }

          doc
            .fillColor(coverFg)
            .font(fonts.headingBold)
            .fontSize(23 * scale)
            .text(titleStr, ml, titleY, {
              width: usableW,
              align: bizTextAlign,
            });

          if (subtitleStr) {
            doc
              .fillColor(coverMuted)
              .font(fonts.bodyRegular)
              .fontSize(11)
              .text(subtitleStr, ml, titleY + titleH + 6, {
                width: usableW,
                align: bizTextAlign,
              });
          }

          let y = heroH + 22;

          // Business intro / overview card
          const overviewTextW = usableW - (qrBuffer ? 114 : 32);
          const hasDesc = Boolean(branding.description && sections.showBusinessIntro !== false);
          const overviewH = hasDesc ? 116 : 92;

          doc
            .roundedRect(ml, y, usableW, overviewH, layout.borderRadius)
            .fillAndStroke(colors.surface, colors.border);
          doc
            .fillColor(colors.heading)
            .font(fonts.headingBold)
            .fontSize(11 * scale)
            .text('Catalogue Overview', ml + 16, y + 13, { width: overviewTextW, lineBreak: false });

          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(typography.baseFontSize);
          doc.text(
            `Reference: ${catalogue.catalogueNumber || 'DRAFT'}  •  Version ${catalogue.documentVersion || 1}`,
            ml + 16,
            y + 32,
            { width: overviewTextW, lineBreak: false, ellipsis: true },
          );
          doc.text(
            `Products Featured: ${items.length} items across ${grouped.size} ${grouped.size === 1 ? 'category' : 'categories'}`,
            ml + 16,
            y + 48,
            { width: overviewTextW, lineBreak: false, ellipsis: true },
          );
          doc.text(
            `Currency: ${catalogue.currency || branding.currency || 'NGN'}  •  Published: ${new Date().toLocaleDateString('en-GB')}`,
            ml + 16,
            y + 64,
            { width: overviewTextW, lineBreak: false, ellipsis: true },
          );
          if (hasDesc) {
            doc.text(branding.description, ml + 16, y + 81, {
              width: overviewTextW,
              height: 26,
              ellipsis: true,
            });
          }
          if (qrBuffer) {
            try {
              doc.image(qrBuffer, ml + usableW - 88, y + Math.round((overviewH - 74) / 2), { fit: [74, 74] });
            } catch {}
          }

          y += overviewH + 18;

          const coverFooterTop = bottomLimit - 34;

          if (sections.showTableOfContents !== false && grouped.size > 0 && y < coverFooterTop - 36) {
            doc
              .fillColor(colors.heading)
              .font(fonts.headingBold)
              .fontSize(11.5 * scale)
              .text('Categories Included', ml, y, { width: usableW, lineBreak: false });
            y += 20;
            for (const [catName, catItems] of grouped.entries()) {
              if (y + 26 > coverFooterTop - 8) break;
              doc.roundedRect(ml, y, usableW, 24, Math.min(4, layout.borderRadius)).fill(colors.surface);
              doc
                .fillColor(colors.heading)
                .font(fonts.bodyBold)
                .fontSize(9)
                .text(catName, ml + 12, y + 7, { width: usableW - 110, lineBreak: false, ellipsis: true });
              doc
                .fillColor(colors.primary)
                .font(fonts.bodyBold)
                .fontSize(9)
                .text(`${catItems.length} ${catItems.length === 1 ? 'item' : 'items'}`, ml + usableW - 96, y + 7, {
                  width: 84,
                  align: 'right',
                  lineBreak: false,
                });
              y += 28;
            }
          }

          if (opts.showContactDetails !== false) {
            const contactFooter = [
              branding.branchAddress || branding.address,
              branding.branchPhone || branding.phone,
              branding.branchEmail || branding.email,
              branding.website,
              opts.showRegistrationDetails !== false && branding.registrationNumber
                ? `Reg: ${branding.registrationNumber}`
                : '',
              opts.showRegistrationDetails !== false && branding.taxId ? `TIN: ${branding.taxId}` : '',
            ]
              .filter(Boolean)
              .join('  |  ');
            const socialFooter = buildSocialLine(branding);
            const fullCoverContact = [contactFooter, socialFooter].filter(Boolean).join('\n');
            if (fullCoverContact) {
              withNoAutoBreak(doc, () => {
                doc
                  .fillColor(colors.footer)
                  .font(fonts.bodyRegular)
                  .fontSize(7.8)
                  .text(fullCoverContact, ml, coverFooterTop, {
                    width: usableW,
                    height: 26,
                    align: 'center',
                    ellipsis: true,
                  });
              });
            }
          }

          if (items.length > 0) {
            addStyledPage(doc, design);
          }
        }

        // ===== PRODUCT CONTENT PAGES =====
        let y;
        if (sections.showCoverPage === false) {
          y = drawDocumentHeader(doc, {
            design,
            branding,
            logoBuffer,
            title: catalogue.title || 'PRODUCT CATALOGUE',
            subtitle: catalogue.subtitle || catalogue.catalogueNumber || '',
            rightMeta: [
              `Items: ${items.length}`,
              `Currency: ${catalogue.currency || branding.currency || 'NGN'}`,
            ],
          });
        } else if (items.length > 0) {
          y = drawCatalogueRunningHeader(doc, {
            design,
            branding,
            logoBuffer,
            title: catalogue.title,
            catalogueNumber: catalogue.catalogueNumber,
          });
        } else {
          y = margins.top;
        }

        const startNewProductPage = () => {
          addStyledPage(doc, design);
          return drawCatalogueRunningHeader(doc, {
            design,
            branding,
            logoBuffer,
            title: catalogue.title,
            catalogueNumber: catalogue.catalogueNumber,
          });
        };

        const currency = catalogue.currency || branding.currency || 'NGN';
        const isTableLayout = layout.type === 'TABLE';
        const cols = isTableLayout
          ? 1
          : layout.type === 'THREE_COLUMN' || layout.columns === 3
            ? 3
            : layout.type === 'SINGLE_COLUMN' || layout.type === 'LIST' || layout.columns === 1
              ? 1
              : 2;

        const drawTableHeader = (topY) => {
          const thText = pickReadableTextColor(colors.tableHeader);
          doc.rect(ml, topY, usableW, 24).fill(colors.tableHeader);
          doc.fillColor(thText).font(fonts.bodyBold).fontSize(8.2);
          doc.text('Product', ml + 8, topY + 8, { width: usableW * 0.39, lineBreak: false });
          if (opts.showSku !== false) {
            doc.text('SKU', ml + usableW * 0.41, topY + 8, { width: usableW * 0.16, lineBreak: false });
          }
          doc.text('Unit', ml + usableW * 0.58, topY + 8, { width: usableW * 0.10, lineBreak: false });
          if (opts.showStockQty) {
            doc.text('Stock', ml + usableW * 0.69, topY + 8, { width: usableW * 0.09, align: 'right', lineBreak: false });
          }
          if (opts.showPrices !== false) {
            doc.text('Price', ml + usableW * 0.79, topY + 8, { width: usableW * 0.20, align: 'right', lineBreak: false });
          }
          return topY + 26;
        };

        let catIndex = 0;
        for (const [catName, catItems] of grouped.entries()) {
          const minNeededForCat = isTableLayout ? 105 : 140;
          if (y + minNeededForCat > bottomLimit) {
            y = startNewProductPage();
          } else if (catIndex > 0) {
            drawSectionSeparator(doc, design, y - 4, ml, usableW);
          }
          catIndex += 1;

          if (sections.showCategorySections !== false) {
            const catFg = pickReadableTextColor(colors.primary);
            doc.roundedRect(ml, y, usableW, 26, Math.min(6, layout.borderRadius)).fill(colors.primary);
            doc
              .fillColor(catFg)
              .font(fonts.headingBold)
              .fontSize(10.5 * scale)
              .text(`${catName} (${catItems.length})`, ml + 12, y + 7, {
                width: usableW - 24,
                lineBreak: false,
                ellipsis: true,
              });
            y += 34;
          }

          if (isTableLayout) {
            y = drawTableHeader(y);
            catItems.forEach((item, idx) => {
              const rowH = 38;
              if (y + rowH > bottomLimit) {
                y = drawTableHeader(startNewProductPage());
              }
              if (idx % 2 === 1) {
                doc.rect(ml, y, usableW, rowH).fill(colors.tableRowAlt);
              }
              if (layout.showBorders !== false) {
                doc.rect(ml, y, usableW, rowH).strokeColor(colors.border).lineWidth(0.5).stroke();
              }

              const imgBuf = opts.showImages !== false ? imageMap.get(item.imageUrl) : null;
              if (imgBuf) {
                try {
                  doc.image(imgBuf, ml + 6, y + 5, { fit: [28, 28], align: 'center', valign: 'center' });
                } catch {}
              }
              const nameX = imgBuf ? ml + 40 : ml + 8;
              const nameW = usableW * 0.39 - (imgBuf ? 34 : 0);
              doc
                .fillColor(colors.heading)
                .font(fonts.bodyBold)
                .fontSize(8.6)
                .text(item.name || 'Product', nameX, y + 7, { width: nameW, lineBreak: false, ellipsis: true });
              if (item.brand && opts.showBrand !== false) {
                doc
                  .fillColor(colors.bodyText)
                  .font(fonts.bodyRegular)
                  .fontSize(7.4)
                  .text(item.brand, nameX, y + 21, { width: nameW, lineBreak: false, ellipsis: true });
              }
              if (opts.showSku !== false) {
                doc
                  .fillColor(colors.bodyText)
                  .font(fonts.bodyRegular)
                  .fontSize(8)
                  .text(item.sku || '—', ml + usableW * 0.41, y + 14, {
                    width: usableW * 0.16,
                    lineBreak: false,
                    ellipsis: true,
                  });
              }
              doc
                .fillColor(colors.bodyText)
                .font(fonts.bodyRegular)
                .fontSize(8)
                .text(item.unitOfMeasure || 'each', ml + usableW * 0.58, y + 14, {
                  width: usableW * 0.10,
                  lineBreak: false,
                  ellipsis: true,
                });
              if (opts.showStockQty) {
                doc
                  .fillColor(colors.bodyText)
                  .font(fonts.bodyRegular)
                  .fontSize(8)
                  .text(String(item.stockQty ?? 0), ml + usableW * 0.69, y + 14, {
                    width: usableW * 0.09,
                    align: 'right',
                    lineBreak: false,
                  });
              }
              if (opts.showPrices !== false) {
                doc
                  .fillColor(colors.priceHighlight)
                  .font(fonts.bodyBold)
                  .fontSize(8.8)
                  .text(formatMoney(item.unitPrice, currency), ml + usableW * 0.79, y + 13, {
                    width: usableW * 0.20,
                    align: 'right',
                    lineBreak: false,
                  });
              }
              y += rowH;
            });
            y += 14;
          } else {
            const gap = 12;
            const cardW = (usableW - gap * (cols - 1)) / cols;
            const verticalCard =
              cols === 3 || layout.cardStyle === 'IMAGE_TOP' || layout.cardStyle === 'IMAGE_ONLY';
            const cardH =
              cols === 1
                ? layout.cardStyle === 'SHOWCASE'
                  ? 162
                  : opts.showImages === false
                    ? 104
                    : 122
                : cols === 3
                  ? layout.cardStyle === 'COMPACT'
                    ? 182
                    : 204
                  : verticalCard
                    ? 212
                    : opts.showImages === false
                      ? 126
                      : 146;

            for (let idx = 0; idx < catItems.length; idx += cols) {
              if (y + cardH > bottomLimit) {
                y = startNewProductPage();
              }
              for (let c = 0; c < cols; c++) {
                const item = catItems[idx + c];
                if (!item) break;
                const cx = ml + c * (cardW + gap);

                if (layout.showShadows) {
                  doc.save();
                  doc
                    .roundedRect(cx + 2, y + 2.5, cardW, cardH, layout.borderRadius)
                    .fillOpacity(0.08)
                    .fill('#0F172A');
                  doc.restore();
                }

                if (layout.showBorders !== false) {
                  doc
                    .roundedRect(cx, y, cardW, cardH, layout.borderRadius)
                    .fillAndStroke(colors.surface, colors.border);
                } else {
                  doc.roundedRect(cx, y, cardW, cardH, layout.borderRadius).fill(colors.surface);
                }

                const imgBuf = opts.showImages !== false ? imageMap.get(item.imageUrl) : null;

                if (verticalCard) {
                  const imgH =
                    opts.showImages === false
                      ? 0
                      : layout.cardStyle === 'IMAGE_ONLY'
                        ? cardH - 46
                        : Math.round(cardH * 0.45);
                  if (imgH > 0) {
                    doc
                      .roundedRect(cx + 6, y + 6, cardW - 12, imgH, Math.max(2, layout.borderRadius - 2))
                      .fill(colors.background);
                    if (imgBuf) {
                      try {
                        doc.image(imgBuf, cx + 10, y + 10, {
                          fit: [cardW - 20, imgH - 8],
                          align: 'center',
                          valign: 'center',
                        });
                      } catch {}
                    }
                  }

                  let ty = y + (imgH > 0 ? imgH + 12 : 12);
                  const innerW = cardW - 20;
                  doc
                    .fillColor(colors.heading)
                    .font(fonts.headingBold)
                    .fontSize(Math.min(10.2, typography.baseFontSize))
                    .text(item.name || 'Product', cx + 10, ty, {
                      width: innerW,
                      height: 24,
                      ellipsis: true,
                    });
                  ty += 24;

                  if (layout.cardStyle !== 'IMAGE_ONLY' && (opts.showSku !== false || (item.brand && opts.showBrand !== false))) {
                    const metaStr = [
                      opts.showSku !== false ? `SKU: ${item.sku || '—'}` : '',
                      item.brand && opts.showBrand !== false ? item.brand : '',
                    ]
                      .filter(Boolean)
                      .join(' • ');
                    doc
                      .fillColor(colors.bodyText)
                      .font(fonts.bodyRegular)
                      .fontSize(7.2)
                      .text(metaStr, cx + 10, ty, { width: innerW, lineBreak: false, ellipsis: true });
                    ty += 12;
                  }

                  if (
                    layout.cardStyle !== 'IMAGE_ONLY' &&
                    opts.showDescription !== false &&
                    item.description &&
                    ty + 22 < y + cardH - 28
                  ) {
                    doc
                      .fillColor(colors.bodyText)
                      .font(fonts.bodyRegular)
                      .fontSize(7.4)
                      .text(item.description, cx + 10, ty, {
                        width: innerW,
                        height: 20,
                        ellipsis: true,
                      });
                  }

                  const footerRowY = y + cardH - 22;
                  if (opts.showPrices !== false) {
                    doc
                      .fillColor(colors.priceHighlight)
                      .font(fonts.headingBold)
                      .fontSize(10)
                      .text(formatMoney(item.unitPrice, currency), cx + 10, footerRowY, {
                        width: opts.showStockQty ? innerW * 0.62 : innerW,
                        lineBreak: false,
                        ellipsis: true,
                      });
                  }
                  if (opts.showStockQty) {
                    doc
                      .fillColor(item.inStock ? '#059669' : colors.discount)
                      .font(fonts.bodyBold)
                      .fontSize(7)
                      .text(
                        item.inStock ? `${item.stockQty} in stock` : 'Out of stock',
                        cx + 10 + innerW * 0.62,
                        footerRowY + 2,
                        { width: innerW * 0.38, align: 'right', lineBreak: false, ellipsis: true },
                      );
                  }
                } else {
                  const hasImgSlot = opts.showImages !== false;
                  const imgBox = hasImgSlot ? (cols === 1 ? Math.min(116, cardH - 22) : 84) : 0;
                  if (hasImgSlot) {
                    doc
                      .roundedRect(cx + 10, y + 11, imgBox, imgBox, Math.max(2, layout.borderRadius - 2))
                      .fill(colors.background);
                    if (imgBuf) {
                      try {
                        doc.image(imgBuf, cx + 14, y + 15, {
                          fit: [imgBox - 8, imgBox - 8],
                          align: 'center',
                          valign: 'center',
                        });
                      } catch {}
                    }
                  }

                  const infoX = hasImgSlot ? cx + imgBox + 20 : cx + 12;
                  const infoW = hasImgSlot ? cardW - imgBox - 30 : cardW - 24;
                  let ty = y + 12;

                  doc
                    .fillColor(colors.heading)
                    .font(fonts.headingBold)
                    .fontSize(Math.min(10.5, 9.8 * scale))
                    .text(item.name || 'Product', infoX, ty, {
                      width: infoW,
                      height: 24,
                      ellipsis: true,
                    });
                  ty += 24;

                  if (opts.showSku !== false || (item.brand && opts.showBrand !== false)) {
                    doc
                      .fillColor(colors.bodyText)
                      .font(fonts.bodyRegular)
                      .fontSize(7.6)
                      .text(
                        [
                          opts.showSku !== false ? `SKU: ${item.sku || '—'}` : '',
                          opts.showBrand !== false ? item.brand : '',
                        ]
                          .filter(Boolean)
                          .join(' • '),
                        infoX,
                        ty,
                        { width: infoW, lineBreak: false, ellipsis: true },
                      );
                    ty += 13;
                  }

                  const bottomBarY = y + cardH - 24;
                  if (opts.showDescription !== false && item.description && ty + 14 < bottomBarY) {
                    const descH = Math.min(cols === 1 ? 42 : 30, bottomBarY - ty - 6);
                    if (descH >= 12) {
                      doc
                        .fillColor(colors.bodyText)
                        .font(fonts.bodyRegular)
                        .fontSize(7.8)
                        .text(item.description, infoX, ty, {
                          width: infoW,
                          height: descH,
                          ellipsis: true,
                        });
                    }
                  }

                  if (opts.showPrices !== false) {
                    doc
                      .fillColor(colors.priceHighlight)
                      .font(fonts.headingBold)
                      .fontSize(10.8)
                      .text(formatMoney(item.unitPrice, currency), infoX, bottomBarY, {
                        width: opts.showStockQty ? infoW * 0.62 : infoW,
                        lineBreak: false,
                        ellipsis: true,
                      });
                  }
                  if (opts.showStockQty) {
                    doc
                      .fillColor(item.inStock ? '#059669' : colors.discount)
                      .font(fonts.bodyBold)
                      .fontSize(7.2)
                      .text(
                        item.inStock ? `In Stock (${item.stockQty})` : 'Out of Stock',
                        infoX + infoW * 0.62,
                        bottomBarY + 2,
                        { width: infoW * 0.38, align: 'right', lineBreak: false, ellipsis: true },
                      );
                  }
                }
              }
              y += cardH + 12;
            }
            y += 6;
          }
        }

        // ===== OPTIONAL CLOSING / TERMS PAGE =====
        if (sections.showClosingPage) {
          addStyledPage(doc, design);
          let cy = margins.top + 16;
          doc
            .fillColor(colors.primary)
            .font(fonts.headingBold)
            .fontSize(18 * scale)
            .text('Contact & Ordering Information', ml, cy, { width: usableW, lineBreak: false });
          cy += 30;

          const contactLines = [
            branding.branchName
              ? `Branch: ${branding.branchName}${branding.branchCode ? ` (${branding.branchCode})` : ''}`
              : '',
            branding.branchAddress || branding.address
              ? `Address: ${branding.branchAddress || branding.address}`
              : '',
            branding.branchPhone || branding.phone
              ? `Phone: ${branding.branchPhone || branding.phone}`
              : '',
            branding.branchEmail || branding.email
              ? `Email: ${branding.branchEmail || branding.email}`
              : '',
            branding.website ? `Website: ${branding.website}` : '',
            branding.registrationNumber ? `Registration #: ${branding.registrationNumber}` : '',
            branding.taxId ? `Tax ID (TIN): ${branding.taxId}` : '',
            buildSocialLine(branding),
          ].filter(Boolean);

          const contactBlockStr = contactLines.join('\n');
          doc.font(fonts.bodyRegular).fontSize(9.5);
          const textW = usableW - (qrBuffer ? 120 : 36);
          const blockH = Math.max(118, doc.heightOfString(contactBlockStr, { width: textW }) + 56);

          doc
            .roundedRect(ml, cy, usableW, blockH, layout.borderRadius)
            .fillAndStroke(colors.surface, colors.border);
          doc
            .fillColor(colors.heading)
            .font(fonts.headingBold)
            .fontSize(12)
            .text(branding.tradingName || branding.name || 'Storler Enterprise', ml + 18, cy + 16, {
              width: textW,
              lineBreak: false,
              ellipsis: true,
            });
          doc
            .fillColor(colors.bodyText)
            .font(fonts.bodyRegular)
            .fontSize(9.2)
            .text(contactBlockStr, ml + 18, cy + 36, { width: textW });

          if (qrBuffer) {
            try {
              doc.image(qrBuffer, ml + usableW - 92, cy + 18, { fit: [74, 74] });
              doc
                .fillColor(colors.footer)
                .font(fonts.bodyRegular)
                .fontSize(7)
                .text('Scan catalogue', ml + usableW - 96, cy + 96, {
                  width: 82,
                  align: 'center',
                  lineBreak: false,
                });
            } catch {}
          }

          if (opts.footerNote) {
            doc
              .fillColor(colors.bodyText)
              .font(fonts.bodyRegular)
              .fontSize(9)
              .text(opts.footerNote, ml, cy + blockH + 18, { width: usableW });
          }
        }

        drawStyledFooter(
          doc,
          design,
          opts.footerNote || `${branding.tradingName || branding.name || 'Storler'} • ${catalogue.title || 'Product Catalogue'}`,
          branding,
        );
      },
      { size: [dimW, dimH], margins, bufferPages: true },
    );
  }

  /**
   * Renders a full multi-page Commercial Quotation PDF using the exact same shared design engine.
   * Never alters financial calculations — renders authoritative snapshot values strictly as saved.
   */
  async renderQuotationPdf({ quotation, designConfiguration, brandingSnapshot, publicShareUrl = null }) {
    const design = sanitizeDesignConfig(designConfiguration || quotation.designSnapshot || {});
    const branding = brandingSnapshot || quotation.brandingSnapshot || quotation.businessProfileSnapshot || {};
    const cust = quotation.customerSnapshot || {};
    const terms = quotation.commercialTerms || {};
    const fonts = getFonts(design.typography);
    const { colors, layout, page, sections, typography } = design;
    const margins = getSafeMargins(page);
    const currency = quotation.currency || branding.currency || 'NGN';

    const logoBuffer = await loadPdfImageBuffer(branding.logoUrl, 160);
    const qrBuffer = sections.showQrCode && publicShareUrl ? await makeQrBuffer(publicShareUrl) : null;

    const itemImageMap = new Map();
    if (design.content.showImages) {
      const urls = [...new Set((quotation.items || []).map((i) => i.imageUrl).filter(Boolean))].slice(0, 30);
      const loaded = await Promise.all(urls.map((u) => loadPdfImageBuffer(u, 100)));
      urls.forEach((u, idx) => {
        if (loaded[idx]) itemImageMap.set(u, loaded[idx]);
      });
    }

    const [dimW, dimH] = getPageDimensions(page);

    return renderPdfToBuffer(
      async (doc) => {
        paintPageBackdrop(doc, design);
        const pageW = doc.page.width;
        const pageH = doc.page.height;
        const ml = margins.left;
        const mr = margins.right;
        const usableW = pageW - ml - mr;
        const bottomLimit = pageH - margins.bottom - 10;
        const scale = typography.headingScale || 1.0;

        // ===== OPTIONAL PROPOSAL COVER PAGE =====
        if (sections.showCoverPage) {
          const isMinimal = layout.headerStyle === 'MINIMAL';
          const heroBg = layout.headerStyle === 'DARK_LUXURY' ? colors.secondary : colors.primary;
          const heroFg = isMinimal ? colors.heading : pickReadableTextColor(heroBg);
          const heroMuted = isMinimal
            ? colors.bodyText
            : heroFg === '#FFFFFF'
              ? '#E2E8F0'
              : '#334155';

          const logoSize = 60;
          const logoPos = logoBuffer ? layout.logoPosition || 'LEFT' : null;
          const align = logoPos === 'CENTER' ? 'center' : 'left';
          const bizY = logoBuffer ? 110 : 48;
          const titleY = bizY + (branding.branchName ? 40 : 26);
          const titleStr = quotation.title || 'Commercial Quotation Proposal';

          doc.font(fonts.headingBold).fontSize(24 * scale);
          const titleH = doc.heightOfString(titleStr, { width: usableW });
          const heroH = Math.max(248, titleY + titleH + 46);

          if (isMinimal) {
            doc.rect(0, 0, pageW, 10).fill(colors.primary);
            doc.rect(0, 10, pageW, 3).fill(colors.accent);
          } else {
            doc.rect(0, 0, pageW, heroH).fill(heroBg);
            doc.rect(0, heroH - 5, pageW, 5).fill(colors.accent);
          }

          if (logoBuffer) {
            try {
              let lx = ml;
              if (logoPos === 'CENTER') lx = (pageW - logoSize) / 2;
              else if (logoPos === 'RIGHT') lx = pageW - mr - logoSize;
              doc.image(logoBuffer, lx, 38, { fit: [logoSize, logoSize], align: 'center', valign: 'center' });
            } catch {}
          }

          doc
            .fillColor(heroFg)
            .font(fonts.headingBold)
            .fontSize(14 * scale)
            .text(branding.tradingName || branding.name || 'Storler Enterprise', ml, bizY, {
              width: usableW,
              align,
              lineBreak: false,
              ellipsis: true,
            });

          if (branding.branchName) {
            doc
              .fillColor(heroMuted)
              .font(fonts.bodyBold)
              .fontSize(9.2)
              .text(
                `Branch: ${branding.branchName}${branding.branchCode ? ` (${branding.branchCode})` : ''}`,
                ml,
                bizY + 19,
                { width: usableW, align, lineBreak: false, ellipsis: true },
              );
          }

          doc
            .fillColor(heroFg)
            .font(fonts.headingBold)
            .fontSize(24 * scale)
            .text(titleStr, ml, titleY, { width: usableW, align });

          doc
            .fillColor(heroMuted)
            .font(fonts.bodyRegular)
            .fontSize(10.5)
            .text(
              `Quotation ${quotation.quotationNumber} • Revision v${quotation.revisionNumber || 1}`,
              ml,
              titleY + titleH + 10,
              { width: usableW, align, lineBreak: false },
            );

          const cardY = heroH + 30;
          doc
            .roundedRect(ml, cardY, usableW, 118, layout.borderRadius)
            .fillAndStroke(colors.surface, colors.border);
          doc
            .fillColor(colors.primary)
            .font(fonts.bodyBold)
            .fontSize(9)
            .text('PREPARED EXCLUSIVELY FOR', ml + 18, cardY + 16, { lineBreak: false });
          doc
            .fillColor(colors.heading)
            .font(fonts.headingBold)
            .fontSize(14)
            .text(cust.companyName || cust.name || 'Valued Client', ml + 18, cardY + 32, {
              width: usableW - 36,
              lineBreak: false,
              ellipsis: true,
            });
          doc
            .fillColor(colors.bodyText)
            .font(fonts.bodyRegular)
            .fontSize(9.2)
            .text(
              [cust.name && cust.companyName ? `Attn: ${cust.name}` : '', cust.email, cust.phone, cust.address]
                .filter(Boolean)
                .join(' • '),
              ml + 18,
              cardY + 54,
              { width: usableW - 36, height: 26, ellipsis: true },
            );
          doc
            .fillColor(colors.priceHighlight)
            .font(fonts.headingBold)
            .fontSize(13)
            .text(`Proposed Total: ${formatMoney(quotation.totalAmount, currency)}`, ml + 18, cardY + 86, {
              lineBreak: false,
            });

          addStyledPage(doc, design);
        }

        // ===== QUOTATION HEADER =====
        let y = drawDocumentHeader(doc, {
          design,
          branding,
          logoBuffer,
          title: 'QUOTATION',
          subtitle: `${quotation.quotationNumber} (v${quotation.revisionNumber || 1})`,
          rightMeta: [
            `Status: ${quotation.status}`,
            terms.referenceNumber ? `Ref: ${terms.referenceNumber}` : '',
          ],
        });

        // ===== CLIENT & DOCUMENT DETAILS CARDS =====
        const leftBoxW = usableW * 0.56;
        const rightBoxX = ml + usableW * 0.59;
        const rightBoxW = usableW * 0.41;

        const custLines = [cust.companyName, cust.phone, cust.email, cust.address].filter(Boolean).join('\n');
        doc.font(fonts.bodyRegular).fontSize(8.4);
        const custTextH = custLines ? doc.heightOfString(custLines, { width: leftBoxW - 24 }) : 0;

        const detailLines = [
          `Issue Date: ${new Date(quotation.issueDate || quotation.createdAt || Date.now()).toLocaleDateString('en-GB')}`,
          `Valid Until: ${new Date(quotation.expiryDate || Date.now()).toLocaleDateString('en-GB')}`,
          `Currency: ${currency}`,
          branding.branchName
            ? `Branch: ${branding.branchName}${branding.branchCode ? ` (${branding.branchCode})` : ''}`
            : '',
          design.content.showRegistrationDetails !== false && (branding.registrationNumber || branding.taxId)
            ? `Reg/TIN: ${branding.registrationNumber || branding.taxId}`
            : '',
        ].filter(Boolean);

        const cardH = Math.max(88, 42 + custTextH + 8, 28 + detailLines.length * 14 + 8);

        doc.roundedRect(ml, y, leftBoxW, cardH, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
        doc
          .fillColor(colors.primary)
          .font(fonts.bodyBold)
          .fontSize(7.8)
          .text('PREPARED FOR', ml + 12, y + 10, { lineBreak: false });
        doc
          .fillColor(colors.heading)
          .font(fonts.headingBold)
          .fontSize(10.5)
          .text(cust.name || 'Customer', ml + 12, y + 23, {
            width: leftBoxW - 24,
            lineBreak: false,
            ellipsis: true,
          });
        if (custLines) {
          doc
            .fillColor(colors.bodyText)
            .font(fonts.bodyRegular)
            .fontSize(8.3)
            .text(custLines, ml + 12, y + 38, { width: leftBoxW - 24, height: cardH - 44, ellipsis: true });
        }

        doc.roundedRect(rightBoxX, y, rightBoxW, cardH, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
        doc
          .fillColor(colors.primary)
          .font(fonts.bodyBold)
          .fontSize(7.8)
          .text('QUOTATION DETAILS', rightBoxX + 12, y + 10, { lineBreak: false });
        doc.fillColor(colors.heading).font(fonts.bodyRegular).fontSize(8.3);
        detailLines.forEach((line, idx) => {
          doc.text(line, rightBoxX + 12, y + 25 + idx * 14, {
            width: rightBoxW - 24,
            lineBreak: false,
            ellipsis: true,
          });
        });

        y += cardH + 14;

        if (quotation.title) {
          doc.font(fonts.headingBold).fontSize(11 * scale);
          const qTitleH = doc.heightOfString(quotation.title, { width: usableW });
          doc.fillColor(colors.heading).text(quotation.title, ml, y, { width: usableW });
          y += qTitleH + 10;
        }

        // ===== LINE ITEMS TABLE (rebalanced column widths so formatted currency never wraps) =====
        const colIdxW = 20;
        const colQtyW = 48;
        const colUnitW = 84;
        const colTaxW = 72;
        const colTotalW = 88;
        const colItemW = Math.max(110, usableW - colIdxW - colQtyW - colUnitW - colTaxW - colTotalW - 14);

        const colIdxX = ml + 4;
        const colItemX = colIdxX + colIdxW + 2;
        const colQtyX = colItemX + colItemW + 4;
        const colUnitX = colQtyX + colQtyW + 2;
        const colTaxX = colUnitX + colUnitW + 2;
        const colTotalX = colTaxX + colTaxW + 2;

        const drawQuoteTableHeader = (topY) => {
          const thFg = pickReadableTextColor(colors.tableHeader);
          doc.rect(ml, topY, usableW, 24).fill(colors.tableHeader);
          doc.fillColor(thFg).font(fonts.bodyBold).fontSize(8);
          doc.text('#', colIdxX, topY + 8, { width: colIdxW, lineBreak: false });
          doc.text('Item & Description', colItemX, topY + 8, { width: colItemW, lineBreak: false });
          doc.text('Qty', colQtyX, topY + 8, { width: colQtyW, align: 'right', lineBreak: false });
          doc.text('Unit Price', colUnitX, topY + 8, { width: colUnitW, align: 'right', lineBreak: false });
          doc.text('Tax', colTaxX, topY + 8, { width: colTaxW, align: 'right', lineBreak: false });
          doc.text('Line Total', colTotalX, topY + 8, { width: colTotalW - 4, align: 'right', lineBreak: false });
          return topY + 25;
        };

        y = drawQuoteTableHeader(y);

        (quotation.items || []).forEach((item, index) => {
          const thumb = design.content.showImages ? itemImageMap.get(item.imageUrl) : null;
          const itemTextX = thumb ? colItemX + 30 : colItemX;
          const itemTextW = Math.max(70, colItemW - (thumb ? 30 : 0));

          const titleLabel = `${item.name}${design.content.showSku !== false && item.sku ? ` (${item.sku})` : ''}`;
          const descStr =
            item.description && design.content.showDescription !== false ? String(item.description) : '';
          const discAmt = Number(item.lineDiscount || item.discountAmount || 0);

          doc.font(fonts.bodyBold).fontSize(8.4);
          const nameH = Math.min(24, doc.heightOfString(titleLabel, { width: itemTextW }));
          doc.font(fonts.bodyRegular).fontSize(7.4);
          const descH = descStr ? Math.min(22, doc.heightOfString(descStr, { width: itemTextW }) + 2) : 0;
          const discH = discAmt > 0 ? 11 : 0;

          const rowH = Math.max(thumb ? 36 : 26, 12 + nameH + descH + discH);

          if (y + rowH > bottomLimit - 16) {
            addStyledPage(doc, design);
            y = drawQuoteTableHeader(margins.top);
          }

          if (index % 2 === 1) {
            doc.rect(ml, y, usableW, rowH).fill(colors.tableRowAlt);
          }
          if (layout.showBorders !== false) {
            doc.rect(ml, y, usableW, rowH).strokeColor(colors.border).lineWidth(0.5).stroke();
          }

          doc
            .fillColor(colors.bodyText)
            .font(fonts.bodyRegular)
            .fontSize(8.1)
            .text(String(index + 1), colIdxX, y + 8, { width: colIdxW, lineBreak: false });

          if (thumb) {
            try {
              doc.image(thumb, colItemX, y + 5, { fit: [26, 26], align: 'center', valign: 'center' });
            } catch {}
          }

          let iy = y + 6;
          doc
            .fillColor(colors.heading)
            .font(fonts.bodyBold)
            .fontSize(8.4)
            .text(titleLabel, itemTextX, iy, { width: itemTextW, height: 24, ellipsis: true });
          iy += nameH + 1;

          if (descStr) {
            doc
              .fillColor(colors.bodyText)
              .font(fonts.bodyRegular)
              .fontSize(7.4)
              .text(descStr, itemTextX, iy, { width: itemTextW, height: 20, ellipsis: true });
            iy += descH;
          }
          if (discAmt > 0) {
            doc
              .fillColor(colors.discount)
              .font(fonts.bodyRegular)
              .fontSize(7.2)
              .text(`Discount: -${formatMoney(discAmt, currency)}`, itemTextX, iy, {
                width: itemTextW,
                lineBreak: false,
                ellipsis: true,
              });
          }

          doc
            .fillColor(colors.heading)
            .font(fonts.bodyRegular)
            .fontSize(8)
            .text(`${item.quantity} ${item.unitOfMeasure || ''}`.trim(), colQtyX, y + 8, {
              width: colQtyW,
              align: 'right',
              lineBreak: false,
              ellipsis: true,
            });
          doc.text(formatMoney(item.unitPrice, currency), colUnitX, y + 8, {
            width: colUnitW,
            align: 'right',
            lineBreak: false,
          });
          doc.text(formatMoney(item.lineTax, currency), colTaxX, y + 8, {
            width: colTaxW,
            align: 'right',
            lineBreak: false,
          });
          doc
            .fillColor(colors.heading)
            .font(fonts.bodyBold)
            .fontSize(8.3)
            .text(formatMoney(item.lineTotal, currency), colTotalX, y + 8, {
              width: colTotalW - 4,
              align: 'right',
              lineBreak: false,
            });

          y += rowH;
        });

        // ===== AUTHORITATIVE FINANCIAL SUMMARY & QR =====
        y += 14;
        const summaryRows = [
          ['Subtotal', formatMoney(quotation.subtotal, currency), colors.heading],
          [
            'Discount',
            `-${formatMoney(quotation.discountTotal, currency)}`,
            quotation.discountTotal > 0 ? colors.discount : colors.bodyText,
          ],
          ['Tax / VAT', formatMoney(quotation.taxTotal, currency), colors.heading],
        ];
        if (quotation.deliveryFee > 0) {
          summaryRows.push(['Delivery Fee', formatMoney(quotation.deliveryFee, currency), colors.heading]);
        }
        if (quotation.additionalCharges > 0) {
          summaryRows.push([
            quotation.additionalChargesLabel || 'Additional Charges',
            formatMoney(quotation.additionalCharges, currency),
            colors.heading,
          ]);
        }

        const boxH = summaryRows.length * 18 + 38;
        const rightBlockTotalH = boxH + (qrBuffer ? 84 : 0);

        if (y + rightBlockTotalH > bottomLimit) {
          addStyledPage(doc, design);
          y = margins.top;
        }

        const summaryStartPage = doc.bufferedPageRange().count;
        const sumW = Math.min(238, usableW * 0.45);
        const sumX = ml + usableW - sumW;

        doc.roundedRect(sumX, y, sumW, boxH, layout.borderRadius).fillAndStroke(colors.surface, colors.border);

        let sy = y + 10;
        for (const [label, val, valColor] of summaryRows) {
          doc
            .fillColor(colors.bodyText)
            .font(fonts.bodyRegular)
            .fontSize(8.5)
            .text(label, sumX + 12, sy, { width: sumW * 0.46, lineBreak: false, ellipsis: true });
          doc
            .fillColor(valColor)
            .font(fonts.bodyRegular)
            .fontSize(8.5)
            .text(val, sumX + sumW * 0.46, sy, { width: sumW * 0.54 - 12, align: 'right', lineBreak: false });
          sy += 18;
        }
        doc
          .strokeColor(colors.border)
          .lineWidth(0.8)
          .moveTo(sumX + 10, sy)
          .lineTo(sumX + sumW - 10, sy)
          .stroke();
        sy += 8;
        doc
          .fillColor(colors.priceHighlight)
          .font(fonts.headingBold)
          .fontSize(10.8)
          .text('Grand Total', sumX + 12, sy, { width: sumW * 0.44, lineBreak: false });
        doc.text(formatMoney(quotation.totalAmount, currency), sumX + sumW * 0.44, sy, {
          width: sumW * 0.56 - 12,
          align: 'right',
          lineBreak: false,
        });

        let rightBottomY = y + boxH;
        if (qrBuffer) {
          try {
            doc.image(qrBuffer, sumX + sumW - 68, y + boxH + 10, { fit: [64, 64] });
            doc
              .fillColor(colors.footer)
              .font(fonts.bodyRegular)
              .fontSize(7)
              .text('Scan to view online', sumX + sumW - 76, y + boxH + 76, {
                width: 76,
                align: 'center',
                lineBreak: false,
              });
            rightBottomY = y + boxH + 88;
          } catch {}
        }

        // ===== NOTES & COMMERCIAL TERMS ON LEFT (with clean page-break support) =====
        const leftColW = usableW - sumW - 18;
        let leftY = y;
        let leftBrokenToNewPage = false;

        const addLeftBlock = (heading, body) => {
          if (!body || !String(body).trim()) return;
          const cleanBody = String(body).trim();
          const activeW = leftBrokenToNewPage ? usableW : leftColW;

          doc.font(fonts.bodyRegular).fontSize(8);
          const bodyH = doc.heightOfString(cleanBody, { width: activeW });
          const blockNeeded = 14 + bodyH + 10;

          if (leftY + blockNeeded > bottomLimit) {
            addStyledPage(doc, design);
            leftY = margins.top;
            leftBrokenToNewPage = true;
          }

          const drawW = leftBrokenToNewPage ? usableW : leftColW;
          doc
            .fillColor(colors.heading)
            .font(fonts.bodyBold)
            .fontSize(8.8)
            .text(heading, ml, leftY, { width: drawW, lineBreak: false });
          doc
            .fillColor(colors.bodyText)
            .font(fonts.bodyRegular)
            .fontSize(8)
            .text(cleanBody, ml, leftY + 12, { width: drawW });
          leftY = Math.max(leftY + 12 + doc.heightOfString(cleanBody, { width: drawW }), doc.y) + 10;
        };

        addLeftBlock('Notes', quotation.notes);
        if (sections.showTermsAndConditions !== false) {
          const termsArr =
            Array.isArray(quotation.termsList) && quotation.termsList.length > 0
              ? quotation.termsList.map((t) => String(t || '').trim()).filter(Boolean)
              : [];
          const formattedTerms =
            termsArr.length > 0
              ? termsArr.map((t, idx) => `${idx + 1}. ${t}`).join('\n')
              : quotation.termsAndConditions;
          addLeftBlock('Terms & Conditions', formattedTerms);
        }
        const payAcct = quotation.paymentAccountDetails;
        if (payAcct && (payAcct.bankName || payAcct.accountName || payAcct.accountNumber || payAcct.paymentNote)) {
          const acctLines = [
            payAcct.bankName ? `Bank: ${payAcct.bankName}` : '',
            payAcct.accountName ? `Account Name: ${payAcct.accountName}` : '',
            payAcct.accountNumber ? `Account Number: ${payAcct.accountNumber}` : '',
            payAcct.paymentNote ? `Note: ${payAcct.paymentNote}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          addLeftBlock('Payment Account Details', acctLines);
        }
        addLeftBlock('Payment Instructions', quotation.paymentInstructions || terms.paymentTerms);
        addLeftBlock(
          'Delivery & Timeline',
          [terms.deliveryTerms, terms.deliveryTimeline].filter(Boolean).join(' • '),
        );
        addLeftBlock(
          'Scope of Work / Warranty',
          [terms.scopeOfWork, terms.warrantyTerms].filter(Boolean).join('\n'),
        );

        // ===== SIGNATURE & ACCEPTANCE BLOCK (never overlaps QR, never silently dropped) =====
        if (sections.showSignatureBlock !== false) {
          const onSummaryPage = doc.bufferedPageRange().count === summaryStartPage;
          let sigY = onSummaryPage
            ? Math.max(rightBottomY + 18, leftY + 16)
            : leftY + 20;

          if (sigY + 46 > bottomLimit) {
            addStyledPage(doc, design);
            sigY = margins.top + 20;
          }

          const lineW = Math.min(185, usableW * 0.38);
          doc
            .strokeColor(colors.border)
            .lineWidth(0.8)
            .moveTo(ml, sigY + 24)
            .lineTo(ml + lineW, sigY + 24)
            .stroke();
          doc
            .fillColor(colors.footer)
            .font(fonts.bodyRegular)
            .fontSize(8)
            .text(
              quotation.acceptanceDetails?.authorizedSignatory || 'Authorised Business Signature',
              ml,
              sigY + 28,
              { width: lineW, lineBreak: false, ellipsis: true },
            );

          doc
            .strokeColor(colors.border)
            .lineWidth(0.8)
            .moveTo(pageW - mr - lineW, sigY + 24)
            .lineTo(pageW - mr, sigY + 24)
            .stroke();
          doc.text('Customer Acceptance Signature & Date', pageW - mr - lineW, sigY + 28, {
            width: lineW,
            lineBreak: false,
            ellipsis: true,
          });
        }

        drawStyledFooter(
          doc,
          design,
          `${branding.tradingName || branding.name || 'Storler Enterprise'} • Quotation ${quotation.quotationNumber}`,
          branding,
        );
      },
      { size: [dimW, dimH], margins, bufferPages: true },
    );
  }
}

module.exports = new UnifiedDocumentRenderer();
