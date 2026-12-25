// services/businessExportService.js
// Full Business & Store Data Export Engine (Pro & Enterprise Only).
// Supports genuine Excel (.xlsx), formatted PDF, and UTF-8 RFC-4180 CSV with strict tenant & store isolation.
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const Business = require('../models/Business');
const Store = require('../models/Store');
const Category = require('../models/Category');
const Product = require('../models/Product');
const Inventory = require('../models/Inventory');
const StockMovement = require('../models/StockMovement');
const Transaction = require('../models/Transaction');
const Payment = require('../models/Payment');
const Customer = require('../models/Customer');
const Supplier = require('../models/Supplier');
const Expense = require('../models/Expense');
const Quotation = require('../models/Quotation');
const BusinessMembership = require('../models/BusinessMembership');
const BusinessExportJob = require('../models/BusinessExportJob');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');

const ALL_MODULES = [
  { key: 'business', label: 'Business & Stores' },
  { key: 'products', label: 'Products & Barcodes' },
  { key: 'inventory', label: 'Inventory & Stock Movements' },
  { key: 'sales', label: 'Sales & Transactions' },
  { key: 'payments', label: 'Payments & Refunds' },
  { key: 'customers', label: 'Customers & Suppliers' },
  { key: 'expenses', label: 'Expenses & Quotations' },
  { key: 'staff', label: 'Staff & Roles' },
];

const MAX_ROWS_PER_MODULE = 10000;
const MAX_PDF_ROWS_PER_TABLE = 120;

function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString().replace('T', ' ').slice(0, 19);
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildDateFilter(dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return null;
  const f = {};
  if (dateFrom) f.$gte = new Date(dateFrom);
  if (dateTo) f.$lte = new Date(dateTo);
  return f;
}

class BusinessExportService {
  static getAvailableModules() {
    return ALL_MODULES;
  }

