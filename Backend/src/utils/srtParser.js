import fs from 'node:fs/promises';

export function srtTimeToSeconds(srtTime) {
  if (!srtTime || typeof srtTime !== 'string') return 0;
  const normalized = srtTime.trim().replace('.', ',');
  const [hms, ms = '0'] = normalized.split(',');
  const parts = hms.split(':').map(Number);

  if (parts.length === 3) {
    const [h, m, s] = parts;
    return h * 3600 + m * 60 + s + Number(ms) / 1000;
  }
  if (parts.length === 2) {
    const [m, s] = parts;
    return m * 60 + s + Number(ms) / 1000;
  }
  return Number(parts[0]) || 0;
}

export function secondsToSrtTime(totalSeconds) {
  const clamped = Math.max(0, totalSeconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
 
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export async function createClipSrt(fullSrtContent, clipStartSrt, clipEndSrt, outputSrtPath) {
  let clipStart = srtTimeToSeconds(clipStartSrt);
  let clipEnd = srtTimeToSeconds(clipEndSrt);

  if (clipEnd <= clipStart) {
    clipEnd = clipStart + 50;
  }

  const blocks = fullSrtContent
    .trim()
    .split(/\r?\n\r?\n/)
    .filter(Boolean);

  const shiftedBlocks = [];
  let index = 1;

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeLine = lines.find((l) => l.includes('-->'));
    if (!timeLine) continue;

    const [rawStart, rawEnd] = timeLine.split('-->').map((t) => t.trim().split(' ')[0]);
    const start = srtTimeToSeconds(rawStart);
    const end = srtTimeToSeconds(rawEnd);

    if (end > clipStart && start < clipEnd) {
      const newStart = secondsToSrtTime(start - clipStart);
      const newEnd = secondsToSrtTime(Math.max(start - clipStart + 0.5, Math.min(end, clipEnd) - clipStart));
      const textLines = lines.filter((l) => l !== timeLine && !/^\d+$/.test(l));
      if (textLines.length === 0) continue;

      shiftedBlocks.push(`${index}\n${newStart} --> ${newEnd}\n${textLines.join('\n')}`);
      index++;
    }
  }

  // Fallback: if no blocks matched, write a valid placeholder cue so libass never fails on an empty file
  const finalContent =
    shiftedBlocks.length > 0
      ? shiftedBlocks.join('\n\n')
      : `1\n00:00:00,000 --> 00:00:04,000\n`;

  await fs.writeFile(outputSrtPath, finalContent, 'utf-8');
  return outputSrtPath;
}