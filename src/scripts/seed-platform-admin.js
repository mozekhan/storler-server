// scripts/seed-platform-admin.js
//
// Creates ONE platform SUPER_ADMIN. Idempotent: if the email already
// exists, it exits without overwriting the password.
//
// USAGE:
//   MONGODB_URI="mongodb://..." \
//   PLATFORM_JWT_SECRET="$(openssl rand -hex 64)" \
//   PLATFORM_JWT_REFRESH_SECRET="$(openssl rand -hex 64)" \
//   ADMIN_EMAIL="admin@storemanagement.test" \
//   ADMIN_PASSWORD="TestAdmin123!ChangeMe" \
//   node scripts/seed-platform-admin.js
//
// TESTING ONLY — do not use these credentials in production.

require('dotenv').config();
const mongoose = require('mongoose');
const PlatformAdmin = require('../models/PlatformAdmin');

const DEFAULT_ADMIN = {
  email: 'musamohammedshehu@gmail.com',
  password: 'MusaShehu@1234',
  firstName: 'Musa',
  lastName: 'Shehu',
};

const main = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  const email = (process.env.ADMIN_EMAIL || DEFAULT_ADMIN.email).toLowerCase();
  const password = process.env.ADMIN_PASSWORD || DEFAULT_ADMIN.password;
  const firstName = process.env.ADMIN_FIRST_NAME || DEFAULT_ADMIN.firstName;
  const lastName = process.env.ADMIN_LAST_NAME || DEFAULT_ADMIN.lastName;

  if (password.length < 12) {
    console.error('Password must be at least 12 characters.');
    process.exit(1);
  }

  const existing = await PlatformAdmin.findOne({ email });
  if (existing) {
    console.log(`[skip] Platform admin ${email} already exists (role: ${existing.role})`);
    console.log(`       To change password: use the platform admin UI, or delete this record and re-run.`);
    await mongoose.disconnect();
    return;
  }

  const admin = await PlatformAdmin.create({
    email,
    password,
    firstName,
    lastName,
    role: 'SUPER_ADMIN',
    permissions: [
      'platform:stats',
      'users:manage',
      'businesses:manage',
      'plans:manage',
      'subscriptions:manage',
      'payments:view',
      'audit:view',
      'admins:manage',
    ],
    isActive: true,
    twoFactorEnabled: false,
  });

  console.log('═══════════════════════════════════════════════════════');
  console.log('  PLATFORM SUPER_ADMIN CREATED');
  console.log('═══════════════════════════════════════════════════════');
  console.log(`  Email:    ${admin.email}`);
  console.log(`  Password: ${password}`);
  console.log(`  Login:    http://localhost:3001/login (admin-web)`);
  console.log('═══════════════════════════════════════════════════════');
  console.log('  ⚠️  Save this password now. It cannot be retrieved.');
  console.log('  ⚠️  This is a TEST credential — do not use in production.');
  console.log('═══════════════════════════════════════════════════════');

  await mongoose.disconnect();
};

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});