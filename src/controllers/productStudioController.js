const AIProductStudioService = require('../services/aiProductStudioService');
const CloudinaryService = require('../services/cloudinaryService');
const SubscriptionService = require('../services/subscriptionService');

exports.getMeta = async (req, res) => {
  try {
    const meta = AIProductStudioService.getStylesAndProfiles();
    const hasFeature = await SubscriptionService.hasFeature(req.businessId, 'aiProductStudio');
    const limit = await SubscriptionService.getLimit(req.businessId, 'aiEnhancementsPerMonth');
    const usage = hasFeature ? await SubscriptionService.getUsage(req.businessId, 'aiEnhancementsPerMonth') : 0;

    res.json({
      success: true,
      data: {
        ...meta,
        cloudinaryConfigured: CloudinaryService.getConfig().isConfigured,
        entitlement: {
          aiProductStudio: hasFeature,
          monthlyLimit: limit,
          monthlyUsed: usage,
          remaining: limit === -1 ? -1 : Math.max(0, limit - usage),
        },
      },
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getSignedUploadParams = async (req, res) => {
  try {
    const { productId, stage } = req.body || {};
    const params = CloudinaryService.createSignedUploadParams({
      businessId: req.businessId,
      storeId: req.activeStoreId || req.user?.storeId,
      productId,
      stage,
    });
    res.json({ success: true, data: params });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.uploadAndProcess = async (req, res) => {
  try {
    const {
      productId,
      style = 'AUTO STUDIO',
      category = '',
      productName = '',
      description = '',
      autoEnhance = 'true',
      imageUrl = null,
      imageIndex = 0,
    } = req.body || {};

    const result = await AIProductStudioService.initiateUpload({
      businessId: req.businessId,
      storeId: req.activeStoreId || req.user?.storeId,
      productId: productId || null,
      userId: req.user._id,
      fileBuffer: req.file?.buffer || null,
      mimeType: req.file?.mimetype || 'image/jpeg',
      filename: req.file?.originalname || 'product.jpg',
      externalImageUrl: imageUrl,
      style,
      category,
      productName,
      description,
      autoEnhance: String(autoEnhance) !== 'false',
      imageIndex: Number(imageIndex) || 0,
    });

    res.status(201).json({ success: true, data: result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, error: err.errorCode, message: err.message });
  }
};

exports.reprocess = async (req, res) => {
  try {
    const { productId, jobId, style = 'AUTO STUDIO', category = null } = req.body || {};
    const job = await AIProductStudioService.reprocess({
      businessId: req.businessId,
      userId: req.user._id,
      productId,
      jobId,
      style,
      category,
    });
    res.status(202).json({ success: true, data: job });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, error: err.errorCode, message: err.message });
  }
};

exports.approve = async (req, res) => {
  try {
    const { productId, jobId } = req.body || {};
    const data = await AIProductStudioService.approveEnhancedImage({
      businessId: req.businessId,
      userId: req.user._id,
      productId: productId || req.params.productId,
      jobId,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.restoreOriginal = async (req, res) => {
  try {
    const { productId } = req.body || {};
    const data = await AIProductStudioService.restoreOriginalImage({
      businessId: req.businessId,
      userId: req.user._id,
      productId: productId || req.params.productId,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.cancelJob = async (req, res) => {
  try {
    const job = await AIProductStudioService.cancelJob({
      businessId: req.businessId,
      jobId: req.params.jobId,
    });
    res.json({ success: true, data: job });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.deleteImages = async (req, res) => {
  try {
    const scope = req.query.scope || req.body?.scope || 'all';
    const data = await AIProductStudioService.deleteProductImages({
      businessId: req.businessId,
      productId: req.params.productId,
      scope,
    });
    res.json({ success: true, data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.getJob = async (req, res) => {
  try {
    const job = await AIProductStudioService.getJob({
      businessId: req.businessId,
      jobId: req.params.jobId,
    });
    res.json({ success: true, data: job });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

exports.listJobs = async (req, res) => {
  try {
    const jobs = await AIProductStudioService.listJobs({
      businessId: req.businessId,
      productId: req.query.productId || null,
      limit: req.query.limit || 25,
    });
    res.json({ success: true, data: jobs });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
