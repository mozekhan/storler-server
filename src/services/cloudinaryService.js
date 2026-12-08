const crypto = require('crypto');
const sharp = require('sharp');
const { AppError } = require('../middleware/errorHandler');

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'tiff', 'gif']);
const MAX_FILE_BYTES = Number(process.env.MAX_PRODUCT_IMAGE_BYTES || 12 * 1024 * 1024); // 12 MB
const MIN_DIMENSION_PX = 120;
const MAX_DIMENSION_PX = 10000;

class CloudinaryService {
  getConfig() {
    let cloudName = process.env.CLOUDINARY_CLOUD_NAME || '';
    let apiKey = process.env.CLOUDINARY_API_KEY || '';
    let apiSecret = process.env.CLOUDINARY_API_SECRET || '';

    if ((!cloudName || !apiKey || !apiSecret) && process.env.CLOUDINARY_URL) {
      try {
        const parsed = new URL(process.env.CLOUDINARY_URL);
        cloudName = cloudName || parsed.hostname;
        apiKey = apiKey || decodeURIComponent(parsed.username);
        apiSecret = apiSecret || decodeURIComponent(parsed.password);
      } catch {
        // Ignore malformed CLOUDINARY_URL
      }
    }

    return {
      cloudName: cloudName.trim(),
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
      isConfigured: Boolean(cloudName.trim() && apiKey.trim() && apiSecret.trim()),
      aiBackgroundRemovalEnabled: process.env.CLOUDINARY_AI_BG_REMOVAL !== 'false',
      aiGenerativeBackgroundEnabled: process.env.CLOUDINARY_AI_GEN_BG === 'true',
    };
  }

  /**
   * Build deterministic folder scoped strictly by tenant -> store -> product.
   */
  buildAssetFolder({ businessId, storeId, productId, stage = 'original' }) {
    const safeBiz = String(businessId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '');
    const safeStore = String(storeId || 'shared').replace(/[^a-zA-Z0-9_-]/g, '');
    const safeProd = String(productId || 'draft').replace(/[^a-zA-Z0-9_-]/g, '');
    const safeStage = stage === 'enhanced' ? 'enhanced' : 'original';
    return `storler/tenants/${safeBiz}/stores/${safeStore}/products/${safeProd}/${safeStage}`;
  }

  buildPublicId({ businessId, storeId, productId, stage = 'original' }) {
    const folder = this.buildAssetFolder({ businessId, storeId, productId, stage });
    const uid = crypto.randomBytes(6).toString('hex');
    return `${folder}/${Date.now()}_${uid}`;
  }

  /**
   * Verify a Cloudinary public_id belongs strictly to the requesting business tenant.
   */
  assertTenantOwnership(publicId, businessId) {
    if (!publicId || !businessId) return false;
    const expectedPrefix = `storler/tenants/${String(businessId).replace(/[^a-zA-Z0-9_-]/g, '')}/`;
    if (!String(publicId).startsWith(expectedPrefix)) {
      throw new AppError('Unauthorized image asset access across tenant boundary', 403);
    }
    return true;
  }

