-- Migration: Add LiveStream.recordingPath
-- Records where the RTMP media server wrote the finished VOD file for a
-- stream (once services/mediaServer.js's doneRecord handler fires), so it
-- can later be handed off for clip/highlight processing.

ALTER TABLE "LiveStream" ADD COLUMN "recordingPath" TEXT;
