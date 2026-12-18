import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectDB } from './src/DB/db.js';
import { buildClipperGraph } from './src/agent/clipperGraph.js';
import { createJobRouter } from './src/routes/job.routes.js';

const app = express();

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'https://vivek-singh75.github.io',
];

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        console.warn(`⚠️ [CORS] Blocked origin: ${origin}`);
        callback(null, false);
      }
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '10mb' }));

app.use((req, _res, next) => {
  console.log(`➡️ [HTTP] ${req.method} ${req.originalUrl}`);
  next();
});

console.log('🔌 [Server] Connecting to MongoDB...');
const mongoClient = await connectDB();
console.log('✅ [Server] MongoDB connected');

console.log('🧠 [Server] Building LangGraph clipper workflow...');
const clipperGraph = buildClipperGraph(mongoClient);
console.log('✅ [Server] LangGraph clipper workflow ready');

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/jobs', createJobRouter(clipperGraph));

// Express 5 global error handler
app.use((err, req, res, _next) => {
  console.error(`❌ [Server] Error on ${req.method} ${req.originalUrl}:`, err);
  const status = err?.status || err?.statusCode || 500;
  res.status(status).json({ error: err?.message || 'Internal Server Error' });
});

process.on('unhandledRejection', (reason) => {
  console.error('❌ [Process] Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('❌ [Process] Uncaught Exception:', err);
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 [Server] HITL Clipper Server running on http://localhost:${PORT}`);
});