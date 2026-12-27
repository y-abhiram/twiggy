# Public deployment diagnosis — 27 December 2026

Public origin inspected: `https://twiggyy.vercel.app`.

Observed before this patch:

- `/`: HTTP 200; compiled API mode `same-origin`.
- `/food/biryani.jpg`: HTTP 200, image/jpeg.
- `/_next/image?url=%2Ffood%2Fbiryani.jpg&w=640&q=75`: HTTP 404, HTML.
- `/api/health`, `/api/providers`, `/openapi.json`: HTTP 500 with `FUNCTION_INVOCATION_FAILED`; shorter probes timed out before the platform error response.
- GitHub CI for `d2d1958` passed. A successful build does not establish a healthy live API.

## Changes and local checks

- Same-origin FoodImage instances now use direct photo URLs, avoiding the observed failing optimizer route. Original images are unchanged. Split-host/local external-API builds retain image optimization.
- Build metadata declares the image mode. The deployment checker verifies the corresponding direct/optimized image endpoint.
- Voice dictation displays live interim words, retains a stopped partial utterance as an editable draft, and never automatically sends it. Permission, microphone, silence, language and speech-network errors remain visible instead of disappearing with a toast. Blocked speech playback points to the explicit Listen button.
- Native production build and TypeScript passed.
- Five focused browser regressions passed: real hero/category image loading and same-origin asset paths, interim-to-editable dictation without chat requests, and persistent speech network/microphone/silence failures with typing still enabled. Speech events are controlled fixtures, not a physical microphone test.

## Unresolved live checks

The API startup/runtime failure is not diagnosed without the expanded private Vercel error. The dashboard URL is authenticated, the Vercel plugin is not connected, and the browser access host is unavailable in this session. No production environment variables or hosting settings were changed.

The user's microphone not recognizing words also needs its actual browser error or a physical-device check. The new feedback exposes that distinction. If a draft appears but sending fails, the API outage remains a separate blocker.

After this revision deploys, verify real images in the browser, the displayed microphone status, `/api/health`, MCP and the production worker. Do not describe the entire live app as working until those public checks pass.
