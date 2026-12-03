import fs from 'node:fs';
import { google } from 'googleapis';

// const GRAPH_API_BASE = 'https://graph.facebook.com/v21.0';

function getYouTubeClient() {
  const oauth2Client = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI
  );

  oauth2Client.setCredentials({
    refresh_token: process.env.YOUTUBE_REFRESH_TOKEN,
  });

  return google.youtube({ version: 'v3', auth: oauth2Client });
}

export async function publishToYouTubeShorts(clip) {
  const youtube = getYouTubeClient();
  const formattedTags = clip.hashtags.map((tag) => tag.replace(/^#/, ''));
  const fullDescription = `${clip.description}\n\n${clip.hashtags.join(' ')}`;

  const titleWithShortTag = clip.title.includes('#Shorts')
    ? clip.title
    : `${clip.title} #Shorts`.slice(0, 100);

  const response = await youtube.videos.insert({
    part: ['snippet', 'status'],
    requestBody: {
      snippet: {
        title: titleWithShortTag,
        description: fullDescription,
        tags: formattedTags,
        categoryId: '22', // People & Blogs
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

  return `https://youtube.com/shorts/${response.data.id}`;
}

/* ================= INSTAGRAM REELS (DISABLED FOR NOW) =================
async function waitForInstagramContainer(creationId, accessToken, maxAttempts = 15) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise((r) => setTimeout(r, 4000));

    const statusUrl = `${GRAPH_API_BASE}/${creationId}?fields=status_code,status&access_token=${accessToken}`;
    const res = await fetch(statusUrl);
    const data = await res.json();

    if (data.status_code === 'FINISHED') return;
    if (data.status_code === 'ERROR') {
      throw new Error(`Instagram media processing failed: ${JSON.stringify(data)}`);
    }
  }
  throw new Error('Instagram media container timed out before finishing.');
}

export async function publishToInstagramReels(clip) {
  const igUserId = process.env.IG_USER_ID;
  const accessToken = process.env.IG_ACCESS_TOKEN;
  const caption = `${clip.title}\n\n${clip.description}\n\n${clip.hashtags.join(' ')}`;

  // Step 1: Create Reels media container from public Cloudflare R2 URL
  const createRes = await fetch(`${GRAPH_API_BASE}/${igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: 'REELS',
      video_url: clip.previewUrl,
      caption,
      share_to_feed: true,
      access_token: accessToken,
    }),
  });

  const createData = await createRes.json();
  if (!createData.id) {
    throw new Error(`IG container creation failed: ${JSON.stringify(createData)}`);
  }

  // Step 2: Poll until Meta finishes downloading & encoding the R2 video
  await waitForInstagramContainer(createData.id, accessToken);

  // Step 3: Publish the container
  const publishRes = await fetch(`${GRAPH_API_BASE}/${igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      creation_id: createData.id,
      access_token: accessToken,
    }),
  });

  const publishData = await publishRes.json();
  if (!publishData.id) {
    throw new Error(`IG publish failed: ${JSON.stringify(publishData)}`);
  }

  // Fetch permalink
  const mediaRes = await fetch(
    `${GRAPH_API_BASE}/${publishData.id}?fields=permalink&access_token=${accessToken}`
  );
  const mediaData = await mediaRes.json();

  return mediaData.permalink || `https://www.instagram.com/reel/${publishData.id}/`;
}
====================================================================== */

export async function publishApprovedClip(clip) {
  const youtubeUrl = await publishToYouTubeShorts(clip);
  // const instagramUrl = await publishToInstagramReels(clip);

  return {
    youtube: youtubeUrl,
    // instagram: instagramUrl,
  };
}