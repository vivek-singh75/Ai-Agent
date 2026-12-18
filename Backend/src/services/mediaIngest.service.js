import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';

function getTailLines(text, maxLines = 25) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.slice(-maxLines).join('\n');
}

function runYtDlpOnce({ ytDlpBin, args, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ytDlpBin, args);
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const finishResolve = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      finishReject(
        new Error(`yt-dlp timed out after ${Math.round(timeoutMs / 1000)} seconds during ingest`)
      );
    }, timeoutMs);

    proc.stdout.on('data', (d) => {
      stdout += d.toString();
      if (stdout.length > 30000) stdout = stdout.slice(-15000);
    });

    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 30000) stderr = stderr.slice(-15000);
    });

    proc.on('error', (err) => {
      finishReject(new Error(`Failed to spawn ${ytDlpBin}: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code === 0) {
        finishResolve();
      } else {
        const details = getTailLines(stderr || stdout, 25);
        finishReject(new Error(`yt-dlp exited with code ${code}: ${details}`));
      }
    });
  });
}

async function resolveCookiesPath() {
  const envCookiePath = process.env.YTDLP_COOKIES_FILE?.trim();
  const candidates = [];

  if (envCookiePath) {
    candidates.push(path.resolve(envCookiePath));
  }
  candidates.push(path.resolve(process.cwd(), 'cookies.txt'));

  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile() && stat.size > 0) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

export async function resolveVideoSource(sourceInput, workDir) {
  const trimmed = String(sourceInput || '').trim();
  if (!trimmed) {
    throw new Error('sourceInput is empty');
  }

  const isUrl = /^https?:\/\//i.test(trimmed);
  if (!isUrl) {
    const resolvedLocal = path.resolve(trimmed);
    console.log(`📁 [Ingest] Checking local video file: ${resolvedLocal}`);
    const stats = await fs.stat(resolvedLocal);
    if (!stats.isFile()) {
      throw new Error(`Local sourceInput is not a file: ${resolvedLocal}`);
    }
    console.log(`✅ [Ingest] Verified local file (${(stats.size / (1024 * 1024)).toFixed(2)} MB)`);
    return resolvedLocal;
  }

  if (!workDir) {
    throw new Error('workDir is required when ingesting from a URL');
  }

  await fs.mkdir(workDir, { recursive: true });

  const existingFiles = await fs.readdir(workDir).catch(() => []);
  const staleFiles = existingFiles.filter((f) => f.startsWith('source_video.'));
  if (staleFiles.length > 0) {
    console.log(`🧹 [Ingest] Removing ${staleFiles.length} stale source_video file(s) in ${workDir}`);
    await Promise.all(
      staleFiles.map((f) => fs.unlink(path.join(workDir, f)).catch(() => {}))
    );
  }

  const ytDlpBin = process.env.YTDLP_PATH || 'yt-dlp';
  const outputTemplate = path.join(workDir, 'source_video.%(ext)s');
  const expectedMp4 = path.join(workDir, 'source_video.mp4');
  const timeoutMs = Number(process.env.YTDLP_TIMEOUT_MS) || 240_000;
  const cookiesFile = await resolveCookiesPath();
  const jsRuntime = process.env.YTDLP_JS_RUNTIME?.trim() || 'node';

  const baseArgs = [
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes',
    jsRuntime,
    '--remote-components',
    'ejs:github',
  ];

  if (cookiesFile) {
    baseArgs.push('--cookies', cookiesFile);
    console.log(`🍪 [Ingest] Passing cookies file to yt-dlp: ${cookiesFile}`);
  }

  const attempts = [
    { client: null, format: 'bv*[height<=1080]+ba/bv*+ba/b', mergeMp4: true },
    { client: 'web', format: 'bv*+ba/b', mergeMp4: true },
    { client: 'tv_embedded', format: 'b/bv*+ba', mergeMp4: false },
    { client: 'ios', format: 'b/bv*+ba', mergeMp4: false },
  ];

  let lastError = null;

  for (const attempt of attempts) {
    const args = [...baseArgs];
    if (attempt.client) {
      args.push('--extractor-args', `youtube:player_client=${attempt.client}`);
      console.log(
        `🔄 [Ingest] Retrying yt-dlp (client=${attempt.client}, format=${attempt.format})...`
      );
    } else {
      console.log(
        `⬇️ [Ingest] Spawning "${ytDlpBin}" (js=${jsRuntime}, format=${attempt.format}) for: ${trimmed}`
      );
    }

    args.push('-S', 'res:1080,ext:mp4:m4a', '-f', attempt.format);

    if (attempt.mergeMp4) {
      args.push('--merge-output-format', 'mp4');
    }

    args.push('-o', outputTemplate, trimmed);

    try {
      await runYtDlpOnce({ ytDlpBin, args, timeoutMs });
      console.log(`✅ [Ingest] yt-dlp finished cleanly (exit 0)`);
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      console.error(`❌ [Ingest] Attempt failed (${attempt.client || 'default'}): ${err.message}`);
    }
  }

  if (lastError) {
    throw lastError;
  }

  try {
    const stat = await fs.stat(expectedMp4);
    console.log(
      `✅ [Ingest] Ready: ${expectedMp4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`
    );
    return expectedMp4;
  } catch {
    const files = await fs.readdir(workDir);
    const downloaded = files.find((f) => f.startsWith('source_video.'));
    if (!downloaded) {
      throw new Error('yt-dlp completed without creating a source video file');
    }
    const fallbackPath = path.join(workDir, downloaded);
    console.log(`⚠️ [Ingest] Using fallback downloaded file: ${fallbackPath}`);
    return fallbackPath;
  }
}