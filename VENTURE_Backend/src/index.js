/**
 * ============================================================
 *  VENTURE — Creator Platform with PostgreSQL
 *  © 2024 DivineDemonGaming Inc. All Rights Reserved.
 * ============================================================
 */
require('dotenv').config();

const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const fs = require('fs');

const logger = require('./utils/logger');
const prisma = require('./db');
const { initSocket } = require('./services/socket');
const { connectRedis } = require('./services/redis');
const { startMediaServer, stopMediaServer } = require('./services/mediaServer');

const app = express();
const server = http.createServer(app);

// ── SECURITY HEADERS ──────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'", 'wss:', 'https:'],
      mediaSrc: ["'self'", 'https:'],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: []
    }
  },
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  noSniff: true,
  xssFilter: true,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

// ── CORS ──────────────────────────────────────
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:8081').split(',');
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining']
}));

// ── STRIPE WEBHOOKS (raw body, must precede express.json) ────
app.use('/api/webhooks', express.raw({ type: 'application/json' }), require('./routes/webhooks'));

// ── BODY PARSING ──────────────────────────────
app.use(compression());
app.use(morgan('combined', { stream: { write: msg => logger.info(msg.trim()) } }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ── HOME PAGE ──────────────────────────────────
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>VENTURE - Creator Platform</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          background: linear-gradient(135deg, #0A0A0F 0%, #1a1a2e 100%);
          color: #fff;
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }
        .container {
          max-width: 600px;
          text-align: center;
        }
        .logo {
          width: 80px;
          height: 80px;
          background: linear-gradient(135deg, #7C3AED, #06B6D4);
          border-radius: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 40px;
          font-weight: 800;
          margin: 0 auto 30px;
        }
        h1 { font-size: 32px; margin-bottom: 10px; }
        p { color: #94A3B8; font-size: 16px; margin-bottom: 40px; line-height: 1.5; }
        .links { display: flex; gap: 15px; justify-content: center; flex-wrap: wrap; }
        a {
          padding: 12px 24px;
          border-radius: 8px;
          text-decoration: none;
          font-weight: 600;
          transition: all 0.3s;
          display: inline-block;
        }
        .btn-primary {
          background: linear-gradient(135deg, #7C3AED, #06B6D4);
          color: #fff;
        }
        .btn-primary:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 25px rgba(124, 58, 237, 0.3);
        }
        .status {
          margin-top: 50px;
          padding: 20px;
          background: rgba(34, 197, 94, 0.1);
          border-left: 4px solid #22C55E;
          border-radius: 8px;
          text-align: left;
        }
        .status-title { color: #22C55E; font-weight: 600; margin-bottom: 8px; }
        .status-text { color: #86EFAC; font-size: 14px; }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="logo">V</div>
        <h1>VENTURE</h1>
        <p>Creator Platform for Gaming, Content, & Community</p>

        <div class="links">
          <a href="/signup" class="btn-primary">Join as Creator</a>
          <a href="/login" class="btn-primary">Sign In</a>
          <a href="https://venture-kids-production.up.railway.app" class="btn-primary">Watch on Kids</a>
        </div>

        <div class="status">
          <div class="status-title">✓ System Online with Database</div>
          <div class="status-text">PostgreSQL connected - data persists across restarts!</div>
        </div>
      </div>
    </body>
    </html>
  `);
});

// ── APP PAGE (PROTECTED) ────────────────────────
app.get('/app', (req, res) => {
  try {
    let html = fs.readFileSync(__dirname + '/app-template.html', 'utf8');
    res.send(html);
  } catch (err) {
    res.status(500).send('Error loading app');
  }
});

// ── SIGNUP PAGE ────────────────────────────────
app.get('/signup', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Sign Up - VENTURE</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          background: linear-gradient(135deg, #0A0A0F 0%, #1a1a2e 100%);
          color: #fff;
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }
        .container { max-width: 500px; width: 100%; }
        .card {
          background: rgba(26, 26, 46, 0.8);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(124, 58, 237, 0.2);
          border-radius: 16px;
          padding: 40px;
        }
        .logo {
          width: 60px;
          height: 60px;
          background: linear-gradient(135deg, #7C3AED, #06B6D4);
          border-radius: 12px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 32px;
          font-weight: 800;
          margin: 0 auto 24px;
        }
        h1 { font-size: 24px; text-align: center; margin-bottom: 8px; }
        .subtitle { text-align: center; color: #94A3B8; margin-bottom: 32px; font-size: 14px; }
        .form-group { margin-bottom: 20px; }
        label { display: block; margin-bottom: 8px; font-weight: 500; font-size: 14px; color: #E2E8F0; }
        input {
          width: 100%;
          padding: 12px 16px;
          border: 1px solid #374151;
          border-radius: 8px;
          background: rgba(15, 23, 42, 0.8);
          color: #fff;
          font-size: 14px;
          transition: all 0.3s;
        }
        input:focus {
          outline: none;
          border-color: #7C3AED;
          box-shadow: 0 0 0 3px rgba(124, 58, 237, 0.1);
        }
        button {
          width: 100%;
          padding: 12px;
          margin-top: 24px;
          background: linear-gradient(135deg, #7C3AED, #06B6D4);
          color: #fff;
          border: none;
          border-radius: 8px;
          font-weight: 600;
          font-size: 16px;
          cursor: pointer;
          transition: all 0.3s;
        }
        button:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 25px rgba(124, 58, 237, 0.3);
        }
        button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
          transform: none;
        }
        .link { text-align: center; margin-top: 20px; color: #94A3B8; font-size: 14px; }
        .link a { color: #7C3AED; text-decoration: none; font-weight: 600; }
        .error {
          background: rgba(239, 68, 68, 0.1);
          border: 1px solid #EF4444;
          color: #FECACA;
          padding: 12px;
          border-radius: 8px;
          margin-bottom: 20px;
          font-size: 14px;
          display: none;
        }
        .success {
          background: rgba(34, 197, 94, 0.1);
          border: 1px solid #22C55E;
          color: #86EFAC;
          padding: 12px;
          border-radius: 8px;
          margin-bottom: 20px;
          font-size: 14px;
          display: none;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="card">
          <div class="logo">V</div>
          <h1>Create Account</h1>
          <p class="subtitle">Join VENTURE and start creating</p>

          <div id="error" class="error"></div>
          <div id="success" class="success"></div>

          <form id="signupForm">
            <div class="form-group">
              <label for="displayName">Display Name</label>
              <input type="text" id="displayName" name="displayName" placeholder="John Creator" required>
            </div>

            <div class="form-group">
              <label for="username">Username</label>
              <input type="text" id="username" name="username" placeholder="johncreator" required pattern="[a-zA-Z0-9_]+" title="Letters, numbers, and underscores only">
            </div>

            <div class="form-group">
              <label for="email">Email</label>
              <input type="email" id="email" name="email" placeholder="you@example.com" required>
            </div>

            <div class="form-group">
              <label for="password">Password</label>
              <input type="password" id="password" name="password" placeholder="••••••••" required minlength="8">
            </div>

            <button type="submit">Sign Up</button>
          </form>

          <div class="link">
            Already have an account? <a href="/login">Sign In</a>
          </div>
        </div>
      </div>

      <script>
        document.getElementById('signupForm').addEventListener('submit', async (e) => {
          e.preventDefault();

          const displayName = document.getElementById('displayName').value;
          const username = document.getElementById('username').value;
          const email = document.getElementById('email').value;
          const password = document.getElementById('password').value;

          const errorDiv = document.getElementById('error');
          const successDiv = document.getElementById('success');
          const button = e.target.querySelector('button');

          errorDiv.style.display = 'none';
          successDiv.style.display = 'none';
          button.disabled = true;
          button.textContent = 'Creating Account...';

          try {
            const response = await fetch('/api/auth/register', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ displayName, username, email, password })
            });

            const data = await response.json();

            if (!response.ok) {
              throw new Error(data.error || 'Sign up failed');
            }

            localStorage.setItem('venture_token', data.token);
            successDiv.textContent = '✓ Account created! Redirecting to your feed...';
            successDiv.style.display = 'block';

            setTimeout(() => {
              window.location.href = '/app';
            }, 1500);
          } catch (err) {
            errorDiv.textContent = '✗ ' + err.message;
            errorDiv.style.display = 'block';
            button.disabled = false;
            button.textContent = 'Sign Up';
          }
        });
      </script>
    </body>
    </html>
  `);
});

// ── LOGIN PAGE ────────────────────────────────
app.get('/login', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Sign In - VENTURE</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          background: linear-gradient(135deg, #0A0A0F 0%, #1a1a2e 100%);
          color: #fff;
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }
        .container { max-width: 500px; width: 100%; }
        .card {
          background: rgba(26, 26, 46, 0.8);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(124, 58, 237, 0.2);
          border-radius: 16px;
          padding: 40px;
        }
        .logo {
          width: 60px;
          height: 60px;
          background: linear-gradient(135deg, #7C3AED, #06B6D4);
          border-radius: 12px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 32px;
          font-weight: 800;
          margin: 0 auto 24px;
        }
        h1 { font-size: 24px; text-align: center; margin-bottom: 8px; }
        .subtitle { text-align: center; color: #94A3B8; margin-bottom: 32px; font-size: 14px; }
        .form-group { margin-bottom: 20px; }
        label { display: block; margin-bottom: 8px; font-weight: 500; font-size: 14px; color: #E2E8F0; }
        input {
          width: 100%;
          padding: 12px 16px;
          border: 1px solid #374151;
          border-radius: 8px;
          background: rgba(15, 23, 42, 0.8);
          color: #fff;
          font-size: 14px;
          transition: all 0.3s;
        }
        input:focus {
          outline: none;
          border-color: #7C3AED;
          box-shadow: 0 0 0 3px rgba(124, 58, 237, 0.1);
        }
        button {
          width: 100%;
          padding: 12px;
          margin-top: 24px;
          background: linear-gradient(135deg, #7C3AED, #06B6D4);
          color: #fff;
          border: none;
          border-radius: 8px;
          font-weight: 600;
          font-size: 16px;
          cursor: pointer;
          transition: all 0.3s;
        }
        button:hover {
          transform: translateY(-2px);
          box-shadow: 0 10px 25px rgba(124, 58, 237, 0.3);
        }
        button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .link { text-align: center; margin-top: 20px; color: #94A3B8; font-size: 14px; }
        .link a { color: #7C3AED; text-decoration: none; font-weight: 600; }
        .error {
          background: rgba(239, 68, 68, 0.1);
          border: 1px solid #EF4444;
          color: #FECACA;
          padding: 12px;
          border-radius: 8px;
          margin-bottom: 20px;
          display: none;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="card">
          <div class="logo">V</div>
          <h1>Welcome Back</h1>
          <p class="subtitle">Sign in to your VENTURE account</p>

          <div id="error" class="error"></div>

          <form id="loginForm">
            <div class="form-group">
              <label for="email">Email or Username</label>
              <input type="text" id="email" name="email" placeholder="you@example.com" required>
            </div>

            <div class="form-group">
              <label for="password">Password</label>
              <input type="password" id="password" name="password" placeholder="••••••••" required>
            </div>

            <button type="submit">Sign In</button>
          </form>

          <div class="link">
            Don't have an account? <a href="/signup">Sign Up</a>
          </div>
        </div>
      </div>

      <script>
        document.getElementById('loginForm').addEventListener('submit', async (e) => {
          e.preventDefault();

          const identifier = document.getElementById('email').value;
          const password = document.getElementById('password').value;

          const errorDiv = document.getElementById('error');
          const button = e.target.querySelector('button');

          errorDiv.style.display = 'none';
          button.disabled = true;
          button.textContent = 'Signing In...';

          try {
            const response = await fetch('/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ identifier, password })
            });

            const data = await response.json();

            if (!response.ok) {
              throw new Error(data.error || 'Sign in failed');
            }

            localStorage.setItem('venture_token', data.token);
            window.location.href = '/app';
          } catch (err) {
            errorDiv.textContent = '✗ ' + err.message;
            errorDiv.style.display = 'block';
            button.disabled = false;
            button.textContent = 'Sign In';
          }
        });
      </script>
    </body>
    </html>
  `);
});

// ── HEALTH ────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    platform: 'VENTURE',
    database: 'PostgreSQL',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

// ── API ROUTERS (src/routes/*) ────────────────
// All real API logic lives in src/routes/*.js (JWT auth via middleware/auth.js,
// matching what the mobile/studio clients actually call). The old inline
// auth/posts/users handlers that used to live here were a pre-router stub
// (in-memory sessions, no 2FA/validation/etc.) and have been removed in favor
// of the real routers below.
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/posts', require('./routes/posts'));
app.use('/api/feed', require('./routes/feed'));
app.use('/api/reels', require('./routes/reels'));
app.use('/api/stories', require('./routes/stories'));
app.use('/api/gaming', require('./routes/gaming'));
app.use('/api/live', require('./routes/live'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/monetization', require('./routes/monetization'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/search', require('./routes/search'));
app.use('/api/import', require('./routes/import'));
app.use('/api/upload', require('./routes/upload'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/content', require('./routes/content'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/communities', require('./routes/communities'));
app.use('/api/ownership', require('./routes/ownership'));
// NOTE: /api/webhooks is mounted earlier (before express.json()) with a raw
// body parser — Stripe signature verification needs the unparsed buffer.


// ── 404 ───────────────────────────────────────
app.use((req, res) => res.status(404).json({ error: 'Route not found' }));

// ── ERROR HANDLER ─────────────────────────────
app.use((err, req, res, next) => {
  logger.error('Error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ── START ─────────────────────────────────────
const PORT = parseInt(process.env.PORT) || 3000;

async function start() {
  try {
    // Test DB connection
    await prisma.$queryRaw`SELECT 1`;
    logger.info('✓ Database connected');

    await connectRedis();
    initSocket(server);
    logger.info('✓ Socket.io initialized');

    await startMediaServer();
    logger.info('✓ RTMP media server started');

    server.listen(PORT, '0.0.0.0', () => {
      logger.info(`🚀 VENTURE API running on port ${PORT}`);
      logger.info(`📡 PostgreSQL connected - persistent storage enabled`);
    });
  } catch (err) {
    logger.error('Failed to start server:', err);
    process.exit(1);
  }
}

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  await stopMediaServer();
  await prisma.$disconnect();
  server.close(() => process.exit(0));
});

start();

module.exports = { app, server, prisma };

