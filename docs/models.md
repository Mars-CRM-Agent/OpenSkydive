# Models

Vision and planner providers ([README](../README.md#models)).

Configure providers in `~/.config/openskydive/config.json`, or with `OPENSKYDIVE_BASE_URL`,
`OPENSKYDIVE_MODEL`, `OPENSKYDIVE_CONVENTION`, `OPENSKYDIVE_STREAM` and `OPENSKYDIVE_API_KEY_ENV`:

```json
{
  "provider": "local-qwen4",
  "providers": [
    { "name": "local-qwen4", "baseUrl": "http://127.0.0.1:8130/v1", "model": "qwen4", "convention": "norm1000",
      "stream": true, "extraBody": { "chat_template_kwargs": { "reasoning_effort": "off" } } },
    { "name": "ollama", "baseUrl": "http://127.0.0.1:11434/v1", "model": "qwen2.5vl:7b", "convention": "pixels", "stream": true },
    { "name": "openrouter", "baseUrl": "https://openrouter.ai/api/v1", "model": "qwen/qwen2.5-vl-72b-instruct",
      "apiKeyEnv": "OPENROUTER_API_KEY", "convention": "pixels", "stream": true },
    { "name": "trustedrouter", "baseUrl": "https://api.trustedrouter.com/v1", "model": "YOUR_VISION_MODEL_ID",
      "apiKeyEnv": "TRUSTEDROUTER_API_KEY", "convention": "pixels", "stream": true }
  ]
}
```

`convention` sets how the model writes coordinates: `norm1000` (Qwen native `point_2d`), `norm1000yx`
(Gemini native `[y, x]` on a 0-1000 grid), `norm1` (fractions) or `pixels`. A wrong convention puts clicks in
the wrong place, so benchmark a new model first with `node bench/grounding-conventions.js <provider>`, which
scores each convention against `local-qwen4`. Measured: `local-qwen4` (`norm1000`, 20/20) and
`gemini-3.5-flash-lite` (`norm1000yx` 16/18; `norm1000` 2/18, `norm1` and `pixels` 0/18; 2026-12-16). The hosted
Mars-2.0 Flare and Mars-2.0 Blaze use `norm1000yx` (18/18 each; Flare `norm1000` 9/18, Blaze 18/18; 2026-12-17). The other
entries are untested examples.

To try TrustedRouter, append its entry to your existing `providers` array and replace
`YOUR_VISION_MODEL_ID` with a vision-capable model ID from TrustedRouter. Set
`TRUSTEDROUTER_API_KEY` in the OpenSkydive service process's environment. The
`apiKeyEnv` field contains the variable name. After reloading the configuration,
choose `trustedrouter` in the model settings provider picker, or set
`OPENSKYDIVE_PROVIDER=trustedrouter` when starting the service. The example keeps
`local-qwen4` selected by default.

When selected for vision or planning, the hosted endpoint receives the prompts and
screen images sent to that provider. Check the chosen model's coordinate convention
before using it to control the desktop. The example's `pixels` value is a placeholder.
