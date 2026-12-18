import { useState, useEffect, useRef } from 'react';
import './App.css';

const API_BASE =
  import.meta.env.VITE_API_BASE ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:3000/api/jobs'
    : 'https://ai-agent-h5ir.onrender.com/api/jobs');

const STAGES = [
  'ingesting',
  'transcribing',
  'analyzing',
  'rendering',
  'uploading',
  'awaiting_approval',
  'publishing',
  'completed',
];

async function safeParseJson(res) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function getLevelStyle(level) {
  switch (level) {
    case 'error':
      return 'text-rose-400 bg-rose-950/40 border-rose-500/30';
    case 'warn':
      return 'text-amber-300 bg-amber-950/30 border-amber-500/30';
    case 'success':
      return 'text-emerald-400 bg-emerald-950/30 border-emerald-500/30';
    default:
      return 'text-slate-300 bg-slate-900/80 border-slate-800';
  }
}

export default function App() {
  const [sourceInput, setSourceInput] = useState('');
  const [job, setJob] = useState(null);
  const [edits, setEdits] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [uiError, setUiError] = useState('');
  const logsBoxRef = useRef(null);

  // Auto-scroll only inside the logs container
  useEffect(() => {
    const box = logsBoxRef.current;
    if (box) {
      box.scrollTop = box.scrollHeight;
    }
  }, [job?.logs?.length]);

  // Poll backend while job is active
  useEffect(() => {
    if (!job?.threadId) return;
    const activeStatuses = [
      'ingesting',
      'transcribing',
      'analyzing',
      'rendering',
      'uploading',
      'publishing',
    ];
    if (!activeStatuses.includes(job.status)) return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/${job.threadId}`);
        if (!res.ok) return;
        const updated = await safeParseJson(res);
        if (!updated?.status) return;

        setJob(updated);
        if (updated.status !== 'publishing') {
          setPublishing(false);
        }

        if (updated.status === 'awaiting_approval' && Array.isArray(updated.clips)) {
          setEdits((prev) => {
            const next = { ...prev };
            let changed = false;

            for (const c of updated.clips) {
              if (!next[c.clipId]) {
                next[c.clipId] = {
                  clipId: c.clipId,
                  title: c.title || '',
                  description: c.description || '',
                  hashtags: Array.isArray(c.hashtags) ? c.hashtags.join(' ') : '',
                  status: 'approved',
                };
                changed = true;
              }
            }

            return changed ? next : prev;
          });
        }
      } catch (err) {
        console.error('Polling error:', err);
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [job?.threadId, job?.status]);

  const handleStartJob = async (e) => {
    e.preventDefault();
    if (!sourceInput.trim()) return;

    setUiError('');
    setEdits({});
    setSubmitting(true);

    try {
      const res = await fetch(API_BASE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceInput: sourceInput.trim() }),
      });
      const data = await safeParseJson(res);

      if (!res.ok) {
        setUiError(data?.error || data?.message || 'Failed to start job');
        return;
      }

      setJob(data);
    } catch (err) {
      console.error('Start job error:', err);
      setUiError(err?.message || 'Network error while starting job');
    } finally {
      setSubmitting(false);
    }
  };

  const updateClipField = (clipId, field, value) => {
    const baseClip = job?.clips?.find((c) => c.clipId === clipId) || {};
    setEdits((prev) => ({
      ...prev,
      [clipId]: {
        clipId,
        title: baseClip.title || '',
        description: baseClip.description || '',
        hashtags: Array.isArray(baseClip.hashtags) ? baseClip.hashtags.join(' ') : '',
        status: 'approved',
        ...prev[clipId],
        [field]: value,
      },
    }));
  };

  const handleResumePublish = async () => {
    if (!job?.threadId || !Array.isArray(job.clips)) return;

    setUiError('');
    setPublishing(true);

    try {
      const decisions = job.clips.map((clip) => {
        const item = edits[clip.clipId] || {};
        return {
          clipId: clip.clipId,
          title: item.title ?? clip.title ?? '',
          description: item.description ?? clip.description ?? '',
          hashtags: String(item.hashtags ?? (clip.hashtags || []).join(' '))
            .split(/\s+/)
            .filter(Boolean),
          status: item.status || 'approved',
        };
      });

      const res = await fetch(`${API_BASE}/${job.threadId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decisions }),
      });

      const data = await safeParseJson(res);
      if (!res.ok) {
        setPublishing(false);
        setUiError(data?.error || data?.message || 'Failed to resume/publish job');
        return;
      }

      setJob((prev) => ({ ...prev, status: 'publishing' }));
    } catch (err) {
      console.error('Resume publish error:', err);
      setPublishing(false);
      setUiError(err?.message || 'Network error while publishing');
    }
  };

  const lastLogStep =
    Array.isArray(job?.logs) && job.logs.length > 0
      ? job.logs[job.logs.length - 1]?.step
      : null;
  const currentStageIndex = STAGES.indexOf(job?.status);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <header>
          <h1 className="text-3xl font-bold tracking-tight">HITL AI Video Clipper & Publisher</h1>
          <p className="text-slate-400 mt-1">
            Gemini Transcription + Gemini Viral Analysis + FFmpeg 9:16 + LangGraph Approval Gate
          </p>
        </header>

        {/* Step 1: Source Input */}
        <form
          onSubmit={handleStartJob}
          className="flex flex-col sm:flex-row gap-3 bg-slate-900 p-4 rounded-xl border border-slate-800"
        >
          <input
            type="text"
            value={sourceInput}
            onChange={(e) => setSourceInput(e.target.value)}
            placeholder="Paste YouTube URL or local path (e.g., C:/videos/podcast.mp4)"
            className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={submitting}
            className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-6 py-2.5 rounded-lg font-medium text-sm"
          >
            {submitting ? 'Starting...' : 'Generate Viral Clips'}
          </button>
        </form>

        {uiError && (
          <div className="bg-rose-950/60 border border-rose-500/60 text-rose-200 px-4 py-3 rounded-xl text-sm">
            {uiError}
          </div>
        )}

        {/* Status Banner + Pipeline Progress + Live Step Logs */}
        {job && (
          <section className="bg-slate-900 border border-slate-800 p-5 rounded-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="text-xs uppercase tracking-wider text-slate-400">
                  Job ID: {job.threadId}
                </span>
                <p className="font-semibold capitalize text-indigo-400 mt-0.5">
                  Current Stage: {String(job.status || 'unknown').replace(/_/g, ' ')}
                </p>
                {(job.errorMessage || job.error) && (
                  <p className="text-red-400 text-sm mt-1">{job.errorMessage || job.error}</p>
                )}
              </div>

              {job.status === 'awaiting_approval' && (
                <button
                  type="button"
                  disabled={publishing}
                  onClick={handleResumePublish}
                  className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-5 py-2.5 rounded-lg font-semibold text-sm"
                >
                  {publishing ? 'Publishing...' : 'Confirm & Publish Approved Clips'}
                </button>
              )}
            </div>

            {/* Stage Pills */}
            <div className="flex flex-wrap gap-2">
              {STAGES.map((stage, idx) => {
                const isDone = currentStageIndex > idx || job.status === 'completed';
                const isActive = job.status === stage;
                const isFailedStage =
                  job.status === 'failed' && (isActive || lastLogStep === stage);

                let pillClass = 'bg-slate-950 text-slate-500 border-slate-800';
                if (isFailedStage) {
                  pillClass = 'bg-rose-950/70 text-rose-300 border-rose-500/60';
                } else if (isActive) {
                  pillClass = 'bg-indigo-950 text-indigo-300 border-indigo-500/70';
                } else if (isDone) {
                  pillClass = 'bg-emerald-950/50 text-emerald-300 border-emerald-600/40';
                }

                return (
                  <span
                    key={stage}
                    className={`text-xs px-2.5 py-1 rounded-full border capitalize ${pillClass}`}
                  >
                    {stage.replace(/_/g, ' ')}
                  </span>
                );
              })}
              {job.status === 'failed' && (
                <span className="text-xs px-2.5 py-1 rounded-full border bg-rose-950/70 text-rose-300 border-rose-500/60">
                  failed
                </span>
              )}
            </div>

            {/* Live Step Logs Panel */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="font-semibold uppercase tracking-wider">
                  Live Pipeline Step Logs
                </span>
                <span>{(job.logs || []).length} entries</span>
              </div>

              <div
                ref={logsBoxRef}
                className="bg-slate-950 border border-slate-800 rounded-lg p-3 max-h-60 overflow-y-auto space-y-1.5 font-mono text-xs"
              >
                {(job.logs || []).length === 0 ? (
                  <div className="text-slate-500">
                    Waiting for step logs from backend pipeline...
                  </div>
                ) : (
                  job.logs.map((entry, i) => (
                    <div
                      key={`${entry.timestamp || i}-${i}`}
                      className={`border rounded px-2.5 py-1.5 flex flex-wrap items-baseline gap-2 ${getLevelStyle(
                        entry.level
                      )}`}
                    >
                      <span className="text-slate-500 shrink-0">
                        {entry.timestamp
                          ? new Date(entry.timestamp).toLocaleTimeString()
                          : '--:--:--'}
                      </span>
                      <span className="uppercase font-semibold text-[11px] px-1.5 py-0.5 rounded bg-slate-950/70">
                        {entry.step || 'step'}
                      </span>
                      <span className="break-all">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}

        {/* Clip Review Grid */}
        {job?.clips?.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {job.clips.map((clip) => {
              const edit = edits[clip.clipId] || {};
              const isApproved = (edit.status || 'approved') === 'approved';

              return (
                <div
                  key={clip.clipId}
                  className={`bg-slate-900 rounded-xl border overflow-hidden flex flex-col ${
                    isApproved ? 'border-emerald-500/60' : 'border-slate-800 opacity-75'
                  }`}
                >
                  {/* 9:16 R2 Video Preview */}
                  <div className="bg-black aspect-[9/16] max-h-96 flex items-center justify-center">
                    {clip.previewUrl ? (
                      <video
                        key={clip.previewUrl}
                        src={clip.previewUrl}
                        controls
                        preload="metadata"
                        className="h-full w-auto object-contain"
                      />
                    ) : (
                      <span className="text-xs text-slate-500 px-4 text-center">
                        Preview unavailable (cleaned up or not generated)
                      </span>
                    )}
                  </div>

                  <div className="p-4 space-y-3 flex-1 flex flex-col">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>
                        {clip.startTime} → {clip.endTime}
                      </span>
                      <span className="uppercase font-semibold text-indigo-400">{clip.status}</span>
                    </div>

                    <p className="text-xs text-slate-300 bg-slate-950 p-2 rounded border border-slate-800">
                      <strong>Hook Insight:</strong> {clip.viralityReason}
                    </p>

                    {clip.status === 'failed' && clip.error && (
                      <p className="text-xs text-rose-400 bg-rose-950/40 border border-rose-500/30 p-2 rounded">
                        <strong>Upload Error:</strong> {clip.error}
                      </p>
                    )}

                    {job.status === 'awaiting_approval' ? (
                      <>
                        <input
                          type="text"
                          value={edit.title ?? clip.title ?? ''}
                          onChange={(e) => updateClipField(clip.clipId, 'title', e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-sm font-medium"
                        />
                        <textarea
                          rows={3}
                          value={edit.description ?? clip.description ?? ''}
                          onChange={(e) =>
                            updateClipField(clip.clipId, 'description', e.target.value)
                          }
                          className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={
                            edit.hashtags ??
                            (Array.isArray(clip.hashtags) ? clip.hashtags.join(' ') : '')
                          }
                          onChange={(e) => updateClipField(clip.clipId, 'hashtags', e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-xs text-indigo-300"
                        />

                        <div className="grid grid-cols-2 gap-2 pt-2 mt-auto">
                          <button
                            type="button"
                            onClick={() => updateClipField(clip.clipId, 'status', 'approved')}
                            className={`py-2 rounded-lg text-xs font-semibold ${
                              isApproved
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => updateClipField(clip.clipId, 'status', 'rejected')}
                            className={`py-2 rounded-lg text-xs font-semibold ${
                              !isApproved
                                ? 'bg-rose-600 text-white'
                                : 'bg-slate-800 text-slate-300'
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
                            <a
                              href={clip.publishedUrls.youtube}
                              target="_blank"
                              rel="noreferrer"
                              className="block text-red-400 underline"
                            >
                              View on YouTube Shorts ↗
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