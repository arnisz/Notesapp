'use strict';

const { logSecurityEvent } = require('../utils/securityLog');

/**
 * Middleware-Factory: Prüft ob der eingeloggte Benutzer eine der erlaubten Rollen hat.
 * @param {...string} roles - Erlaubte Rollen, z.B. 'supervisor'
 */
function requireRole(...roles) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Nicht authentifiziert' });
    }
    if (!roles.includes(req.user.role)) {
      await logSecurityEvent({
        eventType: 'UNAUTHORIZED_ACCESS',
        userId:    req.user.user_id,
        req,
        details:   { requiredRoles: roles, actualRole: req.user.role, path: req.path },
      });
      return res.status(403).json({ error: 'Keine Berechtigung für diese Aktion' });
    }
    next();
  };
}

const isSupervisor = requireRole('supervisor');
const isUser       = requireRole('user', 'supervisor');  // Beide Rollen dürfen

module.exports = { requireRole, isSupervisor, isUser };
