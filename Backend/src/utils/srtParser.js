import fs from 'node:fs/promises';
import path from 'node:path';

export function srtTimeToSeconds(srtTime) {
  try {
    if (!srtTime || typeof srtTime !== 'string') return 0;
    const normalized = srtTime.trim().replace('.', ',');
    const [hms, msRaw = '0'] = normalized.split(',');

    const parts = hms.split(':').map((n) => Number(n.trim()));
    if (parts.some((n) => !Number.isFinite(n))) {
      return NaN;
    }

    const msNumeric = Number(String(msRaw).trim().padEnd(3, '0').slice(0, 3));
    const msSeconds = Number.isFinite(msNumeric) ? msNumeric / 1000 : 0;

    if (parts.length === 3) {
      const [h, m, s] = parts;
      return h * 3600 + m * 60 + s + msSeconds;
    }
    if (parts.length === 2) {
      const [m, s] = parts;
      return m * 60 + s + msSeconds;
    }
    return (parts[0] || 0) + msSeconds;
  } catch (error) {
    console.error('❌ [SRT] srtTimeToSeconds error:', error.message);
    throw error;
  }
}

export function secondsToSrtTime(totalSeconds) {
  try {
    const clamped = Math.max(0, Number(totalSeconds) || 0);
    let totalMs = Math.round(clamped * 1000);

    const h = Math.floor(totalMs / 3_600_000);
    totalMs %= 3_600_000;

    const m = Math.floor(totalMs / 60_000);
    totalMs %= 60_000;

    const s = Math.floor(totalMs / 1000);
    const ms = totalMs % 1000;

    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  } catch (error) {
    console.error('❌ [SRT] secondsToSrtTime error:', error.message);
    throw error;
  }
}

export async function createClipSrt(fullSrtContent, clipStartSrt, clipEndSrt, outputSrtPath) {
  try {
    const clipStart = srtTimeToSeconds(clipStartSrt);
    let clipEnd = srtTimeToSeconds(clipEndSrt);

    if (!Number.isFinite(clipStart)) {
      throw new Error(`Invalid clipStartSrt: "${clipStartSrt}"`);
    }

    if (!Number.isFinite(clipEnd) || clipEnd <= clipStart) {
      console.warn(
        `⚠️ [SRT] Adjusting invalid clipEndSrt ("${clipEndSrt}") to clipStart + 50s`
      );
      clipEnd = clipStart + 50;
    }

    const blocks = String(fullSrtContent || '')
      .trim()
      .split(/\r?\n\r?\n/)
      .filter(Boolean);

    const shiftedBlocks = [];
    let index = 1;

    for (const block of blocks) {
      const lines = block
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const timeLine = lines.find((l) => l.includes('-->'));
      if (!timeLine) continue;

      const [rawStart, rawEnd] = timeLine.split('-->').map((t) => t.trim().split(' ')[0]);
      const start = srtTimeToSeconds(rawStart);
      const end = srtTimeToSeconds(rawEnd);

      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

      if (end > clipStart && start < clipEnd) {
        const clampedStartSec = Math.max(0, start - clipStart);
        const clampedEndSec = Math.max(
          clampedStartSec + 0.5,
          Math.min(end, clipEnd) - clipStart
        );
 
        const newStart = secondsToSrtTime(clampedStartSec);
        const newEnd = secondsToSrtTime(clampedEndSec);
        const textLines = lines.filter((l) => l !== timeLine && !/^\d+$/.test(l));
        if (textLines.length === 0) continue;

        shiftedBlocks.push(`${index}\n${newStart} --> ${newEnd}\n${textLines.join('\n')}`);
        index++;
      }
    }

    const finalContent = shiftedBlocks.length > 0 ? `${shiftedBlocks.join('\n\n')}\n` : '';
    const resolvedOutput = path.resolve(outputSrtPath);

    await fs.mkdir(path.dirname(resolvedOutput), { recursive: true });
    await fs.writeFile(resolvedOutput, finalContent, 'utf-8');

    console.log(
      `📝 [SRT] Wrote ${shiftedBlocks.length} shifted cue(s) -> ${path.basename(resolvedOutput)} (${clipStart.toFixed(2)}s to ${clipEnd.toFixed(2)}s)`
    );

    return outputSrtPath;
  } catch (error) {
    console.error(`❌ [SRT] createClipSrt failed for ${outputSrtPath}: ${error.message}`);
    throw error;
  }
}