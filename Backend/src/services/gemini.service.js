import { GoogleGenAI, Type } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const viralClipsSchema = {
  type: Type.ARRAY,
  description: 'Top 3 to 5 high-retention short-form video clips extracted from the transcript.',
  items: {
    type: Type.OBJECT,
    properties: {
      startTime: {
        type: Type.STRING,
        description: 'Exact start timestamp from the SRT in HH:MM:SS,mmm format',
      },
      endTime: {
        type: Type.STRING,
        description: 'Exact end timestamp from the SRT in HH:MM:SS,mmm format (45-60s after startTime)',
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
        description: '5 relevant hashtags including #Shorts',
      },
      viralityReason: {
        type: Type.STRING,
        description: 'Brief explanation of why this segment has high retention',
      },
    },
    required: ['startTime', 'endTime', 'title', 'description', 'hashtags', 'viralityReason'],
  },
};

export async function detectViralMoments(srtContent) {
  const prompt = `
Analyze the following SRT transcript and identify the top 3 to 5 most engaging, self-contained segments suitable for YouTube Shorts and Instagram Reels.

Rules:
1. Each clip MUST be between 30 and 60 seconds long.
2. Start at the beginning of a strong hook, bold claim, story setup, or insight.
3. End cleanly at the conclusion of a thought or punchline—never cut mid-sentence.
4. Use the exact SRT timestamps (HH:MM:SS,mmm) present in the transcript.

Transcript:
${srtContent}
`;

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: prompt,
    config: {
      systemInstruction: 'You are an expert short-form viral video producer and retention editor.',
      responseMimeType: 'application/json',
      responseSchema: viralClipsSchema,
      temperature: 0.4,
    },
  });

  return JSON.parse(response.text);
}