import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { deleteSupabaseAccount } from './server/accountDeletion.ts';
import { scanExpenseReceiptWithGemini } from './server/expenseReceiptOcr.ts';
import {
  checkAndConsumeServerOcrQuota,
  scanFuelReceiptWithGemini,
  verifySupabaseBearerToken,
} from './server/fuelReceiptOcr.ts';
import { scanRideOfferWithGemini } from './server/rideOfferOcr.ts';
import {
  MAJOR_AIRPORT_HUBS,
  MAJOR_TRAIN_HUBS,
  fetchFlightBoard,
  fetchTrainBoard,
  lookupFlightOrTrain,
  searchSncfStations,
} from './server/transitRadar.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  app.post('/api/analyse-course', async (req: Request, res: Response) => {
    const [auth, quotaCheck] = await Promise.all([
      verifySupabaseBearerToken(req.headers.authorization),
      checkAndConsumeServerOcrQuota(req.headers.authorization, 'ocr_bulle'),
    ]);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!quotaCheck.ok) {
      res.status(quotaCheck.status).json({
        error: quotaCheck.error,
        quota: quotaCheck.quota,
      });
      return;
    }

    const result = await scanRideOfferWithGemini({
      imageBase64: req.body?.imageBase64,
      mimeType: req.body?.mimeType,
    });
    res.status(result.status).json(
      quotaCheck.quota ? { ...result.body, quota: quotaCheck.quota } : result.body
    );
  });

  app.post('/api/scan-fuel-receipt', async (req: Request, res: Response) => {
    const auth = await verifySupabaseBearerToken(req.headers.authorization);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const quotaCheck = await checkAndConsumeServerOcrQuota(
      req.headers.authorization,
      'ocr_justificatifs'
    );
    if (!quotaCheck.ok) {
      res.status(quotaCheck.status).json({
        error: quotaCheck.error,
        quota: quotaCheck.quota,
      });
      return;
    }

    const result = await scanFuelReceiptWithGemini({
      imageBase64: req.body?.imageBase64,
      mimeType: req.body?.mimeType,
    });
    res.status(result.status).json(
      quotaCheck.quota ? { ...result.body, quota: quotaCheck.quota } : result.body
    );
  });

  app.post('/api/scan-expense-receipt', async (req: Request, res: Response) => {
    const auth = await verifySupabaseBearerToken(req.headers.authorization);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const quotaCheck = await checkAndConsumeServerOcrQuota(
      req.headers.authorization,
      'ocr_justificatifs'
    );
    if (!quotaCheck.ok) {
      res.status(quotaCheck.status).json({
        error: quotaCheck.error,
        quota: quotaCheck.quota,
      });
      return;
    }

    const result = await scanExpenseReceiptWithGemini({
      imageBase64: req.body?.imageBase64,
      mimeType: req.body?.mimeType,
      hint: req.body?.hint,
    });
    res.status(result.status).json(
      quotaCheck.quota ? { ...result.body, quota: quotaCheck.quota } : result.body
    );
  });

  app.get('/api/transit-radar/hubs', (_req: Request, res: Response) => {
    res.json({
      trains: MAJOR_TRAIN_HUBS,
      airports: MAJOR_AIRPORT_HUBS,
      flightsConfigured: Boolean(
        (process.env.AVIATIONSTACK_API_KEY || '').trim() ||
          (process.env.AERODATABOX_RAPIDAPI_KEY || '').trim() ||
          (process.env.RAPIDAPI_KEY || '').trim()
      ),
    });
  });

  app.get('/api/transit-radar/stations/search', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const results = await searchSncfStations(q);
    res.json({ results });
  });

  app.get('/api/transit-radar/trains', async (req: Request, res: Response) => {
    const uic = typeof req.query.uic === 'string' ? req.query.uic : '';
    const result = await fetchTrainBoard(uic);
    res.status(result.status).json(result.body);
  });

  app.get('/api/transit-radar/flights', async (req: Request, res: Response) => {
    const iata = typeof req.query.iata === 'string' ? req.query.iata : '';
    const result = await fetchFlightBoard(iata);
    res.status(result.status).json(result.body);
  });

  app.get('/api/transit-radar/lookup', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const typeHint = typeof req.query.type === 'string' ? req.query.type : undefined;
    const uic = typeof req.query.uic === 'string' ? req.query.uic : undefined;
    const result = await lookupFlightOrTrain({ query: q, typeHint, preferredUic: uic });
    res.status(result.status).json(result.body);
  });

  app.delete('/api/account', async (req: Request, res: Response) => {
    const result = await deleteSupabaseAccount(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
