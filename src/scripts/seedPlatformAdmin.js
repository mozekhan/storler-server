// scripts/seedPlatformAdmin.js
//
// Creates the first PlatformAdmin account.
//
// USAGE (run ONCE, on the server):
//
//   PLATFORM_JWT_SECRET=... PLATFORM_JWT_REFRESH_SECRET=... \
//   MONGODB_URI=... \
//   ADMIN_EMAIL=admin@yourcompany.com \
//   ADMIN_PASSWORD='Str0ngP@ssw0rd!' \
//   ADMIN_FIRST_NAME=Owner \
//   ADMIN_LAST_NAME=Admin \
//   node scripts/seedPlatformAdmin.js
//
// Idempotent: if an admin with this email already exists, it exits with a
// message instead of overwriting the password.

require('dotenv').config();
const mongoose = require('mongoose');
const PlatformAdmin = require('../models/PlatformAdmin');

const main = async () => {
  const {
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    ADMIN_FIRST_NAME = 'Owner',
    ADMIN_LAST_NAME = 'Admin',
  } = process.env;

  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error('ADMIN_EMAIL and ADMIN_PASSWORD environment variables are required.');
    process.exit(1);
  }
  if (ADMIN_PASSWORD.length < 12) {
    console.error('ADMIN_PASSWORD must be at least 12 characters.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI);

  const existing = await PlatformAdmin.findOne({ email: ADMIN_EMAIL.toLowerCase() });
  if (existing) {
    console.log(`Admin ${ADMIN_EMAIL} already exists (role: ${existing.role}).`);
    console.log('To reset the password, use the change-password flow via the platform admin UI.');
    await mongoose.disconnect();
    return;
  }

  const admin = await PlatformAdmin.create({
    email: ADMIN_EMAIL.toLowerCase(),
    password: ADMIN_PASSWORD,
    firstName: ADMIN_FIRST_NAME,
    lastName: ADMIN_LAST_NAME,
    role: 'PLATFORM_SUPER_ADMIN',
    permissions: [
      'platform:stats',
      'users:manage',
      'businesses:manage',
      'plans:manage',
      'subscriptions:manage',
      'payments:view',
      'audit:view',
      'admins:manage',
      'platform:settings',
      'support:manage',
      'notifications:manage',
    ],
    isActive: true,
  });

  console.log(`✓ Created platform PLATFORM_SUPER_ADMIN: ${admin.email} (_id: ${admin._id})`);
  console.log('Store the password securely. It cannot be retrieved again.');
  console.log('Login at: https://admin.yourcompany.com/login');

  await mongoose.disconnect();
};

main().catch((error) => {
  console.error('Seed failed:', error);
  process.exit(1);
});