import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectDB } from './src/DB/db.js';
import { buildClipperGraph } from './src/agent/clipperGraph.js';
import { createJobRouter } from './src/routes/job.routes.js';

const app = express();

const allowedOrigins = [
    "http://localhost:5173",
    "https://vivek-singh75.github.io",
];

app.use(cors({
    origin: function (origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error("Not allowed by CORS"));
        }
    },
    credentials: true
}));
 

app.use(express.json());

const mongoClient = await connectDB();
const clipperGraph = buildClipperGraph(mongoClient);

app.use('/api/jobs', createJobRouter(clipperGraph));

// Express 5 global error handler
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Internal Server Error' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`HITL Clipper Server running on http://localhost:${PORT}`);
});