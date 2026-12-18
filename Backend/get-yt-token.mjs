import dotenv from 'dotenv';
import path from 'node:path';
import http from 'node:http';
import { google } from 'googleapis';

dotenv.config({ path: path.resolve('.env') });

const redirectUri =
  process.env.YOUTUBE_REDIRECT_URI || 'http://localhost:3000/auth/google/callback';
const parsedUrl = new URL(redirectUri);

const oauth2Client = new google.auth.OAuth2(
  process.env.YOUTUBE_CLIENT_ID,
  process.env.YOUTUBE_CLIENT_SECRET,
  redirectUri
);

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://${req.headers.host}`);
    if (reqUrl.pathname !== parsedUrl.pathname) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const code = reqUrl.searchParams.get('code');
    if (!code) {
      res.writeHead(400);
      res.end('Missing code query param');
      return;
    }

    const { tokens } = await oauth2Client.getToken(code);
    console.log('\n✅ Naya REFRESH_TOKEN:\n', tokens.refresh_token);

    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Token mil gaya! Terminal check karo aur is tab ko band kar do.');
    server.close();
  } catch (err) {
    console.error('❌ Token exchange error:', err?.response?.data || err.message);
    res.writeHead(500);
    res.end('Token exchange failed');
    server.close();
  }
});

const port = Number(parsedUrl.port) || 3000;
server.listen(port, () => {
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/youtube.upload'],
  });
  console.log('\nIs URL ko browser me kholo aur allow karo:\n');
  console.log(authUrl);
});