import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApp } from './server/app.ts';

async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';
  const { app, close } = createApp();

  const presentationDir = path.resolve(process.cwd(), isProd ? 'dist' : 'public');
  const presentationFiles: Record<string, string> = {
    'CivicPulse_AI_Hackathon_PPT.pdf': 'application/pdf',
    'CivicPulse_AI_Hackathon_PPT.pptx':
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  for (const [filename, contentType] of Object.entries(presentationFiles)) {
    app.get(`/${filename}`, (_req, res, next) => {
      const filePath = path.join(presentationDir, filename);
      if (!fs.existsSync(filePath)) return next();
      res.type(contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.sendFile(filePath);
    });
  }

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(503).send('Application build not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`CivicPulse AI listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
