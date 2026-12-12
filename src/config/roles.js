
// Completely separated Platform vs Business role domains.
// Platform roles live strictly on PlatformAdmin accounts.
const PlatformRoles = {
  PLATFORM_SUPER_ADMIN: 'PLATFORM_SUPER_ADMIN',
  PLATFORM_ADMIN: 'PLATFORM_ADMIN',
};

const PlatformPermissions = {
  PLATFORM_STATS: 'platform:stats',
  USERS_MANAGE: 'users:manage',
  BUSINESSES_MANAGE: 'businesses:manage',
  PLANS_MANAGE: 'plans:manage',
  SUBSCRIPTIONS_MANAGE: 'subscriptions:manage',
  PAYMENTS_VIEW: 'payments:view',
  AUDIT_VIEW: 'audit:view',
  ADMINS_MANAGE: 'admins:manage',
  PLATFORM_SETTINGS: 'platform:settings',
  SUPPORT_MANAGE: 'support:manage',
  NOTIFICATIONS_MANAGE: 'notifications:manage',
  NOTIFICATION_SEND_CAMPAIGN: 'notification:send_campaign',
  NOTIFICATION_MANAGE_TEMPLATES: 'notification:manage_templates',
  NOTIFICATION_MANAGE_PLATFORM_ALERTS: 'notification:manage_platform_alerts',
  NOTIFICATION_VIEW_DELIVERY_LOGS: 'notification:view_delivery_logs',
  NOTIFICATION_MANAGE_PLATFORM_COMMUNICATION: 'notification:manage_platform_communication',
};

// Business-level roles live strictly on User accounts & never grant platform privileges.
// SUPER_ADMIN is retained temporarily only for backward-compatible reading of unmigrated records.
const Roles = {
  BUSINESS_OWNER: 'BUSINESS_OWNER',
  SUPER_ADMIN: 'SUPER_ADMIN', // deprecated alias for BUSINESS_OWNER during migration
  ADMIN: 'ADMIN',
  SALES_MANAGER: 'SALES_MANAGER',
  SALES_ATTENDANT: 'SALES_ATTENDANT',
  FINANCE_MANAGER: 'FINANCE_MANAGER',
  FINANCE_CASHIER: 'FINANCE_CASHIER',
  WAREHOUSE_MANAGER: 'WAREHOUSE_MANAGER',
  WAREHOUSE_STAFF: 'WAREHOUSE_STAFF',
};

const isPlatformSuperAdmin = (role) =>
  role === PlatformRoles.PLATFORM_SUPER_ADMIN || role === 'SUPER_ADMIN';

const normalizePlatformRole = (role) => {
  if (role === 'SUPER_ADMIN' || role === PlatformRoles.PLATFORM_SUPER_ADMIN) {
    return PlatformRoles.PLATFORM_SUPER_ADMIN;
  }
  if (role === 'ADMIN' || role === PlatformRoles.PLATFORM_ADMIN) {
    return PlatformRoles.PLATFORM_ADMIN;
  }
  return role;
};

const isBusinessOwnerRole = (role) =>
  role === Roles.BUSINESS_OWNER || role === Roles.SUPER_ADMIN;