  /**
   * Generate Cloudinary SHA-1 signature from sorted non-empty params + api_secret.
   */
  signParams(params, apiSecret) {
    const entries = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`);
    const payload = `${entries.join('&')}${apiSecret}`;
    return crypto.createHash('sha1').update(payload).digest('hex');
  }

  /**
   * Create signed direct-upload parameters for clients (never leaks apiSecret).
   */
  createSignedUploadParams({ businessId, storeId, productId, stage = 'original' }) {
    const cfg = this.getConfig();
    if (!cfg.isConfigured) {
      throw new AppError('Cloudinary direct upload is not configured on this server', 503);
    }
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = this.buildAssetFolder({ businessId, storeId, productId, stage });
    const public_id = `img_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const signature = this.signParams({ folder, public_id, timestamp }, cfg.apiSecret);

    return {
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      timestamp,
      folder,
      publicId: `${folder}/${public_id}`,
      leafPublicId: public_id,
      signature,
      uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`,
    };
  }

  /**
   * Validate MIME type, byte size, and image dimensions using sharp.
   * Normalizes EXIF orientation and converts unsupported formats if needed.
   */
  async validateAndInspectImage(buffer, declaredMimeType = '', filename = '') {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AppError('Image file is empty or missing', 400);
    }
    if (buffer.length > MAX_FILE_BYTES) {
      throw new AppError(
        `Image exceeds maximum allowed size of ${Math.round(MAX_FILE_BYTES / (1024 * 1024))}MB`,
        400,
      );
    }

    const mime = String(declaredMimeType || '').toLowerCase().trim();
    const ext = String(filename || '').split('.').pop()?.toLowerCase() || '';
    const isHeicExt = ext === 'heic' || ext === 'heif';

    if (mime && !ALLOWED_MIME_TYPES.has(mime) && !isHeicExt) {
      throw new AppError(
        'Unsupported image format. Please upload JPEG, PNG, WebP, or HEIC.',
        400,
      );
    }

    let metadata;
    let normalizedBuffer = buffer;
    try {
      const instance = sharp(buffer, { failOnError: false }).rotate();
      metadata = await instance.metadata();
      if (metadata?.format && !ALLOWED_SHARP_FORMATS.has(metadata.format.toLowerCase())) {
        throw new AppError(`Unsupported image format: ${metadata.format}`, 400);
      }
      if (metadata?.width && metadata?.height) {
        if (metadata.width < MIN_DIMENSION_PX || metadata.height < MIN_DIMENSION_PX) {
          throw new AppError(
            `Image resolution too low (${metadata.width}x${metadata.height}). Minimum is ${MIN_DIMENSION_PX}x${MIN_DIMENSION_PX}px.`,
            400,
          );
        }
        if (metadata.width > MAX_DIMENSION_PX || metadata.height > MAX_DIMENSION_PX) {
          throw new AppError(
            `Image dimensions too large (${metadata.width}x${metadata.height}). Maximum is ${MAX_DIMENSION_PX}x${MAX_DIMENSION_PX}px.`,
            400,
          );
        }
      }
      // Re-orient EXIF without stripping quality if standard web format
      if (metadata?.orientation && metadata.orientation > 1) {
        normalizedBuffer = await instance.toBuffer();
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      // HEIC buffers on Windows/Linux builds without libheif can still be uploaded directly to Cloudinary
      if (mime === 'image/heic' || mime === 'image/heif' || isHeicExt) {
        return {
          buffer,
          width: null,
          height: null,
          format: 'heic',
          bytes: buffer.length,
          hasAlpha: false,
          isHeicPassthrough: true,
        };
      }
      throw new AppError('Invalid or corrupted image file', 400);
    }

    return {
      buffer: normalizedBuffer,
      width: metadata.width || null,
      height: metadata.height || null,
      format: (metadata.format || ext || 'jpeg').toLowerCase(),
      bytes: normalizedBuffer.length,
      hasAlpha: Boolean(metadata.hasAlpha),
      isHeicPassthrough: false,
    };
  }

  /**
   * Upload an image buffer or remote image URL cleanly via signed Cloudinary Upload API.
   */
  async uploadToCloudinary(sourceBufferOrUrl, { businessId, storeId, productId, stage = 'original', filename = 'product.png', mimeType = 'image/png', eager = undefined }) {
    const cfg = this.getConfig();
    if (!cfg.isConfigured) {
      throw new AppError('Cloudinary is not configured', 503);
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const fullPublicId = this.buildPublicId({ businessId, storeId, productId, stage });
    const signPayload = {
      public_id: fullPublicId,
      timestamp,
    };
    if (eager) signPayload.eager = eager;
    const signature = this.signParams(signPayload, cfg.apiSecret);

    const form = new FormData();
    if (Buffer.isBuffer(sourceBufferOrUrl)) {
      const blob = new Blob([sourceBufferOrUrl], { type: mimeType || 'image/png' });
      form.append('file', blob, filename);
    } else {
      form.append('file', String(sourceBufferOrUrl));
    }
    form.append('api_key', cfg.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('public_id', fullPublicId);
    if (eager) form.append('eager', eager);
    form.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(45000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      throw new AppError(data?.error?.message || 'Cloudinary upload failed', 502);
    }

    return {
      url: data.secure_url || data.url,
      publicId: data.public_id,
      width: data.width,
      height: data.height,
      format: data.format,
      bytes: data.bytes,
      eager: data.eager || [],
    };
  }

  /**
   * Build deterministic Cloudinary transformation URLs on top of an existing publicId.
   */
  buildTransformationUrl(publicId, transformations = [], format = 'png') {
    const cfg = this.getConfig();
    if (!cfg.cloudName || !publicId) return null;
    const chain = transformations.filter(Boolean).join('/');
    return `https://res.cloudinary.com/${cfg.cloudName}/image/upload/${chain}/${publicId}.${format}`;
  }

  /**
   * Destroy a Cloudinary asset with strict tenant prefix verification.
   */
  async destroyAsset(publicId, businessId) {
    if (!publicId) return { result: 'skipped' };
    this.assertTenantOwnership(publicId, businessId);

    const cfg = this.getConfig();
    if (!cfg.isConfigured) {
      return { result: 'local_skipped' };
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = this.signParams({ public_id: publicId, timestamp }, cfg.apiSecret);

    const form = new FormData();
    form.append('public_id', publicId);
    form.append('api_key', cfg.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/destroy`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    return data;
  }

  /**
   * Safely fetch an image URL as a Buffer (for PDFKit or Sharp post-processing).
   */
  async fetchImageBuffer(imageUrl, timeoutMs = 20000) {
    if (!imageUrl) return null;
    if (String(imageUrl).startsWith('data:image/')) {
      const base64 = String(imageUrl).split(',')[1];
      return base64 ? Buffer.from(base64, 'base64') : null;
    }
    const res = await fetch(imageUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const arrBuf = await res.arrayBuffer();
    if (arrBuf.byteLength > MAX_FILE_BYTES) return null;
    return Buffer.from(arrBuf);
  }
}

module.exports = new CloudinaryService();
module.exports.ALLOWED_MIME_TYPES = ALLOWED_MIME_TYPES;
module.exports.MAX_FILE_BYTES = MAX_FILE_BYTES;
module.exports.MIN_DIMENSION_PX = MIN_DIMENSION_PX;
