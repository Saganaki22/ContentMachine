import express from 'express';

// 60db cloud — peer of ElevenLabs for narration TTS.
//
// Mirrors backend/routes/elevenlabs.js's contract so the frontend can
// swap providers by changing only the endpoint URL:
//   GET  /api/sixtydb/voices     → same shape as /api/elevenlabs/voices
//   POST /api/sixtydb/tts        → same shape as /api/elevenlabs/tts
//   POST /api/sixtydb/tts/scene  → same shape as /api/elevenlabs/tts/scene
//
// 60db has no native SFX surface, so there is no /sfx endpoint here. If
// you need sound effects, keep using /api/elevenlabs/sfx for that one
// concern while routing voice through 60db.
//
// Audio is returned as `data:audio/mp3;base64,...` URLs identical to the
// ElevenLabs route, so the AudioGeneration page's <audio> tags work
// unchanged regardless of which provider produced the bytes.
//
// Reference: https://docs.60db.ai

const router = express.Router();

const DEFAULT_API_BASE = 'https://api.60db.ai';
const DEFAULT_VOICE_ID = 'fbb75ed2-975a-40c7-9e06-38e30524a9a1'; // docs example
const DEFAULT_MODEL_ID = '60db-default';

const getConfig = (req) => {
  const keys = req.app.get('apiKeys');
  if (!keys.sixtydb) {
    throw new Error('60db API key not configured');
  }
  return {
    apiKey: keys.sixtydb,
    apiBase: (process.env.SIXTYDB_API_BASE || DEFAULT_API_BASE).replace(/\/$/, ''),
  };
};

// One-shot synthesis: POST /tts-synthesize → { success, audio_base64, ... }.
const synthesize = async (text, voiceId, apiBase, apiKey) => {
  const response = await fetch(`${apiBase}/tts-synthesize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      text,
      voice_id: voiceId,
      enhance: true,
      speed: 1,
      stability: 50,
      similarity: 75,
      output_format: 'mp3',
    }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`60db /tts-synthesize ${response.status}: ${body.slice(0, 300)}`);
  }
  const data = await response.json();
  if (!data.success || !data.audio_base64) {
    throw new Error(`60db /tts-synthesize empty: ${data.message ?? 'unknown'}`);
  }
  return data.audio_base64;
};

router.get('/voices', async (req, res) => {
  try {
    getConfig(req); // validate key is present
    // 60db's public docs don't expose a /voices listing surface, so we
    // serve a curated static list. Customize this when 60db ships a
    // dynamic catalog endpoint, or override via SIXTYDB_TTS_VOICE_ID.
    res.json([
      {
        id: DEFAULT_VOICE_ID,
        name: '60db Default',
        labels: { provider: '60db' },
      },
    ]);
  } catch (error) {
    console.error('60db voices error:', error);
    res
      .status(500)
      .json({ error: true, message: error.message, code: 'GET_VOICES_ERROR' });
  }
});

router.post('/tts', async (req, res) => {
  try {
    const { text, voiceId } = req.body;
    const { apiKey, apiBase } = getConfig(req);
    const audio_base64 = await synthesize(
      text,
      voiceId || DEFAULT_VOICE_ID,
      apiBase,
      apiKey,
    );
    res.json({
      audio: `data:audio/mp3;base64,${audio_base64}`,
      format: 'mp3',
    });
  } catch (error) {
    console.error('60db TTS error:', error);
    res
      .status(500)
      .json({ error: true, message: error.message, code: 'TTS_ERROR' });
  }
});

router.post('/tts/scene', async (req, res) => {
  try {
    const { lines, voiceId } = req.body;
    const { apiKey, apiBase } = getConfig(req);
    const voice = voiceId || DEFAULT_VOICE_ID;
    const audioParts = [];

    // Same cue convention as the ElevenLabs route — bracketed lines are
    // stage directions and are passed through unsynthesized so the
    // frontend can display them on the timeline alongside the audio.
    for (const line of lines) {
      if (line.startsWith('[')) {
        audioParts.push({ type: 'cue', content: line });
      } else if (line.trim()) {
        const audio_base64 = await synthesize(line, voice, apiBase, apiKey);
        audioParts.push({
          type: 'audio',
          content: `data:audio/mp3;base64,${audio_base64}`,
          text: line,
        });
      }
    }
    res.json({ parts: audioParts });
  } catch (error) {
    console.error('60db scene TTS error:', error);
    res
      .status(500)
      .json({ error: true, message: error.message, code: 'SCENE_TTS_ERROR' });
  }
});

export default router;

// Exported for any future caller that needs to know the constants without
// reaching into the request handlers (used by settings validation, etc.).
export { DEFAULT_VOICE_ID, DEFAULT_MODEL_ID, DEFAULT_API_BASE };
