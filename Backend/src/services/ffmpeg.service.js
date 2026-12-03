import { spawn } from 'node:child_process';
import path from 'node:path';
import { srtTimeToSeconds } from '../utils/srtParser.js';

export function renderVerticalClip({
  sourceVideoPath,
  clipSrtPath,
  startTimeSrt,
  endTimeSrt,
  outputVideoPath,
}) {
  return new Promise((resolve, reject) => {
    const startSec = Math.max(0, srtTimeToSeconds(startTimeSrt));
    const rawEndSec = srtTimeToSeconds(endTimeSrt);
    const durationSec = Math.max(1, rawEndSec - startSec).toFixed(3);
    // const clipSrtPath = path.join(state.workDir, 'current_clip.srt');


    const workDir = path.dirname(path.resolve(clipSrtPath));
    const srtFileName = path.basename(clipSrtPath);
    const absSourceVideo = path.resolve(sourceVideoPath);
    const absOutputVideo = path.resolve(outputVideoPath);

    // Escapes any special characters in the filename if present
    const safeSrtArg = srtFileName.replace(/([:\\'])/g, '\\$1');

    const subtitleStyle =
      'FontName=Arial,FontSize=10,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=1.5,Shadow=0.5,Alignment=2,MarginL=60,MarginR=60,MarginV=140';

    const filterComplex = [
      '[0:v]split=2[bg][fg]',
      '[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=25:5[bg_blur]',
      '[fg]scale=1080:-2[fg_scaled]',
      '[bg_blur][fg_scaled]overlay=(W-w)/2:(H-h)/2[composed]',
      `[composed]subtitles=${safeSrtArg}:force_style='${subtitleStyle}'[outv]`,
    ].join(';');

    const args = [
      '-y',
      '-ss', String(startSec),
      '-i', absSourceVideo,
      '-t', String(durationSec),
      '-filter_complex', filterComplex,
      '-map', '[outv]',
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '22',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      absOutputVideo,
    ];

    const ffmpeg = spawn('ffmpeg', args, { cwd: workDir });

    let stderr = '';
    ffmpeg.stderr.on('data', (chunk) => (stderr += chunk.toString()));

    ffmpeg.on('close', (code) => {
      if (code === 0) {
        resolve(absOutputVideo);
      } else {
        reject(new Error(`FFmpeg vertical render failed (exit ${code}): ${stderr}`));
      }
    });
  });
}