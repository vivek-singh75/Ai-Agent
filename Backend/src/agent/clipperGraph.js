import { StateGraph, Annotation, START, END, interrupt } from '@langchain/langgraph';
import { MongoDBSaver } from '@langchain/langgraph-checkpoint-mongodb';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';

import { ClipJob } from '../models/clipJob.js';
import { resolveVideoSource } from '../services/mediaIngest.service.js';
import { transcribeVideo } from '../services/transcribe.service.js';
import { detectViralMoments } from '../services/gemini.service.js';
import { createClipSrt, srtTimeToSeconds } from '../utils/srtParser.js';
import { renderVerticalClip } from '../services/ffmpeg.service.js';
import { uploadClipToR2, deleteClipFromR2 } from '../services/r2Storage.service.js';
import { publishApprovedClip } from '../services/publisher.service.js';

const ClipperState = Annotation.Root({
  threadId: Annotation({ reducer: (_, y) => y }),
  sourceInput: Annotation({ reducer: (_, y) => y }),
  workDir: Annotation({ reducer: (_, y) => y }),
  resolvedVideoPath: Annotation({ reducer: (_, y) => y }),
  srtContent: Annotation({ reducer: (_, y) => y }),
  clips: Annotation({ reducer: (_, y) => y, default: () => [] }),
  reviewDecisions: Annotation({ reducer: (_, y) => y, default: () => [] }),
});

function isGraphInterrupt(err) {
  return Boolean(err?.interrupts) || err?.name === 'GraphInterrupt';
}

async function logStep(threadId, step, message, level = 'info') {
  const prefix =
    level === 'error' ? '❌' : level === 'warn' ? '⚠️' : level === 'success' ? '✅' : '🔹';
  console.log(`${prefix} [${threadId}] [${step}] ${message}`);

  try {
    await ClipJob.findOneAndUpdate(
      { threadId },
      {
        $push: {
          logs: {
            $each: [{ timestamp: new Date(), step, level, message }],
            $slice: -100,
          },
        },
      }
    );
  } catch (err) {
    console.warn(`[${threadId}] Failed to persist log entry:`, err.message);
  }
}

async function safeDeleteR2Clip(clip, threadId) {
  if (!clip?.r2Key) return clip;
  try {
    await deleteClipFromR2(clip.r2Key);
    await logStep(threadId, 'r2_cleanup', `Deleted R2 object: ${clip.r2Key}`, 'info');
    return { ...clip, r2Key: null, previewUrl: null };
  } catch (err) {
    await logStep(
      threadId,
      'r2_cleanup',
      `Failed to delete R2 object ${clip.r2Key}: ${err.message}`,
      'warn'
    );
    return clip;
  }
}

async function cleanupTempDir(workDir, threadId) {
  if (!workDir) return;
  try {
    await fs.rm(workDir, { recursive: true, force: true });
    await logStep(threadId, 'cleanup', `Cleaned temp directory: ${workDir}`, 'info');
  } catch (err) {
    await logStep(
      threadId,
      'cleanup',
      `Temp directory cleanup warning (${workDir}): ${err.message}`,
      'warn'
    );
  }
}

async function ingestNode(state) {
  await ClipJob.findOneAndUpdate(
    { threadId: state.threadId },
    { status: 'ingesting', errorMessage: null }
  );
  await logStep(state.threadId, 'ingesting', `Starting media ingest for: ${state.sourceInput}`);
  await fs.mkdir(state.workDir, { recursive: true });

  try {
    const resolvedVideoPath = await resolveVideoSource(state.sourceInput, state.workDir);
    await logStep(state.threadId, 'ingesting', `Source video ready: ${resolvedVideoPath}`, 'success');
    return { resolvedVideoPath };
  } catch (err) {
    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'failed', errorMessage: err.message }
    );
    await logStep(state.threadId, 'ingesting', `Ingest failed: ${err.message}`, 'error');
    throw err;
  }
}