const Permissions = {
  TRANSACTION_CREATE: 'transaction:create',
  TRANSACTION_READ_OWN: 'transaction:read:own',
  TRANSACTION_READ_ALL: 'transaction:read:all',
  TRANSACTION_UPDATE: 'transaction:update',
  TRANSACTION_DELETE: 'transaction:delete',

  PAYMENT_PROCESS: 'payment:process',
  PAYMENT_REFUND: 'payment:refund',

  INVENTORY_READ: 'inventory:read',
  INVENTORY_ADJUST: 'inventory:adjust',
  INVENTORY_RELEASE: 'inventory:release',

  PRODUCT_READ: 'product:read',
  PRODUCT_CREATE: 'product:create',
  PRODUCT_UPDATE: 'product:update',
  PRODUCT_DELETE: 'product:delete',

  USER_CREATE: 'user:create',
  USER_UPDATE: 'user:update',

  AUDIT_READ: 'audit:read',
  REPORT_GENERATE: 'report:generate',

  // Business Intelligence & Reporting permissions
  REPORT_BUSINESS_READ: 'report:business:read',
  REPORT_SALES_READ: 'report:sales:read',
  REPORT_FINANCIAL_READ: 'report:financial:read',
  REPORT_PROFIT_READ: 'report:profit:read',
  REPORT_INVENTORY_READ: 'report:inventory:read',
  REPORT_PRODUCT_READ: 'report:product:read',
  REPORT_CUSTOMER_READ: 'report:customer:read',
  REPORT_EMPLOYEE_READ: 'report:employee:read',
  REPORT_STORE_READ: 'report:store:read',
  REPORT_PURCHASE_READ: 'report:purchase:read',
  REPORT_SUPPLIER_READ: 'report:supplier:read',
  REPORT_PAYMENT_READ: 'report:payment:read',
  REPORT_CREDIT_READ: 'report:credit:read',
  REPORT_AUDIT_READ: 'report:audit:read',
  REPORT_TAX_READ: 'report:tax:read',
  REPORT_BUDGET_READ: 'report:budget:read',
  REPORT_OPERATIONS_READ: 'report:operations:read',
  REPORT_FORECAST_READ: 'report:forecast:read',
  REPORT_AI_READ: 'report:ai:read',
  REPORT_EXPORT: 'report:export',
  REPORT_SCHEDULE: 'report:schedule',
  REPORT_SHARE: 'report:share',

  // Operational module permissions
  CUSTOMER_READ: 'customer:read',
  CUSTOMER_MANAGE: 'customer:manage',
  SUPPLIER_READ: 'supplier:read',
  SUPPLIER_MANAGE: 'supplier:manage',
  PURCHASE_READ: 'purchase:read',
  PURCHASE_CREATE: 'purchase:create',
  PURCHASE_MANAGE: 'purchase:manage',
  EXPENSE_READ: 'expense:read',
  EXPENSE_MANAGE: 'expense:manage',
  ACCOUNTING_READ: 'accounting:read',
  ACCOUNTING_MANAGE: 'accounting:manage',
  RETURN_PROCESS: 'return:process',

  STORE_MANAGE: 'store:manage',
  STORE_SWITCH: 'store:switch',
  STORE_VIEW_ALL: 'store:view:all',

  // AI Product Studio permissions
  PRODUCT_STUDIO_USE: 'product_studio:use',
  PRODUCT_STUDIO_APPROVE: 'product_studio:approve',

  // Enterprise Business Documents — Catalogue & Quotation permissions
  CATALOGUE_READ: 'catalogue:read',
  CATALOGUE_CREATE: 'catalogue:create',
  CATALOGUE_EXPORT: 'catalogue:export',
  CATALOGUE_MANAGE: 'catalogue:manage',

  QUOTATION_READ: 'quotation:read',
  QUOTATION_CREATE: 'quotation:create',
  QUOTATION_UPDATE: 'quotation:update',
  QUOTATION_SEND: 'quotation:send',
  QUOTATION_CONVERT: 'quotation:convert',
  QUOTATION_APPROVE: 'quotation:approve',
  QUOTATION_DELETE: 'quotation:delete',

  DOCUMENT_TEMPLATE_MANAGE: 'document_template:manage',

  // Universal Pricing Engine permissions (strictly business-domain; never granted to PlatformAdmin)
  PRICING_READ: 'pricing:read',
  PRICING_CREATE: 'pricing:create',
  PRICING_UPDATE: 'pricing:update',
  PRICING_DELETE: 'pricing:delete',
  PRICING_OVERRIDE: 'pricing:override',
  PRICING_APPROVE: 'pricing:approve',
  PRICING_MANAGE_PRICE_LISTS: 'pricing:manage_price_lists',
  PRICING_MANAGE_RULES: 'pricing:manage_rules',
  PRICING_VIEW_COST: 'pricing:view_cost',
  PRICING_MANAGE_CUSTOMER_AGREEMENTS: 'pricing:manage_customer_agreements',

  // Business-domain Notification permissions
  NOTIFICATION_READ: 'notification:read',
  NOTIFICATION_MANAGE_PREFERENCES: 'notification:manage_preferences',
  NOTIFICATION_MANAGE_BUSINESS_SETTINGS: 'notification:manage_business_settings',
  NOTIFICATION_SEND: 'notification:send',
  NOTIFICATION_VIEW_DELIVERY_LOGS: 'notification:view_delivery_logs',
  NOTIFICATION_ACKNOWLEDGE: 'notification:acknowledge',
};

