import { useState, useEffect } from 'react';
import "./App.css"

// const API_BASE = 'http://localhost:3000/api/jobs';

const API_BASE =`https://ai-agent-h5ir.onrender.com/api/jobs`;

export default function App() {
  const [sourceInput, setSourceInput] = useState('');
  const [job, setJob] = useState(null);
  const [edits, setEdits] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // Poll backend while job is processing or publishing
  useEffect(() => {
    if (!job?.threadId) return;
    const activeStatuses = ['ingesting', 'transcribing', 'analyzing', 'rendering', 'uploading', 'publishing'];
    if (!activeStatuses.includes(job.status)) return;

    // Inside your polling useEffect in App.jsx:
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/${job.threadId}`);
        if (!res.ok) return; // Don't overwrite valid job state on temporary 500/network errors
        const updated = await res.json();
        if (!updated?.status) return;

        setJob(updated);

        if (updated.status === 'awaiting_approval' && updated.clips?.length) {
          const initialEdits = {};
          updated.clips.forEach((c) => {
            initialEdits[c.clipId] = {
              clipId: c.clipId,
              title: c.title,
              description: c.description,
              hashtags: c.hashtags.join(' '),
              status: 'approved',
            };
          });
          setEdits(initialEdits);
        }
      } catch (err) {
        console.error('Polling error:', err);
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [job?.threadId, job?.status]);

  const handleStartJob = async (e) => {
    e.preventDefault();
    if (!sourceInput.trim()) return;
    setSubmitting(true);

    const res = await fetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceInput }),
    });
    const createdJob = await res.json();
    setJob(createdJob);
    setSubmitting(false);
  };

  const updateClipField = (clipId, field, value) => {
    setEdits((prev) => ({
      ...prev,
      [clipId]: { ...prev[clipId], [field]: value },
    }));
  };

  const handleResumePublish = async () => {
    const decisions = Object.values(edits).map((item) => ({
      ...item,
      hashtags: item.hashtags.split(/\s+/).filter(Boolean),
    }));

    await fetch(`${API_BASE}/${job.threadId}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decisions }),
    });

    setJob((prev) => ({ ...prev, status: 'publishing' }));
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <header>
          <h1 className="text-3xl font-bold tracking-tight">HITL AI Video Clipper & Publisher</h1>
          <p className="text-slate-400 mt-1">
            Local Whisper + Gemini 2.5 Flash + FFmpeg 9:16 + LangGraph Approval Gate
          </p>
        </header>

        {/* Step 1: Source Input */}
        <form onSubmit={handleStartJob} className="flex gap-3 bg-slate-900 p-4 rounded-xl border border-slate-800">
          <input
            type="text"
            value={sourceInput}
            onChange={(e) => setSourceInput(e.target.value)}
            placeholder="Paste YouTube URL or local path (e.g., C:\videos\podcast.mp4)"
            className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={submitting}
            className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-6 py-2.5 rounded-lg font-medium text-sm"
          >
            {submitting ? 'Starting...' : 'Generate Viral Clips'}
          </button>
          {/* <p className="font-semibold capitalize text-indigo-400 mt-0.5">
            Current Stage: {job.status?.replace('_', ' ') || 'unknown'}
          </p> */}
        </form>

        {/* Status Banner */}
        {job && (
          <div className="flex items-center justify-between bg-slate-900 border border-slate-800 px-5 py-3.5 rounded-xl">
            <div>
              <span className="text-xs uppercase tracking-wider text-slate-400">Job ID: {job.threadId}</span>
              <p className="font-semibold capitalize text-indigo-400 mt-0.5">
                Current Stage: {job.status.replace('_', ' ')}
              </p>
              {job.errorMessage && <p className="text-red-400 text-sm mt-1">{job.errorMessage}</p>}
            </div>

            {job.status === 'awaiting_approval' && (
              <button
                onClick={handleResumePublish}
                className="bg-emerald-600 hover:bg-emerald-500 px-5 py-2.5 rounded-lg font-semibold text-sm"
              >
                Confirm & Publish Approved Clips
              </button>
            )}
          </div>
        )}

        {/* Clip Review Grid */}
        {job?.clips?.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {job.clips.map((clip) => {
              const edit = edits[clip.clipId] || {};
              const isApproved = edit.status === 'approved';

              return (
                <div
                  key={clip.clipId}
                  className={`bg-slate-900 rounded-xl border overflow-hidden flex flex-col ${
                    isApproved ? 'border-emerald-500/60' : 'border-slate-800 opacity-75'
                  }`}
                >
                  {/* 9:16 R2 Video Preview */}
                  <div className="bg-black aspect-[9/16] max-h-96 flex items-center justify-center">
                    <video src={clip.previewUrl} controls className="h-full w-auto object-contain" />
                  </div>

                  <div className="p-4 space-y-3 flex-1 flex flex-col">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>{clip.startTime} → {clip.endTime}</span>
                      <span className="uppercase font-semibold text-indigo-400">{clip.status}</span>
                    </div>

                    <p className="text-xs text-slate-300 bg-slate-950 p-2 rounded border border-slate-800">
                      <strong>Hook Insight:</strong> {clip.viralityReason}
                    </p>

                    {job.status === 'awaiting_approval' ? (
                      <>
                        <input
                          type="text"
                          value={edit.title || ''}
                          onChange={(e) => updateClipField(clip.clipId, 'title', e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-sm font-medium"
                        />
                        <textarea
                          rows={3}
                          value={edit.description || ''}
                          onChange={(e) => updateClipField(clip.clipId, 'description', e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={edit.hashtags || ''}
                          onChange={(e) => updateClipField(clip.clipId, 'hashtags', e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-xs text-indigo-300"
                        />

                        <div className="grid grid-cols-2 gap-2 pt-2 mt-auto">
                          <button
                            type="button"
                            onClick={() => updateClipField(clip.clipId, 'status', 'approved')}
                            className={`py-2 rounded-lg text-xs font-semibold ${
                              isApproved ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => updateClipField(clip.clipId, 'status', 'rejected')}
                            className={`py-2 rounded-lg text-xs font-semibold ${
                              !isApproved ? 'bg-rose-600 text-white' : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            Reject
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="space-y-2 text-sm">
                        <h3 className="font-semibold">{clip.title}</h3>
                        <p className="text-xs text-slate-400">{clip.description}</p>
                        {clip.publishedUrls?.youtube && (
                          <div className="pt-2 space-y-1 text-xs">
                            <a href={clip.publishedUrls.youtube} target="_blank" rel="noreferrer" className="block text-red-400 underline">
                              View on YouTube Shorts ↗
                            </a>
                            <a href={clip.publishedUrls.instagram} target="_blank" rel="noreferrer" className="block text-pink-400 underline">
                              View on Instagram Reels ↗
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}