async function transcribeNode(state) {
  try {
    await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'transcribing' });
    await logStep(state.threadId, 'transcribing', 'Extracting audio & generating SRT via Gemini...');
    const { srtContent } = await transcribeVideo(state.resolvedVideoPath, state.workDir);
    if (!srtContent || !srtContent.trim()) {
      throw new Error('Transcription returned empty SRT content');
    }
    await logStep(state.threadId, 'transcribing', 'Transcription complete', 'success');
    return { srtContent };
  } catch (err) {
    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'failed', errorMessage: err.message }
    );
    await logStep(state.threadId, 'transcribing', `Transcription failed: ${err.message}`, 'error');
    throw err;
  }
}

async function analyzeNode(state) {
  try {
    await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'analyzing' });
    await logStep(state.threadId, 'analyzing', 'Detecting viral moments from SRT...');
    const rawClips = await detectViralMoments(state.srtContent);

    const validClips = (Array.isArray(rawClips) ? rawClips : []).filter((clip) => {
      const startSec = srtTimeToSeconds(clip.startTime);
      const endSec = srtTimeToSeconds(clip.endTime);
      return (
        Number.isFinite(startSec) &&
        Number.isFinite(endSec) &&
        endSec > startSec &&
        endSec - startSec >= 10
      );
    });

    if (validClips.length === 0) {
      throw new Error('No valid viral clips (>= 10s) found in transcript');
    }

    const clips = validClips.map((clip, idx) => ({
      ...clip,
      clipId: `clip_${idx + 1}_${crypto.randomBytes(3).toString('hex')}`,
      status: 'pending_review',
    }));

    await logStep(state.threadId, 'analyzing', `Selected ${clips.length} clip(s)`, 'success');
    return { clips };
  } catch (err) {
    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'failed', errorMessage: err.message }
    );
    await logStep(state.threadId, 'analyzing', `Analysis failed: ${err.message}`, 'error');
    throw err;
  }
}

async function renderAndUploadNode(state) {
  try {
    const processedClips = [];
    for (const clip of state.clips) {
      await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'rendering' });
      await logStep(state.threadId, 'rendering', `Rendering ${clip.clipId}...`);

      const clipSrtPath = path.join(state.workDir, `${clip.clipId}.srt`);
      const outputVideoPath = path.join(state.workDir, `${clip.clipId}.mp4`);
      const r2Key = `jobs/${state.threadId}/${clip.clipId}.mp4`;

      await createClipSrt(state.srtContent, clip.startTime, clip.endTime, clipSrtPath);
      await renderVerticalClip({
        sourceVideoPath: state.resolvedVideoPath,
        clipSrtPath,
        startTimeSrt: clip.startTime,
        endTimeSrt: clip.endTime,
        outputVideoPath,
      });

      await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'uploading' });
      await logStep(state.threadId, 'uploading', `Uploading ${clip.clipId} to R2...`);
      const previewUrl = await uploadClipToR2(outputVideoPath, r2Key);

      processedClips.push({
        ...clip,
        localPath: outputVideoPath,
        r2Key,
        previewUrl,
      });
    }

    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'awaiting_approval', clips: processedClips }
    );
    await logStep(state.threadId, 'awaiting_approval', 'Clips ready for review', 'success');
    return { clips: processedClips };
  } catch (err) {
    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'failed', errorMessage: err.message }
    );
    await logStep(state.threadId, 'rendering', `Render/upload failed: ${err.message}`, 'error');
    throw err;
  }
}

