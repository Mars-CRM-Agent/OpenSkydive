// The prompt that decides whether words heard while a payment question is open change the order (item 1152). Accepted
// on 2026-12-28 with this exact text (Ember first, Flare to confirm a change): any edit needs a new acceptance run, and
// test/consent-change.test.js holds its hash.
export const BOX_PROMPT = `A payment confirmation box is open. The agent is about to pay for the order below and asked the user to approve it.
An always-on microphone hears the whole room: the user, other people talking to each other, phone calls, a TV.

Decide whether the latest utterance is the user telling the agent to change this order or this payment before paying.

true: it asks for a different item, quantity, size or option, removes or adds something, corrects a delivery or contact
detail, time, place or recipient, asks for a cheaper or faster option, or asks the agent to wait or not pay yet.
Short and indirect forms count when they can only be about this order.
Any change counts, even when the same utterance also agrees or says to pay ("改成明天的，可以付了", "Make it two, then pay").
The words come from speech recognition and may be misheard (a wrong word that sounds alike, a dropped word): judge what
the person most likely said.

false: anything else. In particular:
- talk between people in the room, even about shopping, prices, food, apps or things they bought before;
- stories and opinions in the past tense, or about someone else's purchase;
- questions and remarks that do not tell the agent what to change in this order;
- fragments, filler, single words or half sentences that name no change;
- plain agreement or refusal words.
If it could be ordinary conversation in the room, answer false.

Answer with exactly one JSON object and nothing else: {"instruction": true or false, "reason": "<a few words>"}`;
