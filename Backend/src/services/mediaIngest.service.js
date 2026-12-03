// server/services/mediaIngest.service.js
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';

export async function resolveVideoSource(input, workDir) {
  const isUrl = /^https?:\/\//i.test(input.trim());

  if (!isUrl) {
    await fs.access(input); // Verifies the local .mp4 path exists
    return path.resolve(input);
  }

  const outputPath = path.join(workDir, 'source_video.mp4');

  return new Promise((resolve, reject) => {
    const ytdlp = spawn('yt-dlp', [
      '-f', 'bestvideo[ext=mp4][height<=1080]+bestaudio[ext=m4a]/best[ext=mp4]',
      '--merge-output-format', 'mp4',
      '-o', outputPath,
      input.trim(),
    ]);

    let stderr = '';
    ytdlp.stderr.on('data', (chunk) => (stderr += chunk.toString()));

    ytdlp.on('close', (code) => {
      if (code === 0) resolve(outputPath);
      else reject(new Error(`yt-dlp failed (exit ${code}): ${stderr}`));
    });
  });
}