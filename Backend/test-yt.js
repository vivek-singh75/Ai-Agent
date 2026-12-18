import 'dotenv/config';
import { google } from 'googleapis';

const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
const redirectUri = process.env.YOUTUBE_REDIRECT_URI?.trim();
const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN?.trim();

console.log('CLIENT_ID:', clientId ? `${clientId.slice(0, 12)}...${clientId.slice(-25)}` : 'MISSING');
console.log('CLIENT_SECRET:', clientSecret ? `${clientSecret.slice(0, 6)}...` : 'MISSING');
console.log('REDIRECT_URI:', redirectUri || 'MISSING');
console.log('REFRESH_TOKEN:', refreshToken ? `${refreshToken.slice(0, 10)}...` : 'MISSING');

const oauth2 = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
oauth2.setCredentials({ refresh_token: refreshToken });

try {
  const { token } = await oauth2.getAccessToken();
  console.log('✅ SUCCESS! Access token mila:', token?.slice(0, 15) + '...');
} catch (err) {
  console.error('❌ ERROR:', err.response?.data || err.message);
}