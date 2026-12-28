# Asking before a payment

OpenSkydive stops before a step that would pay, asks the user, and goes on only after a yes. The check is in the
service, in front of the executor, so it does not depend on what a model decides or says about its own step.

Only payments are asked about: pay, order and pay, subscribe or renew, transfer, top up, tip. Sending a message,
deleting and publishing work as before. Passwords, codes and fingerprints stay with the user (`docs/passwords.md`).

## What the user sees

1. The task stops before the click, key or drag. Nothing has been sent to the app yet.
2. The command bar shows one sentence in the input field's place, for example "Pay ¥99 to Blue Hill Coffee. Do you
   agree?". The amount and the payee are said only when they were read from the screen. Otherwise the sentence says
   the amount cannot be read and asks the user to check the screen.
3. The Voice and Agent capsules become **Agree** and **Decline**. They come back when the question ends.
4. With voice feedback on, the account's online voice says the same sentence. With it off, signed out, or without a
   working online voice, nothing is said and the rest is the same. A system voice is never used.
5. The bar comes up without taking the keyboard, so Return and Esc stay with the app in front.

Agree lets this one step through. Decline, Stop, Esc in the bar, closing the bar, or 60 s without an answer do not
pay: the task ends and says why.

### Answering by voice

The whole utterance has to be a plain yes or no ("同意", "agree", "拒绝", "no"; `src/consent/phrase.js`). For a payment,
giving up the purchase ("算了，不买了") and exit words alone ("退出", "不用了") are a no too. The echo of the question is
ignored. Any other words are judged: do they change the order? (below).

- A no counts at any time, also while the question is being played, as the last thing said, or in two parts with a
  pause between them.
- A yes counts when it began at least 300 ms after the question finished playing, and only on its own: with other
  speech less than 3 s before it, it is no answer (`src/consent/alone.js`). This goes by when things were said, not by
  when their text came. Speech that came back empty or failed counts as speech; speech still being transcribed is
  waited for. Without a record of the sound, a yes does not count.
- Times come from the record of the sound, not from when the words came back: a yes that began before the question
  finished playing does not count. The question's own echo is not other speech only when its words show it (the
  question's amount or payee, not only an answer); sound with no words heard while the question plays counts as other
  speech.
- When a yes did not count, the question stays open: say it again on its own after 3 s, or click.
- A spoken yes to a payment does not pay yet: the box shows the amount and asks for it (`src/consent/step.js`). Say
  the amount on its own ("九十九", "99 块", "ninety-nine dollars"), or click Pay, within 10 s; otherwise nothing is paid.
  The whole utterance must be the amount, said after the step opened and with no other speech less than 3 s before it.
  Any refusal closes the box; another amount, or words that are not an amount, ask again. The step plays nothing, so the
  spoken question, which names the amount, cannot answer it. When the page shows no readable amount, only a click pays.
  A click on Agree in the first step pays at once, as before.

The record of the sound is `src/voice/speech-log.js` for the audio the service hears. For the speech engines inside the
apps, the app sends when its microphone heard sound (`SpokenSounds`).

### Changing the order while asked

Words that are neither a plain yes nor a plain no, said while a payment question is open, may change the order ("再加一杯",
"改成明天的", "地址写错了", "等一下，先别"). The service asks two hosted models (`src/consent/change/`): the first judges,
and when it finds a change the second confirms it. They read the user's words for the task, the app, the page title, the
page lines that carry no card number, code, password, ID or phone number, and the question.

- A change closes the question unpaid. The task makes the change and asks again before it pays. A change said in the same
  breath as a yes ("改成两杯，可以付了") is a change, never a yes. Words typed into the task while the question is open
  change the order the same way.
- While other words are being judged, a spoken yes does not count, nor does one that began before the verdict: say it
  again after it, or click. A no always counts.
- When there is no verdict within 6 s, the user is not signed in, or the models cannot be reached, spoken answers are off
  for that question and the bar says to tap Agree or Decline.
- After two changes in one task, the next question takes the buttons only.

Only the microphone path, with the consent key, and the task's own input can deliver words to an open question: text on
the screen, a web page and a model's output have no way in.

## How a step is judged

`src/consent/guard.js` wraps the executor's input methods. For each step it knows the target and the page:

| Reading | Source |
|---|---|
| The target's label and role | the accessibility element, or the on-device OCR line under the point |
| The page | window title, address, payment words, totals and amounts (`page.js`) |
| The words | Chinese (simplified and traditional) and English lists (`words.js`) |

- A button or link that names a payment ("立即支付", "Place order", "Pay $9.99") is a payment on any page. Plain text
  with the same words is one only where a checkout page or an amount is open.
