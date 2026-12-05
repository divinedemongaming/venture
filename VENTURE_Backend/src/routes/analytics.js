/**
 * ============================================================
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
 * ============================================================
 */
const router = require('express').Router();
const { PrismaClient } = require('@prisma/client');
const { authenticate, requireCreator } = require('../middleware/auth');
const prisma = new PrismaClient();

router.get('/overview', authenticate, requireCreator, async (req, res) => {
  const period = req.query.period || req.query.range || '30d';
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);

  const [posts, totalLikes, totalViews, followers, newFollowers] = await Promise.all([
    prisma.post.count({ where: { authorId: req.user.id, createdAt: { gte: since } } }),
    prisma.post.aggregate({ where: { authorId: req.user.id }, _sum: { likesCount: true, viewsCount: true } }),
    prisma.post.aggregate({ where: { authorId: req.user.id, createdAt: { gte: since } }, _sum: { viewsCount: true } }),
    prisma.user.findUnique({ where: { id: req.user.id }, select: { followersCount: true } }),
    prisma.follow.count({ where: { followingId: req.user.id, createdAt: { gte: since } } })
  ]);

  res.json({
    period,
    posts: posts,
    totalLikes: totalLikes._sum.likesCount || 0,
    totalViews: totalViews._sum.viewsCount || 0,
    followers: followers?.followersCount || 0,
    newFollowers,
    engagementRate: followers?.followersCount
      ? ((totalLikes._sum.likesCount || 0) / Math.max(1, followers.followersCount) * 100).toFixed(2)
      : '0.00'
  });
});

router.post('/event', authenticate, async (req, res) => {
  const { event, properties, sessionId, platform } = req.body;
  if (!event) return res.status(400).json({ error: 'Event name required' });
  await prisma.analyticsEvent.create({
    data: { userId: req.user.id, event, properties: JSON.stringify(properties), sessionId, platform }
  });
  res.json({ recorded: true });
});

// ── DASHBOARD (Studio alias, broader than /overview) ──
router.get('/dashboard', authenticate, requireCreator, async (req, res) => {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [posts, totalLikes, totalViews, followers, newFollowers, topPosts] = await Promise.all([
    prisma.post.count({ where: { authorId: req.user.id, createdAt: { gte: since } } }),
    prisma.post.aggregate({ where: { authorId: req.user.id }, _sum: { likesCount: true, viewsCount: true } }),
    prisma.post.aggregate({ where: { authorId: req.user.id, createdAt: { gte: since } }, _sum: { viewsCount: true } }),
    prisma.user.findUnique({ where: { id: req.user.id }, select: { followersCount: true } }),
    prisma.follow.count({ where: { followingId: req.user.id, createdAt: { gte: since } } }),
    prisma.post.findMany({ where: { authorId: req.user.id }, orderBy: { viewsCount: 'desc' }, take: 5,
      select: { id: true, caption: true, viewsCount: true, likesCount: true, createdAt: true } })
  ]);

  res.json({
    period: '30d',
    posts,
    totalLikes: totalLikes._sum.likesCount || 0,
    totalViews: totalViews._sum.viewsCount || 0,
    followers: followers?.followersCount || 0,
    newFollowers,
    topContent: topPosts
  });
});

// ── TOP CONTENT (ranked by views, posts + reels combined) ──
router.get('/top-content', authenticate, requireCreator, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 10, 50);
  const [posts, reels] = await Promise.all([
    prisma.post.findMany({ where: { authorId: req.user.id }, orderBy: { viewsCount: 'desc' }, take: limit,
      select: { id: true, caption: true, viewsCount: true, likesCount: true, commentsCount: true, createdAt: true } }),
    prisma.reel.findMany({ where: { authorId: req.user.id }, orderBy: { viewsCount: 'desc' }, take: limit,
      select: { id: true, caption: true, viewsCount: true, likesCount: true, commentsCount: true, createdAt: true } })
  ]);
  const combined = [...posts.map(p => ({ ...p, type: 'post' })), ...reels.map(r => ({ ...r, type: 'reel' }))]
    .sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0))
    .slice(0, limit);
  res.json({ items: combined });
});

