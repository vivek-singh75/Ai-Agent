import mongoose from 'mongoose';

const clipItemSchema = new mongoose.Schema({
  clipId: { type: String, required: true },
  startTime: String,
  endTime: String,
  title: String,
  description: String,
  hashtags: [String],
  viralityReason: String,
  localPath: String,
  r2Key: String,
  previewUrl: String,
  status: {
    type: String,
    enum: ['pending_review', 'approved', 'rejected', 'published', 'failed'],
    default: 'pending_review',
  },
  publishedUrls: {
    youtube: { type: String, default: null },
    instagram: { type: String, default: null },
  },
  error: { type: String, default: null },
});

const clipJobSchema = new mongoose.Schema(
  {
    threadId: { type: String, required: true, unique: true, index: true },
    sourceInput: { type: String, required: true },
    status: {
      type: String,
      enum: [
        'ingesting',
        'transcribing',
        'analyzing',
        'rendering',
        'uploading',
        'awaiting_approval',
        'publishing',
        'completed',
        'failed',
      ],
      default: 'ingesting',
    },
    clips: [clipItemSchema],
    errorMessage: { type: String, default: null },
  },
  { timestamps: true }
);

export const ClipJob = mongoose.model('ClipJob', clipJobSchema);