import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';

function getR2Client() {
  const {
    R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY,
    R2_BUCKET_NAME,
    R2_PUBLIC_BASE_URL,
  } = process.env;

  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error(
      'Missing required R2 env vars (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME)'
    );
  }

  if (!R2_PUBLIC_BASE_URL) {
    throw new Error('Missing R2_PUBLIC_BASE_URL in environment variables');
  }

  return new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
  });
}

export async function uploadClipToR2(localFilePath, r2Key) {
  try {
    if (!localFilePath) {
      throw new Error('Missing localFilePath in uploadClipToR2');
    }

    const s3Client = getR2Client();
    const cleanKey = String(r2Key || '').replace(/^\/+/, '');
    if (!cleanKey) {
      throw new Error('Invalid r2Key provided to uploadClipToR2');
    }

    const { size } = statSync(localFilePath);
    const sizeMb = (size / (1024 * 1024)).toFixed(2);
    console.log(
      `☁️ [R2] Uploading ${path.basename(localFilePath)} (${sizeMb} MB) -> key="${cleanKey}"...`
    );

    const bodyStream = createReadStream(localFilePath);

    await new Promise((resolve, reject) => {
      bodyStream.once('error', (err) => {
        console.error(`❌ [R2] Read stream error for ${localFilePath}: ${err.message}`);
        reject(err);
      });

      s3Client
        .send(
          new PutObjectCommand({
            Bucket: process.env.R2_BUCKET_NAME,
            Key: cleanKey,
            Body: bodyStream,
            ContentType: 'video/mp4',
            ContentLength: size,
            CacheControl: 'public, max-age=3600',
          })
        )
        .then(resolve)
        .catch(reject);
    });

    const baseUrl = String(process.env.R2_PUBLIC_BASE_URL).replace(/\/+$/, '');
    const previewUrl = `${baseUrl}/${cleanKey}`;
    console.log(`✅ [R2] Uploaded "${cleanKey}" -> ${previewUrl}`);
    return previewUrl;
  } catch (error) {
    console.error(`❌ [R2] uploadClipToR2 failed for key="${r2Key}": ${error.message}`);
    throw error;
  }
}

export async function deleteClipFromR2(r2Key) {
  try {
    if (!r2Key) return;

    const s3Client = getR2Client();
    const cleanKey = String(r2Key).replace(/^\/+/, '');
    if (!cleanKey) return;

    console.log(`🗑️ [R2] Deleting object key="${cleanKey}" from bucket "${process.env.R2_BUCKET_NAME}"...`);

    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME,
        Key: cleanKey,
      })
    );

    console.log(`✅ [R2] Deleted object key="${cleanKey}"`);
  } catch (error) {
    console.error(`❌ [R2] deleteClipFromR2 failed for key="${r2Key}": ${error.message}`);
    throw error;
  }
}