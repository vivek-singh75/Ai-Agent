import { GoogleGenAI, Type } from '@google/genai';

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in environment variables');
  }
  return new GoogleGenAI({ apiKey });
}

function normalizeSrtTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return raw;
  const cleaned = raw.trim().replace('.', ',');
  const match = cleaned.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2}),(\d{1,4})$/);
  if (!match) return cleaned;

  let hours = Number(match[1]);
  let minutes = Number(match[2]);
  let seconds = Number(match[3]);
  let millis = Number(match[4].padEnd(3, '0').slice(0, 3));

  if (millis >= 1000) {
    seconds += Math.floor(millis / 1000);
    millis %= 1000;
  }
  if (seconds >= 60) {
    minutes += Math.floor(seconds / 60);
    seconds %= 60;
  }
  if (minutes >= 60) {
    hours += Math.floor(minutes / 60);
    minutes %= 60;
  }

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const mmm = String(millis).padStart(3, '0');

  return `${hh}:${mm}:${ss},${mmm}`;
}

function normalizeHashtags(tags) {
  if (!Array.isArray(tags)) return ['#Shorts'];
  const normalized = tags
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`));

  if (!normalized.some((t) => t.toLowerCase() === '#shorts')) {
    normalized.unshift('#Shorts');
  }
  return normalized.slice(0, 5);
}

const viralClipsSchema = {
  type: Type.ARRAY,
  description:
    `Top 3 to 5 self-contained, high-retention short-form clips (20 to 50 seconds each) extracted from the transcript without cutting mid-joke or mid-meme.
    And if the video length is less then 30 sec then give the complete video`,
    
  items: {
    type: Type.OBJECT,
    properties: {
      startTime: {
        type: Type.STRING,
        description: 'Exact start timestamp from the SRT in HH:MM:SS,mmm format',
      },
      endTime: {
        type: Type.STRING,
        description:
          'Exact end timestamp from the SRT in HH:MM:SS,mmm format (20 to 50 seconds after startTime)',
      },
      title: {
        type: Type.STRING,
        description: 'Punchy, curiosity-driven hook title under 70 characters',
      },
      description: {
        type: Type.STRING,
        description: 'Engaging 2-sentence social media caption with a call-to-action',
      },
      hashtags: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Up to 5 relevant hashtags including #Shorts',
      },
      viralityReason: {
        type: Type.STRING,
        description: 'Brief explanation of why this complete segment has high retention',
      },
    },
    required: ['startTime', 'endTime', 'title', 'description', 'hashtags', 'viralityReason'],
  },
};

export async function detectViralMoments(srtContent) {
  if (!srtContent || !String(srtContent).trim()) {
    throw new Error('srtContent is empty; cannot detect viral moments');
  }

  const ai = getAiClient();
  const modelName = process.env.GEMINI_VIRAL_MODEL || 'gemini-3.6-flash';

  console.log(`🤖 [Gemini Viral] Analyzing SRT (${srtContent.length} chars) with model "${modelName}"...`);

  const prompt = `
Analyze the following SRT transcript and identify the top 3 to 5 most engaging, self-contained clips for YouTube Shorts and Instagram Reels.

Strict Clip & Meme Boundary Rules:
1. Duration: Every clip MUST be strictly between 20 and 50 seconds long (20s <= duration <= 50s).
2. Complete Meme / Bit / Thought: Treat each joke, meme, skit, or topic point as a complete unit. Start right at the beginning of that meme/setup/hook—NEVER mid-meme or mid-sentence.
3. Clean Ending & No Bleed: End cleanly right after the punchline, reaction, or conclusion of that specific meme/segment finishes—NEVER cut off mid-punchline and NEVER extend into the next meme/topic.
4. Non-Overlapping: Clips must not overlap or repeat the same joke/segment.
5. Exact SRT Timestamps: Use exact timestamps from the SRT in strict HH:MM:SS,mmm format (hours: 2 digits, minutes: 00-59, seconds: 00-59, milliseconds: 000-999).
6. Metadata: Keep title under 70 characters, write a concise 1-2 sentence description with a CTA, and provide up to 5 hashtags including #Shorts.

Transcript:
${srtContent}
`;

  const response = await ai.models.generateContent({
    model: modelName,
    contents: prompt,
    config: {
      systemInstruction:
        'You are an expert short-form viral video editor who never cuts mid-joke or mid-meme and always respects exact 20-50 second boundaries.',
      responseMimeType: 'application/json',
      responseSchema: viralClipsSchema,
      temperature: 0.35,
    },
  });

  const rawText = String(response?.text || '').trim();
  if (!rawText) {
    throw new Error('Gemini returned empty response for viral moment detection');
  }

  console.log(`✅ [Gemini Viral] Received JSON response (${rawText.length} chars)`);

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Failed to parse Gemini JSON output: ${err.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error('Expected an array of viral clips from Gemini');
  }

  const normalizedClips = parsed.map((clip, index) => {
    const startTime = normalizeSrtTimestamp(clip.startTime);
    const endTime = normalizeSrtTimestamp(clip.endTime);
    const title = String(clip.title || '').trim().slice(0, 70);
    const description = String(clip.description || '').trim();
    const hashtags = normalizeHashtags(clip.hashtags);
    const viralityReason = String(clip.viralityReason || '').trim();

    console.log(
      `🔹 [Gemini Viral] Candidate #${index + 1}: "${title}" (${startTime} -> ${endTime})`
    );

    return {
      ...clip,
      startTime,
      endTime,
      title,
      description,
      hashtags,
      viralityReason,
    };
  });

  console.log(`✅ [Gemini Viral] Normalized ${normalizedClips.length} clip candidate(s)`);
  return normalizedClips;
}
