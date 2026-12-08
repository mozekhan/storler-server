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
  const headingFam = FONT_FAMILIES[typography.headingFont] || FONT_FAMILIES[typography.fontFamily] || FONT_FAMILIES.MODERN_SANS;
  const bodyFam = FONT_FAMILIES[typography.bodyFont] || FONT_FAMILIES[typography.fontFamily] || FONT_FAMILIES.MODERN_SANS;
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
    doc.moveTo(w - 110, 0).lineTo(w, 0).lineTo(w, 110).closePath().fillOpacity(0.08).fill(colors.accent);
    doc.restore();
  }

  if (sections.watermarkText) {
    doc.save();
    doc.fillOpacity(0.06);
    doc.fillColor(colors.heading);
    doc.font('Helvetica-Bold').fontSize(44);
    doc.rotate(-35, { origin: [w / 2, h / 2] });
    doc.text(sections.watermarkText, w / 2 - 200, h / 2 - 22, { width: 400, align: 'center' });
    doc.restore();
  }
}

function addStyledPage(doc, design) {
  doc.addPage();
  paintPageBackdrop(doc, design);
}

function drawStyledFooter(doc, design, footerLabel) {
  const range = doc.bufferedPageRange();
  const { colors, page, sections } = design;
  const fonts = getFonts(design.typography);
  const ml = page.marginLeft || 36;
  const mr = page.marginRight || 36;

  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const pageW = doc.page.width;
    const bottomY = doc.page.height - Math.max(24, (page.marginBottom || 42) - 14);
    doc.save();
    doc
      .strokeColor(colors.border)
      .lineWidth(0.6)
      .moveTo(ml, bottomY - 6)
      .lineTo(pageW - mr, bottomY - 6)
      .stroke();
    doc.font(fonts.bodyRegular).fontSize(7.8).fillColor(colors.footer);
    doc.text(footerLabel, ml, bottomY, {
      width: pageW - ml - mr - 90,
      align: 'left',
      lineBreak: false,
    });
    if (sections.showPageNumbers !== false) {
      doc.text(`Page ${i + 1} of ${range.count}`, pageW - mr - 85, bottomY, {
        width: 85,
        align: 'right',
        lineBreak: false,
      });
    }
    doc.restore();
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

function drawDocumentHeader(doc, { design, branding, logoBuffer, title, subtitle, rightMeta = [] }) {
  const { colors, layout, page, typography } = design;
  const fonts = getFonts(typography);
  const pageW = doc.page.width;
  const ml = page.marginLeft;
  const mr = page.marginRight;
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

  const headerH = isDarkHeader ? 116 : 92;

  if (isDarkHeader) {
    doc.rect(0, 0, pageW, headerH).fill(headerBg);
    if (layout.headerStyle === 'DARK_LUXURY') {
      doc.rect(0, headerH - 4, pageW, 4).fill(colors.accent);
    }
  } else if (layout.headerStyle === 'STRIPE') {
    doc.rect(0, 0, pageW, 10).fill(colors.primary);
    doc.rect(0, 10, pageW, 3).fill(colors.accent);
  } else if (layout.headerStyle === 'SPLIT') {
    doc.rect(0, 0, pageW * 0.48, headerH).fill(colors.surface);
    doc.rect(pageW * 0.48, 0, pageW * 0.52, headerH).fill(colors.primary);
  }

  const topY = layout.headerStyle === 'STRIPE' ? 22 : 20;
  const logoSize = 48;
  let textX = ml;
  let textW = usableW * 0.58;

  if (logoBuffer) {
    try {
      let lx = ml;
      if (layout.logoPosition === 'CENTER') lx = (pageW - logoSize) / 2;
      else if (layout.logoPosition === 'RIGHT') lx = pageW - mr - logoSize;
      doc.image(logoBuffer, lx, topY, { fit: [logoSize, logoSize] });
      if (layout.logoPosition === 'LEFT') {
        textX = ml + logoSize + 12;
        textW = usableW * 0.56 - logoSize;
      }
    } catch {}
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
  const regLine = [
    branding.registrationNumber ? `RC: ${branding.registrationNumber}` : '',
    branding.taxId ? `TIN: ${branding.taxId}` : '',
  ]
    .filter(Boolean)
    .join(' • ');
  const addrLine = branding.branchAddress || branding.address || '';

  doc
    .fillColor(layout.headerStyle === 'SPLIT' ? colors.heading : headerText)
    .font(fonts.headingBold)
    .fontSize(14 * scale)
    .text(bizName, textX, topY, { width: textW, ellipsis: true });

  let infoY = topY + 17 * scale;
  if (branchLabel) {
    doc
      .fillColor(layout.headerStyle === 'SPLIT' ? colors.primary : headerText)
      .font(fonts.bodyBold)
      .fontSize(8.5)
      .text(branchLabel, textX, infoY, { width: textW, ellipsis: true });
    infoY += 12;
  }
  if (design.content.showSlogan && branding.slogan) {
    doc
      .fillColor(layout.headerStyle === 'SPLIT' ? colors.bodyText : headerSub)
      .font(fonts.bodyItalic)
      .fontSize(8)
      .text(branding.slogan, textX, infoY, { width: textW, ellipsis: true });
    infoY += 11;
  }
  if (design.content.showContactDetails && (addrLine || contactLine || regLine)) {
    doc
      .fillColor(layout.headerStyle === 'SPLIT' ? colors.bodyText : headerSub)
      .font(fonts.bodyRegular)
      .fontSize(7.6)
      .text([addrLine, contactLine, regLine].filter(Boolean).join('\n'), textX, infoY, {
        width: textW,
        height: 40,
      });
  }

  // Right title / metadata block
  const rightX = pageW - mr - usableW * 0.38;
  const rightW = usableW * 0.38;
  const rightTitleColor = layout.headerStyle === 'SPLIT' ? pickReadableTextColor(colors.primary) : headerText;
  const rightSubColor =
    layout.headerStyle === 'SPLIT'
      ? rightTitleColor === '#FFFFFF'
        ? '#E2E8F0'
        : '#334155'
      : headerSub;

  doc
    .fillColor(rightTitleColor)
    .font(fonts.headingBold)
    .fontSize(17 * scale)
    .text(title, rightX, topY, { width: rightW, align: 'right' });

  let ry = topY + 22 * scale;
  if (subtitle) {
    doc
      .fillColor(rightSubColor)
      .font(fonts.bodyBold)
      .fontSize(9.5)
      .text(subtitle, rightX, ry, { width: rightW, align: 'right' });
    ry += 14;
  }
  for (const line of rightMeta) {
    if (!line) continue;
    doc
      .fillColor(rightSubColor)
      .font(fonts.bodyRegular)
      .fontSize(8)
      .text(line, rightX, ry, { width: rightW, align: 'right' });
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

  return headerH + 16;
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

    const logoBuffer = await loadPdfImageBuffer(branding.logoUrl, 160);
    const qrBuffer = sections.showQrCode && publicShareUrl ? await makeQrBuffer(publicShareUrl) : null;

    const imageMap = new Map();
    if (opts.showImages !== false) {
      const uniqueUrls = [...new Set(items.map((i) => i.imageUrl).filter(Boolean))].slice(0, 80);
      for (let i = 0; i < uniqueUrls.length; i += 8) {
        const slice = uniqueUrls.slice(i, i + 8);
        const loaded = await Promise.all(slice.map((u) => loadPdfImageBuffer(u, 260)));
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
        const ml = page.marginLeft;
        const mr = page.marginRight;
        const usableW = pageW - ml - mr;
        const scale = typography.headingScale || 1.0;

        // ===== OPTIONAL COVER PAGE =====
        if (sections.showCoverPage !== false) {
          const heroH = layout.headerStyle === 'DARK_LUXURY' ? 270 : 210;
          const heroBg = layout.headerStyle === 'DARK_LUXURY' ? colors.secondary : colors.primary;
          const heroText = pickReadableTextColor(heroBg);
          const heroSub = heroText === '#FFFFFF' ? '#E2E8F0' : '#334155';

          if (layout.headerStyle === 'MINIMAL') {
            doc.rect(0, 0, pageW, 12).fill(colors.primary);
          } else {
            doc.rect(0, 0, pageW, heroH).fill(heroBg);
            doc.rect(0, heroH - 5, pageW, 5).fill(colors.accent);
          }

          const coverFg = layout.headerStyle === 'MINIMAL' ? colors.heading : heroText;
          const coverMuted = layout.headerStyle === 'MINIMAL' ? colors.bodyText : heroSub;

          let topY = 44;
          if (logoBuffer) {
            try {
              let lx = ml;
              if (layout.logoPosition === 'CENTER') lx = (pageW - 64) / 2;
              else if (layout.logoPosition === 'RIGHT') lx = pageW - mr - 64;
              doc.image(logoBuffer, lx, topY, { fit: [64, 64] });
            } catch {}
          }

          const bizTextX = logoBuffer && layout.logoPosition === 'LEFT' ? ml + 78 : ml;
          const bizTextAlign = layout.logoPosition === 'CENTER' ? 'center' : 'left';
          const bizTextW = logoBuffer && layout.logoPosition === 'LEFT' ? usableW - 78 : usableW;
          const nameY = logoBuffer && layout.logoPosition === 'CENTER' ? topY + 72 : topY + 6;

          doc
            .fillColor(coverFg)
            .font(fonts.headingBold)
            .fontSize(15 * scale)
            .text(branding.tradingName || branding.name || 'Storler Enterprise', bizTextX, nameY, {
              width: bizTextW,
              align: bizTextAlign,
            });

          if (branding.slogan && opts.showSlogan !== false) {
            doc
              .fillColor(coverMuted)
              .font(fonts.bodyItalic)
              .fontSize(9.5)
              .text(branding.slogan, bizTextX, nameY + 20, { width: bizTextW, align: bizTextAlign });
          }

          const titleY = Math.max(122, nameY + 44);
          doc
            .fillColor(coverFg)
            .font(fonts.headingBold)
            .fontSize(24 * scale)
            .text(catalogue.title || 'Product Catalogue', ml, titleY, {
              width: usableW,
              align: bizTextAlign,
            });
          if (catalogue.subtitle) {
            doc
              .fillColor(coverMuted)
              .font(fonts.bodyRegular)
              .fontSize(11.5)
              .text(catalogue.subtitle, ml, doc.y + 6, { width: usableW, align: bizTextAlign });
          }

          let y = (layout.headerStyle === 'MINIMAL' ? Math.max(210, doc.y + 24) : heroH + 26);

          // Business intro / overview card
          doc
            .roundedRect(ml, y, usableW, 102, layout.borderRadius)
            .fillAndStroke(colors.surface, colors.border);
          doc
            .fillColor(colors.heading)
            .font(fonts.headingBold)
            .fontSize(11 * scale)
            .text('Catalogue Overview', ml + 16, y + 14);
          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(typography.baseFontSize);
          doc.text(`Reference: ${catalogue.catalogueNumber || 'DRAFT'}  •  Version ${catalogue.documentVersion || 1}`, ml + 16, y + 34);
          doc.text(`Products Featured: ${items.length} items across ${grouped.size} categories`, ml + 16, y + 50);
          doc.text(
            `Currency: ${catalogue.currency || branding.currency || 'NGN'}  •  Published: ${new Date().toLocaleDateString('en-GB')}`,
            ml + 16,
            y + 66,
          );
          if (branding.description && sections.showBusinessIntro !== false) {
            doc.text(branding.description, ml + 16, y + 81, { width: usableW - (qrBuffer ? 116 : 32), ellipsis: true });
          }
          if (qrBuffer) {
            try {
              doc.image(qrBuffer, ml + usableW - 88, y + 12, { fit: [74, 74] });
            } catch {}
          }

          y += 120;

          if (sections.showTableOfContents !== false && grouped.size > 0) {
            doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(11.5 * scale).text('Categories Included', ml, y);
            y += 20;
            for (const [catName, catItems] of grouped.entries()) {
              if (y > pageH - 105) break;
              doc.roundedRect(ml, y, usableW, 24, Math.min(4, layout.borderRadius)).fill(colors.surface);
              doc.fillColor(colors.heading).font(fonts.bodyBold).fontSize(9).text(catName, ml + 12, y + 7, { width: usableW - 110, ellipsis: true });
              doc.fillColor(colors.primary).font(fonts.bodyBold).fontSize(9).text(`${catItems.length} items`, ml + 12, y + 7, { width: usableW - 24, align: 'right' });
              y += 28;
            }
          }

          if (opts.showContactDetails !== false) {
            const contactFooter = [
              branding.address,
              branding.phone,
              branding.email,
              branding.website,
              opts.showRegistrationDetails !== false && branding.registrationNumber ? `Reg: ${branding.registrationNumber}` : '',
              opts.showRegistrationDetails !== false && branding.taxId ? `TIN: ${branding.taxId}` : '',
            ]
              .filter(Boolean)
              .join('  |  ');
            if (contactFooter) {
              doc
                .fillColor(colors.footer)
                .font(fonts.bodyRegular)
                .fontSize(8)
                .text(contactFooter, ml, pageH - 72, { width: usableW, align: 'center' });
            }
          }

          addStyledPage(doc, design);
        }

        // ===== PRODUCT CONTENT PAGES =====
        let y = page.marginTop;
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
          doc.text('Product', ml + 8, topY + 8, { width: usableW * 0.42 });
          if (opts.showSku !== false) doc.text('SKU', ml + usableW * 0.44, topY + 8, { width: usableW * 0.16 });
          doc.text('Unit', ml + usableW * 0.61, topY + 8, { width: usableW * 0.11 });
          if (opts.showStockQty) doc.text('Stock', ml + usableW * 0.72, topY + 8, { width: usableW * 0.1, align: 'right' });
          if (opts.showPrices !== false) doc.text('Price', ml + usableW * 0.82, topY + 8, { width: usableW * 0.17, align: 'right' });
          return topY + 26;
        };

        for (const [catName, catItems] of grouped.entries()) {
          if (y > pageH - 135) {
            addStyledPage(doc, design);
            y = page.marginTop;
          }

          if (sections.showCategorySections !== false) {
            const catFg = pickReadableTextColor(colors.primary);
            doc.roundedRect(ml, y, usableW, 26, Math.min(6, layout.borderRadius)).fill(colors.primary);
            doc
              .fillColor(catFg)
              .font(fonts.headingBold)
              .fontSize(10.5 * scale)
              .text(`${catName} (${catItems.length})`, ml + 12, y + 7, { width: usableW - 24 });
            y += 34;
          }

          if (isTableLayout) {
            y = drawTableHeader(y);
            catItems.forEach((item, idx) => {
              const rowH = 38;
              if (y + rowH > pageH - page.marginBottom - 12) {
                addStyledPage(doc, design);
                y = drawTableHeader(page.marginTop);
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
                  doc.image(imgBuf, ml + 6, y + 4, { fit: [28, 28] });
                } catch {}
              }
              const nameX = imgBuf ? ml + 40 : ml + 8;
              const nameW = usableW * 0.42 - (imgBuf ? 34 : 0);
              doc.fillColor(colors.heading).font(fonts.bodyBold).fontSize(8.8).text(item.name || 'Product', nameX, y + 6, { width: nameW, height: 13, ellipsis: true });
              if (item.brand && opts.showBrand !== false) {
                doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(7.4).text(item.brand, nameX, y + 20, { width: nameW, ellipsis: true });
              }
              if (opts.showSku !== false) {
                doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8.2).text(item.sku || '—', ml + usableW * 0.44, y + 13, { width: usableW * 0.16, ellipsis: true });
              }
              doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8.2).text(item.unitOfMeasure || 'each', ml + usableW * 0.61, y + 13, { width: usableW * 0.11 });
              if (opts.showStockQty) {
                doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8.2).text(String(item.stockQty ?? 0), ml + usableW * 0.72, y + 13, { width: usableW * 0.1, align: 'right' });
              }
              if (opts.showPrices !== false) {
                doc.fillColor(colors.priceHighlight).font(fonts.bodyBold).fontSize(9.2).text(formatMoney(item.unitPrice, currency), ml + usableW * 0.82, y + 12, { width: usableW * 0.17, align: 'right' });
              }
              y += rowH;
            });
            y += 14;
          } else {
            const gap = 12;
            const cardW = (usableW - gap * (cols - 1)) / cols;
            const cardH =
              cols === 1
                ? layout.cardStyle === 'SHOWCASE'
                  ? 170
                  : 122
                : cols === 3
                  ? layout.cardStyle === 'COMPACT'
                    ? 172
                    : 196
                  : layout.cardStyle === 'IMAGE_TOP' || layout.cardStyle === 'SHOWCASE'
                    ? 210
                    : 146;

            for (let idx = 0; idx < catItems.length; idx += cols) {
              if (y + cardH > pageH - page.marginBottom - 10) {
                addStyledPage(doc, design);
                y = page.marginTop;
              }
              for (let c = 0; c < cols; c++) {
                const item = catItems[idx + c];
                if (!item) break;
                const cx = ml + c * (cardW + gap);

                if (layout.showBorders !== false) {
                  doc.roundedRect(cx, y, cardW, cardH, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
                } else {
                  doc.roundedRect(cx, y, cardW, cardH, layout.borderRadius).fill(colors.surface);
                }

                const imgBuf = opts.showImages !== false ? imageMap.get(item.imageUrl) : null;
                const verticalCard = cols === 3 || layout.cardStyle === 'IMAGE_TOP' || layout.cardStyle === 'IMAGE_ONLY';

                if (verticalCard) {
                  const imgH = layout.cardStyle === 'IMAGE_ONLY' ? cardH - 42 : Math.round(cardH * 0.48);
                  doc.roundedRect(cx + 6, y + 6, cardW - 12, imgH, Math.max(2, layout.borderRadius - 2)).fill(colors.background);
                  if (imgBuf) {
                    try {
                      doc.image(imgBuf, cx + 10, y + 10, { fit: [cardW - 20, imgH - 8], align: 'center', valign: 'center' });
                    } catch {}
                  }
                  let ty = y + imgH + 12;
                  doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(Math.min(10.5, typography.baseFontSize)).text(item.name || 'Product', cx + 10, ty, { width: cardW - 20, height: 24, ellipsis: true });
                  ty += 25;
                  if (layout.cardStyle !== 'IMAGE_ONLY' && opts.showSku !== false) {
                    doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(7.4).text(`SKU: ${item.sku || '—'}${item.brand && opts.showBrand !== false ? ` • ${item.brand}` : ''}`, cx + 10, ty, { width: cardW - 20, ellipsis: true });
                    ty += 13;
                  }
                  if (opts.showPrices !== false) {
                    doc.fillColor(colors.priceHighlight).font(fonts.headingBold).fontSize(10.5).text(formatMoney(item.unitPrice, currency), cx + 10, Math.min(ty + 2, y + cardH - 24), { width: cardW - 20 });
                  }
                } else {
                  const imgBox = cols === 1 ? Math.min(130, cardH - 22) : 88;
                  doc.roundedRect(cx + 10, y + 11, imgBox, imgBox, Math.max(2, layout.borderRadius - 2)).fill(colors.background);
                  if (imgBuf) {
                    try {
                      doc.image(imgBuf, cx + 14, y + 15, { fit: [imgBox - 8, imgBox - 8], align: 'center', valign: 'center' });
                    } catch {}
                  }
                  const infoX = cx + imgBox + 20;
                  const infoW = cardW - imgBox - 30;
                  let ty = y + 12;
                  doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(10 * scale).text(item.name || 'Product', infoX, ty, { width: infoW, height: 24, ellipsis: true });
                  ty += 25;
                  if (opts.showSku !== false || (item.brand && opts.showBrand !== false)) {
                    doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(7.8).text(
                      [opts.showSku !== false ? `SKU: ${item.sku || '—'}` : '', opts.showBrand !== false ? item.brand : ''].filter(Boolean).join(' • '),
                      infoX,
                      ty,
                      { width: infoW, ellipsis: true },
                    );
                    ty += 14;
                  }
                  if (opts.showDescription !== false && item.description) {
                    doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8).text(item.description, infoX, ty, { width: infoW, height: cols === 1 ? 46 : 32, ellipsis: true });
                    ty += cols === 1 ? 48 : 34;
                  }
                  if (opts.showPrices !== false) {
                    doc.fillColor(colors.priceHighlight).font(fonts.headingBold).fontSize(11.5).text(formatMoney(item.unitPrice, currency), infoX, Math.min(ty + 2, y + cardH - 28), { width: infoW });
                  }
                  if (opts.showStockQty) {
                    doc.fillColor(item.inStock ? '#059669' : colors.discount).font(fonts.bodyRegular).fontSize(7.6).text(
                      item.inStock ? `In Stock (${item.stockQty} ${item.unitOfMeasure || 'each'})` : 'Out of Stock',
                      cx + 10,
                      y + cardH - 18,
                      { width: cardW - 20 },
                    );
                  }
                }
              }
              y += cardH + 12;
            }
            y += 8;
          }
        }

        // ===== OPTIONAL CLOSING / TERMS PAGE =====
        if (sections.showClosingPage) {
          addStyledPage(doc, design);
          let cy = page.marginTop + 20;
          doc.fillColor(colors.primary).font(fonts.headingBold).fontSize(18 * scale).text('Contact & Ordering Information', ml, cy);
          cy += 30;
          doc.roundedRect(ml, cy, usableW, 130, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
          doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(12).text(branding.tradingName || branding.name || 'Storler Enterprise', ml + 18, cy + 16);
          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(9.5).text(
            [
              branding.address ? `Address: ${branding.address}` : '',
              branding.phone ? `Phone: ${branding.phone}` : '',
              branding.email ? `Email: ${branding.email}` : '',
              branding.website ? `Website: ${branding.website}` : '',
              branding.registrationNumber ? `Registration #: ${branding.registrationNumber}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            ml + 18,
            cy + 38,
            { width: usableW - 36 },
          );
          if (opts.footerNote) {
            doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(9).text(opts.footerNote, ml, cy + 150, { width: usableW });
          }
        }

        drawStyledFooter(
          doc,
          design,
          opts.footerNote || `${branding.tradingName || branding.name || 'Storler'} • ${catalogue.title || 'Product Catalogue'}`,
        );
      },
      { size: [dimW, dimH], margin: page.marginLeft, bufferPages: true },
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
    const currency = quotation.currency || branding.currency || 'NGN';

    const logoBuffer = await loadPdfImageBuffer(branding.logoUrl, 130);
    const qrBuffer = sections.showQrCode && publicShareUrl ? await makeQrBuffer(publicShareUrl) : null;

    // Preload item thumbnails if template enables product images on quotations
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
        const ml = page.marginLeft;
        const mr = page.marginRight;
        const usableW = pageW - ml - mr;
        const scale = typography.headingScale || 1.0;

        // ===== OPTIONAL PROPOSAL COVER PAGE =====
        if (sections.showCoverPage) {
          const heroBg = layout.headerStyle === 'DARK_LUXURY' ? colors.secondary : colors.primary;
          const heroFg = pickReadableTextColor(heroBg);
          doc.rect(0, 0, pageW, 250).fill(heroBg);
          doc.rect(0, 245, pageW, 5).fill(colors.accent);
          if (logoBuffer) {
            try {
              doc.image(logoBuffer, ml, 40, { fit: [60, 60] });
            } catch {}
          }
          doc.fillColor(heroFg).font(fonts.headingBold).fontSize(14 * scale).text(branding.tradingName || branding.name || 'Storler Enterprise', ml, 112);
          doc.fillColor(heroFg).font(fonts.headingBold).fontSize(26 * scale).text(quotation.title || 'Commercial Quotation Proposal', ml, 140, { width: usableW });
          doc.fillColor(heroFg === '#FFFFFF' ? '#E2E8F0' : '#334155').font(fonts.bodyRegular).fontSize(11).text(
            `Quotation ${quotation.quotationNumber} • Revision v${quotation.revisionNumber || 1}`,
            ml,
            205,
          );

          doc.roundedRect(ml, 285, usableW, 110, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
          doc.fillColor(colors.primary).font(fonts.bodyBold).fontSize(9).text('PREPARED EXCLUSIVELY FOR', ml + 18, 302);
          doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(14).text(cust.companyName || cust.name || 'Valued Client', ml + 18, 318);
          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(9.5).text(
            [cust.name && cust.companyName ? `Attn: ${cust.name}` : '', cust.email, cust.phone, cust.address].filter(Boolean).join(' • '),
            ml + 18,
            340,
            { width: usableW - 36 },
          );
          doc.fillColor(colors.priceHighlight).font(fonts.headingBold).fontSize(13).text(
            `Proposed Total: ${formatMoney(quotation.totalAmount, currency)}`,
            ml + 18,
            368,
          );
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

        doc.roundedRect(ml, y, leftBoxW, 88, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
        doc.fillColor(colors.primary).font(fonts.bodyBold).fontSize(7.8).text('PREPARED FOR', ml + 12, y + 10);
        doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(10.5).text(cust.name || 'Customer', ml + 12, y + 23, { width: leftBoxW - 24, ellipsis: true });
        doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8.4).text(
          [cust.companyName, cust.phone, cust.email, cust.address].filter(Boolean).join('\n'),
          ml + 12,
          y + 38,
          { width: leftBoxW - 24, height: 44 },
        );

        doc.roundedRect(rightBoxX, y, rightBoxW, 88, layout.borderRadius).fillAndStroke(colors.surface, colors.border);
        doc.fillColor(colors.primary).font(fonts.bodyBold).fontSize(7.8).text('QUOTATION DETAILS', rightBoxX + 12, y + 10);
        doc.fillColor(colors.heading).font(fonts.bodyRegular).fontSize(8.4);
        doc.text(`Issue Date: ${new Date(quotation.issueDate || quotation.createdAt || Date.now()).toLocaleDateString('en-GB')}`, rightBoxX + 12, y + 25);
        doc.text(`Valid Until: ${new Date(quotation.expiryDate || Date.now()).toLocaleDateString('en-GB')}`, rightBoxX + 12, y + 39);
        doc.text(`Currency: ${currency}`, rightBoxX + 12, y + 53);
        if (design.content.showRegistrationDetails !== false && (branding.registrationNumber || branding.taxId)) {
          doc.text(`Reg/TIN: ${branding.registrationNumber || branding.taxId}`, rightBoxX + 12, y + 67, { width: rightBoxW - 24, ellipsis: true });
        }

        y += 104;

        if (quotation.title) {
          doc.fillColor(colors.heading).font(fonts.headingBold).fontSize(11 * scale).text(quotation.title, ml, y, { width: usableW });
          y += 18;
        }

        // ===== LINE ITEMS TABLE (with repeating header on page break) =====
        const drawQuoteTableHeader = (topY) => {
          const thFg = pickReadableTextColor(colors.tableHeader);
          doc.rect(ml, topY, usableW, 24).fill(colors.tableHeader);
          doc.fillColor(thFg).font(fonts.bodyBold).fontSize(8.2);
          doc.text('#', ml + 6, topY + 8, { width: 18 });
          doc.text('Item & Description', ml + 26, topY + 8, { width: usableW * 0.4 });
          doc.text('Qty', ml + usableW * 0.46, topY + 8, { width: usableW * 0.1, align: 'right' });
          doc.text('Unit Price', ml + usableW * 0.57, topY + 8, { width: usableW * 0.14, align: 'right' });
          doc.text('Tax', ml + usableW * 0.72, topY + 8, { width: usableW * 0.11, align: 'right' });
          doc.text('Line Total', ml + usableW * 0.84, topY + 8, { width: usableW * 0.15, align: 'right' });
          return topY + 26;
        };

        y = drawQuoteTableHeader(y);

        (quotation.items || []).forEach((item, index) => {
          const thumb = design.content.showImages ? itemImageMap.get(item.imageUrl) : null;
          const rowH = thumb ? 36 : item.description ? 34 : 24;

          if (y + rowH > pageH - page.marginBottom - 30) {
            addStyledPage(doc, design);
            y = drawQuoteTableHeader(page.marginTop);
          }

          if (index % 2 === 1) {
            doc.rect(ml, y, usableW, rowH).fill(colors.tableRowAlt);
          }
          if (layout.showBorders !== false) {
            doc.rect(ml, y, usableW, rowH).strokeColor(colors.border).lineWidth(0.5).stroke();
          }

          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8.2).text(String(index + 1), ml + 6, y + 7, { width: 18 });

          let itemTextX = ml + 26;
          let itemTextW = usableW * 0.4;
          if (thumb) {
            try {
              doc.image(thumb, ml + 24, y + 4, { fit: [26, 26] });
              itemTextX = ml + 54;
              itemTextW = usableW * 0.4 - 28;
            } catch {}
          }

          const titleLabel = `${item.name}${design.content.showSku !== false && item.sku ? ` (${item.sku})` : ''}`;
          doc.fillColor(colors.heading).font(fonts.bodyBold).fontSize(8.6).text(titleLabel, itemTextX, y + 6, { width: itemTextW, height: 13, ellipsis: true });
          if (item.description && design.content.showDescription !== false) {
            doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(7.4).text(item.description, itemTextX, y + 19, { width: itemTextW, height: 12, ellipsis: true });
          }

          doc.fillColor(colors.heading).font(fonts.bodyRegular).fontSize(8.3).text(`${item.quantity} ${item.unitOfMeasure || ''}`, ml + usableW * 0.46, y + 8, { width: usableW * 0.1, align: 'right' });
          doc.text(formatMoney(item.unitPrice, currency), ml + usableW * 0.57, y + 8, { width: usableW * 0.14, align: 'right' });
          doc.text(formatMoney(item.lineTax, currency), ml + usableW * 0.72, y + 8, { width: usableW * 0.11, align: 'right' });
          doc.fillColor(colors.heading).font(fonts.bodyBold).fontSize(8.6).text(formatMoney(item.lineTotal, currency), ml + usableW * 0.84, y + 8, { width: usableW * 0.15, align: 'right' });
          y += rowH;
        });

        y += 14;
        if (y > pageH - 210) {
          addStyledPage(doc, design);
          y = page.marginTop;
        }

        // ===== AUTHORITATIVE FINANCIAL SUMMARY =====
        const sumW = Math.min(230, usableW * 0.44);
        const sumX = ml + usableW - sumW;
        const summaryRows = [
          ['Subtotal', formatMoney(quotation.subtotal, currency), colors.heading],
          ['Discount', `-${formatMoney(quotation.discountTotal, currency)}`, quotation.discountTotal > 0 ? colors.discount : colors.bodyText],
          ['Tax / VAT', formatMoney(quotation.taxTotal, currency), colors.heading],
        ];
        if (quotation.deliveryFee > 0) summaryRows.push(['Delivery Fee', formatMoney(quotation.deliveryFee, currency), colors.heading]);
        if (quotation.additionalCharges > 0) summaryRows.push([quotation.additionalChargesLabel || 'Additional Charges', formatMoney(quotation.additionalCharges, currency), colors.heading]);

        const boxH = summaryRows.length * 18 + 38;
        doc.roundedRect(sumX, y, sumW, boxH, layout.borderRadius).fillAndStroke(colors.surface, colors.border);

        let sy = y + 10;
        for (const [label, val, valColor] of summaryRows) {
          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8.6).text(label, sumX + 12, sy, { width: sumW * 0.48 });
          doc.fillColor(valColor).font(fonts.bodyRegular).fontSize(8.6).text(val, sumX + sumW * 0.48, sy, { width: sumW * 0.48 - 10, align: 'right' });
          sy += 18;
        }
        doc.strokeColor(colors.border).lineWidth(0.8).moveTo(sumX + 10, sy).lineTo(sumX + sumW - 10, sy).stroke();
        sy += 8;
        doc.fillColor(colors.priceHighlight).font(fonts.headingBold).fontSize(11).text('Grand Total', sumX + 12, sy, { width: sumW * 0.46 });
        doc.text(formatMoney(quotation.totalAmount, currency), sumX + sumW * 0.46, sy, { width: sumW * 0.5 - 10, align: 'right' });

        // ===== NOTES, COMMERCIAL TERMS & QR ON LEFT =====
        const leftColW = usableW - sumW - 18;
        let leftY = y;

        const addLeftBlock = (heading, body) => {
          if (!body) return;
          doc.fillColor(colors.heading).font(fonts.bodyBold).fontSize(8.8).text(heading, ml, leftY, { width: leftColW });
          doc.fillColor(colors.bodyText).font(fonts.bodyRegular).fontSize(8).text(body, ml, leftY + 12, { width: leftColW });
          leftY = doc.y + 10;
        };

        addLeftBlock('Notes', quotation.notes);
        if (sections.showTermsAndConditions !== false) {
          addLeftBlock('Terms & Conditions', quotation.termsAndConditions);
        }
        addLeftBlock('Payment Instructions', quotation.paymentInstructions || terms.paymentTerms);
        addLeftBlock('Delivery & Timeline', [terms.deliveryTerms, terms.deliveryTimeline].filter(Boolean).join(' • '));
        addLeftBlock('Scope of Work / Warranty', [terms.scopeOfWork, terms.warrantyTerms].filter(Boolean).join('\n'));

        if (qrBuffer) {
          try {
            doc.image(qrBuffer, sumX + sumW - 64, y + boxH + 10, { fit: [64, 64] });
          } catch {}
        }

        // ===== SIGNATURE & ACCEPTANCE BLOCK =====
        if (sections.showSignatureBlock !== false) {
          const sigY = Math.max(y + boxH + 34, leftY + 18);
          if (sigY < pageH - page.marginBottom - 40) {
            const lineW = Math.min(180, usableW * 0.36);
            doc.strokeColor(colors.border).lineWidth(0.8).moveTo(ml, sigY + 24).lineTo(ml + lineW, sigY + 24).stroke();
            doc.fillColor(colors.footer).font(fonts.bodyRegular).fontSize(8).text(
              quotation.acceptanceDetails?.authorizedSignatory || 'Authorised Business Signature',
              ml,
              sigY + 28,
            );

            doc.strokeColor(colors.border).lineWidth(0.8).moveTo(pageW - mr - lineW, sigY + 24).lineTo(pageW - mr, sigY + 24).stroke();
            doc.text('Customer Acceptance Signature & Date', pageW - mr - lineW, sigY + 28);
          }
        }

        drawStyledFooter(
          doc,
          design,
          `${branding.tradingName || branding.name || 'Storler Enterprise'} • Quotation ${quotation.quotationNumber}`,
        );
      },
      { size: [dimW, dimH], margin: page.marginLeft, bufferPages: true },
    );
  }
}

module.exports = new UnifiedDocumentRenderer();
