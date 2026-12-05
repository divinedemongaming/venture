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

// Self-hosted RTMP ingest, matching the RTMP_SERVER_URL/HLS_SERVER_URL
// convention already in .env.example (rtmp://localhost:1935/live,
// http://localhost:8080). Built on node-media-server v4, embedded in this
// process rather than run as its own CLI/process.
//
// Access control: OBS/Streamlabs can't compute our JWTs, so publish auth
// uses node-media-server's own signed-URL scheme (utils/rtmpSign.js).
// routes/live.js signs the URL at stream-creation time; this module just
// configures node-media-server to verify it (auth.publish + auth.secret).
//
// DB sync: node-media-server has no "is this streamKey allowed to publish
// right now" hook of its own, only the signed-URL check. So the postPublish/
// donePublish listeners below are what actually flips LiveStream.status
// between LIVE/ENDED -- the app's own POST /:streamId/start and /end
// endpoints become optional manual overrides rather than the source of truth.
const path = require('path');
const NodeMediaServer = require('node-media-server');
const { PrismaClient } = require('@prisma/client');
const logger = require('../utils/logger');
const { getIO } = require('./socket');
const { RTMP_AUTH_SECRET } = require('../utils/rtmpSign');

const prisma = new PrismaClient();

const RTMP_PORT = parseInt(process.env.RTMP_PORT) || 1935;
const MEDIA_HTTP_PORT = parseInt(process.env.MEDIA_HTTP_PORT) || 8080;
const RECORD_PATH = process.env.RECORD_PATH || path.join(__dirname, '..', '..', 'recordings');
const NMS_STORE_PATH = path.join(__dirname, '..', '..', 'data', 'nms');
const NMS_CONFIG_PATH = path.join(__dirname, '..', '..', 'data', 'nms.config.json');

// Auto-record every publish; per-stream isRecorded=false is honored by
// deleting the file once we see it (see postPublish below) rather than by
// stopping node-media-server's own recorder, which has no public per-session
// toggle in the embedded API. KNOWN GAP: a short recording still gets
// written to disk for isRecorded=false streams before being deleted, and
// that window isn't currently covered by a test. Flagging rather than
// silently calling it solved.
const config = {
  bind: '0.0.0.0',
  rtmp: { port: RTMP_PORT },
  http: { port: MEDIA_HTTP_PORT },
  webadmin: { enable: false },
  auth: {
    play: false,
    publish: true,
    secret: RTMP_AUTH_SECRET
  },
  record: {
    auto: true,
    path: RECORD_PATH
  },
  store: { path: NMS_STORE_PATH }
};

const nms = new NodeMediaServer(config, NMS_CONFIG_PATH);

/**
 * RTMP stream name is the LiveStream.streamKey (see routes/live.js,
 * rtmpUrl = `${RTMP_SERVER_URL}/${stream.streamKey}?sign=...`).
 */
function streamKeyFromSession(session) {
  return session.streamName || session.streamPath?.split('/').pop() || null;
}

nms.on('postPublish', async (session) => {
  const streamKey = streamKeyFromSession(session);
  if (!streamKey) return;
  try {
    const stream = await prisma.liveStream.findUnique({ where: { streamKey } });
    if (!stream) {
      logger.warn(`RTMP publish for unknown streamKey "${streamKey}" from ${session.ip} -- signed URL was valid but no matching LiveStream row exists`);
      return;
    }

    await prisma.liveStream.update({
      where: { id: stream.id },
      data: { status: 'LIVE', startedAt: stream.startedAt || new Date() }
    });
    await prisma.user.update({ where: { id: stream.hostId }, data: { isLive: true } });

    const io = getIO();
    if (io) io.to(`live:${stream.id}`).emit('live:started', { streamId: stream.id });

    logger.info(`RTMP publish started: stream ${stream.id} (key ${streamKey}), host ${stream.hostId}`);
  } catch (err) {
    logger.error('mediaServer postPublish handler failed:', err);
  }
});

nms.on('donePublish', async (session) => {
  const streamKey = streamKeyFromSession(session);
  if (!streamKey) return;
  try {
    const stream = await prisma.liveStream.findUnique({ where: { streamKey } });
    if (!stream || stream.status !== 'LIVE') return;

    const duration = stream.startedAt
      ? Math.round((Date.now() - stream.startedAt.getTime()) / 1000)
      : 0;

    await prisma.liveStream.update({
      where: { id: stream.id },
      data: { status: 'ENDED', endedAt: new Date() }
    });
    await prisma.user.update({ where: { id: stream.hostId }, data: { isLive: false } });

    const io = getIO();
    if (io) io.to(`live:${stream.id}`).emit('live:ended', { streamId: stream.id, duration });

    logger.info(`RTMP publish ended: stream ${stream.id} (key ${streamKey}), duration ${duration}s`);
  } catch (err) {
    logger.error('mediaServer donePublish handler failed:', err);
  }
});

nms.on('doneRecord', async (recordSession) => {
  const streamKey = streamKeyFromSession(recordSession);
  if (!streamKey) return;
  try {
    const stream = await prisma.liveStream.findUnique({ where: { streamKey } });
    if (!stream) return;

    if (stream.isRecorded === false) {
      // Opted out of recording -- delete the file node-media-server already
      // wrote (see KNOWN GAP note above: record.auto is server-wide, there's
      // no per-session skip in the embedded API).
      require('fs').unlink(recordSession.filePath, (err) => {
        if (err) logger.warn(`Failed to delete opted-out recording ${recordSession.filePath}:`, err.message);
      });
      return;
    }

    await prisma.liveStream.update({
      where: { id: stream.id },
      data: { recordingPath: recordSession.filePath }
    });

    logger.info(`Recording finished for stream ${stream.id}: ${recordSession.filePath}`);
  } catch (err) {
    logger.error('mediaServer doneRecord handler failed:', err);
  }
});

async function startMediaServer() {
  await nms.run();
  logger.info(`✓ RTMP media server listening: rtmp://0.0.0.0:${RTMP_PORT}/live, HTTP/HLS on :${MEDIA_HTTP_PORT}`);
}

async function stopMediaServer() {
  await nms.stop();
}

module.exports = { startMediaServer, stopMediaServer, nms };
