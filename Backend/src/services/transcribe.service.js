// Backend/src/services/transcribe.service.js
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { GoogleGenAI, createPartFromUri } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

/**
 * Extracts lightweight mono MP3 audio from video using FFmpeg
 */
function extractMp3Audio(videoPath, mp3OutputPath) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', [
      '-y',
      '-i', videoPath,
      '-vn',
      '-acodec', 'libmp3lame',
      '-ar', '16000',
      '-ac', '1',
      '-b:a', '64k',
      mp3OutputPath,
    ]);

    let stderr = '';
    ffmpeg.stderr.on('data', (chunk) => (stderr += chunk.toString()));
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve(mp3OutputPath);
      else reject(new Error(`FFmpeg audio extraction failed: ${stderr}`));
    });
  });
}

/**
 * Uploads audio to Gemini Files API and generates a timestamped .srt transcript
 */
export async function transcribeVideo(videoPath, workDir) {
  const baseName = path.parse(videoPath).name;
  const mp3Path = path.join(workDir, `${baseName}.mp3`);
  const srtPath = path.join(workDir, `${baseName}.srt`);

  await extractMp3Audio(videoPath, mp3Path);

  const uploadedFile = await ai.files.upload({
    file: mp3Path,
    config: { mimeType: 'audio/mp3' },
  });

  try {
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
      model: 'gemini-3.5-flash-lite',
      contents: [
        createPartFromUri(uploadedFile.uri, uploadedFile.mimeType),
        prompt,
      ],
      config: {
        temperature: 0.1,
      },
    });

    // Clean any accidental markdown fences if returned
    const srtContent = response.text
      .replace(/^```(?:srt)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    await fs.writeFile(srtPath, srtContent, 'utf-8');
    return { srtPath, srtContent };
  } finally {
    // Clean up temporary file from Gemini storage and local MP3
    await ai.files.delete({ name: uploadedFile.name }).catch(() => {});
    await fs.unlink(mp3Path).catch(() => {});
  }
}