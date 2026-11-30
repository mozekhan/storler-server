// controllers/platformAuditController.js
const AuditLog = require('../models/AuditLog');

exports.list = async (req, res) => {
  try {
    const { page = 1, limit = 50, search, action, severity, startDate, endDate } = req.query;

    const filter = { 'details.metadata.scope': 'platform' };
    if (action) filter.action = action;
    if (severity) filter.severity = severity;
    if (search) {
      filter.$or = [
        { 'details.metadata.action': { $regex: search, $options: 'i' } },
        { resourceType: { $regex: search, $options: 'i' } },
      ];
    }
    if (startDate || endDate) {
      filter.timestamp = {};
      if (startDate) filter.timestamp.$gte = new Date(startDate);
      if (endDate) filter.timestamp.$lte = new Date(endDate);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [logs, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: {
        logs,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};