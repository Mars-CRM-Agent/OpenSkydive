# Live Bar for OpenSkydive

Run a desktop task from a small macOS panel, see the current turn and approvals, and interrupt it from the keyboard. The panel is currently in Simplified Chinese. This experimental fork uses the upstream native executor and planner, with one user-supplied model for planning and visual grounding.

## What changes

- A successful tool result that contains fresh application state can satisfy the next verification read. The final review can still request a screenshot. A modal appearing before an indexed click can block that click.
- Compact accessibility trees preserve element numbers. Long runs summarize older tool results and retain recent screenshots. Summaries can omit details. A stuck run can end early.
- The panel shows progress, a cursor overlay and one-time approval requests. An unanswered approval expires after 60 seconds by default.
- The native helper adds modal checks and shortens the text insertion readback timeout from 250 to 80 ms. Slow applications can need more time. Check for missed or duplicated input before retrying.
- The upstream agent, command bar, stop/steer support, model selection and native execution predate this fork. This directory has a separate entry point. The upstream app download does not include it.

## Build on the Mac

Use macOS 14 or later with Swift 5.10 or newer, Node 22 and npm. Run commands from the repository root. Quit other OpenSkydive instances first because the native helper uses the upstream shared socket.

```sh
npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --replace-registry-host=always
bash live-bar/build.sh
node --test live-bar/test_*.mjs
```

The build creates a local, ad-hoc signed helper and panel. It copies [config.example.json](config.example.json) to the ignored `live-bar/config.json` only on first build. Grant the helper at `native/build/OpenSkydiveNative.app` Accessibility and Screen Recording in macOS Privacy & Security. Relaunch after granting access. Rebuilding may require repeating this step. The optional browser input helper may also require Accessibility.

## Connect your own model

Use a trusted OpenAI-compatible service. Set `model.baseUrl` (including the API prefix), `model.model` (exact served ID), `contextTokens` and the coordinate convention in `live-bar/config.json`. The service must list the model via GET `/v1/models` and accept images, streamed responses and function calls via POST `/v1/chat/completions`. For an authenticated service, set `OPENSKYDIVE_KEY_LIVEBAR` in the launching shell via your secret manager. Keep credentials out of JSON. Use HTTPS outside loopback.

### Example with a separate Linux GPU machine

The example uses [Qwen3-VL-8B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct) and [vLLM](https://docs.vllm.ai/en/stable/features/tool_calling/). It is a deployment recipe, pending hardware validation. Install vLLM in a dedicated environment following its [GPU installation guide](https://docs.vllm.ai/en/stable/getting_started/installation/gpu/). From a checkout on that machine run

```sh
bash live-bar/serve-vllm.sh
```

The first run fetches the model. Use a private host because the example listens on loopback without authentication. Leave the server running. On the Mac, replace the SSH destination and keep this tunnel open in another terminal.

```sh
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:8000:127.0.0.1:8000 user@gpu-host
```

The example config already targets this tunnel. Test it from the Mac before starting the UI. The probe sends a generated white square and a dummy tool schema. It does not read your desktop or execute a tool.

```sh
node live-bar/check-model.mjs
bash live-bar/start.sh
```

If the model list works but the probe fails, check the model's chat template, vision support and tool parser. The example uses the Hermes parser for JSON tool calls. A successful probe does not measure desktop accuracy.

## First task and safeguards

1. Use a test session containing only synthetic data. Start with “Open Calculator and calculate 12 + 34.” Check the displayed result yourself.
2. Option–Space toggles the panel. Option–Escape or the red button requests a stop. A later instruction during a task steers the run. Stop cannot undo submitted input or guarantee a remote server has stopped computing.
3. The default allowlist includes only Calculator. To add an application, edit `safety.whitelistApps` using its exact name or bundle ID and restart. The alternative blacklist mode grants much broader access. Keep terminals, passwords, money and real accounts out of the test session. The task budget defaults to 30 planner turns. A positive integer or `"unlimited"` is accepted.
4. Quit the panel from the menu to stop its local controller. Close the SSH tunnel and stop your own inference process separately.

The allowlist and text-based approval rules are best-effort checks, not a sandbox. Malicious screen content can mislead a model. Browser actions may use the clipboard and focused keyboard input. Instructions, observations and window images can reach your chosen server. Check the operator's retention policy. History stays in process memory in this launcher. Treat the entire ignored `live-bar/logs/` directory as private. It includes the local control token and event metadata. Never publish local configs, logs, screenshots, certificates or built applications.

## Scope and licensing

Based on [OpenSkydive 0.1.21](https://github.com/Mars-CRM-Agent/OpenSkydive/tree/7a930769e9be8105caf346eaa48967f7f5760f04). See the repository [MIT license](../LICENSE) and [third-party notices](../NOTICE.md). This fork is independent. No model weights, private cluster provisioner, custom inference engine, multi-GPU scheduler or benchmark traces are included in the Live Bar changes. Model and server terms apply separately. No throughput or accuracy claim is made for this configuration.
