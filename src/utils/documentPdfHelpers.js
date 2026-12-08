const PDFDocument = require('pdfkit');
const sharp = require('sharp');
const CloudinaryService = require('../services/cloudinaryService');

function formatMoney(amount, currency = 'NGN') {
  const num = Number(amount || 0);
  const symbolMap = {
    NGN: 'NGN ',
    USD: '$',
    EUR: 'EUR ',
    GBP: 'GBP ',
    GHS: 'GHS ',
    KES: 'KES ',
  };
  const prefix = symbolMap[String(currency || 'NGN').toUpperCase()] || `${currency} `;
  return `${prefix}${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function safeColor(hex, fallback = '#5145CD') {
  const s = String(hex || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : fallback;
}

/**
 * Fetch image URL and convert to PDFKit-compatible PNG/JPEG buffer (PDFKit only supports PNG & JPEG).
 */
async function loadPdfImageBuffer(url, maxDim = 320) {
  if (!url) return null;
  try {
    const raw = await CloudinaryService.fetchImageBuffer(url, 12000);
    if (!raw) return null;
    const pngBuf = await sharp(raw, { failOnError: false })
      .rotate()
      .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    return pngBuf;
  } catch {
    return null;
  }
}

/**
 * Render a clean document stream into a Promise<Buffer>.
 */
function renderPdfToBuffer(buildFn, docOptions = { size: 'A4', margin: 40, bufferPages: true }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument(docOptions);
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    Promise.resolve(buildFn(doc))
      .then(() => doc.end())
      .catch(reject);
  });
}

function drawFooterPagination(doc, footerText = 'Generated with Storler Enterprise') {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const pageW = doc.page.width;
    const bottomY = doc.page.height - 28;
    doc.save();
    doc.strokeColor('#E2E8F0').lineWidth(0.5).moveTo(40, bottomY - 6).lineTo(pageW - 40, bottomY - 6).stroke();
    doc.fontSize(8).fillColor('#64748B').font('Helvetica');
    doc.text(footerText, 40, bottomY, { width: pageW - 180, align: 'left', lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, pageW - 140, bottomY, { width: 100, align: 'right', lineBreak: false });
    doc.restore();
  }
}

module.exports = {
  formatMoney,
  safeColor,
  loadPdfImageBuffer,
  renderPdfToBuffer,
  drawFooterPagination,
};
