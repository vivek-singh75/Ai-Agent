import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { Command } from '@langchain/langgraph';
import { ClipJob } from '../models/clipJob.js';

export function createJobRouter(clipperGraph) {
  const router = express.Router();

  // 1. Start a new video clipping job
  router.post('/', async (req, res) => {
    const { sourceInput } = req.body;
    if (!sourceInput?.trim()) {
      return res.status(400).json({ error: 'sourceInput (YouTube URL or local path) is required' });
    }

    const threadId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const workDir = path.resolve('temp', threadId);

    const job = await ClipJob.create({
      threadId,
      sourceInput: sourceInput.trim(),
      status: 'ingesting',
    });

    // Run LangGraph in the background until it hits humanApprovalNode's interrupt()
    const config = { configurable: { thread_id: threadId } };
    clipperGraph
      .invoke({ threadId, sourceInput: sourceInput.trim(), workDir }, config)
      .catch(async (err) => {
        console.error(`[${threadId}] Pipeline error:`, err);
        await ClipJob.findOneAndUpdate(
          { threadId },
          { status: 'failed', errorMessage: err.message }
        );
      });

    res.status(202).json(job);
  });

  // 2. Poll job progress & retrieve generated clips for review
  router.get('/:threadId', async (req, res) => {
    const job = await ClipJob.findOne({ threadId: req.params.threadId });
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
  });

  // 3. Resume interrupted LangGraph workflow with human edits & approval decisions
  router.post('/:threadId/resume', async (req, res) => {
    const { decisions } = req.body; // Array of { clipId, title, description, hashtags, status }
    if (!Array.isArray(decisions)) {
      return res.status(400).json({ error: 'decisions array is required' });
    }

    const { threadId } = req.params;
    const job = await ClipJob.findOne({ threadId });
    if (!job) return res.status(404).json({ error: 'Job not found' });

    await ClipJob.findOneAndUpdate({ threadId }, { status: 'publishing' });

    const config = { configurable: { thread_id: threadId } };
    clipperGraph
      .invoke(new Command({ resume: decisions }), config)
      .catch(async (err) => {
        console.error(`[${threadId}] Resume publish error:`, err);
        await ClipJob.findOneAndUpdate(
          { threadId },
          { status: 'failed', errorMessage: err.message }
        );
      });

    res.json({ message: 'Publishing approved clips...', threadId });
  });

  return router;
}