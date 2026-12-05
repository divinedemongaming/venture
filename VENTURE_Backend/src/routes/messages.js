const express = require('express');
const router = express.Router();
const { PrismaClient } = require('@prisma/client');
const { authenticate } = require('../middleware/auth');
const prisma = new PrismaClient();

const THREAD_UNIQUE = (userId, threadId) => ({ threadId_userId: { threadId, userId } });

// ── GET threads for current user ─────────────────────────────
router.get('/threads', authenticate, async (req, res) => {
  const threads = await prisma.messageThread.findMany({
    where: {
      members: {
        some: { userId: req.user.id }
      }
    },
    include: {
      members: { include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } } },
      messages: { take: 1, orderBy: { createdAt: 'desc' } }
    },
    orderBy: { lastActivity: 'desc' }
  });
  res.json(threads);
});

// ── CREATE a new thread (1:1 or group) ─────────────────────────
// Body: { participantId } for a 1:1 DM, or { participantIds: [...] } for a
// group. Reuses an existing 1:1 thread with the same two members instead of
// creating a duplicate every time the user messages the same person.
router.post('/threads', authenticate, async (req, res) => {
  const { participantId, participantIds, name } = req.body;
  const others = Array.isArray(participantIds) && participantIds.length
    ? [...new Set(participantIds)]
    : (participantId ? [participantId] : []);

  if (!others.length) return res.status(400).json({ error: 'participantId or participantIds required' });

  const memberIds = [...new Set([req.user.id, ...others])];
  const isGroup = memberIds.length > 2;

  if (!isGroup) {
    // No single Prisma filter safely expresses "exactly these 2 members" on
    // a list relation, so pull the user's 1:1 threads and compare member
    // sets in JS rather than risk a wrong/unverifiable nested relation filter.
    const myDirectThreads = await prisma.messageThread.findMany({
      where: { isGroup: false, members: { some: { userId: req.user.id } } },
      include: {
        members: { include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } } }
      }
    });
    const wanted = new Set(memberIds);
    const existing = myDirectThreads.find((t) => {
      const ids = new Set(t.members.map((m) => m.userId));
      return ids.size === wanted.size && [...wanted].every((id) => ids.has(id));
    });
    if (existing) return res.status(200).json(existing);
  }

  const thread = await prisma.messageThread.create({
    data: {
      name: isGroup ? (name || null) : null,
      isGroup,
      members: { create: memberIds.map((userId) => ({ userId, role: userId === req.user.id ? 'admin' : 'member' })) }
    },
    include: {
      members: { include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } } }
    }
  });

  res.status(201).json(thread);
});

// ── GET messages for a thread ─────────────────────────────
router.get('/threads/:threadId/messages', authenticate, async (req, res) => {
  const { threadId } = req.params;
  const { page = 1 } = req.query;
  const limit = 50;
  const skip = (page - 1) * limit;

  // Verify user is in thread
  const member = await prisma.threadMember.findUnique({
    where: THREAD_UNIQUE(req.user.id, threadId)
  });
  if (!member) return res.status(403).json({ error: 'Not authorized' });

  const messages = await prisma.message.findMany({
    where: { threadId },
    include: { sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip
  });

  res.json(messages.reverse());
});

// ── POST message ─────────────────────────────
router.post('/threads/:threadId/messages', authenticate, async (req, res) => {
  const { threadId } = req.params;
  const { content } = req.body;

  if (!content || !content.trim()) return res.status(400).json({ error: 'Content required' });

  // Verify user is in thread
  const member = await prisma.threadMember.findUnique({
    where: THREAD_UNIQUE(req.user.id, threadId)
  });
  if (!member) return res.status(403).json({ error: 'Not authorized' });

  const message = await prisma.message.create({
    data: {
      content,
      threadId,
      senderId: req.user.id
    },
    include: { sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } } }
  });

  // Update thread lastActivity (and lastMessage preview)
  await prisma.messageThread.update({
    where: { id: threadId },
    data: { lastActivity: new Date(), lastMessage: content.slice(0, 280) }
  });

  res.status(201).json({ message });
});

// ── DELETE message ─────────────────────────────
router.delete('/messages/:messageId', authenticate, async (req, res) => {
  const message = await prisma.message.findUnique({ where: { id: req.params.messageId } });
  if (!message) return res.status(404).json({ error: 'Message not found' });
  if (message.senderId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

  await prisma.message.update({
    where: { id: message.id },
    data: { isDeleted: true, content: null }
  });

  res.json({ deleted: true });
});

module.exports = router;
