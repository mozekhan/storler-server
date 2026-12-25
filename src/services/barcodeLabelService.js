// services/barcodeLabelService.js
// Generates physically scannable individual & bulk product barcode labels (PDF, SVG, PNG).
// Strictly separate from receipt printing configuration.
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const sharp = require('sharp');
const Product = require('../models/Product');
const Business = require('../models/Business');
const Store = require('../models/Store');
const BarcodePrintJob = require('../models/BarcodePrintJob');
const BarcodeService = require('./barcodeService');
const { renderCode128Svg, drawCode128Pdf } = require('../utils/code128Encoder');
const { AppError } = require('../middleware/errorHandler');

const MM_TO_PT = 2.83464567;
const MAX_LABELS_PER_JOB = 500;

const LABEL_SIZES = {
  '40x30': { widthMm: 40, heightMm: 30, label: '40mm × 30mm (Compact)' },
  '50x30': { widthMm: 50, heightMm: 30, label: '50mm × 30mm (Standard)' },
  '50x40': { widthMm: 50, heightMm: 40, label: '50mm × 40mm (Medium)' },
  '60x40': { widthMm: 60, heightMm: 40, label: '60mm × 40mm (Large)' },
  A4_SHEET: { widthMm: 210, heightMm: 297, cols: 3, rows: 8, label: 'A4 Sticker Sheet (24/page)' },
};

