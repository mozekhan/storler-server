#!/usr/bin/env node
/**
 * Reproducible Storler Complete User Manual PDF Generator
 *
 * - Pulls live subscription plan limits & feature flags directly from src/config/planDefaults.js
 * - Embeds official Storler brand assets from storler-public-web/public/storler-brand-assets
 * - Embeds genuine verified application screenshots from storler-public-web/public/images
 * - Generates a print-ready HTML manual and renders it to PDF via Headless Chrome/Edge
 *
 * Output: storler-public-web/storler-public-web/public/docs/Storler-User-Manual.pdf
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const sharp = require('sharp');
const { PLANS_BY_CODE } = require('../config/planDefaults');

const MANUAL_VERSION = '2.0';
const UPDATED_DATE = new Date().toISOString().slice(0, 10);

const WORKSPACE_ROOT = path.resolve(__dirname, '../../../..');
const PUBLIC_WEB_DIR = path.join(WORKSPACE_ROOT, 'storler-public-web', 'storler-public-web', 'public');
const BRAND_DIR = path.join(PUBLIC_WEB_DIR, 'storler-brand-assets', 'png');
const IMAGES_DIR = path.join(PUBLIC_WEB_DIR, 'images');
const OUT_DIR = path.join(PUBLIC_WEB_DIR, 'docs');
const OUT_PDF = path.join(OUT_DIR, 'Storler-User-Manual.pdf');
const TMP_HTML = path.join(OUT_DIR, '_storler-manual-build.html');

async function toDataUri(filePath, { compressJpeg = false, maxWidth = 1000 } = {}) {
  if (!fs.existsSync(filePath)) return null;
  if (compressJpeg) {
    const buf = await sharp(filePath)
      .resize({ width: maxWidth, withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  }
  const ext = path.extname(filePath).slice(1).toLowerCase() || 'png';
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
  const b64 = fs.readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

function fmtLimit(val) {
  if (val === -1) return 'Unlimited';
  if (val === 0 || val == null) return '—';
  return Number(val).toLocaleString('en-US');
}

function fmtBool(val) {
  return val ? '<span class="yes">Included</span>' : '<span class="no">Upgrade</span>';
}

function findBrowser() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('No headless Chrome or Edge binary found on host machine.');
}

function figureBlock(imgUri, caption, stepBadges = []) {
  if (!imgUri) return '';
  const badgesHtml = stepBadges.length
    ? `<div class="step-strip">${stepBadges.map((b, i) => `<span class="step-pill"><strong>${i + 1}</strong> ${b}</span>`).join('')}</div>`
    : '';
  return `
    <figure class="shot">
      <div class="shot-frame">
        <img src="${imgUri}" alt="${caption}" />
      </div>
      ${badgesHtml}
      <figcaption>${caption}</figcaption>
    </figure>
  `;
}

function buildPlanTable() {
  const order = ['FREE', 'BASIC', 'PRO', 'ENTERPRISE'];
  const plans = order.map((k) => PLANS_BY_CODE[k]).filter(Boolean);
  const head = plans
    .map(
      (p) => `<th>${p.name}<br/><span class="th-sub">₦${Number(p.priceNGN || 0).toLocaleString()} / $${p.priceUSD || 0} ${p.code === 'FREE' ? 'forever' : (p.interval || 'MONTHLY').toLowerCase()}</span></th>`,
    )
    .join('');

  const rows = [
    ['Trial Period', ...plans.map((p) => (p.trialDays ? `${p.trialDays} days` : '—'))],
    ['Businesses', ...plans.map((p) => fmtLimit(p.limits?.businesses))],
    ['Stores / Branches', ...plans.map((p) => fmtLimit(p.limits?.stores))],
    ['Warehouses', ...plans.map((p) => fmtLimit(p.limits?.warehouses))],
    ['Products', ...plans.map((p) => fmtLimit(p.limits?.products))],
    ['Categories', ...plans.map((p) => fmtLimit(p.limits?.categories))],
    ['Staff Accounts', ...plans.map((p) => fmtLimit(p.limits?.staff))],
    ['Customers', ...plans.map((p) => fmtLimit(p.limits?.customers))],
    ['Transaction History (Days)', ...plans.map((p) => fmtLimit(p.limits?.transactionDays))],
    ['AI Product Studio / Month', ...plans.map((p) => fmtLimit(p.limits?.aiEnhancementsPerMonth))],
    ['Universal Pricing Engine (Custom Lists, Tiers, Agreements)', ...plans.map((p) => fmtBool(p.features?.customPricing))],
    ['Multi-Store Management', ...plans.map((p) => fmtBool(p.features?.multiStore))],
    ['Warehouse Release Management', ...plans.map((p) => fmtBool(p.features?.warehouseManagement))],
    ['Advanced Reports & AI BI', ...plans.map((p) => fmtBool(p.features?.advancedReports))],
    ['Custom Product Fields', ...plans.map((p) => fmtBool(p.features?.customProductFields))],
    ['Enterprise Web Dashboard', ...plans.map((p) => fmtBool(p.features?.enterpriseDashboard))],
    ['Product Catalogues & PDF Export', ...plans.map((p) => fmtBool(p.features?.productCatalogue))],
    ['Quotations & PDF Export', ...plans.map((p) => fmtBool(p.features?.quotationManagement))],
    ['API Access', ...plans.map((p) => fmtBool(p.features?.apiAccess))],
  ];

  return `
    <table>
      <thead>
        <tr><th style="width:32%">Capability / Limit</th>${head}</tr>
      </thead>
      <tbody>
        ${rows.map((r) => `<tr><td><strong>${r[0]}</strong></td>${r.slice(1).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}
      </tbody>
    </table>
  `;
}

async function buildHtml() {
  const logoIcon = await toDataUri(path.join(BRAND_DIR, 'storler-icon-512.png'));
  const logoSymbol = await toDataUri(path.join(BRAND_DIR, 'storler-symbol-256.png'));

  const shotDashboard = await toDataUri(path.join(IMAGES_DIR, 'storler-dashboard.png'), { compressJpeg: true });
  const shotDashboard2 = await toDataUri(path.join(IMAGES_DIR, 'storler-dashboard2.png'), { compressJpeg: true });
  const shotSales = await toDataUri(path.join(IMAGES_DIR, 'storler-sales.png'), { compressJpeg: true });
  const shotSales2 = await toDataUri(path.join(IMAGES_DIR, 'storler-sales2.png'), { compressJpeg: true });
  const shotInventory = await toDataUri(path.join(IMAGES_DIR, 'storler-inventory.png'), { compressJpeg: true });
  const shotInventory2 = await toDataUri(path.join(IMAGES_DIR, 'storler-inventory2.png'), { compressJpeg: true });

  const chapters = [
    ['ch-1', 'Chapter 1 — Introduction to Storler'],
    ['ch-2', 'Chapter 2 — Getting Started'],
    ['ch-3', 'Chapter 3 — Business Setup and Configuration'],
    ['ch-4', 'Chapter 4 — Product Management'],
    ['ch-5', 'Chapter 5 — Universal Pricing Engine'],
    ['ch-6', 'Chapter 6 — Inventory and Warehouse Management'],
    ['ch-7', 'Chapter 7 — POS and Sales Operations (Mobile-Only)'],
    ['ch-8', 'Chapter 8 — Transactions, Receipts and Historical Snapshots'],
    ['ch-9', 'Chapter 9 — Customer Management'],
    ['ch-10', 'Chapter 10 — Supplier and Purchasing Management'],
    ['ch-11', 'Chapter 11 — Staff and Role Management (RBAC)'],
    ['ch-12', 'Chapter 12 — Quotations, Catalogues and AI Product Studio'],
    ['ch-13', 'Chapter 13 — Reports and Analytics'],
    ['ch-14', 'Chapter 14 — Notifications and Security'],
    ['ch-15', 'Chapter 15 — Subscription Plans and Billing'],
    ['ch-16', 'Chapter 16 — Business Web Dashboard (Enterprise Portal)'],
    ['ch-17', 'Chapter 17 — Troubleshooting and Frequently Asked Questions'],
    ['ch-18', 'Chapter 18 — Glossary and Support'],
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Storler Complete User Manual v${MANUAL_VERSION}</title>
<style>
  @page {
    size: A4;
    margin: 20mm 16mm 20mm 16mm;
    @top-left {
      content: "STORLER COMPLETE USER MANUAL";
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 8pt;
      color: #64748B;
      letter-spacing: 0.08em;
    }
    @top-right {
      content: "v${MANUAL_VERSION} · ${UPDATED_DATE}";
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 8pt;
      color: #64748B;
    }
    @bottom-left {
      content: "© ${new Date().getFullYear()} Storler · Official Documentation";
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 8pt;
      color: #64748B;
    }
    @bottom-right {
      content: "Page " counter(page) " of " counter(pages);
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 8pt;
      font-weight: 600;
      color: #334155;
    }
  }
  @page :first {
    margin: 0;
    @top-left { content: none; }
    @top-right { content: none; }
    @bottom-left { content: none; }
    @bottom-right { content: none; }
  }
  * { box-sizing: border-box; }
  body {
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    color: #1E293B;
    font-size: 10pt;
    line-height: 1.55;
    margin: 0;
    padding: 0;
  }
  .cover {
    width: 210mm;
    height: 297mm;
    background: linear-gradient(150deg, #0F172A 0%, #1E1B4B 52%, #064E3B 100%);
    color: #FFFFFF;
    padding: 36mm 24mm 26mm 24mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
  }
  .cover-top { display: flex; align-items: center; gap: 16px; }
  .cover-logo { width: 72px; height: 72px; border-radius: 18px; box-shadow: 0 12px 32px rgba(0,0,0,0.35); }
  .cover-brand { font-size: 28pt; font-weight: 800; letter-spacing: -0.02em; }
  .cover-sub { font-size: 9.5pt; letter-spacing: 0.2em; color: #34D399; text-transform: uppercase; font-weight: 700; }
  .cover-badge {
    display: inline-block;
    background: rgba(16, 185, 129, 0.18);
    border: 1px solid rgba(52, 211, 153, 0.45);
    color: #A7F3D0;
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 9pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin-bottom: 16px;
  }
  .cover h1 { font-size: 34pt; line-height: 1.12; margin: 0 0 14px 0; font-weight: 800; }
  .cover p { font-size: 12pt; line-height: 1.6; color: #CBD5E1; max-width: 145mm; margin: 0; }
  .cover-meta {
    border-top: 1px solid rgba(255,255,255,0.16);
    padding-top: 16px;
    display: flex;
    justify-content: space-between;
    font-size: 9.5pt;
    color: #94A3B8;
  }
  .toc { page-break-after: always; }
  .toc h2 { color: #0F172A; font-size: 18pt; border-bottom: 2px solid #10B981; padding-bottom: 6px; margin-bottom: 14px; }
  .toc-list { list-style: none; padding: 0; margin: 0; columns: 1; }
  .toc-list li { border-bottom: 1px dotted #CBD5E1; padding: 6px 0; font-size: 10.5pt; }
  .toc-list a { color: #1E293B; text-decoration: none; font-weight: 600; display: block; }
  .toc-list a:hover { color: #5145CD; }
  section.chapter { page-break-before: always; }
  section.chapter:first-of-type { page-break-before: auto; }
  h2.ch-title {
    font-size: 16.5pt;
    color: #0F172A;
    border-left: 5px solid #10B981;
    padding-left: 12px;
    margin: 0 0 12px 0;
  }
  h3 { font-size: 12pt; color: #312E81; margin: 14px 0 6px 0; }
  p { margin: 0 0 9px 0; }
  ul, ol { margin: 4px 0 10px 0; padding-left: 20px; }
  li { margin-bottom: 4px; }
  .callout {
    border-radius: 8px;
    padding: 10px 14px;
    margin: 12px 0;
    font-size: 9.5pt;
    page-break-inside: avoid;
  }
  .callout-info { background: #EEF2FF; border-left: 4px solid #5145CD; color: #1E1B4B; }
  .callout-tip { background: #ECFDF5; border-left: 4px solid #10B981; color: #064E3B; }
  .callout-warn { background: #FFFBEB; border-left: 4px solid #F59E0B; color: #78350F; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 10px 0 14px 0;
    font-size: 8.5pt;
    page-break-inside: avoid;
  }
  th, td { border: 1px solid #CBD5E1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #0F172A; color: #FFFFFF; font-weight: 700; }
  .th-sub { font-weight: 400; font-size: 7.5pt; color: #A7F3D0; }
  tr:nth-child(even) td { background: #F8FAFC; }
  .yes { color: #047857; font-weight: 700; }
  .no { color: #64748B; }
  figure.shot {
    margin: 12px 0 14px 0;
    text-align: center;
    page-break-inside: avoid;
  }
  .shot-frame {
    display: inline-block;
    padding: 8px;
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-radius: 12px;
  }
  .shot-frame img {
    max-width: 100%;
    max-height: 92mm;
    width: auto;
    border-radius: 6px;
    display: block;
  }
  .step-strip {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 8px;
  }
  .step-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: #EEF2FF;
    border: 1px solid #C7D2FE;
    color: #312E81;
    border-radius: 999px;
    padding: 3px 9px;
    font-size: 8pt;
    font-weight: 600;
  }
  .step-pill strong {
    background: #5145CD;
    color: #FFFFFF;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 7.5pt;
  }
  figcaption {
    margin-top: 6px;
    font-size: 8.5pt;
    color: #475569;
    font-style: italic;
  }
  .example-box {
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-left: 4px solid #5145CD;
    border-radius: 8px;
    padding: 10px 14px;
    margin: 10px 0;
    page-break-inside: avoid;
  }
</style>
</head>
<body>

<!-- COVER PAGE -->
<div class="cover">
  <div class="cover-top">
    ${logoIcon ? `<img src="${logoIcon}" class="cover-logo" alt="Storler Official Logo" />` : ''}
    <div>
      <div class="cover-brand">storler</div>
      <div class="cover-sub">AI Business &amp; Retail Operating System</div>
    </div>
  </div>

  <div>
    <div class="cover-badge">Official Complete User Manual · Edition ${MANUAL_VERSION}</div>
    <h1>Storler Complete Platform User Manual</h1>
    <p>
      The authoritative, step-by-step guide for business owners, administrators, managers, cashiers,
      finance officers, and warehouse teams—covering onboarding, products, the Universal Pricing Engine,
      mobile POS, 4-stage QR security, inventory, accounting, reports, RBAC, and subscription plans.
    </p>
  </div>

  <div class="cover-meta">
    <div><strong>Version:</strong> ${MANUAL_VERSION} &nbsp;|&nbsp; <strong>Last Updated:</strong> ${UPDATED_DATE}</div>
    <div><strong>Coverage:</strong> Mobile App · Enterprise Web · Public Onboarding</div>
  </div>
</div>

<!-- TABLE OF CONTENTS -->
<div class="toc">
  <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
    ${logoSymbol ? `<img src="${logoSymbol}" style="width:26px;height:26px;" alt="Storler Mark" />` : ''}
    <span style="font-size:9pt;font-weight:700;color:#10B981;letter-spacing:0.12em;text-transform:uppercase;">Navigation</span>
  </div>
  <h2>Table of Contents</h2>
  <ul class="toc-list">
    ${chapters.map(([id, label]) => `<li><a href="#${id}">${label}</a></li>`).join('')}
  </ul>
  <div class="callout callout-info" style="margin-top:16px;">
    <strong>Documentation Accuracy Guarantee:</strong> Every workflow, screen, permission, and subscription limit
    documented in this manual reflects verified, implemented Storler platform functionality as of ${UPDATED_DATE}.
    Illustrative pricing figures are explicitly marked as examples.
  </div>
</div>

<!-- CHAPTER 1 -->
<section class="chapter" id="ch-1">
  <h2 class="ch-title">Chapter 1 — Introduction to Storler</h2>
  <p><strong>Storler</strong> is a multi-tenant SaaS business operating system built for retail shops, supermarkets, wholesalers, distributors, pharmacies, hardware suppliers, and multi-branch enterprises.</p>
  <h3>Problems Storler Solves</h3>
  <ul>
    <li><strong>Stock shrinkage &amp; unverified releases:</strong> A 4-stage QR verification lifecycle connects Sales → Finance Payment → Warehouse Release → Final Receipt.</li>
    <li><strong>Rigid pricing limitations:</strong> The Universal Pricing Engine supports fixed retail prices, wholesale &amp; custom price lists, quantity tiers, customer contracts, controlled bargaining with manager approvals, alternative selling units, and scheduled promotions.</li>
    <li><strong>Scattered branch visibility:</strong> Real-time multi-store inventory, double-entry accounting, procurement, and AI-powered business intelligence in one workspace.</li>
  </ul>
  <h3>Storler Ecosystem Overview</h3>
  <table>
    <thead><tr><th>Application</th><th>Primary Audience</th><th>Core Role</th></tr></thead>
    <tbody>
      <tr><td><strong>Storler Mobile App</strong> (Android &amp; iOS)</td><td>Owners, Managers, Cashiers, Finance, Warehouse Staff</td><td><strong>Exclusive POS &amp; Checkout</strong>, Barcode/QR scanning, Bluetooth thermal printing, Inventory, Warehouse Release, Customers, Pricing Hub, Notifications.</td></tr>
      <tr><td><strong>Enterprise Web Dashboard</strong></td><td>Enterprise Plan Business Owners &amp; Admins</td><td>Multi-store overview, Universal Pricing Engine configuration, Accounting, Procurement, Catalogues, Quotations, AI Product Studio, Staff RBAC, Audit Logs, Reports. <em>(No POS checkout.)</em></td></tr>
      <tr><td><strong>Public Website</strong></td><td>Prospective &amp; Returning Customers</td><td>Account signup, login routing, live subscription plan comparison, mobile app downloads, public catalogues/quotations, and Help Centre.</td></tr>
      <tr><td><strong>Platform Admin Portal</strong></td><td>Storler SaaS Operations Team</td><td>Platform-wide tenant oversight, subscription plans, billing monitoring, security, and platform communications. Isolated from ordinary business operations.</td></tr>
    </tbody>
  </table>
</section>

<!-- CHAPTER 2 -->
<section class="chapter" id="ch-2">
  <h2 class="ch-title">Chapter 2 — Getting Started</h2>
  <ol>
    <li><strong>Create an Account:</strong> Visit the Storler public website (<code>/signup</code>) or open the Storler Mobile App and tap <em>Register</em>. Enter your name, email address, phone number, and a strong password.</li>
    <li><strong>Complete Business &amp; Store Onboarding:</strong> Follow the guided onboarding flow to register your Business Name, default currency, and first Store/Branch location.</li>
    <li><strong>Sign In &amp; Portal Routing:</strong> Signing in on the public website automatically routes <strong>Enterprise</strong> subscribers to the Enterprise Web Dashboard, while Free, Basic, and Pro subscribers are guided to download the Storler Mobile App or upgrade.</li>
    <li><strong>Download the Mobile App:</strong> Install Storler from Google Play, the Apple App Store, or the direct Android APK link on the public website for shop-floor POS and thermal receipt printing.</li>
  </ol>
  ${figureBlock(shotDashboard, 'Figure 2.1 — Storler Mobile Business Dashboard showing live revenue, sales summary, and quick operational actions.', ['Select Active Store', 'Review Live KPIs', 'Launch POS or Inventory'])}
</section>

<!-- CHAPTER 3 -->
<section class="chapter" id="ch-3">
  <h2 class="ch-title">Chapter 3 — Business Setup and Configuration</h2>
  <ul>
    <li><strong>Business Profile &amp; Preferences:</strong> Update business name, contact email, phone, address, logo, and default currency under <em>Admin → Business Settings</em> (Mobile) or <em>Businesses → Detail</em> (Enterprise Web).</li>
    <li><strong>Store &amp; Warehouse Management:</strong> Create additional branches or warehouses (subject to your plan’s store/warehouse limit) and switch active stores from the top header selector.</li>
    <li><strong>Tax &amp; Currency Settings:</strong> Configure default tax rates, tax-inclusive vs tax-exclusive behaviour, and monetary rounding rules inside <em>Pricing Settings</em>.</li>
    <li><strong>Pricing &amp; Notification Settings:</strong> Configure business-wide pricing defaults, negotiation policies, email delivery preferences (powered by Resend), and mobile push notification preferences.</li>
  </ul>
  <div class="callout callout-tip">
    <strong>Contextual Field Help:</strong> Every key form input and dropdown across Mobile and Enterprise Web includes an information icon (<strong>i</strong>). Tap (Mobile) or hover/click (Web) to view an explanation and example for that field.
  </div>
</section>

<!-- CHAPTER 4 -->
<section class="chapter" id="ch-4">
  <h2 class="ch-title">Chapter 4 — Product Management</h2>
  <h3>Workflow Demonstration — Creating a Product</h3>
  <ol>
    <li>Open <strong>Products</strong> in the Mobile App or Enterprise Web Dashboard and select <strong>Add Product</strong>.</li>
    <li>Enter the <strong>Product Name</strong>, unique <strong>SKU</strong>, optional <strong>Barcode</strong>, and <strong>Category</strong>.</li>
    <li>Set the <strong>Cost Price</strong> (protected by <code>pricing:view_cost</code> RBAC) and <strong>Standard Selling Price</strong>.</li>
    <li>Optionally configure <strong>Units &amp; Packaging</strong> (e.g., Piece, Pack, Carton), <strong>Variants</strong>, and <strong>Product Images</strong> (or enhance photos with AI Product Studio on Pro/Enterprise).</li>
    <li>Save the product. You can deactivate, reactivate, search, filter by store, or open <em>Configure Universal Pricing</em> from the Product Detail screen at any time.</li>
  </ol>
  ${figureBlock(shotInventory, 'Figure 4.1 — Product & Inventory Management screen showing stock levels, SKUs, and quick actions.', ['Open Products', 'Add SKU & Pricing', 'Configure Units/Tiers', 'Save & Sync'])}
</section>

<!-- CHAPTER 5 -->
<section class="chapter" id="ch-5">
  <h2 class="ch-title">Chapter 5 — Universal Pricing Engine</h2>
  <p>Storler’s centralized backend <strong>Universal Pricing Engine</strong> evaluates every cart, sale, and quotation deterministically using decimal-safe arithmetic (<code>MoneyMath</code>) and propagates configuration changes immediately across devices via versioned settings and real-time WebSocket updates.</p>
  <h3>Supported Pricing Models</h3>
  <ul>
    <li><strong>Fixed Pricing:</strong> Standard selling price with optional minimum selling floor, below-cost block, and minimum margin policy.</li>
    <li><strong>Retail, Wholesale &amp; Custom Price Lists:</strong> Create named price lists (Retail, Wholesale, Distributor, Corporate, VIP) and assign store/product/variant prices.</li>
    <li><strong>Quantity &amp; Tiered Pricing:</strong> Configure volume brackets (Per Line, Per Product, or Per Order) that recalculate automatically as quantities change.</li>
    <li><strong>Customer-Specific &amp; Contract Pricing:</strong> Assign customers to Customer Groups, link default Price Lists, or define time-bound Customer Price Agreements.</li>
    <li><strong>Negotiable / Bargain Pricing &amp; Approvals:</strong> Choose <em>Disabled</em>, <em>Controlled</em> (within role discount limits), or <em>Flexible with Manager Approval</em>. Exceeding a limit or floor requires a manager-issued single-use <code>PA-...</code> approval token. Self-approval is strictly blocked.</li>
    <li><strong>Variants &amp; Alternative Selling Units:</strong> Sell bottles, packs (e.g. factor 6), or cartons (e.g. factor 24) at distinct prices while deducting base inventory atomically.</li>
    <li><strong>Promotional &amp; Time-Based Pricing:</strong> Configure product promotional prices or scheduled <code>PricingRules</code> (percentage, fixed amount, fixed unit price, order threshold, mixed bundles) with configurable stacking (<em>Priority First</em>, <em>Best Price</em>, <em>Stack All</em>, <em>Exclusive</em>).</li>
  </ul>
  <div class="example-box">
    <strong>Worked Example (Illustrative Figures Only):</strong><br/>
    A distributor sells Bottled Water (Base unit: Bottle, Standard Retail: ₦500, Cost: ₦350).<br/>
    • <strong>Carton Unit (Factor 24):</strong> Configured at ₦10,800/carton (₦450/bottle). Selling 2 cartons atomically deducts <code>2 × 24 = 48</code> bottles from inventory.<br/>
    • <strong>Quantity Tier on Wholesale List:</strong> 1–4 cartons = ₦10,800; 5–9 cartons = ₦10,400; 10+ cartons = ₦9,800.<br/>
    • <strong>Negotiation Check:</strong> A Sales Attendant (5% max role limit) proposing ₦9,000 triggers <em>Manager Approval Required</em> until a Manager approves and issues a single-use <code>PA-...</code> token.
  </div>
  <h3>Workflow Demonstration — Configuring Wholesale Pricing</h3>
  <ol>
    <li>Open <strong>Pricing Engine</strong> (Mobile <em>Profile → Pricing Engine</em> or Enterprise Web <em>Pricing</em>).</li>
    <li>In <strong>Settings</strong>, set Default Pricing Method to <em>Multi-List</em> or <em>Hybrid</em> and save (increments <code>configVersion</code> and broadcasts <code>pricing:updated</code>).</li>
    <li>In <strong>Price Lists</strong>, create a <em>Wholesale</em> price list.</li>
    <li>Open a product’s <strong>Universal Pricing</strong> screen, add a <em>Wholesale</em> price entry and optional quantity tiers, then save.</li>
    <li>Open Mobile POS, select the <em>Wholesale</em> price list (or a Wholesale customer), and verify the live evaluated price updates immediately.</li>
  </ol>
</section>

<!-- CHAPTER 6 -->
<section class="chapter" id="ch-6">
  <h2 class="ch-title">Chapter 6 — Inventory and Warehouse Management</h2>
  <ul>
    <li><strong>Atomic Stock Reservations &amp; Releases:</strong> Creating a sale reserves inventory in base units atomically; completing warehouse release deducts physical stock and logs a <code>StockMovement</code>.</li>
    <li><strong>Partial Warehouse Release:</strong> If a warehouse releases fewer units than purchased, Storler records the released batch, marks the remaining quantity on the receipt, and keeps the transaction in the Warehouse Queue until every remaining item is released.</li>
    <li><strong>Adjustments &amp; Inter-Store Transfers:</strong> Authorized managers can perform audited stock adjustments, update warehouse aisle/shelf locations, and execute inter-store stock transfers (Enterprise Web <em>Accounting → Transfers</em>).</li>
    <li><strong>Low-Stock Alerts:</strong> When stock drops to or below the product’s <em>Reorder Point</em>, Storler triggers notifications to configured managers and warehouse staff.</li>
  </ul>
  ${figureBlock(shotInventory2, 'Figure 6.1 — Inventory Detail & Stock Movement tracking with low-stock visibility.', ['Check Available Stock', 'Set Reorder Point', 'Verify Release Queue'])}
</section>

<!-- CHAPTER 7 -->
<section class="chapter" id="ch-7">
  <h2 class="ch-title">Chapter 7 — POS and Sales Operations (Mobile-Only)</h2>
  <div class="callout callout-warn">
    <strong>Mobile-Exclusive POS Policy:</strong> Point-of-Sale checkout, barcode/QR scanning, cashier carts, and Bluetooth thermal printing operate <strong>exclusively in the Storler Mobile App</strong>. The Enterprise Web Dashboard provides management, reporting, and administration only.
  </div>
  <h3>Workflow Demonstration — Completing a Mobile POS Transaction</h3>
  <ol>
    <li>Open the <strong>Sales (POS)</strong> tab in the Storler Mobile App and confirm your active store.</li>
    <li>Tap <strong>Browse Products</strong> or use the <strong>Scan</strong> tab to scan a product barcode.</li>
    <li>Optionally select a <strong>Customer</strong> or <strong>Price List</strong>; Storler evaluates the cart live via the backend pricing engine.</li>
    <li>Adjust quantities (quantity tiers recalculate automatically). If negotiation is enabled and permitted by your role, tap <strong>Negotiate</strong> to propose a price with a reason—or request/paste a manager <code>PA-...</code> approval token if required.</li>
    <li>Tap <strong>Complete Sale</strong> to create the transaction and generate the <strong>Sales QR</strong>.</li>
    <li>Proceed to <strong>Finance</strong> to record payment (Cash, Card, Transfer, Mobile Money), then <strong>Warehouse</strong> to release stock and issue the final receipt.</li>
  </ol>
  ${figureBlock(shotSales, 'Figure 7.1 — Storler Mobile POS cart with live server-authoritative pricing evaluation and checkout bar.', ['Add / Scan Items', 'Select Customer or List', 'Verify Evaluated Total', 'Complete Sale & QR'])}
  ${figureBlock(shotSales2, 'Figure 7.2 — Mobile Sales & Transaction confirmation flow.', ['Confirm Payment', 'Release Warehouse Stock', 'Print or Share Receipt'])}
</section>

<!-- CHAPTER 8 -->
<section class="chapter" id="ch-8">
  <h2 class="ch-title">Chapter 8 — Transactions, Receipts and Historical Snapshots</h2>
  <ul>
    <li><strong>Immutable Pricing Snapshots:</strong> Every completed transaction persists a permanent <code>pricingSnapshot</code> per line item (base price, price list, applied quantity tier, applied promo rules, unit &amp; conversion factor, negotiated override &amp; approver, tax rate, and <code>configVersion</code>).</li>
    <li><strong>Historical Receipt Accuracy:</strong> Receipts always reproduce the exact prices, currency, discounts, taxes, and totals recorded at the time of sale—never recalculating from today’s updated product prices or tax settings.</li>
    <li><strong>Printing &amp; Sharing:</strong> Print directly to 58mm/80mm Bluetooth thermal printers from Mobile, export receipts as PDF, or share as PDF/Image. Receipt print status counts prints across Sales, Finance, and Warehouse stages.</li>
    <li><strong>Refunds &amp; Returns:</strong> Authorized finance/admin roles can process payment refunds (<code>payment:refund</code>) and product returns (<code>return:process</code>) with full audit trails.</li>
  </ul>
</section>

<!-- CHAPTER 9 -->
<section class="chapter" id="ch-9">
  <h2 class="ch-title">Chapter 9 — Customer Management</h2>
  <ul>
    <li>Create and search customers on Mobile (<em>Customers</em>) and Enterprise Web (<em>Customers</em>).</li>
    <li>Organize buyers into <strong>Customer Groups</strong> (e.g., Retail, Wholesale, Corporate, VIP) with default price lists and group discounts.</li>
    <li>Assign an <strong>Assigned Price List</strong> directly to an individual customer or create date-bound <strong>Customer Price Agreements</strong> (fixed price, percentage discount, fixed discount, or list override) in Enterprise Web.</li>
    <li>Selecting a customer in Mobile POS or Quotations automatically loads their group, price list, and active contract agreements.</li>
  </ul>
</section>

<!-- CHAPTER 10 -->
<section class="chapter" id="ch-10">
  <h2 class="ch-title">Chapter 10 — Supplier and Purchasing Management</h2>
  <p>Available in the Enterprise Web Dashboard under <strong>Procurement</strong> (for authorized roles):</p>
  <ul>
    <li><strong>Suppliers:</strong> Maintain supplier contacts, payment terms, and active status.</li>
    <li><strong>Purchase Orders:</strong> Create purchase orders linked to a store, track status (Draft, Ordered, Partially Received, Received), and receive incoming stock directly into store inventory.</li>
    <li><strong>Returns:</strong> Record customer/supplier product returns with reason tracking and inventory reconciliation.</li>
  </ul>
</section>

<!-- CHAPTER 11 -->
<section class="chapter" id="ch-11">
  <h2 class="ch-title">Chapter 11 — Staff and Role Management (RBAC)</h2>
  <p>Storler enforces granular Role-Based Access Control on both the frontend UI and every backend API route.</p>
  <h3>Built-In Business Roles</h3>
  <ul>
    <li><strong>Business Owner / Super Admin:</strong> Full control over their own businesses, stores, billing, staff, and pricing policies.</li>
    <li><strong>Business Admin:</strong> Manages stores, products, inventory, pricing, staff, and reports within assigned business scope.</li>
    <li><strong>Sales Manager / Sales Attendant:</strong> Handles POS sales, quotations, and customer records within configured discount limits.</li>
    <li><strong>Finance Manager / Finance Cashier:</strong> Processes payments, receipts, expenses, refunds, and financial reports.</li>
    <li><strong>Warehouse Manager / Warehouse Staff:</strong> Manages stock releases, warehouse locations, and inventory adjustments.</li>
  </ul>
  <h3>Workflow Demonstration — Managing Staff Permissions</h3>
  <ol>
    <li>Open <strong>Staff Management</strong> (Enterprise Web <em>Staff</em> or Mobile <em>Admin → Staff</em>).</li>
    <li>Add a new staff member or select an existing staff record.</li>
    <li>Assign their <strong>Role</strong> and permitted <strong>Store(s)</strong>, then review granular permissions (including <code>pricing:override</code>, <code>pricing:approve</code>, and <code>pricing:view_cost</code>).</li>
    <li>Save changes. Staff immediately inherit only their permitted modules and action buttons; unauthorized direct API calls are rejected by the server with <code>403 Forbidden</code>.</li>
  </ol>
</section>

<!-- CHAPTER 12 -->
<section class="chapter" id="ch-12">
  <h2 class="ch-title">Chapter 12 — Quotations, Catalogues and AI Product Studio</h2>
  <ul>
    <li><strong>Quotations (Enterprise):</strong> Build branded multi-item quotations evaluated through the Universal Pricing Engine, export PDFs, share public customer acceptance links (<code>/q/[token]</code>), and convert accepted quotations into sales transactions.</li>
    <li><strong>Product Catalogues (Enterprise):</strong> Generate shareable digital and PDF product catalogues (<code>/c/[token]</code>) attached to specific stores and branding templates.</li>
    <li><strong>AI Product Studio (Pro &amp; Enterprise):</strong> Enhance product photography (Auto Studio, Futuristic, Advert Poster, Clean Background, etc.) within your monthly plan quota and apply approved images directly to products.</li>
  </ul>
</section>

<!-- CHAPTER 13 -->
<section class="chapter" id="ch-13">
  <h2 class="ch-title">Chapter 13 — Reports and Analytics</h2>
  <p>Access real-time performance dashboards in Mobile (<em>Reports</em>) and Enterprise Web (<em>Overview</em>, <em>Reports</em>, <em>Financials</em>):</p>
  <ul>
    <li><strong>Sales &amp; Transaction Reports:</strong> Revenue, discount totals, tax collected, payment method splits, and store comparisons.</li>
    <li><strong>Inventory Valuation &amp; Movement Reports:</strong> Stock on hand, low-stock alerts, cost valuation, and release audit trails.</li>
    <li><strong>Financial &amp; Accounting Suite (Enterprise Web):</strong> Double-entry journals, accounting periods, budgets, tax rules, expenses with receipt/evidence uploads, and profit summaries.</li>
    <li><strong>AI Business Assistant (Pro/Enterprise):</strong> Ask natural-language questions about your store’s verified revenue, top products, and inventory trends.</li>
  </ul>
  ${figureBlock(shotDashboard2, 'Figure 13.1 — Business analytics & performance overview across stores.', ['Filter by Store & Date', 'Inspect Margin & Revenue', 'Export Authorized Reports'])}
</section>

<!-- CHAPTER 14 -->
<section class="chapter" id="ch-14">
  <h2 class="ch-title">Chapter 14 — Notifications and Security</h2>
  <ul>
    <li><strong>In-App Notifications:</strong> Real-time alerts for price override approval requests, low stock, partial releases, and subscription reminders—with read, mark-all-read, and clear actions respecting the active store filter.</li>
    <li><strong>Mobile Push Notifications:</strong> Registered Expo push tokens deliver timely alerts to mobile devices (sensitive secrets and tokens are automatically stripped from lock-screen text).</li>
    <li><strong>Email Notifications (Resend):</strong> Transactional, operational, billing, and security alerts configured per business in <em>Notification Settings</em>, with separate marketing consent and unsubscribe controls.</li>
    <li><strong>Security &amp; Audit Trails:</strong> JWT authentication with refresh rotation, password change/reset, humanized business Audit Logs, Pricing Audit Logs, and strict multi-tenant business/store isolation.</li>
  </ul>
</section>

<!-- CHAPTER 15 -->
<section class="chapter" id="ch-15">
  <h2 class="ch-title">Chapter 15 — Subscription Plans and Billing</h2>
  <p>The table below is generated directly from Storler’s authoritative backend subscription configuration (<code>planDefaults.js</code>). Platform Super Administrators may update published plans dynamically, and both the public website and backend enforcement reflect live changes immediately.</p>
  ${buildPlanTable()}
  <div class="callout callout-info">
    <strong>Expiration &amp; Grace Period Policy:</strong> Paid plans include a 14-day free trial and a 5-day grace period (<code>PAST_DUE</code>) after expiry with renewal reminders at 7, 3, and 1 day remaining. Once <code>EXPIRED</code>, your business data remains completely safe and readable in read-only mode until you renew or upgrade—historical transactions and receipts are never deleted.
  </div>
</section>

<!-- CHAPTER 16 -->
<section class="chapter" id="ch-16">
  <h2 class="ch-title">Chapter 16 — Business Web Dashboard (Enterprise Portal)</h2>
  <p>Available exclusively to <strong>Enterprise</strong> plan Business Owners and Business Administrators:</p>
  <ul>
    <li><strong>Management Modules:</strong> Overview, Businesses, Stores, Staff RBAC, Products &amp; Custom Fields, Inventory, Universal Pricing Engine, Transactions, Payments, Receipts, Customers, Expenses, Accounting, Financials, Procurement, Catalogues, Quotations, AI Studio, Reports, Audit Logs, Notifications, and Subscription.</li>
    <li><strong>Compact Enterprise UI:</strong> Fixed independent sidebar, store-scoped header filter, compact row action buttons, and contextual hover/click field information tooltips across forms.</li>
    <li><strong>Clear Separation:</strong> POS checkout and barcode-to-sale workflows remain strictly in the Storler Mobile App.</li>
  </ul>
</section>

<!-- CHAPTER 17 -->
<section class="chapter" id="ch-17">
  <h2 class="ch-title">Chapter 17 — Troubleshooting and Frequently Asked Questions</h2>
  <table>
    <thead><tr><th style="width:28%">Issue</th><th>Verified Resolution</th></tr></thead>
    <tbody>
      <tr><td><strong>Unable to log in</strong></td><td>Verify email/password spelling and internet connection. Use <em>Forgot Password</em> to reset. Remember: Business accounts log in via the Mobile App or Public Website; Platform Admin portal is for Storler staff only.</td></tr>
      <tr><td><strong>Pricing settings change not visible in Mobile POS</strong></td><td>Pull down to refresh on the Sales tab or switch tabs to trigger an instant <code>configVersion</code> sync. Ensure the mobile device is online so real-time <code>pricing:updated</code> events are received.</td></tr>
      <tr><td><strong>“Manager Approval Required” at checkout</strong></td><td>The proposed price exceeds your role’s discount limit or falls below the product’s minimum selling price/cost floor. Tap <strong>Request</strong>, have an authorized Manager approve in <em>Pricing Engine → Approvals</em>, and paste the single-use <code>PA-...</code> token.</td></tr>
      <tr><td><strong>Product not appearing in POS</strong></td><td>Confirm the product is marked <strong>Active</strong>, belongs to the currently selected store, and has available (unreserved) stock.</td></tr>
      <tr><td><strong>Historical receipt shows old price</strong></td><td>This is expected and intentional: receipts always display the immutable pricing snapshot captured at the time of sale so accounting history remains accurate.</td></tr>
      <tr><td><strong>“Feature requires upgrade” or limit reached</strong></td><td>Your active subscription plan does not include that module or has reached its store/product/staff limit. Business Owners can upgrade under <em>Subscription → Plans</em>.</td></tr>
      <tr><td><strong>Push notifications not arriving</strong></td><td>Enable notification permissions for Storler in your Android/iOS device settings and verify your preferences under <em>Notifications → Preferences</em>.</td></tr>
    </tbody>
  </table>
</section>

<!-- CHAPTER 18 -->
<section class="chapter" id="ch-18">
  <h2 class="ch-title">Chapter 18 — Glossary and Support</h2>
  <ul>
    <li><strong>Base Unit:</strong> The smallest inventory tracking unit for a product (e.g., 1 Bottle or 1 Piece). Alternative units convert to base units via a <em>Conversion Factor</em>.</li>
    <li><strong>Config Version (<code>configVersion</code>):</strong> Monotonic version counter incremented whenever Pricing Settings change, used to detect and refresh stale mobile caches.</li>
    <li><strong>Immutable Pricing Snapshot:</strong> The permanent record of base price, price list, tier, promo, override, tax, and currency stored on every transaction item.</li>
    <li><strong>Partial Release:</strong> Releasing a portion of purchased quantities from the warehouse while keeping the remaining balance eligible for subsequent release.</li>
    <li><strong>RBAC (Role-Based Access Control):</strong> Granular permission system controlling read, create, update, delete, approve, override, and cost-view rights per staff role.</li>
  </ul>
  <div class="callout callout-tip">
    <strong>Official Support Channels:</strong><br/>
    • Website &amp; Help Centre: <code>/resources</code> and <code>/contact</code> on the Storler Public Website<br/>
    • In-App Support: Contact your Business Administrator for role/permission requests, or reach Storler Support via the Public Website Contact form for billing and enterprise onboarding assistance.
  </div>
</section>

</body>
</html>`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const html = await buildHtml();
  fs.writeFileSync(TMP_HTML, html, 'utf8');

  const browser = findBrowser();
  const fileUrl = 'file:///' + TMP_HTML.replace(/\\/g, '/');

  execFileSync(
    browser,
    [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--print-to-pdf-no-header',
      `--print-to-pdf=${OUT_PDF}`,
      fileUrl,
    ],
    { stdio: 'pipe', timeout: 60000 },
  );

  fs.unlinkSync(TMP_HTML);

  const stat = fs.statSync(OUT_PDF);
  console.log(`Generated Storler User Manual PDF successfully:`);
  console.log(`  Path: ${OUT_PDF}`);
  console.log(`  Size: ${(stat.size / 1024).toFixed(1)} KB`);
  console.log(`  Version: ${MANUAL_VERSION} (${UPDATED_DATE})`);
}

main();
