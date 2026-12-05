/**
 *  VENTURE — Creator Platform
 *  © 2024 DivineDemonGaming Inc. All Rights Reserved.
 *
 *  This software is the exclusive intellectual property of
 *  DivineDemonGaming Inc. Unauthorized copying, distribution,
 *  modification, or use of this software, in whole or in part,
 *  is strictly prohibited without written permission from
 *  DivineDemonGaming Inc.
 *
 *  Owner:    DivineDemonGaming Inc.
 *  Product:  VENTURE Creator Platform
 *  Contact:  legal@divinedemongaming.com
 */

// Shared between routes/live.js (which must GENERATE a signed publish URL
// when a stream is created) and services/mediaServer.js (which configures
// node-media-server to VERIFY that signature). Both must agree on the exact
// algorithm -- this is node-media-server's own signed-URL scheme
// (see node_modules/node-media-server/src/server/broadcast_server.js
// verifyAuth): sign = "<unix-expiry>-<md5(streamPath + '-' + expiry + '-' + secret)>"
const crypto = require('crypto');

// Reused across both files so the secret can never drift between the side
// that signs and the side that verifies.
const RTMP_AUTH_SECRET = process.env.RTMP_AUTH_SECRET || process.env.JWT_SECRET;

// How long a signed publish URL stays valid after a stream is created.
// Long enough to cover "create stream in the app, then open OBS and go
// live", short enough to limit replay if a URL ever leaks.
const RTMP_SIGN_TTL_SECONDS = parseInt(process.env.RTMP_SIGN_TTL_SECONDS) || 6 * 3600;

/**
 * @param {string} streamPath e.g. "/live/<streamKey>"
 * @param {string} secret
 * @param {number} ttlSeconds
 * @returns {string} the "sign" query param value
 */
function signRtmpPath(streamPath, secret = RTMP_AUTH_SECRET, ttlSeconds = RTMP_SIGN_TTL_SECONDS) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const str = `${streamPath}-${exp}-${secret}`;
  const hash = crypto.createHash('md5').update(str).digest('hex');
  return `${exp}-${hash}`;
}

module.exports = { signRtmpPath, RTMP_AUTH_SECRET, RTMP_SIGN_TTL_SECONDS };
