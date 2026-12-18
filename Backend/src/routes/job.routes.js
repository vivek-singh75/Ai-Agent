import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { Command } from '@langchain/langgraph';
import { ClipJob } from '../models/clipJob.js';

function isInterruptSignal(err) {
  return Boolean(err?.interrupts) || err?.name === 'GraphInterrupt';
}

export function createJobRouter(clipperGraph) {
  const router = express.Router();

  // 1. Start a new video clipping job
  router.post('/', async (req, res) => {
    try {
      const { sourceInput } = req.body || {};
      if (!sourceInput?.trim()) {
        return res
          .status(400)
          .json({ error: 'sourceInput (YouTube URL or local path) is required' });
      }

      const threadId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const workDir = path.resolve('temp', threadId);

      const job = await ClipJob.create({
        threadId,
        sourceInput: sourceInput.trim(),
        status: 'ingesting',
      });

      const config = { configurable: { thread_id: threadId } };
      clipperGraph
        .invoke({ threadId, sourceInput: sourceInput.trim(), workDir }, config)
        .catch(async (err) => {
          if (isInterruptSignal(err)) return;
          console.error(`[${threadId}] Pipeline error:`, err);
          await ClipJob.findOneAndUpdate(
            { threadId },
            { status: 'failed', errorMessage: err?.message || String(err) }
          ).catch(() => {});
        });

      return res.status(202).json(job);
    } catch (err) {
      console.error('Create job route error:', err);
      return res.status(500).json({ error: err?.message || 'Failed to create job' });
    }
  });

  // 2. Poll job progress & retrieve generated clips for review
  router.get('/:threadId', async (req, res) => {
    try {
      const job = await ClipJob.findOne({ threadId: req.params.threadId });
      if (!job) return res.status(404).json({ error: 'Job not found' });
      return res.json(job);
    } catch (err) {
      console.error('Get job route error:', err);
      return res.status(500).json({ error: err?.message || 'Failed to fetch job' });
    }
  });

  // 3. Resume interrupted LangGraph workflow with human edits & approval decisions
  router.post('/:threadId/resume', async (req, res) => {
    try {
      const { decisions } = req.body || {};
      if (!Array.isArray(decisions) || decisions.length === 0) {
        return res.status(400).json({ error: 'decisions non-empty array is required' });
      }

      const { threadId } = req.params;
      const job = await ClipJob.findOne({ threadId });
      if (!job) return res.status(404).json({ error: 'Job not found' });

      await ClipJob.findOneAndUpdate(
        { threadId },
        { status: 'publishing', errorMessage: null }
      );

      const config = { configurable: { thread_id: threadId } };
      clipperGraph
        .invoke(new Command({ resume: decisions }), config)
        .catch(async (err) => {
          if (isInterruptSignal(err)) return;
          console.error(`[${threadId}] Resume publish error:`, err);
          await ClipJob.findOneAndUpdate(
            { threadId },
            { status: 'failed', errorMessage: err?.message || String(err) }
          ).catch(() => {});
        });

      return res.json({ message: 'Publishing approved clips...', threadId });
    } catch (err) {
      console.error('Resume job route error:', err);
      return res.status(500).json({ error: err?.message || 'Failed to resume job' });
    }
  });

  return router;
}