const ALL_PRICING_PERMISSIONS = [
  Permissions.PRICING_READ,
  Permissions.PRICING_CREATE,
  Permissions.PRICING_UPDATE,
  Permissions.PRICING_DELETE,
  Permissions.PRICING_OVERRIDE,
  Permissions.PRICING_APPROVE,
  Permissions.PRICING_MANAGE_PRICE_LISTS,
  Permissions.PRICING_MANAGE_RULES,
  Permissions.PRICING_VIEW_COST,
  Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS,
];

const ALL_ENTERPRISE_DOCUMENT_PERMISSIONS = [
  Permissions.CATALOGUE_READ,
  Permissions.CATALOGUE_CREATE,
  Permissions.CATALOGUE_EXPORT,
  Permissions.CATALOGUE_MANAGE,
  Permissions.QUOTATION_READ,
  Permissions.QUOTATION_CREATE,
  Permissions.QUOTATION_UPDATE,
  Permissions.QUOTATION_SEND,
  Permissions.QUOTATION_CONVERT,
  Permissions.QUOTATION_APPROVE,
  Permissions.QUOTATION_DELETE,
  Permissions.DOCUMENT_TEMPLATE_MANAGE,
];

const ALL_BUSINESS_REPORT_PERMISSIONS = [
  Permissions.REPORT_GENERATE,
  Permissions.REPORT_BUSINESS_READ,
  Permissions.REPORT_SALES_READ,
  Permissions.REPORT_FINANCIAL_READ,
  Permissions.REPORT_PROFIT_READ,
  Permissions.REPORT_INVENTORY_READ,
  Permissions.REPORT_PRODUCT_READ,
  Permissions.REPORT_CUSTOMER_READ,
  Permissions.REPORT_EMPLOYEE_READ,
  Permissions.REPORT_STORE_READ,
  Permissions.REPORT_PURCHASE_READ,
  Permissions.REPORT_SUPPLIER_READ,
  Permissions.REPORT_PAYMENT_READ,
  Permissions.REPORT_CREDIT_READ,
  Permissions.REPORT_AUDIT_READ,
  Permissions.REPORT_TAX_READ,
  Permissions.REPORT_BUDGET_READ,
  Permissions.REPORT_OPERATIONS_READ,
  Permissions.REPORT_FORECAST_READ,
  Permissions.REPORT_AI_READ,
  Permissions.REPORT_EXPORT,
  Permissions.REPORT_SCHEDULE,
  Permissions.REPORT_SHARE
];

