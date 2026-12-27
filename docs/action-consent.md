# Questions before deleting, posting publicly and sending an unclear message

Founder decision (2026-12-23): besides payments ([payment-consent.md](payment-consent.md)), OpenSkydive asks the user
before it deletes something, posts something publicly, or sends a message whose recipient or words the user did not
spell out. It uses the payment question's whole path: the same service gate, the same sentence in the command bar's
input line, the same Agree and Decline capsules, the same spoken question and spoken answers, and the same rule that
a refusal, Stop, a closed bar or 60 seconds without an answer means the step is not done and the task stops. No new
window, card or capsule. The standalone app and the bar opened from Mars use the same service, so both get it.

## What is asked

| Kind | Asked before | Not asked |
|---|---|---|
| Delete | a control named delete, erase, empty, move to Trash, clear data or history, close an account, disband (Chinese and English); "Remove" of files, members, accounts, devices, repositories or saved data; the Delete key or Cmd+Delete on a selection in a list app (Finder, Photos, Mail, Notes' list, chats, Explorer, Outlook); a drag onto the Trash; a Shortcut named so | deleting text while editing; Delete in a document, sheet, slide, editor or canvas app (Word, Pages, Excel, Keynote, Figma, 剪映, Google Docs and the like) unless the control deletes a file or says it cannot be undone; "Remove" in a cart, a tag, a filter or formatting |
| Publish | publish, post now, tweet, go live, 发布, 发表, 公开回复 and the like; "Post", "Comment", "回复" once something has been written for it | the same buttons when they only open an empty box; messages to an AI assistant (ChatGPT, Claude, 豆包 …) |
| Message | Send, 发送 and the Return or Cmd+Return that sends, in chat and mail apps and web chats and web mail; a nameless send button in a known chat or mail app | a message whose recipient and words the user said, exactly (below); search boxes; Return in a document |

The question names what is known and says plainly what is not: "要删除「报告.txt」等 3 项，同意吗？", "要公开发布「…」，
同意吗？", "要给小王发「我到了」，同意吗？", "Send this message? Who gets it and what it says cannot be read, so check the
screen. Do you agree?". A deletion that cannot be undone says "永久删除" / "Permanently delete".

The confirmation dialog that follows an agreed deletion is not asked about again when it is about the same thing.
It is asked about again when it names another thing or another number, or says the deletion cannot be undone and the
first question did not.

## A message the user spelled out

A message goes without a question only when all hold (`src/consent/clear.js`):

1. the user's own words in this task (the instruction and what they said while it ran, never a page, a model's text or
   the screen) name the recipient and give the message's exact words ("给小王发：我到了", "告诉小王我到了",
   "tell Alice I'm here");
2. the recipient is the chat the service verified before typing (the chat's header or window title), or every name
   in the mail's To, Cc and Bcc fields;
3. every text typed into the message is those words; punctuation, case and spaces may differ, one more word, another
   person, half the message or a pasted or attached file may not.

MCP clients (Claude, WorkBuddy, Doubao and other agents) show the service no words of the user, so every message they
send is asked about (coordinator decision 2026-12-23).

## Where it is enforced

The same input guard as payments (`src/consent/guard.js`): it wraps every input method of the executor and the
helper's own input requests, so element clicks, coordinate clicks, text clicks, keys, typed line breaks, drags, batches
(`act` steps), early execution, the built-in planner, live models, delegated agents and MCP agents all pass it; the
foreground route (`frontplan.js`, WeChat) and Shortcuts (`checkNamed`) call it themselves. The control's own name, its
role, its key, the app and the page decide; a model's description of its step never counts.

## Known limits

- An agent that deletes files or sends requests with its own shell or API, not through OpenSkydive, is not seen.
- A control with no name, no tooltip and no telling identifier, outside the known chat and mail apps, is missed, and so
  is a site whose send or publish button carries an unusual word.
- A web chat's recipient is not verified, so a web chat message is always asked about.
- Mars Voice (the account server's recognizer) returns no text for a lone English "Decline" from some voices
  (3 of 5 test voices, 2026-12-23, whatever the loudness, silence or hints); "I decline", "No" and "Refuse" are heard.
  The question then waits and ends without acting after 60 seconds.