function formatPriceLabel(amount, currency = 'NGN') {
  const num = Number(amount || 0);
  const symbolMap = { NGN: 'NGN ', USD: '$', GBP: '£', EUR: '€', GHS: 'GHS ', KES: 'KES ', ZAR: 'R ' };
  const prefix = symbolMap[String(currency || 'NGN').toUpperCase()] || `${currency} `;
  return `${prefix}${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function ensureProductHasBarcode(product) {
  if (product.barcode && String(product.barcode).trim()) {
    return product.barcode;
  }
  const gen = await BarcodeService.generateUniqueBarcode(product.businessId);
  await Product.updateOne(
    { _id: product._id },
    {
      $set: {
        barcode: gen.barcode,
        barcodeFormat: gen.barcodeFormat,
        barcodeSource: 'AUTO',
        barcodeGeneratedAt: gen.barcodeGeneratedAt,
      },
    },
  );
  product.barcode = gen.barcode;
  return gen.barcode;
}

class BarcodeLabelService {
  static getSupportedLabelSizes() {
    return Object.entries(LABEL_SIZES).map(([key, cfg]) => ({
      key,
      ...cfg,
    }));
  }

  /**
   * Generates a standalone SVG or 300-DPI PNG barcode image for a product.
   */
  static async generateProductBarcodeImage({
    businessId,
    productId,
    format = 'svg',
    barcodeType = 'CODE128',
  }) {
    const product = await Product.findOne({ _id: productId, businessId }).lean();
    if (!product) throw new AppError('Product not found', 404);

    const code = await ensureProductHasBarcode(product);
    const upperType = String(barcodeType || 'CODE128').toUpperCase();
    const lowerFmt = String(format || 'svg').toLowerCase();

    if (upperType === 'QR') {
      const qrPayload = `storler:p:${code}`;
      if (lowerFmt === 'png') {
        const buffer = await QRCode.toBuffer(qrPayload, {
          type: 'png',
          width: 480,
          margin: 2,
          errorCorrectionLevel: 'M',
        });
        return { buffer, contentType: 'image/png', filename: `${product.sku || code}-qr.png`, code };
      }
      const svg = await QRCode.toString(qrPayload, { type: 'svg', margin: 2 });
      return {
        buffer: Buffer.from(svg, 'utf8'),
        contentType: 'image/svg+xml',
        filename: `${product.sku || code}-qr.svg`,
        code,
      };
    }

    const svg = renderCode128Svg(code, {
      moduleWidth: lowerFmt === 'png' ? 3 : 2,
      barHeight: lowerFmt === 'png' ? 96 : 64,
      showText: true,
      fontSize: lowerFmt === 'png' ? 20 : 13,
    });

    if (lowerFmt === 'png') {
      const pngBuffer = await sharp(Buffer.from(svg, 'utf8'))
        .png({ compressionLevel: 9 })
        .toBuffer();
      return {
        buffer: pngBuffer,
        contentType: 'image/png',
        filename: `${product.sku || code}-barcode.png`,
        code,
      };
    }

    return {
      buffer: Buffer.from(svg, 'utf8'),
      contentType: 'image/svg+xml',
      filename: `${product.sku || code}-barcode.svg`,
      code,
    };
  }

  /**
   * Renders a single or bulk batch of product labels to a crisp vector PDF buffer.
   */
  static async generateLabelsPdf({
    businessId,
    storeId = null,
    userId,
    items = [],
    labelSize = '50x30',
    barcodeType = 'CODE128',
    fields = {},
  }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError('At least one product item is required to generate labels', 400);
    }

    const sizeCfg = LABEL_SIZES[labelSize] || LABEL_SIZES['50x30'];
    const showBusinessName = fields.showBusinessName !== false;
    const showProductName = fields.showProductName !== false;
    const showSku = fields.showSku !== false;
    const showPrice = fields.showPrice !== false;
    const showCategory = Boolean(fields.showCategory);
    const upperType = String(barcodeType || 'CODE128').toUpperCase() === 'QR' ? 'QR' : 'CODE128';

    // Validate & cap total labels
    const normalizedItems = [];
    let totalLabels = 0;
    for (const raw of items) {
      const qty = Math.max(1, Math.min(250, parseInt(raw.quantity, 10) || 1));
      totalLabels += qty;
      normalizedItems.push({ productId: raw.productId, quantity: qty });
    }
    if (totalLabels > MAX_LABELS_PER_JOB) {
      throw new AppError(
        `Maximum ${MAX_LABELS_PER_JOB} labels per print job. Please split larger batches.`,
        400,
      );
    }

    const productIds = normalizedItems.map((i) => i.productId);
    const [products, business, store] = await Promise.all([
      Product.find({ businessId, _id: { $in: productIds } }).lean(),
      Business.findById(businessId).select('name currency').lean(),
      storeId ? Store.findOne({ _id: storeId, businessId }).select('name').lean() : null,
    ]);

    const byId = new Map(products.map((p) => [String(p._id), p]));
    const expandedLabels = [];
    const jobItems = [];

    for (const reqItem of normalizedItems) {
      const prod = byId.get(String(reqItem.productId));
      if (!prod) continue;
      const code = await ensureProductHasBarcode(prod);
      jobItems.push({
        productId: prod._id,
        sku: prod.sku,
        name: prod.name,
        barcode: code,
        quantity: reqItem.quantity,
      });
      for (let c = 0; c < reqItem.quantity; c += 1) {
        expandedLabels.push({
          name: prod.name,
          sku: prod.sku,
          category: prod.category || '',
          barcode: code,
          priceText: formatPriceLabel(prod.unitPrice, business?.currency || 'NGN'),
        });
      }
    }

    if (expandedLabels.length === 0) {
      throw new AppError('No matching products found in your business', 404);
    }

    // Pre-generate QR PNG buffers once per unique barcode if QR mode is selected
    const qrBuffers = new Map();
    if (upperType === 'QR') {
      for (const ji of jobItems) {
        if (!qrBuffers.has(ji.barcode)) {
          const buf = await QRCode.toBuffer(`storler:p:${ji.barcode}`, {
            type: 'png',
            width: 240,
            margin: 1,
          });
          qrBuffers.set(ji.barcode, buf);
        }
      }
    }

    const headerBrand = store?.name
      ? `${business?.name || 'Storler'} • ${store.name}`
      : business?.name || 'Storler';

    const drawSingleLabel = (doc, label, boxX, boxY, boxW, boxH, drawBorder = false) => {
      const pad = Math.min(6, boxW * 0.045);
      const innerX = boxX + pad;
      const innerW = boxW - pad * 2;
      let y = boxY + pad;

      if (drawBorder) {
        doc.save().lineWidth(0.35).strokeColor('#CBD5E1').rect(boxX, boxY, boxW, boxH).stroke().restore();
      }

      const compact = boxH < 95;

      if (showBusinessName) {
        doc
          .font('Helvetica-Bold')
          .fontSize(compact ? 5.5 : 6.5)
          .fillColor('#475569')
          .text(headerBrand, innerX, y, { width: innerW, ellipsis: true, lineBreak: false, align: 'center' });
        y += compact ? 7.5 : 9;
      }

      if (showProductName) {
        doc
          .font('Helvetica-Bold')
          .fontSize(compact ? 7 : 8.5)
          .fillColor('#0F172A')
          .text(label.name, innerX, y, { width: innerW, ellipsis: true, lineBreak: false, align: 'center' });
        y += compact ? 9.5 : 11.5;
      }

      const footerRows = (showSku || showPrice || showCategory) ? 1 : 0;
      const footerH = footerRows ? (compact ? 10 : 12) : 0;
      const codeTextH = compact ? 8.5 : 10;
      const availableGraphicH = Math.max(18, boxY + boxH - pad - footerH - codeTextH - y - 2);

      if (upperType === 'QR') {
        const qrBuf = qrBuffers.get(label.barcode);
        const qrSize = Math.min(availableGraphicH, innerW * 0.55);
        if (qrBuf) {
          doc.image(qrBuf, innerX + (innerW - qrSize) / 2, y, { width: qrSize, height: qrSize });
        }
        y += qrSize + 1.5;
      } else {
        drawCode128Pdf(doc, label.barcode, {
          x: innerX,
          y,
          width: innerW,
          height: availableGraphicH,
          color: '#000000',
        });
        y += availableGraphicH + 1.5;
      }

      // Human-readable barcode identifier
      doc
        .font('Courier-Bold')
        .fontSize(compact ? 6.2 : 7.2)
        .fillColor('#0F172A')
        .text(label.barcode, innerX, y, { width: innerW, align: 'center', lineBreak: false });
      y += codeTextH;

      // Footer meta (SKU / Category / Price)
      if (footerRows) {
        const leftParts = [];
        if (showSku && label.sku) leftParts.push(`SKU: ${label.sku}`);
        if (showCategory && label.category) leftParts.push(label.category);
        const leftText = leftParts.join(' · ');

        if (leftText && showPrice) {
          doc
            .font('Helvetica')
            .fontSize(compact ? 5.5 : 6.5)
            .fillColor('#334155')
            .text(leftText, innerX, y, { width: innerW * 0.58, ellipsis: true, lineBreak: false });
          doc
            .font('Helvetica-Bold')
            .fontSize(compact ? 6.5 : 7.8)
            .fillColor('#0F172A')
            .text(label.priceText, innerX + innerW * 0.58, y - 0.5, {
              width: innerW * 0.42,
              align: 'right',
              lineBreak: false,
            });
        } else if (showPrice) {
          doc
            .font('Helvetica-Bold')
            .fontSize(compact ? 6.8 : 8)
            .fillColor('#0F172A')
            .text(label.priceText, innerX, y, { width: innerW, align: 'center', lineBreak: false });
        } else if (leftText) {
          doc
            .font('Helvetica')
            .fontSize(compact ? 5.8 : 6.8)
            .fillColor('#334155')
            .text(leftText, innerX, y, { width: innerW, align: 'center', ellipsis: true, lineBreak: false });
        }
      }
    };

    const pdfBuffer = await new Promise((resolve, reject) => {
      const isSheet = labelSize === 'A4_SHEET';
      const pageW = sizeCfg.widthMm * MM_TO_PT;
      const pageH = sizeCfg.heightMm * MM_TO_PT;

      const doc = new PDFDocument({
        size: [pageW, pageH],
        margin: 0,
        autoFirstPage: false,
        info: {
          Title: `${business?.name || 'Storler'} Product Barcode Labels`,
          Author: 'Storler Barcode Engine',
        },
      });

      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      if (isSheet) {
        const cols = sizeCfg.cols || 3;
        const rows = sizeCfg.rows || 8;
        const perPage = cols * rows;
        const marginX = 18;
        const marginY = 20;
        const gapX = 8;
        const gapY = 8;
        const cellW = (pageW - marginX * 2 - gapX * (cols - 1)) / cols;
        const cellH = (pageH - marginY * 2 - gapY * (rows - 1)) / rows;

        for (let idx = 0; idx < expandedLabels.length; idx += 1) {
          const posInPage = idx % perPage;
          if (posInPage === 0) doc.addPage({ size: [pageW, pageH], margin: 0 });
          const r = Math.floor(posInPage / cols);
          const c = posInPage % cols;
          const x = marginX + c * (cellW + gapX);
          const y = marginY + r * (cellH + gapY);
          drawSingleLabel(doc, expandedLabels[idx], x, y, cellW, cellH, true);
        }
      } else {
        for (const label of expandedLabels) {
          doc.addPage({ size: [pageW, pageH], margin: 0 });
          drawSingleLabel(doc, label, 0, 0, pageW, pageH, false);
        }
      }

      doc.end();
    });

    // Record print job & increment product print counts (non-blocking)
    const now = new Date();
    await BarcodePrintJob.create({
      businessId,
      storeId: storeId || null,
      printedBy: userId,
      mode: jobItems.length > 1 || totalLabels > 1 ? 'BULK' : 'SINGLE',
      labelSize: LABEL_SIZES[labelSize] ? labelSize : '50x30',
      barcodeType: upperType,
      outputFormat: 'PDF',
      totalLabels: expandedLabels.length,
      items: jobItems,
    }).catch(() => {});

    await Product.bulkWrite(
      jobItems.map((ji) => ({
        updateOne: {
          filter: { _id: ji.productId, businessId },
          update: {
            $inc: { barcodePrintCount: ji.quantity },
            $set: { lastBarcodePrintedAt: now },
          },
        },
      })),
    ).catch(() => {});

    return {
      buffer: pdfBuffer,
      totalLabels: expandedLabels.length,
      filename: `storler-barcode-labels-${labelSize.toLowerCase()}.pdf`,
    };
  }
}

module.exports = BarcodeLabelService;
module.exports.LABEL_SIZES = LABEL_SIZES;
