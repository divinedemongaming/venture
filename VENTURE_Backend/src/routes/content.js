/**
 *  VENTURE — Creator Platform
 *  © 2024 DivineDemonGaming Inc. All Rights Reserved.
 *
 *  Owner:    DivineDemonGaming Inc.
 *  Product:  VENTURE Creator Platform
 *  Contact:  legal@divinedemongaming.com
 */
const express = require('express');
const router = express.Router();
const { PrismaClient } = require('@prisma/client');
const { authenticate } = require('../middleware/auth');
const logger = require('../utils/logger');

const prisma = new PrismaClient();

// ─── Get creator's content library ──────────────────────────────────────────
router.get('/library', authenticate, async (req, res) => {
  try {
    const { type = 'all', status = 'all', page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const creatorId = req.user.id;

    const wherePost = { authorId: creatorId };
    const whereReel = { authorId: creatorId };

    if (status === 'scheduled') {
      wherePost.scheduledFor = { gt: new Date() };
      wherePost.isPublished = false;
      whereReel.scheduledFor = { gt: new Date() };
      whereReel.isPublished = false;
    } else if (status === 'published') {
      wherePost.isPublished = true;
      whereReel.isPublished = true;
    } else if (status === 'private') {
      wherePost.visibility = 'PRIVATE';
      whereReel.visibility = 'PRIVATE';
    }

    const [posts, reels] = await Promise.all([
      type !== 'reels' ? prisma.post.findMany({
        where: wherePost,
        orderBy: { createdAt: 'desc' },
        skip, take: parseInt(limit),
        select: { id: true, type: true, content: true, mediaUrls: true, thumbnailUrl: true, customThumbnail: true,
          visibility: true, isPublished: true, scheduledFor: true, contentRating: true,
          likesCount: true, commentsCount: true, viewsCount: true, createdAt: true,
          gameTag: true, featuredOnProfile: true, paidUnlockPrice: true }
      }) : [],
      type !== 'posts' ? prisma.reel.findMany({
        where: whereReel,
        orderBy: { createdAt: 'desc' },
        skip, take: parseInt(limit),
        select: { id: true, caption: true, thumbnailUrl: true, customThumbnail: true,
          visibility: true, isPublished: true, scheduledFor: true, contentRating: true,
          likesCount: true, commentsCount: true, viewsCount: true, createdAt: true,
          gameTag: true, featuredOnProfile: true, duration: true }
      }) : [],
    ]);

    const items = [
      ...posts.map(p => ({ ...p, contentType: 'post' })),
      ...reels.map(r => ({ ...r, contentType: 'reel' })),
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ items, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    logger.error('content library error', err);
    res.status(500).json({ error: 'Failed to load content library' });
  }
});

// ─── Get scheduled drops calendar ────────────────────────────────────────────
router.get('/scheduled', authenticate, async (req, res) => {
  try {
    const { month, year } = req.query;
    const startDate = new Date(parseInt(year), parseInt(month) - 1, 1);
    const endDate = new Date(parseInt(year), parseInt(month), 0, 23, 59, 59);

    const drops = await prisma.scheduledDrop.findMany({
      where: {
        creatorId: req.user.id,
        scheduledFor: { gte: startDate, lte: endDate },
        status: 'pending',
      },
      orderBy: { scheduledFor: 'asc' },
    });

    // Also get posts/reels with scheduledFor in this range
    const [scheduledPosts, scheduledReels] = await Promise.all([
      prisma.post.findMany({
        where: { authorId: req.user.id, scheduledFor: { gte: startDate, lte: endDate }, isPublished: false },
        select: { id: true, content: true, scheduledFor: true, gameTag: true, dropCountdownMsg: true }
      }),
      prisma.reel.findMany({
        where: { authorId: req.user.id, scheduledFor: { gte: startDate, lte: endDate }, isPublished: false },
        select: { id: true, caption: true, scheduledFor: true, gameTag: true }
      }),
    ]);

    res.json({
      drops,
      scheduledPosts: scheduledPosts.map(p => ({ ...p, contentType: 'post' })),
      scheduledReels: scheduledReels.map(r => ({ ...r, contentType: 'reel' })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load schedule' });
  }
});

// ─── Update post settings after publish ──────────────────────────────────────
router.patch('/posts/:id/settings', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const post = await prisma.post.findUnique({ where: { id } });
    if (!post || post.authorId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

    const allowed = ['content', 'visibility', 'contentRating', 'commentsMode', 'tipsEnabled',
      'paidUnlockPrice', 'featuredOnProfile', 'allowDuet', 'allowRemix', 'callToAction',
      'customThumbnail', 'tags', 'gameTag', 'dropCountdownMsg', 'isPublished'];

    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    // Track edit history
    const editEntry = { editedAt: new Date().toISOString(), fields: Object.keys(updates) };
    const editHistory = Array.isArray(post.editHistory) ? [...post.editHistory, editEntry] : [editEntry];
    updates.editHistory = editHistory;

    const updated = await prisma.post.update({ where: { id }, data: updates });
    res.json({ post: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update post settings' });
  }
});

// ─── Update reel settings ─────────────────────────────────────────────────────
router.patch('/reels/:id/settings', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const reel = await prisma.reel.findUnique({ where: { id } });
    if (!reel || reel.authorId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

    const allowed = ['caption', 'visibility', 'contentRating', 'commentsMode', 'tipsEnabled',
      'featuredOnProfile', 'allowDuet', 'allowRemix', 'callToAction', 'customThumbnail', 'tags', 'gameTag', 'isPublished'];

    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    const updated = await prisma.reel.update({ where: { id }, data: updates });
    res.json({ reel: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update reel settings' });
  }
});

// ─── Schedule a drop ─────────────────────────────────────────────────────────
router.post('/schedule', authenticate, async (req, res) => {
  try {
    const { contentId, contentType, scheduledFor, timezone, title } = req.body;
    if (!contentId || !contentType || !scheduledFor) {
      return res.status(400).json({ error: 'contentId, contentType, scheduledFor required' });
    }

    // Verify ownership
    const model = contentType === 'post' ? prisma.post : contentType === 'reel' ? prisma.reel : prisma.story;
    const item = await model.findUnique({ where: { id: contentId } });
    if (!item || item.authorId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

    // Update the content's scheduledFor and mark unpublished
    await model.update({
      where: { id: contentId },
      data: { scheduledFor: new Date(scheduledFor), isPublished: false }
    });

    const drop = await prisma.scheduledDrop.create({
      data: { creatorId: req.user.id, contentId, contentType, scheduledFor: new Date(scheduledFor), timezone: timezone || 'UTC', title, status: 'pending' }
    });

    res.json({ drop });
  } catch (err) {
    res.status(500).json({ error: 'Failed to schedule drop' });
  }
});

// ─── Cancel scheduled drop ────────────────────────────────────────────────────
router.delete('/schedule/:id', authenticate, async (req, res) => {
  try {
    const drop = await prisma.scheduledDrop.findUnique({ where: { id: req.params.id } });
    if (!drop || drop.creatorId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

    await prisma.scheduledDrop.update({ where: { id: req.params.id }, data: { status: 'cancelled' } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to cancel scheduled drop' });
  }
});

// ─── Update a scheduled drop ─────────────────────────────────────────────────
router.put('/schedule/:id', authenticate, async (req, res) => {
  try {
    const drop = await prisma.scheduledDrop.findUnique({ where: { id: req.params.id } });
    if (!drop || drop.creatorId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

    const { scheduledFor, timezone, title } = req.body;
    const data = {};
    if (scheduledFor !== undefined) data.scheduledFor = new Date(scheduledFor);
    if (timezone !== undefined) data.timezone = timezone;
    if (title !== undefined) data.title = title;

    const updated = await prisma.scheduledDrop.update({ where: { id: req.params.id }, data });

    // Keep the underlying content's scheduledFor in sync if it changed.
    if (scheduledFor !== undefined) {
      const model = drop.contentType === 'post' ? prisma.post : drop.contentType === 'reel' ? prisma.reel : prisma.story;
      await model.update({ where: { id: drop.contentId }, data: { scheduledFor: new Date(scheduledFor) } }).catch(() => null);
    }

    res.json({ drop: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update scheduled drop' });
  }
});

// ─── Collections ──────────────────────────────────────────────────────────────
router.get('/collections', authenticate, async (req, res) => {
  try {
    const collections = await prisma.collection.findMany({
      where: { creatorId: req.user.id },
      orderBy: { sortOrder: 'asc' },
    });
    res.json({ collections });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load collections' });
  }
});

router.post('/collections', authenticate, async (req, res) => {
  try {
    const { title, description, isPublic } = req.body;
    if (!title) return res.status(400).json({ error: 'Title required' });
    const collection = await prisma.collection.create({
      data: { creatorId: req.user.id, title, description, isPublic: isPublic ?? true }
    });
    res.json({ collection });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create collection' });
  }
});

// ─── Approve/reject pending comments ─────────────────────────────────────────
router.get('/comments/pending', authenticate, async (req, res) => {
  try {
    const pending = await prisma.pendingComment.findMany({
      where: { OR: [
        { post: { authorId: req.user.id } },
        { reel: { authorId: req.user.id } },
      ]},
      include: { author: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    res.json({ pending });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load pending comments' });
  }
});

// Alias of /comments/pending under the path Studio's contentService actually
// calls. Same query, just not nested under "pending".
router.get('/comments', authenticate, async (req, res) => {
  try {
    const pending = await prisma.pendingComment.findMany({
      where: { OR: [
        { post: { authorId: req.user.id } },
        { reel: { authorId: req.user.id } },
      ]},
      include: { author: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    res.json({ pending });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load comments' });
  }
});

router.post('/comments/pending/:id/approve', authenticate, async (req, res) => {
  try {
    const pending = await prisma.pendingComment.findUnique({ where: { id: req.params.id } });
    if (!pending) return res.status(404).json({ error: 'Not found' });

    // Move to real comments
    await prisma.comment.create({
      data: { authorId: pending.authorId, content: pending.content, postId: pending.postId, reelId: pending.reelId }
    });
    await prisma.pendingComment.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve comment' });
  }
});

router.delete('/comments/pending/:id', authenticate, async (req, res) => {
  try {
    await prisma.pendingComment.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reject comment' });
  }
});

// Alias of POST /comments/pending/:id/approve under the path Studio calls.
router.post('/comments/:id/approve', authenticate, async (req, res) => {
  try {
    const pending = await prisma.pendingComment.findUnique({ where: { id: req.params.id } });
    if (!pending) return res.status(404).json({ error: 'Not found' });

    await prisma.comment.create({
      data: { authorId: pending.authorId, content: pending.content, postId: pending.postId, reelId: pending.reelId }
    });
    await prisma.pendingComment.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve comment' });
  }
});

// "Reject" a pending comment -- same effect as the DELETE route above
// (pending comments are pre-publish, so rejecting = discarding), exposed
// under the path/verb Studio calls instead.
router.post('/comments/:id/reject', authenticate, async (req, res) => {
  try {
    await prisma.pendingComment.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reject comment' });
  }
});

// Flag an ALREADY-PUBLISHED comment for moderation review (distinct from
// reject, which only applies to PendingComment rows pre-publish). Persists
// on the real Comment row -- see isFlagged/flaggedAt migration.
router.post('/comments/:id/flag', authenticate, async (req, res) => {
  try {
    const comment = await prisma.comment.findUnique({ where: { id: req.params.id } });
    if (!comment) return res.status(404).json({ error: 'Comment not found' });

    const updated = await prisma.comment.update({
      where: { id: req.params.id },
      data: { isFlagged: true, flaggedAt: new Date() }
    });
    res.json({ comment: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to flag comment' });
  }
});

// Bulk moderate pending comments: { ids: [...], action: 'approve'|'reject' }
router.post('/comments/bulk', authenticate, async (req, res) => {
  try {
    const { ids = [], action } = req.body;
    if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids required' });
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: "action must be 'approve' or 'reject'" });

    const results = { succeeded: [], failed: [] };
    for (const id of ids) {
      try {
        if (action === 'approve') {
          const pending = await prisma.pendingComment.findUnique({ where: { id } });
          if (!pending) { results.failed.push(id); continue; }
          await prisma.comment.create({
            data: { authorId: pending.authorId, content: pending.content, postId: pending.postId, reelId: pending.reelId }
          });
        }
        await prisma.pendingComment.delete({ where: { id } });
        results.succeeded.push(id);
      } catch {
        results.failed.push(id);
      }
    }
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: 'Bulk moderation failed' });
  }
});

// ─── Unpublish content (soft delete — keeps in DB) ────────────────────────────
router.patch('/posts/:id/unpublish', authenticate, async (req, res) => {
  try {
    const post = await prisma.post.findUnique({ where: { id: req.params.id } });
    if (!post || post.authorId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });
    await prisma.post.update({ where: { id: req.params.id }, data: { isPublished: false } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to unpublish' });
  }
});

// ── Creator: get ContentID match reports for their content ───────────────────
const { getMatchReport } = require('../services/contentID');

router.get('/matches/:contentId', authenticate, async (req, res) => {
  // Verify the requester owns this content (check post or reel)
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  const post = await prisma.post.findFirst({
    where: { id: req.params.contentId, authorId: req.user.id }
  }).catch(() => null);
  const reel = !post ? await prisma.reel.findFirst({
    where: { id: req.params.contentId, authorId: req.user.id }
  }).catch(() => null) : null;

  // Admin can see any; creator can only see their own
  const isAdmin = ['ADMIN', 'STAFF'].includes(req.user?.role);
  if (!post && !reel && !isAdmin) {
    return res.status(403).json({ error: 'Not authorized to view matches for this content.' });
  }

  const matches = await getMatchReport(req.params.contentId);
  res.json({ contentId: req.params.contentId, matches, count: matches.length });
});

// ─── Generic content item ops (auto-detects post vs reel vs story) ──────────
// Placed at the very end of the file, deliberately: these are 1-segment
// param routes ('/:id'), and Express matches in registration order, so they
// must come after every other literal 1-segment route above (library,
// scheduled, collections, comments) or a request to e.g. GET /content/library
// would get swallowed here with id="library" instead.
async function findOwnedContentItem(id, userId) {
  const post = await prisma.post.findUnique({ where: { id } });
  if (post) return post.authorId === userId ? { item: post, type: 'post' } : { item: null, type: 'post', forbidden: true };
  const reel = await prisma.reel.findUnique({ where: { id } });
  if (reel) return reel.authorId === userId ? { item: reel, type: 'reel' } : { item: null, type: 'reel', forbidden: true };
  const story = await prisma.story.findUnique({ where: { id } });
  if (story) return story.authorId === userId ? { item: story, type: 'story' } : { item: null, type: 'story', forbidden: true };
  return { item: null, type: null };
}

function modelFor(type) {
  return type === 'post' ? prisma.post : type === 'reel' ? prisma.reel : prisma.story;
}

router.get('/:id', authenticate, async (req, res) => {
  try {
    const { item, type, forbidden } = await findOwnedContentItem(req.params.id, req.user.id);
    if (forbidden) return res.status(403).json({ error: 'Not authorized' });
    if (!item) return res.status(404).json({ error: 'Not found' });
    res.json({ item, contentType: type });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load content item' });
  }
});

router.put('/:id', authenticate, async (req, res) => {
  try {
    const { item, type, forbidden } = await findOwnedContentItem(req.params.id, req.user.id);
    if (forbidden) return res.status(403).json({ error: 'Not authorized' });
    if (!item) return res.status(404).json({ error: 'Not found' });

    // Keep this deliberately narrow rather than forwarding req.body
    // wholesale -- same allow-listing approach as the existing
    // /posts/:id/settings and /reels/:id/settings routes.
    const common = ['visibility', 'contentRating', 'commentsMode', 'tipsEnabled', 'tags', 'gameTag', 'customThumbnail'];
    const perType = { post: ['content', 'paidUnlockPrice', 'dropCountdownMsg'], reel: ['caption'], story: ['content'] };
    const allowed = [...common, ...(perType[type] || [])];

    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    const updated = await modelFor(type).update({ where: { id: item.id }, data: updates });
    res.json({ item: updated, contentType: type });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update content item' });
  }
});

router.delete('/:id', authenticate, async (req, res) => {
  try {
    const { item, type, forbidden } = await findOwnedContentItem(req.params.id, req.user.id);
    if (forbidden) return res.status(403).json({ error: 'Not authorized' });
    if (!item) return res.status(404).json({ error: 'Not found' });

    await modelFor(type).delete({ where: { id: item.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete content item' });
  }
});

router.post('/:id/publish', authenticate, async (req, res) => {
  try {
    const { item, type, forbidden } = await findOwnedContentItem(req.params.id, req.user.id);
    if (forbidden) return res.status(403).json({ error: 'Not authorized' });
    if (!item) return res.status(404).json({ error: 'Not found' });

    const updated = await modelFor(type).update({ where: { id: item.id }, data: { isPublished: true } });
    res.json({ item: updated, contentType: type });
  } catch (err) {
    res.status(500).json({ error: 'Failed to publish content item' });
  }
});

router.post('/:id/unpublish', authenticate, async (req, res) => {
  try {
    const { item, type, forbidden } = await findOwnedContentItem(req.params.id, req.user.id);
    if (forbidden) return res.status(403).json({ error: 'Not authorized' });
    if (!item) return res.status(404).json({ error: 'Not found' });

    const updated = await modelFor(type).update({ where: { id: item.id }, data: { isPublished: false } });
    res.json({ item: updated, contentType: type });
  } catch (err) {
    res.status(500).json({ error: 'Failed to unpublish content item' });
  }
});

// ─── Bulk ops ─────────────────────────────────────────────────────────────────
// Body: { ids: [...] }. Each id is independently type-detected and
// ownership-checked, same as the single-item routes above.
router.post('/bulk-delete', authenticate, async (req, res) => {
  try {
    const { ids = [] } = req.body;
    if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids required' });

    const results = { succeeded: [], failed: [] };
    for (const id of ids) {
      const { item, type, forbidden } = await findOwnedContentItem(id, req.user.id).catch(() => ({ item: null }));
      if (!item || forbidden) { results.failed.push(id); continue; }
      await modelFor(type).delete({ where: { id } });
      results.succeeded.push(id);
    }
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: 'Bulk delete failed' });
  }
});

router.post('/bulk-unpublish', authenticate, async (req, res) => {
  try {
    const { ids = [] } = req.body;
    if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids required' });

    const results = { succeeded: [], failed: [] };
    for (const id of ids) {
      const { item, type, forbidden } = await findOwnedContentItem(id, req.user.id).catch(() => ({ item: null }));
      if (!item || forbidden) { results.failed.push(id); continue; }
      await modelFor(type).update({ where: { id }, data: { isPublished: false } });
      results.succeeded.push(id);
    }
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: 'Bulk unpublish failed' });
  }
});

module.exports = router;
