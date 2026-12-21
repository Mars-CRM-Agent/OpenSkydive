# Notice

OpenSkydive is an independent open-source project. It is not affiliated with, endorsed by or
connected to OpenAI. "Skydive", "ChatGPT" and "Codex" are trademarks of their respective owners.
The name is used only to describe the interaction style this project explores; the code, design
and assets here are original.

The macOS executor drives the computer-use runtime that ships inside the ChatGPT desktop app
installed on your machine. OpenSkydive starts that runtime in place, with the app's own Node, and
talks to it over MCP; it adds one module of its own (`src/executor/trusted/sky-service.mjs`) that
forwards to the app's service and ends each turn. That runtime and its instructions stay under
OpenAI's terms; this repository does not include, modify or redistribute any part of it.

## Third-party code

The command bar's voice glow is VoiceGlowKit from [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev)
by Jakub Antalik, under the MIT License. Its copy and license are in `app/Sources/VoiceGlowKit/`.

The native helper's SkyLight input route (`native/Sources/OSDNative/Pointer/SkyLight.swift`,
`ChromiumClick.swift`, `native/Sources/OSDNative/ElectronBackground.swift`) is written in Swift
for this project after the technique in [Cua Driver](https://github.com/trycua/cua/tree/main/libs/cua-driver)
(Copyright (c) 2026 Cua AI, Inc., MIT License): the `SLEventPostToPid` post path, the keyboard
authentication message, the per-process application-activated records and the Chromium click
sequence with its off-screen primer.

Relay support (`src/relay/`: the OpenAI Chat Completions to Anthropic Messages conversion, its stream mapping
and provider failover) is written in JavaScript for this project after the request and stream mapping in
[one-api](https://github.com/songquanpeng/one-api) `relay/adaptor/anthropic` (Copyright (c) 2023 JustSong, MIT
License) and the Anthropic transformation and router fallbacks in [LiteLLM](https://github.com/BerriAI/litellm)
(Copyright (c) 2023 Berri AI, MIT License; nothing from its separately licensed `enterprise/` folder). No code
from either project is copied verbatim and neither is a dependency.

## Point shots

Point shots (`src/point/`, docs/point-shots.md) take the idea of pointing at the screen while speaking from
[screen-annotation](https://github.com/xuan0707-lll/screen-annotation) (GPL-3.0): marks numbered in order, each with
the words said around it, kept locally and handed to an AI as one batch. Only the idea is used; no code, text or
image from that project is copied, and it is not a dependency.

The Windows command bar's refractive glass is drawn by [WinUI.Composition.Hlsl and WinUI.LiquidGlass](https://github.com/Millennium-Science-Technology-R-D-Inst/WinUI.Composition.Hlsl)
(Hoshiizumiya and contributors, MIT License), used as NuGet packages. Its look
(`app-win/src/OpenSkydive.Win/CommandBar/LiquidGlassLook.cs`, `GlassLight.cs`) is tuned after the liquid-glass
engine by Bilal Abdullah Gürşen, [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (Copyright
(c) 2026 Bilal Abdullah Gürşen, MIT License), whose bezel optics come from [Glisse](https://github.com/0kzh/glisse)
(MIT License): its circular bezel profile, rim light, dispersion band and pointer-leaning light. No code from either
project is copied and neither is a dependency.

## Model makers' marks

Settings > Voice shows each voice model with its maker's mark, only to say where the model comes
from: the Doubao mark (ByteDance / Volcengine) for Doubao streaming ASR, the k2-fsa (Next-gen Kaldi)
mark for the sherpa-onnx models, the OpenAI mark for Whisper, the NVIDIA mark for Parakeet, the
FunAudioLLM (Alibaba Tongyi) mark for SenseVoice, the Qwen mark (Alibaba Cloud) for Qwen3-ASR, and Apple's logo for Apple's built-in dictation. These marks and
names are trademarks of their respective owners; OpenSkydive is not affiliated with or endorsed by
them. The image files are in `app/Resources/Brands/`, taken from each maker's official website or
GitHub organisation, and are not covered by this project's license.
