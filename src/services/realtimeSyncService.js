// services/realtimeSyncService.js
// Centralized Socket.IO domain event broadcaster with strict business & store room isolation.
// Broadcasts minimal non-sensitive change descriptors so clients reconcile authoritatively.

class RealtimeSyncService {
  static emitBusinessEvent({
    event,
    entity,
    entityId = null,
    businessId = null,
    storeId = null,
    actorId = null,
    meta = {},
  }) {
    try {
      const io = global.__storlerIO;
      if (!io || !event || !businessId) return false;

      const payload = {
        event: String(event),
        entity: String(entity || 'Unknown'),
        entityId: entityId ? String(entityId) : null,
        businessId: String(businessId),
        storeId: storeId ? String(storeId) : null,
        actorId: actorId ? String(actorId) : null,
        timestamp: new Date().toISOString(),
        ...meta,
      };

      const bizRoom = `business-${String(businessId)}`;
      io.to(bizRoom).emit(event, payload);
      io.to(bizRoom).emit('sync:event', payload);

      if (storeId) {
        const storeRoom = `store-${String(storeId)}`;
        io.to(storeRoom).emit(event, payload);
        io.to(storeRoom).emit('sync:event', payload);
      }

      return true;
    } catch (_) {
      return false;
    }
  }
}

module.exports = RealtimeSyncService;
