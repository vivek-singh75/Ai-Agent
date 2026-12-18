import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';

function getYouTubeClient() {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  const redirectUri = process.env.YOUTUBE_REDIRECT_URI?.trim();
  const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Missing YouTube OAuth env vars (CLIENT_ID, CLIENT_SECRET, or REFRESH_TOKEN)');
  }

  const oauth2Client = new google.auth.OAuth2(
    clientId,
    clientSecret,
    redirectUri
  );

  oauth2Client.setCredentials({
    refresh_token: refreshToken,
  });

  return {
    oauth2Client,
    youtube: google.youtube({ version: 'v3', auth: oauth2Client }),
  };
}

function buildSanitizedTags(hashtags) {
  const seen = new Set();
  const tags = [];
  let totalChars = 0;

  for (const raw of hashtags) {
    const cleaned = String(raw || '')
      .replace(/^#+/, '')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .slice(0, 30);

    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;

    if (totalChars + cleaned.length + 1 > 450) break;
    seen.add(key);
    tags.push(cleaned);
    totalChars += cleaned.length + 1;
  }

  return tags;
}

export async function publishToYouTubeShorts(clip) {
  const clipLabel = clip?.clipId || 'unknown_clip';

  if (process.env.SKIP_YOUTUBE_UPLOAD === 'true') {
    const mockUrl = `https://youtube.com/shorts/mock_${clipLabel}`;
    console.log(`⚠️ [YouTube] SKIP_YOUTUBE_UPLOAD=true -> returning mock URL for ${clipLabel}: ${mockUrl}`);
    return mockUrl;
  }

  try {
    console.log(`🔐 [YouTube] Initializing OAuth client for ${clipLabel}...`);
    const { oauth2Client, youtube } = getYouTubeClient();

    // Verify token refresh before starting stream upload
    await oauth2Client.getAccessToken();

    const hashtags = Array.isArray(clip.hashtags) ? clip.hashtags : [];
    const formattedTags = buildSanitizedTags(hashtags);
    const fullDescription = `${clip.description || ''}\n\n${hashtags.join(' ')}`.trim().slice(0, 5000);

    const rawTitle = String(clip.title || 'Clip').trim();
    const titleWithShortTag = /#shorts/i.test(rawTitle)
      ? rawTitle.slice(0, 100)
      : `${rawTitle.slice(0, 91)} #Shorts`;

    if (!clip.localPath || !fs.existsSync(clip.localPath)) {
      throw new Error(`Local video file not found for upload: ${clip.localPath || 'missing'}`);
    }

    const fileStats = fs.statSync(clip.localPath);
    console.log(
      `📤 [YouTube] Uploading ${path.basename(clip.localPath)} (${(fileStats.size / (1024 * 1024)).toFixed(2)} MB) with title "${titleWithShortTag}"...`
    );

    const response = await youtube.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title: titleWithShortTag,
          description: fullDescription,
          tags: formattedTags,
          categoryId: '22',
        },
        status: {
          privacyStatus: 'public',
          selfDeclaredMadeForKids: false,
        },
      },
      media: {
        body: fs.createReadStream(clip.localPath),
      },
    });

    if (!response?.data?.id) {
      throw new Error('YouTube API did not return a video ID');
    }

    const shortsUrl = `https://youtube.com/shorts/${response.data.id}`;
    console.log(`✅ [YouTube] Uploaded ${clipLabel} -> ${shortsUrl}`);
    return shortsUrl;
  } catch (err) {
    const apiReason = err?.response?.data?.error?.errors?.[0]?.reason || err?.errors?.[0]?.reason;
    const rawApiMsg =
      err?.response?.data?.error?.message ||
      err?.errors?.[0]?.message ||
      err?.message ||
      String(err);

    const detailedMessage = apiReason ? `${rawApiMsg} (${apiReason})` : rawApiMsg;

    console.error(`❌ [YouTube] publishToYouTubeShorts failed for ${clipLabel}: ${detailedMessage}`);
    throw new Error(detailedMessage);
  }
}

export async function publishApprovedClip(clip) {
  console.log(`🚀 [Publisher] Publishing approved clip: ${clip?.clipId || 'unknown'}`);
  const youtubeUrl = await publishToYouTubeShorts(clip);
  console.log(`✅ [Publisher] Completed publishing for ${clip?.clipId || 'unknown'}`);
  return {
    youtube: youtubeUrl,
  };
}