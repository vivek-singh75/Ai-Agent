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

async function safeDeleteR2Clip(clip) {
  if (!clip?.r2Key) return clip;
  try {
    await deleteClipFromR2(clip.r2Key);
    return { ...clip, r2Key: null, previewUrl: null };
  } catch (err) {
    console.warn(`R2 delete warning for ${clip.r2Key}:`, err.message);
    return clip;
  }
}

async function cleanupTempDir(workDir) {
  if (!workDir) return;
  try {
    await fs.rm(workDir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`Temp directory cleanup warning for ${workDir}:`, err.message);
  }
}

// Node 1: Download YouTube video or verify local file
async function ingestNode(state) {
  await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'ingesting' });
  await fs.mkdir(state.workDir, { recursive: true });

  try {
    const resolvedVideoPath = await resolveVideoSource(state.sourceInput, state.workDir);
    return { resolvedVideoPath };
  } catch (err) {
    await ClipJob.findOneAndUpdate(
      { threadId: state.threadId },
      { status: 'failed', error: err.message }
    );
    throw err;
  }
}

// Node 2: Audio transcription via Gemini + SRT generation
async function transcribeNode(state) {
  await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'transcribing' });
  const { srtContent } = await transcribeVideo(state.resolvedVideoPath, state.workDir);
  return { srtContent };
}

// Node 3: Gemini structured viral timestamp detection + validation
async function analyzeNode(state) {
  await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'analyzing' });
  const rawClips = await detectViralMoments(state.srtContent);

  const validClips = (Array.isArray(rawClips) ? rawClips : []).filter((clip) => {
    const startSec = srtTimeToSeconds(clip.startTime);
    const endSec = srtTimeToSeconds(clip.endTime);
    return endSec > startSec && endSec - startSec >= 10;
  });

  const clips = validClips.map((clip, idx) => ({
    ...clip,
    clipId: `clip_${idx + 1}_${crypto.randomBytes(3).toString('hex')}`,
    status: 'pending_review',
  }));

  return { clips };
}

// Node 4: FFmpeg 9:16 rendering + Cloudflare R2 upload
async function renderAndUploadNode(state) {
  const processedClips = [];

  for (const clip of state.clips) {
    await ClipJob.findOneAndUpdate({ threadId: state.threadId }, { status: 'rendering' });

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

  return { clips: processedClips };
}

// Node 5: Human-in-the-Loop Pause Gate + immediate R2 cleanup for rejected clips
async function humanApprovalNode(state) {
  const rawDecisions = interrupt({
    threadId: state.threadId,
    message: 'Review generated vertical clips, edit metadata, and approve or reject.',
    clips: state.clips,
  });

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
      mergedClip = await safeDeleteR2Clip(mergedClip);
    }

    updatedClips.push(mergedClip);
  }

  await ClipJob.findOneAndUpdate(
    { threadId: state.threadId },
    { status: 'publishing', clips: updatedClips }
  );

  return { clips: updatedClips, reviewDecisions: decisions };
}

// Node 6: Publish approved clips, delete published R2 objects, and clean local temp dir
async function publishNode(state) {
  const finalClips = [];

  for (const clip of state.clips) {
    if (clip.status !== 'approved') {
      finalClips.push(clip);
      continue;
    }

    try {
      const publishedUrls = await publishApprovedClip(clip);
      let publishedClip = {
        ...clip,
        status: 'published',
        publishedUrls,
      };
      publishedClip = await safeDeleteR2Clip(publishedClip);
      finalClips.push(publishedClip);
    } catch (err) {
      finalClips.push({
        ...clip,
        status: 'failed',
        error: err.message,
      });
    }
  }

  await ClipJob.findOneAndUpdate(
    { threadId: state.threadId },
    { status: 'completed', clips: finalClips }
  );

  await cleanupTempDir(state.workDir);

  return { clips: finalClips };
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