async function humanApprovalNode(state) {
  await ClipJob.findOneAndUpdate(
    { threadId: state.threadId },
    { status: 'awaiting_approval', clips: state.clips }
  );

  const rawDecisions = interrupt({
    threadId: state.threadId,
    message: 'Review generated vertical clips, edit metadata, and approve or reject.',
    clips: state.clips,
  });

  await logStep(state.threadId, 'awaiting_approval', 'Resumed from approval gate');
  const decisions = Array.isArray(rawDecisions) ? rawDecisions : [];
  const decisionMap = new Map(decisions.map((d) => [d.clipId, d]));
  const updatedClips = [];

  for (const clip of state.clips) {
    const humanEdit = decisionMap.get(clip.clipId);
    if (!humanEdit) {
      updatedClips.push(clip);
      continue;
    }

    const normalizedStatus = humanEdit.status === 'rejected' ? 'rejected' : 'approved';
    let mergedClip = {
      ...clip,
      title: humanEdit.title ?? clip.title,
      description: humanEdit.description ?? clip.description,
      hashtags: Array.isArray(humanEdit.hashtags) ? humanEdit.hashtags : clip.hashtags,
      status: normalizedStatus,
    };

    if (normalizedStatus === 'rejected') {
      mergedClip = await safeDeleteR2Clip(mergedClip, state.threadId);
    }
    updatedClips.push(mergedClip);
  }

  await ClipJob.findOneAndUpdate(
    { threadId: state.threadId },
    { status: 'publishing', clips: updatedClips }
  );
  await logStep(state.threadId, 'publishing', 'Publishing approved clips...');
  return { clips: updatedClips, reviewDecisions: decisions };
}

async function publishNode(state) {
  try {
    const finalClips = [];
    let publishedCount = 0;
    let failedCount = 0;

    for (const clip of state.clips) {
      if (clip.status !== 'approved') {
        finalClips.push(clip);
        continue;
      }

      try {
        await logStep(state.threadId, 'publishing', `Publishing ${clip.clipId}...`);
        const publishedUrls = await publishApprovedClip(clip);
        let publishedClip = {
          ...clip,
          status: 'published',
          publishedUrls,
          error: null,
        };
        publishedClip = await safeDeleteR2Clip(publishedClip, state.threadId);
        finalClips.push(publishedClip);
        publishedCount++;
      } catch (err) {
        failedCount++;
        finalClips.push({
          ...clip,
          status: 'failed',
          error: err.message,
        });
        await logStep(state.threadId, 'publishing', `Publish failed (${clip.clipId}): ${err.message}`, 'error');
      }
    }

    const finalStatus = publishedCount === 0 && failedCount > 0 ? 'failed' : 'completed';
    const finalErrorMessage =
      finalStatus === 'failed'
        ? finalClips.find((c) => c.status === 'failed')?.error || 'Publishing failed'
        : null;

    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: finalStatus, clips: finalClips, errorMessage: finalErrorMessage }
    );

    await cleanupTempDir(state.workDir, state.threadId);
    await logStep(state.threadId, finalStatus, `Finished with status: ${finalStatus}`, 'success');
    return { clips: finalClips };
  } catch (err) {
    if (isGraphInterrupt(err)) throw err;
    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'failed', errorMessage: err.message }
    );
    await logStep(state.threadId, 'publishing', `Publish node error: ${err.message}`, 'error');
    throw err;
  }
}

export function buildClipperGraph(mongoClient) {
  const checkpointer = new MongoDBSaver({
    client: mongoClient,
    dbName: 'hitl_video_clipper',
  });

  const workflow = new StateGraph(ClipperState)
    .addNode('ingest', ingestNode)
    .addNode('transcribe', transcribeNode)
    .addNode('analyze', analyzeNode)
    .addNode('renderAndUpload', renderAndUploadNode)
    .addNode('humanApproval', humanApprovalNode)
    .addNode('publish', publishNode)
    .addEdge(START, 'ingest')
    .addEdge('ingest', 'transcribe')
    .addEdge('transcribe', 'analyze')
    .addEdge('analyze', 'renderAndUpload')
    .addEdge('renderAndUpload', 'humanApproval')
    .addEdge('humanApproval', 'publish')
    .addEdge('publish', END);

  return workflow.compile({ checkpointer });
}