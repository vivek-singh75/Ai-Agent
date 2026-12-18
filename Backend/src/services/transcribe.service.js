import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { GoogleGenAI, createPartFromUri } from '@google/genai';

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in environment variables');
  }
  return new GoogleGenAI({ apiKey });
}

function getTailLines(text, maxLines = 20) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.slice(-maxLines).join('\n');
}

/**
 * Extracts lightweight mono MP3 audio from video using FFmpeg
 */
function extractMp3Audio(videoPath, mp3OutputPath) {
  console.log(`🎧 [Transcribe] Extracting mono 16kHz MP3 audio -> ${path.basename(mp3OutputPath)}`);

  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', [
      '-y',
      '-i',
      videoPath,
      '-vn',
      '-acodec',
      'libmp3lame',
      '-ar',
      '16000',
      '-ac',
      '1',
      '-b:a',
      '64k',
      mp3OutputPath,
    ]);

    let stderr = '';
    ffmpeg.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 40000) stderr = stderr.slice(-20000);
    });

    ffmpeg.on('error', (err) => {
      console.error(`❌ [Transcribe] Failed to start FFmpeg: ${err.message}`);
      reject(new Error(`Failed to start FFmpeg: ${err.message}`));
    });

    ffmpeg.on('close', (code) => {
      if (code === 0) {
        console.log(`✅ [Transcribe] Audio extracted: ${path.basename(mp3OutputPath)}`);
        resolve(mp3OutputPath);
      } else {
        const tail = getTailLines(stderr, 20);
        console.error(`❌ [Transcribe] FFmpeg audio extraction failed (code ${code})\n${tail}`);
        reject(new Error(`FFmpeg audio extraction failed (code ${code}): ${tail}`));
      }
    });
  });
}

/**
 * Uploads audio to Gemini Files API and generates a timestamped .srt transcript
 */
export async function transcribeVideo(videoPath, workDir) {
  const ai = getAiClient();
  const baseName = path.parse(videoPath).name;
  const mp3Path = path.join(workDir, `${baseName}.mp3`);
  const srtPath = path.join(workDir, `${baseName}.srt`);
  const modelName = process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite';

  await extractMp3Audio(videoPath, mp3Path);

  let uploadedFile = null;

  try {
    const mp3Stat = await fs.stat(mp3Path);
    console.log(
      `☁️ [Transcribe] Uploading ${path.basename(mp3Path)} (${(mp3Stat.size / (1024 * 1024)).toFixed(2)} MB) to Gemini Files API...`
    );

    uploadedFile = await ai.files.upload({
      file: mp3Path,
      config: { mimeType: 'audio/mp3' },
    });

    console.log(`📝 [Transcribe] Requesting SRT transcript via "${modelName}" (file=${uploadedFile.name})...`);

    const prompt = `
Transcribe the entire spoken audio into a valid SubRip (.srt) subtitle file.

Strict Rules:
1. Output ONLY raw valid SRT content—no markdown code fences (\`\`\`srt), no commentary, and no extra text.
2. Use sequential numbering starting at 1.
3. Use exact SRT timecode format: HH:MM:SS,mmm --> HH:MM:SS,mmm (e.g., 00:00:01,200 --> 00:00:04,500).
4. Keep each caption block concise (1 to 2 short lines, max ~8-10 words per block) so it fits cleanly on a 9:16 vertical mobile screen.
5. Maintain accurate speech-to-timestamp synchronization throughout the entire audio.
`;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: [
        createPartFromUri(uploadedFile.uri, uploadedFile.mimeType),
        prompt,
      ],
      config: {
        temperature: 0.1,
      },
    });

    const rawText = String(response?.text || '').trim();
    const srtContent = rawText
      .replace(/^```(?:srt)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    if (!srtContent || !srtContent.includes('-->')) {
      throw new Error('Gemini returned invalid or empty SRT transcript');
    }

    await fs.writeFile(srtPath, srtContent, 'utf-8');
    console.log(`✅ [Transcribe] Saved SRT to ${srtPath} (${srtContent.length} chars)`);
    return { srtPath, srtContent };
  } finally {
    if (uploadedFile?.name) {
      await ai.files.delete({ name: uploadedFile.name })
        .then(() => console.log(`🧹 [Transcribe] Deleted Gemini file ${uploadedFile.name}`))
        .catch((err) =>
          console.warn(`⚠️ [Transcribe] Failed to delete Gemini file ${uploadedFile.name}: ${err.message}`)
        );
    }
    await fs.unlink(mp3Path)
      .then(() => console.log(`🧹 [Transcribe] Removed temp audio ${path.basename(mp3Path)}`))
      .catch(() => {});
  }
}