const RolePermissions = {
  [Roles.BUSINESS_OWNER]: Object.values(Permissions),
  [Roles.SUPER_ADMIN]: Object.values(Permissions), // legacy alias mapped to BUSINESS_OWNER capabilities
  [Roles.ADMIN]: [
    Permissions.TRANSACTION_READ_ALL,
    Permissions.TRANSACTION_CREATE,
    Permissions.TRANSACTION_UPDATE,
    Permissions.PAYMENT_PROCESS,
    Permissions.PAYMENT_REFUND,
    Permissions.USER_CREATE,
    Permissions.USER_UPDATE,
    Permissions.AUDIT_READ,
    Permissions.INVENTORY_READ,
    Permissions.INVENTORY_ADJUST,
    Permissions.INVENTORY_RELEASE,
    Permissions.PRODUCT_READ,
    Permissions.PRODUCT_CREATE,
    Permissions.PRODUCT_UPDATE,
    Permissions.PRODUCT_DELETE,
    Permissions.STORE_MANAGE,
    Permissions.STORE_SWITCH,
    Permissions.CUSTOMER_READ,
    Permissions.CUSTOMER_MANAGE,
    Permissions.SUPPLIER_READ,
    Permissions.SUPPLIER_MANAGE,
    Permissions.PURCHASE_READ,
    Permissions.PURCHASE_CREATE,
    Permissions.PURCHASE_MANAGE,
    Permissions.EXPENSE_READ,
    Permissions.EXPENSE_MANAGE,
    Permissions.ACCOUNTING_READ,
    Permissions.ACCOUNTING_MANAGE,
    Permissions.RETURN_PROCESS,
    Permissions.PRODUCT_STUDIO_USE,
    Permissions.PRODUCT_STUDIO_APPROVE,
    ...ALL_ENTERPRISE_DOCUMENT_PERMISSIONS,
    ...ALL_BUSINESS_REPORT_PERMISSIONS,
    ...ALL_PRICING_PERMISSIONS,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_MANAGE_BUSINESS_SETTINGS,
    Permissions.NOTIFICATION_SEND,
    Permissions.NOTIFICATION_VIEW_DELIVERY_LOGS,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ],
  [Roles.SALES_MANAGER]: [
    Permissions.TRANSACTION_CREATE,
    Permissions.TRANSACTION_READ_ALL,
    Permissions.INVENTORY_READ,
    Permissions.PRODUCT_READ,
    Permissions.PRODUCT_STUDIO_USE,
    Permissions.PRODUCT_STUDIO_APPROVE,
    Permissions.CUSTOMER_READ,
    Permissions.CUSTOMER_MANAGE,
    Permissions.RETURN_PROCESS,
    Permissions.CATALOGUE_READ,
    Permissions.CATALOGUE_CREATE,
    Permissions.CATALOGUE_EXPORT,
    Permissions.QUOTATION_READ,
    Permissions.QUOTATION_CREATE,
    Permissions.QUOTATION_UPDATE,
    Permissions.QUOTATION_SEND,
    Permissions.QUOTATION_CONVERT,
    Permissions.QUOTATION_APPROVE,
    Permissions.REPORT_GENERATE,
    Permissions.REPORT_SALES_READ,
    Permissions.REPORT_PRODUCT_READ,
    Permissions.REPORT_CUSTOMER_READ,
    Permissions.REPORT_EMPLOYEE_READ,
    Permissions.REPORT_CREDIT_READ,
    Permissions.REPORT_EXPORT,
    Permissions.PRICING_READ,
    Permissions.PRICING_CREATE,
    Permissions.PRICING_UPDATE,
    Permissions.PRICING_OVERRIDE,
    Permissions.PRICING_APPROVE,
    Permissions.PRICING_MANAGE_PRICE_LISTS,
    Permissions.PRICING_MANAGE_RULES,
    Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_SEND,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ],
  [Roles.SALES_ATTENDANT]: [
    Permissions.TRANSACTION_CREATE,
    Permissions.TRANSACTION_READ_OWN,
    Permissions.INVENTORY_READ,
    Permissions.PRODUCT_READ,
    Permissions.CUSTOMER_READ,
    Permissions.CATALOGUE_READ,
    Permissions.CATALOGUE_EXPORT,
    Permissions.QUOTATION_READ,
    Permissions.QUOTATION_CREATE,
    Permissions.QUOTATION_UPDATE,
    Permissions.QUOTATION_SEND,
    Permissions.QUOTATION_CONVERT,
    Permissions.REPORT_SALES_READ,
    Permissions.PRICING_READ,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ],
  [Roles.FINANCE_MANAGER]: [
    Permissions.PAYMENT_PROCESS,
    Permissions.PAYMENT_REFUND,
    Permissions.TRANSACTION_READ_ALL,
    Permissions.CUSTOMER_READ,
    Permissions.SUPPLIER_READ,
    Permissions.PURCHASE_READ,
    Permissions.EXPENSE_READ,
    Permissions.EXPENSE_MANAGE,
    Permissions.ACCOUNTING_READ,
    Permissions.ACCOUNTING_MANAGE,
    Permissions.RETURN_PROCESS,
    Permissions.CATALOGUE_READ,
    Permissions.CATALOGUE_EXPORT,
    Permissions.QUOTATION_READ,
    Permissions.QUOTATION_APPROVE,
    Permissions.QUOTATION_SEND,
    Permissions.REPORT_GENERATE,
    Permissions.REPORT_BUSINESS_READ,
    Permissions.REPORT_FINANCIAL_READ,
    Permissions.REPORT_PROFIT_READ,
    Permissions.REPORT_PAYMENT_READ,
    Permissions.REPORT_CREDIT_READ,
    Permissions.REPORT_TAX_READ,
    Permissions.REPORT_BUDGET_READ,
    Permissions.REPORT_PURCHASE_READ,
    Permissions.REPORT_SUPPLIER_READ,
    Permissions.REPORT_FORECAST_READ,
    Permissions.REPORT_AI_READ,
    Permissions.REPORT_EXPORT,
    Permissions.REPORT_SCHEDULE,
    Permissions.PRICING_READ,
    Permissions.PRICING_CREATE,
    Permissions.PRICING_UPDATE,
    Permissions.PRICING_OVERRIDE,
    Permissions.PRICING_APPROVE,
    Permissions.PRICING_MANAGE_PRICE_LISTS,
    Permissions.PRICING_MANAGE_RULES,
    Permissions.PRICING_VIEW_COST,
    Permissions.PRICING_MANAGE_CUSTOMER_AGREEMENTS,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_VIEW_DELIVERY_LOGS,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ],
  [Roles.FINANCE_CASHIER]: [
    Permissions.PAYMENT_PROCESS,
    Permissions.TRANSACTION_READ_ALL,
    Permissions.CUSTOMER_READ,
    Permissions.REPORT_PAYMENT_READ,
    Permissions.REPORT_CREDIT_READ,
    Permissions.PRICING_READ,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ],
  [Roles.WAREHOUSE_MANAGER]: [
    Permissions.INVENTORY_READ,
    Permissions.INVENTORY_ADJUST,
    Permissions.INVENTORY_RELEASE,
    Permissions.TRANSACTION_READ_ALL,
    Permissions.PRODUCT_READ,
    Permissions.PRODUCT_STUDIO_USE,
    Permissions.CATALOGUE_READ,
    Permissions.SUPPLIER_READ,
    Permissions.SUPPLIER_MANAGE,
    Permissions.PURCHASE_READ,
    Permissions.PURCHASE_CREATE,
    Permissions.PURCHASE_MANAGE,
    Permissions.RETURN_PROCESS,
    Permissions.REPORT_GENERATE,
    Permissions.REPORT_INVENTORY_READ,
    Permissions.REPORT_PRODUCT_READ,
    Permissions.REPORT_PURCHASE_READ,
    Permissions.REPORT_SUPPLIER_READ,
    Permissions.REPORT_OPERATIONS_READ,
    Permissions.REPORT_EXPORT,
    Permissions.PRICING_READ,
    Permissions.PRICING_VIEW_COST,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ],
  [Roles.WAREHOUSE_STAFF]: [
    Permissions.INVENTORY_READ,
    Permissions.INVENTORY_RELEASE,
    Permissions.PRODUCT_READ,
    Permissions.TRANSACTION_READ_ALL,
    Permissions.REPORT_OPERATIONS_READ,
    Permissions.NOTIFICATION_READ,
    Permissions.NOTIFICATION_MANAGE_PREFERENCES,
    Permissions.NOTIFICATION_ACKNOWLEDGE
  ]
};

module.exports = {
  PlatformRoles,
  PlatformPermissions,
  Roles,
  Permissions,
  RolePermissions,
  isPlatformSuperAdmin,
  normalizePlatformRole,
  isBusinessOwnerRole,
};