// ── REVENUE (real per-day breakdown from Transaction.createdAt) ──
router.get('/revenue', authenticate, requireCreator, async (req, res) => {
  const range = req.query.range || req.query.period || '30d';
  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);

  const profile = await prisma.creatorProfile.findUnique({ where: { userId: req.user.id } });
  if (!profile) return res.status(404).json({ error: 'Creator profile not found' });

  const transactions = await prisma.transaction.findMany({
    where: { creatorId: profile.id, createdAt: { gte: since } },
    select: { amount: true, netAmount: true, type: true, createdAt: true },
    orderBy: { createdAt: 'asc' }
  });

  // Real per-day totals, grouped in JS (no groupBy-by-date-trunc in sqlite/pg-agnostic Prisma here).
  const byDay = {};
  for (const t of transactions) {
    const day = t.createdAt.toISOString().slice(0, 10);
    if (!byDay[day]) byDay[day] = { date: day, gross: 0, net: 0, byType: {} };
    byDay[day].gross += t.amount;
    byDay[day].net += t.netAmount;
    byDay[day].byType[t.type] = (byDay[day].byType[t.type] || 0) + t.amount;
  }

  res.json({
    range,
    series: Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date)),
    totalGross: transactions.reduce((s, t) => s + t.amount, 0),
    totalNet: transactions.reduce((s, t) => s + t.netAmount, 0)
  });
});

// ── SUBSCRIBERS (real per-day growth from Subscription.createdAt) ──
router.get('/subscribers', authenticate, requireCreator, async (req, res) => {
  const range = req.query.range || req.query.period || '30d';
  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);

  const [newSubs, cancelled, activeTotal] = await Promise.all([
    prisma.subscription.findMany({
      where: { creatorId: req.user.id, createdAt: { gte: since } },
      select: { createdAt: true, amount: true }
    }),
    prisma.subscription.count({
      where: { creatorId: req.user.id, status: 'cancelled', updatedAt: { gte: since } }
    }),
    prisma.subscription.count({ where: { creatorId: req.user.id, status: 'active' } })
  ]);

  const byDay = {};
  for (const s of newSubs) {
    const day = s.createdAt.toISOString().slice(0, 10);
    byDay[day] = (byDay[day] || 0) + 1;
  }

  res.json({
    range,
    newSubscribers: newSubs.length,
    cancelled,
    activeTotal,
    series: Object.entries(byDay).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date))
  });
});

// ── VIEWS ──
// IMPORTANT: Post/Reel store only a cumulative viewsCount, there is no
// per-day view log anywhere in the schema (no PostView table with
// timestamps). A real day-by-day views time series does not exist as data
// right now. Rather than fabricate a chart, this returns the real
// cumulative total plus an explicit flag so the client can show "not
// tracked yet" instead of a fake graph.
router.get('/views', authenticate, requireCreator, async (req, res) => {
  const range = req.query.range || req.query.period || '30d';
  const [posts, reels] = await Promise.all([
    prisma.post.aggregate({ where: { authorId: req.user.id }, _sum: { viewsCount: true } }),
    prisma.reel.aggregate({ where: { authorId: req.user.id }, _sum: { viewsCount: true } })
  ]);
  res.json({
    range,
    totalViews: (posts._sum.viewsCount || 0) + (reels._sum.viewsCount || 0),
    series: [],
    seriesAvailable: false,
    note: 'Per-day view history is not tracked yet (only a running total is stored). series will stay empty until that is added.'
  });
});

// ── TRAFFIC SOURCES ──
// No referrer/source data is logged anywhere in this codebase today --
// AnalyticsEvent exists but nothing calls POST /analytics/event from any
// client. Returning fabricated percentages would be actively misleading, so
// this is honest about having nothing to report instead of inventing a pie
// chart.
router.get('/traffic-sources', authenticate, requireCreator, async (req, res) => {
  res.json({
    sources: [],
    available: false,
    note: 'No referrer/traffic-source tracking is implemented on any client yet (POST /analytics/event exists but is unused). Add client-side event logging before this can return real data.'
  });
});

// ── AUDIENCE ──
// Same honesty as traffic-sources: no age/device/demographic collection
// exists. Follower location IS real data (User.location, free text), so
// that one slice is reported for real; everything else stays flagged.
router.get('/audience', authenticate, requireCreator, async (req, res) => {
  const followers = await prisma.follow.findMany({
    where: { followingId: req.user.id },
    select: { follower: { select: { location: true } } }
  });
  const byLocation = {};
  for (const f of followers) {
    const loc = (f.follower.location || '').trim() || 'Unknown';
    byLocation[loc] = (byLocation[loc] || 0) + 1;
  }
  res.json({
    totalFollowers: followers.length,
    byLocation: Object.entries(byLocation).map(([location, count]) => ({ location, count }))
      .sort((a, b) => b.count - a.count),
    byLocationAvailable: true,
    demographics: { age: [], gender: [], device: [] },
    demographicsAvailable: false,
    note: 'Location breakdown is real (from follower profiles). Age/gender/device breakdowns are not collected anywhere and are not fabricated here.'
  });
});

module.exports = router;
