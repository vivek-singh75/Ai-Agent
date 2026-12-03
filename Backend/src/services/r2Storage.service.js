import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createReadStream } from 'node:fs';

function getR2Client() {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
  });
}

export async function uploadClipToR2(localFilePath, r2Key) {
  const s3Client = getR2Client();
  const cleanKey = String(r2Key).replace(/^\/+/, '');
  const bodyStream = createReadStream(localFilePath);

  await s3Client.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: cleanKey,
      Body: bodyStream,
      ContentType: 'video/mp4',
    })
  );

  const baseUrl = process.env.R2_PUBLIC_BASE_URL.replace(/\/$/, '');
  return `${baseUrl}/${cleanKey}`;
}

export async function deleteClipFromR2(r2Key) {
  if (!r2Key) return;

  const s3Client = getR2Client();
  const cleanKey = String(r2Key).replace(/^\/+/, '');

  await s3Client.send(
    new DeleteObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: cleanKey,
    })
  );
}