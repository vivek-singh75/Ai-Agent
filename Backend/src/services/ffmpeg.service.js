import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { srtTimeToSeconds } from '../utils/srtParser.js';

function getTailLines(text, maxLines = 25) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.slice(-maxLines).join('\n');
}

export async function renderVerticalClip({
  sourceVideoPath,
  clipSrtPath,
  startTimeSrt,
  endTimeSrt,
  outputVideoPath,
  outputPath,
}) {
  const resolvedOutParam = outputVideoPath || outputPath;

  if (!sourceVideoPath || typeof sourceVideoPath !== 'string') {
    throw new Error('renderVerticalClip: "sourceVideoPath" is required');
  }
  if (!resolvedOutParam || typeof resolvedOutParam !== 'string') {
    throw new Error('renderVerticalClip: "outputVideoPath" is required');
  }

  const rawStartSec = srtTimeToSeconds(startTimeSrt);
  const rawEndSec = srtTimeToSeconds(endTimeSrt);

  if (!Number.isFinite(rawStartSec) || !Number.isFinite(rawEndSec) || rawEndSec <= rawStartSec) {
    throw new Error(
      `Invalid clip timestamps: start="${startTimeSrt}" (${rawStartSec}s), end="${endTimeSrt}" (${rawEndSec}s)`
    );
  }

  const startSec = Math.max(0, rawStartSec);
  const durationSec = Number(Math.max(1, rawEndSec - startSec).toFixed(3));

  const absSourceVideo = path.resolve(sourceVideoPath);
  const absOutputVideo = path.resolve(resolvedOutParam);
  const absClipSrt = clipSrtPath ? path.resolve(clipSrtPath) : null;
  const workDir = absClipSrt ? path.dirname(absClipSrt) : path.dirname(absOutputVideo);

  await fs.mkdir(workDir, { recursive: true });
  await fs.mkdir(path.dirname(absOutputVideo), { recursive: true });

  // Subtitles remain OFF unless explicitly enabled via BURN_SUBTITLES=true
  const allowSubtitles = process.env.BURN_SUBTITLES === 'true';
  let hasSubtitles = false;

  if (allowSubtitles && absClipSrt) {
    try {
      const srtText = await fs.readFile(absClipSrt, 'utf8');
      hasSubtitles = Boolean(srtText && srtText.trim().length > 0);
    } catch {
      hasSubtitles = false;
    }
  }

  const zoomFactor = Number(process.env.CLIP_ZOOM_FACTOR) || 1.2;
  const scaledFgWidth = Math.round((1080 * zoomFactor) / 2) * 2;
  const maxFgHeight = Number(process.env.CLIP_MAX_FG_HEIGHT) || 1350;

  const filterSteps = [
    '[0:v]split=2[bg][fg]',
    '[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=16:2,eq=brightness=-0.08[bg_blur]',
    `[fg]scale=${scaledFgWidth}:-2,crop=1080:min(ih\\,${maxFgHeight}):(iw-1080)/2:(ih-min(ih\\,${maxFgHeight}))/2[fg_scaled]`,
    '[bg_blur][fg_scaled]overlay=(W-w)/2:(H-h)/2[composed]',
  ];

  if (hasSubtitles && absClipSrt) {
    const srtFileName = path.basename(absClipSrt);
    const safeSrtArg = srtFileName.replace(/([:\\'])/g, '\\$1');
    const subtitleStyle =
      'FontName=Arial,FontSize=10,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=1.5,Shadow=0.5,Alignment=2,MarginL=60,MarginR=60,MarginV=140';
    filterSteps.push(`[composed]subtitles=${safeSrtArg}:force_style='${subtitleStyle}'[outv]`);
  } else {
    filterSteps.push('[composed]null[outv]');
  }

  const filterComplex = filterSteps.join(';');

  const args = [
    '-y',
    '-ss',
    String(startSec),
    '-t',
    String(durationSec),
    '-i',
    absSourceVideo,
    '-filter_complex',
    filterComplex,
    '-map',
    '[outv]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    absOutputVideo,
  ];

  console.log(
    `🎬 [FFmpeg] Rendering ${path.basename(absOutputVideo)} | start=${startSec}s, duration=${durationSec}s, zoom=${zoomFactor}x, subtitles=${hasSubtitles}`
  );

  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', args, { cwd: workDir });

    let stderr = '';
    ffmpeg.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 50000) {
        stderr = stderr.slice(-25000);
      }
    });

    ffmpeg.on('error', (err) => {
      console.error(`❌ [FFmpeg] Failed to spawn process for ${path.basename(absOutputVideo)}: ${err.message}`);
      reject(new Error(`Failed to start FFmpeg: ${err.message}`));
    });

    ffmpeg.on('close', (code) => {
      if (code === 0) {
        console.log(`✅ [FFmpeg] Completed ${path.basename(absOutputVideo)}`);
        resolve(absOutputVideo);
      } else {
        const tail = getTailLines(stderr, 25);
        console.error(`❌ [FFmpeg] Exit ${code} for ${path.basename(absOutputVideo)}\n${tail}`);
        reject(new Error(`FFmpeg vertical render failed (exit ${code}): ${tail}`));
      }
    });
  });
}