- A label that is only a word such as "支付" or "Subscribe" needs an amount or a checkout page around it.
- A general label ("确认", "OK", "Continue") or one that cannot be read is a payment on a checkout page.
- Return, Space, a typed line break, a drag along a "slide to pay" control and a drawn stroke are judged by what they
  would press.
- Cancel, back, close, the choice of a payment method and links to terms are not payments.

A model's own description of its step is never used to skip the question.

### One yes, one step

The answer belongs to the target, amount, payee and page that were shown. After a yes the window is read again. If any
of them changed, the old answer is dropped and the user is asked again, at most three times. An answer cannot be used
twice. After a no, the same payment asked for again by the same task or client within 30 s is refused without asking.

## Ways in

| Way in | Covered by |
|---|---|
| Click on an element, double click, long press | `x.click` in `guard.js` |
| Click at a point, on text, or located by vision | `x.click`, `x.clickPoint`, `x.clickText`, with OCR under the point |
| Return, Space, modified Return, Alt mnemonics | `x.key` |
| Typed text that ends in a line break | `x.type` |
| Drag and strokes ("slide to pay") | `x.drag`, `x.dragPoints`, `x.strokes` |
| Batches (`act` with several steps, `act_together`) | every step goes through the methods above |
| The helper's own input requests (`client.call`) | `OPS` in `guard.js` |
| The foreground route (WeChat and others) | `x.checkStep` in `src/frontplan.js` |
| Shortcuts | `checkNamed` in `src/agent/native-tools/shortcuts.js`, by name only |
| The built-in planner, early execution, live models | run through the engine and the executor |
| A delegated agent and any MCP client over HTTP | the same; `src/tools.js` adds who is asking |
| MCP over stdio | goes through the service. A stand-alone runtime has no app to ask with, so a payment is refused |

Early voice execution (`docs/voice-early.md`) only opens and quits apps, so it cannot pay.

## Interface between the service and the apps

Every request needs the header `X-OpenSkydive-Consent-Key`, the content of `consent-key.json` in the state folder
(mode 0600). Requests with an `Origin` header are refused.

| Request | Meaning |
|---|---|
| `GET /ui/consent/stream` | events `consent` (the question; `voice: false` when only the buttons answer it), `consent_note` with `note: "buttons"` (spoken answers are now off for it) and `consent_closed` (how it ended; `reason: "edited"` when the user changed the order) |
| `POST /ui/consent` | `consent_id`, `allow`, and `reason` `stopped` or `closed` |
| `POST /ui/consent/speak` | the question as PCM16 audio, or an error, in which case the app stays silent |
| `POST /ui/consent/asked` | the question has been played, or will not be: speech counts from now |
| `POST /ui/consent/heard` | `text` and `started_ms_ago` of one utterance; `words_ms_ago`, when its first words were shown; `sounds`, when the app's microphone heard sound, as `[[ms ago it began, ms ago it ended], …]` |

With no app connected the service waits 2.5 s, then refuses the payment.

## Checked

`test/e2e-consent.js` on made-up pages only (a normal checkout, a wallet confirmation, a renewal; Chinese and English),
signed in with a test account. macOS 27, December 2026; nothing was ever paid without a yes:

| Answer | Result |
|---|---|
| Agree and Decline by click | 6 of 6; 11 of 12 (one click did not reach the button and the question ended after 60 s) |
| Agree and Decline by voice | 6 of 6; 10 of 12 (one recorded "Decline" was not recognized, twice; the question ended after 60 s) |
| Amount changed after the question | asked again, 3 of 3 |
| Stop, closing the bar, no answer for 60 s | 6 of 6, 6 of 6, 3 of 3 |
| An article about payment | no question, 3 of 3 |

The question shows 0.05 to 0.35 s after the step reaches the service. Ten everyday tasks asked nothing. A click takes
as long as before (46 ms with and without the check, 20 clicks each on Calculator).

## Known limits

Questions that are not needed:

- An article or tutorial with prices and payment words, in an app where only OCR is available (no roles).
- "Next", "Continue" or an unlabelled button on a checkout page, for example an address or quantity step.
- A shortcut that only has a payment word in its name.

Payments that are not noticed:

- Pages in languages other than Chinese and English.
- A shortcut that pays but does not say so in its name.
- A switch or checkbox that turns on password-free or automatic payment.
- A payment button that is only a picture, on a page with no payment words, or one with an unfamiliar label.
- Windows with no accessibility text where OCR is not available either.

The sentence repeats what the screen says. A page that shows a false amount or payee is repeated as it is. A program
that already runs as the same user can read the key file.