  /**
   * Collects strictly tenant- & store-scoped business datasets using lean bounded queries.
   */
  static async collectDatasets({ businessId, storeId = null, modules = [], dateFrom = null, dateTo = null }) {
    const selected = new Set(
      Array.isArray(modules) && modules.length > 0
        ? modules
        : ALL_MODULES.map((m) => m.key),
    );
    const dateRange = buildDateFilter(dateFrom, dateTo);
    const storeFilter = storeId ? { storeId } : {};

    const business = await Business.findById(businessId).lean();
    if (!business) throw new AppError('Business not found', 404);

    let activeStore = null;
    if (storeId) {
      activeStore = await Store.findOne({ _id: storeId, businessId }).lean();
      if (!activeStore) throw new AppError('Store not found in this business', 404);
    }

    const sheets = [];
    const recordCounts = {};

    if (selected.has('business')) {
      const [stores, categories] = await Promise.all([
        Store.find({ businessId, ...(storeId ? { _id: storeId } : {}) }).lean(),
        Category.find({ businessId }).lean().catch(() => []),
      ]);
      sheets.push({
        name: 'Business Profile',
        columns: ['Business ID', 'Name', 'Email', 'Phone', 'Currency', 'Timezone', 'Address', 'Created At'],
        rows: [
          [
            String(business._id),
            business.name || '',
            business.email || '',
            business.phone || '',
            business.currency || 'NGN',
            business.timezone || '',
            business.address || '',
            fmtDate(business.createdAt),
          ],
        ],
      });
      sheets.push({
        name: 'Stores',
        columns: ['Store ID', 'Name', 'Code', 'Address', 'Phone', 'Active', 'Created At'],
        rows: stores.map((s) => [
          String(s._id),
          s.name || '',
          s.code || '',
          typeof s.address === 'string' ? s.address : [s.address?.street, s.address?.city, s.address?.state].filter(Boolean).join(', '),
          s.phone || '',
          s.isActive !== false ? 'Yes' : 'No',
          fmtDate(s.createdAt),
        ]),
      });
      if (categories.length > 0) {
        sheets.push({
          name: 'Categories',
          columns: ['Category ID', 'Name', 'Active', 'Created At'],
          rows: categories.map((c) => [String(c._id), c.name, c.isActive !== false ? 'Yes' : 'No', fmtDate(c.createdAt)]),
        });
      }
      recordCounts.stores = stores.length;
    }

    if (selected.has('products')) {
      const products = await Product.find({ businessId, ...storeFilter })
        .sort({ createdAt: -1 })
        .limit(MAX_ROWS_PER_MODULE)
        .lean();
      sheets.push({
        name: 'Products',
        columns: ['Product ID', 'SKU', 'Barcode', 'Name', 'Category', 'Subcategory', 'Unit Price', 'Cost Price', 'Tax (%)', 'Unit', 'Active', 'Store ID', 'Created At'],
        rows: products.map((p) => [
          String(p._id),
          p.sku || '',
          p.barcode || '',
          p.name || '',
          p.category || '',
          p.subCategory || '',
          Number(p.unitPrice || 0),
          Number(p.costPrice || 0),
          Number(p.taxRate || 0),
          p.unitOfMeasure || 'each',
          p.isActive !== false ? 'Yes' : 'No',
          p.storeId ? String(p.storeId) : '',
          fmtDate(p.createdAt),
        ]),
      });
      recordCounts.products = products.length;
    }

    if (selected.has('inventory')) {
      const [inventories, movements] = await Promise.all([
        Inventory.find({ businessId, ...storeFilter })
          .populate('productId', 'name sku barcode')
          .limit(MAX_ROWS_PER_MODULE)
          .lean(),
        StockMovement.find({
          businessId,
          ...storeFilter,
          ...(dateRange ? { createdAt: dateRange } : {}),
        })
          .sort({ createdAt: -1 })
          .limit(MAX_ROWS_PER_MODULE)
          .lean()
          .catch(() => []),
      ]);
      sheets.push({
        name: 'Inventory',
        columns: ['Inventory ID', 'Product ID', 'Product Name', 'SKU', 'Store ID', 'Quantity', 'Reserved', 'Available', 'Reorder Point', 'Updated At'],
        rows: inventories.map((i) => {
          const qty = Number(i.quantity || 0);
          const res = Number(i.reservedQuantity || 0);
          return [
            String(i._id),
            String(i.productId?._id || i.productId || ''),
            i.productId?.name || '',
            i.productId?.sku || '',
            String(i.storeId || ''),
            qty,
            res,
            Math.max(0, qty - res),
            Number(i.reorderPoint || 0),
            fmtDate(i.updatedAt),
          ];
        }),
      });
      sheets.push({
        name: 'Stock Movements',
        columns: ['Movement ID', 'Product ID', 'Store ID', 'Type', 'Delta', 'Before', 'After', 'Reason', 'Date'],
        rows: movements.map((m) => [
          String(m._id),
          String(m.productId || ''),
          String(m.storeId || ''),
          m.type || '',
          Number(m.quantityDelta || 0),
          Number(m.beforeQuantity || 0),
          Number(m.afterQuantity || 0),
          m.reason || '',
          fmtDate(m.createdAt),
        ]),
      });
      recordCounts.inventory = inventories.length;
      recordCounts.stockMovements = movements.length;
    }

    if (selected.has('sales')) {
      const txns = await Transaction.find({
        businessId,
        ...storeFilter,
        ...(dateRange ? { createdAt: dateRange } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(MAX_ROWS_PER_MODULE)
        .lean();
      sheets.push({
        name: 'Sales & Transactions',
        columns: ['Transaction ID', 'Number', 'Status', 'Payment Status', 'Items Count', 'Subtotal', 'Discount', 'Tax', 'Total Amount', 'Store ID', 'Date'],
        rows: txns.map((t) => [
          String(t._id),
          t.transactionNumber || '',
          t.status || '',
          t.paymentStatus || '',
          Array.isArray(t.items) ? t.items.length : 0,
          Number(t.subtotal || 0),
          Number(t.discountAmount || 0),
          Number(t.taxTotal || 0),
          Number(t.totalAmount || 0),
          String(t.storeId || ''),
          fmtDate(t.createdAt),
        ]),
      });
      recordCounts.transactions = txns.length;
    }

    if (selected.has('payments')) {
      const payments = await Payment.find({
        businessId,
        ...storeFilter,
        ...(dateRange ? { createdAt: dateRange } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(MAX_ROWS_PER_MODULE)
        .lean();
      sheets.push({
        name: 'Payments',
        columns: ['Payment ID', 'Payment Number', 'Transaction ID', 'Method', 'Status', 'Amount', 'Amount Paid', 'Change', 'Refund Reason', 'Date'],
        rows: payments.map((p) => [
          String(p._id),
          p.paymentNumber || '',
          String(p.transactionId || ''),
          p.paymentMethod || '',
          p.status || '',
          Number(p.amount || 0),
          Number(p.amountPaid || p.amount || 0),
          Number(p.changeAmount || 0),
          p.refundReason || '',
          fmtDate(p.createdAt),
        ]),
      });
      recordCounts.payments = payments.length;
    }

    if (selected.has('customers')) {
      const [customers, suppliers] = await Promise.all([
        Customer.find({ businessId }).limit(MAX_ROWS_PER_MODULE).lean().catch(() => []),
        Supplier.find({ businessId }).limit(MAX_ROWS_PER_MODULE).lean().catch(() => []),
      ]);
      sheets.push({
        name: 'Customers',
        columns: ['Customer ID', 'Name', 'Email', 'Phone', 'Address', 'Balance', 'Created At'],
        rows: customers.map((c) => [
          String(c._id),
          c.name || '',
          c.email || '',
          c.phone || '',
          c.address || '',
          Number(c.creditBalance || c.balance || 0),
          fmtDate(c.createdAt),
        ]),
      });
      sheets.push({
        name: 'Suppliers',
        columns: ['Supplier ID', 'Name', 'Contact', 'Email', 'Phone', 'Address', 'Created At'],
        rows: suppliers.map((s) => [
          String(s._id),
          s.name || '',
          s.contactName || '',
          s.email || '',
          s.phone || '',
          s.address || '',
          fmtDate(s.createdAt),
        ]),
      });
      recordCounts.customers = customers.length;
      recordCounts.suppliers = suppliers.length;
    }

    if (selected.has('expenses')) {
      const [expenses, quotations] = await Promise.all([
        Expense.find({
          businessId,
          ...storeFilter,
          ...(dateRange ? { date: dateRange } : {}),
        })
          .sort({ date: -1 })
          .limit(MAX_ROWS_PER_MODULE)
          .lean()
          .catch(() => []),
        Quotation.find({
          businessId,
          ...storeFilter,
          ...(dateRange ? { createdAt: dateRange } : {}),
        })
          .sort({ createdAt: -1 })
          .limit(MAX_ROWS_PER_MODULE)
          .lean()
          .catch(() => []),
      ]);
      sheets.push({
        name: 'Expenses',
        columns: ['Expense ID', 'Category', 'Description', 'Amount', 'Method', 'Status', 'Reference', 'Store ID', 'Date'],
        rows: expenses.map((e) => [
          String(e._id),
          e.category || '',
          e.description || '',
          Number(e.amount || 0),
          e.paymentMethod || '',
          e.status || '',
          e.reference || '',
          String(e.storeId || ''),
          fmtDate(e.date || e.createdAt),
        ]),
      });
      sheets.push({
        name: 'Quotations',
        columns: ['Quotation ID', 'Number', 'Customer', 'Status', 'Subtotal', 'Tax', 'Total', 'Valid Until', 'Created At'],
        rows: quotations.map((q) => [
          String(q._id),
          q.quotationNumber || '',
          q.customerSnapshot?.name || '',
          q.status || '',
          Number(q.subtotal || 0),
          Number(q.taxTotal || 0),
          Number(q.grandTotal || q.totalAmount || 0),
          fmtDate(q.validUntil),
          fmtDate(q.createdAt),
        ]),
      });
      recordCounts.expenses = expenses.length;
      recordCounts.quotations = quotations.length;
    }

    if (selected.has('staff')) {
      const memberships = await BusinessMembership.find({ businessId })
        .populate('userId', 'firstName lastName email phone role isActive lastLogin')
        .lean();
      sheets.push({
        name: 'Staff',
        columns: ['User ID', 'First Name', 'Last Name', 'Email', 'Phone', 'Business Role', 'Operational Role', 'Status', 'Last Login'],
        rows: memberships.map((m) => [
          String(m.userId?._id || m.userId || ''),
          m.userId?.firstName || '',
          m.userId?.lastName || '',
          m.userId?.email || '',
          m.userId?.phone || '',
          m.role || '',
          m.legacyRole || m.userId?.role || '',
          m.status || '',
          fmtDate(m.userId?.lastLogin),
        ]),
      });
      recordCounts.staff = memberships.length;
    }

    return { business, activeStore, sheets, recordCounts };
  }

  static async generateExport({
    businessId,
    storeId = null,
    userId,
    userRole = null,
    format = 'XLSX',
    modules = [],
    dateFrom = null,
    dateTo = null,
    ip = '',
    userAgent = '',
  }) {
    const upperFormat = String(format || 'XLSX').toUpperCase();
    if (!['PDF', 'XLSX', 'CSV'].includes(upperFormat)) {
      throw new AppError('Unsupported export format. Use PDF, XLSX, or CSV.', 400);
    }

    const job = await BusinessExportJob.create({
      businessId,
      storeId: storeId || null,
      scope: storeId ? 'SINGLE_STORE' : 'ENTIRE_BUSINESS',
      requestedBy: userId,
      format: upperFormat,
      modules: Array.isArray(modules) && modules.length > 0 ? modules : ALL_MODULES.map((m) => m.key),
      dateFrom: dateFrom ? new Date(dateFrom) : null,
      dateTo: dateTo ? new Date(dateTo) : null,
      status: 'PROCESSING',
    });

    try {
      const { business, activeStore, sheets, recordCounts } = await this.collectDatasets({
        businessId,
        storeId,
        modules,
        dateFrom,
        dateTo,
      });

      const safeSlug = String(business.name || 'storler')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32);
      const stamp = new Date().toISOString().slice(0, 10);

      let buffer;
      let contentType;
      let filename;

      if (upperFormat === 'XLSX') {
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'Storler Platform';
        workbook.created = new Date();

        for (const sheet of sheets) {
          const ws = workbook.addWorksheet(sheet.name.slice(0, 31), {
            views: [{ state: 'frozen', ySplit: 1 }],
          });
          ws.addRow(sheet.columns);
          const headerRow = ws.getRow(1);
          headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };

          for (const r of sheet.rows) {
            ws.addRow(r);
          }

          ws.columns.forEach((col, i) => {
            col.width = Math.min(36, Math.max(14, String(sheet.columns[i] || '').length + 6));
          });
          if (sheet.columns.length > 0) {
            ws.autoFilter = {
              from: { row: 1, column: 1 },
              to: { row: Math.max(1, sheet.rows.length + 1), column: sheet.columns.length },
            };
          }
        }

        const arrBuf = await workbook.xlsx.writeBuffer();
        buffer = Buffer.from(arrBuf);
        contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        filename = `${safeSlug}-export-${stamp}.xlsx`;
      } else if (upperFormat === 'CSV') {
        const lines = [];
        for (const sheet of sheets) {
          if (sheets.length > 1) {
            lines.push(`# SECTION: ${sheet.name}`);
          }
          lines.push(sheet.columns.map(escapeCsvCell).join(','));
          for (const r of sheet.rows) {
            lines.push(r.map(escapeCsvCell).join(','));
          }
          if (sheets.length > 1) lines.push('');
        }
        // UTF-8 BOM ensures Excel opens UTF-8 characters & currency symbols cleanly
        buffer = Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
        contentType = 'text/csv; charset=utf-8';
        filename = `${safeSlug}-export-${stamp}.csv`;
      } else {
        buffer = await new Promise((resolve, reject) => {
          const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true });
          const chunks = [];
          doc.on('data', (c) => chunks.push(c));
          doc.on('end', () => resolve(Buffer.concat(chunks)));
          doc.on('error', reject);

          // Cover / Header
          doc.font('Helvetica-Bold').fontSize(18).fillColor('#0F172A').text(business.name || 'Storler Business Export');
          doc.font('Helvetica').fontSize(10).fillColor('#475569').text(
            `Scope: ${activeStore ? `Store — ${activeStore.name}` : 'Entire Business'}  |  Currency: ${business.currency || 'NGN'}  |  Generated: ${fmtDate(new Date())}`,
          );
          if (dateFrom || dateTo) {
            doc.text(`Date Range: ${dateFrom ? fmtDate(dateFrom) : 'Start'} to ${dateTo ? fmtDate(dateTo) : 'Present'}`);
          }
          doc.moveDown(0.8);

          // Summary Counts
          doc.font('Helvetica-Bold').fontSize(11).fillColor('#4F46E5').text('Export Summary');
          doc.font('Helvetica').fontSize(9).fillColor('#1E293B');
          Object.entries(recordCounts).forEach(([k, v]) => {
            doc.text(`• ${k}: ${Number(v).toLocaleString()} records`);
          });
          doc.moveDown(0.8);

          // Sections
          for (const sheet of sheets) {
            if (doc.y > 720) doc.addPage();
            doc.font('Helvetica-Bold').fontSize(12).fillColor('#0F172A').text(sheet.name);
            doc.moveDown(0.25);

            const maxCols = Math.min(sheet.columns.length, 6);
            const colWidth = (doc.page.width - 72) / maxCols;
            const startX = 36;

            // Table header
            doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#FFFFFF');
            doc.rect(startX, doc.y, doc.page.width - 72, 16).fill('#4F46E5');
            const headerY = doc.y + 4;
            for (let c = 0; c < maxCols; c += 1) {
              doc.fillColor('#FFFFFF').text(String(sheet.columns[c]), startX + c * colWidth + 3, headerY, {
                width: colWidth - 6,
                ellipsis: true,
                lineBreak: false,
              });
            }
            doc.y = headerY + 14;

            const displayRows = sheet.rows.slice(0, MAX_PDF_ROWS_PER_TABLE);
            for (let rIdx = 0; rIdx < displayRows.length; rIdx += 1) {
              if (doc.y > 770) doc.addPage();
              const rowY = doc.y;
              if (rIdx % 2 === 1) {
                doc.rect(startX, rowY - 1, doc.page.width - 72, 14).fill('#F8FAFC');
              }
              doc.font('Helvetica').fontSize(7.2).fillColor('#1E293B');
              for (let c = 0; c < maxCols; c += 1) {
                doc.text(String(displayRows[rIdx][c] ?? ''), startX + c * colWidth + 3, rowY + 2, {
                  width: colWidth - 6,
                  ellipsis: true,
                  lineBreak: false,
                });
              }
              doc.y = rowY + 14;
            }

            if (sheet.rows.length > MAX_PDF_ROWS_PER_TABLE) {
              doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#64748B').text(
                `Showing first ${MAX_PDF_ROWS_PER_TABLE} of ${sheet.rows.length} rows in PDF. Export as Excel (.xlsx) or CSV for complete row-level data.`,
              );
            }
            doc.moveDown(0.8);
          }

          // Footer page numbers (lineBreak: false prevents PDFKit from adding blank overflow pages)
          const range = doc.bufferedPageRange();
          for (let i = range.start; i < range.start + range.count; i += 1) {
            doc.switchToPage(i);
            const savedBottom = doc.page.margins.bottom;
            doc.page.margins.bottom = 0;
            doc.font('Helvetica').fontSize(8).fillColor('#94A3B8').text(
              `Storler Confidential Business Export — Page ${i + 1} of ${range.count}`,
              36,
              doc.page.height - 24,
              { align: 'center', width: doc.page.width - 72, lineBreak: false },
            );
            doc.page.margins.bottom = savedBottom;
          }

          doc.end();
        });
        contentType = 'application/pdf';
        filename = `${safeSlug}-export-${stamp}.pdf`;
      }

      job.status = 'COMPLETED';
      job.recordCounts = recordCounts;
      job.fileSizeBytes = buffer.length;
      job.completedAt = new Date();
      await job.save();

      await AuditLog.create({
        businessId,
        actorId: userId,
        actorRole: userRole,
        action: 'EXPORT',
        resourceType: 'Business',
        resourceId: businessId,
        storeId: storeId || null,
        details: {
          after: { format: upperFormat, scope: job.scope, modules: job.modules, recordCounts, fileSizeBytes: buffer.length },
          metadata: { ipAddress: ip, userAgent, exportJobId: job._id },
        },
      }).catch(() => {});

      return { buffer, contentType, filename, jobId: job._id, recordCounts };
    } catch (err) {
      job.status = 'FAILED';
      job.error = err.message;
      await job.save().catch(() => {});
      throw err;
    }
  }
}

module.exports = BusinessExportService;
