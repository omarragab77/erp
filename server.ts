import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { initializeSchema } from './server/db.ts';
import { ensureEmptyTestWorkspace } from './server/seed.ts';
import { coreRouter } from './server/routes/core.ts';
import { financeRouter } from './server/routes/finance.ts';
import { operationsRouter } from './server/routes/operations.ts';
import { enterpriseRouter } from './server/routes/enterprise.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize SQLite database file directly inside /database/meridian_erp.db
initializeSchema();
// Pre-provision the clean empty test workspace so the DB file is immediately usable
ensureEmptyTestWorkspace(false);

const app = express();
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '2mb' }));

app.use('/api/v1', coreRouter);
app.use('/api/v1', financeRouter);
app.use('/api/v1', operationsRouter);
app.use('/api/v1', enterpriseRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

const isProd = process.env.NODE_ENV === 'production';
const distDir = path.resolve(__dirname, 'dist');

async function start(): Promise<void> {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Meridian ERP server listening on port ${port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start Meridian ERP server:', err);
  process.exit(1);
});
