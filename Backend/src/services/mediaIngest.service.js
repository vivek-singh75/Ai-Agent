import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';

export async function resolveVideoSource(sourceInput, workDir) {
  const trimmed = String(sourceInput || '').trim();
  if (!trimmed) {
    throw new Error('sourceInput is empty');
  }

  // If a local file path was passed
  const isUrl = /^https?:\/\//i.test(trimmed);
  if (!isUrl) {
    const resolvedLocal = path.resolve(trimmed);
    await fs.access(resolvedLocal);
    return resolvedLocal;
  }

  const outputTemplate = path.join(workDir, 'source_video.%(ext)s');
  const expectedMp4 = path.join(workDir, 'source_video.mp4');

  await new Promise((resolve, reject) => {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '-f', 'bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[ext=mp4]/best',
      '--merge-output-format', 'mp4',
      '-o', outputTemplate,
      trimmed,
    ];

    const proc = spawn('yt-dlp', args);
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('yt-dlp timed out after 120 seconds during ingest'));
    }, 120_000);

    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString()));

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to spawn yt-dlp: ${err.message}`));
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`yt-dlp exited with code ${code}: ${stderr || stdout}`));
      }
    });
  });

  // Ensure source_video.mp4 exists (handle fallback extension if needed)
  try {
    await fs.access(expectedMp4);
    return expectedMp4;
  } catch {
    const files = await fs.readdir(workDir);
    const downloaded = files.find((f) => f.startsWith('source_video.'));
    if (!downloaded) {
      throw new Error('yt-dlp completed without creating a source video file');
    }
    return path.join(workDir, downloaded);
  }
}