const express = require('express');
const { apiContext, requireApiToken } = require('./versioned-api');

function createDeviceRouter(store, apiToken) {
  const router = express.Router();
  router.use(apiContext);
  if (apiToken) router.use(requireApiToken(apiToken));
  router.use((_req, res, next) => store ? next() : res.locals.fail(503, 'INVENTORY_UNAVAILABLE', 'Device inventory is unavailable.'));
  const json = express.json({ limit: '64kb', inflate: false });
  router.get('/', (_req, res) => res.json({ data: store.devices() }));
  router.post('/', json, (req, res) => res.status(201).json({ data: store.createDevice(req.body) }));
  router.put('/:id/name', json, (req, res) => res.json({ data: store.setDeviceName(req.params.id, req.body) }));
  router.get('/assignments/:kind/:target', (req, res) => res.json({ data: store.assignments(req.params.kind, req.params.target) }));
  router.put('/assignments/:kind/:target', json, (req, res) => res.json({
    data: store.setAssignments(req.params.kind, req.params.target, req.body?.deviceIds, req.body?.expectedDeviceIds)
  }));
  router.use((_req, res) => res.locals.fail(404, 'NOT_FOUND', 'Device endpoint not found.'));
  router.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.locals.fail(400, 'INVALID_JSON', 'Expected a valid JSON object.');
    if (error.type === 'entity.too.large') return res.locals.fail(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    if ([404, 409, 422].includes(error.status)) return res.locals.fail(error.status, error.code, error.message);
    console.error(`[inventory] device request failed (${res.get('X-Request-Id')})`);
    return res.locals.fail(503, 'INVENTORY_UNAVAILABLE', 'Device inventory is unavailable.');
  });
  return router;
}

module.exports = { createDeviceRouter };
