'use strict';

const Joi = require('joi');

/**
 * Middleware-Factory: Validiert req.body gegen ein Joi-Schema.
 * Gibt bei Validierungsfehler 400 zurück (verhindert Injection durch strikte Typen).
 */
function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly:   false,
      stripUnknown: true,       // Unbekannte Felder entfernen (Schutz vor Parameter-Pollution)
      convert:      true,
    });
    if (error) {
      const messages = error.details.map(d => d.message);
      return res.status(400).json({ error: 'Validierungsfehler', details: messages });
    }
    req.body = value;           // Bereinigter Wert
    next();
  };
}

// ── Schemas ──────────────────────────────────────────────────

const schemas = {
  register: Joi.object({
    username: Joi.string().alphanum().min(3).max(50).required()
      .messages({ 'string.alphanum': 'Benutzername darf nur Buchstaben und Zahlen enthalten' }),
    email:    Joi.string().email().max(255).required(),
    password: Joi.string().min(8).max(128).required(),
  }),

  login: Joi.object({
    username: Joi.string().max(50).required(),
    password: Joi.string().max(128).required(),
  }),

  createTopic: Joi.object({
    topic_text:  Joi.string().min(2).max(200).required(),
    description: Joi.string().max(1000).allow('', null).optional(),
  }),

  createEntry: Joi.object({
    topic_id:  Joi.number().integer().positive().required(),
    note_text: Joi.string().min(1).max(10000).required(),
  }),

  approveUser: Joi.object({
    active: Joi.boolean().required(),
  }),

  grantTopic: Joi.object({
    user_id: Joi.number().integer().positive().required(),
  }),
};

module.exports = { validate, schemas };
