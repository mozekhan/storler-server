// src/services/receiptPdfService.js
// Authoritative PDFKit Receipt Renderer supporting exact physical paper formats:
// - 58mm thermal roll (164.4pt wide x dynamic exact content height)
// - 80mm thermal roll (226.8pt wide x dynamic exact content height)
// - A4 full page (595.28 x 841.89pt with multi-page pagination)

const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { formatMoney, loadPdfImageBuffer } = require('../utils/documentPdfHelpers');
const { buildCanonicalReceipt, normalizePaperSize } = require('./receiptFormatSpec');

const PAPER_DIMENSIONS = {
  '58mm': { width: 164.4, margin: 8, isThermal: true },
  '80mm': { width: 226.8, margin: 11, isThermal: true },
  A4: { width: 595.28, height: 841.89, margin: 40, isThermal: false },
};

const TYPE_TITLES = {
  SALES: 'SALES ORDER RECEIPT',
  PAYMENT: 'PAYMENT RECEIPT',
  RELEASE: 'WAREHOUSE RELEASE RECEIPT',
  INVOICE: 'TAX INVOICE',
  FINAL: 'FINAL RECEIPT',
};

function fmtAmount(amount, currency, compact = false) {
  if (compact) {
    return Number(amount || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  return formatMoney(amount, currency);
}

async function resolveQrBuffer(canonical) {
  if (canonical.settings?.showQrCode === false) return null;
  const img = canonical.qrCodeImage;
  if (img && String(img).startsWith('data:image/')) {
    const b64 = String(img).split(',')[1];
    if (b64) return Buffer.from(b64, 'base64');
  }
  if (canonical.qrCode) {
    try {
      return await QRCode.toBuffer(String(canonical.qrCode), {
        type: 'png',
        width: 180,
        margin: 1,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Estimate thermal receipt height accurately so continuous 58mm / 80mm PDFs fit cleanly
 * with zero blank space and zero vertical clipping.
 */
function estimateThermalHeight(canonical, paperSize, { hasLogo, hasQr }) {
  const is58 = paperSize === '58mm';
  let h = is58 ? 28 : 34; // top + bottom margins
  if (hasLogo) h += is58 ? 38 : 46;
  h += is58 ? 64 : 74; // business name, store name, address/phone/email
  h += is58 ? 44 : 52; // receipt title, number, date, cashier
  if (canonical.settings?.showCustomerDetails !== false && canonical.customer?.name) {
    h += 24;
  }
  h += 24; // items table header
  for (const it of canonical.items || []) {
    const nameLines = Math.max(1, Math.ceil(String(it.name || '').length / (is58 ? 18 : 22)));
    h += is58 ? 14 + nameLines * 10 : 12 + nameLines * 11;
    if (it.releasedQuantity !== undefined && it.remainingQuantity > 0) h += 10;
  }
  h += is58 ? 72 : 84; // totals block
  if (canonical.payment?.method) h += is58 ? 36 : 42;
  if (Array.isArray(canonical.remainingItems) && canonical.remainingItems.length > 0) {
    h += 30 + canonical.remainingItems.length * 14;
  }
  if (hasQr) h += is58 ? 96 : 114;
  h += 42; // footer + timestamp
  return Math.max(220, Math.ceil(h));
}

function drawDashedRule(doc, x1, y, x2) {
  doc.save();
  doc.strokeColor('#CBD5E1').lineWidth(0.6).dash(2.5, { space: 2 }).moveTo(x1, y).lineTo(x2, y).stroke().undash();
  doc.restore();
}

function drawSolidRule(doc, x1, y, x2, color = '#0F172A', width = 0.8) {
  doc.save();
  doc.strokeColor(color).lineWidth(width).moveTo(x1, y).lineTo(x2, y).stroke();
  doc.restore();
}

class ReceiptPdfService {
  /**
   * Render a receipt PDF buffer in the requested paper format ('58mm' | '80mm' | 'A4').
   */
  async generatePdfBuffer(receipt, { business = null, store = null, paperSize = null } = {}) {
    const canonical = buildCanonicalReceipt(receipt, {
      business,
      store,
      settingsOverride: paperSize ? { paperSize } : {},
    });
    const sizeKey = normalizePaperSize(paperSize || canonical.settings?.paperSize, '80mm');
    const spec = PAPER_DIMENSIONS[sizeKey] || PAPER_DIMENSIONS['80mm'];

    const [logoBuf, qrBuf] = await Promise.all([
      canonical.settings?.showLogo !== false && canonical.business?.logoUrl
        ? loadPdfImageBuffer(canonical.business.logoUrl, 140)
        : Promise.resolve(null),
      resolveQrBuffer(canonical),
    ]);

    const pageW = spec.width;
    const pageH = spec.isThermal
      ? estimateThermalHeight(canonical, sizeKey, { hasLogo: Boolean(logoBuf), hasQr: Boolean(qrBuf) })
      : spec.height;
    const m = spec.margin;
    const usableW = pageW - m * 2;
    const is58 = sizeKey === '58mm';
    const isA4 = sizeKey === 'A4';

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: [pageW, pageH],
        margins: { top: m, bottom: m, left: m, right: m },
        bufferPages: !spec.isThermal,
      });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), canonical, paperSize: sizeKey }));
      doc.on('error', reject);

      try {
        let y = m;
        const bottomLimit = pageH - m - (isA4 ? 24 : 4);

        const ensureSpace = (needed) => {
          if (!spec.isThermal && y + needed > bottomLimit) {
            doc.addPage();
            y = m;
          }
        };

        // ===== HEADER: BUSINESS IDENTITY + ACTIVE STORE CONTACT (PER-FIELD FALLBACK) =====
        if (logoBuf) {
          const logoDim = isA4 ? 48 : is58 ? 28 : 34;
          try {
            doc.image(logoBuf, (pageW - logoDim) / 2, y, {
              fit: [logoDim, logoDim],
              align: 'center',
              valign: 'center',
            });
            y += logoDim + 6;
          } catch {}
        }

        doc
          .fillColor('#0F172A')
          .font('Helvetica-Bold')
          .fontSize(isA4 ? 17 : is58 ? 10 : 12)
          .text(canonical.business.name, m, y, { width: usableW, align: 'center' });
        y = doc.y + 2;

        // Store name (if distinct from business name, display as Branch / Store name)
        if (
          canonical.store.name &&
          canonical.store.name.toLowerCase() !== canonical.business.name.toLowerCase()
        ) {
          const storeLabel = canonical.store.code
            ? `${canonical.store.name} (${canonical.store.code})`
            : canonical.store.name;
          doc
            .fillColor('#334155')
            .font('Helvetica-Bold')
            .fontSize(isA4 ? 10.5 : is58 ? 7.5 : 8.5)
            .text(storeLabel, m, y, { width: usableW, align: 'center' });
          y = doc.y + 2;
        }

        // Store contact details (with individual fallback to Business already applied)
        const contactLines = [
          canonical.store.address,
          [canonical.store.phone, canonical.store.email].filter(Boolean).join(' • '),
        ].filter(Boolean);

        if (contactLines.length > 0) {
          doc
            .fillColor('#475569')
            .font('Helvetica')
            .fontSize(isA4 ? 9 : is58 ? 6.6 : 7.5)
            .text(contactLines.join('\n'), m, y, { width: usableW, align: 'center' });
          y = doc.y + 5;
        }

        drawSolidRule(doc, m, y, pageW - m, '#0F172A', isA4 ? 1.2 : 0.8);
        y += 6;

        // ===== RECEIPT TITLE & META =====
        const title = TYPE_TITLES[canonical.type] || `${canonical.type} RECEIPT`;
        doc
          .fillColor('#0F172A')
          .font('Helvetica-Bold')
          .fontSize(isA4 ? 12 : is58 ? 8 : 9.2)
          .text(title, m, y, { width: usableW, align: 'center' });
        y = doc.y + 4;

        const metaSize = isA4 ? 9 : is58 ? 6.8 : 7.5;
        const drawMetaPair = (label, value) => {
          if (!value) return;
          doc.font('Helvetica').fontSize(metaSize).fillColor('#64748B');
          doc.text(label, m, y, { width: usableW * 0.42, lineBreak: false });
          doc.font('Helvetica-Bold').fillColor('#0F172A');
          doc.text(String(value), m + usableW * 0.42, y, {
            width: usableW * 0.58,
            align: 'right',
            lineBreak: false,
            ellipsis: true,
          });
          y += isA4 ? 14 : is58 ? 10 : 11;
        };

        drawMetaPair('Receipt #', canonical.receiptNumber);
        if (canonical.transactionNumber) drawMetaPair('Transaction #', canonical.transactionNumber);
        drawMetaPair('Date', new Date(canonical.date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }));
        if (canonical.cashier) drawMetaPair('Cashier', canonical.cashier);
        if (canonical.settings?.showCustomerDetails !== false && canonical.customer?.name) {
          drawMetaPair('Customer', canonical.customer.name);
        }

        y += 3;
        drawDashedRule(doc, m, y, pageW - m);
        y += 6;

        // ===== ITEMS TABLE (CONTROLLED COLUMN WIDTHS WITH GUTTER SPACING) =====
        const colQtyW = isA4 ? 52 : is58 ? 22 : 28;
        const colPriceW = isA4 ? 100 : is58 ? 38 : 50;
        const colTotalW = isA4 ? 108 : is58 ? 42 : 56;
        const gutter = isA4 ? 8 : 3;
        const colItemW = Math.max(40, usableW - colQtyW - colPriceW - colTotalW - gutter * 3);

        const xItem = m;
        const xQty = xItem + colItemW + gutter;
        const xPrice = xQty + colQtyW + gutter;
        const xTotal = xPrice + colPriceW + gutter;

        const tblFont = isA4 ? 9 : is58 ? 6.5 : 7.3;

        // Header row
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(tblFont);
        doc.text('Item', xItem, y, { width: colItemW, lineBreak: false });
        doc.text('Qty', xQty, y, { width: colQtyW, align: 'right', lineBreak: false });
        doc.text('Price', xPrice, y, { width: colPriceW, align: 'right', lineBreak: false });
        doc.text('Total', xTotal, y, { width: colTotalW, align: 'right', lineBreak: false });
        y += isA4 ? 15 : is58 ? 10 : 12;
        drawSolidRule(doc, m, y, pageW - m, '#94A3B8', 0.6);
        y += 5;

        for (const it of canonical.items || []) {
          doc.font('Helvetica').fontSize(tblFont);
          const nameH = doc.heightOfString(String(it.name || 'Item'), { width: colItemW });
          const rowH = Math.max(isA4 ? 16 : 11, nameH + 3);
          ensureSpace(rowH + 14);

          doc.fillColor('#0F172A').font('Helvetica').fontSize(tblFont);
          doc.text(String(it.name || 'Item'), xItem, y, { width: colItemW });
          doc.text(String(it.quantity), xQty, y, { width: colQtyW, align: 'right', lineBreak: false });
          doc.text(fmtAmount(it.unitPrice, canonical.currency, !isA4), xPrice, y, {
            width: colPriceW,
            align: 'right',
            lineBreak: false,
          });
          doc.font('Helvetica-Bold').text(fmtAmount(it.total, canonical.currency, !isA4), xTotal, y, {
            width: colTotalW,
            align: 'right',
            lineBreak: false,
          });

          y += rowH;
          if (it.releasedQuantity !== undefined && it.remainingQuantity > 0) {
            doc
              .fillColor('#B45309')
              .font('Helvetica')
              .fontSize(isA4 ? 7.8 : 6.2)
              .text(`Released: ${it.releasedQuantity} | Remaining: ${it.remainingQuantity}`, xItem, y, {
                width: usableW,
                lineBreak: false,
              });
            y += isA4 ? 11 : 9;
          }
        }

        y += 3;
        drawDashedRule(doc, m, y, pageW - m);
        y += 6;

        // ===== TOTALS =====
        ensureSpace(90);
        const drawTotalRow = (label, value, bold = false, color = '#0F172A') => {
          const fs = bold ? (isA4 ? 11.5 : is58 ? 8.2 : 9.4) : isA4 ? 9.2 : is58 ? 7 : 7.8;
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).fillColor(color);
          doc.text(label, m, y, { width: usableW * 0.48, lineBreak: false });
          doc.text(value, m + usableW * 0.48, y, {
            width: usableW * 0.52,
            align: 'right',
            lineBreak: false,
          });
          y += bold ? (isA4 ? 18 : 13) : isA4 ? 14 : 11;
        };

        drawTotalRow('Subtotal', fmtAmount(canonical.totals.subtotal, canonical.currency, false));
        if (canonical.settings?.showDiscounts !== false && canonical.totals.discount > 0) {
          drawTotalRow(
            'Discount',
            `-${fmtAmount(canonical.totals.discount, canonical.currency, false)}`,
            false,
            '#DC2626',
          );
        }
        if (canonical.settings?.showTaxBreakdown !== false && canonical.totals.tax > 0) {
          drawTotalRow('Tax', fmtAmount(canonical.totals.tax, canonical.currency, false));
        }

        drawSolidRule(doc, m, y, pageW - m, '#0F172A', 0.8);
        y += 5;
        drawTotalRow('TOTAL', fmtAmount(canonical.totals.total, canonical.currency, false), true, '#0F172A');

        // ===== PAYMENT DETAILS =====
        if (canonical.payment?.method) {
          y += 2;
          drawDashedRule(doc, m, y, pageW - m);
          y += 6;
          drawTotalRow('Payment Method', String(canonical.payment.method).replace(/_/g, ' '));
          if (canonical.payment.amountPaid > 0) {
            drawTotalRow('Amount Paid', fmtAmount(canonical.payment.amountPaid, canonical.currency, false));
          }
          if (canonical.payment.change > 0) {
            drawTotalRow('Change', fmtAmount(canonical.payment.change, canonical.currency, false));
          }
          if (canonical.payment.reference) {
            drawTotalRow('Reference', canonical.payment.reference);
          }
        }

        // ===== PARTIAL RELEASE REMAINING ITEMS =====
        if (Array.isArray(canonical.remainingItems) && canonical.remainingItems.length > 0) {
          ensureSpace(36 + canonical.remainingItems.length * 14);
          y += 4;
          drawDashedRule(doc, m, y, pageW - m);
          y += 6;
          doc
            .fillColor('#B45309')
            .font('Helvetica-Bold')
            .fontSize(isA4 ? 9.5 : is58 ? 7 : 8)
            .text('UNRELEASED / REMAINING ITEMS', m, y, { width: usableW, align: 'center' });
          y = doc.y + 4;
          for (const rem of canonical.remainingItems) {
            doc
              .fillColor('#0F172A')
              .font('Helvetica')
              .fontSize(isA4 ? 8.5 : is58 ? 6.5 : 7.3)
              .text(
                `${rem.productName || rem.name}: ${rem.remainingQuantity} remaining (of ${rem.purchasedQuantity || rem.quantity})`,
                m,
                y,
                { width: usableW },
              );
            y = doc.y + 2;
          }
        }

        // ===== QR CODE =====
        if (qrBuf) {
          const qrDim = isA4 ? 105 : is58 ? 72 : 88;
          ensureSpace(qrDim + 24);
          y += 6;
          try {
            doc.image(qrBuf, (pageW - qrDim) / 2, y, { fit: [qrDim, qrDim], align: 'center' });
            y += qrDim + 4;
            doc
              .fillColor('#64748B')
              .font('Helvetica')
              .fontSize(isA4 ? 8 : 6.5)
              .text('Scan QR to verify receipt', m, y, { width: usableW, align: 'center', lineBreak: false });
            y += isA4 ? 14 : 10;
          } catch {}
        }

        // ===== FOOTER =====
        y += 4;
        drawDashedRule(doc, m, y, pageW - m);
        y += 6;
        const savedBottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc
          .fillColor('#334155')
          .font('Helvetica-Bold')
          .fontSize(isA4 ? 9 : is58 ? 6.8 : 7.6)
          .text(canonical.settings.footerText, m, y, { width: usableW, align: 'center' });
        doc
          .fillColor('#94A3B8')
          .font('Helvetica')
          .fontSize(isA4 ? 7.5 : 6)
          .text('Powered by Storler', m, doc.y + 3, { width: usableW, align: 'center', lineBreak: false });
        doc.page.margins.bottom = savedBottom;

        doc.end();
      } catch (err) {
        reject(err);
      }
    });
  }
}

module.exports = new ReceiptPdfService();
