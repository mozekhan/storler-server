// utils/code128Encoder.js
// Pure-JS ISO/IEC 15417 Code 128B encoder + crisp SVG & PDFKit vector renderers.
// Zero native binary dependencies; works identically on Linux, Windows, and macOS.

// Standard ISO/IEC 15417 Code 128 bar/space module widths (each 11 modules, Stop = 13 modules)
const CODE128_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112',
];

const START_B = 104;
const STOP_CODE = 106;

function sanitizeCode128Text(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^\x20-\x7E]/g, '');
}

/**
 * Encodes printable ASCII text using Code 128B into vector bar rectangles.
 * @returns {{ text: string, bars: Array<{ x: number, w: number }>, totalModules: number, quietZone: number }}
 */
function encodeCode128(rawText, quietZone = 10) {
  const text = sanitizeCode128Text(rawText);
  if (!text) {
    throw new Error('Cannot encode empty barcode value');
  }

  const values = [START_B];
  let checksum = START_B;

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i) - 32;
    if (code < 0 || code > 94) {
      throw new Error(`Unsupported Code 128B character at position ${i}`);
    }
    values.push(code);
    checksum += code * (i + 1);
  }

  values.push(checksum % 103);
  values.push(STOP_CODE);

  const bars = [];
  let cursor = quietZone;

  for (const val of values) {
    const pattern = CODE128_PATTERNS[val];
    for (let j = 0; j < pattern.length; j += 1) {
      const width = Number(pattern[j]);
      if (j % 2 === 0) {
        bars.push({ x: cursor, w: width });
      }
      cursor += width;
    }
  }

  const totalModules = cursor + quietZone;
  return { text, bars, totalModules, quietZone };
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders a crisp, physically scannable Code 128 SVG string.
 */
function renderCode128Svg(
  rawText,
  {
    moduleWidth = 2,
    barHeight = 64,
    showText = true,
    fontSize = 13,
    paddingY = 6,
    background = '#FFFFFF',
    foreground = '#000000',
  } = {},
) {
  const { text, bars, totalModules } = encodeCode128(rawText, 10);
  const svgWidth = Math.ceil(totalModules * moduleWidth);
  const textHeight = showText ? fontSize + 8 : 0;
  const svgHeight = Math.ceil(barHeight + paddingY * 2 + textHeight);

  const rects = bars
    .map(
      (b) =>
        `<rect x="${(b.x * moduleWidth).toFixed(2)}" y="${paddingY}" width="${(
          b.w * moduleWidth
        ).toFixed(2)}" height="${barHeight}" fill="${foreground}"/>`,
    )
    .join('');

  const textEl = showText
    ? `<text x="${(svgWidth / 2).toFixed(2)}" y="${
        paddingY + barHeight + fontSize + 2
      }" text-anchor="middle" font-family="monospace, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="${foreground}" letter-spacing="1">${escapeXml(
        text,
      )}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}"><rect width="100%" height="100%" fill="${background}"/>${rects}${textEl}</svg>`;
}

/**
 * Draws crisp vector Code 128 bars directly onto a PDFKit document.
 */
function drawCode128Pdf(doc, rawText, { x, y, width, height, color = '#000000' }) {
  const { bars, totalModules } = encodeCode128(rawText, 8);
  const scale = width / totalModules;

  doc.save();
  doc.fillColor(color);
  for (const bar of bars) {
    doc.rect(x + bar.x * scale, y, bar.w * scale, height).fill();
  }
  doc.restore();
}

module.exports = {
  encodeCode128,
  renderCode128Svg,
  drawCode128Pdf,
  sanitizeCode128Text,
};
