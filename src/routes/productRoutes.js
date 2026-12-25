// routes/productRoutes.js
const express = require("express");
const router = express.Router();
const productController = require("../controllers/productController");
const protect = require("../middleware/auth");
const rbacMiddleware = require("../middleware/rbac");
const { checkLimit } = require("../middleware/subscription");
const { Permissions } = require("../config/roles");
const storeContext = require('../middleware/storeContext');
const tenantScope = require('../middleware/tenantScope');


router.use(protect);
router.use(tenantScope);
router.use(storeContext);


// Get user's accessible stores
router.get(
  "/stores",
  rbacMiddleware(["product:read"]),
  productController.getUserStores
);

router.get(
  "/categories",
  rbacMiddleware(["product:read"]),
  productController.getProductCategories,
);

router.post(
  "/categories",
  rbacMiddleware([Permissions.PRODUCT_CREATE, Permissions.PRODUCT_UPDATE]),
  productController.createProductCategory,
);

router.get(
  "/",
  rbacMiddleware(["product:read"]),
  productController.getProducts,
);

router.get(
  "/:id",
  rbacMiddleware(["product:read"]),
  productController.getProductById,
);

router.post(
  "/",
  rbacMiddleware([Permissions.PRODUCT_CREATE]),
  checkLimit("products"),
  productController.createProduct,
);

router.post(
  "/bulk",
  rbacMiddleware([Permissions.PRODUCT_CREATE]),
  checkLimit("products"),
  productController.bulkCreateProducts,
);

router.put(
  "/:id",
  rbacMiddleware([Permissions.PRODUCT_UPDATE]),
  productController.updateProduct,
);

router.delete(
  "/:id",
  rbacMiddleware([Permissions.PRODUCT_DELETE]),
  productController.deleteProduct,
);

module.exports = router;